import { DEFAULTS, DATA_KEYS, INTERNAL_KEYS } from './defaults.js';

export const getAll = () => chrome.storage.local.get(null);
export const setValues = (obj) => chrome.storage.local.set(obj);

/** Settings with defaults filled in; detected URLs and internal keys left out. */
export function withDefaults(stored) {
  const s = { ...DEFAULTS };
  for (const [k, v] of Object.entries(stored || {})) {
    if (!DATA_KEYS.includes(k) && !INTERNAL_KEYS.includes(k)) s[k] = v;
  }
  return s;
}
