// Local adapter for the supplied PlayreadyProxy2 runtime.
import { DOMParser, XMLSerializer } from './jsplayready/xmldom.min.js';
import { Cdm } from './jsplayready/cdm.js';
import { Utils } from './jsplayready/utils.js';
import { utils } from './jsplayready/noble-curves.min.js';
import { activePlayReadyDevice, parsePrdDevice } from '../js/playready-devices.js';
import { normalizeKid, protection } from '../js/core/manifest.js';

const sessions = new Map();
let recordQueue = Promise.resolve();
const maxPayloadLength = 8 * 1024 * 1024;
const streamTypes = new Set(['HLS', 'DASH', 'MSS']);

function sessionKey(sender, id) {
  return `${sender.tab.id}:${sender.frameId ?? 0}:${id}`;
}

async function enabledDevice() {
  const { playready_enabled: enabled } = await chrome.storage.sync.get('playready_enabled');
  return enabled === true ? activePlayReadyDevice() : null;
}

function pageUrl(value) {
  try { const url = new URL(value); url.hash = ''; return url.href; }
  catch { return ''; }
}

function matchedManifests(record, detected) {
  const kids = new Set(record.keys.map(key => normalizeKid(key.kid)).filter(Boolean));
  const samePage = detected.filter(entry => entry.tabId === record.tabId && streamTypes.has(entry.type) &&
    pageUrl(entry.tabData?.url) && pageUrl(entry.tabData.url) === pageUrl(record.url));
  const candidates = samePage.filter(entry => {
    const prot = protection(entry.info);
    return prot?.level === 'drm' && prot.systems.some(system => /playready/i.test(system));
  });
  const exact = candidates.filter(entry => protection(entry.info).kids.some(kid => kids.has(normalizeKid(kid))));
  const recent = entry => Math.abs((entry.timeStamp || 0) / 1000 - record.timestamp) < 300;
  const unidentified = candidates.filter(entry => !protection(entry.info).kids.length && recent(entry));
  const unknown = samePage.filter(entry => (!entry.info || entry.type === 'MSS') && recent(entry));
  const selected = exact.length ? exact : unidentified.length === 1 ? unidentified : !candidates.length && unknown.length === 1 ? unknown : [];
  return selected.map(entry => ({ type: entry.type, url: entry.url, pageUrl: record.url }));
}
function mergeManifests(previous, current) {
  return [...new Map([...previous, ...current].filter(item => item?.url).map(item => [`${item.pageUrl || ''}|${item.url}`, item])).values()];
}

function queueRecordUpdate(action) {
  const update = recordQueue.then(action);
  recordQueue = update.catch(() => {});
  return update;
}

function saveRecord(record) {
  return queueRecordUpdate(async () => {
    const stored = await chrome.storage.local.get([record.pssh_data, 'urlStorage']);
    const prior = stored[record.pssh_data];
    record.manifests = mergeManifests(prior?.manifests || [], matchedManifests(record, stored.urlStorage || []));
    record.keys = [...new Map([...(prior?.keys || []), ...record.keys].map(key => [`${key.kid}:${key.k}`, key])).values()];
    await chrome.storage.local.set({ [record.pssh_data]: record });
  });
}
async function generateChallenge(payload, sender) {
  const selected = await enabledDevice();
  if (!selected) return { data: payload.data, intercepted: false };

  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const bytes = Utils.base64ToBytes(payload.data);
  const utf16 = new TextDecoder('utf-16le').decode(bytes);
  const encoding = /<(?:[\w.-]+:)?Challenge(?:\s|>)/i.test(utf16) ? 'utf-16le' : 'utf-8';
  const original = encoding === 'utf-16le' ? utf16 : new TextDecoder('utf-8').decode(bytes);
  const xml = parser.parseFromString(original, 'application/xml');
  const element = xml.getElementsByTagName('Challenge')[0] || xml.getElementsByTagNameNS('*', 'Challenge')[0];
  if (!element) return { data: payload.data, intercepted: false };
  let challenge = atob(element.textContent);
  if (!/<WRMHEADER/i.test(challenge)) {
    const challengeBytes = Uint8Array.from(challenge, char => char.charCodeAt(0));
    challenge = new TextDecoder('utf-16le').decode(challengeBytes);
  }
  const wrmHeader = challenge.match(/<WRMHEADER[\s\S]*?<\/WRMHEADER>/i)?.[0];
  if (!wrmHeader) return { data: payload.data, intercepted: false };
  const device = parsePrdDevice(Utils.base64ToBytes(selected.data));
  const cdm = Cdm.fromDevice(device);
  const challengeDoc = parser.parseFromString(challenge, 'application/xml');
  const revList = challengeDoc.getElementsByTagName('RevocationLists')[0];
  const version = challengeDoc.getElementsByTagName('CLIENTVERSION')[0]?.textContent || '';
  const replacement = cdm.getLicenseChallenge(wrmHeader, revList ? serializer.serializeToString(revList) : '', version);
  element.textContent = btoa(replacement);
  const text = serializer.serializeToString(xml);
  let encoded;
  if (encoding === 'utf-8') {
    encoded = new TextEncoder().encode(text);
  } else {
    encoded = new Uint8Array(text.length * 2);
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      encoded[index * 2] = code & 255;
      encoded[index * 2 + 1] = code >>> 8;
    }
  }
  sessions.set(sessionKey(sender, payload.sessionId), { deviceData: selected.data, wrmHeader });
  return { data: Utils.bytesToBase64(encoded), intercepted: true };
}

async function parseLicense(payload, sender) {
  const id = sessionKey(sender, payload.sessionId);
  const session = sessions.get(id);
  if (!session) return { success: false };
  sessions.delete(id);
  if (!await enabledDevice()) return { success: false };
  const device = parsePrdDevice(Utils.base64ToBytes(session.deviceData));
  const cdm = Cdm.fromDevice(device);
  const keys = cdm.parseLicense(atob(payload.data)).map(key => ({
    kid: utils.bytesToHex(key.key_id),
    k: utils.bytesToHex(key.key),
  }));
  if (!keys.length) return { success: false };
  await saveRecord({
    type: 'PLAYREADY',
    pssh_data: session.wrmHeader,
    wrm_header: session.wrmHeader,
    keys,
    url: sender.tab.url || '',
    tabId: sender.tab.id,
    timestamp: Math.floor(Date.now() / 1000),
    manifests: [],
  });
  return { success: true };
}

async function testSelectedPrd() {
  const selected = await activePlayReadyDevice();
  if (!selected) return { ok: false, stage: 'selection' };
  let device;
  try { device = parsePrdDevice(Utils.base64ToBytes(selected.data)); }
  catch { return { ok: false, stage: 'device' }; }
  let cdm;
  try { cdm = Cdm.fromDevice(device); }
  catch { return { ok: false, stage: 'initialization', version: device.version }; }
  try {
    const fixture = '<WRMHEADER version="4.0.0.0"><DATA/></WRMHEADER>';
    const output = cdm.getLicenseChallenge(fixture, '', '');
    return { ok: typeof output === 'string' && output.length > 0, stage: 'challenge', version: device.version };
  } catch { return { ok: false, stage: 'challenge', version: device.version }; }
}
const frameStatusPrefix = 'manifestoPrFrame:';
const frameStatusTypes = new Set(['EME_CREATE_MEDIA_KEYS', 'EME_CREATE_SESSION', 'EME_GENERATE_REQUEST', 'EME_LICENSE_REQUEST', 'EME_LICENSE']);

async function saveFrameSnapshot(sender, payload) {
  if (!Number.isInteger(sender.tab?.id)) return;
  const statuses = Object.fromEntries(Object.entries(payload?.statuses || {}).filter(([type, value]) =>
    frameStatusTypes.has(type) && typeof value?.success === 'boolean').map(([type, value]) => [type, { success: value.success }]));
  const diagnostic = payload?.diagnostic || {};
  const key = `${frameStatusPrefix}${sender.tab.id}:${sender.frameId ?? 0}`;
  await chrome.storage.session.set({ [key]: {
    statuses,
    hookReady: diagnostic.hookReady === true,
    keySystem: typeof diagnostic.keySystem === 'string' ? diagnostic.keySystem.slice(0, 100) : '',
    requestState: typeof diagnostic.requestState === 'string' ? diagnostic.requestState.slice(0, 30) : 'waiting',
    updated: Date.now(),
  } });
}

function frameScore(frame) {
  const actualChallenge = frame.requestState === 'prd-invalid' || /^(?:challenge-|license-)/.test(frame.requestState || '');
  return (actualChallenge ? 1000 : 0) + Object.keys(frame.statuses || {}).length * 100 +
    (frame.keySystem ? 4 : 0) + (frame.hookReady ? 1 : 0);
}

async function getFrameSnapshot(tabId) {
  const stored = await chrome.storage.session.get(null);
  const frames = Object.entries(stored).filter(([key]) => key.startsWith(`${frameStatusPrefix}${tabId}:`)).map(([, value]) => value);
  frames.sort((a, b) => frameScore(b) - frameScore(a) || b.updated - a.updated);
  if (frames.length) return { connected: true, ...frames[0] };
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'MANIFESTO_PR_PING' }) || { connected: false };
  } catch { return { connected: false }; }
}

async function clearFrameSnapshots(tabId) {
  const stored = await chrome.storage.session.get(null);
  const keys = Object.keys(stored).filter(key => key.startsWith(`${frameStatusPrefix}${tabId}:`));
  if (keys.length) await chrome.storage.session.remove(keys);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'MANIFESTO_PR_TEST_DEVICE') {
    if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('options.html'))) return;
    testSelectedPrd().then(sendResponse).catch(() => sendResponse({ ok: false, stage: 'runtime' }));
    return true;
  }
  if (message?.type === 'MANIFESTO_PR_FRAME_STATUS') {
    saveFrameSnapshot(sender, message.payload).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type === 'MANIFESTO_PR_GET_STATUS' && Number.isInteger(message.tabId)) {
    getFrameSnapshot(message.tabId).then(sendResponse).catch(() => sendResponse({ connected: false }));
    return true;
  }
  if (!['MANIFESTO_PR_REQUEST', 'MANIFESTO_PR_RESPONSE'].includes(message?.type)) return;
  const payload = message.payload;
  if (!Number.isInteger(sender.tab?.id) || typeof payload?.sessionId !== 'string' || payload.sessionId.length > 500 ||
      typeof payload.data !== 'string' || payload.data.length > maxPayloadLength) {
    sendResponse({ error: 'Invalid PlayReady message' });
    return;
  }
  const action = message.type === 'MANIFESTO_PR_REQUEST' ? generateChallenge : parseLicense;
  action(payload, sender).then(sendResponse).catch(error => sendResponse({
    error: message.type === 'MANIFESTO_PR_REQUEST' ? 'PlayReady challenge processing failed' : 'PlayReady license parsing failed',
    reason: error?.code === 'PRD_INVALID' ? 'PRD_INVALID' : 'PROCESSING_FAILED',
  }));
  return true;
});

function clearTabSessions(tabId) {
  for (const id of sessions.keys()) if (id.startsWith(`${tabId}:`)) sessions.delete(id);
}

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') {
    clearTabSessions(tabId);
    clearFrameSnapshots(tabId).catch(() => {});
  }
});
chrome.tabs.onRemoved.addListener(tabId => {
  clearFrameSnapshots(tabId).catch(() => {});
  clearTabSessions(tabId);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.playready_enabled?.newValue === false) sessions.clear();
  if (area !== 'local' || !changes.urlStorage) return;
  const detected = changes.urlStorage.newValue || [];
  queueRecordUpdate(async () => {
    const stored = await chrome.storage.local.get(null);
    const updates = {};
    for (const record of Object.values(stored)) {
      if (record?.type !== 'PLAYREADY' || !Array.isArray(record.keys) || !record.pssh_data) continue;
      const manifests = mergeManifests(record.manifests || [], matchedManifests(record, detected));
      if (manifests.length > (record.manifests || []).length) updates[record.pssh_data] = { ...record, manifests };
    }
    if (Object.keys(updates).length) return chrome.storage.local.set(updates);
  }).catch(() => {});
});
