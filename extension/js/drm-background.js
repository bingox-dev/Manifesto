// Manifesto DRM runtime: EME interception, request metadata and Remote CDM.
import { RemoteCdm } from './remote_cdm.js';
import { PLAYREADY_DEVICE_STORE, activePlayReadyDevice } from './playready-devices.js';
import '../playready/background.js';

const WIDEVINE_SCRIPTS = [
  { id: 'MANIFESTO_DRM_ISOLATED', matches: ['<all_urls>'], js: ['drm/isolated.min.js'], runAt: 'document_start', world: 'ISOLATED', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true },
  { id: 'MANIFESTO_DRM_MAIN', matches: ['<all_urls>'], js: ['drm/bundle.min.js'], runAt: 'document_start', world: 'MAIN', allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true },
];
let scriptQueue = Promise.resolve();

async function desiredScripts() {
  const stored = await chrome.storage.sync.get(['enabled', 'playready_enabled', 'selected', 'selected_remote_cdm', 'device_type']);
  if (stored.playready_enabled === true && await activePlayReadyDevice()) return [];
  if (stored.enabled !== true) return [];
  const name = stored.device_type === 'REMOTE' ? stored.selected_remote_cdm : stored.selected;
  if (!name) return [];
  const device = await chrome.storage.sync.get(name);
  return device[name] ? WIDEVINE_SCRIPTS : [];
}

async function applyScripts() {
  const desired = await desiredScripts();
  const desiredIds = new Set(desired.map(script => script.id));
  const registered = await chrome.scripting.getRegisteredContentScripts();
  const ids = new Set(registered.map(script => script.id));
  const obsolete = [...ids].filter(id => (id.startsWith('MANIFESTO_DRM_') || id.startsWith('MANIFESTO_PR_')) && !desiredIds.has(id));
  if (obsolete.length) await chrome.scripting.unregisterContentScripts({ ids: obsolete });
  const add = desired.filter(script => !ids.has(script.id));
  const update = desired.filter(script => ids.has(script.id));
  if (add.length) await chrome.scripting.registerContentScripts(add);
  if (update.length) await chrome.scripting.updateContentScripts(update);
}

function syncScripts() {
  scriptQueue = scriptQueue.catch(() => {}).then(applyScripts);
  return scriptQueue;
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
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' || (area === 'local' && PLAYREADY_DEVICE_STORE in changes)) syncScripts().catch(console.error);
});
syncScripts().catch(console.error);
