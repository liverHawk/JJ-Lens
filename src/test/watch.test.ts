import * as assert from 'assert';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { canonicalPath } from '../jj/discover';
import { resolveJjRepoDir, watchJjRepo, watchPathsForRepo } from '../jj/watch';

const execFileAsync = promisify(execFile);

async function mkdirp(target: string): Promise<void> {
	await fs.promises.mkdir(target, { recursive: true });
}

function waitForChange(trigger: () => Promise<void>, getCount: () => number, timeoutMs = 1500): Promise<boolean> {
	const before = getCount();
	return new Promise((resolve, reject) => {
		const deadline = Date.now() + timeoutMs;
		trigger()
			.then(() => {
				const poll = () => {
					if (getCount() > before) {
						resolve(true);
						return;
					}
					if (Date.now() >= deadline) {
						resolve(false);
						return;
					}
					setTimeout(poll, 25);
				};
				poll();
			})
			.catch(reject);
	});
}

async function hasJjBinary(): Promise<boolean> {
	try {
		await execFileAsync('jj', ['--no-pager', '--version']);
		return true;
	} catch {
		return false;
	}
}

suite('repository watcher', () => {
	let tmp: string;

	setup(async () => {
		tmp = await canonicalPath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'jj-lens-watch-')));
	});

	teardown(async () => {
		await fs.promises.rm(tmp, { recursive: true, force: true });
	});

	test('resolves primary and secondary .jj/repo directories', async () => {
		assert.strictEqual(resolveJjRepoDir(tmp), undefined);
		assert.deepStrictEqual(watchPathsForRepo(tmp), []);

		const primary = path.join(tmp, 'primary');
		const primaryRepo = path.join(primary, '.jj', 'repo');
		await mkdirp(path.join(primaryRepo, 'op_heads', 'heads'));
		await mkdirp(path.join(primary, '.jj', 'working_copy'));

		assert.strictEqual(resolveJjRepoDir(primary), primaryRepo);
		assert.deepStrictEqual(
			watchPathsForRepo(primary).toSorted(),
			[path.join(primaryRepo, 'op_heads', 'heads'), path.join(primary, '.jj', 'working_copy')].toSorted(),
		);

		const secondaryAbs = path.join(tmp, 'secondary-abs');
		await mkdirp(path.join(secondaryAbs, '.jj', 'working_copy'));
		await fs.promises.writeFile(path.join(secondaryAbs, '.jj', 'repo'), `${primaryRepo}\n`);
		assert.strictEqual(resolveJjRepoDir(secondaryAbs), primaryRepo);

		const secondaryRel = path.join(tmp, 'nested', 'secondary-rel');
		await mkdirp(path.join(secondaryRel, '.jj'));
		await fs.promises.writeFile(path.join(secondaryRel, '.jj', 'repo'), '../../../primary/.jj/repo');
		assert.strictEqual(resolveJjRepoDir(secondaryRel), primaryRepo);
	});

	test('fires onChange for op_heads/heads and working_copy mutations until disposed', async function () {
		this.timeout(10000);
		const headsDir = path.join(tmp, '.jj', 'repo', 'op_heads', 'heads');
		const wcDir = path.join(tmp, '.jj', 'working_copy');
		await mkdirp(headsDir);
		await mkdirp(wcDir);

		let changes = 0;
		const watcher = watchJjRepo(tmp, () => {
			changes++;
		});
		assert.strictEqual(watcher.watching, true);
		await new Promise((resolve) => setTimeout(resolve, 100));

		try {
			const headFile = path.join(headsDir, 'op1');
			const stagedHead = path.join(tmp, 'op1.tmp');
			assert.strictEqual(
				await waitForChange(
					() => fs.promises.writeFile(headFile, ''),
					() => changes,
				),
				true,
				'creating an op_head file should fire onChange',
			);
			assert.strictEqual(
				await waitForChange(
					async () => {
						await fs.promises.writeFile(stagedHead, 'updated');
						await fs.promises.rename(stagedHead, headFile);
					},
					() => changes,
				),
				true,
				'replacing an op_head file should fire onChange',
			);
			assert.strictEqual(
				await waitForChange(
					() => fs.promises.unlink(headFile),
					() => changes,
				),
				true,
				'deleting an op_head file should fire onChange',
			);
			assert.strictEqual(
				await waitForChange(
					() => fs.promises.writeFile(path.join(wcDir, 'tree_state'), 'v1'),
					() => changes,
				),
				true,
				'updating working_copy should fire onChange',
			);

			watcher.dispose();
			await new Promise((resolve) => setTimeout(resolve, 100));
			const countAfterDispose = changes;
			await fs.promises.writeFile(path.join(headsDir, 'op2'), '');
			await new Promise((resolve) => setTimeout(resolve, 150));
			assert.strictEqual(changes, countAfterDispose, 'disposed watcher should not fire');
		} finally {
			watcher.dispose();
		}
	});

	test('detects status changes made by jj CLI commands', async function () {
		if (!(await hasJjBinary())) {
			this.skip();
		}
		const runJj = (args: string[]) =>
			execFileAsync('jj', ['--no-pager', '--color', 'never', ...args], {
				cwd: tmp,
				env: { ...process.env, JJ_EDITOR: 'false' },
			});

		await runJj(['git', 'init']);

		let changes = 0;
		const watcher = watchJjRepo(tmp, () => {
			changes++;
		});
		assert.strictEqual(watcher.watching, true);
		await new Promise((resolve) => setTimeout(resolve, 100));

		try {
			assert.strictEqual(
				await waitForChange(
					() => runJj(['describe', '-m', 'from cli']).then(() => undefined),
					() => changes,
				),
				true,
				'jj describe should trigger watcher',
			);
			assert.strictEqual(
				await waitForChange(
					() => runJj(['new']).then(() => undefined),
					() => changes,
				),
				true,
				'jj new should trigger watcher',
			);
		} finally {
			watcher.dispose();
		}
	});
});
