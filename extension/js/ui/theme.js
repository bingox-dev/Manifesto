import { icon } from './icons.js';

const storageKey = 'manifesto.ui.theme';
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const themeButton = document.getElementById('themeToggle');

function preference() {
  const saved = localStorage.getItem(storageKey);
  return saved === 'light' || saved === 'dark' ? saved : (systemTheme.matches ? 'dark' : 'light');
}

function applyTheme() {
  const theme = preference();
  document.documentElement.dataset.theme = theme;
  if (themeButton) {
    const next = theme === 'dark' ? 'light' : 'dark';
    const title = `Switch to ${next} theme`;
    themeButton.replaceChildren(icon(theme === 'dark' ? 'sun' : 'moon', 17, 1.8));
    themeButton.setAttribute('aria-label', title);
    themeButton.title = title;
    themeButton.setAttribute('aria-pressed', String(theme === 'dark'));
  }
}

if (themeButton) {
  themeButton.addEventListener('click', () => {
    localStorage.setItem(storageKey, preference() === 'dark' ? 'light' : 'dark');
    applyTheme();
  });
}

window.addEventListener('storage', event => {
  if (event.key === storageKey || event.key === null) applyTheme();
});
systemTheme.addEventListener('change', applyTheme);
applyTheme();
