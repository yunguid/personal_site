// Main entry point
import './styles/main.css';
import { initApp } from './js/app.js';

// Unregister legacy service workers to prevent stale cache responses
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    registrations.forEach((registration) => registration.unregister());
  }).catch(() => {});
}

function initScrollArrow() {
  const arrow = document.getElementById('scroll-arrow');
  if (!arrow) return;

  const update = () => {
    const scrolled = window.scrollY > 48;
    arrow.classList.toggle('is-scrolled', scrolled);
    if (scrolled) {
      arrow.tabIndex = -1;
      arrow.setAttribute('aria-hidden', 'true');
    } else {
      arrow.removeAttribute('tabindex');
      arrow.removeAttribute('aria-hidden');
    }
  };

  update();
  window.addEventListener('scroll', update, { passive: true });
}

/** Mark in the index the section that is being read. Nothing is marked on the opening. */
function initSiteIndex() {
  const links = [...document.querySelectorAll('.site-index a[href^="#"]')];
  const sections = links.map((link) => document.querySelector(link.hash));
  let chosen = -1;
  let marked = -1;

  const update = () => {
    // A section counts once its title is near the top. The last screen has no more to scroll, so there the line moves down.
    const rest = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
    const line = Math.max(160, window.innerHeight - rest);
    const next = chosen < 0 ? sections.findLastIndex((section) => section.getBoundingClientRect().top <= line) : chosen;
    if (next === marked) return;
    links[marked]?.removeAttribute('aria-current');
    links[next]?.setAttribute('aria-current', 'true');
    marked = next;
  };

  // A chosen section stays marked until the visitor scrolls on.
  links.forEach((link, i) => link.addEventListener('click', () => { chosen = i; update(); }));
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
    window.addEventListener(type, () => { chosen = -1; }, { passive: true });
  }

  update();
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update, { passive: true });
}

function schedulePrivateAnalytics() {
  const loadTracker = () => {
    import('./js/analytics/tracker.js')
      .then((m) => m.initAnalytics?.())
      .catch(() => {});
  };

  const deferAfterLoad = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(loadTracker, { timeout: 2500 });
    } else {
      window.setTimeout(loadTracker, 1200);
    }
  };

  if (document.readyState === 'complete') {
    deferAfterLoad();
  } else {
    window.addEventListener('load', deferAfterLoad, { once: true });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initApp();
  initScrollArrow();
  initSiteIndex();

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      import('./js/webgl/FluidSimulation.js')
        .then(({ initFluidSimulation }) => initFluidSimulation())
        .catch(() => {
          document.documentElement.classList.add('no-fluid');
        });
    });
  });

  schedulePrivateAnalytics();
});
