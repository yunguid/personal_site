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
  const named = () => links.findIndex((link) => link.hash === window.location.hash);
  let asked = named();
  let clicked = false;
  let marked = -1;

  const update = () => {
    // A section counts once its title is within 160 px of the top. The last ones never get there, so over the
    // last 200 px of scrolling this line moves down to the bottom of the window.
    const rest = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
    const line = 160 + Math.max(0, 1 - rest / 200) * (window.innerHeight - 160);
    const tops = sections.map((section) => section.getBoundingClientRect().top);
    // The section asked for wins over the position: at once after a click, and after Back or on arrival if it is in view.
    const wins = asked >= 0 && window.scrollY >= 1 && (clicked || (tops[asked] > -1 && tops[asked] <= line));
    const next = wins ? asked : tops.filter((top) => top <= line).length - 1;
    if (next === marked) return;
    links[marked]?.removeAttribute('aria-current');
    links[next]?.setAttribute('aria-current', 'true');
    marked = next;
  };
  const ask = (index, byClick) => {
    asked = index;
    clicked = byClick;
    update();
  };

  links.forEach((link, i) => link.addEventListener('click', (event) => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey) ask(i, true);
  }));
  window.addEventListener('hashchange', () => { if (!clicked || asked !== named()) ask(named(), false); });
  // The visitor moves on: from here only the position counts.
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
    window.addEventListener(type, () => { asked = -1; clicked = false; }, { passive: true });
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
