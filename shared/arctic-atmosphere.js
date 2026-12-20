(() => {
  const worldSelectors = [
    ['home', '.mc-page'],
    ['cadence', '.cl-page'],
    ['pixel', '.pr-page'],
    ['portal', '.pt-page'],
    ['logstream', '.ls-app'],
    ['gatecraft', '.gc-app'],
  ];
  const world = worldSelectors.find(([, selector]) => document.querySelector(selector))?.[0];
  if (!world || document.querySelector('.arctic-atmosphere')) return;

  const atmosphere = document.createElement('div');
  atmosphere.className = 'arctic-atmosphere';
  atmosphere.dataset.world = world;
  atmosphere.setAttribute('aria-hidden', 'true');

  const veil = document.createElement('div');
  veil.className = 'arctic-atmosphere__aurora arctic-atmosphere__aurora--veil';

  const ribbon = document.createElement('div');
  ribbon.className = 'arctic-atmosphere__aurora arctic-atmosphere__aurora--ribbon';

  const frost = document.createElement('div');
  frost.className = 'arctic-atmosphere__frost';

  const flakes = document.createElement('div');
  flakes.className = 'arctic-atmosphere__flakes';

  const holiday = document.createElement('div');

  const detail = document.createElement('div');
  detail.className = `arctic-atmosphere__detail arctic-atmosphere__detail--${world}`;

  const detailArt = {
    cadence: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 64">
      <path d="M2 60q20-6 44 0" fill="none" stroke="#eaf7ff" stroke-opacity=".7" stroke-width="2"/>
      <path d="m22 3 2 5 5 .4-3.8 3.2 1.4 5.2-4.6-2.9-4.6 2.9 1.4-5.2L15 8.4l5-.4z" fill="#e8c879"/>
      <path d="m24 13-9 13h5L11 38h7L7 54h34L30 38h7l-9-12h5z" fill="#176c50" stroke="#76ddf5" stroke-opacity=".7" stroke-width="1"/>
      <path d="M21 54h6v8h-6" fill="#738f8b"/>
      <path d="M18 22h12m-16 11h20m-23 12h26" stroke="#eaf7ff" stroke-opacity=".8" stroke-width="1.5"/>
      <circle cx="18" cy="29" r="1.5" fill="#e8c879"/><circle cx="29" cy="40" r="1.5" fill="#963e49"/>
      <rect x="34" y="46" width="12" height="12" rx="1" fill="#963e49"/><path d="M38 46h4v12h-4m-4-7h12v3H34" fill="#e8c879"/>
    </svg>`,
    portal: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 64">
      <path d="M2 60q22-7 44 0" fill="none" stroke="#eaf7ff" stroke-opacity=".7" stroke-width="2"/>
      <circle cx="24" cy="43" r="13" fill="#eaf7ff" fill-opacity=".72" stroke="#76ddf5" stroke-opacity=".65"/>
      <circle cx="24" cy="24" r="9" fill="#eaf7ff" fill-opacity=".84" stroke="#76ddf5" stroke-opacity=".75"/>
      <path d="M14 17h20l-3-7H18z" fill="#176c50"/><path d="M16 14h16" stroke="#e8c879" stroke-width="1.5"/>
      <circle cx="21" cy="23" r="1" fill="#07111c"/><circle cx="27" cy="23" r="1" fill="#07111c"/>
      <path d="M20 28q4 3 8 0" fill="none" stroke="#963e49" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M13 37q11 6 22 0l-2 5q-9 5-18 0z" fill="#963e49"/>
      <circle cx="24" cy="43" r="1.2" fill="#07111c"/><circle cx="24" cy="48" r="1.2" fill="#07111c"/>
      <circle cx="34" cy="48" r="2.2" fill="#76ddf5" fill-opacity=".8"/><circle cx="34" cy="48" r="4" fill="none" stroke="#76ddf5" stroke-opacity=".42"/>
    </svg>`,
  };
  const detailIllustration = detailArt[world];
  if (detailIllustration) {
    detail.style.setProperty('--arctic-detail-art', `url("data:image/svg+xml,${encodeURIComponent(detailIllustration)}")`);
  }

  const holidayArt = {
    home: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 64">
      <path d="M2 61q22-7 44 0" fill="none" stroke="#eaf7ff" stroke-opacity=".65" stroke-width="2"/>
      <path d="m24 7-9 13h5L11 33h7L7 51h34L30 33h7l-9-13h5z" fill="#176c50" stroke="#76ddf5" stroke-opacity=".6"/>
      <path d="M21 51h6v10h-6" fill="#738f8b"/>
      <path d="M16 24q8 5 16 0M13 37q11 6 22 0M10 46q14 6 28 0" fill="none" stroke="#eaf7ff" stroke-opacity=".75" stroke-width="1.5"/>
      <circle cx="18" cy="27" r="1.5" fill="#e8c879"/><circle cx="30" cy="38" r="1.5" fill="#963e49"/>
      <circle cx="19" cy="47" r="1.5" fill="#76ddf5"/><path d="m24 1 1.4 3.2 3.4.3-2.6 2.1 1 3.3-3.2-1.9-3 1.9 1-3.3-2.7-2.1 3.5-.3z" fill="#e8c879"/>
      <path d="M35 49h10v11H35z" fill="#963e49"/><path d="M38 49h4v11h-4m-3-7h10v3H35" fill="#e8c879"/>
    </svg>`,
    cadence: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 24">
      <path d="M2 19Q36 1 70 19" fill="none" stroke="#e8c879" stroke-opacity=".65" stroke-width="1"/>
      <circle cx="11" cy="15" r="2" fill="#e8c879"/><circle cx="25" cy="8" r="2" fill="#eaf7ff"/>
      <circle cx="39" cy="8" r="2" fill="#963e49"/><circle cx="53" cy="13" r="2" fill="#e8c879"/>
      <path d="m64 2 1.2 3 3.2.2-2.5 2 1 3-2.9-1.8-2.8 1.8.9-3-2.4-2 3.2-.2z" fill="#e8c879"/>
    </svg>`,
    pixel: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 68 78">
      <path d="M8 67q24-8 52 0" fill="none" stroke="#eaf7ff" stroke-opacity=".65" stroke-width="2"/>
      <path d="M13 21 20 6l4 10 5-12 5 14 10-5-3 13q7 8 4 22H19q-8-11-3-27z" fill="#9d3542"/>
      <path d="m20 23 6 3 6-4 9 7-2 14H20z" fill="#e8c879"/>
      <path d="M21 36q11 6 22 0v15H20z" fill="#9d3542"/><path d="M20 46h23v5H20z" fill="#e8c879"/>
      <path d="M21 28q11-9 22 0l-2 15q-9 12-18 0z" fill="#eaf7ff"/>
      <circle cx="28" cy="30" r="1" fill="#26353b"/><circle cx="36" cy="30" r="1" fill="#26353b"/>
      <path d="M27 37q5 4 10 0" fill="none" stroke="#a8c6ce" stroke-width="1.5" stroke-linecap="round"/>
      <path d="M48 50h14v14H48z" fill="#176c50"/><path d="M53 50h4v14h-4m-5-9h14v4H48" fill="#e8c879"/>
      <path d="M55 50c-5-5-7 1-2 3m2-3c5-5 7 1 2 3" fill="none" stroke="#e8c879" stroke-width="1.5"/>
      <path d="m8 46 7-10 7 10h-4l5 8H5l5-8z" fill="#176c50" stroke="#76ddf5" stroke-opacity=".7" stroke-width=".8"/>
      <path d="m15 34 1.3 2.4 2.6.2-2 1.7.7 2.5-2.3-1.4-2.3 1.4.7-2.5-2-1.7 2.6-.2z" fill="#e8c879"/>
      <circle cx="12" cy="46" r="1" fill="#e8c879"/><circle cx="17" cy="50" r="1" fill="#963e49"/>
      <circle cx="10" cy="49" r="1.5" fill="#76ddf5"/><path d="m57 28 1.2 3 3.1.2-2.4 2 1 3-2.9-1.8-2.8 1.8.9-3-2.4-2 3.2-.2z" fill="#e8c879"/>
    </svg>`,
    portal: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 190 58">
      <g fill="#07111c" stroke="#76ddf5" stroke-opacity=".55" stroke-width="1">
        <path d="M13 36h17l5-8 3 1-3 8h10l4-7 3 1-2 7h8l4-6 3 1-2 6h7v4H13z"/>
        <path d="M18 35 14 29l2-1 5 7m10 0 2-8 2 1-1 8m21-1 1-7 2 1 1 6" fill="none"/>
        <path d="M77 36h16l4-8 3 1-2 8h10l5-7 2 1-3 7h8l4-6 3 1-2 6h7v4H77z"/>
        <path d="M82 35 78 29l2-1 5 7m10 0 2-8 2 1-1 8m21-1 1-7 2 1 1 6" fill="none"/>
        <path d="M139 34q4-8 14-7l10 4 12 1 8 8-3 4h-37l-7-3z" fill="#07111c"/>
        <path d="M145 42a4 4 0 1 0 8 0m17 0a4 4 0 1 0 8 0" fill="none"/>
      </g>
      <path d="M152 31q7-12 15-2l-5 3m0-3 2-7m1 7 7-5m-19 9 7 2" fill="none" stroke="#e8c879" stroke-width="1.2"/>
      <circle cx="57" cy="17" r="1.5" fill="#e8c879"/><circle cx="117" cy="11" r="1.2" fill="#eaf7ff"/>
      <path d="m129 20 1.3 3.2 3.4.3-2.6 2.1 1 3.3-3.1-1.8-3 1.8 1-3.3-2.7-2.1 3.5-.3z" fill="#e8c879"/>
    </svg>`,
    logstream: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 132 58">
      <path d="M3 53q39-27 79-31 22-2 47 7" fill="none" stroke="#b5d8ca" stroke-opacity=".75" stroke-width="2"/>
      <g fill="none" stroke="#2d705c" stroke-width="5" stroke-linecap="round">
        <path d="m16 44 14-15m-4 18 18-21m-4 18 19-21m-1 19 18-20m2 19 17-17m3 17 16-13"/>
      </g>
      <g fill="#e8c879" stroke="#fff4d5" stroke-width=".6">
        <circle cx="23" cy="38" r="2.2"/><circle cx="47" cy="36" r="2.2"/><circle cx="70" cy="31" r="2.2"/><circle cx="94" cy="31" r="2.2"/><circle cx="117" cy="34" r="2.2"/>
      </g>
      <circle cx="35" cy="48" r="1.5" fill="#76ddf5"/><circle cx="83" cy="43" r="1.5" fill="#963e49"/>
      <path d="m9 17 1.2 3 3.2.2-2.5 2 1 3-2.9-1.8L7 25l.9-3-2.4-2 3.2-.2z" fill="#e8c879"/>
    </svg>`,
    gatecraft: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 68 58">
      <path d="M4 50q29-8 60 0" fill="none" stroke="#eaf7ff" stroke-opacity=".6" stroke-width="2"/>
      <rect x="12" y="23" width="43" height="28" rx="3" fill="#176c50" stroke="#76ddf5" stroke-opacity=".65"/>
      <path d="M29 23h9v28h-9M12 32h43v7H12" fill="#e8c879"/>
      <path d="M34 23c-12-11-17 3-5 6m5-6c12-11 17 3 5 6" fill="none" stroke="#e8c879" stroke-width="2.5"/>
      <path d="m54 8 1.4 3.5 3.7.3-2.8 2.3.9 3.7-3.2-2-3.1 2 .9-3.7-2.9-2.3 3.8-.3z" fill="#e8c879"/>
      <circle cx="9" cy="19" r="1.5" fill="#eaf7ff"/><circle cx="59" cy="24" r="1.2" fill="#76ddf5"/>
    </svg>`,
  };
  const illustration = holidayArt[world];
  if (illustration) {
    holiday.style.setProperty('--arctic-holiday-art', `url("data:image/svg+xml,${encodeURIComponent(illustration)}")`);
    holiday.className = `arctic-atmosphere__holiday arctic-atmosphere__holiday--${world}`;
  }

  atmosphere.append(veil, ribbon, frost, flakes);
  if (illustration) atmosphere.append(holiday);
  if (detailIllustration) atmosphere.append(detail);
  document.body.prepend(atmosphere);
  document.documentElement.dataset.arcticWorld = world;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const flakesForMotion = [
    { type: 'flake', x: 4, size: 9, duration: 31, delay: -12, drift: 68, depth: 'far' },
    { type: 'flake', x: 11, size: 15, duration: 25, delay: -19, drift: -92, depth: 'near' },
    { type: 'flake', x: 19, size: 8, duration: 38, delay: -7, drift: 51, depth: 'far' },
    { type: 'flake', x: 27, size: 13, duration: 29, delay: -22, drift: -72, depth: 'near' },
    { type: 'flake', x: 34, size: 7, duration: 43, delay: -31, drift: 46, depth: 'far' },
    { type: 'flake', x: 42, size: 14, duration: 27, delay: -4, drift: 85, depth: 'near' },
    { type: 'flake', x: 51, size: 9, duration: 36, delay: -24, drift: -58, depth: 'far' },
    { type: 'flake', x: 59, size: 12, duration: 30, delay: -14, drift: 74, depth: 'near' },
    { type: 'flake', x: 68, size: 8, duration: 41, delay: -28, drift: -46, depth: 'far' },
    { type: 'flake', x: 76, size: 15, duration: 26, delay: -9, drift: 92, depth: 'near' },
    { type: 'flake', x: 84, size: 8, duration: 39, delay: -34, drift: -54, depth: 'far' },
    { type: 'flake', x: 92, size: 13, duration: 28, delay: -17, drift: 78, depth: 'near' },
    { type: 'ice', x: 2, size: 0, duration: 19, delay: -10, drift: 36, depth: 'far' },
    { type: 'ice', x: 7, size: 0, duration: 23, delay: -18, drift: -25, depth: 'near' },
    { type: 'ice', x: 14, size: 0, duration: 20, delay: -4, drift: 28, depth: 'far' },
    { type: 'ice', x: 87, size: 0, duration: 22, delay: -13, drift: -34, depth: 'near' },
    { type: 'ice', x: 94, size: 0, duration: 18, delay: -7, drift: 22, depth: 'far' },
    { type: 'ice', x: 98, size: 0, duration: 24, delay: -21, drift: -29, depth: 'near' },
  ];

  function renderFlakes() {
    flakes.replaceChildren();
    if (reducedMotion.matches) return;

    for (const item of flakesForMotion) {
      const particle = document.createElement('span');
      particle.className = item.type === 'ice'
        ? 'arctic-ice'
        : `arctic-flake arctic-flake--${item.depth}`;
      particle.setAttribute('aria-hidden', 'true');
      if (item.type === 'flake') particle.textContent = '❄';
      particle.style.setProperty('--flake-x', `${item.x}%`);
      particle.style.setProperty('--flake-size', `${item.size}px`);
      particle.style.setProperty('--flake-duration', `${item.duration}s`);
      particle.style.setProperty('--flake-delay', `${item.delay}s`);
      particle.style.setProperty('--flake-drift', `${item.drift}px`);
      flakes.appendChild(particle);
    }
  }

  function updateVisibility() {
    document.body.classList.toggle('arctic-paused', document.hidden);
  }

  renderFlakes();
  updateVisibility();
  document.addEventListener('visibilitychange', updateVisibility);
  if (typeof reducedMotion.addEventListener === 'function') {
    reducedMotion.addEventListener('change', renderFlakes);
  } else {
    reducedMotion.addListener?.(renderFlakes);
  }

  if (!reducedMotion.matches && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    let pointerFrame = 0;
    let pointerX = 0;
    let pointerY = 0;

    window.addEventListener('pointermove', (event) => {
      pointerX = ((event.clientX / Math.max(1, window.innerWidth)) - 0.5) * 24;
      pointerY = ((event.clientY / Math.max(1, window.innerHeight)) - 0.5) * 12;
      if (pointerFrame) return;
      pointerFrame = window.requestAnimationFrame(() => {
        atmosphere.style.setProperty('--arctic-pointer-x', `${pointerX.toFixed(1)}px`);
        atmosphere.style.setProperty('--arctic-pointer-y', `${pointerY.toFixed(1)}px`);
        pointerFrame = 0;
      });
    }, { passive: true });
  }
})();
