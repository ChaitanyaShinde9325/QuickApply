const VSCODE_PORT = 54321;
const APPLY_ENDPOINT = `http://localhost:${VSCODE_PORT}/apply`;

let currentTabId = null;
let currentFiles = [];
let selected = new Set();
let previewMode = false;
let lastSource = "unknown";

const dot = document.getElementById("dot");
const statusText = document.getElementById("status-text");
const filesView = document.getElementById("files-view");
const emptyState = document.getElementById("empty-state");
const fileList = document.getElementById("file-list");
const opCount = document.getElementById("op-count");
const previewBtn = document.getElementById("preview-btn");
const applySelectedBtn = document.getElementById("apply-selected-btn");
const applyAllBtn = document.getElementById("apply-all-btn");
const panelBody = document.getElementById("panel-body");
const navButtons = document.querySelectorAll(".nav-btn");

async function checkConnection() {
  try {
    const res = await fetch(`http://localhost:${VSCODE_PORT}/ping`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error();
    dot.className = "dot dot--ok";
    statusText.textContent = "Connected";
  } catch {
    dot.className = "dot dot--err";
    statusText.textContent = "Not connected";
  }
}

function applyState(state) {
  currentFiles = state?.blocks || [];
  lastSource = state?.source || lastSource;
  selected = new Set(Array.from(selected).filter((id) => currentFiles.some((o) => o.id === id)));
  render();
}

async function loadActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTabId = tab?.id ?? null;
  if (currentTabId == null) {
    applyState(null);
    return;
  }
  chrome.runtime.sendMessage({ type: "QA_GET_STATE", tabId: currentTabId }, (state) => {
    applyState(state);
  });
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "QA_STATE_UPDATED" && msg.tabId === currentTabId) {
    applyState(msg.state);
  }
});

chrome.tabs.onActivated.addListener(() => loadActiveTab());
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === currentTabId && changeInfo.status === "complete") loadActiveTab();
});

function getEffectiveFile(op) {
  const input = document.getElementById(`qa-file-${op.id}`);
  if (input) return input.value.trim();
  return op.file || "";
}

function buildOperation(op) {
  return { type: op.type, file: getEffectiveFile(op), content: op.content, language: op.language };
}

function render() {
  opCount.textContent = `${currentFiles.length} Operation${currentFiles.length !== 1 ? "s" : ""}`;

  if (currentFiles.length === 0) {
    emptyState.style.display = "block";
    fileList.style.display = "none";
  } else {
    emptyState.style.display = "none";
    fileList.style.display = "block";
    fileList.innerHTML = "";

    for (const op of currentFiles) {
      const row = document.createElement("div");
      row.className = "file-row";

      const top = document.createElement("div");
      top.className = "file-row-top";

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = selected.has(op.id);
      cb.addEventListener("change", () => {
        if (cb.checked) selected.add(op.id);
        else selected.delete(op.id);
        applySelectedBtn.disabled = selected.size === 0;
      });

      let nameEl;
      if (op.file) {
        nameEl = document.createElement("span");
        nameEl.className = "file-name";
        nameEl.textContent = op.file;
        nameEl.title = op.file;
      } else {
        nameEl = document.createElement("input");
        nameEl.className = "file-name";
        nameEl.id = `qa-file-${op.id}`;
        nameEl.placeholder = "Choose destination file…";
        nameEl.style.border = "1px solid #e0e0e0";
        nameEl.style.borderRadius = "5px";
        nameEl.style.padding = "2px 6px";
        nameEl.style.font = "inherit";
      }

      const conf = document.createElement("span");
      conf.className = "file-confidence";
      conf.textContent = op.file ? `${op.confidence}%` : "unresolved";

      top.append(cb, nameEl, conf);
      row.appendChild(top);

      const meta = document.createElement("div");
      meta.className = "file-meta";
      meta.textContent = `${op.type} · ${op.language || "plain"} · ${op.stage}`;
      row.appendChild(meta);

      if (previewMode) {
        const pre = document.createElement("pre");
        pre.className = "file-preview";
        pre.textContent = op.content;
        row.appendChild(pre);
      }

      fileList.appendChild(row);
    }
  }

  applySelectedBtn.disabled = selected.size === 0;
}

async function applyOperations(ops, btn) {
  const valid = ops.filter((o) => o.file);
  if (valid.length === 0) return;
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Applying…";

  try {
    const res = await fetch(APPLY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operations: valid, source: lastSource }),
    });
    if (!res.ok) throw new Error(await res.text());
    btn.textContent = "✓ Applied";
  } catch {
    btn.textContent = "Error — see VS Code";
  } finally {
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = original;
    }, 2500);
  }
}

previewBtn.addEventListener("click", () => {
  previewMode = !previewMode;
  previewBtn.textContent = previewMode ? "Hide Preview" : "Preview";
  render();
});

applySelectedBtn.addEventListener("click", () => {
  const ops = currentFiles.filter((o) => selected.has(o.id)).map(buildOperation);
  applyOperations(ops, applySelectedBtn);
});

applyAllBtn.addEventListener("click", () => {
  const ops = currentFiles.map(buildOperation);
  applyOperations(ops, applyAllBtn);
});

navButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    navButtons.forEach((b) => b.classList.remove("nav-active"));
    btn.classList.add("nav-active");

    if (btn.dataset.view === "files") {
      filesView.style.display = "block";
      panelBody.style.display = "none";
    } else {
      filesView.style.display = "none";
      panelBody.style.display = "block";
      panelBody.textContent = `${btn.dataset.label} — coming soon`;
    }
  });
});

checkConnection();
loadActiveTab();
setInterval(checkConnection, 5000);