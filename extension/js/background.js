// Service worker: watches network requests, keeps the list of detected URLs,
// drives the badge, notifications and automatic downloads.

import { DEFAULTS } from './core/defaults.js';
import { isDrmRecord } from './core/drm-records.js';
import { PLAYREADY_DEVICE_STORE } from './playready-devices.js';
import {
  classify,
  shouldIgnore,
  deriveName,
  rotateSessions,
  headerValue,
  pickHeaders,
  mergeHeaders,
  REQUEST_HEADERS,
  RESPONSE_HEADERS,
} from './core/detect.js';
import { sanitizeName } from './core/commands.js';
import { parseManifest, mergeMedia } from './core/manifest.js';

const ICON_ON = { 16: 'icons/on-16.png', 32: 'icons/on-32.png', 48: 'icons/on-48.png', 128: 'icons/on-128.png' };
const ICON_OFF = { 16: 'icons/off-16.png', 32: 'icons/off-32.png', 48: 'icons/off-48.png', 128: 'icons/off-128.png' };
const BADGE_NEW = '#2e7d32';
const BADGE_SEEN = '#9aa0a6';
const PREVIOUS_CAP = 2000;
const REQUEST_CACHE_CAP = 400;
const SAVE_DELAY = 100;
const FETCH_TIMEOUT = 8000;
const MANIFEST_MAX = 4 * 1024 * 1024;

const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

let settings = { ...DEFAULTS };
let current = []; // this browser session
let previous = []; // earlier sessions
let badgeCount = 0;
let popupPorts = 0;
let newline = '\n';
let saveTimer = 0;
const batch = []; // detections since the last save, for one grouped notification
const requestHeaders = new Map(); // requestId -> request headers we keep
const inspecting = new Set(); // requestIds whose manifest is being read
const ownRequests = new Set(); // URLs requested while reading a manifest, not detections
// A listed URL is never ours to skip: the player's own request for it may be
// in flight, and our copy is dropped as a duplicate anyway.
const isOwnRequest = (url) => ownRequests.has(url) && !current.some((e) => e.url === url);

// ---------- start-up ----------

const ready = init();

async function init() {
  const stored = await chrome.storage.local.get(null);
  const missing = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in stored)) missing[k] = v;
  settings = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (k in stored) settings[k] = stored[k];
  // settings that no longer exist (1.3.0's "Ask" for N_m3u8DL-RE)
  if ('nm3u8AskPref' in stored) chrome.storage.local.remove('nm3u8AskPref').catch(() => {});

  try {
    const info = await chrome.runtime.getPlatformInfo();
    newline = info.os === 'win' ? '\r\n' : '\n';
  } catch {
    /* keep \n */
  }

  // storage.session is empty after a browser restart (or an extension reload),
  // but survives the service worker being stopped and started again.
  const { sessionStarted } = await chrome.storage.session.get('sessionStarted');
  if (!sessionStarted) {
    previous = rotateSessions(stored.urlStorage, stored.urlStorageRestore, settings.noRestorePref, PREVIOUS_CAP);
    current = [];
    settings.filterInput = '';
    await chrome.storage.local.set({
      ...missing,
      urlStorage: current,
      urlStorageRestore: previous,
      filterInput: '',
      version: chrome.runtime.getManifest().version,
      newline,
    });
    await chrome.storage.session.set({ sessionStarted: true });
    badgeCount = 0;
    await chrome.action.setBadgeText({ text: '' });
  } else {
    current = stored.urlStorage || [];
    previous = stored.urlStorageRestore || [];
    if (Object.keys(missing).length) await chrome.storage.local.set(missing);
    badgeCount = Number(await chrome.action.getBadgeText({})) || 0;
  }

  await chrome.action.setBadgeBackgroundColor({ color: popupPorts ? BADGE_SEEN : BADGE_NEW });
  await updateIcon();
}

function updateIcon() {
  return chrome.action.setIcon({ path: settings.disablePref ? ICON_OFF : ICON_ON }).catch(() => {});
}

// ---------- settings sync ----------

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  await ready;
  let iconChanged = false;
  for (const [key, { newValue }] of Object.entries(changes)) {
    if (!(key in DEFAULTS)) continue;
    settings[key] = newValue === undefined ? DEFAULTS[key] : newValue;
    if (key === 'disablePref') iconChanged = true;
  }
  if (iconChanged) updateIcon();
});

// ---------- detection ----------

// Listeners are registered synchronously so that a request can wake the
// service worker.
chrome.webRequest.onBeforeSendHeaders.addListener(
  (d) => {
    if (d.tabId < 0 || isOwnRequest(d.url)) return;
    const kept = pickHeaders(d.requestHeaders, REQUEST_HEADERS);
    rememberRequestHeaders(d.requestId, kept);
    handle(d, 'request', kept);
  },
  { urls: ['<all_urls>'] },
  ['requestHeaders', 'extraHeaders'],
);

chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0 || isOwnRequest(d.url)) return;
    handle(d, 'response', pickHeaders(d.responseHeaders, RESPONSE_HEADERS));
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders'],
);

function rememberRequestHeaders(requestId, headers) {
  requestHeaders.delete(requestId);
  requestHeaders.set(requestId, headers);
  if (requestHeaders.size > REQUEST_CACHE_CAP) requestHeaders.delete(requestHeaders.keys().next().value);
}

async function handle(d, phase, headers) {
  await ready;
  if (settings.disablePref) return;

  // second event for a request already in the list: add the response headers
  const existing = current.find((e) => e.requestId === d.requestId && e.url === d.url);
  if (existing) {
    if (phase === 'response') {
      existing.headers = mergeHeaders(existing.headers, headers);
      scheduleSave();
    }
    return;
  }

  const contentType = phase === 'response' ? headerValue(headers, 'content-type') : undefined;
  const match = classify(d.url, contentType, settings);
  if (!match) return;
  if (current.some((e) => e.url === d.url)) return; // already listed (e.g. a live playlist refresh)

  // the size filter needs Content-Length, which only the response has
  const sizeGated = settings.fileSizePref && (match.category === 'files' || match.category === 'custom');
  if (phase === 'request' && sizeGated) return;

  const lengthHeader = phase === 'response' ? headerValue(headers, 'content-length') : undefined;
  const contentLength = lengthHeader !== undefined && lengthHeader !== '' ? Number(lengthHeader) : undefined;
  if (shouldIgnore(match, { url: d.url, initiator: d.initiator, contentType, contentLength }, settings)) return;

  const { filename, hostname } = deriveName(d.url);
  const sentHeaders = phase === 'request' ? headers : requestHeaders.get(d.requestId) || [];
  const entry = {
    requestId: d.requestId,
    url: d.url,
    type: match.type,
    category: match.category,
    filename,
    hostname,
    timeStamp: d.timeStamp,
    tabId: d.tabId,
    frameId: d.frameId,
    initiator: d.initiator,
    headers: phase === 'response' ? mergeHeaders(sentHeaders, headers) : sentHeaders,
    tabData: {},
  };

  // a variant playlist of a master that was already read: listed under it,
  // without a badge count or a notification
  const parent = settings.groupPref ? findParent(entry) : null;
  if (parent) entry.parent = parent.requestId;

  // added synchronously, so a parallel request for the same URL sees it
  current.push(entry);
  if (!parent) {
    batch.push(entry);
    bumpBadge();
  }

  try {
    const tab = await chrome.tabs.get(d.tabId);
    entry.tabData = { title: tab.title, url: tab.url, incognito: tab.incognito };
  } catch {
    /* tab already closed */
  }

  // blacklist entries may name the page, which is only known now
  if (settings.blacklistPref && entry.tabData.url) {
    if (shouldIgnore(match, { url: d.url, tabUrl: entry.tabData.url }, { blacklistPref: true, blacklistEntries: settings.blacklistEntries })) {
      removeEntry(entry);
      return;
    }
  }

  scheduleSave();
  maybeAutoDownload(entry);
  if (!parent) inspect(entry);
}

// ---------- reading manifests ----------

const samePath = (a, b) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin === y.origin && x.pathname === y.pathname;
  } catch {
    return false;
  }
};

/** The master playlist in the same tab that lists this URL as a child. */
function findParent(entry) {
  if (entry.category !== 'stream') return null;
  let loose = null;
  for (const e of current) {
    const kids = e.info?.children;
    if (e === entry || e.tabId !== entry.tabId || !kids?.length) continue;
    if (kids.includes(entry.url)) return e;
    if (!loose && kids.some((k) => samePath(k, entry.url))) loose = e;
  }
  return loose;
}

/**
 * Runs inside the page (no access to the worker's scope). The request leaves
 * from the page, with its origin, referrer and cookies, exactly as the
 * player's did.
 */
function pageFetch(url, withCookies, timeout, max) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  return fetch(url, { credentials: withCookies ? 'include' : 'same-origin', signal: ctrl.signal })
    .then(async (r) => {
      if (!r.ok) return { error: `HTTP ${r.status}` };
      const text = await r.text();
      return text.length > max ? { error: 'too large' } : { text };
    })
    .catch((e) => ({ error: String((e && e.message) || e) }))
    .finally(() => clearTimeout(timer));
}

/**
 * Downloads a manifest again. First from inside the tab that played it: CDNs
 * and firewalls (Cloudflare, Referer or Origin checks) often refuse a request
 * from the extension itself but let the page's own requests through. Then,
 * if the tab is gone or the page refused, from the service worker.
 */
async function fetchManifest(entry, url) {
  ownRequests.add(url);
  let pageError = '';
  try {
    if (entry.tabId >= 0) {
      try {
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: entry.tabId, frameIds: [entry.frameId > 0 ? entry.frameId : 0] },
          func: pageFetch,
          args: [url, !!headerValue(entry.headers, 'cookie'), FETCH_TIMEOUT, MANIFEST_MAX],
        });
        if (typeof res?.result?.text === 'string') return res.result.text;
        pageError = res?.result?.error || '';
      } catch {
        /* tab closed, frame gone, or a page where scripts cannot run */
      }
    }
    try {
      return await fetchText(url);
    } catch (err) {
      throw new Error(pageError || String(err?.message || err));
    }
  } finally {
    ownRequests.delete(url);
  }
}

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, { credentials: 'include', cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const length = Number(res.headers.get('content-length'));
    if (length > MANIFEST_MAX) throw new Error('too large');
    const text = await res.text();
    if (text.length > MANIFEST_MAX) throw new Error('too large');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads an HLS or DASH manifest: qualities, tracks, live or VOD, DRM. For an
 * HLS master the best variant is read as well, for live/VOD and its keys.
 */
async function inspect(entry) {
  if (!settings.parsePref || inspecting.has(entry.requestId)) return;
  if (entry.type !== 'HLS' && entry.type !== 'DASH') return;
  inspecting.add(entry.requestId);
  let info;
  try {
    info = parseManifest(entry.type, await fetchManifest(entry, entry.url), entry.url);
    if (!info) info = { error: 'unreadable' };
    else if (info.format === 'hls' && info.master) {
      const best = [...info.variants].sort((a, b) => b.bw - a.bw)[0];
      if (best?.url) {
        try {
          info = mergeMedia(info, parseManifest('HLS', await fetchManifest(entry, best.url), best.url));
        } catch {
          /* the master alone is enough */
        }
      }
    }
  } catch (err) {
    info = { error: String(err?.message || err).slice(0, 60) };
  } finally {
    inspecting.delete(entry.requestId);
  }

  // the entry may have been deleted while the manifest was read
  if (!current.includes(entry)) return;
  entry.info = info;

  // variant playlists that were listed before the master was read
  if (settings.groupPref && info.children?.length) {
    for (const e of current) {
      if (e === entry || e.parent || e.tabId !== entry.tabId || e.category !== 'stream') continue;
      if (info.children.includes(e.url) || info.children.some((k) => samePath(k, e.url))) e.parent = entry.requestId;
    }
  }
  scheduleSave();
}

function removeEntry(entry) {
  current = current.filter((e) => e !== entry);
  const i = batch.indexOf(entry);
  if (i >= 0) batch.splice(i, 1);
  if (badgeCount > 0) setBadge(badgeCount - 1);
}

function maybeAutoDownload(entry) {
  if (!(entry.category === 'files' || entry.category === 'custom')) return;
  if (!settings.downloadDirectPref || !settings.autoDownloadPref) return;
  const filename = sanitizeName(entry.filename || '').trim();
  chrome.downloads
    .download({ url: entry.url, saveAs: false, ...(filename ? { filename } : {}) })
    .catch(() => {});
}

// ---------- saving & notifications ----------

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, SAVE_DELAY);
}

async function flush() {
  await chrome.storage.local.set({ urlStorage: current });
  const items = batch.splice(0).filter((e) => !e.parent);
  if (items.length) notifyDetected(items);
}

function notifyDetected(items) {
  if (settings.notifPref || settings.notifDetectPref) return;
  // automatic downloads of media files stay quiet, as in the original
  if (settings.autoDownloadPref && !settings.filePref) return;
  const message =
    items.length > 1
      ? t('notifManyText') + items.map((e) => e.filename).join(newline)
      : t('notifText', [items[0].type]) + items[0].filename;
  notify('detected', items.length > 1 ? t('notifManyTitle') : t('notifTitle'), message);
}

async function notify(id, title, message) {
  try {
    await chrome.notifications.clear(id);
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/on-128.png'),
      title,
      message,
    });
  } catch {
    /* notifications blocked */
  }
}

// ---------- badge ----------

function setBadge(n) {
  badgeCount = n;
  chrome.action.setBadgeText({ text: n > 0 ? String(n) : '' });
}

function bumpBadge() {
  setBadge(badgeCount + 1);
}

// The popup connects a port while it is open: the badge turns grey and
// resets, and resets again when the popup closes.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'popup') return;
  popupPorts++;
  chrome.action.setBadgeBackgroundColor({ color: BADGE_SEEN });
  setBadge(0);
  port.onDisconnect.addListener(() => {
    popupPorts = Math.max(0, popupPorts - 1);
    if (!popupPorts) chrome.action.setBadgeBackgroundColor({ color: BADGE_NEW });
    setBadge(0);
  });
});

// ---------- messages from the popup and options page ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!['delete', 'inspect', 'reset'].includes(msg?.type)) return;
  (async () => {
    await ready;
    if (msg?.type === 'delete') {
      const ids = new Set(msg.ids || []);
      if (msg.previous) {
        previous = previous.filter((e) => !ids.has(e.requestId));
        await chrome.storage.local.set({ urlStorageRestore: previous });
      } else {
        current = current.filter((e) => !ids.has(e.requestId));
        await chrome.storage.local.set({ urlStorage: current });
      }
    } else if (msg?.type === 'inspect') {
      const entry = current.find((e) => e.requestId === msg.id);
      if (entry) {
        delete entry.info;
        await inspect(entry);
      }
    } else if (msg?.type === 'reset') {
      const stored = await chrome.storage.local.get(null);
      const resetKeys = Object.keys(stored).filter(key => key !== PLAYREADY_DEVICE_STORE && !isDrmRecord(stored[key]));
      if (resetKeys.length) await chrome.storage.local.remove(resetKeys);
      current = [];
      previous = [];
      settings = { ...DEFAULTS };
      await chrome.storage.local.set({
        ...DEFAULTS,
        urlStorage: [],
        urlStorageRestore: [],
        version: chrome.runtime.getManifest().version,
        newline,
      });
      setBadge(0);
      await updateIcon();
    }
    sendResponse({ ok: true });
  })();
  return true;
});

// ---------- keyboard shortcuts ----------

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'open-sidebar' && tab?.windowId !== undefined) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  }
});

import './drm-background.js';
