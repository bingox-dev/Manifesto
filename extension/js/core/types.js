// Media types the detector recognises out of the box.
//
// ext  - matched against the URL path: ".ext" followed by the end of the path
//        or by a character that is not a letter or digit (so ".ts" does not
//        match ".tsx"). An ext that contains "?" is matched against path + query.
// mime - matched exactly against the Content-Type media type (parameters such
//        as "; charset=utf-8" are ignored).

export const CATEGORIES = ['stream', 'subtitles', 'files', 'custom'];

export const BUILTIN_TYPES = [
  {
    type: 'HLS',
    category: 'stream',
    ext: ['m3u8'],
    mime: [
      'application/x-mpegurl',
      'application/vnd.apple.mpegurl',
      'audio/vnd.apple.mpegurl',
      'audio/mpegurl',
      'audio/x-mpegurl',
    ],
  },
  {
    type: 'DASH',
    category: 'stream',
    ext: ['mpd', 'json?base64_init=1'],
    mime: ['application/dash+xml'],
  },
  {
    type: 'HDS',
    category: 'stream',
    ext: ['f4m'],
    mime: ['application/f4m', 'application/f4m+xml'],
  },
  {
    type: 'MSS',
    category: 'stream',
    ext: ['ism/manifest', 'isml/manifest'],
    mime: ['application/vnd.ms-sstr+xml'],
  },
  { type: 'VTT', category: 'subtitles', ext: ['vtt', 'webvtt'], mime: ['text/vtt'] },
  {
    type: 'SRT',
    category: 'subtitles',
    ext: ['srt'],
    mime: ['application/x-subrip', 'text/srt'],
  },
  {
    type: 'TTML',
    category: 'subtitles',
    ext: ['ttml', 'ttml2'],
    mime: ['application/ttml+xml'],
  },
  { type: 'DFXP', category: 'subtitles', ext: ['dfxp'], mime: ['application/ttaf+xml'] },
  {
    type: 'MP4',
    category: 'files',
    ext: ['mp4', 'm4v', 'm4s'],
    mime: ['video/mp4', 'video/x-m4v', 'video/m4v'],
  },
  { type: 'TS', category: 'files', ext: ['ts', 'm2t'], mime: ['video/mp2t'] },
  {
    type: 'AAC',
    category: 'files',
    ext: ['aac', 'm4a'],
    mime: ['audio/aac', 'audio/m4a', 'audio/x-m4a'],
  },
  { type: 'MP3', category: 'files', ext: ['mp3'], mime: ['audio/mpeg', 'audio/mp3'] },
  {
    type: 'OGG',
    category: 'files',
    ext: ['ogg', 'ogv', 'oga', 'opus'],
    mime: ['video/ogg', 'audio/ogg', 'audio/opus'],
  },
  {
    type: 'WEBM',
    category: 'files',
    ext: ['webm', 'weba'],
    mime: ['video/webm', 'audio/webm'],
  },
];
