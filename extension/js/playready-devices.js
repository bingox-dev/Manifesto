import { toBase64 } from './drm-devices.js';
import { Device } from '../playready/jsplayready/device.js';

export const PLAYREADY_DEVICE_STORE = 'manifestoPlayReadyDevices';

export function parsePrdDevice(bytes) {
  try {
    const device = new Device(bytes);
    if (![2, 3].includes(device.version) || !device.group_certificate_len ||
        device.group_certificate?.length !== device.group_certificate_len ||
        device.encryption_key?.length !== 96 || device.signing_key?.length !== 96 ||
        (device.version === 3 && device.group_key?.length !== 96)) throw new Error('Invalid device structure');
    return device;
  } catch {
    const error = new Error('Invalid or unsupported PRD. This PlayReady implementation supports complete PRD v2 and v3 files.');
    error.code = 'PRD_INVALID';
    throw error;
  }
}

export async function getPlayReadyDevices() {
  const stored = await chrome.storage.local.get(PLAYREADY_DEVICE_STORE);
  const value = stored[PLAYREADY_DEVICE_STORE];
  return {
    devices: Array.isArray(value?.devices) ? value.devices : [],
    selected: typeof value?.selected === 'string' ? value.selected : '',
  };
}

async function saveDevices(store) {
  await chrome.storage.local.set({ [PLAYREADY_DEVICE_STORE]: store });
}

export async function activePlayReadyDevice(store = undefined) {
  const current = store || await getPlayReadyDevices();
  return current.devices.find(device => device.name === current.selected && device.data) || null;
}

export async function setPlayReadyEnabled(enabled) {
  if (enabled && !await activePlayReadyDevice()) throw new Error('Select a PlayReady device first.');
  await chrome.storage.sync.set(enabled ? { playready_enabled: true, enabled: false } : { playready_enabled: false });
}

export async function importPrd(file) {
  if (!file || !/\.prd$/i.test(file.name)) throw new Error('Choose a .prd PlayReady device file.');
  if (!file.size || file.size > 16 * 1024 * 1024) throw new Error('The PRD file is empty or larger than 16 MB.');
  const name = file.name.replace(/\.prd$/i, '').trim();
  if (!name) throw new Error('The PRD file must have a name.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  parsePrdDevice(bytes);
  const data = toBase64(bytes);
  const store = await getPlayReadyDevices();
  store.devices = [...store.devices.filter(device => device.name !== name), { name, data }];
  store.selected = name;
  await saveDevices(store);
  await setPlayReadyEnabled(true);
  return name;
}

export async function selectPrd(name) {
  const store = await getPlayReadyDevices();
  if (!store.devices.some(device => device.name === name)) throw new Error('Select a loaded PlayReady device first.');
  store.selected = name;
  await saveDevices(store);
  await setPlayReadyEnabled(true);
}

export async function removePrd(name) {
  const store = await getPlayReadyDevices();
  if (!name) return;
  store.devices = store.devices.filter(device => device.name !== name);
  if (store.selected === name) store.selected = store.devices[0]?.name || '';
  await saveDevices(store);
  if (!store.selected) await setPlayReadyEnabled(false);
}
