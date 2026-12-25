// Live license progress inside the popup and side panel.
const statusPanel = document.getElementById('drmLicenseStatus');
let statusTabId = null;
let refreshId = 0;

function resetStatuses() {
  for (const cell of statusPanel.querySelectorAll('.drm-step')) {
    cell.classList.remove('ok', 'fail');
    cell.classList.add('pending');
    cell.title = `${cell.dataset.eme} — waiting`;
  }
}

function setStatus(type, status) {
  const cell = statusPanel.querySelector(`[data-eme="${CSS.escape(type)}"]`);
  if (!cell) return;
  cell.classList.remove('ok', 'fail', 'pending');
  cell.classList.add(status?.success ? 'ok' : 'fail');
  cell.title = `${type} — ${status?.success ? 'success' : 'failed'}`;
}

async function refreshStatuses() {
  const requestId = ++refreshId;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (requestId !== refreshId) return;
    statusTabId = tab?.id ?? null;
    resetStatuses();
    if (statusTabId === null) return;
    const statuses = await chrome.tabs.sendMessage(statusTabId, { type: 'EME_STATUS_ACTIVE' });
    if (requestId !== refreshId) return;
    for (const [type, status] of Object.entries(statuses || {})) setStatus(type, status);
  } catch { /* The active page has no compatible content script. */ }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type === 'EME_STATUS_REACTIVE' && sender.tab?.id === statusTabId) {
    setStatus(message.payload.type, message.payload.data);
  }
});

if (document.body.dataset.view === 'sidepanel') {
  chrome.tabs.onActivated.addListener(refreshStatuses);
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (id === statusTabId && change.status === 'complete') refreshStatuses();
  });
}

refreshStatuses();
