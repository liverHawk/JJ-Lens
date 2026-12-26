import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildRepoEntries, canonicalPath, discoverJjRoots, formatRepoLocation } from '../jj/discover';

async function mkdirp(target: string): Promise<void> {
	await fs.promises.mkdir(target, { recursive: true });
}

async function makeJjRepo(dir: string, repoAsFile = false): Promise<string> {
	const jjDir = path.join(dir, '.jj');
	if (repoAsFile) {
		await mkdirp(jjDir);
		await fs.promises.writeFile(path.join(jjDir, 'repo'), '/some/primary/.jj/repo');
	} else {
		await mkdirp(path.join(jjDir, 'repo'));
	}
	return canonicalPath(dir);
}

suite('repository discovery', () => {
	let tmp: string;

	setup(async () => {
		tmp = await canonicalPath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'jj-lens-discover-')));
	});

	teardown(async () => {
		await fs.promises.rm(tmp, { recursive: true, force: true });
	});

	test('discovers root, nested, and secondary workspace repositories', async () => {
		const rootRepo = await makeJjRepo(tmp);
		const nestedA = await makeJjRepo(path.join(tmp, 'packages', 'alpha'));
		const nestedB = await makeJjRepo(path.join(tmp, 'apps', 'web'), true);

		const roots = await discoverJjRoots([tmp]);
		assert.deepStrictEqual(roots.toSorted(), [nestedB, nestedA, rootRepo].toSorted());
	});

	test('ignores incomplete .jj directories without repo and ignored subdirectories', async () => {
		await mkdirp(path.join(tmp, 'empty-jj', '.jj'));
		await makeJjRepo(path.join(tmp, 'node_modules', 'pkg'));
		await makeJjRepo(path.join(tmp, '.git', 'sub'));
		const valid = await makeJjRepo(path.join(tmp, 'services', 'api'));

		const roots = await discoverJjRoots([tmp]);
		assert.deepStrictEqual(roots, [valid]);
	});

	test('respects maxDepth limit', async () => {
		const depth0 = await makeJjRepo(tmp);
		const depth1 = await makeJjRepo(path.join(tmp, 'sub'));
		await makeJjRepo(path.join(tmp, 'sub', 'deep'));

		const shallow = await discoverJjRoots([tmp], { maxDepth: 0 });
		assert.deepStrictEqual(shallow, [depth0]);

		const one = await discoverJjRoots([tmp], { maxDepth: 1 });
		assert.deepStrictEqual(one.toSorted(), [depth1, depth0].toSorted());
	});

	test('formats locations for single, multi-folder, and outside repositories', () => {
		const wsA = { name: 'ws-a', path: path.join(tmp, 'ws-a') };
		const wsB = { name: 'ws-b', path: path.join(tmp, 'ws-b') };

		assert.strictEqual(formatRepoLocation(wsA.path, [wsA]), '.');
		assert.strictEqual(formatRepoLocation(path.join(wsA.path, 'sub', 'pkg'), [wsA]), 'sub/pkg');
		assert.strictEqual(formatRepoLocation(wsA.path, [wsA, wsB]), 'ws-a');
		assert.strictEqual(formatRepoLocation(path.join(wsB.path, 'app'), [wsA, wsB]), 'ws-b/app');
		assert.strictEqual(formatRepoLocation(tmp, [wsA]), tmp);
	});

	test('deduplicates and sorts entries (workspace inside shallowest first, outside last)', () => {
		const ws = { name: 'root', path: path.join(tmp, 'ws') };
		const insideDeep = path.join(ws.path, 'a', 'b');
		const insideShallow = path.join(ws.path, 'z');
		const insideRoot = ws.path;
		const outside = tmp;

		const entries = buildRepoEntries([outside, insideDeep, insideShallow, insideRoot, insideDeep], [ws]);
		assert.deepStrictEqual(
			entries.map((e) => e.location),
			['.', 'z', 'a/b', tmp],
		);
	});
});
