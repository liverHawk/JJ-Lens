import * as fs from 'fs';
import * as path from 'path';

function existsSync(target: string): boolean {
	try {
		fs.accessSync(target);
		return true;
	} catch {
		return false;
	}
}

/**
 * Resolves `.jj/repo` to its directory path, following the pointer file used
 * by secondary workspaces (`jj workspace add`).
 */
export function resolveJjRepoDir(root: string): string | undefined {
	const repoPath = path.join(root, '.jj', 'repo');
	let stat: fs.Stats;
	try {
		stat = fs.statSync(repoPath);
	} catch {
		return undefined;
	}
	if (stat.isDirectory()) {
		return repoPath;
	}
	if (stat.isFile()) {
		try {
			const content = fs.readFileSync(repoPath, 'utf8').trim();
			return content ? path.resolve(path.join(root, '.jj'), content) : undefined;
		} catch {
			return undefined;
		}
	}
	return undefined;
}

/** Directories inside `.jj` whose changes indicate repository or working-copy updates. */
export function watchPathsForRepo(root: string): string[] {
	const paths: string[] = [];
	const repoDir = resolveJjRepoDir(root);
	if (repoDir) {
		const headsDir = path.join(repoDir, 'op_heads', 'heads');
		const opHeadsDir = path.join(repoDir, 'op_heads');
		if (existsSync(headsDir)) {
			paths.push(headsDir);
		} else if (existsSync(opHeadsDir)) {
			paths.push(opHeadsDir);
		}
	}
	const workingCopyDir = path.join(root, '.jj', 'working_copy');
	if (existsSync(workingCopyDir)) {
		paths.push(workingCopyDir);
	}
	return [...new Set(paths)];
}

/**
 * Watches `.jj` internal directories with Node `fs.watch` so CLI operations
 * and secondary workspaces trigger updates regardless of VS Code watcher excludes.
 */
export function watchJjRepo(root: string, onChange: () => void): { dispose: () => void; watching: boolean } {
	const watchers: fs.FSWatcher[] = [];
	for (const dir of watchPathsForRepo(root)) {
		try {
			const watcher = fs.watch(dir, { persistent: false }, () => onChange());
			watcher.on('error', () => {});
			watchers.push(watcher);
		} catch {
			// Skip paths that cannot be watched; caller may fall back if none succeed.
		}
	}
	return {
		watching: watchers.length > 0,
		dispose: () => {
			for (const watcher of watchers) {
				watcher.close();
			}
		},
	};
}
