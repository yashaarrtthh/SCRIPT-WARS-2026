/* SCRIPT WARS 2026 — Unified Top Navigation Bar
 * Mount with: <div id="sw-nav" data-challenge="1"></div>
 * Use data-challenge="home" on root index.html.
 */
(function initSwNav() {
  const mount = document.getElementById('sw-nav');
  if (!mount) return;

  const active = mount.dataset.challenge || 'home';
  const base = active === 'home' ? './' : '../';

  const items = [
    { id: 'home', label: 'Dashboard', href: `${base}index.html`, pts: '' },
    { id: '5', label: 'GateCraft', href: `${base}challenge-5/index.html`, pts: '400' },
    { id: '4', label: 'LogStream', href: `${base}challenge-4/index.html`, pts: '200' },
    { id: '3', label: 'PortalTab', href: `${base}challenge-3/index.html`, pts: '200' },
    { id: '1', label: 'CadenceLock', href: `${base}challenge-1/index.html`, pts: '100' },
    { id: '2', label: 'PixelReplay', href: `${base}challenge-2/index.html`, pts: '100' },
  ];

  const nav = document.createElement('nav');
  nav.className = 'sw-nav';
  nav.setAttribute('aria-label', 'Script Wars 2026 Navigation');

  const brand = document.createElement('a');
  brand.className = 'sw-nav__brand';
  brand.href = `${base}index.html`;

  const mark = document.createElement('span');
  mark.className = 'sw-nav__mark';
  mark.textContent = 'SW';

  const brandText = document.createElement('span');
  brandText.textContent = 'Script Wars 2026';

  brand.append(mark, brandText);

  const links = document.createElement('div');
  links.className = 'sw-nav__links';

  for (const item of items) {
    const a = document.createElement('a');
    a.className = 'sw-nav__link' + (active === item.id ? ' is-active' : '');
    a.href = item.href;
    if (active === item.id) a.setAttribute('aria-current', 'page');

    const lbl = document.createElement('span');
    lbl.textContent = item.label;
    a.appendChild(lbl);

    if (item.pts) {
      const pts = document.createElement('span');
      pts.className = 'sw-nav__pts';
      pts.textContent = item.pts;
      a.appendChild(pts);
    }

    links.appendChild(a);
  }

  const meta = document.createElement('div');
  meta.className = 'sw-nav__meta';
  const dot = document.createElement('span');
  dot.className = 'sw-nav__dot';
  dot.setAttribute('aria-hidden', 'true');
  const txt = document.createElement('span');
  txt.textContent = '1000 PTS SUITE';
  meta.append(dot, txt);

  nav.append(brand, links, meta);
  mount.replaceWith(nav);
})();
