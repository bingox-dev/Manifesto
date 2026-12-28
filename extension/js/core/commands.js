// Builds the text copied for a detected URL: the plain URL, a Kodi URL,
// a table entry, a ready-made command for a download tool, or a user template.
// Pure module: runs under Node for tests.

import { TOOL_METHODS } from './defaults.js';
import { headerValue } from './detect.js';
import { streamChoices } from './manifest.js';

const UNSAFE_FS = /[/\\?%*:|"<>]/g;
export const sanitizeName = (s) => String(s).replace(UNSAFE_FS, '_');

export function formatTimestamp(ts) {
  const d = new Date(ts);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString()}`;
}

export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${parseFloat((n / 1024 ** i).toFixed(2))} ${units[i]}`;
}

/** Tab title, unless it is missing or only the URL; then the hostname. */
export function sourceLabel(entry, titlePref) {
  const title = entry.tabData?.title;
  return titlePref && title && !entry.url.includes(title) ? title : entry.hostname;
}

/** The page the request came from. */
export const sourceUrl = (e) => e.documentUrl || e.originUrl || e.initiator || e.tabData?.url || '';

const NO_REFERER = /^(about|chrome|chrome-extension|edge|devtools|data|blob):/i;

/** User-Agent, Cookie and Referer to send along with the URL. */
export function requestContext(entry, env = {}) {
  const ua = headerValue(entry.headers, 'user-agent') || env.userAgent || '';
  const rawCookie = headerValue(entry.headers, 'cookie');
  // double quotes would end the quoted argument early
  const cookie = rawCookie ? rawCookie.replace(/"/g, "'") : '';
  let referer =
    headerValue(entry.headers, 'referer') ||
    entry.originUrl ||
    entry.documentUrl ||
    entry.initiator ||
    entry.tabData?.url ||
    '';
  if (NO_REFERER.test(referer)) referer = '';
  return { ua, cookie, referer };
}

/** Output file name without extension: tab title or the URL's file name. */
export function outputName(entry, s = {}) {
  let name;
  if (s.filenamePref && entry.tabData?.title) name = entry.tabData.title;
  else {
    name = entry.filename || '';
    const dot = name.lastIndexOf('.');
    if (dot > 0) name = name.slice(0, dot);
  }
  return sanitizeName(name || entry.hostname || 'stream');
}

const PLACEHOLDERS = /%(url|filename|useragent|referer|cookie|proxy|origin|tabtitle|timestamp|quality|height|variant|name)%/g;

/** File name the user typed, or the automatic one. */
export const chosenName = (entry, s = {}, typed = '') => sanitizeName(String(typed || '').trim()) || outputName(entry, s);

/**
 * Extension of the file a command writes, for the hint next to "Save as".
 * 'auto' when the tool picks it, '' when the copied text names no file.
 */
export function outputExt(method, s = {}, quality = null) {
  if (method === 'nm3u8dl') return MUX_FORMATS.includes(s.nm3u8MuxPref) ? s.nm3u8MuxPref : 'auto';
  if (method === 'ytdlp') return 'auto';
  if (method === 'ffmpeg') return quality?.audio ? 'm4a' : s.fileExtension || 'ts';
  if (method === 'hlsdl') return s.fileExtension || 'ts';
  if (method === 'streamlink') return (s.streamlinkOutput || 'file') === 'file' ? s.fileExtension || 'ts' : '';
  return '';
}

// ---------- N_m3u8DL-RE stream selection ----------

export const MUX_FORMATS = ['mkv', 'mp4', 'ts'];

/** N_m3u8DL-RE's -M: the container the downloaded streams are muxed into. */
export function muxOption(s = {}) {
  const f = s.nm3u8MuxPref;
  if (!MUX_FORMATS.includes(f)) return '';
  return `-M format=${f}${f === 'mkv' && s.nm3u8MuxerPref === 'mkvmerge' ? ':muxer=mkvmerge' : ''}`;
}

// fields N_m3u8DL-RE filters on, tried in order until one picks exactly the
// chosen streams. HLS renditions have no codecs there; their id is GROUP-ID.
const RE_FIELDS = {
  dash: [['lang'], ['lang', 'codecs'], ['lang', 'name'], ['lang', 'codecs', 'name'], ['id']],
  hls: [['lang'], ['id'], ['name'], ['id', 'lang'], ['lang', 'name'], ['id', 'name'], ['id', 'lang', 'name']],
};

const reEscape = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// colons separate N_m3u8DL-RE's fields; shells need quotes around | ( ) ^ $
const reValue = (src) => (/^[\w.-]+$/.test(src) ? src : `"${src.replace(/:/g, '\\:')}"`);

/** Each track as the streams N_m3u8DL-RE lists: one per step of a DASH ladder. */
function reStreams(tracks) {
  const out = [];
  for (const t of tracks) {
    const list = t.streams?.length ? t.streams : [{ id: t.group || '', bw: t.bw || 0 }];
    for (const st of list) {
      out.push({ key: t.key, id: st.id || '', bw: st.bw || 0, lang: t.lang || '', name: t.name || '', codecs: st.codecs ?? t.codecs ?? '' });
    }
  }
  return out;
}

/**
 * The -sa / -ss value that picks the chosen tracks (the best step of each)
 * and nothing else, e.g. lang=en:for=all or lang="^(en|nl)$":codecs=wvtt:for=all.
 * Each filter is checked against every stream the way N_m3u8DL-RE matches
 * (regular expression search, all fields must match).
 */
export function streamFilter(all, chosen, format) {
  const streams = reStreams(all);
  const target = new Set();
  for (const t of chosen) {
    const own = streams.filter((x) => x.key === t.key);
    if (own.length) target.add(own.reduce((a, b) => (b.bw > a.bw ? b : a)));
  }
  if (!target.size) return '';
  if (target.size === streams.length) return 'all';
  const picked = [...target];
  let closest = null;
  for (const fields of RE_FIELDS[format] || RE_FIELDS.hls) {
    for (const anchored of [false, true]) {
      const tests = [];
      const parts = [];
      for (const f of fields) {
        const vals = [...new Set(picked.map((x) => x[f]))];
        if (vals.some((v) => !v || v.includes('"'))) break;
        const alt = vals.map(reEscape).join('|');
        const src = anchored ? (vals.length > 1 ? `^(${alt})$` : `^${alt}$`) : alt;
        tests.push([f, new RegExp(src)]);
        parts.push(`${f}=${reValue(src)}`);
      }
      if (tests.length < fields.length) break;
      const text = `${parts.join(':')}:for=all`;
      const matched = streams.filter((x) => tests.every(([f, re]) => x[f] && re.test(x[f])));
      if (matched.length === target.size) return text;
      if (!closest || matched.length < closest.n) closest = { n: matched.length, text };
    }
  }
  return closest ? closest.text : 'all';
}

/** -sv / -sa / -ss for the streams picked in the popup. */
function reSelection(info, sel) {
  const out = [];
  const v = sel.video;
  if (v?.audio) out.push('-sa best --drop-video all');
  else if (v?.h) out.push(`-sv res="${v.w ? `${v.w}x${v.h}` : `.*x${v.h}`}":for=best`);
  else if (v?.bw) out.push(`-sv bwMin=${Math.floor(v.bw / 1000)}:bwMax=${Math.ceil(v.bw / 1000)}:for=best`);
  const choices = streamChoices(info);
  const format = info?.format === 'dash' ? 'dash' : 'hls';
  if (sel.audio?.length) {
    const f = streamFilter(choices.audio, sel.audio, format);
    if (f) out.push(`-sa ${f}`);
  }
  if (sel.subs?.length) {
    const f = streamFilter(choices.subs, sel.subs, format);
    if (f) out.push(`-ss ${f}`);
  }
  return out;
}

/** Streamlink's name for a quality: 720p, 1080p60, audio_only. */
const streamlinkQuality = (q, type) => {
  if (!q) return 'best';
  if (q.audio) return type === 'HLS' ? 'audio_only' : 'best';
  return q.h ? `${q.h}p${q.fps > 30 ? q.fps : ''}` : 'best';
};

/**
 * @param opts.quality one of qualityOptions(): picks that rendition in the
 *   tools that can select one. Omitted: the tool takes the best.
 * @param opts.name file name typed by the user. Empty: the automatic name.
 * @param opts.streams N_m3u8DL-RE only: { video, audio: [], subs: [] } from
 *   pickStreams(). A stream type left out is not downloaded.
 * @returns {{ text: string, method: string, fellBack: boolean }}
 * fellBack is true when a user-defined command was chosen but is empty, so the
 * plain URL was used instead.
 */
export function buildCommand(entry, method, s = {}, env = {}, opts = {}) {
  let m = method || 'url';
  let fellBack = false;
  let template = '';
  if (m.startsWith('user')) {
    template = String(s[`userCommand${m.slice(-1)}`] || '').trim();
    if (!template) {
      m = 'url';
      fellBack = true;
    }
  }

  const url = entry.url;
  const { ua, cookie, referer } = requestContext(entry, env);
  const headers = !!s.headersPref;
  const proxy = s.proxyPref && s.proxyCommand ? String(s.proxyCommand).trim() : '';
  const extra = s.customCommandPref && TOOL_METHODS.includes(m) ? String(s[`customCommand${m}`] || '').trim() : '';
  const typed = sanitizeName(String(opts.name || '').trim());
  const name = typed || outputName(entry, s);
  const q = opts.quality || null;
  const stamp = sanitizeName(formatTimestamp(entry.timeStamp));
  const outFile = `${name}${s.timestampPref ? ` ${stamp}` : ''}`;
  const outExt = s.fileExtension || 'ts';
  const done = (text) => ({ text, method: m, fellBack });

  switch (m) {
    case 'url':
      return done(url);

    case 'tableForm':
      return done(`${url} | ${sourceLabel(entry, s.titlePref)} | ${formatTimestamp(entry.timeStamp)}`);

    case 'kodiUrl': {
      if (!headers) return done(url);
      const q = [];
      if (ua) q.push(`User-Agent=${encodeURIComponent(ua)}`);
      if (cookie) q.push(`Cookie=${encodeURIComponent(cookie)}`);
      if (referer) q.push(`Referer=${encodeURIComponent(referer)}`);
      return done(q.length ? `${url}|${q.join('&')}` : url);
    }

    case 'ytdlp': {
      const c = ['yt-dlp --no-part --restrict-filenames'];
      if (s.multithreadPref && s.multithreadAmount) c.push(`-N ${s.multithreadAmount}`);
      if (s.downloaderPref && s.downloaderCommand) c.push(`--downloader "${s.downloaderCommand}"`);
      if (q?.audio) c.push('-f "ba/b"');
      else if (q?.h) c.push(`-f "bv*[height<=${q.h}]+ba/b[height<=${q.h}]"`);
      if (extra) c.push(extra);
      if (proxy) c.push(`--proxy "${proxy}"`);
      if (headers) {
        if (ua) c.push(`--user-agent "${ua}"`);
        c.push(cookie ? `--add-header "Cookie:${cookie}"` : `--cookies-from-browser ${env.browser || 'chrome'}`);
        if (referer) c.push(`--referer "${referer}"`);
      }
      if (typed || (s.filenamePref && entry.tabData?.title) || s.timestampPref)
        c.push(`--output "${name}${s.timestampPref ? ' %(epoch)s' : ''}.%(ext)s"`);
      c.push(`"${url}"`);
      return done(c.join(' '));
    }

    case 'ffmpeg': {
      const c = ['ffmpeg'];
      if (extra) c.push(extra);
      if (proxy) c.push(`-http_proxy "${proxy}"`);
      if (headers) {
        if (ua) c.push(`-user_agent "${ua}"`);
        if (cookie) c.push(`-headers "Cookie: ${cookie}"`);
        if (referer) c.push(`-referer "${referer}"`);
      }
      c.push(`-i "${url}"`);
      if (q?.audio) c.push('-map 0:a:0');
      else if (q && q.idx >= 0) c.push(entry.type === 'HLS' ? `-map 0:p:${q.idx}` : `-map 0:v:${q.idx} -map 0:a:0?`);
      c.push(`-c copy "${outFile}.${q?.audio ? 'm4a' : outExt}"`);
      return done(c.join(' '));
    }

    case 'streamlink': {
      const c = ['streamlink'];
      if (extra) c.push(extra);
      if (proxy) c.push(`--http-proxy "${proxy}"`);
      if (headers) {
        if (ua) c.push(`--http-header "User-Agent=${ua}"`);
        if (cookie) c.push(`--http-header "Cookie=${cookie}"`);
        if (referer) c.push(`--http-header "Referer=${referer}"`);
      }
      if ((s.streamlinkOutput || 'file') === 'file') c.push(`-o "${outFile}.${outExt}"`);
      c.push(`"${url}" ${streamlinkQuality(q, entry.type)}`);
      return done(c.join(' '));
    }

    case 'hlsdl': {
      const variantUrl = q && !q.audio && q.url ? q.url : '';
      const c = [variantUrl ? 'hlsdl -c' : 'hlsdl -b -c'];
      if (extra) c.push(extra);
      if (proxy) c.push(`-p "${proxy}"`);
      if (headers) {
        if (ua) c.push(`-u "${ua}"`);
        if (cookie) c.push(`-h "Cookie:${cookie}"`);
        if (referer) c.push(`-h "Referer:${referer}"`);
      }
      c.push(`-o "${outFile}.${outExt}" "${variantUrl || url}"`);
      return done(c.join(' '));
    }

    case 'nm3u8dl': {
      const c = [`N_m3u8DL-RE "${url}"`];
      // once one type is chosen by a filter, the types left out are skipped
      if (opts.streams) c.push(...reSelection(entry.info, opts.streams));
      if (extra) c.push(extra);
      if (proxy) c.push(`--custom-proxy "${proxy}"`);
      if (headers) {
        if (ua) c.push(`--header "User-Agent: ${ua}"`);
        if (cookie) c.push(`--header "Cookie: ${cookie}"`);
        if (referer) c.push(`--header "Referer: ${referer}"`);
      }
      c.push(`--save-name "${outFile}"`);
      const mux = muxOption(s);
      if (mux) c.push(mux);
      return done(c.join(' '));
    }

    default: {
      // user-defined command: placeholders are always filled, since the user
      // asked for them explicitly
      const values = {
        url,
        filename: entry.filename || '',
        useragent: ua,
        referer,
        cookie,
        proxy,
        origin: sourceUrl(entry),
        tabtitle: entry.tabData?.title ? sanitizeName(entry.tabData.title) : '',
        timestamp: stamp,
        quality: q ? q.label : '',
        height: q?.h ? String(q.h) : '',
        variant: q?.url || url,
        name,
      };
      let text = template.replace(PLACEHOLDERS, (_, key) => values[key] ?? '');
      if (s.regexCommandPref && s.regexCommand) {
        try {
          text = text.replace(new RegExp(s.regexCommand, 'g'), s.regexReplace || '');
        } catch {
          /* invalid pattern: the options page flags it */
        }
      }
      return done(text);
    }
  }
}
