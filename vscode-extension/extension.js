'use strict';

const vscode = require('vscode');
const path = require('path');
const { startServer, stopServer } = require('./server');
const { processOperations } = require('./applyEngine');

let server = null;
let statusBar = null;

// Virtual document provider — serves proposed file content for diff view
class ProposedContentProvider {
  constructor() {
    this._contents = new Map();
    this._emitter = new vscode.EventEmitter();
    this.onDidChange = this._emitter.event;
  }
  set(uri, content) {
    this._contents.set(uri.toString(), content);
    this._emitter.fire(uri);
  }
  delete(uri) {
    this._contents.delete(uri.toString());
  }
  clear(prefix) {
    for (const key of this._contents.keys()) {
      if (!prefix || key.includes(prefix)) this._contents.delete(key);
    }
  }
  provideTextDocumentContent(uri) {
    return this._contents.get(uri.toString()) ?? '';
  }
}

const provider = new ProposedContentProvider();

function getWorkspaceRoot() {
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length > 0 ? folders[0].uri.fsPath : null;
}

async function handleApply(request) {
  const root = getWorkspaceRoot();
  if (!root) {
    vscode.window.showErrorMessage('Quick Apply: No workspace folder open.');
    return;
  }

  const results = processOperations(request.operations, root);
  const errors = results.filter((r) => r.error);
  const changes = results.filter((r) => !r.error);

  if (errors.length > 0) {
    const msg = errors.map((e) => `${e.file}: ${e.error}`).join('\n');
    vscode.window.showErrorMessage(`Quick Apply — ${errors.length} error(s):\n${msg}`);
  }

  if (changes.length === 0) return;

  // Open a diff tab for each changed file
  const diffItems = [];
  for (const change of changes) {
    const proposed = vscode.Uri.parse(`quick-apply://proposed/${encodeURIComponent(change.file)}`);
    provider.set(proposed, change.proposed);

    if (change.isNew) {
      // New file: diff empty vs proposed
      const empty = vscode.Uri.parse(`quick-apply://empty/${encodeURIComponent(change.file)}`);
      provider.set(empty, '');
      await vscode.commands.executeCommand('vscode.diff', empty, proposed, `Quick Apply [new]: ${change.file}`);
      diffItems.push({ change, proposed, empty });
    } else if (change.isDelete) {
      // Deletion: diff original vs empty
      const original = vscode.Uri.file(path.join(root, change.file));
      const empty = vscode.Uri.parse(`quick-apply://empty/${encodeURIComponent(change.file)}`);
      provider.set(empty, '');
      await vscode.commands.executeCommand('vscode.diff', original, empty, `Quick Apply [delete]: ${change.file}`);
      diffItems.push({ change, proposed, empty, original });
    } else {
      // Modification: diff original vs proposed
      const original = vscode.Uri.file(path.join(root, change.file));
      await vscode.commands.executeCommand('vscode.diff', original, proposed, `Quick Apply: ${change.file}`);
      diffItems.push({ change, proposed, original });
    }
  }

  // Single accept/reject dialog for all changes
  const fileList = changes
    .map((c) => `${c.isNew ? '[new]' : c.isDelete ? '[delete]' : '[edit]'} ${c.file}`)
    .join('\n');

  const choice = await vscode.window.showInformationMessage(
    `Quick Apply — ${changes.length} file(s) ready:\n\n${fileList}`,
    { modal: true },
    'Accept All',
    'Reject All'
  );

  // Clean up diff tabs and virtual docs
  await closeDiffEditors();
  for (const item of diffItems) {
    provider.delete(item.proposed);
    if (item.empty) provider.delete(item.empty);
  }

  if (choice !== 'Accept All') return;

  // Apply all changes
  const edit = new vscode.WorkspaceEdit();
  for (const { change } of diffItems) {
    const fileUri = vscode.Uri.file(path.join(root, change.file));
    if (change.isNew) {
      edit.createFile(fileUri, { contents: Buffer.from(change.proposed, 'utf8'), overwrite: false });
    } else if (change.isDelete) {
      edit.deleteFile(fileUri);
    } else {
      const doc = await vscode.workspace.openTextDocument(fileUri);
      const fullRange = new vscode.Range(
        doc.positionAt(0),
        doc.positionAt(doc.getText().length)
      );
      edit.replace(fileUri, fullRange, change.proposed);
    }
  }

  const ok = await vscode.workspace.applyEdit(edit);
  if (ok) {
    vscode.window.showInformationMessage(`Quick Apply: Applied ${changes.length} file(s) ✓`);
  } else {
    vscode.window.showErrorMessage('Quick Apply: Failed to apply changes.');
  }
}

async function closeDiffEditors() {
  // Close any tabs whose URI uses the quick-apply scheme
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input;
      if (
        input instanceof vscode.TabInputTextDiff &&
        (input.modified.scheme === 'quick-apply' || input.original.scheme === 'quick-apply')
      ) {
        await vscode.window.tabGroups.close(tab);
      }
    }
  }
}

async function startExtensionServer() {
  if (server) return;
  const port = vscode.workspace.getConfiguration('quickApply').get('port', 54321);
  try {
    server = await startServer(port, handleApply);
    statusBar.text = '$(check) Quick Apply';
    statusBar.tooltip = `Quick Apply listening on port ${port}\nClick to stop`;
    statusBar.command = 'quickApply.stop';
    statusBar.show();
  } catch (err) {
    vscode.window.showErrorMessage(`Quick Apply: Could not start — ${err.message}`);
  }
}

function stopExtensionServer() {
  if (!server) return;
  stopServer(server);
  server = null;
  statusBar.text = '$(circle-slash) Quick Apply';
  statusBar.tooltip = 'Quick Apply stopped. Click to restart.';
  statusBar.command = 'quickApply.start';
}

/** @param {vscode.ExtensionContext} context */
/** @param {vscode.ExtensionContext} context */
function activate(context) {

  console.log("Quick Apply activated");

  // Register the virtual document provider
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      'quick-apply',
      provider
    )
  );

  // Status bar item
  statusBar = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );

  statusBar.text = '$(sync~spin) Quick Apply';
  statusBar.tooltip = 'Quick Apply starting…';
  statusBar.show();

  context.subscriptions.push(statusBar);

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand(
      'quickApply.start',
      startExtensionServer
    ),

    vscode.commands.registerCommand(
      'quickApply.stop',
      stopExtensionServer
    )
  );

  // Auto start server
  startExtensionServer();
}

function deactivate() {
  stopExtensionServer();
}

module.exports = {
  activate,
  deactivate
};