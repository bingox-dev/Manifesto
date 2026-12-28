(() => {
  const marker = Symbol.for('manifesto.playready.bridge');
  if (globalThis[marker]) return;
  globalThis[marker] = true;
  let statuses = {};
  let enabled = false;
  let revision = 0;
  const emptyDiagnostic = () => ({ hookReady: false, keySystem: '', requestState: 'waiting' });
  let diagnostic = emptyDiagnostic();

  // Only the isolated world's extension preference grants access. Events from
  // the page must never grant access or preserve a previous session's state.
  function revokeAccess() {
    revision++;
    enabled = false;
    statuses = {};
    diagnostic = emptyDiagnostic();
  }

  function publishSnapshot() {
    if (!enabled) return;
    chrome.runtime.sendMessage({ type: 'MANIFESTO_PR_FRAME_STATUS', payload: { statuses, diagnostic } }).catch(() => {});
  }

  document.addEventListener('manifesto-pr-diagnostic', event => {
    if (!enabled) return;
    const update = event.detail || {};
    diagnostic = {
      hookReady: update.hookReady === true,
      keySystem: typeof update.keySystem === 'string' ? update.keySystem.slice(0, 100) : '',
      requestState: typeof update.requestState === 'string' ? update.requestState.slice(0, 30) : 'waiting',
    };
    publishSnapshot();
  });
  const allowed = new Set(['MANIFESTO_PR_REQUEST', 'MANIFESTO_PR_RESPONSE']);
  const statusTypes = new Set(['EME_CREATE_MEDIA_KEYS', 'EME_CREATE_SESSION', 'EME_GENERATE_REQUEST', 'EME_LICENSE_REQUEST', 'EME_LICENSE']);

  document.addEventListener('manifesto-pr-request', async event => {
    if (!enabled) return;
    const started = revision;
    const { id, type, payload } = event.detail || {};
    if (typeof id !== 'string' || !allowed.has(type)) return;
    let result;
    try { result = await chrome.runtime.sendMessage({ type, payload }); }
    catch { result = { error: 'PlayReady runtime unavailable' }; }
    if (!enabled || started !== revision) return;
    document.dispatchEvent(new CustomEvent('manifesto-pr-response', { detail: { id, result } }));
  });

  document.addEventListener('manifesto-pr-status', event => {
    if (!enabled) return;
    const { type, success } = event.detail || {};
    if (!statusTypes.has(type) || typeof success !== 'boolean') return;
    statuses[type] = { success };
    publishSnapshot();
    chrome.runtime.sendMessage({ type: 'EME_STATUS_REACTIVE', payload: { type, data: { success } } }).catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'MANIFESTO_PR_PING') sendResponse({ connected: true, statuses, ...diagnostic });
    if (enabled && message?.type === 'EME_STATUS_ACTIVE') sendResponse(statuses);
  });

  async function reflectEnabled() {
    const started = revision;
    try {
      const stored = await chrome.storage.sync.get('playready_enabled');
      if (started !== revision) return;
      if (stored.playready_enabled !== true) revokeAccess();
      enabled = stored.playready_enabled === true;
      document.dispatchEvent(new CustomEvent('manifesto-pr-enabled', { detail: enabled }));
      if (enabled) {
        publishSnapshot();
        document.dispatchEvent(new Event('manifesto-pr-diagnostic-query'));
      }
    } catch {
      if (started === revision) revokeAccess();
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !('playready_enabled' in changes)) return;
    revokeAccess();
    reflectEnabled();
  });
  document.addEventListener('manifesto-pr-ready', reflectEnabled);
  reflectEnabled();
})();
