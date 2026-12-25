// Main entry point
import './styles/main.css';
import { initApp } from './js/app.js';

// Unregister legacy service workers to prevent stale cache responses
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    registrations.forEach((registration) => registration.unregister());
  }).catch(() => {});
}

function readStoredFluidPause() {
  try {
    const raw = window.sessionStorage.getItem('yngFluidPaused');
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
  } catch (_) {}
  return null;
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

function initFluidToggle() {
  const btn = document.getElementById('fluid-toggle-btn');
  if (!btn) return { sync() {}, getPendingDesired: () => null };

  const labelEl = btn.querySelector('[data-fluid-label]');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let pendingDesired = null;

  const sync = (paused) => {
    const isPaused = Boolean(paused);
    btn.dataset.paused = String(isPaused);
    if (labelEl) {
      labelEl.textContent = isPaused ? 'Play motion' : 'Pause motion';
    }
  };

  const stored = readStoredFluidPause();
  sync(stored !== null ? stored : reducedMotion.matches);

  window.addEventListener('yng:fluid-state', (event) => {
    if (event?.detail && typeof event.detail.paused === 'boolean') {
      sync(event.detail.paused);
    }
  });

  btn.addEventListener('click', () => {
    const controller = window.__yngFluid;
    if (controller && typeof controller.toggle === 'function') {
      controller.toggle();
      const paused = typeof controller.isPaused === 'function'
        ? controller.isPaused()
        : btn.dataset.paused !== 'true';
      sync(paused);
      window.yngTrack?.('fluid_toggle', { paused });
      return;
    }

    const nextPaused = btn.dataset.paused !== 'true';
    pendingDesired = nextPaused;
    try {
      window.sessionStorage.setItem('yngFluidPaused', nextPaused ? '1' : '0');
    } catch (_) {}
    sync(nextPaused);
    window.dispatchEvent(new CustomEvent('yng:fluid-toggle'));
    window.yngTrack?.('fluid_toggle', { paused: nextPaused });
  });

  return {
    sync,
    getPendingDesired: () => pendingDesired,
  };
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
  const fluidToggle = initFluidToggle();

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      import('./js/webgl/FluidSimulation.js')
        .then(({ initFluidSimulation }) => {
          const controller = initFluidSimulation();
          if (!controller) return;

          const pending = fluidToggle.getPendingDesired();
          if (pending !== null && typeof controller.isPaused === 'function') {
            if (pending && !controller.isPaused() && typeof controller.pause === 'function') {
              controller.pause();
            } else if (!pending && controller.isPaused() && typeof controller.resume === 'function') {
              controller.resume();
            }
          }

          if (typeof controller.isPaused === 'function') {
            fluidToggle.sync(controller.isPaused());
          }
        })
        .catch(() => {
          document.documentElement.classList.add('no-fluid');
        });
    });
  });

  schedulePrivateAnalytics();
});
