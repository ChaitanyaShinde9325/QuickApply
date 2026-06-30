// Quick Apply — Background Service Worker

const VSCODE_PORT = 54321;
const RESOLVE_ENDPOINT = `http://localhost:${VSCODE_PORT}/resolve`;
const APPLY_ENDPOINT = `http://localhost:${VSCODE_PORT}/apply`;

const tabState = new Map(); // tabId -> { blocks, source, updatedAt }

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

function broadcastState(tabId, state) {
  chrome.runtime.sendMessage({ type: "QA_STATE_UPDATED", tabId, state }).catch(() => {});
}

async function resolveRemote(block) {
  try {
    const res = await fetch(RESOLVE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: block.content,
        language: block.language,
        symbols: block.symbols,
        hint: block.file,
      }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.file) return null;
    return { file: data.file, confidence: data.confidence ?? 60, stage: data.stage || "workspace-search" };
  } catch {
    return null;
  }
}

async function applyRemote(operations, source) {
  try {
    const res = await fetch(APPLY_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operations, source }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { ok: false, error: await res.text() };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg?.type) {
    case "QA_BLOCKS_DETECTED": {
      const tabId = sender.tab?.id;
      if (tabId == null) return;
      const state = { blocks: msg.blocks, source: msg.source, updatedAt: Date.now() };
      tabState.set(tabId, state);
      broadcastState(tabId, state);
      return;
    }

    case "QA_GET_STATE": {
      sendResponse(tabState.get(msg.tabId) || null);
      return;
    }

    case "QA_CLEAR_STATE": {
      tabState.delete(msg.tabId);
      return;
    }

    case "QA_QUEUE_OPERATION": {
      const tabId = sender.tab?.id;
      if (tabId == null) return;
      const state = tabState.get(tabId) || { blocks: [], source: msg.block?.source, updatedAt: 0 };
      const idx = state.blocks.findIndex((b) => b.id === msg.block.id);
      if (idx !== -1) state.blocks[idx] = msg.block;
      else state.blocks.push(msg.block);
      state.updatedAt = Date.now();
      tabState.set(tabId, state);
      broadcastState(tabId, state);
      return;
    }

    case "QA_RESOLVE": {
      resolveRemote(msg.block).then(sendResponse).catch(() => sendResponse(null));
      return true; // keep channel open for async response
    }

    case "QA_APPLY": {
      applyRemote(msg.operations, msg.source)
        .then(sendResponse)
        .catch((e) => sendResponse({ ok: false, error: String(e) }));
      return true;
    }

    case "QA_OPEN_SIDE_PANEL": {
      const tabId = sender.tab?.id;
      if (tabId != null) chrome.sidePanel.open({ tabId }).catch(() => {});
      return;
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => tabState.delete(tabId));

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    tabState.delete(tabId);
    broadcastState(tabId, null);
  }
});