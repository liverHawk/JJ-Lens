import * as fs from 'fs';
import * as path from 'path';

export interface WorkspaceFolderRef {
	name: string;
	path: string;
}

export interface RepoEntry {
	root: string;
	name: string;
	location: string;
}

export const DEFAULT_SCAN_DEPTH = 6;

export const DEFAULT_IGNORE_DIRS: ReadonlySet<string> = new Set([
	'.git',
	'.jj',
	'.hg',
	'.svn',
	'node_modules',
	'dist',
	'out',
	'build',
	'target',
	'.next',
	'.nuxt',
	'.venv',
	'venv',
	'__pycache__',
	'.vscode-test',
]);

export async function canonicalPath(target: string): Promise<string> {
	try {
		return await fs.promises.realpath(target);
	} catch {
		return path.resolve(target);
	}
}

async function hasJjRepo(dir: string): Promise<boolean> {
	try {
		// In primary workspaces .jj/repo is a directory; in secondary workspaces it is a file.
		await fs.promises.access(path.join(dir, '.jj', 'repo'));
		return true;
	} catch {
		return false;
	}
}

export async function discoverJjRoots(
	folders: readonly string[],
	options?: { maxDepth?: number; ignore?: ReadonlySet<string> },
): Promise<string[]> {
	const maxDepth = Math.max(0, options?.maxDepth ?? DEFAULT_SCAN_DEPTH);
	const ignore = options?.ignore ?? DEFAULT_IGNORE_DIRS;
	const found = new Set<string>();

	const walk = async (dir: string, depth: number): Promise<void> => {
		let entries: fs.Dirent[];
		try {
			entries = await fs.promises.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}

		const subdirs: string[] = [];
		let sawJjDir = false;
		for (const entry of entries) {
			if (!entry.isDirectory()) {
				continue;
			}
			if (entry.name === '.jj') {
				sawJjDir = true;
				continue;
			}
			if (depth < maxDepth && !ignore.has(entry.name)) {
				subdirs.push(path.join(dir, entry.name));
			}
		}

		if (sawJjDir && (await hasJjRepo(dir))) {
			found.add(await canonicalPath(dir));
		}

		if (depth < maxDepth && subdirs.length > 0) {
			await Promise.all(subdirs.map((sub) => walk(sub, depth + 1)));
		}
	};

	await Promise.all(folders.map((folder) => walk(folder, 0)));
	return [...found];
}

export function formatRepoLocation(root: string, folders: readonly WorkspaceFolderRef[]): string {
	let best: WorkspaceFolderRef | undefined;
	for (const folder of folders) {
		if (root === folder.path || root.startsWith(folder.path + path.sep)) {
			if (!best || folder.path.length > best.path.length) {
				best = folder;
			}
		}
	}
	if (!best) {
		return root;
	}
	const rel = path.relative(best.path, root).split(path.sep).join('/');
	if (folders.length <= 1) {
		return rel || '.';
	}
	return rel ? `${best.name}/${rel}` : best.name;
}

function locationDepth(entry: RepoEntry): number {
	if (entry.location === entry.root) {
		return Number.MAX_SAFE_INTEGER;
	}
	return entry.location === '.' ? 0 : entry.location.split('/').length;
}

export function buildRepoEntries(roots: readonly string[], folders: readonly WorkspaceFolderRef[]): RepoEntry[] {
	const uniqueRoots = [...new Set(roots)];
	const entries = uniqueRoots.map((root) => ({
		root,
		name: path.basename(root) || root,
		location: formatRepoLocation(root, folders),
	}));
	entries.sort((a, b) => {
		const aOutside = a.location === a.root ? 1 : 0;
		const bOutside = b.location === b.root ? 1 : 0;
		if (aOutside !== bOutside) {
			return aOutside - bOutside;
		}
		const depthDiff = locationDepth(a) - locationDepth(b);
		if (depthDiff !== 0) {
			return depthDiff;
		}
		return a.location.localeCompare(b.location);
	});
	return entries;
}
