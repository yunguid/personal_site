import { Pagination } from '../components/Pagination.js';
import booksData from '../../data/books.json';

export function initBooksSection() {
  const container = document.getElementById('books-grid');
  const prevBtn = document.getElementById('prev-btn');
  const nextBtn = document.getElementById('next-btn');
  const pageInfo = document.getElementById('page-info');

  if (!container) return;

  new Pagination({
    data: booksData,
    itemsPerPage: 6,
    container,
    prevBtn,
    nextBtn,
    pageInfo,
    renderItem: (book) => {
      const card = document.createElement('article');
      card.className = 'book-card';

      const statusLabel = book.isRead ? 'Read' : 'To read';
      const statusClass = book.isRead ? 'status-read' : 'status-toread';

      card.innerHTML = `
        <div class="book-card-body">
          <h3 class="book-title">${book.title}</h3>
          <p class="book-author">${book.author}</p>
        </div>
        <span class="book-status ${statusClass}">
          <span class="book-status-dot" aria-hidden="true"></span>
          <span>${statusLabel}</span>
        </span>
      `;
      return card;
    },
  });
}
