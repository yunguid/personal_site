import { initWorkSection } from './sections/WorkSection.js';
import { initPianoSection } from './sections/PianoSection.js';
import { initProductionsSection } from './sections/ProductionsSection.js';

export function initApp() {
  initWorkSection();
  initPianoSection();
  initProductionsSection();
}
