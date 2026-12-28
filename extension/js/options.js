import { COPY_METHODS, DEFAULTS, TOOL_METHODS, isSettingKey } from './core/defaults.js';
import { getAll, setValues, withDefaults } from './core/storage.js';
import { t, applyI18n } from './ui/i18n.js';

const $ = (id) => document.getElementById(id);
const fields = [...document.querySelectorAll('[data-key]')];
const customCommand = $('customCommand');

let settings = { ...DEFAULTS };
let savedTimer = 0;
const inputTimers = new Map();

// ---------- reading / writing controls ----------

function readControl(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.tagName === 'TEXTAREA')
    return el.value
      .split('\n')
      .map((v) => v.trim())
      .filter(Boolean);
  if ('raw' in el.dataset) return el.value;
  return el.value.trim();
}

function writeControl(el, value) {
  if (el.type === 'checkbox') el.checked = !!value;
  else if (el.tagName === 'TEXTAREA') el.value = Array.isArray(value) ? value.join('\n') : String(value ?? '');
  else el.value = value ?? '';
}

function reflectAll() {
  for (const el of fields) if (document.activeElement !== el) writeControl(el, settings[el.dataset.key]);
  reflectCustomCommand();
  validateRegex();
}

/** "Additional parameters" belong to the chosen command type. */
function reflectCustomCommand() {
  const method = settings.copyMethod;
  const applies = TOOL_METHODS.includes(method);
  customCommand.disabled = !applies;
  if (document.activeElement !== customCommand) customCommand.value = applies ? settings[`customCommand${method}`] || '' : '';
  $('customCommandHelp').textContent = applies ? t('customCommandFor', [t(`method_${method}`)]) : t('customCommandNone');
}

function validateRegex() {
  const el = $('regexCommand');
  let ok = true;
  if (el.value) {
    try {
      new RegExp(el.value, 'g');
    } catch {
      ok = false;
    }
  }
  el.classList.toggle('invalid', !ok);
  $('regexWarning').hidden = ok;
}

function showSaved() {
  const n = $('saved');
  n.textContent = t('saved');
  n.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => n.classList.remove('show'), 1200);
}

async function save(obj) {
  Object.assign(settings, obj);
  await setValues(obj);
  showSaved();
}

function saveField(el) {
  const key = el.dataset.key;
  let value = readControl(el);
  if (el.type === 'number') {
    const n = Number(value);
    const min = Number(el.min || 0);
    if (value === '' || !Number.isFinite(n) || n < min) {
      el.value = settings[key]; // keep the last valid number
      return;
    }
    value = String(Math.round(n));
  }
  save({ [key]: value });
  if (key === 'copyMethod') reflectCustomCommand();
}

// ---------- events ----------

function bindFields() {
  for (const el of fields) {
    const typing = el.tagName === 'TEXTAREA' || el.type === 'text' || el.type === 'number';
    if (typing) {
      el.addEventListener('input', () => {
        if (el.id === 'regexCommand') validateRegex();
        clearTimeout(inputTimers.get(el));
        inputTimers.set(el, setTimeout(() => saveField(el), 400));
      });
    }
    el.addEventListener('change', () => {
      clearTimeout(inputTimers.get(el));
      saveField(el);
    });
  }

  const saveCustom = () => {
    const method = settings.copyMethod;
    if (TOOL_METHODS.includes(method)) save({ [`customCommand${method}`]: customCommand.value.trim() });
  };
  customCommand.addEventListener('input', () => {
    clearTimeout(inputTimers.get(customCommand));
    inputTimers.set(customCommand, setTimeout(saveCustom, 400));
  });
  customCommand.addEventListener('change', () => {
    clearTimeout(inputTimers.get(customCommand));
    saveCustom();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    let changed = false;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (!isSettingKey(key)) continue;
      settings[key] = newValue === undefined ? DEFAULTS[key] : newValue;
      changed = true;
    }
    if (changed) reflectAll();
  });
}

function setDataStatus(text, isError = false) {
  const n = $('dataStatus');
  n.textContent = text;
  n.classList.toggle('error', isError);
}

function bindDataButtons() {
  $('exportButton').addEventListener('click', () => {
    const out = {};
    for (const key of Object.keys(DEFAULTS)) if (key !== 'filterInput' && key !== 'typeFilter') out[key] = settings[key];
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `manifesto-settings-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $('importButton').addEventListener('click', () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.addEventListener('change', async () => {
      const [file] = input.files;
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
        const accepted = {};
        for (const [key, value] of Object.entries(data)) {
          if (!isSettingKey(key)) continue;
          const expected = Array.isArray(DEFAULTS[key]) ? 'array' : typeof DEFAULTS[key];
          const actual = Array.isArray(value) ? 'array' : typeof value;
          if (expected === actual) accepted[key] = value;
          else if (expected === 'string' && actual === 'number') accepted[key] = String(value);
        }
        if (!Object.keys(accepted).length) throw new Error('no settings');
        await save(accepted);
        reflectAll();
        setDataStatus(t('importDone'));
      } catch {
        setDataStatus(t('importButtonFailure'), true);
      }
    });
    input.click();
  });

  $('resetButton').addEventListener('click', async () => {
    if (!window.confirm(t('resetButtonConfirm'))) return;
    await chrome.runtime.sendMessage({ type: 'reset' });
    settings = { ...DEFAULTS };
    reflectAll();
    setDataStatus(t('resetDone'));
  });

  $('shortcutsButton').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
}

// ---------- start ----------

(async () => {
  for (const m of COPY_METHODS) {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = t(`method_${m}`);
    $('copyMethod').append(o);
  }
  applyI18n();
  document.title = t('optionsTitle');
  $('version').textContent = t('versionTag', [chrome.runtime.getManifest().version]);

  settings = withDefaults(await getAll());
  reflectAll();
  bindFields();
  bindDataButtons();
})();
