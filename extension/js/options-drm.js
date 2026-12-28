import { importWvd, importRemote, selectDevice, removeDevice, validDevices, activeDevice } from './drm-devices.js';
import { PLAYREADY_DEVICE_STORE, getPlayReadyDevices, activePlayReadyDevice, setPlayReadyEnabled, importPrd, selectPrd, removePrd } from './playready-devices.js';

const $ = (id) => document.getElementById(id);
const wvdFile = $('drmWvdFile');
const remoteFile = $('drmRemoteFile');
const wvdSelect = $('drmWvdSelect');
const remoteSelect = $('drmRemoteSelect');
const enabledBox = $('drmEnabled');
const status = $('drmStatus');
const prdFile = $('playReadyFile');
const prdSelect = $('playReadySelect');
const prdEnabled = $('playReadyEnabled');
const prdStatus = $('playReadyStatus');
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
  const [stored, playReadyStore] = await Promise.all([chrome.storage.sync.get(null), getPlayReadyDevices()]);
  reflecting = true;
  const devices = validDevices(stored, 'WVD');
  const remotes = validDevices(stored, 'REMOTE');
  fill(wvdSelect, devices, stored.selected, devices.length ? 'Select a Widevine device' : 'No Widevine device loaded');
  fill(remoteSelect, remotes, stored.selected_remote_cdm, remotes.length ? 'Select a Remote CDM' : 'No Remote CDM loaded');
  enabledBox.checked = stored.enabled === true && stored.playready_enabled !== true;
  $('drmRemoveWvd').disabled = !wvdSelect.value;
  $('drmRemoveRemote').disabled = !remoteSelect.value;
  const active = stored.playready_enabled === true ? null : activeDevice(stored);
  $('drmReady').textContent = active
    ? `Active: ${active.kind === 'REMOTE' ? 'Remote CDM' : 'local Widevine device'} — ${active.name}`
    : 'License interception is inactive. Load and select a device, then enable interception.';
  $('drmReady').classList.toggle('ready', !!active);
  $('proxy_event').checked = stored.proxy_mode !== 'property';
  $('proxy_property').checked = stored.proxy_mode === 'property';
  $('proxy_property').disabled = stored.device_type === 'REMOTE';
  $('cert_when').checked = stored.server_cert === true;
  $('cert_never').checked = stored.server_cert !== true;
  const prdNames = playReadyStore.devices.map(device => device.name);
  fill(prdSelect, prdNames, playReadyStore.selected, prdNames.length ? 'Select a PlayReady device' : 'No PlayReady device loaded');
  prdEnabled.checked = stored.playready_enabled === true;
  $('playReadyRemove').disabled = !prdSelect.value;
  $('playReadyTest').disabled = !prdSelect.value;
  const activePrd = await activePlayReadyDevice(playReadyStore);
  const ready = prdEnabled.checked && !!activePrd;
  $('playReadyReady').textContent = ready ? `Active: ${activePrd.name}` : 'PlayReady is inactive. Load and select a PRD file, then enable interception.';
  $('playReadyReady').classList.toggle('ready', ready);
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
  await chrome.storage.sync.set(enabledBox.checked ? { enabled: true, playready_enabled: false } : { enabled: false });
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
async function runPlayReady(action) {
  try {
    prdStatus.textContent = '';
    prdStatus.classList.remove('error');
    await action();
    await reflect();
  } catch (error) {
    prdStatus.textContent = error.message || String(error);
    prdStatus.classList.add('error');
    await reflect();
  }
}

$('playReadyImport').addEventListener('click', () => prdFile.click());
prdFile.addEventListener('change', () => runPlayReady(async () => {
  try {
    const name = await importPrd(prdFile.files[0]);
    prdStatus.textContent = `PlayReady device loaded: ${name}. Reload the player page.`;
  } finally { prdFile.value = ''; }
}));
prdSelect.addEventListener('change', () => runPlayReady(async () => {
  if (prdSelect.value) {
    await selectPrd(prdSelect.value);
    prdStatus.textContent = 'PlayReady device selected. Reload the player page.';
  }
}));
prdEnabled.addEventListener('change', () => runPlayReady(async () => {
  if (reflecting) return;
  await setPlayReadyEnabled(prdEnabled.checked);
  prdStatus.textContent = 'DRM engine changed. Reload the player page.';
}));
$('playReadyTest').addEventListener('click', async () => {
  prdStatus.textContent = 'Testing local PRD and challenge generator…';
  prdStatus.classList.remove('error');
  const button = $('playReadyTest');
  button.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: 'MANIFESTO_PR_TEST_DEVICE' });
    const labels = { selection: 'No PRD selected', device: 'Invalid PRD structure', initialization: 'PRD cryptographic initialization failed', challenge: 'Challenge generation failed', runtime: 'PlayReady runtime unavailable' };
    prdStatus.textContent = result?.ok ? `PRD v${result.version}: challenge generator passed the offline test.` : (labels[result?.stage] || 'Unable to test the PRD.');
    prdStatus.classList.toggle('error', !result?.ok);
  } catch {
    prdStatus.textContent = 'Unable to contact the PlayReady runtime.';
    prdStatus.classList.add('error');
  } finally { button.disabled = !prdSelect.value; }
});$('playReadyRemove').addEventListener('click', () => runPlayReady(async () => {
  await removePrd(prdSelect.value);
  prdStatus.textContent = 'PlayReady device removed.';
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
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' || (area === 'local' && PLAYREADY_DEVICE_STORE in changes)) reflect().catch((error) => report(error.message, true));
});
reflect().catch((error) => report(error.message, true));
