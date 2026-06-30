/**
 * Quick Apply — Content Script v2
 * Universal code block detection + Resolution Engine
 *
 * Every code block on the page receives Copy + Apply, regardless of
 * whether a filename was detected. The Resolution Engine assigns a
 * confidence score using a priority chain (explicit filename ->
 * context mention -> remote workspace resolution) and the Apply
 * button acts on that confidence: apply automatically, hand off to
 * the side panel with a suggestion, or ask the user to pick a file.
 */

const HIGH_THRESHOLD = 85;
const MEDIUM_THRESHOLD = 40;

const SITE_CONFIG = {
  "chatgpt.com": { messageSelector: '[data-message-author-role="assistant"]', source: "chatgpt" },
  "chat.openai.com": { messageSelector: '[data-message-author-role="assistant"]', source: "chatgpt" },
  "claude.ai": { messageSelector: '[data-is-streaming="false"] .font-claude-message', source: "claude" },
  "gemini.google.com": { messageSelector: "model-response", source: "gemini" },
  "grok.com": { messageSelector: '[data-message-author-role="assistant"]', source: "grok" },
  "x.com": { messageSelector: '[data-message-author-role="assistant"]', source: "grok" },
  "chat.deepseek.com": { messageSelector: '[class*="ds-message-container"]', source: "deepseek" },
};

function getSiteConfig() {
  const host = location.hostname;
  for (const [domain, cfg] of Object.entries(SITE_CONFIG)) {
    if (host.endsWith(domain)) return cfg;
  }
  return { messageSelector: '[data-message-author-role="assistant"]', source: "unknown" };
}

let config;

// ---------- helpers ----------

function isFilePath(str) {
  return /[\w./-]+\.\w{1,15}$/.test(str) && !str.includes(" ");
}

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function getLanguage(codeEl) {
  const langClass = Array.from(codeEl.classList).find((c) => c.startsWith("language-"));
  if (!langClass) return "";
  return langClass.replace("language-", "").split(":")[0];
}

const FIRST_LINE_PATTERNS = [
  /^\/\/\s*[Ff]ile[:\s]/,
  /^#\s*[Ff]ile[:\s]/,
  /^<!--\s*[Ff]ile[:\s]/,
  /^\/\/\s*[\w./-]+\.\w{1,10}$/,
  /^#\s*[\w./-]+\.\w{1,10}$/,
  /^<!--\s*[\w./-]+\.\w{1,10}\s*-->$/,
];

function getCodeContent(codeEl) {
  let text = codeEl.textContent || "";
  const lines = text.split("\n");
  if (FIRST_LINE_PATTERNS.some((p) => p.test(lines[0].trim()))) {
    text = lines.slice(1).join("\n");
  }
  return text.trimEnd();
}

// ---------- Priority 1: explicit filename in the code block itself ----------

function extractExplicitFilename(codeEl) {
  const pre = codeEl.closest("pre");
  if (!pre) return null;

  const container = pre.closest("[class]") || pre.parentElement;
  const labelEl = container?.querySelector(
    '[class*="filename"], [class*="filepath"], [class*="file-name"], [class*="file-tab"], [class*="code-title"]'
  );
  if (labelEl) {
    const text = labelEl.textContent.trim();
    if (isFilePath(text)) return { filename: text, confidence: 100, stage: "explicit-label" };
  }

  const firstLine = (codeEl.textContent || "").split("\n")[0].trim();
  const commentPatterns = [
    /^\/\/\s*[Ff]ile[:\s]+(.+)$/,
    /^#\s*[Ff]ile[:\s]+(.+)$/,
    /^<!--\s*[Ff]ile[:\s]+(.+?)\s*-->$/,
    /^\/\/\s*([\w./-]+\.\w{1,10})$/,
    /^#\s*([\w./-]+\.\w{1,10})$/,
    /^<!--\s*([\w./-]+\.\w{1,10})\s*-->$/,
  ];
  for (const pat of commentPatterns) {
    const m = firstLine.match(pat);
    if (m && isFilePath(m[1].trim())) return { filename: m[1].trim(), confidence: 100, stage: "explicit-comment" };
  }

  const langClass = Array.from(codeEl.classList).find((c) => c.startsWith("language-"));
  if (langClass) {
    const raw = langClass.replace("language-", "");
    const colonIdx = raw.indexOf(":");
    if (colonIdx !== -1) {
      const path = raw.slice(colonIdx + 1);
      if (isFilePath(path)) return { filename: path, confidence: 90, stage: "explicit-langclass" };
    }
  }

  return null;
}

// ---------- Priority 2: filename mentioned in the surrounding explanation ----------

const CODE_EXT =
  "(?:js|jsx|ts|tsx|mjs|cjs|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|css|scss|less|html|htm|json|ya?ml|md|sh|bash|sql|vue|svelte|php)";

const MENTION_PATTERNS = [
  new RegExp("\\b(?:modify|update|edit|create|open|in|inside|within|to)\\s+`?([\\w./-]+\\." + CODE_EXT + ")`?", "i"),
  new RegExp("`([\\w./-]+\\." + CODE_EXT + ")`"),
  new RegExp("\\b([\\w./-]+\\." + CODE_EXT + ")\\b"),
];

function blockContainer(preEl, messageEl) {
  let node = preEl;
  while (node.parentElement && node.parentElement !== messageEl) {
    const tag = node.parentElement.tagName;
    if (tag === "P" || tag === "DIV" || tag === "LI" || node.parentElement === messageEl) break;
    node = node.parentElement;
  }
  return node;
}

function textNear(preEl, messageEl) {
  const container = blockContainer(preEl, messageEl);
  const parts = [];

  let sib = container.previousElementSibling;
  let steps = 0;
  while (sib && steps < 2) {
    if (sib.tagName !== "PRE" && !sib.querySelector?.("pre")) parts.unshift(sib.textContent);
    sib = sib.previousElementSibling;
    steps++;
  }

  const next = container.nextElementSibling;
  if (next && next.tagName !== "PRE" && !next.querySelector?.("pre")) parts.push(next.textContent);

  return parts.join("\n");
}

function findMentionedFilename(preEl, messageEl) {
  const text = textNear(preEl, messageEl);
  if (!text) return null;
  for (let i = 0; i < MENTION_PATTERNS.length; i++) {
    const m = text.match(MENTION_PATTERNS[i]);
    if (m && isFilePath(m[1])) {
      return { filename: m[1], confidence: i < 2 ? 85 : 65, stage: "context-mention" };
    }
  }
  return null;
}

// ---------- Symbol extraction (feeds Priority 3+ via the resolve endpoint) ----------

function extractSymbols(content, language) {
  const symbols = { functions: [], classes: [], exports: [], imports: [], cssSelectors: [], htmlIds: [] };
  let m;

  const fnPatterns = [
    /\bfunction\s+([A-Za-z_$][\w$]*)/g,
    /\bdef\s+([A-Za-z_][\w]*)\s*\(/g,
    /\bfunc\s+([A-Za-z_][\w]*)\s*\(/g,
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(?[^)]*\)?\s*=>/g,
  ];
  for (const re of fnPatterns) while ((m = re.exec(content))) symbols.functions.push(m[1]);

  const classRe = /\bclass\s+([A-Za-z_$][\w$]*)/g;
  while ((m = classRe.exec(content))) symbols.classes.push(m[1]);

  const exportPatterns = [
    /\bexport\s+(?:default\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g,
    /\bmodule\.exports\.([A-Za-z_$][\w$]*)\s*=/g,
  ];
  for (const re of exportPatterns) while ((m = re.exec(content))) symbols.exports.push(m[1]);

  const importPatterns = [
    /\bimport\s+.*?\s+from\s+["']([^"']+)["']/g,
    /\brequire\(["']([^"']+)["']\)/g,
    /^\s*from\s+([\w.]+)\s+import/gm,
  ];
  for (const re of importPatterns) while ((m = re.exec(content))) symbols.imports.push(m[1]);

  if (language === "css" || language === "scss" || /[.#][\w-]+\s*\{/.test(content)) {
    const cssRe = /([.#][A-Za-z_-][\w-]*)\s*\{/g;
    while ((m = cssRe.exec(content))) symbols.cssSelectors.push(m[1]);
  }

  const idRe = /\bid=["']([\w-]+)["']/g;
  while ((m = idRe.exec(content))) symbols.htmlIds.push(m[1]);

  for (const k of Object.keys(symbols)) symbols[k] = [...new Set(symbols[k])];
  return symbols;
}

// ---------- Resolution Engine: build a candidate descriptor for one block ----------

function describeCodeBlock(codeEl, messageEl, id) {
  const content = getCodeContent(codeEl);
  const language = getLanguage(codeEl);

  let resolved = extractExplicitFilename(codeEl);
  if (!resolved) {
    const pre = codeEl.closest("pre");
    resolved = pre ? findMentionedFilename(pre, messageEl) : null;
  }

  return {
    id,
    type: "FULL_REPLACE",
    file: resolved?.filename ?? null,
    confidence: resolved?.confidence ?? 0,
    stage: resolved?.stage ?? "unresolved",
    content,
    language,
    symbols: extractSymbols(content, language),
    contentHash: hashStr(content),
  };
}

// ---------- Apply ----------

function toOperation(block) {
  return { type: block.type, file: block.file, content: block.content, language: block.language };
}

async function handleApply(codeEl, messageEl, id, btn) {
  const original = btn.textContent;
  btn.disabled = true;

  let block = describeCodeBlock(codeEl, messageEl, id);

  if (!block.file || block.confidence < HIGH_THRESHOLD) {
    btn.textContent = "Resolving…";
    const remote = await chrome.runtime.sendMessage({ type: "QA_RESOLVE", block }).catch(() => null);
    if (remote?.file) {
      block = { ...block, file: remote.file, confidence: remote.confidence ?? 60, stage: remote.stage || "workspace-search" };
    }
  }

  if (block.file && block.confidence >= HIGH_THRESHOLD) {
    btn.textContent = "Applying…";
    const result = await chrome.runtime
      .sendMessage({ type: "QA_APPLY", operations: [toOperation(block)], source: config.source })
      .catch((e) => ({ ok: false, error: String(e) }));
    btn.textContent = result?.ok ? "✓ Applied" : "Error — see panel";
    btn.classList.add(result?.ok ? "quick-apply-btn--success" : "quick-apply-btn--error");
  } else {
    await chrome.runtime.sendMessage({ type: "QA_QUEUE_OPERATION", block }).catch(() => {});
    await chrome.runtime.sendMessage({ type: "QA_OPEN_SIDE_PANEL" }).catch(() => {});
    btn.textContent = block.file && block.confidence >= MEDIUM_THRESHOLD ? "Sent to panel" : "Choose in panel";
  }

  setTimeout(() => {
    btn.disabled = false;
    btn.textContent = original;
    btn.classList.remove("quick-apply-btn--success", "quick-apply-btn--error");
  }, 2500);
}

function ensureButtons(codeEl, messageEl, id) {
  const pre = codeEl.closest("pre");
  if (!pre || pre.dataset.qaInjected) return;
  pre.dataset.qaInjected = "1";

  const wrapper = document.createElement("div");
  wrapper.className = "quick-apply-wrapper";

  const copyBtn = document.createElement("button");
  copyBtn.className = "quick-apply-btn quick-apply-btn--copy";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", () => {
    navigator.clipboard.writeText(getCodeContent(codeEl)).then(() => {
      const t = copyBtn.textContent;
      copyBtn.textContent = "Copied";
      setTimeout(() => (copyBtn.textContent = t), 1500);
    });
  });

  const applyBtn = document.createElement("button");
  applyBtn.className = "quick-apply-btn quick-apply-btn--apply";
  applyBtn.textContent = "Apply";
  applyBtn.addEventListener("click", () => handleApply(codeEl, messageEl, id, applyBtn));

  wrapper.append(copyBtn, applyBtn);
  pre.insertAdjacentElement("afterend", wrapper);
}

// ---------- Collection / reporting ----------

function collectAllBlocks() {
  if (!config) return [];
  const messages = document.querySelectorAll(config.messageSelector);
  const blocks = [];
  messages.forEach((messageEl, messageIndex) => {
    const codeEls = Array.from(messageEl.querySelectorAll("pre code"));
    codeEls.forEach((codeEl, blockIndex) => {
      const id = `${config.source}-${messageIndex}-${blockIndex}`;
      blocks.push(describeCodeBlock(codeEl, messageEl, id));
      ensureButtons(codeEl, messageEl, id);
    });
  });
  return blocks;
}

let sendTimer = null;
let lastSignature = "";

function scheduleSend() {
  clearTimeout(sendTimer);
  sendTimer = setTimeout(sendDetectedBlocks, 250);
}

function sendDetectedBlocks() {
  const blocks = collectAllBlocks();
  const signature = JSON.stringify(blocks.map((b) => [b.id, b.contentHash, b.file, b.confidence]));
  if (signature === lastSignature) return;
  lastSignature = signature;

  chrome.runtime.sendMessage({ type: "QA_BLOCKS_DETECTED", blocks, source: config.source }).catch(() => {});
}

function init() {
  config = getSiteConfig();
  const observer = new MutationObserver(scheduleSend);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  scheduleSend();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}