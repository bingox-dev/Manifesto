// Manifesto DRM runtime: EME interception, request metadata and Remote CDM.
import { RemoteCdm } from './remote_cdm.js';

const SCRIPT_CONFIGS = [
  { id: 'MANIFESTO_DRM_ISOLATED', matches: ['<all_urls>'], js: ['drm/isolated.min.js'], runAt: 'document_start', world: 'ISOLATED', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true },
  { id: 'MANIFESTO_DRM_MAIN', matches: ['<all_urls>'], js: ['drm/bundle.min.js'], runAt: 'document_start', world: 'MAIN', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true },
];
let registrationPromise = null;

async function isReady() {
  const s = await chrome.storage.sync.get(['enabled', 'selected', 'selected_remote_cdm', 'device_type']);
  if (s.enabled !== true) return false;
  const name = s.device_type === 'REMOTE' ? s.selected_remote_cdm : s.selected;
  if (!name) return false;
  const device = await chrome.storage.sync.get(name);
  return !!device[name];
}

async function syncScripts() {
  if (registrationPromise) return registrationPromise;
  registrationPromise = (async () => {
    try {
      const registered = await chrome.scripting.getRegisteredContentScripts();
      const ids = new Set(registered.map((item) => item.id));
      if (await isReady()) {
        const add = SCRIPT_CONFIGS.filter((item) => !ids.has(item.id));
        const update = SCRIPT_CONFIGS.filter((item) => ids.has(item.id));
        if (add.length) await chrome.scripting.registerContentScripts(add);
        if (update.length) await chrome.scripting.updateContentScripts(update);
      } else {
        const remove = [...ids].filter((id) => id.startsWith('MANIFESTO_DRM_'));
        if (remove.length) await chrome.scripting.unregisterContentScripts({ ids: remove });
      }
    } finally { registrationPromise = null; }
  })();
  return registrationPromise;
}

chrome.webRequest.onBeforeSendHeaders.addListener((details) => {
  if (details.tabId < 0 || details.method !== 'GET') return;
  const headers = {};
  for (const item of details.requestHeaders || []) {
    if (!/^(sec-ch-ua|Sec-Fetch|Accept-|Host$|Connection$)/.test(item.name)) headers[item.name] = item.value || '';
  }
  chrome.tabs.sendMessage(details.tabId, { type: 'MANIFEST_HEADERS', payload: { url: details.url, headers } }).catch(() => {});
}, { urls: ['<all_urls>'] }, ['requestHeaders', 'extraHeaders']);

const remoteSessions = new Map();
async function remoteDevice() {
  const { selected_remote_cdm: name } = await chrome.storage.sync.get('selected_remote_cdm');
  if (!name) throw new Error('No Remote CDM selected in Manifesto settings');
  const stored = await chrome.storage.sync.get(name);
  if (!stored[name]) throw new Error('Selected Remote CDM was not found');
  return stored[name];
}
function session(id) {
  const cdm = remoteSessions.get(id);
  if (!cdm) throw new Error('Unknown Remote CDM session');
  return cdm;
}
async function remoteMessage(type, payload) {
  switch (type) {
    case 'REMOTE_OPEN': {
      const d = await remoteDevice();
      const cdm = await RemoteCdm.open(d.host, d.secret, d.device_name);
      remoteSessions.set(cdm.sessionId, cdm);
      return cdm.sessionId;
    }
    case 'REMOTE_SET_SERVICE_CERTIFICATE':
      await session(payload.sessionId).setServiceCertificate(payload.certificate);
      return true;
    case 'REMOTE_GET_CHALLENGE':
      return session(payload.sessionId).getLicenseChallenge(payload.initData, payload.privacyMode);
    case 'REMOTE_PARSE':
      try { return await session(payload.sessionId).parseLicense(payload.license); }
      finally { remoteSessions.delete(payload.sessionId); }
    default: throw new Error('Unknown Remote CDM message');
  }
}
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string' || !message.type.startsWith('REMOTE_')) return;
  remoteMessage(message.type, message.payload).then((data) => sendResponse({ data })).catch((error) => sendResponse({ error: error?.message || String(error) }));
  return true;
});
chrome.runtime.onInstalled.addListener(syncScripts);
chrome.runtime.onStartup.addListener(syncScripts);
chrome.storage.onChanged.addListener((_changes, area) => { if (area === 'sync') syncScripts().catch(console.error); });
syncScripts().catch(console.error);
