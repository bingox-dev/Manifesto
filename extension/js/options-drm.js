import { importWvd, importRemote, selectDevice, removeDevice, validDevices, activeDevice } from './drm-devices.js';

const $ = (id) => document.getElementById(id);
const wvdFile = $('drmWvdFile');
const remoteFile = $('drmRemoteFile');
const wvdSelect = $('drmWvdSelect');
const remoteSelect = $('drmRemoteSelect');
const enabledBox = $('drmEnabled');
const status = $('drmStatus');
let reflecting = false;

function report(text, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function fill(select, values, selected, emptyText) {
  select.replaceChildren();
  select.append(new Option(emptyText, ''));
  for (const name of values) select.append(new Option(name, name));
  select.value = values.includes(selected) ? selected : '';
}

async function reflect() {
  const stored = await chrome.storage.sync.get(null);
  reflecting = true;
  const devices = validDevices(stored, 'WVD');
  const remotes = validDevices(stored, 'REMOTE');
  fill(wvdSelect, devices, stored.selected, devices.length ? 'Select a Widevine device' : 'No Widevine device loaded');
  fill(remoteSelect, remotes, stored.selected_remote_cdm, remotes.length ? 'Select a Remote CDM' : 'No Remote CDM loaded');
  enabledBox.checked = stored.enabled === true;
  $('drmRemoveWvd').disabled = !wvdSelect.value;
  $('drmRemoveRemote').disabled = !remoteSelect.value;
  const active = activeDevice(stored);
  $('drmReady').textContent = active
    ? `Active: ${active.kind === 'REMOTE' ? 'Remote CDM' : 'local Widevine device'} — ${active.name}`
    : 'License interception is inactive. Load and select a device, then enable interception.';
  $('drmReady').classList.toggle('ready', !!active);
  $('proxy_event').checked = stored.proxy_mode !== 'property';
  $('proxy_property').checked = stored.proxy_mode === 'property';
  $('proxy_property').disabled = stored.device_type === 'REMOTE';
  $('cert_when').checked = stored.server_cert === true;
  $('cert_never').checked = stored.server_cert !== true;
  reflecting = false;
}

async function run(action) {
  try { await action(); await reflect(); }
  catch (error) { report(error.message || String(error), true); await reflect(); }
}

$('drmImportWvd').addEventListener('click', () => wvdFile.click());
$('drmImportRemote').addEventListener('click', () => remoteFile.click());
wvdFile.addEventListener('change', () => run(async () => {
  try {
    const name = await importWvd(wvdFile.files[0]);
    report(`Widevine device loaded and selected: ${name}`);
  } finally { wvdFile.value = ''; }
}));
remoteFile.addEventListener('change', () => run(async () => {
  try {
    const name = await importRemote(remoteFile.files[0]);
    report(`Remote CDM loaded and selected: ${name}`);
  } finally { remoteFile.value = ''; }
}));
wvdSelect.addEventListener('change', () => run(async () => {
  if (!wvdSelect.value) return reflect();
  await selectDevice('WVD', wvdSelect.value);
  report('Local Widevine device selected and interception enabled.');
}));
remoteSelect.addEventListener('change', () => run(async () => {
  if (!remoteSelect.value) return reflect();
  await selectDevice('REMOTE', remoteSelect.value);
  report('Remote CDM selected and interception enabled.');
}));
enabledBox.addEventListener('change', () => run(async () => {
  if (reflecting) return;
  await chrome.storage.sync.set({ enabled: enabledBox.checked });
  report(enabledBox.checked ? 'License interception enabled.' : 'License interception disabled.');
}));
$('drmRemoveWvd').addEventListener('click', () => run(async () => {
  await removeDevice('WVD', wvdSelect.value);
  report('Widevine device removed.');
}));
$('drmRemoveRemote').addEventListener('click', () => run(async () => {
  await removeDevice('REMOTE', remoteSelect.value);
  report('Remote CDM removed.');
}));
const captureSettings = {
  proxy_event: { proxy_mode: 'event' },
  proxy_property: { proxy_mode: 'property' },
  cert_never: { server_cert: false },
  cert_when: { server_cert: true },
};
for (const [id, patch] of Object.entries(captureSettings)) {
  $(id).addEventListener('change', () => run(async () => {
    if (!reflecting && $(id).checked) await chrome.storage.sync.set(patch);
  }));
}
chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === 'sync') reflect().catch((error) => report(error.message, true));
});
reflect().catch((error) => report(error.message, true));
