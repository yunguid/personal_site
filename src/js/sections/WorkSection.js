import workExperience from '../../data/work-experience.json';

const EXTERNAL_ICON = `<svg class="external-icon" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.25 4.25h6.5v6.5"/><path d="M4.25 11.75 11.75 4.25"/></svg>`;

export function initWorkSection() {
  const container = document.getElementById('work-container');
  if (!container) return;

  const fragment = document.createDocumentFragment();

  workExperience.forEach((job) => {
    const item = document.createElement('article');
    item.className = 'resume-item';

    const companyMarkup = job.url
      ? `<a href="${job.url}" target="_blank" rel="noopener noreferrer" class="link resume-company-link"><span>${job.company}</span>${EXTERNAL_ICON}</a>`
      : `<span class="resume-company-plain">${job.company}</span>`;

    item.innerHTML = `
      <h3 class="resume-role">${job.role} – ${companyMarkup}</h3>
      <div class="resume-date tabular-nums">${job.dates}</div>
      <p class="resume-desc">${job.description}</p>
    `;

    fragment.appendChild(item);
  });

  container.appendChild(fragment);
}
