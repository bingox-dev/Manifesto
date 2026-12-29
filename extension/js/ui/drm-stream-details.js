import { keyLines, manifests } from '../keys-render.js';
import { normalizeKid } from '../core/manifest.js';

import { isDrmRecord } from '../core/drm-records.js';
export { isDrmRecord };

function normalizedUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

export function recordsForStream(records, stream, protection) {
  const streamUrl = normalizedUrl(stream.url);
  if (!streamUrl) return [];
  const pageUrl = normalizedUrl(stream.tabData?.url);
  const streamKids = new Set((protection.kids || []).map(normalizeKid).filter(Boolean));

  return [...records]
    .filter(isDrmRecord)
    .map(record => {
      if (!Array.isArray(record.manifests)) return null;
      const recordPage = normalizedUrl(record.url);
      const manifest = manifests(record).find(item => {
        const manifestPage = normalizedUrl(item?.pageUrl) || recordPage;
        return normalizedUrl(item?.url) === streamUrl && (!pageUrl || !manifestPage || pageUrl === manifestPage);
      });
      if (!manifest) return null;
      const keys = Array.isArray(record.keys) ? keyLines(record).filter(Boolean) : [];
      if (streamKids.size && keys.length && !keys.some(line => streamKids.has(normalizeKid(line.split(':')[0])))) {
        return null;
      }

      return { record, manifest, keys };
    })
    .filter(Boolean)
    .sort((a, b) => (b.record.timestamp || 0) - (a.record.timestamp || 0));
}

/**
 * Saved records matched by key KID alone, for streams whose manifest URL did
 * not match any record (for example players that load the manifest outside
 * the intercepted XHR/fetch paths). Newest record first.
 */
export function kidMatchedRecords(records, protection) {
  const kids = new Set((protection?.kids || []).map(normalizeKid).filter(Boolean));
  if (!kids.size) return [];
  return [...records]
    .filter(isDrmRecord)
    .map(record => {
      if (!Array.isArray(record.keys)) return null;
      const keys = keyLines(record).filter(line => {
        const kid = normalizeKid(String(line).split(':')[0]);
        return kid && kids.has(kid);
      });
      if (!keys.length) return null;
      return { record, manifest: manifests(record)[0] || null, keys };
    })
    .filter(Boolean)
    .sort((a, b) => (b.record.timestamp || 0) - (a.record.timestamp || 0));
}
