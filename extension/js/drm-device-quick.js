import { importWvd, selectDevice } from './drm-devices.js';
import { getPlayReadyDevices, importPrd, selectPrd, PLAYREADY_DEVICE_STORE } from './playready-devices.js';

const picker = document.getElementById('drmDeviceQuick');
const notice = document.getElementById('drmDeviceNotice');
const loadButton = document.getElementById('drmDeviceLoad');
const fileInput = document.getElementById('drmDeviceFile');
const syncKeys = ['devices', 'remote_cdms', 'selected', 'selected_remote_cdm', 'device_type', 'enabled', 'playready_enabled'];
let refreshId = 0;
let changing = false;

function addGroup(label, kind, names) {
  if (!names.length) return;
  const group = document.createElement('optgroup');
  group.label = label;
  for (const name of names) {
    const option = new Option(`${kind}: ${name}`, JSON.stringify([kind, name]));
    group.append(option);
  }
  picker.append(group);
}

function showNotice(message = '', warning = false) {
  notice.textContent = message;
  notice.hidden = !message;
  notice.classList.toggle('warning', warning);
}

async function refreshDevices() {
  const id = ++refreshId;
  const [stored, prd] = await Promise.all([
    chrome.storage.sync.get(syncKeys),
    getPlayReadyDevices(),
  ]);
  if (id !== refreshId) return;
  const wvdNames = stored.devices || [];
  const remoteNames = stored.remote_cdms || [];
  const prdNames = prd.devices.map(device => device.name);
  const hasDevices = wvdNames.length || remoteNames.length || prdNames.length;
  picker.replaceChildren(new Option(hasDevices ? 'Off' : 'No devices loaded', 'off'));
  addGroup('Widevine (WVD)', 'WVD', wvdNames);
  addGroup('PlayReady (PRD)', 'PRD', prdNames);
  addGroup('Remote CDM', 'REMOTE', remoteNames);
  const kind = stored.device_type === 'REMOTE' ? 'REMOTE' : 'WVD';
  const name = kind === 'REMOTE' ? stored.selected_remote_cdm : stored.selected;
  const active = stored.playready_enabled ? ['PRD', prd.selected] : stored.enabled ? [kind, name] : null;
  picker.value = active ? JSON.stringify(active) : 'off';
  if (picker.selectedIndex < 0) {
    const unavailable = new Option('Device unavailable', 'unavailable', true, true);
    unavailable.disabled = true;
    picker.prepend(unavailable);
  }
  picker.disabled = changing || (!hasDevices && !active);
  loadButton.disabled = changing;
  picker.title = picker.selectedOptions[0]?.textContent || 'Select active DRM device';
}

function refreshSafely() {
  refreshDevices().catch(() => showNotice('Could not load devices. Open Options to check settings.', true));
}

async function updateDevice(action, message) {
  changing = true;
  picker.disabled = true;
  loadButton.disabled = true;
  ++refreshId;
  showNotice();
  try {
    await action();
    showNotice(message);
  } catch (error) {
    showNotice(error.message || 'Could not change device.', true);
  } finally {
    changing = false;
    loadButton.disabled = false;
    refreshSafely();
  }
}

picker.addEventListener('change', () => {
  const value = picker.value;
  updateDevice(async () => {
    if (value === 'off') {
      await chrome.storage.sync.set({ enabled: false, playready_enabled: false });
    } else {
      const [kind, name] = JSON.parse(value);
      if (kind === 'PRD') await selectPrd(name);
      else await selectDevice(kind, name);
    }
  }, value === 'off' ? 'DRM disabled.' : 'Device selected. Reload the player page.');
});

loadButton.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  updateDevice(async () => {
    if (/\.wvd$/i.test(file.name)) await importWvd(file);
    else if (/\.prd$/i.test(file.name)) await importPrd(file);
    else throw new Error('Choose a WVD or PRD device file.');
  }, 'Device loaded and selected. Reload the player page.');
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (changing) return;
  if ((area === 'sync' && syncKeys.some(key => key in changes)) ||
      (area === 'local' && PLAYREADY_DEVICE_STORE in changes)) {
    refreshSafely();
  }
});
refreshSafely();
