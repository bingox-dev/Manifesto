import { DEFAULTS, isSettingKey } from './defaults.js';

export const getAll = () => chrome.storage.local.get(null);
export const setValues = (obj) => chrome.storage.local.set(obj);

/** Settings with defaults filled in; detected URLs and internal keys left out. */
export function withDefaults(stored) {
  const s = { ...DEFAULTS };
  for (const [k, v] of Object.entries(stored || {})) {
    if (isSettingKey(k)) s[k] = v;
  }
  return s;
}
