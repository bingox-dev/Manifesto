// Reads HLS and DASH manifests: qualities, audio and subtitle tracks, live or
// VOD, duration, encryption, and the child playlists a master points to.
// Pure module (no DOM, no chrome.*): runs in the service worker and under Node.

const DRM_SYSTEMS = {
  'edef8ba9-79d6-4ace-a3c8-27dcd51d21ed': 'Widevine',
  '9a04f079-9840-4286-ab92-e65be0885f95': 'PlayReady',
  '94ce86fb-07ff-4f43-adb8-93d2fa968ca2': 'FairPlay',
  'e2719d58-a985-b3c9-781a-b030af78d30e': 'ClearKey',
  '1077efec-c0b2-4d02-ace3-3c1e52e2fb4b': 'ClearKey',
  '3d5e6d35-9b9a-41e8-b843-dd3c6e72c42c': 'ChinaDRM',
  '5e629af5-38da-4063-8977-97ffbd9902d4': 'Marlin',
  'f239e769-efa3-4850-9c16-a903c6932efb': 'Primetime',
  'adb41c24-2dbf-4a6d-958b-4457c0d27b95': 'Nagra',
  '9a27dd82-fde2-4725-8cbc-4234aa06ec09': 'Verimatrix',
  '80a6be7e-1448-4c37-9e70-d5aebe04c8d2': 'Irdeto',
};

/** A key ID as 32 lowercase hex digits, the form mp4decrypt and N_m3u8DL-RE take. */
export function normalizeKid(v) {
  const hex = String(v || '').replace(/^0x/i, '').replace(/[-{}\s]/g, '').toLowerCase();
  return /^[0-9a-f]{32}$/.test(hex) ? hex : '';
}

const HLS_KEYFORMATS = {
  'com.widevine.alpha': 'Widevine',
  'urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed': 'Widevine',
  'com.microsoft.playready': 'PlayReady',
  'urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95': 'PlayReady',
  'com.apple.streamingkeydelivery': 'FairPlay',
};

const resolve = (uri, base) => {
  try {
    return new URL(uri, base).href;
  } catch {
    return uri;
  }
};

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

// ---------- HLS ----------

const HLS_ATTR = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;

function hlsAttrs(s) {
  const out = {};
  for (const m of String(s).matchAll(HLS_ATTR)) out[m[1]] = m[2].replace(/^"|"$/g, '');
  return out;
}

/**
 * One #EXT-X-KEY. A key with the "identity" format is a plain file the
 * playlist points to, which download tools fetch themselves (AES-128, or
 * SAMPLE-AES without DRM). Any other key format is a DRM system.
 */
function hlsKey(a, st) {
  const method = (a.METHOD || '').toUpperCase();
  if (!method || method === 'NONE') return;
  const fmt = (a.KEYFORMAT || 'identity').toLowerCase();
  const skd = /^skd:/i.test(a.URI || '');
  if (fmt === 'identity' && !skd) {
    st.keyMethod = method;
    return;
  }
  st.drm.add(HLS_KEYFORMATS[fmt] || (skd ? 'FairPlay' : 'Other DRM'));
  st.schemes.add(method === 'SAMPLE-AES-CTR' ? 'cenc' : method === 'SAMPLE-AES' ? 'cbcs' : method.toLowerCase());
  const kid = normalizeKid(a.KEYID);
  if (kid) st.kids.add(kid);
}

/** @returns parsed info, or null when the text is not an HLS playlist */
export function parseHls(text, baseUrl) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length || !lines[0].startsWith('#EXTM3U')) return null;

  const variants = [];
  const audio = [];
  const subs = [];
  const children = [];
  const st = { drm: new Set(), schemes: new Set(), kids: new Set(), keyMethod: '' };
  let duration = 0;
  let segments = 0;
  let ended = false;
  let pending = null;

  for (const line of lines) {
    if (pending && !line.startsWith('#')) {
      pending.url = resolve(line, baseUrl);
      children.push(pending.url);
      variants.push(pending);
      pending = null;
      continue;
    }
    const colon = line.indexOf(':');
    const tag = colon > 0 ? line.slice(0, colon) : line;
    const rest = colon > 0 ? line.slice(colon + 1) : '';
    switch (tag) {
      case '#EXT-X-STREAM-INF': {
        const a = hlsAttrs(rest);
        const [w, h] = String(a.RESOLUTION || '').split('x').map(num);
        pending = {
          idx: variants.length,
          w: w || 0,
          h: h || 0,
          bw: num(a['AVERAGE-BANDWIDTH']) || num(a.BANDWIDTH),
          codecs: a.CODECS || '',
          fps: num(a['FRAME-RATE']),
          audioGroup: a.AUDIO || '',
        };
        break;
      }
      case '#EXT-X-I-FRAME-STREAM-INF': {
        const a = hlsAttrs(rest);
        if (a.URI) children.push(resolve(a.URI, baseUrl));
        break;
      }
      case '#EXT-X-MEDIA': {
        const a = hlsAttrs(rest);
        const url = a.URI ? resolve(a.URI, baseUrl) : '';
        if (url) children.push(url);
        // GROUP-ID is what N_m3u8DL-RE calls the stream's id
        const group = a['GROUP-ID'] || '';
        const track = { name: a.NAME || '', lang: a.LANGUAGE || '', group, def: a.DEFAULT === 'YES', url, streams: [{ id: group, bw: 0 }] };
        if (a.TYPE === 'AUDIO') audio.push({ ...track, ch: String(a.CHANNELS || '').split('/')[0] });
        else if (a.TYPE === 'SUBTITLES') subs.push({ ...track, forced: a.FORCED === 'YES' });
        break;
      }
      case '#EXT-X-KEY':
      case '#EXT-X-SESSION-KEY':
        hlsKey(hlsAttrs(rest), st);
        break;
      case '#EXTINF':
        duration += parseFloat(rest) || 0;
        segments++;
        break;
      case '#EXT-X-ENDLIST':
        ended = true;
        break;
      case '#EXT-X-PLAYLIST-TYPE':
        if (rest.trim().toUpperCase() === 'VOD') ended = true;
        break;
      default:
    }
  }

  // an audio group's codec is only named in the CODECS of the variants using it
  for (const t of audio) {
    const v = variants.find((x) => x.audioGroup && x.audioGroup === t.group);
    const codec = v?.codecs.split(',').map((c) => c.trim()).find((c) => AUDIO_CODEC.test(c));
    if (codec) t.fmt = codecLabel(codec);
  }

  const master = variants.length > 0;
  return {
    format: 'hls',
    master,
    variants,
    audio,
    subs,
    drm: [...st.drm],
    scheme: [...st.schemes][0] || '',
    kids: [...st.kids],
    aes: !!st.keyMethod,
    keyMethod: st.keyMethod,
    live: master ? undefined : !ended,
    duration: master || !ended ? 0 : Math.round(duration),
    segments,
    children: [...new Set(children)],
  };
}

// ---------- DASH ----------

const XML_ATTR = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

function xmlAttrs(s) {
  const out = {};
  for (const m of String(s).matchAll(XML_ATTR)) out[m[1]] = m[3] ?? m[4] ?? '';
  return out;
}

/** ISO 8601 duration ("PT2H14M5.2S", "P0Y0M0DT0H3M30.000S") in whole seconds. */
export function isoDuration(v) {
  const n = '(\\d+(?:\\.\\d+)?)';
  const re = new RegExp(`^P(?:${n}Y)?(?:${n}M)?(?:${n}W)?(?:${n}D)?(?:T(?:${n}H)?(?:${n}M)?(?:${n}S)?)?$`);
  const m = re.exec(String(v || '').trim());
  if (!m) return 0;
  const [, y, mo, w, d, h, min, s] = m.map((x) => parseFloat(x) || 0);
  return Math.round(y * 31536000 + mo * 2592000 + w * 604800 + d * 86400 + h * 3600 + min * 60 + s);
}

function frameRate(v) {
  if (!v) return 0;
  const [a, b] = String(v).split('/').map(Number);
  return b ? a / b : num(a);
}

/**
 * Every ContentProtection element, wherever it sits (MPD, Period,
 * AdaptationSet or Representation): the DRM systems by their UUID, the
 * Common Encryption scheme (cenc, cbcs...) and the default key IDs.
 */
function dashProtection(src) {
  const drm = new Set();
  const schemes = new Set();
  const kids = new Set();
  let sea = false;
  for (const m of src.matchAll(/<(?:\w+:)?ContentProtection\b([^>]*)/g)) {
    const a = xmlAttrs(m[1]);
    const scheme = (a.schemeIdUri || '').trim().toLowerCase();
    const uuid = scheme.replace(/^urn:uuid:/, '');
    if (DRM_SYSTEMS[uuid]) drm.add(DRM_SYSTEMS[uuid]);
    else if (scheme === 'urn:mpeg:dash:mp4protection:2011') schemes.add((a.value || 'cenc').trim().toLowerCase());
    else if (scheme.startsWith('urn:mpeg:dash:sea:')) sea = true;
    else if (scheme.startsWith('urn:uuid:')) drm.add('Other DRM');
    for (const [k, v] of Object.entries(a)) {
      if (/(^|:)default_kid$/i.test(k)) {
        const kid = normalizeKid(v);
        if (kid) kids.add(kid);
      }
    }
  }
  return { drm, schemes, kids, sea };
}

function kindOf(as, ra) {
  const type = (as.contentType || '').toLowerCase();
  if (type) return type;
  const mime = (ra.mimeType || as.mimeType || '').toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('text/') || /ttml|vtt|stpp|wvtt/.test(mime + (ra.codecs || as.codecs || ''))) return 'text';
  if (ra.width || ra.height || as.width || as.height) return 'video';
  return 'other';
}

/** @returns parsed info, or null when the text is not a DASH manifest */
export function parseDash(text) {
  // comments may hold commented-out elements
  const src = String(text || '').replace(/<!--[\s\S]*?-->/g, '');
  const mpd = /<(?:\w+:)?MPD\b([^>]*)>/.exec(src);
  if (!mpd) return null;
  const top = xmlAttrs(mpd[1]);

  // a multi-period manifest repeats the same representations: read the first
  const firstPeriodEnd = src.search(/<\/(?:\w+:)?Period>/);
  const body = firstPeriodEnd > 0 ? src.slice(0, firstPeriodEnd) : src;

  const variants = [];
  const audio = [];
  const subs = [];
  const prot = dashProtection(src);

  const sets = /<(?:\w+:)?AdaptationSet\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?AdaptationSet>/g;
  for (const set of body.matchAll(sets)) {
    const as = xmlAttrs(set[1]);
    const inner = set[2];
    const reps = [...inner.matchAll(/<(?:\w+:)?Representation\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Representation>)/g)];
    const chan = /<(?:\w+:)?AudioChannelConfiguration\b([^>]*)/.exec(inner);
    const channels = chan ? xmlAttrs(chan[1]).value || '' : '';
    const label = /<(?:\w+:)?Label\b[^>]*>([^<]*)</.exec(inner)?.[1] || as.label || '';
    const roleTag = /<(?:\w+:)?Role\b([^>]*)/.exec(inner);
    const role = roleTag ? xmlAttrs(roleTag[1]).value || '' : '';
    for (const rep of reps.length ? reps : [[null, '']]) {
      const ra = xmlAttrs(rep[1] || '');
      const kind = kindOf(as, ra);
      if (kind === 'video') {
        variants.push({
          idx: variants.length,
          w: num(ra.width || as.width),
          h: num(ra.height || as.height),
          bw: num(ra.bandwidth),
          codecs: ra.codecs || as.codecs || '',
          fps: frameRate(ra.frameRate || as.frameRate),
        });
      } else if (kind === 'audio' || kind === 'text') {
        const codecs = ra.codecs || as.codecs || '';
        const mime = (ra.mimeType || as.mimeType || '').toLowerCase();
        const t = { name: label, lang: as.lang || ra.lang || '', role, codecs, id: ra.id || '', bw: num(ra.bandwidth) };
        if (kind === 'audio') audio.push({ ...t, ch: channels, fmt: codecLabel(codecs) });
        else subs.push({ ...t, fmt: subFormat(codecs, mime) });
      }
    }
  }

  // one track per language, label, codec and role: the bitrate ladder of a
  // track is not a separate track, but each step is a stream for N_m3u8DL-RE
  const uniq = (list) => {
    const seen = new Map();
    for (const r of list) {
      const key = [r.lang, r.name, r.ch || '', r.codecs.split('.')[0].toLowerCase(), r.fmt, r.role].join('|');
      const { id, bw, codecs, ...rest } = r;
      const t = seen.get(key) || { ...rest, codecs, bw: 0, def: /^main$/i.test(r.role), streams: [] };
      t.streams.push({ id, bw, codecs });
      if (bw >= t.bw) Object.assign(t, { bw, codecs });
      seen.set(key, t);
    }
    return [...seen.values()];
  };

  return {
    format: 'dash',
    master: true,
    variants,
    audio: uniq(audio),
    subs: uniq(subs),
    drm: [...prot.drm],
    scheme: [...prot.schemes][0] || '',
    kids: [...prot.kids],
    aes: prot.sea,
    keyMethod: prot.sea ? 'AES-128' : '',
    live: (top.type || '').toLowerCase() === 'dynamic',
    duration: isoDuration(top.mediaPresentationDuration),
    segments: 0,
    children: [],
  };
}

export function parseManifest(type, text, url) {
  if (type === 'HLS') return parseHls(text, url);
  if (type === 'DASH') return parseDash(text);
  return null;
}

/** Adds what a media playlist tells about its master: live or VOD, length, keys. */
export function mergeMedia(master, media) {
  if (!master || !media) return master;
  return {
    ...master,
    live: media.live,
    duration: media.duration,
    aes: master.aes || media.aes,
    keyMethod: master.keyMethod || media.keyMethod || '',
    drm: [...new Set([...(master.drm || []), ...(media.drm || [])])],
    scheme: master.scheme || media.scheme || '',
    kids: [...new Set([...(master.kids || []), ...(media.kids || [])])],
  };
}

/**
 * How the stream is protected, for the popup.
 * - level 'drm': a DRM system or Common Encryption; tools need the keys.
 * - level 'key': AES-128 or SAMPLE-AES with a plain key file; tools decrypt it.
 */
export function protection(info) {
  if (!info || info.error) return null;
  // entries saved by version 1.1.0 wrote "CENC" as a system
  const systems = (info.drm || []).filter((x) => x !== 'CENC');
  const scheme = info.scheme || (info.drm?.includes('CENC') ? 'cenc' : '');
  if (systems.length || scheme) return { level: 'drm', systems, scheme, kids: info.kids || [] };
  if (info.aes) return { level: 'key', method: info.keyMethod || 'AES-128' };
  return null;
}

// ---------- what the popup shows ----------

const AUDIO_CODEC = /^(mp4a|ac-3|ec-3|ac-4|opus|flac|dts|mp3|alac)/i;
const CODEC_NAMES = [
  [/^mp4a\.(69|6b)$/i, 'MP3'],
  [/^mp4a\.40\.5$/i, 'HE-AAC'],
  [/^mp4a\.40\.29$/i, 'HE-AACv2'],
  [/^mp4a/i, 'AAC'],
  [/^ac-3$/i, 'AC-3'],
  [/^ec-3$/i, 'E-AC-3'],
  [/^ac-4/i, 'AC-4'],
  [/^opus$/i, 'Opus'],
  [/^flac$/i, 'FLAC'],
  [/^alac$/i, 'ALAC'],
  [/^dts/i, 'DTS'],
  [/^mp3$/i, 'MP3'],
];

/** "mp4a.40.2" → "AAC", "ec-3" → "E-AC-3" */
export function codecLabel(codecs) {
  const c = String(codecs || '').split(',')[0].trim();
  return CODEC_NAMES.find(([re]) => re.test(c))?.[1] || '';
}

function subFormat(codecs, mime) {
  const s = `${codecs} ${mime}`.toLowerCase();
  if (/wvtt|vtt/.test(s)) return 'WebVTT';
  if (/stpp|ttml|dfxp/.test(s)) return 'TTML';
  return '';
}

export function formatRate(bps) {
  const n = num(bps);
  if (!n) return '';
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)} Mbps` : `${Math.round(n / 1e3)} kbps`;
}

export function formatDuration(sec) {
  const n = Math.round(num(sec));
  if (!n) return '';
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  const pad = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

const isAudioOnly = (v) => !v.h && !v.w && /mp4a|ac-3|ec-3|opus|mp3|flac/i.test(v.codecs) && !/avc|hvc|hev|vp0?9|av01|dvh/i.test(v.codecs);

/**
 * Choices for the quality picker, best first. Each choice carries what the
 * command builders need: height, width, frame rate, the variant's position in
 * the manifest (for FFmpeg's -map) and, for HLS, the variant playlist URL.
 */
export function qualityOptions(info) {
  if (!info || !Array.isArray(info.variants) || !info.variants.length) return [];
  const video = [];
  let audioOnly = null;
  for (const v of info.variants) {
    if (isAudioOnly(v)) {
      if (!audioOnly || v.bw > audioOnly.bw) audioOnly = v;
      continue;
    }
    video.push(v);
  }
  video.sort((a, b) => b.h - a.h || b.bw - a.bw);

  const seen = new Set();
  const out = [];
  for (const v of video) {
    const key = v.h ? `${v.h}|${Math.round(v.fps || 0) > 30 ? Math.round(v.fps) : ''}` : `bw${v.bw}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const fps = Math.round(v.fps || 0);
    out.push({
      key: `v${v.idx}`,
      label: v.h ? `${v.h}p${fps > 30 ? fps : ''}` : formatRate(v.bw) || `#${v.idx + 1}`,
      detail: v.w && v.h ? `${v.w}×${v.h}` : '',
      rate: formatRate(v.bw),
      h: v.h,
      w: v.w,
      fps,
      bw: v.bw,
      idx: v.idx,
      url: v.url || '',
      audioGroup: v.audioGroup || '',
      audio: false,
    });
  }

  const hasAudio = audioOnly || (info.audio && info.audio.length);
  if (out.length && hasAudio) {
    const track = info.audio?.[0];
    out.push({
      key: 'audio',
      label: 'Audio',
      detail: track ? [track.lang || track.name, track.ch ? `${track.ch} ch` : ''].filter(Boolean).join(' · ') : '',
      rate: formatRate(audioOnly?.bw || track?.bw),
      h: 0,
      w: 0,
      fps: 0,
      bw: audioOnly?.bw || track?.bw || 0,
      idx: audioOnly ? audioOnly.idx : -1,
      url: audioOnly?.url || '',
      audio: true,
    });
  }
  return out;
}

/** Short description for the list row, e.g. "Live · up to 1080p". */
export function describe(info) {
  if (!info || info.error) return '';
  const parts = [];
  if (info.live === true) parts.push('Live');
  else if (info.duration) parts.push(formatDuration(info.duration));
  else if (info.live === false) parts.push('VOD');
  const top = Math.max(0, ...(info.variants || []).map((v) => v.h || 0));
  if (top) parts.push(`up to ${top}p`);
  if (info.audio?.length > 1) parts.push(`${info.audio.length} audio`);
  if (info.subs?.length) parts.push(`${info.subs.length} subtitle${info.subs.length > 1 ? 's' : ''}`);
  return parts.join(' · ');
}

/**
 * What the stream picker offers: video qualities (one at most), audio tracks
 * and subtitle tracks (any number). When the manifest lists audio tracks they
 * replace the "Audio" choice of the quality list.
 */
export function streamChoices(info) {
  const video = qualityOptions(info);
  const audio = (info?.audio || []).map((t, i) => trackChoice(t, i, 'a'));
  const subs = (info?.subs || []).map((t, i) => trackChoice(t, i, 's'));
  return { video: audio.length ? video.filter((o) => !o.audio) : video, audio, subs };
}

function trackChoice(t, i, prefix) {
  const parts = [];
  if (t.name && t.lang && t.lang !== t.name) parts.push(t.lang);
  if (t.ch) parts.push(`${t.ch} ch`);
  if (t.fmt) parts.push(t.fmt);
  if (t.forced) parts.push('forced');
  if (t.role && !/^(main|subtitle|caption)$/i.test(t.role)) parts.push(t.role.toLowerCase());
  return {
    ...t,
    key: `${prefix}${i}`,
    label: t.name || t.lang || `Track ${i + 1}`,
    detail: parts.join(' · '),
    rate: formatRate(t.bw),
  };
}

/** The audio track to start with: the default one of the video's group. */
function defaultAudio(audio, video) {
  if (!audio.length) return [];
  const group = video?.audioGroup;
  const inGroup = group ? audio.filter((t) => t.group === group) : [];
  const pick = inGroup.find((t) => t.def) || inGroup[0] || audio.find((t) => t.def) || audio[0];
  return [pick];
}

/**
 * The streams picked for an item.
 * @param pref.q video quality key; 'none' (or 'audio', the Audio choice of
 *   the other tools) means no video
 * @param pref.a audio track keys; missing means the default track
 * @param pref.s subtitle track keys; missing means none
 */
export function pickStreams(choices, pref = {}) {
  const { video, audio, subs } = choices;
  const noVideo = pref.q === 'none' || (pref.q === 'audio' && audio.length > 0);
  let v = noVideo ? null : video.find((o) => o.key === pref.q) || video[0] || null;
  const a = Array.isArray(pref.a) ? audio.filter((t) => pref.a.includes(t.key)) : defaultAudio(audio, v || video[0]);
  const s = Array.isArray(pref.s) ? subs.filter((t) => pref.s.includes(t.key)) : [];
  // never nothing: that would leave the choice to the tool
  if (!v && !a.length && !s.length) v = video[0] || null;
  return { video: v, audio: a, subs: s };
}
