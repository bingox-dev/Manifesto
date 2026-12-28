/** Recognizes saved DRM records without touching their contents or retention. */
export function isDrmRecord(value) {
  return Boolean(value && typeof value === 'object' &&
    typeof value.pssh_data === 'string' && value.pssh_data.length > 0 &&
    (Array.isArray(value.keys) || Array.isArray(value.manifests)));
}

export function savedDrmRecords(stored) {
  return Object.values(stored || {}).filter(isDrmRecord)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}
