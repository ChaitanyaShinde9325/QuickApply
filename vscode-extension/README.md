# Quick Apply — VS Code Extension

Listens for incoming code edit operations from the Chrome extension and applies them to your workspace with a diff preview.

## How it works

1. A tiny HTTP server starts on `localhost:54321` when VS Code opens.
2. The Chrome extension sends edit operations (POST `/apply`).
3. VS Code opens a diff editor for each changed file.
4. You click **Accept All** or **Reject All** in the dialog.
5. Changes are written. Done.

## Install (development)

```bash
cd vscode-extension
npm install           # installs @vscode/vsce for packaging
npm run package       # produces quick-apply-0.1.0.vsix
```

Then in VS Code: **Extensions → ⋯ → Install from VSIX…** → pick the `.vsix`.

## Settings

| Setting | Default | Description |
|---|---|---|
| `quickApply.port` | `54321` | Port the server listens on. Must match `chrome-extension/manifest.json` host_permissions. |

## Commands

| Command | Description |
|---|---|
| `Quick Apply: Start Server` | Start (or restart) the local server |
| `Quick Apply: Stop Server` | Stop the server |

## Supported operations

| Type | Description |
|---|---|
| `FULL_REPLACE` | Replace entire file content |
| `SEARCH_REPLACE` | Find exact string and replace first occurrence |
| `CREATE_FILE` | Create a new file |
| `DELETE_FILE` | Delete a file (with diff review) |
| `RENAME_FILE` | Rename a file |
| `APPEND` | Append content to end of file |
| `PREPEND` | Prepend content to start of file |

## No dependencies

The extension uses only:
- VS Code Extension API (built-in)
- Node.js `http` module (built-in)
- Node.js `fs` and `path` (built-in)

No npm runtime dependencies.
