import { initWorkSection } from './sections/WorkSection.js';
import { initPianoSection } from './sections/PianoSection.js';
import { initProductionsSection } from './sections/ProductionsSection.js';
import { initBooksSection } from './sections/BooksSection.js';

function initScrollCue() {
  const scrollButton = document.querySelector('.scroll-arrow');
  const content = document.querySelector('.content-container');
  if (!scrollButton || !content) return;

  scrollButton.addEventListener('click', () => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    content.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  });
}

export function initApp() {
  initScrollCue();

  // Initialize all sections
  initWorkSection();
  initPianoSection();
  initProductionsSection();
  initBooksSection();
}
