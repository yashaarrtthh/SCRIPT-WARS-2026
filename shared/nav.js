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

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const cursor = document.createElement('span');
  cursor.className = 'sw-cursor';
  cursor.setAttribute('aria-hidden', 'true');
  document.body.appendChild(cursor);

  if (!reducedMotion) {
    document.body.classList.add('sw-motion-ready', 'sw-spotlight');

    const revealTargets = document.querySelectorAll(
      'main > section, main > header, main > footer, .cl-col > section, .pt-workspace > *, .pr-workspace > *, .gc-workspace > *'
    );
    if ('IntersectionObserver' in window) {
      const revealObserver = new IntersectionObserver((entries, observer) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      }, { threshold: 0.08 });
      revealTargets.forEach((target) => {
        target.classList.add('sw-reveal');
        revealObserver.observe(target);
      });
    } else {
      revealTargets.forEach((target) => target.classList.add('is-visible'));
    }

    if (finePointer) {
      let pointerX = 0;
      let pointerY = 0;
      let cursorFrame = 0;
      const moveCursor = (event) => {
        pointerX = event.clientX;
        pointerY = event.clientY;
        if (cursorFrame) return;
        cursorFrame = requestAnimationFrame(() => {
          cursor.style.left = `${pointerX}px`;
          cursor.style.top = `${pointerY}px`;
          document.body.style.setProperty('--motion-x', `${pointerX}px`);
          document.body.style.setProperty('--motion-y', `${pointerY}px`);
          cursor.classList.add('is-visible');
          cursorFrame = 0;
        });
      };
      document.addEventListener('pointermove', moveCursor, { passive: true });
      document.addEventListener('pointerleave', () => cursor.classList.remove('is-visible'));
      document.addEventListener('pointerover', (event) => {
        const target = event.target.closest('a, button, [role="button"], [data-cursor]');
        cursor.classList.toggle('is-hovering', Boolean(target));
        cursor.dataset.label = target?.dataset.cursor || (target?.matches('a') ? 'OPEN' : target ? 'USE' : '');
      });
      document.querySelectorAll('.sw-nav a, .sw-btn, [data-magnetic]').forEach((target) => {
        if (target.matches(':disabled, [aria-disabled="true"]')) return;
        target.setAttribute('data-magnetic', '');
        target.addEventListener('pointermove', (event) => {
          const bounds = target.getBoundingClientRect();
          const x = (event.clientX - bounds.left - bounds.width / 2) * 0.1;
          const y = (event.clientY - bounds.top - bounds.height / 2) * 0.1;
          target.style.setProperty('--mag-x', `${Math.max(-5, Math.min(5, x))}px`);
          target.style.setProperty('--mag-y', `${Math.max(-5, Math.min(5, y))}px`);
        });
        target.addEventListener('pointerleave', () => {
          target.style.setProperty('--mag-x', '0px');
          target.style.setProperty('--mag-y', '0px');
        });
      });
    }
  } else {
    cursor.remove();
  }
})();
