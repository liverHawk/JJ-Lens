# Change Log

All notable changes to the "jj-lens" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

## [0.1.0] - 2026-12-26

### Added

- **Recursive Repository Discovery**: Automatically scans inside opened workspace folders (up to `jj-lens.scanDepth`, default `6`) to detect nested `.jj` repositories as well as secondary workspaces.
- **Repository Switching**: Added `JJ Lens: Switch Repository…` (`jj-lens.selectRepository`) command, a view title switch button when multiple repositories exist, and a repository selector dropdown in the JJ Lens Studio header.
- **Repository Location Display**: Shows the active repository's relative location within the workspace and full path in the Working Copy sidebar, status bar, and JJ Lens Studio header.

### Changed

- Updated `activationEvents` to `workspaceContains:**/.jj` so the extension activates even when `.jj` is in a subdirectory.
- `Refresh` now rescans workspace folders for newly initialized or removed `.jj` repositories.

## [0.0.1] - 2026-11-17

### Added

- **JJ Lens Studio**: Visual commit graph with drag-and-drop rebase / squash / merge / parallelize and Before/After previews, a revision inspector (description, file-level split / move / discard, bookmarks, evolution log), an operations timeline, illustrated concepts, a command atlas, recipes, a Git comparison table, and a revset cheat sheet.
- **Command Learning Bar**: Shows the underlying `jj` CLI command and option explanations behind every action with one-click copy.
- **Bilingual UI**: Full Japanese and English UI switcher inside JJ Lens Studio.
- **Sidebar & Status Bar**: `Working Copy (@)` tree view, `Quick Actions & Guide` tree view, and `@` status bar item.
- **Jujutsu Commands**: `openStudio`, `new`, `newMerge`, `commit`, `edit`, `describe`, `abandon`, `squash`, `absorb`, `split`, `duplicate`, `rebase`, `parallelize`, `bookmarkSet`, `bookmarkDelete`, `gitFetch`, `gitPush`, `gitPushRevision`, `undo`, `setRevset`, `openDiff`, `openFile`, and `restoreFile`.
