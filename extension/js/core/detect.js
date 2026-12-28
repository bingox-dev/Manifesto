// Pure detection logic: no chrome.* calls, so it runs under Node for tests.

import { BUILTIN_TYPES } from './types.js';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const extPattern = (ext) => new RegExp(`\\.${escapeRe(ext.toLowerCase())}(?![a-z0-9])`);

const BUILTIN_EXT = BUILTIN_TYPES.map((def) => ({
  def,
  tests: def.ext.map((e) => ({ withQuery: e.includes('?'), re: extPattern(e) })),
}));

const cleanList = (list) =>
  (Array.isArray(list) ? list : [])
    .map((v) => String(v).trim())
    .filter(Boolean);

const parseUrl = (url) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

/** Media type of a Content-Type header, lower-cased, without parameters. */
export const mediaType = (contentType) => String(contentType || '').split(';')[0].trim().toLowerCase();

/** Match a URL by file extension. Custom extensions win over built-in ones. */
export function matchByPath(url, settings = {}) {
  const u = parseUrl(url);
  if (!u) return null;
  const path = u.pathname.toLowerCase();
  const full = path + u.search.toLowerCase();

  if (settings.customExtPref) {
    for (const raw of cleanList(settings.customExtEntries)) {
      const ext = raw.replace(/^\.+/, '').toLowerCase();
      if (!ext) continue;
      if (extPattern(ext).test(ext.includes('?') ? full : path))
        return { type: ext.split('?')[0].toUpperCase(), category: 'custom' };
    }
  }

  for (const { def, tests } of BUILTIN_EXT) {
    if (tests.some((t) => t.re.test(t.withQuery ? full : path)))
      return { type: def.type, category: def.category };
  }
  return null;
}

/** Match a Content-Type header. Custom entries (substring match) win over built-in ones. */
export function matchByMime(contentType, settings = {}) {
  if (!contentType) return null;
  const full = String(contentType).toLowerCase();

  if (settings.customCtPref) {
    const hit = cleanList(settings.customCtEntries).some((e) => full.includes(e.toLowerCase()));
    if (hit) return { type: 'CUSTOM', category: 'custom' };
  }

  const mt = mediaType(full);
  const def = BUILTIN_TYPES.find((t) => t.mime.includes(mt));
  return def ? { type: def.type, category: def.category } : null;
}

/** Content-Type takes priority over the file extension, as in the original. */
export const classify = (url, contentType, settings = {}) =>
  matchByMime(contentType, settings) || matchByPath(url, settings);

/** Filename and hostname shown in the list. */
export function deriveName(url) {
  const u = parseUrl(url);
  if (!u) return { filename: String(url), hostname: '' };
  let path = u.pathname;
  // Smooth Streaming: ".../video.ism/Manifest" is listed as "video.ism"
  if (/\.isml?\/manifest/i.test(path)) path = path.slice(0, path.lastIndexOf('/'));
  let filename = path.slice(path.lastIndexOf('/') + 1);
  try {
    filename = decodeURIComponent(filename);
  } catch {
    /* keep the raw segment */
  }
  return { filename: filename || u.hostname, hostname: u.hostname };
}

/**
 * Whether a matched request should be left out of the list.
 * ctx: { url, initiator, tabUrl, contentType, contentLength }
 */
export function shouldIgnore(match, ctx, s = {}) {
  const cat = match.category;
  if (s.manifestPref && cat === 'stream') return true;
  if (s.subtitlePref && cat === 'subtitles') return true;
  if (s.filePref && cat === 'files') return true;

  if (
    s.fileSizePref &&
    (cat === 'files' || cat === 'custom') &&
    Number.isFinite(ctx.contentLength) &&
    ctx.contentLength < Number(s.fileSizeAmount || 0) * 1024 * 1024
  )
    return true;

  if (s.blacklistPref) {
    const haystack = [ctx.url, ctx.initiator, ctx.tabUrl, ctx.contentType, match.type]
      .filter(Boolean)
      .map((v) => String(v).toLowerCase());
    const hit = cleanList(s.blacklistEntries).some((entry) => {
      const needle = entry.toLowerCase();
      return haystack.some((h) => h.includes(needle));
    });
    if (hit) return true;
  }
  return false;
}

/**
 * At browser start the previous session's URLs move to "Previous sessions".
 * Entries from incognito tabs are dropped. Returns the new previous list.
 */
export function rotateSessions(current, previous, noRestore, cap = 2000) {
  if (noRestore) return [];
  const merged = [...(previous || []), ...(current || [])].filter((e) => e?.tabData?.incognito !== true);
  return merged.length > cap ? merged.slice(merged.length - cap) : merged;
}

// ---- headers ----

export const REQUEST_HEADERS = ['user-agent', 'referer', 'cookie', 'origin'];
export const RESPONSE_HEADERS = ['content-type', 'content-length'];

export const headerValue = (headers, name) =>
  (headers || []).find((h) => h.name.toLowerCase() === name)?.value;

export const pickHeaders = (headers, names) =>
  (headers || [])
    .filter((h) => names.includes(h.name.toLowerCase()) && typeof h.value === 'string')
    .map((h) => ({ name: h.name, value: h.value }));

export function mergeHeaders(base, extra) {
  const out = [...(base || [])];
  for (const h of extra || []) {
    const i = out.findIndex((x) => x.name.toLowerCase() === h.name.toLowerCase());
    if (i >= 0) out[i] = h;
    else out.push(h);
  }
  return out;
}
