// Live license progress inside the popup and side panel.
const statusPanel = document.getElementById('drmLicenseStatus');
const diagnosticLine = document.getElementById('drmDiagnostic');
let statusTabId = null;
let activeEngine = 'off';
let refreshId = 0;

function showDiagnostic(text = '', warning = false) {
  diagnosticLine.textContent = text;
  diagnosticLine.hidden = !text;
  diagnosticLine.classList.toggle('warning', warning);
}

function reflectPlayReady(snapshot = {}) {
  switch (snapshot.requestState) {
    case 'prd-invalid':
      showDiagnostic('The selected PRD is invalid or unsupported (complete v2/v3 files are required).', true);
      return;
    case 'challenge-failed':
      showDiagnostic('PlayReady challenge detected, but processing failed. Check the selected PRD.', true);
      return;
    case 'license-failed':
      showDiagnostic('PlayReady license response received, but key extraction failed.', true);
      return;
    case 'non-playready-message':
      showDiagnostic('EME message received without a PlayReady challenge.');
      return;
    case 'unsupported':
      showDiagnostic(`The player EME request was rejected${snapshot.keySystem ? ` (${snapshot.keySystem})` : ''}.`, true);
      return;
    case 'rejected':
      showDiagnostic('The player EME request failed before a session was created.', true);
      return;
    case 'no-eme':
      showDiagnostic('EME is unavailable in this player frame.', true);
      return;
    case 'challenge-recognized':
      showDiagnostic('PlayReady challenge received. Processing…');
      return;
    case 'challenge-processed':
      showDiagnostic('PlayReady challenge processed. Waiting for license response.');
      return;
    case 'license-processed':
      showDiagnostic();
      return;
  }
  if (!snapshot.connected) {
    showDiagnostic('Reload the player page after enabling PlayReady.');
  } else if (!snapshot.hookReady) {
    showDiagnostic('PlayReady hooks are not ready in this player frame.', true);
  } else {
    showDiagnostic('Waiting for a PlayReady license message.');
  }
}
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
    const [[tab], stored] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      chrome.storage.sync.get(['enabled', 'playready_enabled']),
    ]);
    if (requestId !== refreshId) return;
    activeEngine = stored.playready_enabled ? 'playready' : stored.enabled ? 'widevine' : 'off';
    document.getElementById('drmEngine').textContent = activeEngine === 'playready' ? 'PlayReady' : activeEngine === 'widevine' ? 'Widevine' : 'Off';
    statusTabId = tab?.id ?? null;
    resetStatuses();
    showDiagnostic();
    if (activeEngine === 'playready') {
      const snapshot = statusTabId === null ? {} : await chrome.runtime.sendMessage({ type: 'MANIFESTO_PR_GET_STATUS', tabId: statusTabId }).catch(() => ({}));
      if (requestId !== refreshId) return;
      for (const [type, status] of Object.entries(snapshot?.statuses || {})) setStatus(type, status);
      reflectPlayReady(snapshot || {});
    } else if (statusTabId !== null && activeEngine === 'widevine') {
      const statuses = await chrome.tabs.sendMessage(statusTabId, { type: 'EME_STATUS_ACTIVE' }).catch(() => ({}));
      if (requestId !== refreshId) return;
      for (const [type, status] of Object.entries(statuses || {})) setStatus(type, status);
    }
  } catch { /* The active page has no compatible content script. */ }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.tab?.id !== statusTabId || activeEngine === 'off') return;
  if (message?.type === 'EME_STATUS_REACTIVE') {
    setStatus(message.payload.type, message.payload.data);

  } else if (activeEngine === 'playready' && message?.type === 'MANIFESTO_PR_FRAME_STATUS') {
    const { statuses = {}, diagnostic = {} } = message.payload || {};
    for (const [type, status] of Object.entries(statuses)) setStatus(type, status);
    reflectPlayReady({ connected: true, statuses, ...diagnostic });
  }
});

if (document.body.dataset.view === 'sidepanel') {
  chrome.tabs.onActivated.addListener(refreshStatuses);
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (id === statusTabId && change.status === 'complete') refreshStatuses();
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && ('enabled' in changes || 'playready_enabled' in changes)) refreshStatuses();
});
refreshStatuses();
