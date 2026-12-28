const DRM_LISTS = { WVD: 'devices', REMOTE: 'remote_cdms' };
const DRM_SELECTED = { WVD: 'selected', REMOTE: 'selected_remote_cdm' };

export function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

export async function importWvd(file) {
  if (!file || !/\.wvd$/i.test(file.name)) throw new Error('Choose a .wvd device file.');
  if (!file.size || file.size > 16 * 1024 * 1024) throw new Error('The WVD file is empty or larger than 16 MB.');
  const name = file.name.replace(/\.wvd$/i, '').trim();
  if (!name) throw new Error('The WVD file must have a name.');
  const data = toBase64(await file.arrayBuffer());
  const stored = await chrome.storage.sync.get('devices');
  const devices = [...new Set([...(stored.devices || []).filter((item) => item !== name), name])];
  await chrome.storage.sync.set({ [name]: data, devices, selected: name, device_type: 'WVD', enabled: true, playready_enabled: false });
  return name;
}

export async function importRemote(file) {
  if (!file) throw new Error('Choose a Remote CDM JSON file.');
  const cdm = JSON.parse(await file.text());
  const url = new URL(cdm.host);
  if (!['http:', 'https:'].includes(url.protocol) || !cdm.secret || !cdm.device_name) {
    throw new Error('The JSON must contain an HTTP(S) host, secret and device_name.');
  }
  const name = `${cdm.device_name} (L${cdm.security_level}/${cdm.system_id}) @ ${url.hostname}`;
  const stored = await chrome.storage.sync.get('remote_cdms');
  const remoteCdms = [...new Set([...(stored.remote_cdms || []).filter((item) => item !== name), name])];
  await chrome.storage.sync.set({ [name]: cdm, remote_cdms: remoteCdms, selected_remote_cdm: name, device_type: 'REMOTE', enabled: true, playready_enabled: false });
  return name;
}

export async function selectDevice(kind, name) {
  if (!DRM_LISTS[kind]) throw new Error('Unknown device type.');
  const listKey = DRM_LISTS[kind];
  const stored = await chrome.storage.sync.get([listKey, name]);
  if (!name || !stored[listKey]?.includes(name) || !stored[name]) throw new Error('Select a loaded device first.');
  await chrome.storage.sync.set({ [DRM_SELECTED[kind]]: name, device_type: kind, enabled: true, playready_enabled: false });
}

export async function removeDevice(kind, name) {
  const listKey = DRM_LISTS[kind];
  const selectedKey = DRM_SELECTED[kind];
  if (!listKey || !name) return;
  const stored = await chrome.storage.sync.get([listKey, selectedKey]);
  const next = (stored[listKey] || []).filter((item) => item !== name);
  const patch = { [listKey]: next };
  if (stored[selectedKey] === name) patch[selectedKey] = next[0] || '';
  await chrome.storage.sync.set(patch);
  await chrome.storage.sync.remove(name);
}

export function validDevices(stored, kind) {
  const list = stored[DRM_LISTS[kind]];
  return Array.isArray(list) ? list.filter((name) => typeof name === 'string' && stored[name]) : [];
}

export function activeDevice(stored) {
  const kind = stored.device_type === 'REMOTE' ? 'REMOTE' : 'WVD';
  const name = stored[DRM_SELECTED[kind]];
  return stored.enabled === true && validDevices(stored, kind).includes(name) ? { kind, name } : null;
}
