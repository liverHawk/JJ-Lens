import * as vscode from 'vscode';
import { CommandContext, registerCommands } from './commands';
import { Jj } from './jj/cli';
import {
	buildRepoEntries,
	canonicalPath,
	DEFAULT_SCAN_DEPTH,
	discoverJjRoots,
	RepoEntry,
	WorkspaceFolderRef,
} from './jj/discover';
import { Revision } from './jj/parse';
import { Repository } from './repository';
import { StatusBar } from './statusbar';
import { CONTENT_SCHEME, ContentProvider, GuideProvider, WorkingCopyProvider } from './views';
import { Lang } from './webview/guideContent';
import { StudioPanel } from './webview/studioPanel';

const LANG_KEY = 'jj-lens.lang';
const REPO_KEY = 'jj-lens.selectedRepo';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
	const output = vscode.window.createOutputChannel('JJ Lens');
	const jj = new Jj(
		() => vscode.workspace.getConfiguration('jj-lens').get('jjPath', 'jj') || 'jj',
		(line) => output.appendLine(line),
	);

	let repositories: RepoEntry[] = [];
	let activeEntry: RepoEntry | undefined;
	let repo: Repository | undefined;
	const getRepo = () => repo;
	// Japanese is the default; the Studio header switches it.
	const getLang = (): Lang => (context.globalState.get<string>(LANG_KEY) === 'en' ? 'en' : 'ja');

	const workingCopyProvider = new WorkingCopyProvider(
		getRepo,
		getLang,
		() => activeEntry,
		() => repositories.length,
	);
	const guideProvider = new GuideProvider(getLang);
	const workingCopyView = vscode.window.createTreeView('jj-lens.workingCopy', {
		treeDataProvider: workingCopyProvider,
	});
	const guideView = vscode.window.createTreeView('jj-lens.guide', { treeDataProvider: guideProvider });
	const statusBar = new StatusBar();

	let generation = 0;
	const refresh = async () => {
		const current = ++generation;
		let workingCopy: Revision | undefined;
		try {
			workingCopy = await repo?.workingCopy();
		} catch (error) {
			output.appendLine(String(error));
		}
		if (current !== generation) {
			return;
		}
		workingCopyProvider.update(workingCopy);
		statusBar.update(workingCopy, activeEntry, repositories.length);
		await studio.refresh();
	};

	const activateRepository = async (entry: RepoEntry | undefined) => {
		if (entry?.root !== repo?.root) {
			repo?.dispose();
			repo = entry ? new Repository(entry.root, jj) : undefined;
			repo?.onDidChange(refresh);
		}
		activeEntry = entry;
		if (entry) {
			await context.workspaceState.update(REPO_KEY, entry.root);
		}
		workingCopyView.description = entry ? (entry.location === '.' ? entry.name : entry.location) : undefined;
		await vscode.commands.executeCommand('setContext', 'jj-lens.hasRepo', repo !== undefined);
		await vscode.commands.executeCommand('setContext', 'jj-lens.hasMultipleRepos', repositories.length > 1);
	};

	const detectRepositories = async () => {
		const fileFolders = (vscode.workspace.workspaceFolders ?? []).filter((folder) => folder.uri.scheme === 'file');
		const folderRefs: WorkspaceFolderRef[] = await Promise.all(
			fileFolders.map(async (folder) => ({
				name: folder.name,
				path: await canonicalPath(folder.uri.fsPath),
			})),
		);
		const folderPaths = folderRefs.map((folder) => folder.path);
		const maxDepth = vscode.workspace.getConfiguration('jj-lens').get('scanDepth', DEFAULT_SCAN_DEPTH);

		const [detectedRoots, scannedRoots] = await Promise.all([
			Promise.all(folderPaths.map((folderPath) => Repository.detect(jj, folderPath))),
			discoverJjRoots(folderPaths, { maxDepth }),
		]);
		const normalizedDetected = await Promise.all(
			detectedRoots.filter((root): root is string => root !== undefined).map((root) => canonicalPath(root)),
		);

		repositories = buildRepoEntries([...normalizedDetected, ...scannedRoots], folderRefs);
		const savedRoot = context.workspaceState.get<string>(REPO_KEY);
		const target =
			(activeEntry && repositories.find((entry) => entry.root === activeEntry?.root)) ??
			(savedRoot ? repositories.find((entry) => entry.root === savedRoot) : undefined) ??
			repositories[0];

		await activateRepository(target);
		await refresh();
	};

	const selectRepository = async (root: string) => {
		const target = repositories.find((entry) => entry.root === root);
		if (!target) {
			return;
		}
		const changed = target.root !== activeEntry?.root;
		await activateRepository(target);
		if (changed) {
			studio.resetSelection();
		}
		await refresh();
	};

	const commandContext: CommandContext = {
		repo: getRepo,
		repositories: () => repositories,
		activeRepo: () => activeEntry,
		selectRepository,
		rescanRepositories: detectRepositories,
		revisions: async () => {
			const config = vscode.workspace.getConfiguration('jj-lens');
			return (await repo?.log(config.get('revset', ''), config.get('logLimit', 200))) ?? [];
		},
		refresh: () => void refresh(),
		output,
		openStudio: (tab, section) => studio.open(tab, section),
	};
	const studio = new StudioPanel(commandContext, context.extensionUri, {
		get: getLang,
		set: async (lang) => {
			await context.globalState.update(LANG_KEY, lang);
			guideProvider.refresh();
			await refresh();
		},
	});

	context.subscriptions.push(
		output,
		workingCopyView,
		guideView,
		statusBar,
		studio,
		{ dispose: () => repo?.dispose() },
		vscode.workspace.registerTextDocumentContentProvider(CONTENT_SCHEME, new ContentProvider(getRepo)),
		registerCommands(commandContext),
		vscode.workspace.onDidChangeWorkspaceFolders(detectRepositories),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration('jj-lens.jjPath') || event.affectsConfiguration('jj-lens.scanDepth')) {
				void detectRepositories();
			} else if (event.affectsConfiguration('jj-lens')) {
				void refresh();
			}
		}),
		// jj only notices working-copy edits when a command runs, so nudge it on save and refocus.
		vscode.workspace.onDidSaveTextDocument((document) => {
			if (repo?.contains(document.uri)) {
				repo.notifyChanged();
			}
		}),
		vscode.workspace.onDidCreateFiles((event) => {
			if (event.files.some((uri) => repo?.contains(uri))) {
				repo?.notifyChanged();
			}
		}),
		vscode.workspace.onDidDeleteFiles((event) => {
			if (event.files.some((uri) => repo?.contains(uri))) {
				repo?.notifyChanged();
			}
		}),
		vscode.workspace.onDidRenameFiles((event) => {
			if (event.files.some((file) => repo?.contains(file.oldUri) || repo?.contains(file.newUri))) {
				repo?.notifyChanged();
			}
		}),
		...(typeof vscode.window.onDidEndTerminalShellExecution === 'function'
			? [
					vscode.window.onDidEndTerminalShellExecution(() => {
						repo?.notifyChanged();
					}),
				]
			: []),
		vscode.window.onDidChangeWindowState((state) => {
			if (state.focused) {
				repo?.notifyChanged();
			}
		}),
	);

	await detectRepositories();
}

export function deactivate(): void {}
