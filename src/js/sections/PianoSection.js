import { Pagination } from '../components/Pagination.js';
import pianoTracks from '../../data/piano-tracks.json';

const EXTERNAL_ICON = `<svg class="piano-external-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.25 4.25h6.5v6.5"/><path d="M4.25 11.75 11.75 4.25"/></svg>`;

export function initPianoSection() {
  const container = document.getElementById('piano-grid');
  const prevBtn = document.getElementById('piano-prev-btn');
  const nextBtn = document.getElementById('piano-next-btn');
  const pageInfo = document.getElementById('piano-page-info');

  if (!container) return;

  new Pagination({
    data: pianoTracks,
    itemsPerPage: 2,
    container,
    prevBtn,
    nextBtn,
    pageInfo,
    renderItem: (track) => {
      const item = document.createElement('a');
      item.href = track.url;
      item.target = '_blank';
      item.rel = 'noopener noreferrer';
      item.className = 'music-item';

      const metaText = track.subtitle || 'YouTube recording';

      item.innerHTML = `
        <div class="music-item-top">
          <span class="music-item-title">${track.title}</span>
          ${EXTERNAL_ICON}
        </div>
        <div class="music-item-meta">${metaText}</div>
      `;

      item.addEventListener('click', () => {
        window.yngTrack?.('piano_click', { title: track.title });
      });

      return item;
    },
  });
}
