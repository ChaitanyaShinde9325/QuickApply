# Quick Apply — Chrome Extension

Detects AI assistant responses on supported sites, extracts code blocks with filenames, and injects an **Apply** button that sends edit operations to the VS Code extension.

## Supported sites

- ChatGPT (`chatgpt.com`)
- Claude (`claude.ai`)
- Gemini (`gemini.google.com`)
- Grok (`grok.com`)
- DeepSeek (`chat.deepseek.com`)

## Install (development)

1. Open Chrome → `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** → select the `chrome-extension/` folder
4. The extension loads — the **Q** icon appears in your toolbar.

## How filenames are detected

The extension looks for filenames using three strategies, in order:

1. **Label element** — some AI sites (Claude, DeepSeek) render a filename tab above the code block.
2. **First-line comment** — the AI writes a filename comment as the first line of the code block:
   ```
   // src/app.ts          ← TypeScript / JS style
   # src/app.py           ← Python / shell style
   <!-- index.html -->    ← HTML style
   // File: src/app.ts    ← explicit prefix
   ```
3. **Language class** — renderer sets `language-typescript:src/app.ts` on the `<code>` element.

**Tip:** Prompt your AI to include a filename comment on the first line of every code block, e.g.:
> "Always start every code block with a comment containing only the file path, like `// src/utils.ts`."

## What gets sent

Each code block with a detected filename becomes one operation:

```json
{
  "operations": [
    {
      "type": "FULL_REPLACE",
      "file": "src/utils.ts",
      "content": "// full file content here",
      "language": "typescript"
    }
  ],
  "source": "claude"
}
```

The VS Code extension receives this, shows a diff, and asks you to accept or reject.

## No data leaves your machine

The extension only talks to `localhost:54321`. No cloud, no external backend.
