// Default settings. Key names follow the original add-on, so a settings file
// exported from it can be imported here.

export const COPY_METHODS = [
  'url',
  'kodiUrl',
  'tableForm',
  'ytdlp',
  'ffmpeg',
  'streamlink',
  'hlsdl',
  'nm3u8dl',
  'user1',
  'user2',
  'user3',
];

// Methods that build a command line for an external tool. Only these take
// "additional command line parameters".
export const TOOL_METHODS = ['ytdlp', 'ffmpeg', 'streamlink', 'hlsdl', 'nm3u8dl'];

export const DEFAULTS = {
  // detection
  disablePref: false,
  manifestPref: false,
  subtitlePref: false,
  filePref: true,
  fileSizePref: false,
  fileSizeAmount: '1',
  customExtPref: false,
  customExtEntries: [],
  customCtPref: false,
  customCtEntries: [],
  blacklistPref: false,
  blacklistEntries: [],
  parsePref: true, // read HLS/DASH manifests for qualities, tracks and DRM
  groupPref: true, // hide variant playlists under their master
  nm3u8MuxPref: '', // N_m3u8DL-RE -M: mkv, mp4, ts, or '' for none
  nm3u8MuxerPref: 'ffmpeg', // ffmpeg or mkvmerge (MKV only)

  // copying
  copyMethod: 'url',
  headersPref: true,
  customCommandPref: false,
  customCommandytdlp: '',
  customCommandffmpeg: '',
  customCommandstreamlink: '',
  customCommandhlsdl: '',
  customCommandnm3u8dl: '',
  userCommand1: '',
  userCommand2: '',
  userCommand3: '',
  regexCommandPref: false,
  regexCommand: '',
  regexReplace: '',
  proxyPref: false,
  proxyCommand: '',

  // output files
  filenamePref: false,
  timestampPref: false,
  fileExtension: 'ts',
  streamlinkOutput: 'file',
  downloaderPref: false,
  downloaderCommand: '',
  multithreadPref: true,
  multithreadAmount: '4',

  // downloads
  downloadDirectPref: false,
  autoDownloadPref: false,

  // list & history
  titlePref: true,
  noRestorePref: false,
  recentPref: false,
  recentAmount: '5',

  // notifications
  notifDetectPref: true,
  notifPref: false,

  // popup state
  tabThis: true,
  tabAll: false,
  tabPrevious: false,
  filterInput: '',
  typeFilter: 'all', // all | stream | subtitles | files
};

// Keys that hold detected URLs rather than settings.
export const DATA_KEYS = ['urlStorage', 'urlStorageRestore'];

// Keys the extension writes for itself; never part of an export.
export const INTERNAL_KEYS = ['version', 'newline'];

export const isSettingKey = (key) => Object.prototype.hasOwnProperty.call(DEFAULTS, key);
