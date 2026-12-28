// Persistent key bank and history, integrated into Options.
import { renderKeyEntry, normalizeType, manifests, searchText, exportKeyEntries } from './keys-render.js';
import { isDrmRecord, savedDrmRecords } from './core/drm-records.js';

const $ = (id) => document.getElementById(id);
const bank = $('key-container');
const hint = $('bankHint');
const defaultHint = hint.textContent;
let entries = [];
let typeFilter = 'all';
let drmFilter = 'all';
let loadId = 0;

function render() {
  const openEntries = new Set([...bank.querySelectorAll('.key-item.open')].map(item => item.dataset.pssh));
  const scrollTop = bank.scrollTop;
  const query = $('bankSearch').value.trim().toLowerCase();
  const shown = entries.filter(entry => {
    const types = manifests(entry).map(item => normalizeType(item.type));
    const system = String(entry.type || '').toLowerCase();
    return (drmFilter === 'all' || system === drmFilter) &&
      (typeFilter === 'all' || types.includes(typeFilter) || (!types.length && typeFilter === 'OTHER')) &&
      (!query || searchText(entry).includes(query));
  });

  $('bankCount').textContent = query || typeFilter !== 'all' || drmFilter !== 'all' ? `${shown.length} of ${entries.length}` : `${entries.length} saved`;
  $('bankExport').disabled = !entries.length;
  $('bankClear').disabled = !entries.length;
  bank.replaceChildren();
  if (!shown.length) {
    const empty = document.createElement('div');
    empty.className = 'bank-empty';
    empty.textContent = entries.length ? 'No entries match your search' : 'No keys saved yet';
    bank.append(empty);
    return;
  }

  for (const entry of shown) {
    const item = renderKeyEntry(entry, {}, removeEntry, { includeCommand: false });
    if (openEntries.has(item.dataset.pssh)) {
      item.classList.add('open');
      item.querySelector('.key-head')?.setAttribute('aria-expanded', 'true');
    }
    bank.append(item);
  }
  bank.scrollTop = scrollTop;
}

function report(error) {
  hint.textContent = error ? error.message || String(error) : defaultHint;
  hint.classList.toggle('error', Boolean(error));
}

async function loadKeys() {
  const requestId = ++loadId;
  try {
    const stored = await chrome.storage.local.get(null);
    if (requestId !== loadId) return;
    entries = savedDrmRecords(stored);
    render();
    report();
  } catch (error) {
    if (requestId === loadId) report(error);
  }
}

async function removeEntry(pssh) {
  if (!pssh || !window.confirm('Delete this saved entry?')) return;
  try { await chrome.storage.local.remove(pssh); }
  catch (error) { report(error); }
}

$('bankSearch').addEventListener('input', render);
$('bankDrmType').addEventListener('change', event => {
  drmFilter = event.target.value;
  render();
});
$('bankTypeFilter').addEventListener('click', event => {
  const button = event.target.closest('.bank-type');
  if (!button) return;
  typeFilter = button.dataset.type;
  for (const item of $('bankTypeFilter').querySelectorAll('.bank-type')) {
    item.setAttribute('aria-pressed', String(item === button));
  }
  render();
});
$('bankExport').addEventListener('click', () => exportKeyEntries(entries));
$('bankClear').addEventListener('click', async () => {
  if (!entries.length || !window.confirm(`Delete all ${entries.length} saved entries?`)) return;
  try { await chrome.storage.local.remove(entries.map(entry => entry.pssh_data)); }
  catch (error) { report(error); }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && Object.values(changes).some(change => isDrmRecord(change.oldValue) || isDrmRecord(change.newValue))) {
    loadKeys();
  }
});
loadKeys();
