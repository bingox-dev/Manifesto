// Popup and side panel: detected URLs grouped by page. Each row opens a panel
// with the qualities read from the manifest, a file name, the copy format and
// a live preview of the command.

import { COPY_METHODS, DEFAULTS } from './core/defaults.js';
import { MUX_FORMATS, buildCommand, chosenName, formatBytes, formatTimestamp, outputExt, outputName, sourceLabel } from './core/commands.js';
import { headerValue } from './core/detect.js';
import { describe, formatDuration, pickStreams, protection, qualityOptions, streamChoices } from './core/manifest.js';
import { getAll, setValues, withDefaults } from './core/storage.js';
import { t, applyI18n } from './ui/i18n.js';
import { icon, mountIcons } from './ui/icons.js';
import { isDrmRecord, recordsForStream, kidMatchedRecords } from './ui/drm-stream-details.js';
import { normalizeType } from './keys-render.js';
import { buildKodiPlaylist, isKodiStream } from './core/kodi-playlist.js';

const VIEW = document.body.dataset.view; // 'popup' | 'sidepanel'
const IS_WINDOWS = /win/i.test(navigator.userAgentData?.platform || navigator.platform || '');
const NL = IS_WINDOWS ? '\r\n' : '\n';
const BROWSER = navigator.userAgentData?.brands?.some((b) => /edge/i.test(b.brand)) ? 'edge' : 'chrome';
const ENV = { userAgent: navigator.userAgent, browser: BROWSER };

const SHORT = { ytdlp: 'yt-dlp', nm3u8dl: 'N_m3u8DL-RE', ffmpeg: 'FFmpeg', streamlink: 'Streamlink', url: 'URL' };
const URL_METHODS = ['url', 'kodiUrl', 'tableForm'];

const $ = (id) => document.getElementById(id);
const ui = {
  app: $('app'),
  state: $('stateText'),
  tabThis: $('tabThis'),
  tabAll: $('tabAll'),
  tabPrevious: $('tabPrevious'),
  segPrevious: $('segPrevious'),
  countThis: $('countThis'),
  countAll: $('countAll'),
  countPrevious: $('countPrevious'),
  filter: $('filterInput'),
  searchTools: $('searchTools'),
  searchToggle: $('searchToggle'),
  filterToggle: $('filterToggle'),
  clearFilter: $('clearFilterInput'),
  chips: [...document.querySelectorAll('.chip[data-type]')],
  body: $('popupUrlList'),
  empty: $('placeholder'),
  emptyTitle: $('emptyTitle'),
  emptyBody: $('emptyBody'),
  disable: $('disablePref'),
  copyAll: $('copyAll'),
  kodiPlaylist: $('kodiPlaylist'),
  clearList: $('clearList'),
  openOptions: $('openOptions'),
  openSidePanel: $('openSidePanel'),
  status: $('status'),
};

let settings = { ...DEFAULTS };
const lists = { urlStorage: [], urlStorageRestore: [] };
const drmRecords = new Map();
let shown = []; // visible entries, in list order
let hiddenCount = 0;
let footText = '';
let renderToken = 0;
let activeWindowId = null;
let statusTimer = 0;
let filterSaveTimer = 0;
let prefsSaveTimer = 0;
let expanded = null; // requestId of the open row
let previewExpanded = false;
let userToggled = false;
let rowPrefs = {}; // requestId -> { q: quality key or 'none', a: audio keys, s: subtitle keys, name }
const asked = new Set(); // entries we asked the worker to read again
const expandedProtection = new Set();
const commandDrafts = new Map(); // popup-only, never persisted

const isFile = (e) => e.category === 'files' || e.category === 'custom';
const isDownloadable = (e) => !!settings.downloadDirectPref && isFile(e);
const prefsOf = (e) => rowPrefs[e.requestId] || {};
const draftFor = (e) => {
  const draft = commandDrafts.get(e.requestId);
  return draft && draft.method === settings.copyMethod && draft.url === e.url ? draft : undefined;
};

function viewMode() {
  if (settings.tabPrevious && !settings.noRestorePref) return 'previous';
  if (settings.tabAll || settings.tabPrevious) return 'session';
  return 'tab';
}

// ---------- what a row copies ----------

/** The quality a row copies with tools that take one quality. */
function qualityFor(e) {
  const opts = qualityOptions(e.info);
  if (!opts.length) return { opts, chosen: null };
  // 'none' (no video, from the N_m3u8DL-RE picker) reads as the Audio choice
  const key = prefsOf(e).q === 'none' ? 'audio' : prefsOf(e).q;
  return { opts, chosen: opts.find((o) => o.key === key) || opts[0] };
}

/** N_m3u8DL-RE picks streams one by one: a video, any audio, any subtitles. */
function streamsFor(e) {
  const choices = streamChoices(e.info);
  if (!choices.video.length && !choices.audio.length && !choices.subs.length) return null;
  return { choices, picked: pickStreams(choices, prefsOf(e)) };
}

function streamProtection(entry) {
  const detected = protection(entry.info);
  if (detected || (entry.info && entry.type !== 'MSS') || !isKodiStream(entry) || !drmRecords.size) return detected;
  const matches = recordsForStream(drmRecords.values(), entry, { kids: [] })
    .filter(match => String(match.record.type || '').toLowerCase() === 'playready');
  if (!matches.length) return detected;
  const kids = [...new Set(matches.flatMap(match => match.keys.map(key => key.split(':')[0])))];
  return { level: 'drm', systems: ['PlayReady'], scheme: '', kids };
}
function commandFor(e, method = settings.copyMethod) {
  const { chosen } = qualityFor(e);
  const streams = method === 'nm3u8dl' ? streamsFor(e)?.picked : undefined;
  const result = buildCommand(e, method, settings, ENV, { quality: chosen, name: prefsOf(e).name, streams });
  const prot = streamProtection(e);
  if (result.method === 'nm3u8dl' && prot?.level === 'drm') {
    const records = recordsForStream(drmRecords.values(), e, prot);
    const keys = new Set(records.flatMap(record => record.keys)
      .filter(key => /^[0-9a-f]{32}:[0-9a-f]{32}$/i.test(key))
      .map(key => key.toLowerCase()));
    // Rescue: no record matched this manifest URL, but saved keys carry KIDs
    // that the manifest itself declares. Attach them anyway.
    if (!keys.size) {
      for (const match of kidMatchedRecords(drmRecords.values(), prot)) {
        for (const key of match.keys) {
          if (/^[0-9a-f]{32}:[0-9a-f]{32}$/i.test(key)) keys.add(key.toLowerCase());
        }
      }
    }
    for (const key of keys) result.text += ` --key ${key}`;
  }
  return result;
}

const methodName = (m) => SHORT[m] || t(`method_${m}`);

// ---------- header and controls ----------

function reflectSettings() {
  const mode = viewMode();
  ui.tabThis.checked = mode === 'tab';
  ui.tabAll.checked = mode === 'session';
  ui.tabPrevious.checked = mode === 'previous';
  ui.segPrevious.hidden = !!settings.noRestorePref;
  if (document.activeElement !== ui.filter) ui.filter.value = settings.filterInput || '';
  ui.clearFilter.hidden = !ui.filter.value;
  const type = settings.typeFilter || 'all';
  for (const c of ui.chips) c.setAttribute('aria-pressed', String(c.dataset.type === type));
  ui.searchToggle.classList.toggle('active', Boolean(ui.filter.value));
  ui.filterToggle.classList.toggle('active', type !== 'all');
  ui.disable.setAttribute('aria-checked', String(!settings.disablePref));
  ui.app.classList.toggle('paused', !!settings.disablePref);
}

function showSearchTools(open, focusTarget) {
  ui.searchTools.hidden = !open;
  ui.searchToggle.setAttribute('aria-expanded', String(open));
  ui.filterToggle.setAttribute('aria-expanded', String(open));
  if (open) focusTarget?.focus();
}

function setStatus(text, isError = false) {
  clearTimeout(statusTimer);
  ui.status.textContent = text;
  ui.status.classList.toggle('error', isError);
  ui.status.classList.toggle('flash', !isError);
  statusTimer = setTimeout(() => {
    ui.status.classList.remove('flash', 'error');
    ui.status.textContent = footText;
  }, 3000);
}

// ---------- list ----------

/** Entries of a list without the variant playlists grouped under a master. */
function topLevel(list) {
  if (!settings.groupPref) return { top: list, hidden: 0 };
  const ids = new Set(list.map((e) => e.requestId));
  const top = list.filter((e) => !(e.parent && ids.has(e.parent)));
  return { top, hidden: list.length - top.length };
}

function matchesType(e) {
  const type = settings.typeFilter || 'all';
  if (type === 'all') return true;
  if (type === 'files') return isFile(e);
  return e.category === type;
}

async function render() {
  const token = ++renderToken;
  const mode = viewMode();
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (token !== renderToken) return;
  activeWindowId = active?.windowId;
  if (ui.openSidePanel) ui.openSidePanel.disabled = !Number.isInteger(activeWindowId) || !chrome.sidePanel?.open;

  const all = lists.urlStorage || [];
  const sameWindowKind = all.filter((e) => !!e.tabData?.incognito === !!active?.incognito);
  const forTab = all.filter((e) => e.tabId === active?.id);
  const prev = lists.urlStorageRestore || [];
  if (commandDrafts.size) {
    const entries = new Map([...all, ...prev].map(e => [e.requestId, e]));
    for (const [id, draft] of commandDrafts) {
      if (entries.get(id)?.url !== draft.url || draft.method !== settings.copyMethod) commandDrafts.delete(id);
    }
  }

  const thisTab = topLevel(forTab);
  ui.countThis.textContent = thisTab.top.length || '';
  ui.countAll.textContent = topLevel(sameWindowKind).top.length || '';
  ui.countPrevious.textContent = topLevel(prev).top.length || '';
  ui.state.textContent = settings.disablePref ? t('statePaused') : t('stateListening', [String(thisTab.top.length)]);
  ui.disable.title = ui.state.textContent;

  const base = mode === 'previous' ? prev : mode === 'tab' ? forTab : sameWindowKind;
  const { top, hidden } = topLevel(base);
  hiddenCount = hidden;

  let list = [...top].reverse().filter(matchesType); // newest first
  const q = ui.filter.value.trim().toLowerCase();
  if (q)
    list = list.filter((e) =>
      [e.filename, e.tabData?.title, e.type, e.hostname].some((v) => typeof v === 'string' && v.toLowerCase().includes(q)),
    );
  const limit = Number(settings.recentAmount);
  if (settings.recentPref && limit > 0) list = list.slice(0, limit);

  // pages, ordered by their newest entry
  // one group per page: same title on the same site (the query string of
  // the address may differ between visits)
  const groups = new Map();
  for (const e of list) {
    const host = e.tabData?.url ? safeHost(e.tabData.url) : e.hostname;
    const key = `${e.tabData?.title || ''}|${host || ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  shown = [...groups.values()].flat();

  // a row stays open while it exists, also when another view hides it
  if (expanded && !all.some((e) => e.requestId === expanded) && !prev.some((e) => e.requestId === expanded)) expanded = null;
  if (!expanded && !userToggled) {
    const first = shown.find((e) => qualityOptions(e.info).length);
    if (first) expanded = first.requestId;
  }

  // Keep the file name caret or manual command selection across a re-render.
  const focused = document.activeElement;
  const focusId = focused?.closest?.('.row')?.dataset.id;
  const focusName = focused?.classList.contains('save-name');
  const focusEditor = focused?.classList.contains('command-editor');
  const focusField = focusName ? '.save-name' : focusEditor ? '.command-editor' : null;
  const caret = focusField ? focused.selectionStart : null;
  const selectionEnd = focusEditor ? focused.selectionEnd : caret;
  const selectionDirection = focusEditor ? focused.selectionDirection : 'none';
  const editorScroll = focusEditor ? focused.scrollTop : 0;

  const openPicker = ui.body.querySelector('.row.open .track-picker[open]');
  const openKind = openPicker?.dataset.kind;
  const pickerOwner = openPicker?.closest('.row').dataset.id;
  const frag = document.createDocumentFragment();
  for (const entries of groups.values()) frag.append(buildGroup(entries));
  ui.body.replaceChildren(frag);
  if (openKind && pickerOwner === expanded) {
    const picker = ui.body.querySelector('.row.open .track-picker[data-kind="' + openKind + '"]');
    if (picker) picker.open = true;
  }

  if (focusField && focusId) {
    const input = ui.body.querySelector(`.row[data-id="${CSS.escape(focusId)}"] ${focusField}`);
    if (input && !input.hidden) {
      input.focus({ preventScroll: focusEditor });
      input.setSelectionRange(caret, selectionEnd, selectionDirection);
      if (focusEditor) input.scrollTop = editorScroll;
    }
  }

  const empty = shown.length === 0;
  ui.empty.hidden = !empty;
  const filtered = empty && base.length > 0;
  ui.emptyTitle.textContent = t(filtered ? 'emptyFilterTitle' : 'emptyTitle');
  ui.emptyBody.textContent = t(filtered ? 'emptyFilterBody' : 'emptyBody');
  ui.copyAll.disabled = empty;
  ui.kodiPlaylist.disabled = !shown.some(isKodiStream);
  ui.clearList.disabled = empty;

  footText = t(`count_${mode}`, [String(shown.length)]) + (hidden ? ` · ${t('groupedCount', [String(hidden)])}` : '');
  if (!ui.status.classList.contains('flash') && !ui.status.classList.contains('error')) ui.status.textContent = footText;

  askForMissingInfo(mode);
}

/** Streams of this session that have not been read yet (worker restarted, setting just turned on). */
function askForMissingInfo(mode) {
  if (mode === 'previous' || !settings.parsePref) return;
  for (const e of shown) {
    if ((e.type === 'HLS' || e.type === 'DASH') && !e.info && !asked.has(e.requestId)) {
      asked.add(e.requestId);
      setTimeout(() => {
        const now = (lists.urlStorage || []).find((x) => x.requestId === e.requestId);
        if (now && !now.info) chrome.runtime.sendMessage({ type: 'inspect', id: e.requestId }).catch(() => {});
      }, 2500);
    }
  }
}

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

function buildGroup(entries) {
  const first = entries[0];
  const group = el('section', 'group');
  const head = el('div', 'group-head');
  const title = settings.titlePref ? sourceLabel(first, true) : first.hostname;
  const host = first.tabData?.url ? safeHost(first.tabData.url) : first.hostname;
  head.append(el('span', 'fav', (host || title || '?').replace(/^www\./, '').charAt(0)), el('span', 'g-title', title || host));
  if (host && host !== title) head.append(el('span', 'g-host', host));
  group.append(head);
  for (const e of entries) group.append(buildRow(e));
  return group;
}

function safeHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function shortTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function metaText(e) {
  const parts = [];
  if (e.category === 'stream') {
    if (e.info?.error) parts.push(t('manifestUnread'));
    else if (e.info) parts.push(describe(e.info) || t('streamMeta'));
    else if (settings.parsePref && (e.type === 'HLS' || e.type === 'DASH') && viewMode() !== 'previous') parts.push(t('readingManifest'));
    else parts.push(e.hostname);
  } else {
    const len = headerValue(e.headers, 'content-length');
    if (e.category === 'subtitles') parts.push(t('subtitlesMeta'));
    else parts.push(t('mediaMeta'));
    if (Number(len) > 0) parts.push(formatBytes(len));
  }
  parts.push(shortTime(e.timeStamp));
  return parts.filter(Boolean).join(' · ');
}

function tag(text, className = '', iconName) {
  const n = el('span', `tag ${className}`.trim());
  if (iconName) n.append(icon(iconName, 11, 2.4));
  n.append(text);
  return n;
}

function buildRow(e) {
  const open = expanded === e.requestId;
  const prot = streamProtection(e);
  const row = el('div', `row${open ? ' open' : ''}${prot?.level === 'drm' ? ' drm' : ''}`);
  row.dataset.id = e.requestId;
  row.setAttribute('role', 'listitem');

  const main = el('div', 'row-main');
  const toggle = el('button', 'row-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.title = `${e.url}\n${formatTimestamp(e.timeStamp)}`;
  const badge = el('span', `badge cat-${e.category}`, e.type);
  const symbol = el('span', 'media-symbol');
  symbol.append(icon(e.category === 'subtitles' ? 'captions' : 'film', 22));
  const text = el('span', 'row-text');
  const heading = el('span', 'row-heading');
  heading.append(el('span', 'fname', e.filename));
  const meta = el('span', 'meta');
  meta.append(el('span', '', metaText(e)));
  const variants = e.info?.variants?.length || 0;
  if (variants > 1) meta.append(tag(t('variantsTag', [String(variants)]), '', 'layers'));
  if (prot?.level === 'drm') {
    const drmTag = tag(t('drmTag'), 'tag-drm', 'lock');
    drmTag.title = protectionSummary(prot);
    heading.append(drmTag);
  } else if (prot?.level === 'key') heading.append(tag(prot.method, '', 'lock'));
  const source = el('span', 'media-source');
  const host = safeHost(e.tabData?.url) || e.hostname;
  if (host) source.append(el('span', 'source-host', host));
  source.append(badge);
  if (e.info?.duration || e.info?.live) source.append(el('span', '', e.info.live ? 'Live' : formatDuration(e.info.duration)));
  const description = [...meta.children].map(child => child.textContent).join(' · ');
  toggle.title = [e.tabData?.title, description, toggle.title].filter(Boolean).join('\n');
  text.append(heading, meta, source);
  const chev = icon('chevron', 15, 2);
  chev.classList.add('chev');
  toggle.append(symbol, text, chev);
  toggle.addEventListener('click', async () => {
    userToggled = true;
    expanded = open ? null : e.requestId;
    await render();
    if (expanded) ui.body.querySelector(`.row[data-id="${CSS.escape(expanded)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  const quick = el('button', 'icon-btn quick');
  quick.type = 'button';
  const downloads = isDownloadable(e);
  const quickLabel = downloads ? t('download') : t('copyAs', [methodName(settings.copyMethod)]);
  quick.title = quickLabel;
  quick.setAttribute('aria-label', quickLabel);
  quick.append(icon(downloads ? 'download' : 'copy', 15));
  quick.addEventListener('click', () => (downloads ? download(e) : copy([e], quick)));

  const del = el('button', 'icon-btn del');
  del.type = 'button';
  del.title = t('deleteTooltip');
  del.setAttribute('aria-label', `${t('deleteTooltip')}: ${e.filename}`);
  del.append(icon('close', 13, 2));
  del.addEventListener('click', () => remove([e]));

  main.append(toggle, quick, del);
  row.append(main);
  if (open) {
    const panel = buildPanel(e);
    const protection = panel.querySelector('.protection-disclosure');
    if (protection) main.append(protection);
    row.append(panel);
  }
  return row;
}

function buildPanel(e) {
  const panel = el('div', 'panel');
  const info = e.info;

  const prot = streamProtection(e);
  if (prot?.level === 'drm') {
    const disclosure = el('details', 'protection-disclosure');
    disclosure.open = expandedProtection.has(e.requestId);
    const details = streamDrmDetails(e, prot);
    const summary = el('summary', 'protection-summary');
    summary.append(icon('lock', 14), el('span', 'protection-systems', prot.systems.join(' · ') || t('drmTitle')), icon('chevron', 13));
    summary.title = protectionSummary(prot);
    disclosure.append(summary, drmNotice(prot));
    if (details) disclosure.append(details);
    disclosure.addEventListener('toggle', () => {
      if (disclosure.open) expandedProtection.add(e.requestId);
      else expandedProtection.delete(e.requestId);
    });
    panel.append(disclosure);
  } else if (prot?.level === 'key') {
    const n = el('div', 'notice plain');
    n.append(icon('lock', 15, 2), el('span', '', t('keyNote', [prot.method])));
    panel.append(n);
  } else if (info?.error) {
    const n = el('div', 'notice plain');
    n.append(icon('info', 15, 2), el('span', '', t('manifestErrorNote', [info.error])));
    panel.append(n);
  }

  const streams = settings.copyMethod === 'nm3u8dl' ? streamsFor(e) : null;
  const { opts, chosen } = qualityFor(e);
  if (streams) {
    panel.append(streamPicker(e, panel, streams.choices));
  } else if (opts.length) {
    const grid = el('div', 'qualities');
    const rate = el('span', 'track-info', chosen?.rate || chosen?.detail || '');
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', t('qualityLabel'));
    for (const o of opts) {
      const b = el('button', 'q');
      b.type = 'button';
      b.dataset.key = o.key;
      b.setAttribute('aria-pressed', String(o === chosen));
      b.title = [o.detail, o.rate].filter(Boolean).join(' · ');
      b.append(el('b', '', o.label), el('span', '', o.rate || o.detail || ''));
      b.append(icon('check', 14, 2.7));
      b.addEventListener('click', () => {
        setPref(e, { q: o.key });
        for (const x of grid.children) x.setAttribute('aria-pressed', String(x === b));
        rate.textContent = o.rate || o.detail || '';
        updatePreview(e, panel);
      });
      grid.append(b);
    }
    const quality = el('div', 'quality-line');
    const qualityLabel = el('span', 'control-label', 'Video quality');
    qualityLabel.prepend(icon('display', 17));
    qualityLabel.append(rate);
    quality.append(qualityLabel, grid);
    panel.append(quality);
  }

  // file name
  const output = el('div', 'output-settings');
  const save = el('div', 'save');
  const id = `save-${e.requestId}`;
  const label = el('label', '', t('saveAs'));
  label.prepend(icon('fileEdit', 17));
  label.htmlFor = id;
  const field = el('div', 'field');
  const input = el('input', 'save-name');
  input.type = 'text';
  input.id = id;
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.value = prefsOf(e).name || '';
  input.placeholder = outputName(e, settings);
  input.title = t('saveAsHint', [input.placeholder]);
  input.addEventListener('input', () => {
    setPref(e, { name: input.value });
    updatePreview(e, panel);
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') copyPanel(e, panel.querySelector('.copy-main'));
  });
  const ext = el('span', 'ext');
  const editName = el('label', 'edit-name');
  editName.htmlFor = id;
  editName.append(ext, icon('pencil', 14));
  field.append(input, editName);
  save.append(label, field);
  output.append(save);
  // One selector keeps every supported tool available without a row of tiny buttons.
  const toolRow = el('div', 'format-line');
  const toolLabel = el('label', 'control-label', t('copyMethod'));
  toolLabel.prepend(icon('terminal', 17));
  const tool = el('select', 'tool-select');
  tool.id = `tool-${e.requestId}`;
  toolLabel.htmlFor = tool.id;
  for (const method of COPY_METHODS) {
    const option = el('option', '', methodName(method));
    option.value = method;
    tool.append(option);
  }
  tool.value = settings.copyMethod;
  tool.addEventListener('change', () => setMethod(tool.value));
  toolRow.append(toolLabel, tool, icon('arrows', 15));
  const config = el('div', 'tool-config');
  config.append(toolRow);
  if (settings.copyMethod === 'nm3u8dl') config.append(muxRow(e, panel));
  output.append(config);
  panel.append(output);

  const dock = el('div', 'command-dock');
  dock.append(commandPreview(e, panel));

  const actions = el('div', 'panel-actions');
  const copyBtn = el('button', 'btn btn-primary copy-main');
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', () => copyPanel(e, copyBtn));
  actions.append(copyBtn);
  if (isKodiStream(e)) {
    const kodi = el('button', 'btn kodi-export');
    kodi.type = 'button';
    kodi.title = 'Save this stream as a Kodi M3U8 playlist';
    kodi.setAttribute('aria-label', kodi.title);
    const kodiLogo = el('img', 'kodi-symbol');
    kodiLogo.src = 'icons/kodi-symbol.png';
    kodiLogo.alt = '';
    kodiLogo.width = 22;
    kodiLogo.height = 22;
    kodi.append(kodiLogo);
    kodi.addEventListener('click', () => exportKodi([e]));
    actions.append(kodi);
  }
  if (isFile(e)) {
    const dl = el('button', 'btn');
    dl.type = 'button';
    dl.append(icon('download', 15, 2), t('download'));
    dl.addEventListener('click', () => download(e));
    actions.append(dl);
  }
  dock.append(actions);
  panel.append(dock);

  updatePreview(e, panel);
  return panel;
}

function commandPreview(entry, panel) {
  const card = el('div', 'command-line');
  const label = el('span', 'control-label');
  label.title = entry.filename;
  label.append(icon('terminal', 17, 2), URL_METHODS.includes(settings.copyMethod) ? 'URL' : 'Command');

  const cmd = el('div', 'cmd');
  cmd.id = 'commandPreview';
  cmd.tabIndex = 0;
  cmd.setAttribute('role', 'region');
  cmd.setAttribute('aria-label', t('commandPreview'));

  const resize = el('button', 'icon-btn preview-size');
  resize.type = 'button';
  resize.setAttribute('aria-controls', cmd.id);
  function reflectSize() {
    resize.title = previewExpanded ? 'Collapse preview' : 'Expand preview';
    resize.setAttribute('aria-label', resize.title);
    resize.setAttribute('aria-expanded', String(previewExpanded));
    resize.replaceChildren(icon(previewExpanded ? 'shrink' : 'expand', 16));
  }
  resize.addEventListener('click', () => {
    previewExpanded = !previewExpanded;
    reflectSize();
  });
  reflectSize();
  if (VIEW === 'popup') {
    const manual = el('span', 'command-mode', t('commandManual'));
    manual.hidden = true;
    label.append(manual);

    const tools = el('div', 'preview-tools');
    const edit = el('button', 'preview-edit');
    edit.type = 'button';
    edit.setAttribute('aria-controls', 'commandEditor');
    const reset = el('button', 'preview-reset', t('commandReset'));
    reset.type = 'button';
    reset.title = t('commandResetHint');
    reset.hidden = true;
    tools.append(edit, reset, resize);

    const editor = el('textarea', 'command-editor');
    editor.id = 'commandEditor';
    editor.setAttribute('aria-label', t('commandEditHint'));
    editor.spellcheck = false;
    editor.autocomplete = 'off';
    editor.hidden = true;
    edit.addEventListener('click', () => {
      let draft = draftFor(entry);
      if (!draft) {
        draft = { method: settings.copyMethod, url: entry.url, text: cmd.textContent, editing: false };
        commandDrafts.set(entry.requestId, draft);
      }
      draft.editing = !draft.editing;
      if (draft.editing) {
        previewExpanded = true;
        reflectSize();
      }
      updatePreview(entry, panel);
      if (draft.editing) {
        editor.focus();
        editor.setSelectionRange(editor.value.length, editor.value.length);
      }
    });
    editor.addEventListener('input', () => {
      const draft = draftFor(entry);
      if (!draft?.editing) return;
      draft.text = editor.value;
      cmd.textContent = draft.text;
      panel.querySelector('.copy-main').disabled = !draft.text.trim();
    });
    reset.addEventListener('click', () => {
      commandDrafts.delete(entry.requestId);
      updatePreview(entry, panel);
      edit.focus();
    });
    card.append(label, tools, cmd, editor);
  } else {
    card.append(label, resize, cmd);
  }
  return card;
}

/**
 * N_m3u8DL-RE's stream picker: one video at most, any number of audio and
 * subtitle tracks. A type with nothing picked is not downloaded; picking
 * nothing at all is not allowed, since the tool would then ask instead.
 */
function streamPicker(e, panel, choices) {
  const wrap = el('div', 'streams');
  const current = () => pickStreams(choices, prefsOf(e));

  const refresh = () => {
    const cur = current();
    for (const b of wrap.querySelectorAll('.q')) {
      const { kind, key } = b.dataset;
      const on = kind === 'video' ? cur.video?.key === key : cur[kind].some((x) => x.key === key);
      b.setAttribute('aria-pressed', String(on));
    }
    for (const n of wrap.querySelectorAll('.sec-count')) {
      const kind = n.dataset.kind;
      const count = kind === 'video' ? (cur.video ? 1 : 0) : cur[kind].length;
      n.textContent = count ? t('streamCount', [String(count), String(choices[kind].length)]) : t('streamSkipped');
      const head = n.parentElement;
      const info = head.querySelector('.track-info');
      const value = head.querySelector('.track-value');
      if (kind === 'video') {
        info.textContent = cur.video?.rate || cur.video?.detail || (count ? '' : t('streamSkipped'));
        continue;
      }
      const selected = cur[kind];
      const track = selected[0];
      const total = choices[kind].length;
      info.textContent = count === 1 ? track.detail || track.rate : total + (total === 1 ? ' track' : ' tracks');
      value.textContent = count === 1 ? track.label : count ? count + ' selected' : 'Off';
      head.title = selected.map(item => item.label).join(', ') || t('streamSkipped');
    }
    updatePreview(e, panel);
  };

  // applies a change unless it would leave nothing picked
  const apply = (next, patch) => {
    if (!next.video && !next.audio.length && !next.subs.length) {
      setStatus(t('keepOneStream'), true);
      return;
    }
    setPref(e, patch);
    refresh();
  };

  const toggle = (kind, key) => {
    const cur = current();
    const next = { ...cur };
    if (kind === 'video') {
      next.video = cur.video?.key === key ? null : choices.video.find((o) => o.key === key);
      apply(next, { q: next.video ? next.video.key : 'none' });
      return;
    }
    const has = cur[kind].some((x) => x.key === key);
    next[kind] = has ? cur[kind].filter((x) => x.key !== key) : choices[kind].filter((x) => x.key === key || cur[kind].includes(x));
    apply(next, { [kind === 'audio' ? 'a' : 's']: next[kind].map((x) => x.key) });
  };

  const setAll = (kind, on) => {
    const next = { ...current(), [kind]: on ? choices[kind] : [] };
    apply(next, { [kind === 'audio' ? 'a' : 's']: next[kind].map((x) => x.key) });
  };

  const section = (kind, items, multi) => {
    if (!items.length) return;
    const sec = el(multi ? 'details' : 'div', multi ? 'sec track-picker' : 'sec video-picker');
    const head = el(multi ? 'summary' : 'div', 'sec-head');
    const title = el('span', 'sec-title', multi ? t('stream_' + kind) : 'Video quality');
    title.prepend(icon({ video: 'display', audio: 'tracks', subs: 'captions' }[kind], 17));
    const count = el('span', 'sec-count');
    count.dataset.kind = kind;
    head.append(title, el('span', 'track-info'), el('span', 'track-value'), count);
    sec.append(head);
    if (multi) {
      sec.dataset.kind = kind;
      sec.setAttribute('name', 'track-lists');
      head.append(icon('arrows', 15));
      if (items.length > 2) {
        const bulk = el('div', 'track-actions');
        bulk.append(el('span', '', t('pickAny')));
        for (const [on, label] of [[true, 'selectAll'], [false, 'selectNone']]) {
          const button = el('button', 'link', t(label));
          button.type = 'button';
          button.addEventListener('click', () => setAll(kind, on));
          bulk.append(button);
        }
        sec.append(bulk);
      }
      head.addEventListener('click', () => requestAnimationFrame(() => {
        if (!sec.open || !sec.isConnected) return;
        const tallList = sec.offsetHeight > $('urlList').clientHeight;
        sec.scrollIntoView({ block: tallList ? 'start' : 'nearest' });
      }));
    }
    const grid = el('div', `qualities ${kind}`);
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', t(`stream_${kind}`));
    for (const o of items) {
      const b = el('button', `q${multi ? ' multi' : ''}`);
      b.type = 'button';
      b.dataset.kind = kind;
      b.dataset.key = o.key;
      b.title = [o.label, o.detail, o.rate].filter(Boolean).join(' · ');
      b.append(el('b', '', o.label), el('span', '', kind === 'video' ? o.rate || o.detail || '' : o.detail || o.rate || ''));
      b.append(icon('check', 14, 2.7));
      b.addEventListener('click', () => toggle(kind, o.key));
      grid.append(b);
    }
    sec.append(grid);
    wrap.append(sec);
  };

  section('video', choices.video, false);
  section('audio', choices.audio, true);
  section('subs', choices.subs, true);
  queueMicrotask(refresh);
  return wrap;
}

/** N_m3u8DL-RE's -M: mux the downloaded streams into one file. */
function muxRow(e, panel) {
  const row = el('div', 'save mux');
  const label = el('label', 'row-label', t('muxLabel'));
  label.prepend(icon('layers', 17));
  const select = el('select', 'mux-select');
  select.id = `mux-${e.requestId}`;
  label.htmlFor = select.id;
  select.title = t('muxHint');
  const formats = el('div', 'formats');
  const muxer = el('select', 'muxer');
  muxer.setAttribute('aria-label', t('muxerLabel'));
  muxer.title = t('muxerHint');
  for (const m of ['ffmpeg', 'mkvmerge']) {
    const option = el('option', '', m);
    option.value = m;
    muxer.append(option);
  }
  for (const f of ['', ...MUX_FORMATS]) {
    const option = el('option', '', f ? f.toUpperCase() : t('muxOff'));
    option.value = f;
    select.append(option);
  }
  const sync = () => {
    const current = MUX_FORMATS.includes(settings.nm3u8MuxPref) ? settings.nm3u8MuxPref : '';
    select.value = current;
    muxer.value = settings.nm3u8MuxerPref === 'mkvmerge' ? 'mkvmerge' : 'ffmpeg';
    muxer.hidden = current !== 'mkv';
    updatePreview(e, panel);
  };
  select.addEventListener('change', () => {
    settings.nm3u8MuxPref = select.value;
    setValues({ nm3u8MuxPref: select.value });
    sync();
  });
  muxer.addEventListener('change', () => {
    settings.nm3u8MuxerPref = muxer.value;
    setValues({ nm3u8MuxerPref: muxer.value });
    sync();
  });
  formats.append(muxer, select, icon('arrows', 15));
  row.append(label, formats);
  queueMicrotask(sync);
  return row;
}

/** "CENC (cenc) · Widevine · PlayReady" */
function protectionSummary(prot) {
  const parts = [];
  if (prot.scheme) parts.push(prot.scheme === 'cenc' ? 'CENC' : `CENC (${prot.scheme})`);
  parts.push(...prot.systems);
  return parts.join(' · ');
}

/** What the manifest says about its encryption: scheme, DRM systems, key IDs. */
function drmNotice(prot) {
  const n = el('div', 'notice drm');
  const body = el('div', 'notice-body');
  body.append(el('b', '', t('drmTitle')));
  const facts = el('div', 'facts');
  if (prot.scheme) facts.append(el('span', 'fact', prot.scheme === 'cenc' ? 'CENC' : `CENC · ${prot.scheme}`));
  for (const sys of prot.systems) facts.append(el('span', 'fact', sys));
  if (!prot.systems.length) facts.append(el('span', 'fact muted', t('drmNoSystem')));
  body.append(facts);
  for (const kid of prot.kids.slice(0, 3)) {
    const line = el('div', 'kid');
    line.append(el('span', '', 'KID'), el('code', '', kid));
    body.append(line);
  }
  body.append(el('span', '', t('drmNote')));
  n.append(icon('lock', 15, 2), body);
  return n;
}

/** Displays only existing DRM records associated with this detected manifest. */
function streamDrmDetails(stream, protection) {
  let matches = recordsForStream(drmRecords.values(), stream, protection);
  // Rescue: match saved records by the stream's declared KIDs when the
  // manifest URL did not link them.
  if (!matches.length) matches = kidMatchedRecords(drmRecords.values(), protection);
  if (!matches.length) return null;

  const details = el('section', 'drm-stream-details');
  for (const { record, manifest, keys } of matches) {
    const fields = el('div', 'drm-detail-fields');
    const isPlayReady = String(record.type || '').toLowerCase() === 'playready';
    const header = isPlayReady ? (record.wrm_header || record.pssh_data) : record.pssh_data;
    fields.append(drmDetailRow(isPlayReady ? 'WRM header' : 'PSSH', detailInput(header), () => header));

    if (keys.length) {
      const select = el('select', 'drm-detail-value mono');
      for (const key of keys) {
        const option = el('option', '', key);
        option.value = key;
        select.append(option);
      }
      fields.append(drmDetailRow('Keys', select, () => keys.map(key => `--key ${key}`).join(' ')));
    }

    if (manifest?.url) {
      const manifestLabel = `${normalizeType(manifest.type)} · ${manifest.url}`;
      fields.append(drmDetailRow('Manifest', detailInput(manifestLabel), () => manifest.url));
    }
    details.append(fields);
  }
  return details;
}

function detailInput(value) {
  const input = el('input', 'drm-detail-value mono');
  input.type = 'text';
  input.readOnly = true;
  input.value = value;
  input.title = value;
  return input;
}

function drmDetailRow(label, field, valueToCopy) {
  const row = el('div', 'drm-detail-row');
  field.setAttribute('aria-label', label);
  const copyButton = el('button', 'icon-btn drm-detail-copy');
  copyButton.type = 'button';
  copyButton.title = `Copy ${label}`;
  copyButton.setAttribute('aria-label', copyButton.title);
  copyButton.append(icon('copy', 15));
  copyButton.addEventListener('click', async () => {
    try {
      await writeClipboard(valueToCopy());
      markDone(copyButton);
    } catch {
      setStatus(t('statusCopyFailed'), true);
    }
  });
  row.append(el('span', 'drm-detail-label', label), field, copyButton);
  return row;
}
function copyLabel(method) {
  return URL_METHODS.includes(method) ? t('copyUrl') : t('copyCommand');
}

/** Refreshes the command, the extension hint and the copy button in place. */
function updatePreview(e, panel) {
  const { chosen } = qualityFor(e);
  const r = commandFor(e);
  const draft = draftFor(e);
  const cmd = panel.querySelector('.cmd');
  cmd.textContent = draft?.text ?? r.text;
  if (VIEW === 'popup') {
    const editor = panel.querySelector('.command-editor');
    const edit = panel.querySelector('.preview-edit');
    const editing = !!draft?.editing;
    cmd.hidden = editing;
    editor.hidden = !editing;
    if (editing && editor.value !== draft.text) editor.value = draft.text;
    if (!draft) editor.value = '';
    edit.title = t(editing ? 'commandDoneHint' : 'commandEditHint');
    edit.setAttribute('aria-label', edit.title);
    edit.setAttribute('aria-pressed', String(editing));
    edit.replaceChildren(icon(editing ? 'check' : 'pencil', 14), t(editing ? 'commandDone' : 'commandEdit'));
    panel.querySelector('.preview-reset').hidden = !draft;
    panel.querySelector('.command-mode').hidden = !draft;
  }
  const ext = outputExt(settings.copyMethod, settings, chosen);
  const extNode = panel.querySelector('.ext');
  extNode.textContent = ext ? (ext === 'auto' ? 'auto' : `.${ext}`) : t('noFileName');
  extNode.title = ext ? '' : t('noFileNameHint');
  const btn = panel.querySelector('.copy-main');
  if (VIEW === 'popup') btn.disabled = !!draft && !draft.text.trim();
  if (!btn.classList.contains('done')) {
    btn.replaceChildren(icon('copy', 17, 2), copyLabel(settings.copyMethod));
  }
}

function setPref(e, patch) {
  rowPrefs[e.requestId] = { ...prefsOf(e), ...patch };
  clearTimeout(prefsSaveTimer);
  prefsSaveTimer = setTimeout(() => chrome.storage.session.set({ rowPrefs }).catch(() => {}), 300);
}

function setMethod(m) {
  settings.copyMethod = m;
  setValues({ copyMethod: m });
  render();
}

// ---------- actions ----------

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    /* fall back to execCommand */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.append(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  if (!ok) throw new Error('Clipboard is not available');
}

function markDone(btn) {
  if (!btn) return;
  btn.classList.add('done');
  const isIcon = btn.classList.contains('icon-btn');
  const prev = [...btn.childNodes];
  btn.replaceChildren(icon('check', 15, 2.4), ...(isIcon ? [] : [t('copied')]));
  setTimeout(() => {
    btn.classList.remove('done');
    if (!btn.isConnected) return;
    if (isIcon) btn.replaceChildren(...prev);
    else btn.replaceChildren(icon('copy', 15, 2), copyLabel(settings.copyMethod));
  }, 1400);
}

function copyPanel(entry, btn) {
  const draft = draftFor(entry);
  if (draft && !draft.text.trim()) return;
  return copy([entry], btn, draft?.text);
}

async function copy(entries, btn, editedText) {
  if (!entries.length) return;
  let fellBack = false;
  const lines = editedText !== undefined ? [editedText] : entries.map((e) => {
    const r = commandFor(e);
    if (r.fellBack) fellBack = true;
    return r.text;
  });
  const names = entries.map((e) => e.filename).join(NL);
  try {
    await writeClipboard(lines.join(NL));
    markDone(btn);
    if (fellBack) setStatus(t('statusCopiedPlain', [String(entries.length)]));
    else if (entries.length === 1) setStatus(t('statusCopiedAs', [methodName(settings.copyMethod)]));
    else setStatus(t('statusCopied', [String(entries.length)]));
    if (!settings.notifPref)
      notify('copy', t('notifCopiedTitle'), t(fellBack ? 'notifIncompCopiedText' : 'notifCopiedText') + names);
  } catch (err) {
    setStatus(t('statusCopyFailed'), true);
    if (!settings.notifPref) notify('error', t('notifErrorTitle'), t('notifErrorText') + String(err?.message || err));
  }
}

async function exportKodi(entries) {
  const { text, count } = buildKodiPlaylist(entries, {
    includeHeaders: settings.headersPref,
    environment: ENV,
    titleFor: entry => prefsOf(entry).name || entry.tabData?.title || entry.filename,
  });
  if (!count) return;
  const name = entries.length === 1 ? chosenName(entries[0], settings, prefsOf(entries[0]).name) : 'Manifesto-Kodi';
  try {
    await chrome.downloads.download({
      url: `data:application/vnd.apple.mpegurl;charset=utf-8,${encodeURIComponent(text)}`,
      filename: `${name.replace(/\.(?:m3u8?|mpd|ism)$/i, '') || 'Manifesto-Kodi'}.m3u8`,
      saveAs: true,
    });
    setStatus(`Exported ${count} ${count === 1 ? 'stream' : 'streams'} to Kodi`);
  } catch {
    setStatus('Kodi export was not saved', true);
  }
}
async function download(e) {
  const typed = String(prefsOf(e).name || '').trim();
  const dot = e.filename.lastIndexOf('.');
  const ext = dot > 0 ? e.filename.slice(dot) : '';
  try {
    await chrome.downloads.download({ url: e.url, ...(typed ? { filename: `${chosenName(e, settings, typed)}${ext}` } : {}) });
    setStatus(t('statusDownloading', [e.filename]));
  } catch {
    setStatus(t('statusDownloadFailed', [e.filename]), true);
    if (!settings.notifPref) notify('error', t('notifDownErrorTitle'), t('notifDownErrorText') + e.filename);
  }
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

/** Deletes entries together with the variant playlists grouped under them. */
function remove(entries) {
  if (!entries.length) return;
  const ids = new Set(entries.map((e) => e.requestId));
  const source = viewMode() === 'previous' ? lists.urlStorageRestore : lists.urlStorage;
  for (const e of source || []) if (e.parent && ids.has(e.parent)) ids.add(e.requestId);
  chrome.runtime.sendMessage({ type: 'delete', ids: [...ids], previous: viewMode() === 'previous' });
}

// ---------- events ----------

function bindEvents() {
  const onView = () => {
    const next = { tabThis: ui.tabThis.checked, tabAll: ui.tabAll.checked, tabPrevious: ui.tabPrevious.checked };
    Object.assign(settings, next);
    setValues(next);
    render();
  };
  ui.tabThis.addEventListener('change', onView);
  ui.tabAll.addEventListener('change', onView);
  ui.tabPrevious.addEventListener('change', onView);

  const licenseToggle = $('licenseToggle');
  const progress = $('licenseProgress');
  licenseToggle.addEventListener('click', () => {
    progress.hidden = !progress.hidden;
    licenseToggle.setAttribute('aria-expanded', String(!progress.hidden));
  });

  ui.filter.addEventListener('input', () => {
    ui.clearFilter.hidden = !ui.filter.value;
    ui.searchToggle.classList.toggle('active', Boolean(ui.filter.value));
    settings.filterInput = ui.filter.value;
    clearTimeout(filterSaveTimer);
    filterSaveTimer = setTimeout(() => setValues({ filterInput: ui.filter.value }), 250);
    render();
  });
  ui.filter.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && ui.filter.value) {
      ev.preventDefault();
      ui.clearFilter.click();
    }
  });
  ui.clearFilter.addEventListener('click', () => {
    ui.filter.value = '';
    settings.filterInput = '';
    ui.clearFilter.hidden = true;
    ui.searchToggle.classList.remove('active');
    setValues({ filterInput: '' });
    render();
    ui.filter.focus();
  });

  let lastTool;
  function toggleTools(button, target) {
    showSearchTools(ui.searchTools.hidden || lastTool !== button, target);
    lastTool = button;
  }
  ui.searchToggle.addEventListener('click', () => toggleTools(ui.searchToggle, ui.filter));
  ui.filterToggle.addEventListener('click', () => {
    toggleTools(ui.filterToggle, ui.chips.find(chip => chip.getAttribute('aria-pressed') === 'true'));
  });
  ui.searchTools.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      showSearchTools(false);
      (lastTool || ui.searchToggle).focus();
    }
  });

  for (const c of ui.chips) {
    c.addEventListener('click', () => {
      settings.typeFilter = c.dataset.type;
      setValues({ typeFilter: c.dataset.type });
      reflectSettings();
      render();
    });
  }

  ui.disable.addEventListener('click', () => {
    settings.disablePref = !settings.disablePref;
    setValues({ disablePref: settings.disablePref });
    reflectSettings();
    render();
  });

  ui.copyAll.addEventListener('click', () => copy(shown));
  ui.kodiPlaylist.addEventListener('click', () => exportKodi(shown));
  ui.clearList.addEventListener('click', () => remove(shown));
  ui.openOptions.addEventListener('click', () => chrome.runtime.openOptionsPage());
  ui.openSidePanel?.addEventListener('click', () => {
    if (!Number.isInteger(activeWindowId)) return;
    chrome.sidePanel.open({ windowId: activeWindowId })
      .then(() => window.close())
      .catch(() => setStatus('Unable to open the side panel', true));
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    let changedSettings = false;
    let changedLists = false;
    let changedDrmRecords = false;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key === 'urlStorage' || key === 'urlStorageRestore') {
        lists[key] = newValue || [];
        changedLists = true;
      } else if (isDrmRecord(newValue) || drmRecords.has(key)) {
        if (isDrmRecord(newValue)) drmRecords.set(key, newValue);
        else drmRecords.delete(key);
        changedDrmRecords = true;
      } else if (key in DEFAULTS) {
        settings[key] = newValue === undefined ? DEFAULTS[key] : newValue;
        changedSettings = true;
      }
    }
    if (changedSettings) reflectSettings();
    if (changedSettings || changedLists || changedDrmRecords) render();
  });

  if (VIEW === 'sidepanel') {
    // "This tab" follows the active tab
    chrome.tabs.onActivated.addListener(() => viewMode() === 'tab' && render());
    chrome.tabs.onUpdated.addListener((_id, info) => info.status === 'complete' && viewMode() === 'tab' && render());
  }
}

// ---------- start ----------

(async () => {
  applyI18n();
  mountIcons();
  ui.copyAll.prepend(icon('copyMore', 16));

  // while the popup is open the badge is reset and turns grey
  if (VIEW === 'popup') chrome.runtime.connect({ name: 'popup' });

  const [stored, session] = await Promise.all([getAll(), chrome.storage.session.get('rowPrefs').catch(() => ({}))]);
  settings = withDefaults(stored);
  lists.urlStorage = stored.urlStorage || [];
  lists.urlStorageRestore = stored.urlStorageRestore || [];
  rowPrefs = session.rowPrefs || {};
  for (const [key, value] of Object.entries(stored)) {
    if (isDrmRecord(value)) drmRecords.set(key, value);
  }

  reflectSettings();
  showSearchTools(Boolean(ui.filter.value || (settings.typeFilter && settings.typeFilter !== 'all')));
  bindEvents();
  await render();
  document.body.classList.add('ready');
})();

document.getElementById('openDrm').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('options.html#drmSettings') }));
