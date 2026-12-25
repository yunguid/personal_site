// Main entry point
import './styles/main.css';
import { initFluidSimulation } from './js/webgl/FluidSimulation.js';
import { initApp } from './js/app.js';

// Unregister old service workers and clear stale site-cache-* entries
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations()
    .then((registrations) => Promise.all(
      registrations.map((registration) => registration.unregister().catch(() => false))
    ))
    .then(() => {
      if (!('caches' in window)) return;
      return window.caches.keys().then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('site-cache-'))
          .map((key) => window.caches.delete(key))
      ));
    })
    .catch(() => {});
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  initApp();
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      initFluidSimulation();
    });
  });
});
