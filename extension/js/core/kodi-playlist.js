import { requestContext } from './commands.js';

const MIME_TYPES = {
  HLS: 'application/vnd.apple.mpegurl',
  DASH: 'application/dash+xml',
  MSS: 'application/vnd.ms-sstr+xml',
};

export function isKodiStream(entry) {
  if (!Object.hasOwn(MIME_TYPES, entry?.type) || typeof entry.url !== 'string' || /[\r\n\0]/.test(entry.url)) return false;
  try {
    return ['http:', 'https:'].includes(new URL(entry.url).protocol);
  } catch {
    return false;
  }
}

function cleanTitle(title) {
  return String(title || 'Stream').replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || 'Stream';
}

export function buildKodiPlaylist(entries, { includeHeaders = false, environment = {}, titleFor = entry => entry.tabData?.title || entry.filename } = {}) {
  const rows = ['#EXTM3U'];
  const seen = new Set();
  let count = 0;
  for (const entry of entries) {
    if (!isKodiStream(entry) || seen.has(entry.url)) continue;
    seen.add(entry.url);
    rows.push(`#EXTINF:-1,${cleanTitle(titleFor(entry))}`);
    rows.push('#KODIPROP:inputstream=inputstream.adaptive');
    rows.push(`#KODIPROP:mimetype=${MIME_TYPES[entry.type]}`);

    if (includeHeaders) {
      const { ua, referer } = requestContext(entry, environment);
      const headers = Object.entries({ 'User-Agent': ua, Referer: referer })
        .filter(([, value]) => value)
        .map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&');
      if (headers) {
        rows.push(`#KODIPROP:inputstream.adaptive.manifest_headers=${headers}`);
        rows.push(`#KODIPROP:inputstream.adaptive.stream_headers=${headers}`);
      }
    }

    rows.push(entry.url);
    count++;
  }
  return { text: `${rows.join('\n')}\n`, count };
}
