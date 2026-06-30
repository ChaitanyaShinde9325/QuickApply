'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Process an array of operations against the workspace root.
 * Returns an array of change objects (or error objects) — no VS Code API used here.
 *
 * @param {Array<object>} operations
 * @param {string} root  Absolute path to the workspace folder
 * @returns {Array<{file, proposed, isNew, isDelete, error}>}
 */
function processOperations(operations, root) {
  const results = [];

  for (const op of operations) {
    try {
      results.push(processOne(op, root));
    } catch (err) {
      results.push({ file: op.file ?? '?', error: err.message });
    }
  }

  return results;
}

function processOne(op, root) {
  const { type, file, content, search, newFile } = op;

  if (!file) throw new Error('Missing "file" field');

  // Resolve safely inside the workspace — reject path traversal
  const abs = path.resolve(root, file);
  if (!abs.startsWith(root)) throw new Error(`Path outside workspace: ${file}`);

  switch (type) {
    case 'FULL_REPLACE': {
      if (content === undefined) throw new Error('Missing "content"');
      const exists = fs.existsSync(abs);
      const original = exists ? fs.readFileSync(abs, 'utf8') : '';
      return { file, proposed: content, isNew: !exists, isDelete: false, original };
    }

    case 'SEARCH_REPLACE': {
      if (search === undefined) throw new Error('Missing "search"');
      if (content === undefined) throw new Error('Missing "content"');
      if (!fs.existsSync(abs)) throw new Error(`File not found: ${file}`);
      const original = fs.readFileSync(abs, 'utf8');
      if (!original.includes(search)) {
        throw new Error(`Search text not found in ${file}`);
      }
      // Replace only the FIRST occurrence (deterministic)
      const proposed = original.replace(search, content);
      return { file, proposed, isNew: false, isDelete: false, original };
    }

    case 'CREATE_FILE': {
      if (content === undefined) throw new Error('Missing "content"');
      const exists = fs.existsSync(abs);
      // If the file already exists, treat it as a FULL_REPLACE so the user sees a diff
      const original = exists ? fs.readFileSync(abs, 'utf8') : '';
      return { file, proposed: content, isNew: !exists, isDelete: false, original };
    }

    case 'DELETE_FILE': {
      if (!fs.existsSync(abs)) throw new Error(`File not found: ${file}`);
      const original = fs.readFileSync(abs, 'utf8');
      return { file, proposed: '', isNew: false, isDelete: true, original };
    }

    case 'RENAME_FILE': {
      if (!newFile) throw new Error('Missing "newFile"');
      const newAbs = path.resolve(root, newFile);
      if (!newAbs.startsWith(root)) throw new Error(`New path outside workspace: ${newFile}`);
      if (!fs.existsSync(abs)) throw new Error(`File not found: ${file}`);
      const original = fs.readFileSync(abs, 'utf8');
      // Model as delete old + create new — caller handles two edits
      return {
        file,
        proposed: '',
        isNew: false,
        isDelete: true,
        isRename: true,
        newFile,
        original,
        renameContent: original,
      };
    }

    case 'APPEND': {
      if (content === undefined) throw new Error('Missing "content"');
      const original = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
      const proposed = original.endsWith('\n') || original === ''
        ? original + content
        : original + '\n' + content;
      return { file, proposed, isNew: !fs.existsSync(abs), isDelete: false, original };
    }

    case 'PREPEND': {
      if (content === undefined) throw new Error('Missing "content"');
      const original = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : '';
      const proposed = content.endsWith('\n') ? content + original : content + '\n' + original;
      return { file, proposed, isNew: !fs.existsSync(abs), isDelete: false, original };
    }

    default:
      throw new Error(`Unknown operation type: ${type}`);
  }
}

module.exports = { processOperations };
