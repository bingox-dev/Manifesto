// End-to-end test: loads the unpacked extension into Chrome, serves a page
// that requests playlists, subtitles and media files, and checks the popup,
// side panel, options page, manifest reading, clipboard output and session
// handling.
//
//   node e2e.mjs [screenshot folder]

import puppeteer from 'puppeteer-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(HERE, '../extension');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SHOTS = process.argv[2] || '';
const PROFILE = fs.mkdtempSync(path.join(process.env.E2E_TMP || os.tmpdir(), 'mf-e2e-'));

// ---------- test server ----------

const MB = 1024 * 1024;
const HLS = 'application/vnd.apple.mpegurl';

const MASTER = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",CHANNELS="2",DEFAULT=YES,URI="audio/en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Hebrew",LANGUAGE="he",CHANNELS="6",URI="audio/he.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",URI="subs/en.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Hebrew",LANGUAGE="he",URI="subs/he.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=842x480,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aud"
v480/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aud"
v720/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud"
v1080/index.m3u8
`;
// 12:34 of VOD
const MEDIA = `#EXTM3U\n#EXT-X-TARGETDURATION:10\n${'#EXTINF:10.0,\nseg.ts\n'.repeat(75)}#EXTINF:4.0,\nseg.ts\n#EXT-X-ENDLIST\n`;

// protection inside the Representations and a duration with years and
// months, as in Bitmovin's DRM demo
const CP = `<ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="eb676abb-cb34-5e96-bbcf-616630f1a3da" xmlns:cenc="urn:mpeg:cenc:2013"/>
        <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>
        <ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"/>`;
const MPD = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="P0Y0M0DT0H42M10.000S">
  <!-- <ContentProtection schemeIdUri="urn:uuid:94ce86fb-07ff-4f43-adb8-93d2fa968ca2"/> -->
  <Period>
    <AdaptationSet mimeType="video/mp4">
      <Representation id="v1" bandwidth="900000" width="640" height="360" codecs="avc1.4d401e">${CP}</Representation>
      <Representation id="v2" bandwidth="2500000" width="1280" height="720" codecs="avc1.4d401f">${CP}</Representation>
      <Representation id="v3" bandwidth="5000000" width="1920" height="1080" codecs="avc1.640028">${CP}</Representation>
    </AdaptationSet>
    <AdaptationSet contentType="audio" lang="en"><Representation id="a1" bandwidth="128000" codecs="mp4a.40.2"/></AdaptationSet>
  </Period>
</MPD>`;

const bodies = {
  '/live/master.m3u8': [HLS, MASTER],
  '/live/v480/index.m3u8': [HLS, MEDIA],
  '/live/v720/index.m3u8': [HLS, MEDIA],
  '/live/v1080/index.m3u8': [HLS, MEDIA],
  '/live/audio/en.m3u8': [HLS, MEDIA],
  '/live/other.m3u8': [HLS, MEDIA],
  '/live/after-restart.m3u8': [HLS, MEDIA],
  '/dash/stream.mpd': ['application/dash+xml', MPD],
  '/subs/en.vtt': ['text/vtt', 'WEBVTT\n'],
  '/api/play': ['application/x-mpegURL', '#EXTM3U\n#EXTINF:4,\na.ts\n'],
  '/media/clip.mp4': ['video/mp4', Buffer.alloc(1.5 * MB)],
  '/media/small.mp4': ['video/mp4', Buffer.alloc(0.5 * MB)],
  '/media/big.mp4': ['video/mp4', Buffer.alloc(3 * MB)],
  '/static/app.js': ['application/javascript', 'void 0;'],
};

// `later` is requested after a pause, once the master has been read
const page = (title, urls, later = []) => `<!doctype html><title>${title}</title><body>
<script>
const get = (list) => Promise.all(list.map((u) => fetch(u).then((r) => r.arrayBuffer())));
get(${JSON.stringify(urls)})
  .then(() => new Promise((r) => setTimeout(r, ${later.length ? 1500 : 0})))
  .then(() => get(${JSON.stringify(later)}))
  .then(() => (document.body.dataset.done = '1'));
</script>`;

const pages = {
  '/': page(
    'E2E Stream Page',
    ['/live/master.m3u8', '/dash/stream.mpd', '/subs/en.vtt', '/api/play?id=7', '/media/clip.mp4', '/static/app.js'],
    ['/live/v720/index.m3u8'],
  ),
  '/sizes': page('Sizes', ['/media/small.mp4', '/media/big.mp4']),
  '/disabled': page('Disabled', ['/live/other.m3u8']),
  '/restart': page('After restart', ['/live/after-restart.m3u8']),
};

// Like a CDN firewall (Cloudflare, hotlink protection): the DASH manifest is
// served only to requests that come from the page
const GUARDED = new Set(['/dash/stream.mpd']);
let refused = 0;

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (GUARDED.has(pathname) && !String(req.headers.referer || '').startsWith(`http://${req.headers.host}/`)) {
    refused++;
    res.writeHead(403, { 'Content-Type': 'text/html' });
    return res.end('<h1>Sorry, you have been blocked</h1>');
  }
  if (pages[pathname] !== undefined) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'sid=abc123; Path=/' });
    return res.end(pages[pathname]);
  }
  const hit = bodies[pathname];
  if (!hit) {
    res.writeHead(404);
    return res.end();
  }
  const [type, body] = hit;
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store' });
  res.end(buf);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const MASTER_URL = `${ORIGIN}/live/master.m3u8`;

// ---------- helpers ----------

let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  enableExtensions: [EXT],
  userDataDir: PROFILE,
  args: ['--no-first-run', '--no-default-browser-check'],
});

const findWorker = async () => {
  const target = await browser.waitForTarget(
    (t) => t.type() === 'service_worker' && t.url().endsWith('/js/background.js'),
    { timeout: 15000 },
  );
  // no debugger attached to the worker: an attached worker cannot be stopped
  return { target, id: new URL(target.url()).host };
};

const workerGone = () =>
  new Promise((resolve) => {
    const on = (tg) => {
      if (tg.type() !== 'service_worker') return;
      browser.off('targetdestroyed', on);
      resolve();
    };
    browser.on('targetdestroyed', on);
  });

let { id: EXT_ID } = await findWorker();
const extUrl = (p) => `chrome-extension://${EXT_ID}/${p}`;

// an extension page used to query chrome.* APIs from the test
let ctl = null;
async function control() {
  if (!ctl || ctl.isClosed()) {
    ctl = await browser.newPage();
    for (let i = 0; ; i++) {
      try {
        await ctl.goto(extUrl('options.html'));
        break;
      } catch (err) {
        if (i >= 30) throw err;
        await sleep(200);
      }
    }
  }
  return ctl;
}
await browser.defaultBrowserContext().overridePermissions(`chrome-extension://${EXT_ID}`, ['clipboard-read', 'clipboard-sanitized-write']);

// Right after installation Chrome needs a moment to route request headers
// (extraHeaders) to the new listeners; pages opened in that window are missed.
async function waitForExtension() {
  for (let i = 0; i < 50; i++) {
    const ok = await (await control())
      .evaluate(async () => (await chrome.storage.session.get('sessionStarted')).sessionStarted && !!(await chrome.storage.local.get('version')).version)
      .catch(() => false);
    if (ok) break;
    await sleep(100);
  }
  await sleep(1000);
}

async function visit(tab, p) {
  await tab.goto(ORIGIN + p);
  await tab.waitForSelector('body[data-done]', { timeout: 10000 });
  await sleep(500); // the list is saved 100 ms after the last detection
}

async function openUi(file, view = 'tabAll') {
  const p = await browser.newPage();
  await p.setViewport(file === 'popup.html' ? { width: 440, height: 600 } : { width: 380, height: 760 });
  await p.goto(extUrl(file));
  await p.waitForSelector('body.ready');
  await p.click(`label:has(#${view})`);
  await sleep(200);
  return p;
}

const names = (p) => p.$$eval('#popupUrlList .row .fname', (n) => n.map((x) => x.textContent));
const rowSel = (name) => `#popupUrlList .row:has(.fname[data-test="${name}"])`;
// rows are rebuilt on every change: tag the filename nodes before querying
const tagRows = (p) => p.$$eval('#popupUrlList .row .fname', (n) => n.forEach((x) => (x.dataset.test = x.textContent)));
const rowInfo = async (p, name) => {
  await tagRows(p);
  return p
    .$eval(rowSel(name), (r) => ({
      open: r.classList.contains('open'),
      badge: r.querySelector('.badge').textContent,
      meta: r.querySelector('.meta > span').textContent,
      tags: [...r.querySelectorAll('.tag')].map((t) => t.textContent),
    }))
    .catch(() => null);
};
const openRow = async (p, name) => {
  const info = await rowInfo(p, name);
  if (!info?.open) {
    await p.click(`${rowSel(name)} .row-toggle`);
    await sleep(200);
  }
};
const panel = (p) =>
  p
    .$eval('#popupUrlList .row.open .panel', (n) => ({
      qualities: [...n.querySelectorAll('.q')].map((q) => q.querySelector('b').textContent),
      chosen: n.querySelector('.q[aria-pressed="true"] b')?.textContent || '',
      method: n.querySelector('.fmt[aria-pressed="true"]')?.textContent || n.querySelector('select.more')?.value || '',
      cmd: n.querySelector('.cmd').textContent,
      ext: n.querySelector('.ext').textContent,
      placeholder: n.querySelector('.save-name').placeholder,
      notice: n.querySelector('.notice')?.textContent || '',
      button: n.querySelector('.copy-main').textContent,
    }))
    .catch(() => null);
const clickIn = (p, sel) => p.click(`#popupUrlList .row.open .panel ${sel}`);
// N_m3u8DL-RE's stream picker: per section, the chips (with * when picked) and the count
const picker = (p) =>
  p
    .$$eval('#popupUrlList .row.open .streams .sec', (secs) =>
      Object.fromEntries(
        secs.map((sec) => {
          const kind = sec.querySelector('.sec-count').dataset.kind;
          const chips = [...sec.querySelectorAll('.q')].map((q) => q.querySelector('b').textContent + (q.getAttribute('aria-pressed') === 'true' ? '*' : ''));
          return [kind, { chips: chips.join(), count: sec.querySelector('.sec-count').textContent }];
        }),
      ),
    )
    .catch(() => null);
const pickStream = async (p, kind, label) => {
  await p.$$eval(`#popupUrlList .row.open .q[data-kind="${kind}"]`, (b, l) => b.find((x) => x.querySelector('b').textContent === l)?.click(), label);
  await sleep(80);
};
const mux = async (p, label) => {
  await p.$$eval('#popupUrlList .row.open .mux .fmt', (b, l) => b.find((x) => x.textContent === l)?.click(), label);
  await sleep(150);
};
const chip = (p, label) => p.$$eval('#popupUrlList .row.open .fmt', (b, l) => b.find((x) => x.textContent === l)?.click(), label);
const quality = (p, label) =>
  p.$$eval('#popupUrlList .row.open .q', (b, l) => b.find((x) => x.querySelector('b').textContent === l)?.click(), label);
// Contrast audit of what is on screen (WCAG 2.2): text against its real background
// (4.5:1, 3:1 for large text), icons and the edges of controls (3:1), and no text under 11px.
// With ring set, it also reports the focus outline of `ring` (a selector, or the focused element).
const audit = (p, ring = '') =>
  p.evaluate((ringSel) => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 1;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgba = (c) => {
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = 'rgba(0,0,0,0)';
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (top, bot) => {
      const a = top[3] + bot[3] * (1 - top[3]);
      return a ? [0, 1, 2].map((i) => (top[i] * top[3] + bot[i] * bot[3] * (1 - top[3])) / a).concat(a) : [0, 0, 0, 0];
    };
    const bgOf = (el) => {
      const layers = [];
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      return layers.reduceRight((acc, c) => over(c, acc), [255, 255, 255, 1]);
    };
    const lum = ([r, g, b]) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (fg, bg) => {
      const [hi, lo] = [lum(over(fg, bg)), lum(bg)].sort((a, b) => b - a);
      return (hi + 0.05) / (lo + 0.05);
    };
    const shown = (el) => {
      if (!el.getClientRects().length || el.closest('.sr-only, :disabled, [aria-disabled="true"]')) return false;
      for (let n = el; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.visibility === 'hidden' || Number(s.opacity) < 1) return false;
      }
      return true;
    };
    const name = (el, text = '') =>
      `${el.tagName.toLowerCase()}${el.classList.length ? '.' + [...el.classList].join('.') : ''}${text ? ` "${text.trim().slice(0, 28)}"` : ''}`;
    const out = { text: [], ui: [], small: [] };

    const seen = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let t; (t = walker.nextNode()); ) {
      const el = t.parentElement;
      if (!t.textContent.trim() || seen.has(el) || el.closest('option, script, style, svg') || !shown(el)) continue;
      seen.add(el);
      const s = getComputedStyle(el);
      const size = parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      const r = ratio(rgba(s.color), bgOf(el));
      if (r < (large ? 3 : 4.5)) out.text.push(`${name(el, t.textContent)} ${r.toFixed(2)}:1`);
      if (size < 11) out.small.push(`${name(el, t.textContent)} ${size}px`);
    }
    for (const el of document.querySelectorAll('input[placeholder]')) {
      if (el.value || !shown(el)) continue;
      const r = ratio(rgba(getComputedStyle(el, '::placeholder').color), bgOf(el));
      if (r < 4.5) out.text.push(`${name(el)} placeholder ${r.toFixed(2)}:1`);
    }
    for (const el of document.querySelectorAll('svg.icon')) {
      if (!shown(el)) continue;
      const r = ratio(rgba(getComputedStyle(el).stroke), bgOf(el));
      if (r < 3) out.ui.push(`icon in ${name(el.parentElement)} ${r.toFixed(2)}:1`);
    }
    const controls = '.q, .fmt, .chip, .field, .filter, .formats select, .btn:not(.btn-primary):not(.btn-ghost), select, textarea, input[type="number"], input[type="text"]:not(.field input, .filter input)';
    for (const el of document.querySelectorAll(controls)) {
      if (!shown(el)) continue;
      const r = ratio(rgba(getComputedStyle(el).borderTopColor), bgOf(el.parentElement));
      if (r < 3) out.ui.push(`edge of ${name(el, el.textContent)} ${r.toFixed(2)}:1`);
    }
    for (const el of document.querySelectorAll('.switch')) {
      if (!shown(el)) continue;
      const r = ratio(rgba(getComputedStyle(el).backgroundColor), bgOf(el.parentElement));
      if (r < 3) out.ui.push(`${name(el)}[${el.getAttribute('aria-checked')}] track ${r.toFixed(2)}:1`);
    }

    const el = ringSel ? document.querySelector(ringSel) : document.activeElement;
    if (el && el !== document.body) {
      const s = getComputedStyle(el);
      out.ring = {
        el: name(el, el.textContent),
        style: s.outlineStyle,
        width: parseFloat(s.outlineWidth),
        ratio: s.outlineStyle === 'none' ? 0 : Number(ratio(rgba(s.outlineColor), bgOf(el.parentElement)).toFixed(2)),
      };
    }
    return out;
  }, ring);
const readable = async (p, label) => {
  const r = await audit(p);
  const list = (a) => a.slice(0, 8).join('\n      ') + (a.length > 8 ? `\n      ...and ${a.length - 8} more` : '');
  check(`${label}: text contrast is at least 4.5:1`, !r.text.length, list(r.text));
  check(`${label}: icons and control edges are at least 3:1`, !r.ui.length, list(r.ui));
  check(`${label}: no text under 11px`, !r.small.length, list(r.small));
};
const ringOk = (r) => r && r.style !== 'none' && r.width >= 2 && r.ratio >= 3;
const storage = (p, key) => p.evaluate((k) => chrome.storage.local.get(k).then((v) => v[k]), key);
const setStorage = (p, obj) => p.evaluate((o) => chrome.storage.local.set(o), obj);
const clipboard = (p) => p.evaluate(() => navigator.clipboard.readText());
const text = (p, sel) => p.$eval(sel, (n) => n.textContent);

try {
  // ---------- detection and grouping ----------
  await waitForExtension();
  const site = await browser.newPage();
  await visit(site, '/');

  const badge = await (await control()).evaluate(() => chrome.action.getBadgeText({}));
  check('badge counts 4 detections (the variant playlist is not counted)', badge === '4', `badge="${badge}"`);

  const stored = await storage(await control(), 'urlStorage');
  const m = stored.find((e) => e.filename === 'master.m3u8');
  const variant = stored.find((e) => e.url === `${ORIGIN}/live/v720/index.m3u8`);
  check('the variant playlist is stored under its master', variant && variant.parent === m?.requestId, JSON.stringify(variant && { parent: variant.parent, master: m?.requestId }));
  check(
    'the manifest was read: 3 variants, VOD 12:34, two audio and two subtitle tracks',
    m?.info?.variants?.length === 3 && m.info.duration === 754 && m.info.live === false && m.info.audio?.length === 2 && m.info.subs?.length === 2,
    JSON.stringify(m?.info),
  );
  check('reading the manifest is not listed as a detection', stored.filter((e) => e.url.includes('/v1080/')).length === 0);
  const dash = stored.find((e) => e.type === 'DASH');
  check(
    'a manifest the server refuses to the extension is read from inside the page',
    dash?.info && !dash.info.error && dash.info.duration === 2530 && dash.info.scheme === 'cenc',
    JSON.stringify(dash?.info),
  );
  const direct = await (await control()).evaluate((u) => fetch(u, { cache: 'no-store' }).then((r) => r.status), `${ORIGIN}/dash/stream.mpd`);
  check('(the same manifest requested by the extension itself is refused)', direct === 403 && refused > 0, `status ${direct}`);
  check(
    'DASH protection: CENC, Widevine and PlayReady, the key ID, nothing from comments',
    JSON.stringify([...(dash?.info?.drm || [])].sort()) === '["PlayReady","Widevine"]' && dash.info.kids?.[0] === 'eb676abbcb345e96bbcf616630f1a3da',
    JSON.stringify(dash?.info),
  );
  const h = (n) => m?.headers.find((x) => x.name.toLowerCase() === n)?.value;
  check('request headers captured (Cookie, Referer, User-Agent)', h('cookie') === 'sid=abc123' && h('referer') === `${ORIGIN}/` && /Chrome/.test(h('user-agent') || ''), JSON.stringify(m?.headers));
  check('response Content-Type merged in', h('content-type') === HLS);

  const popup = await openUi('popup.html');
  const found = await names(popup);
  check(
    'popup lists HLS, DASH, VTT and Content-Type HLS; hides the variant, MP4 and JS',
    JSON.stringify([...found].sort()) === JSON.stringify(['en.vtt', 'master.m3u8', 'play', 'stream.mpd']),
    JSON.stringify(found),
  );
  check('rows are grouped under the page title and host', (await text(popup, '.g-title')) === 'E2E Stream Page' && (await text(popup, '.g-host')) === '127.0.0.1');
  check('segment counts', (await text(popup, '#countAll')) === '4' && (await text(popup, '#countThis')) === '');
  check('footer counts the grouped variant', (await text(popup, '#status')) === '4 in this session · 1 variant playlists grouped', await text(popup, '#status'));

  const masterRow = await rowInfo(popup, 'master.m3u8');
  check(
    'master row: length, top quality and a variants tag',
    masterRow?.badge === 'HLS' && masterRow.meta.startsWith('12:34 · up to 1080p · ') && masterRow.tags.join() === '3 variants',
    JSON.stringify(masterRow),
  );
  const dashRow = await rowInfo(popup, 'stream.mpd');
  check('DASH row shows a DRM tag', dashRow?.tags.includes('DRM') && dashRow.meta.startsWith('42:10 · up to 1080p'), JSON.stringify(dashRow));
  check('Content-Type detection labels the row', (await rowInfo(popup, 'play'))?.badge === 'HLS');
  check('the first row with qualities opens by itself', (await popup.$$('#popupUrlList .row.open')).length === 1);

  const badgeAfterOpen = await (await control()).evaluate(() => chrome.action.getBadgeText({}));
  check('opening the popup resets the badge', badgeAfterOpen === '', `badge="${badgeAfterOpen}"`);

  // ---------- details panel: quality, file name, format ----------
  await popup.bringToFront();
  await openRow(popup, 'master.m3u8');
  let pn = await panel(popup);
  check("quality picker lists the manifest's qualities, best first", pn?.qualities.join() === '1080p,720p,480p,Audio' && pn.chosen === '1080p', JSON.stringify(pn));
  check('save-as placeholder is the automatic name', pn?.placeholder === 'master');

  await chip(popup, 'yt-dlp');
  await sleep(300);
  pn = await panel(popup);
  check('format chip saves the copy format', (await storage(popup, 'copyMethod')) === 'ytdlp' && pn?.method === 'yt-dlp');
  check(
    'yt-dlp preview: best quality, cookie, referer and user agent',
    pn?.cmd.startsWith('yt-dlp --no-part --restrict-filenames -N 4 -f "bv*[height<=1080]+ba/b[height<=1080]" --user-agent "') &&
      pn.cmd.includes('--add-header "Cookie:sid=abc123"') &&
      pn.cmd.includes(`--referer "${ORIGIN}/"`) &&
      pn.cmd.endsWith(`"${MASTER_URL}"`),
    pn?.cmd,
  );

  await quality(popup, '720p');
  await sleep(100);
  pn = await panel(popup);
  check('choosing 720p updates the command', pn?.chosen === '720p' && pn.cmd.includes('-f "bv*[height<=720]+ba/b[height<=720]"'), pn?.cmd);

  await popup.type('#popupUrlList .row.open .save-name', 'My Show: Ep 1');
  pn = await panel(popup);
  check('the typed name goes into the command as you type', pn?.cmd.includes('--output "My Show_ Ep 1.%(ext)s"'), pn?.cmd);
  check('the extension hint follows the tool', pn?.ext === 'auto');

  await clickIn(popup, '.copy-main');
  await sleep(300);
  const copied = await clipboard(popup);
  check('Copy command copies exactly the preview', copied === pn?.cmd, `${copied}\n      vs ${pn?.cmd}`);
  check('status line confirms the copy', (await text(popup, '#status')) === 'Copied: yt-dlp', await text(popup, '#status'));

  await chip(popup, 'N_m3u8DL-RE');
  await sleep(300);
  pn = await panel(popup);
  check(
    'N_m3u8DL-RE picks the resolution and the default audio, and keeps the name',
    pn?.cmd.includes('-sv res="1280x720":for=best -sa lang=en:for=all --header') && pn.cmd.endsWith('--save-name "My Show_ Ep 1"'),
    pn?.cmd,
  );
  let pk = await picker(popup);
  check(
    'N_m3u8DL-RE shows video, audio and subtitle sections',
    pk?.video?.chips === '1080p,720p*,480p' && pk.audio?.chips === 'English*,Hebrew' && pk.subs?.chips === 'English,Hebrew' && pk.subs.count === 'not downloaded',
    JSON.stringify(pk),
  );

  // several audio and subtitle tracks
  await pickStream(popup, 'subs', 'English');
  await pickStream(popup, 'subs', 'Hebrew');
  await pickStream(popup, 'audio', 'Hebrew');
  pn = await panel(popup);
  pk = await picker(popup);
  check('picking every track of a type gives "all"', pn?.cmd.includes('-sv res="1280x720":for=best -sa all -ss all --header') && pk?.subs.count === '2 of 2', `${pn?.cmd} ${JSON.stringify(pk)}`);

  // audio + subtitles, no video
  await pickStream(popup, 'video', '720p');
  pn = await panel(popup);
  pk = await picker(popup);
  check('clicking the picked video again drops the video', !pn?.cmd.includes('-sv ') && pn.cmd.includes(`"${MASTER_URL}" -sa all -ss all`) && pk?.video.count === 'not downloaded', pn?.cmd);

  // subtitles only, then one subtitle
  await pickStream(popup, 'audio', 'English');
  await pickStream(popup, 'audio', 'Hebrew');
  await pickStream(popup, 'subs', 'English');
  pn = await panel(popup);
  check('one subtitle track alone', pn?.cmd.includes(`"${MASTER_URL}" -ss lang=he:for=all --header`), pn?.cmd);
  const lastOne = pn?.cmd;
  await pickStream(popup, 'subs', 'Hebrew');
  pn = await panel(popup);
  check('the last picked stream cannot be dropped', pn?.cmd === lastOne && (await text(popup, '#status')) === 'Keep at least one stream picked', await text(popup, '#status'));

  // back to video + default audio
  await pickStream(popup, 'video', '720p');
  await pickStream(popup, 'audio', 'English');
  await pickStream(popup, 'subs', 'Hebrew');
  pn = await panel(popup);
  check('video and one audio track again', pn?.cmd.includes('-sv res="1280x720":for=best -sa lang=en:for=all --header'), pn?.cmd);

  // the row's quick copy copies the same command as the panel
  await tagRows(popup);
  await popup.click(`${rowSel('master.m3u8')} .quick`);
  await sleep(300);
  check('the row copy button copies the panel command', (await clipboard(popup)) === pn?.cmd);

  await popup.focus('#popupUrlList .row.open .save-name');
  await popup.keyboard.down('Control');
  await popup.keyboard.press('KeyA');
  await popup.keyboard.up('Control');
  await popup.keyboard.press('Backspace');
  pn = await panel(popup);
  check('an empty name falls back to the automatic one', pn?.cmd.endsWith('--save-name "master"'), pn?.cmd);

  // mux after download
  await mux(popup, 'MKV');
  pn = await panel(popup);
  const muxerShown = await popup.$eval('#popupUrlList .row.open .mux select.muxer', (n) => !n.hidden).catch(() => false);
  check('MKV adds -M and names the extension', pn?.cmd.endsWith('--save-name "master" -M format=mkv') && pn.ext === '.mkv' && muxerShown, pn?.cmd);
  check('the mux choice is saved', (await storage(popup, 'nm3u8MuxPref')) === 'mkv');
  await popup.select('#popupUrlList .row.open .mux select.muxer', 'mkvmerge');
  await sleep(150);
  pn = await panel(popup);
  check('mkvmerge as the muxer', pn?.cmd.endsWith('-M format=mkv:muxer=mkvmerge'), pn?.cmd);
  await mux(popup, 'MP4');
  pn = await panel(popup);
  const muxerHidden = await popup.$eval('#popupUrlList .row.open .mux select.muxer', (n) => n.hidden).catch(() => false);
  check('MP4 is muxed by ffmpeg', pn?.cmd.endsWith('-M format=mp4') && pn.ext === '.mp4' && muxerHidden, pn?.cmd);
  await mux(popup, 'Off');
  pn = await panel(popup);
  check('Off removes -M', !pn?.cmd.includes(' -M ') && pn.ext === 'auto', pn?.cmd);

  // the DASH item: its only audio track
  await openRow(popup, 'stream.mpd');
  pn = await panel(popup);
  pk = await picker(popup);
  check('an item with one audio track takes all audio', pn?.cmd.includes('-sv res="1920x1080":for=best -sa all --header') && pk?.audio?.chips === 'en*' && !pk.subs, `${pn?.cmd} ${JSON.stringify(pk)}`);
  await openRow(popup, 'master.m3u8');

  await chip(popup, 'FFmpeg');
  await sleep(300);
  pn = await panel(popup);
  check(
    'the stream picker and mux belong to N_m3u8DL-RE only',
    pn?.qualities.join() === '1080p,720p,480p,Audio' && !(await popup.$('#popupUrlList .row.open .streams')) && !(await popup.$('#popupUrlList .row.open .mux')),
    JSON.stringify(pn?.qualities),
  );
  check('FFmpeg maps the chosen variant', pn?.cmd.includes(`-i "${MASTER_URL}" -map 0:p:1 -c copy "master.ts"`) && pn.ext === '.ts', pn?.cmd);
  await quality(popup, 'Audio');
  pn = await panel(popup);
  check('the Audio choice copies audio only', pn?.cmd.includes('-map 0:a:0 -c copy "master.m4a"') && pn.ext === '.m4a', pn?.cmd);
  await quality(popup, '720p');

  await popup.select('#popupUrlList .row.open select.more', 'hlsdl');
  await sleep(300);
  pn = await panel(popup);
  check('"More" formats: hlsdl downloads the chosen variant playlist', pn?.method === 'hlsdl' && pn.cmd.endsWith(`"${ORIGIN}/live/v720/index.m3u8"`), pn?.cmd);

  // DRM panel
  await openRow(popup, 'stream.mpd');
  pn = await panel(popup);
  const facts = await popup.$$eval('#popupUrlList .row.open .notice .fact', (n) => n.map((x) => x.textContent));
  const kid = await popup.$eval('#popupUrlList .row.open .notice .kid code', (n) => n.textContent).catch(() => '');
  check(
    'DRM panel lists CENC, Widevine, PlayReady and the key ID',
    facts.join() === 'CENC,Widevine,PlayReady' && kid === 'eb676abbcb345e96bbcf616630f1a3da' && pn?.qualities.join() === '1080p,720p,360p,Audio',
    JSON.stringify({ facts, kid, pn }),
  );
  const drmTip = await popup.$eval('#popupUrlList .row.open .tag-drm', (n) => n.title).catch(() => '');
  check('the DRM tag explains itself on hover', drmTip === 'CENC · Widevine · PlayReady', drmTip);
  check('only one row is open at a time', (await popup.$$('#popupUrlList .row.open')).length === 1);
  await openRow(popup, 'master.m3u8');

  // copy all, plain URLs
  await chip(popup, 'URL');
  await sleep(300);
  pn = await panel(popup);
  check('URL formats copy the master URL', pn?.cmd === MASTER_URL && pn.button === 'Copy URL' && pn.ext === 'no file', JSON.stringify(pn));
  await popup.click('#copyAll');
  await sleep(300);
  const all = await clipboard(popup);
  check('copy all puts every visible URL on its own line, without variants', all.split('\r\n').length === 4 && all.includes(`${ORIGIN}/api/play?id=7`) && !all.includes('v720'), JSON.stringify(all));

  await setStorage(popup, { userCommand1: '' });
  await popup.select('#popupUrlList .row.open select.more', 'user1');
  await sleep(300);
  await tagRows(popup);
  await popup.click(`${rowSel('en.vtt')} .quick`);
  await sleep(300);
  check('empty user command falls back to the URL', (await clipboard(popup)) === `${ORIGIN}/subs/en.vtt`);
  check('fallback is explained in the status line', (await text(popup, '#status')).includes('plain URLs'));
  await setStorage(popup, { userCommand1: 'dl "%variant%" -q %quality% -o "%name%"' });
  await sleep(300);
  pn = await panel(popup);
  check('user command placeholders follow the chosen quality', pn?.cmd === `dl "${ORIGIN}/live/v720/index.m3u8" -q 720p -o "master"`, pn?.cmd);
  await chip(popup, 'URL');
  await sleep(200);

  // ---------- media files and size filter ----------
  await setStorage(popup, { filePref: false });
  await visit(site, '/?again=1');
  const clip = await rowInfo(popup, 'clip.mp4');
  check('media files appear when not ignored, with size', clip?.badge === 'MP4' && clip.meta.includes('1.5 MB'), JSON.stringify(clip));
  check('already listed URLs are not added twice', (await names(popup)).filter((x) => x === 'master.m3u8').length === 1);

  await setStorage(popup, { fileSizePref: true, fileSizeAmount: '2' });
  await visit(site, '/sizes');
  const n2 = await names(popup);
  check('size filter keeps the 3 MB file and drops the 0.5 MB one', n2.includes('big.mp4') && !n2.includes('small.mp4'), JSON.stringify(n2));

  await setStorage(popup, { downloadDirectPref: true });
  await sleep(200);
  check('media files get a download button when set to download', (await popup.$$('#popupUrlList .row:has(.cat-files) .quick .icon-download')).length >= 2);
  await setStorage(popup, { downloadDirectPref: false });

  // ---------- search, type chips, limit, delete ----------
  await popup.type('#filterInput', 'mpd');
  await sleep(200);
  check('search narrows the list', JSON.stringify(await names(popup)) === '["stream.mpd"]', JSON.stringify(await names(popup)));
  await popup.click('#clearFilterInput');
  await sleep(200);
  check('clearing the search restores the list', (await names(popup)).length === 6, JSON.stringify(await names(popup)));

  await popup.click('.chip[data-type="subtitles"]');
  await sleep(200);
  check('"Subtitles" chip shows subtitles only', JSON.stringify(await names(popup)) === '["en.vtt"]' && (await storage(popup, 'typeFilter')) === 'subtitles');
  await popup.click('.chip[data-type="files"]');
  await sleep(200);
  check('"Files" chip shows media files only', JSON.stringify([...(await names(popup))].sort()) === '["big.mp4","clip.mp4"]', JSON.stringify(await names(popup)));
  await popup.click('.chip[data-type="all"]');
  await sleep(200);

  await setStorage(popup, { recentPref: true, recentAmount: '2' });
  await sleep(200);
  check('"latest entries" limit applies', (await names(popup)).length === 2);
  await setStorage(popup, { recentPref: false });
  await sleep(200);

  await tagRows(popup);
  await popup.hover(`${rowSel('en.vtt')} .row-toggle`);
  await popup.click(`${rowSel('en.vtt')} .del`);
  await sleep(300);
  check('delete removes one entry', !(await names(popup)).includes('en.vtt') && (await names(popup)).length === 5);

  // ---------- contrast and readability ----------
  await popup.mouse.move(0, 0);
  await readable(popup, 'list');
  await tagRows(popup);
  const tint = (name) =>
    popup.$eval(rowSel(name), (r) => {
      const [red, green] = getComputedStyle(r.querySelector('.row-main')).backgroundColor.match(/\d+/g).map(Number);
      return { drm: r.classList.contains('drm'), reddish: red - green >= 6 };
    });
  const drmTint = await tint('stream.mpd');
  const plainTint = await tint('master.m3u8');
  check('a DRM row is tinted soft red, other rows are not', drmTint.drm && drmTint.reddish && !plainTint.drm && !plainTint.reddish, JSON.stringify({ drmTint, plainTint }));
  await openRow(popup, 'stream.mpd');
  await popup.mouse.move(0, 0);
  await readable(popup, 'DRM panel');
  await openRow(popup, 'master.m3u8');
  await chip(popup, 'N_m3u8DL-RE');
  await sleep(300);
  await mux(popup, 'MKV');
  await popup.mouse.move(0, 0);
  await readable(popup, 'stream picker');
  await popup.click('#popupUrlList .row.open .save-name');
  const fieldRing = (await audit(popup, '#popupUrlList .row.open .field')).ring;
  await popup.keyboard.press('Tab');
  const keyRing = (await audit(popup)).ring;
  check('focus is a solid 2px ring at 3:1 (field and keyboard focus)', ringOk(fieldRing) && ringOk(keyRing), JSON.stringify({ fieldRing, keyRing }));
  await mux(popup, 'Off');
  await chip(popup, 'URL');
  await sleep(300);

  if (SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    for (const f of fs.readdirSync(SHOTS)) if (f.endsWith('.png')) fs.rmSync(path.join(SHOTS, f));
    await chip(popup, 'yt-dlp');
    await sleep(300);
    await popup.click('.chip[data-type="stream"]');
    await sleep(200);
    await openRow(popup, 'stream.mpd');
    await openRow(popup, 'master.m3u8');
    await popup.mouse.move(0, 0);
    await popup.screenshot({ path: path.join(SHOTS, 'popup.png') });
    await openRow(popup, 'stream.mpd');
    await popup.mouse.move(0, 0);
    await popup.screenshot({ path: path.join(SHOTS, 'popup-drm.png') });
    await openRow(popup, 'master.m3u8');
    await chip(popup, 'N_m3u8DL-RE');
    await sleep(300);
    await pickStream(popup, 'audio', 'Hebrew');
    await pickStream(popup, 'subs', 'Hebrew');
    await mux(popup, 'MKV');
    await popup.mouse.move(0, 0);
    await popup.screenshot({ path: path.join(SHOTS, 'popup-streams.png') });
    await pickStream(popup, 'audio', 'Hebrew');
    await pickStream(popup, 'subs', 'Hebrew');
    await mux(popup, 'Off');
    await chip(popup, 'yt-dlp');
    await sleep(300);
    await popup.click('.chip[data-type="all"]');
    await sleep(200);
    await popup.evaluate(() => document.getElementById('urlList').scrollTo(0, 0));
    await popup.screenshot({ path: path.join(SHOTS, 'popup-list.png') });
    await openRow(popup, 'master.m3u8');
  }

  await popup.click(`label:has(#tabThis)`);
  await sleep(200);
  check('"This tab" shows nothing for the popup\'s own tab', (await names(popup)).length === 0 && !(await popup.$eval('#placeholder', (n) => n.hidden)));
  check('buttons are disabled on an empty list', await popup.$eval('#copyAll', (b) => b.disabled));
  if (SHOTS) await popup.screenshot({ path: path.join(SHOTS, 'popup-empty.png') });
  await popup.click(`label:has(#tabAll)`);
  await sleep(200);

  // ---------- detection switch ----------
  await popup.click('#disablePref');
  await sleep(200);
  check(
    'the switch turns detection off',
    (await storage(popup, 'disablePref')) === true &&
      (await popup.$eval('#disablePref', (b) => b.getAttribute('aria-checked'))) === 'false' &&
      (await text(popup, '#stateText')).startsWith('Paused'),
  );
  await visit(site, '/disabled');
  check('nothing is detected while off', !(await names(popup)).includes('other.m3u8'));
  await popup.click('#disablePref');
  await sleep(200);

  // ---------- side panel ----------
  const side = await openUi('sidepanel.html');
  const sideNames = await names(side);
  check('side panel lists the same entries', sideNames.length === 5, JSON.stringify(sideNames));
  await openRow(side, 'master.m3u8');
  const sp = await panel(side);
  check('side panel remembers the quality chosen in the popup', sp?.chosen === '720p', JSON.stringify(sp));
  if (SHOTS) {
    await side.mouse.move(0, 0);
    await side.screenshot({ path: path.join(SHOTS, 'sidepanel.png') });
  }
  await side.close();

  // ---------- options page ----------
  const opts = await browser.newPage();
  await opts.setViewport({ width: 900, height: 1000 });
  await opts.goto(extUrl('options.html'));
  await opts.waitForFunction(() => document.querySelector('#copyMethod').options.length === 11);
  await sleep(200);
  check('options reflect stored values', (await opts.$eval('#filePref', (c) => c.checked)) === false && (await opts.$eval('#fileSizeAmount', (c) => c.value)) === '2');
  check('manifest reading and grouping are on by default', (await opts.$eval('#parsePref', (c) => c.checked)) && (await opts.$eval('#groupPref', (c) => c.checked)));
  await opts.select('#copyMethod', 'ffmpeg');
  await sleep(200);
  await opts.type('#customCommand', '-loglevel error');
  await opts.click('h1');
  await sleep(600);
  check('extra parameters are stored per command type', (await storage(opts, 'customCommandffmpeg')) === '-loglevel error');
  await opts.click('#customCommandPref');
  await sleep(200);
  await opts.click('#subtitlePref');
  await sleep(200);
  check('checkbox saves immediately', (await storage(opts, 'subtitlePref')) === true);
  await opts.type('#regexCommand', '(');
  await sleep(100);
  check('invalid regex shows a warning', !(await opts.$eval('#regexWarning', (n) => n.hidden)));
  await opts.type('#blacklistEntries', 'tracker\n  \nads');
  await opts.click('h1');
  await sleep(600);
  check('textarea saves one entry per line', JSON.stringify(await storage(opts, 'blacklistEntries')) === '["tracker","ads"]');
  pn = await panel(popup);
  check('popup follows option changes', pn?.method === 'FFmpeg' && pn.cmd.startsWith('ffmpeg -loglevel error '), JSON.stringify(pn));
  check('options page carries the new name', (await opts.title()) === 'Manifesto options');
  await opts.mouse.move(0, 0);
  await readable(opts, 'options page');
  if (SHOTS) await opts.screenshot({ path: path.join(SHOTS, 'options.png'), fullPage: true });

  await opts.click('#groupPref');
  await sleep(300);
  check('turning grouping off shows variant playlists', (await names(popup)).includes('index.m3u8'), JSON.stringify(await names(popup)));
  await opts.click('#groupPref');
  await sleep(300);
  await opts.close();

  // deleting a master deletes its variants
  await tagRows(popup);
  await popup.click(`${rowSel('master.m3u8')} .del`);
  await sleep(300);
  const afterDelete = await storage(popup, 'urlStorage');
  check('deleting a master also deletes its grouped variants', !afterDelete.some((e) => e.filename === 'master.m3u8' || e.url.includes('/v720/')), JSON.stringify(afterDelete.map((e) => e.filename)));

  // ---------- service worker restart keeps the session ----------
  const cdp = await site.createCDPSession();
  await cdp.send('ServiceWorker.enable');
  const stopped = workerGone();
  await cdp.send('ServiceWorker.stopAllWorkers');
  await Promise.race([stopped, sleep(5000)]);
  await sleep(1000);
  check('service worker is stopped', !browser.targets().some((tg) => tg.type() === 'service_worker'));
  await visit(site, '/restart');
  await sleep(500);
  const afterRestart = await storage(popup, 'urlStorage');
  check(
    'a stopped service worker wakes up, keeps the list and adds new URLs',
    afterRestart.length === 5 && afterRestart.some((e) => e.filename === 'after-restart.m3u8'),
    JSON.stringify(afterRestart.map((e) => e.filename)),
  );
  const woke = afterRestart.find((e) => e.filename === 'after-restart.m3u8');
  check(
    'request headers are still captured after the worker wakes up',
    woke?.headers.some((x) => x.name.toLowerCase() === 'cookie' && x.value === 'sid=abc123'),
    JSON.stringify(woke?.headers),
  );
  check('manifests are still read after the worker wakes up', woke?.info?.duration === 754, JSON.stringify(woke?.info));
  check('the DASH entry kept what was read before the restart', afterRestart.find((e) => e.type === 'DASH')?.info?.drm?.[0] === 'Widevine');

  // ---------- new browser session -> "History" ----------
  const before = (await names(popup)).length;
  await popup.close();
  await (await control()).evaluate(() => chrome.storage.session.clear());
  const stopped2 = workerGone();
  await cdp.send('ServiceWorker.stopAllWorkers');
  await Promise.race([stopped2, sleep(5000)]);
  await sleep(1000);
  const popup2 = await openUi('popup.html', 'tabAll'); // its port wakes the worker
  await sleep(800);
  check('a new session starts with an empty list', (await names(popup2)).length === 0);
  await popup2.click(`label:has(#tabPrevious)`);
  await sleep(200);
  check('earlier entries move to "History"', (await names(popup2)).length === before, `${(await names(popup2)).length} vs ${before}`);
  await popup2.click('#clearList');
  await sleep(300);
  check('"Clear list" empties the history', (await storage(popup2, 'urlStorageRestore')).length === 0);

  // ---------- reset ----------
  await popup2.evaluate(() => chrome.runtime.sendMessage({ type: 'reset' }));
  await sleep(300);
  check('reset restores defaults', (await storage(popup2, 'filePref')) === true && (await storage(popup2, 'copyMethod')) === 'url' && (await storage(popup2, 'subtitlePref')) === false);
} catch (err) {
  failures++;
  console.log('FAIL  unexpected error\n', err);
} finally {
  await browser.close();
  server.close();
  fs.rmSync(PROFILE, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
