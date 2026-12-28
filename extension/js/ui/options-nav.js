// Native fragment links keep sections addressable from the popup and browser history.
const links = [...document.querySelectorAll('.settings-nav a')];
function reflectLocation() {
  const current = location.hash || links[0]?.hash;
  for (const link of links) {
    if (link.hash === current) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', reflectLocation);
reflectLocation();
