// Unit tests for the pure modules: node --test test/core.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULTS } from '../extension/js/core/defaults.js';
import {
  classify,
  matchByPath,
  matchByMime,
  deriveName,
  shouldIgnore,
  rotateSessions,
  mergeHeaders,
  pickHeaders,
  REQUEST_HEADERS,
} from '../extension/js/core/detect.js';
import { buildCommand, formatBytes, sourceLabel, outputName, formatTimestamp, sanitizeName } from '../extension/js/core/commands.js';

const S = (over = {}) => ({ ...DEFAULTS, ...over });

// ---------- classification ----------

test('detects stream manifests by extension', () => {
  assert.deepEqual(matchByPath('https://cdn.example.com/live/master.m3u8?token=1'), { type: 'HLS', category: 'stream' });
  assert.deepEqual(matchByPath('https://cdn.example.com/v/manifest.mpd'), { type: 'DASH', category: 'stream' });
  assert.deepEqual(matchByPath('https://cdn.example.com/v/main.f4m'), { type: 'HDS', category: 'stream' });
  assert.deepEqual(matchByPath('https://cdn.example.com/v/video.ism/Manifest'), { type: 'MSS', category: 'stream' });
  assert.deepEqual(matchByPath('https://cdn.example.com/v/init.json?base64_init=1'), { type: 'DASH', category: 'stream' });
  assert.deepEqual(matchByPath('https://cdn.example.com/hls/index.m3u8/chunk'), { type: 'HLS', category: 'stream' });
});

test('detects subtitles and media files by extension', () => {
  assert.equal(matchByPath('https://x.test/subs/en.vtt').type, 'VTT');
  assert.equal(matchByPath('https://x.test/subs/en.SRT').type, 'SRT');
  assert.equal(matchByPath('https://x.test/subs/en.ttml2').type, 'TTML');
  assert.equal(matchByPath('https://x.test/subs/en.dfxp').type, 'DFXP');
  assert.equal(matchByPath('https://x.test/a/clip.mp4').category, 'files');
  assert.equal(matchByPath('https://x.test/a/seg-001.ts').type, 'TS');
  assert.equal(matchByPath('https://x.test/a/song.mp3').type, 'MP3');
});

test('extension must end there: .ts does not match .tsx, query is ignored', () => {
  assert.equal(matchByPath('https://x.test/src/app.tsx'), null);
  assert.equal(matchByPath('https://x.test/app.js?f=video.m3u8'), null);
  assert.equal(matchByPath('https://x.test/static/app.js'), null);
  assert.equal(matchByPath('not a url'), null);
});

test('Content-Type wins over the extension and ignores parameters', () => {
  assert.deepEqual(matchByMime('application/vnd.apple.mpegurl; charset=UTF-8'), { type: 'HLS', category: 'stream' });
  assert.deepEqual(matchByMime('Application/DASH+XML'), { type: 'DASH', category: 'stream' });
  assert.equal(matchByMime('text/html'), null);
  assert.equal(classify('https://x.test/api/play?id=7', 'application/x-mpegURL').type, 'HLS');
  assert.equal(classify('https://x.test/clip.mp4', 'application/dash+xml').type, 'DASH');
  assert.equal(classify('https://x.test/master.m3u8', 'application/octet-stream').type, 'HLS');
});

test('custom extensions and content types', () => {
  const s = S({ customExtPref: true, customExtEntries: ['.JPG', 'bin'], customCtPref: true, customCtEntries: ['image/'] });
  assert.deepEqual(classify('https://x.test/a/photo.jpg', undefined, s), { type: 'JPG', category: 'custom' });
  assert.deepEqual(classify('https://x.test/a/blob.bin', undefined, s), { type: 'BIN', category: 'custom' });
  assert.deepEqual(classify('https://x.test/a/pic', 'image/png', s), { type: 'CUSTOM', category: 'custom' });
  // off by default
  assert.equal(classify('https://x.test/a/photo.jpg', undefined, S({ customExtEntries: ['jpg'] })), null);
});

// ---------- names ----------

test('filename and hostname', () => {
  assert.deepEqual(deriveName('https://cdn.example.com/live/master.m3u8?x=1'), { filename: 'master.m3u8', hostname: 'cdn.example.com' });
  assert.deepEqual(deriveName('https://cdn.example.com/v/video.ism/Manifest'), { filename: 'video.ism', hostname: 'cdn.example.com' });
  assert.equal(deriveName('https://cdn.example.com/a/my%20show.mpd').filename, 'my show.mpd');
  assert.equal(deriveName('https://cdn.example.com/').filename, 'cdn.example.com');
});

// ---------- ignore rules ----------

test('ignore rules follow the settings', () => {
  const hls = { type: 'HLS', category: 'stream' };
  const vtt = { type: 'VTT', category: 'subtitles' };
  const mp4 = { type: 'MP4', category: 'files' };
  const ctx = { url: 'https://cdn.x.test/a.m3u8', initiator: 'https://site.test' };

  assert.equal(shouldIgnore(hls, ctx, S()), false);
  assert.equal(shouldIgnore(mp4, ctx, S()), true, 'media files are ignored by default');
  assert.equal(shouldIgnore(mp4, ctx, S({ filePref: false })), false);
  assert.equal(shouldIgnore(vtt, ctx, S({ subtitlePref: true })), true);
  assert.equal(shouldIgnore(hls, ctx, S({ manifestPref: true })), true);

  const sized = S({ filePref: false, fileSizePref: true, fileSizeAmount: '2' });
  assert.equal(shouldIgnore(mp4, { ...ctx, contentLength: 1.5 * 1024 * 1024 }, sized), true);
  assert.equal(shouldIgnore(mp4, { ...ctx, contentLength: 2 * 1024 * 1024 }, sized), false);
  assert.equal(shouldIgnore(mp4, { ...ctx, contentLength: undefined }, sized), false, 'unknown size is kept');
  assert.equal(shouldIgnore(hls, { ...ctx, contentLength: 10 }, sized), false, 'streams are never size-filtered');
});

test('blacklist matches URL, page, content type and type', () => {
  const hls = { type: 'HLS', category: 'stream' };
  const on = (entries) => S({ blacklistPref: true, blacklistEntries: entries });
  const ctx = { url: 'https://cdn.x.test/a.m3u8', initiator: 'https://www.Facebook.com', contentType: 'application/x-mpegurl' };
  assert.equal(shouldIgnore(hls, ctx, on(['facebook'])), true);
  assert.equal(shouldIgnore(hls, ctx, on(['CDN.X'])), true);
  assert.equal(shouldIgnore(hls, ctx, on(['hls'])), true);
  assert.equal(shouldIgnore(hls, ctx, on(['mpegurl'])), true);
  assert.equal(shouldIgnore(hls, ctx, on(['twitter', ''])), false);
  assert.equal(shouldIgnore(hls, ctx, S({ blacklistPref: false, blacklistEntries: ['facebook'] })), false);
});

// ---------- sessions ----------

test('session rotation moves current to previous and drops incognito', () => {
  const a = { requestId: 'a', tabData: {} };
  const b = { requestId: 'b', tabData: { incognito: true } };
  const c = { requestId: 'c', tabData: { incognito: false } };
  assert.deepEqual(rotateSessions([b, c], [a], false).map((e) => e.requestId), ['a', 'c']);
  assert.deepEqual(rotateSessions([c], [a], true), []);
  assert.deepEqual(rotateSessions(undefined, undefined, false), []);
  const many = Array.from({ length: 10 }, (_, i) => ({ requestId: String(i), tabData: {} }));
  assert.deepEqual(rotateSessions(many, [], false, 3).map((e) => e.requestId), ['7', '8', '9']);
});

test('header helpers', () => {
  const kept = pickHeaders(
    [
      { name: 'User-Agent', value: 'UA' },
      { name: 'Accept', value: '*/*' },
      { name: 'Cookie', value: 'a=1' },
      { name: 'Referer', binaryValue: [1] },
    ],
    REQUEST_HEADERS,
  );
  assert.deepEqual(kept, [
    { name: 'User-Agent', value: 'UA' },
    { name: 'Cookie', value: 'a=1' },
  ]);
  assert.deepEqual(mergeHeaders(kept, [{ name: 'cookie', value: 'b=2' }, { name: 'Content-Length', value: '9' }]), [
    { name: 'User-Agent', value: 'UA' },
    { name: 'cookie', value: 'b=2' },
    { name: 'Content-Length', value: '9' },
  ]);
});

// ---------- commands ----------

const TS = Date.UTC(2026, 11, 14, 10, 30, 0);
const entry = (over = {}) => ({
  requestId: '1',
  url: 'https://cdn.example.com/live/master.m3u8?token=abc',
  type: 'HLS',
  category: 'stream',
  filename: 'master.m3u8',
  hostname: 'cdn.example.com',
  timeStamp: TS,
  tabId: 5,
  initiator: 'https://site.example',
  headers: [
    { name: 'User-Agent', value: 'TestUA/1.0' },
    { name: 'Referer', value: 'https://site.example/watch' },
    { name: 'Cookie', value: 'sid=abc; pref="x"' },
  ],
  tabData: { title: 'My Show: Ep 1', url: 'https://site.example/watch', incognito: false },
  ...over,
});
const URL1 = 'https://cdn.example.com/live/master.m3u8?token=abc';
const COOKIE = "sid=abc; pref='x'";

test('plain URL, table entry and Kodi URL', () => {
  assert.equal(buildCommand(entry(), 'url', S()).text, URL1);
  assert.equal(
    buildCommand(entry(), 'tableForm', S()).text,
    `${URL1} | My Show: Ep 1 | ${formatTimestamp(TS)}`,
  );
  assert.equal(
    buildCommand(entry(), 'kodiUrl', S()).text,
    `${URL1}|User-Agent=TestUA%2F1.0&Cookie=${encodeURIComponent(COOKIE)}&Referer=${encodeURIComponent('https://site.example/watch')}`,
  );
  assert.equal(buildCommand(entry(), 'kodiUrl', S({ headersPref: false })).text, URL1);
});

test('yt-dlp command', () => {
  assert.equal(
    buildCommand(entry(), 'ytdlp', S()).text,
    `yt-dlp --no-part --restrict-filenames -N 4 --user-agent "TestUA/1.0" --add-header "Cookie:${COOKIE}" --referer "https://site.example/watch" "${URL1}"`,
  );
  // no cookie captured: read them from the browser
  const noCookie = entry({ headers: [{ name: 'User-Agent', value: 'UA' }] });
  assert.match(buildCommand(noCookie, 'ytdlp', S(), { browser: 'edge' }).text, /--cookies-from-browser edge/);
  // referer falls back to the initiator
  assert.match(buildCommand(noCookie, 'ytdlp', S()).text, /--referer "https:\/\/site.example"/);
  // options
  const text = buildCommand(
    entry(),
    'ytdlp',
    S({
      multithreadPref: false,
      downloaderPref: true,
      downloaderCommand: 'aria2c',
      customCommandPref: true,
      customCommandytdlp: '--verbose',
      proxyPref: true,
      proxyCommand: 'http://127.0.0.1:8080',
      headersPref: false,
      filenamePref: true,
      timestampPref: true,
    }),
  ).text;
  assert.equal(
    text,
    `yt-dlp --no-part --restrict-filenames --downloader "aria2c" --verbose --proxy "http://127.0.0.1:8080" --output "My Show_ Ep 1 %(epoch)s.%(ext)s" "${URL1}"`,
  );
});

test('FFmpeg, Streamlink, hlsdl and N_m3u8DL-RE commands', () => {
  const stamp = sanitizeName(formatTimestamp(TS));
  assert.equal(
    buildCommand(entry(), 'ffmpeg', S()).text,
    `ffmpeg -user_agent "TestUA/1.0" -headers "Cookie: ${COOKIE}" -referer "https://site.example/watch" -i "${URL1}" -c copy "master.ts"`,
  );
  assert.equal(
    buildCommand(entry(), 'ffmpeg', S({ headersPref: false, timestampPref: true, fileExtension: 'mkv' })).text,
    `ffmpeg -i "${URL1}" -c copy "master ${stamp}.mkv"`,
  );
  assert.equal(
    buildCommand(entry(), 'streamlink', S()).text,
    `streamlink --http-header "User-Agent=TestUA/1.0" --http-header "Cookie=${COOKIE}" --http-header "Referer=https://site.example/watch" -o "master.ts" "${URL1}" best`,
  );
  assert.equal(
    buildCommand(entry(), 'streamlink', S({ headersPref: false, streamlinkOutput: 'player' })).text,
    `streamlink "${URL1}" best`,
  );
  assert.equal(
    buildCommand(entry(), 'hlsdl', S({ proxyPref: true, proxyCommand: 'http://p:1' })).text,
    `hlsdl -b -c -p "http://p:1" -u "TestUA/1.0" -h "Cookie:${COOKIE}" -h "Referer:https://site.example/watch" -o "master.ts" "${URL1}"`,
  );
  assert.equal(
    buildCommand(entry(), 'nm3u8dl', S({ filenamePref: true })).text,
    `N_m3u8DL-RE "${URL1}" --header "User-Agent: TestUA/1.0" --header "Cookie: ${COOKIE}" --header "Referer: https://site.example/watch" --save-name "My Show_ Ep 1"`,
  );
});

test('extra parameters apply only to the chosen tool', () => {
  const s = S({ customCommandPref: true, customCommandffmpeg: '-loglevel error', headersPref: false });
  assert.equal(buildCommand(entry(), 'ffmpeg', s).text, `ffmpeg -loglevel error -i "${URL1}" -c copy "master.ts"`);
  assert.equal(buildCommand(entry(), 'url', s).text, URL1);
  assert.doesNotMatch(buildCommand(entry(), 'streamlink', s).text, /loglevel/);
});

test('user-defined commands fill placeholders and apply the regex', () => {
  const s = S({
    userCommand1: 'dl %url% --ua "%useragent%" --ref %referer% --c "%cookie%" --o "%tabtitle%" --f %filename% --from %origin% --p "%proxy%"',
  });
  assert.equal(
    buildCommand(entry(), 'user1', s).text,
    `dl ${URL1} --ua "TestUA/1.0" --ref https://site.example/watch --c "${COOKIE}" --o "My Show_ Ep 1" --f master.m3u8 --from https://site.example --p ""`,
  );
  const stamp = sanitizeName(formatTimestamp(TS));
  assert.equal(buildCommand(entry(), 'user2', S({ userCommand2: 'x %timestamp%' })).text, `x ${stamp}`);

  const rx = S({ userCommand1: 'get %url%', regexCommandPref: true, regexCommand: '\\?token=(\\w+)', regexReplace: ' --token $1' });
  assert.equal(buildCommand(entry(), 'user1', rx).text, 'get https://cdn.example.com/live/master.m3u8 --token abc');
  // an invalid pattern leaves the command alone
  const bad = S({ userCommand1: 'get %url%', regexCommandPref: true, regexCommand: '(' });
  assert.equal(buildCommand(entry(), 'user1', bad).text, `get ${URL1}`);
  // $& in a value is not treated as a replacement pattern
  const dollar = entry({ url: 'https://x.test/a$&b.m3u8' });
  assert.equal(buildCommand(dollar, 'user1', S({ userCommand1: '<%url%>' })).text, '<https://x.test/a$&b.m3u8>');
});

test('an empty user-defined command falls back to the plain URL', () => {
  const r = buildCommand(entry(), 'user3', S());
  assert.equal(r.text, URL1);
  assert.equal(r.fellBack, true);
  assert.equal(buildCommand(entry(), 'ytdlp', S()).fellBack, false);
});

test('referer from extension pages is dropped', () => {
  const e = entry({ headers: [], initiator: 'chrome-extension://abc', tabData: { url: 'chrome://newtab/' } });
  assert.doesNotMatch(buildCommand(e, 'ytdlp', S()).text, /--referer/);
});

test('formatting helpers', () => {
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1572864), '1.5 MB');
  assert.equal(formatBytes(0), '');
  assert.equal(formatBytes('x'), '');
  assert.equal(sourceLabel(entry(), true), 'My Show: Ep 1');
  assert.equal(sourceLabel(entry(), false), 'cdn.example.com');
  // a title that is just the URL falls back to the hostname
  assert.equal(sourceLabel(entry({ tabData: { title: 'cdn.example.com/live/master.m3u8' } }), true), 'cdn.example.com');
  assert.equal(outputName(entry({ filename: 'video.ism' })), 'video');
  assert.equal(outputName(entry({ filename: '' })), 'cdn.example.com');
});

// ---------- manifests ----------

import { parseHls, parseDash, parseManifest, mergeMedia, qualityOptions, describe, isoDuration, formatDuration, protection, normalizeKid, streamChoices, pickStreams, codecLabel } from '../extension/js/core/manifest.js';
import { chosenName, outputExt, muxOption, streamFilter } from '../extension/js/core/commands.js';

const MASTER = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",CHANNELS="2",URI="audio/en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Deutsch",LANGUAGE="de",CHANNELS="6",URI="audio/de.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub",NAME="English",LANGUAGE="en",URI="subs/en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=842x480,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aud"
v480/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6500000,AVERAGE-BANDWIDTH=6000000,RESOLUTION=1920x1080,FRAME-RATE=59.940,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud"
v1080/index.m3u8?sig=1
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aud"
https://other.cdn/v720/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2700000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="aud"
v720b/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=96000,CODECS="mp4a.40.2"
audio-only.m3u8
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=200000,URI="iframes.m3u8"
`;
const MURL = 'https://cdn.example.com/show/master.m3u8?token=abc';

test('HLS master: variants, tracks and child playlists', () => {
  const info = parseHls(MASTER, MURL);
  assert.equal(info.master, true);
  assert.equal(info.variants.length, 5);
  assert.deepEqual(
    info.variants.map((v) => [v.idx, v.w, v.h, v.bw]),
    [
      [0, 842, 480, 1400000],
      [1, 1920, 1080, 6000000],
      [2, 1280, 720, 2800000],
      [3, 1280, 720, 2700000],
      [4, 0, 0, 96000],
    ],
  );
  assert.equal(info.variants[1].url, 'https://cdn.example.com/show/v1080/index.m3u8?sig=1');
  assert.equal(info.variants[2].url, 'https://other.cdn/v720/index.m3u8');
  assert.equal(Math.round(info.variants[1].fps), 60);
  assert.deepEqual(info.audio.map((a) => [a.lang, a.ch, a.group, a.fmt]), [['en', '2', 'aud', 'AAC'], ['de', '6', 'aud', 'AAC']]);
  assert.deepEqual(info.subs.map((t) => [t.name, t.lang, t.group, t.forced]), [['English', 'en', 'sub', false]]);
  assert.equal(info.variants[1].audioGroup, 'aud');
  assert.ok(info.children.includes('https://cdn.example.com/show/audio/en.m3u8'));
  assert.ok(info.children.includes('https://cdn.example.com/show/subs/en.m3u8'));
  assert.ok(info.children.includes('https://cdn.example.com/show/iframes.m3u8'));
  assert.equal(info.live, undefined);
  assert.deepEqual(info.drm, []);
  assert.equal(parseHls('<html>nope</html>', MURL), null);
  assert.equal(parseManifest('HDS', MASTER, MURL), null);
});

test('HLS media playlist: VOD length, live, keys', () => {
  const vod = parseHls('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-KEY:METHOD=AES-128,URI="k.bin"\n#EXTINF:6.0,\na.ts\n#EXTINF:6.0,\nb.ts\n#EXTINF:3.5,\nc.ts\n#EXT-X-ENDLIST\n', MURL);
  assert.equal(vod.master, false);
  assert.equal(vod.live, false);
  assert.equal(vod.duration, 16);
  assert.equal(vod.segments, 3);
  assert.equal(vod.aes, true);
  assert.deepEqual(vod.drm, []);

  const live = parseHls('#EXTM3U\n#EXTINF:4,\na.ts\n#EXTINF:4,\nb.ts\n', MURL);
  assert.equal(live.live, true);
  assert.equal(live.duration, 0);

  const fairplay = parseHls('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key42",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST', MURL);
  assert.deepEqual(fairplay.drm, ['FairPlay']);
  const wv = parseHls('#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES-CTR,KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",URI="data:x"\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360\nv.m3u8', MURL);
  assert.deepEqual(wv.drm, ['Widevine']);

  const merged = mergeMedia(parseHls(MASTER, MURL), vod);
  assert.equal(merged.live, false);
  assert.equal(merged.duration, 16);
  assert.equal(merged.aes, true);
  assert.equal(merged.variants.length, 5);
});

const MPD = `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1H2M3.4S" xmlns:cenc="urn:mpeg:cenc:2013">
  <Period id="1">
    <AdaptationSet mimeType="video/mp4" segmentAlignment="true">
      <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="1234"/>
      <ContentProtection schemeIdUri="urn:uuid:EDEF8BA9-79D6-4ACE-A3C8-27DCD51D21ED"><cenc:pssh>AAAA</cenc:pssh></ContentProtection>
      <ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"/>
      <Representation id="v1" bandwidth="800000" width="640" height="360" codecs="avc1.4d401e" frameRate="25"/>
      <Representation id="v2" bandwidth="5000000" width="1920" height="1080" codecs="avc1.640028" frameRate="50"/>
      <Representation id="v3" bandwidth="2500000" width="1280" height="720" codecs="avc1.4d401f" frameRate="25"/>
    </AdaptationSet>
    <AdaptationSet contentType="audio" lang="en" mimeType="audio/mp4">
      <AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="2"/>
      <Representation id="a1" bandwidth="64000" codecs="mp4a.40.2"/>
      <Representation id="a2" bandwidth="128000" codecs="mp4a.40.2"/>
    </AdaptationSet>
    <AdaptationSet contentType="audio" lang="fr" mimeType="audio/mp4">
      <Representation id="a3" bandwidth="128000" codecs="mp4a.40.2"/>
    </AdaptationSet>
    <AdaptationSet contentType="text" lang="en" mimeType="application/ttml+xml">
      <Label>English CC</Label>
      <Representation id="t1" bandwidth="1000"/>
    </AdaptationSet>
  </Period>
  <Period id="2">
    <AdaptationSet mimeType="video/mp4"><Representation id="v9" bandwidth="1" width="10" height="10"/></AdaptationSet>
  </Period>
</MPD>`;

test('DASH: representations of the first period, tracks, DRM systems', () => {
  const info = parseDash(MPD);
  assert.equal(info.format, 'dash');
  assert.deepEqual(info.variants.map((v) => [v.idx, v.h, v.bw, v.fps]), [
    [0, 360, 800000, 25],
    [1, 1080, 5000000, 50],
    [2, 720, 2500000, 25],
  ]);
  assert.deepEqual(info.audio.map((a) => [a.lang, a.ch, a.bw, a.fmt]), [['en', '2', 128000, 'AAC'], ['fr', '', 128000, 'AAC']]);
  // the bitrate ladder of a track: each step is a stream for N_m3u8DL-RE
  assert.deepEqual(info.audio[0].streams.map((x) => [x.id, x.bw]), [['a1', 64000], ['a2', 128000]]);
  assert.deepEqual(info.subs.map((t) => [t.name, t.lang, t.fmt]), [['English CC', 'en', 'TTML']]);
  assert.deepEqual(info.drm.sort(), ['PlayReady', 'Widevine']);
  assert.equal(info.live, false);
  assert.equal(info.duration, 3723);
  assert.equal(parseDash('<html/>'), null);

  const live = parseDash('<MPD type="dynamic"><Period><AdaptationSet contentType="video"><ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011"/><Representation bandwidth="1" width="2" height="2"/></AdaptationSet></Period></MPD>');
  assert.equal(live.live, true);
  assert.deepEqual(live.drm, []);
  assert.equal(live.scheme, 'cenc');
  assert.equal(isoDuration('PT45S'), 45);
  assert.equal(isoDuration('P1DT1S'), 86401);
  assert.equal(isoDuration('garbage'), 0);
  assert.equal(formatDuration(3723), '1:02:03');
  assert.equal(formatDuration(75), '1:15');
});

test('quality choices: best first, duplicates merged, audio last', () => {
  const opts = qualityOptions(parseHls(MASTER, MURL));
  assert.deepEqual(opts.map((o) => o.label), ['1080p60', '720p', '480p', 'Audio']);
  assert.equal(opts[0].key, 'v1');
  assert.equal(opts[0].detail, '1920×1080');
  assert.equal(opts[0].rate, '6.0 Mbps');
  assert.equal(opts[1].idx, 2); // the higher bitrate 720p
  assert.equal(opts[3].audio, true);
  assert.equal(opts[3].idx, 4);
  assert.equal(opts[3].url, 'https://cdn.example.com/show/audio-only.m3u8');
  assert.deepEqual(qualityOptions(null), []);
  assert.deepEqual(qualityOptions({ variants: [] }), []);

  assert.equal(describe(parseDash(MPD)), '1:02:03 · up to 1080p · 2 audio · 1 subtitle');
  assert.equal(describe({ live: true, variants: [{ h: 720 }], audio: [], subs: [] }), 'Live · up to 720p');
  assert.equal(describe({ error: 'HTTP 403' }), '');
});

test('commands follow the chosen quality and the typed file name', () => {
  const info = parseHls(MASTER, URL1);
  const e = entry({ info });
  const [q1080, q720, , qAudio] = qualityOptions(info);
  const s = S({ headersPref: false });

  assert.equal(
    buildCommand(e, 'ytdlp', s, {}, { quality: q720 }).text,
    `yt-dlp --no-part --restrict-filenames -N 4 -f "bv*[height<=720]+ba/b[height<=720]" "${URL1}"`,
  );
  assert.equal(
    buildCommand(e, 'ytdlp', s, {}, { quality: qAudio, name: 'My Show: ep/1' }).text,
    `yt-dlp --no-part --restrict-filenames -N 4 -f "ba/b" --output "My Show_ ep_1.%(ext)s" "${URL1}"`,
  );
  const ch = streamChoices(info);
  assert.equal(
    buildCommand(e, 'nm3u8dl', s, {}, { streams: pickStreams(ch, { q: 'v1' }), name: 'Finale' }).text,
    `N_m3u8DL-RE "${URL1}" -sv res="1920x1080":for=best -sa lang=en:for=all --save-name "Finale"`,
  );
  assert.equal(
    buildCommand(e, 'nm3u8dl', s, {}, { streams: pickStreams(ch, { q: 'none' }) }).text,
    `N_m3u8DL-RE "${URL1}" -sa lang=en:for=all --save-name "master"`,
  );
  assert.equal(
    buildCommand(e, 'nm3u8dl', s, {}, { streams: pickStreams(ch, { q: 'v2', a: ['a0', 'a1'], s: ['s0'] }) }).text,
    `N_m3u8DL-RE "${URL1}" -sv res="1280x720":for=best -sa all -ss all --save-name "master"`,
  );
  // no streams given: the command selects nothing
  assert.equal(buildCommand(e, 'nm3u8dl', s, {}, { quality: q1080 }).text, `N_m3u8DL-RE "${URL1}" --save-name "master"`);
  assert.equal(
    buildCommand(e, 'ffmpeg', s, {}, { quality: q720, name: 'Clip' }).text,
    `ffmpeg -i "${URL1}" -map 0:p:2 -c copy "Clip.ts"`,
  );
  assert.equal(buildCommand(e, 'ffmpeg', s, {}, { quality: qAudio }).text, `ffmpeg -i "${URL1}" -map 0:a:0 -c copy "master.m4a"`);
  assert.equal(
    buildCommand(e, 'streamlink', s, {}, { quality: q1080, name: 'Live Now' }).text,
    `streamlink -o "Live Now.ts" "${URL1}" 1080p60`,
  );
  assert.match(buildCommand(e, 'streamlink', s, {}, { quality: qAudio }).text, / audio_only$/);
  assert.equal(
    buildCommand(e, 'hlsdl', s, {}, { quality: q720 }).text,
    'hlsdl -c -o "master.ts" "https://other.cdn/v720/index.m3u8"',
  );
  // URL formats keep the master URL
  assert.equal(buildCommand(e, 'url', s, {}, { quality: q720, name: 'x' }).text, URL1);
  // an empty or blank name falls back to the automatic one
  assert.equal(buildCommand(e, 'nm3u8dl', s, {}, { streams: pickStreams(ch, {}), name: '   ' }).text.endsWith('--save-name "master"'), true);

  // DASH picks the video stream by position and keeps the audio
  const d = entry({ type: 'DASH', url: 'https://cdn.example.com/v/manifest.mpd', filename: 'manifest.mpd', info: parseDash(MPD) });
  const [d1080] = qualityOptions(d.info);
  assert.equal(
    buildCommand(d, 'ffmpeg', s, {}, { quality: d1080 }).text,
    'ffmpeg -i "https://cdn.example.com/v/manifest.mpd" -map 0:v:1 -map 0:a:0? -c copy "manifest.ts"',
  );
  assert.match(buildCommand(d, 'streamlink', s, {}, { quality: d1080 }).text, / 1080p50$/);

  // user commands get the new placeholders
  const u = S({ userCommand1: 'dl "%variant%" -q %quality% -h %height% -o "%name%"' });
  assert.equal(
    buildCommand(e, 'user1', u, {}, { quality: q720, name: 'Ep 2' }).text,
    'dl "https://other.cdn/v720/index.m3u8" -q 720p -h 720 -o "Ep 2"',
  );
  assert.equal(buildCommand(e, 'user1', u).text, `dl "${URL1}" -q  -h  -o "master"`);

  assert.equal(chosenName(e, s, ''), 'master');
  assert.equal(chosenName(e, s, ' a:b '), 'a_b');
  assert.equal(outputExt('ffmpeg', s, qAudio), 'm4a');
  assert.equal(outputExt('ffmpeg', S({ fileExtension: 'mkv' }), q720), 'mkv');
  assert.equal(outputExt('ytdlp', s), 'auto');
  assert.equal(outputExt('url', s), '');
  assert.equal(outputExt('streamlink', S({ streamlinkOutput: 'player' })), '');
});


// ---------- protection, with the shapes of real manifests ----------

// Bitmovin's DRM demo: ContentProtection inside every Representation and a
// duration written with years and months
const BITMOVIN = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<MPD profiles="urn:mpeg:dash:profile:isoff-main:2011" type="static" mediaPresentationDuration="P0Y0M0DT0H3M30.000S" xmlns="urn:mpeg:dash:schema:mpd:2011">
    <Period>
        <AdaptationSet mimeType="video/mp4" codecs="avc1.42c00d">
            <Representation id="720_2400000" bandwidth="2400000" width="1280" height="720" frameRate="25">
                <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="eb676abb-cb34-5e96-bbcf-616630f1a3da" xmlns:cenc="urn:mpeg:cenc:2013"/>
                <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed">
                    <cenc:pssh xmlns:cenc="urn:mpeg:cenc:2013">AAAA</cenc:pssh>
                </ContentProtection>
            </Representation>
            <Representation id="1080_4800000" bandwidth="4800000" width="1920" height="1080" frameRate="25">
                <ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc" cenc:default_KID="eb676abb-cb34-5e96-bbcf-616630f1a3da" xmlns:cenc="urn:mpeg:cenc:2013"/>
                <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>
            </Representation>
        </AdaptationSet>
        <AdaptationSet lang="en" mimeType="audio/mp4" codecs="mp4a.40.2">
            <Representation id="1_stereo_192000" bandwidth="192000" audioSamplingRate="48000"/>
        </AdaptationSet>
    </Period>
</MPD>`;

// KeyOS / BuyDRM: comments, protection on the AdaptationSet, a cinemascope 4K
const KEYOS = `<?xml version="1.0" ?>
<MPD mediaPresentationDuration="PT11M58.933S" type="static" xmlns="urn:mpeg:dash:schema:mpd:2011" xmlns:cenc="urn:mpeg:cenc:2013" xmlns:mspr="urn:microsoft:playready">
  <!-- Created with KeyOS MultiPack -->
  <Period>
    <!-- Video -->
    <AdaptationSet maxHeight="1868" maxWidth="3840" mimeType="video/mp4" segmentAlignment="true">
      <!-- MPEG Common Encryption -->
      <ContentProtection cenc:default_KID="31fad910-cc3b-467a-b2dd-374a33baddfc" schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cenc"/>
      <!-- PlayReady -->
      <ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"><mspr:pro>PABX</mspr:pro></ContentProtection>
      <!-- Widevine -->
      <ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"><cenc:pssh>AAAA</cenc:pssh></ContentProtection>
      <Representation bandwidth="2969211" codecs="avc1.640028" frameRate="3000003/100000" height="934" id="video/avc1/4" width="1920"/>
      <Representation bandwidth="10254848" codecs="avc1.640033" frameRate="3000003/100000" height="1868" id="video/avc1/9" width="3840"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" segmentAlignment="true">
      <Representation bandwidth="134464" codecs="mp4a.40.2" id="audio/und/mp4a"><AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="2"/></Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

test('DRM inside Representations, durations with years and months', () => {
  const info = parseDash(BITMOVIN);
  assert.equal(info.duration, 210);
  assert.deepEqual(protection(info), { level: 'drm', systems: ['Widevine'], scheme: 'cenc', kids: ['eb676abbcb345e96bbcf616630f1a3da'] });
  assert.equal(describe(info), '3:30 · up to 1080p');
  assert.equal(isoDuration('P0Y0M0DT0H3M30.000S'), 210);
  assert.equal(isoDuration('P1Y'), 31536000);
  assert.equal(isoDuration('P2W'), 1209600);
});

test('CENC, PlayReady and Widevine on the AdaptationSet; comments are ignored', () => {
  const info = parseDash(KEYOS);
  const prot = protection(info);
  assert.equal(prot.level, 'drm');
  assert.equal(prot.scheme, 'cenc');
  assert.deepEqual([...prot.systems].sort(), ['PlayReady', 'Widevine']);
  assert.deepEqual(prot.kids, ['31fad910cc3b467ab2dd374a33baddfc']);
  assert.equal(info.duration, 719);

  const [top] = qualityOptions(info);
  assert.equal(top.label, '1868p');
  assert.equal(top.detail, '3840×1868');
  const e = entry({ type: 'DASH', url: 'https://cdn.example.com/dash-wv-pr/stream.mpd', filename: 'stream.mpd', info });
  // the only audio track: every audio stream
  assert.equal(
    buildCommand(e, 'nm3u8dl', S({ headersPref: false }), {}, { streams: pickStreams(streamChoices(info), {}) }).text,
    'N_m3u8DL-RE "https://cdn.example.com/dash-wv-pr/stream.mpd" -sv res="3840x1868":for=best -sa all --save-name "stream"',
  );

  // a commented-out element is not read
  const commented = parseDash('<MPD><Period><!-- <ContentProtection schemeIdUri="urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95"/> --><AdaptationSet contentType="video"><Representation bandwidth="1" width="2" height="2"/></AdaptationSet></Period></MPD>');
  assert.equal(protection(commented), null);
});

test('encryption scheme, unknown systems and clear streams', () => {
  const cbcs = parseDash('<MPD><Period><AdaptationSet contentType="video"><ContentProtection schemeIdUri="urn:mpeg:dash:mp4protection:2011" value="cbcs"/><ContentProtection schemeIdUri="urn:uuid:94ce86fb-07ff-4f43-adb8-93d2fa968ca2"/><ContentProtection schemeIdUri="urn:uuid:12345678-1234-1234-1234-123456789abc"/><Representation bandwidth="1" width="2" height="2"/></AdaptationSet></Period></MPD>');
  assert.deepEqual(protection(cbcs), { level: 'drm', systems: ['FairPlay', 'Other DRM'], scheme: 'cbcs', kids: [] });
  assert.equal(protection(parseDash(MPD.replace(/<ContentProtection[^>]*\/>|<ContentProtection[^>]*>[\s\S]*?<\/ContentProtection>/g, ''))), null);
  assert.equal(protection({ error: 'HTTP 403' }), null);
  // entries saved by version 1.1.0
  assert.deepEqual(protection({ drm: ['CENC'] }), { level: 'drm', systems: [], scheme: 'cenc', kids: [] });
});

test('HLS: a plain key file is not DRM, a key format is', () => {
  const aes = parseHls('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k.key",IV=0x61\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST', MURL);
  assert.deepEqual(protection(aes), { level: 'key', method: 'AES-128' });
  const sample = parseHls('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="k.key"\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST', MURL);
  assert.deepEqual(protection(sample), { level: 'key', method: 'SAMPLE-AES' });
  const fp = parseHls('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://abc",KEYFORMAT="com.apple.streamingkeydelivery",KEYID=0xEB676ABBCB345E96BBCF616630F1A3DA\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST', MURL);
  assert.deepEqual(protection(fp), { level: 'drm', systems: ['FairPlay'], scheme: 'cbcs', kids: ['eb676abbcb345e96bbcf616630f1a3da'] });
  const wv = parseHls('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",URI="data:x"\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST', MURL);
  assert.deepEqual(protection(wv), { level: 'drm', systems: ['Widevine'], scheme: 'cenc', kids: [] });
  // the master is clear, the variant carries the key
  const merged = mergeMedia(parseHls(MASTER, MURL), fp);
  assert.equal(protection(merged).systems[0], 'FairPlay');
  assert.equal(normalizeKid('{EB676ABB-CB34-5E96-BBCF-616630F1A3DA}'), 'eb676abbcb345e96bbcf616630f1a3da');
  assert.equal(normalizeKid('nope'), '');
});

// shaped like the DASH-IF test vector v7-MultiDRM-MultiKey: languages that
// share a prefix (en, en-AU), WebVTT and TTML for every language
const MULTI = `<MPD type="static" mediaPresentationDuration="PT10M"><Period>
  <AdaptationSet contentType="video" lang="und"><Representation id="v1" width="1920" height="1080" bandwidth="2700000" codecs="avc1.640033"/></AdaptationSet>
  <AdaptationSet lang="en"><AudioChannelConfiguration value="2"/><Representation id="15" mimeType="audio/mp4" codecs="mp4a.40.29" bandwidth="131351"/></AdaptationSet>
  <AdaptationSet lang="en-AU"><Representation id="16" mimeType="audio/mp4" codecs="mp4a.40.29" bandwidth="130991"/></AdaptationSet>
  <AdaptationSet lang="et-ET"><Representation id="17" mimeType="audio/mp4" codecs="mp4a.40.29" bandwidth="130749"/></AdaptationSet>
  <AdaptationSet lang="fr"><Role value="commentary"/><Representation id="f1" mimeType="audio/mp4" codecs="ec-3" bandwidth="64000"/><Representation id="f2" mimeType="audio/mp4" codecs="ec-3" bandwidth="192000"/></AdaptationSet>
  <AdaptationSet lang="en"><Role value="main"/><Representation id="18" mimeType="application/mp4" codecs="wvtt" bandwidth="428"/></AdaptationSet>
  <AdaptationSet lang="en"><Representation id="19" mimeType="application/mp4" codecs="stpp" bandwidth="1095"/></AdaptationSet>
  <AdaptationSet lang="nl"><Representation id="22" mimeType="application/mp4" codecs="wvtt" bandwidth="429"/></AdaptationSet>
  <AdaptationSet lang="nl"><Representation id="23" mimeType="application/mp4" codecs="stpp" bandwidth="1098"/></AdaptationSet>
</Period></MPD>`;

// shaped like Apple's bipbop_adv_example: one English track per audio group
const GROUPS = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",NAME="English",LANGUAGE="en-US",DEFAULT=YES,CHANNELS="2",URI="a1/index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a2",NAME="English",LANGUAGE="en-US",DEFAULT=YES,CHANNELS="6",URI="a2/index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a3",NAME="English",LANGUAGE="en-US",DEFAULT=YES,CHANNELS="16/JOC",URI="a3/index.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub1",NAME="English",LANGUAGE="en",FORCED=YES,URI="s1/index.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080,CODECS="avc1.64002a,ac-3",AUDIO="a2",SUBTITLES="sub1"
v1080/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=960x540,CODECS="avc1.640020,mp4a.40.2",AUDIO="a1",SUBTITLES="sub1"
v540/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2100000,RESOLUTION=960x540,CODECS="avc1.640020,ec-3",AUDIO="a3",SUBTITLES="sub1"
v540e/index.m3u8
`;

test('stream picker: labels, defaults, never empty', () => {
  const dash = streamChoices(parseDash(MULTI));
  assert.deepEqual(dash.audio.map((t) => [t.key, t.label, t.detail]), [
    ['a0', 'en', '2 ch · HE-AACv2'],
    ['a1', 'en-AU', 'HE-AACv2'],
    ['a2', 'et-ET', 'HE-AACv2'],
    ['a3', 'fr', 'E-AC-3 · commentary'],
  ]);
  assert.deepEqual(dash.subs.map((t) => [t.label, t.detail]), [['en', 'WebVTT'], ['en', 'TTML'], ['nl', 'WebVTT'], ['nl', 'TTML']]);
  // DASH starts with the first audio track, no subtitles
  let p = pickStreams(dash, {});
  assert.deepEqual([p.video.label, p.audio.map((t) => t.key), p.subs.length], ['1080p', ['a0'], 0]);
  // picking nothing at all keeps the video
  p = pickStreams(dash, { q: 'none', a: [], s: [] });
  assert.equal(p.video.label, '1080p');
  // the Audio choice of the other tools means no video here
  assert.equal(pickStreams(dash, { q: 'audio' }).video, null);

  const hls = streamChoices(parseHls(GROUPS, MURL));
  assert.deepEqual(hls.audio.map((t) => [t.label, t.detail]), [
    ['English', 'en-US · 2 ch · AAC'],
    ['English', 'en-US · 6 ch · AC-3'],
    ['English', 'en-US · 16 ch · E-AC-3'],
  ]);
  assert.deepEqual(hls.subs.map((t) => t.detail), ['en · forced']);
  // the default audio is the one of the chosen video's group
  assert.deepEqual(pickStreams(hls, {}).audio.map((t) => t.group), ['a2']);
  // the 540p kept is the higher-bitrate one, whose group is a3
  assert.deepEqual(pickStreams(hls, { q: hls.video[1].key }).audio.map((t) => t.group), ['a3']);
  assert.equal(codecLabel('mp4a.40.5'), 'HE-AAC');
  assert.equal(codecLabel('mp4a.6B'), 'MP3');
});

test('N_m3u8DL-RE filters pick exactly the chosen streams', () => {
  const dash = streamChoices(parseDash(MULTI));
  const pick = (list, ...keys) => list.filter((t) => keys.includes(t.key));
  // "en" alone would also match en-AU
  assert.equal(streamFilter(dash.audio, pick(dash.audio, 'a0'), 'dash'), 'lang="^en$":for=all');
  assert.equal(streamFilter(dash.audio, pick(dash.audio, 'a0', 'a2'), 'dash'), 'lang="^(en|et-ET)$":for=all');
  assert.equal(streamFilter(dash.audio, pick(dash.audio, 'a2'), 'dash'), 'lang=et-ET:for=all');
  // a ladder: only its best step
  assert.equal(streamFilter(dash.audio, pick(dash.audio, 'a3'), 'dash'), 'id=f2:for=all');
  // the same language in two formats
  assert.equal(streamFilter(dash.subs, pick(dash.subs, 's0', 's2'), 'dash'), 'lang="en|nl":codecs=wvtt:for=all');
  assert.equal(streamFilter(dash.subs, pick(dash.subs, 's1'), 'dash'), 'lang=en:codecs=stpp:for=all');
  assert.equal(streamFilter(dash.subs, dash.subs, 'dash'), 'all');
  assert.equal(streamFilter(dash.subs, [], 'dash'), '');

  // HLS: renditions are told apart by GROUP-ID, which N_m3u8DL-RE calls id
  const hls = streamChoices(parseHls(GROUPS, MURL));
  assert.equal(streamFilter(hls.audio, pick(hls.audio, 'a1'), 'hls'), 'id=a2:for=all');
  assert.equal(streamFilter(hls.audio, pick(hls.audio, 'a0', 'a2'), 'hls'), 'id="a1|a3":for=all');

  // the whole command: subtitles only, no video
  const e = entry({ type: 'DASH', url: 'https://cdn.example.com/m.mpd', filename: 'm.mpd', info: parseDash(MULTI) });
  const streams = pickStreams(dash, { q: 'none', a: [], s: ['s1', 's3'] });
  assert.equal(
    buildCommand(e, 'nm3u8dl', S({ headersPref: false }), {}, { streams }).text,
    'N_m3u8DL-RE "https://cdn.example.com/m.mpd" -ss lang="en|nl":codecs=stpp:for=all --save-name "m"',
  );
});

test('N_m3u8DL-RE mux after download', () => {
  assert.equal(muxOption({ nm3u8MuxPref: 'mkv' }), '-M format=mkv');
  assert.equal(muxOption({ nm3u8MuxPref: 'mkv', nm3u8MuxerPref: 'mkvmerge' }), '-M format=mkv:muxer=mkvmerge');
  // mkvmerge writes MKV only
  assert.equal(muxOption({ nm3u8MuxPref: 'mp4', nm3u8MuxerPref: 'mkvmerge' }), '-M format=mp4');
  assert.equal(muxOption({ nm3u8MuxPref: '' }), '');
  assert.equal(muxOption({ nm3u8MuxPref: 'avi' }), '');
  const e = entry({ info: parseHls(GROUPS, MURL) });
  const text = buildCommand(e, 'nm3u8dl', S({ headersPref: false, nm3u8MuxPref: 'ts' }), {}, { name: 'Show' }).text;
  assert.ok(text.endsWith('--save-name "Show" -M format=ts'), text);
  assert.equal(outputExt('nm3u8dl', { nm3u8MuxPref: 'mp4' }), 'mp4');
  assert.equal(outputExt('nm3u8dl', {}), 'auto');
});
