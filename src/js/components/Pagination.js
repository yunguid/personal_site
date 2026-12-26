/**
 * A list that shows some of its items at a time. All its pages are there from the start and lie on top of each other
 * (.sheet in cards.css). So the list always has the height of the tallest one, and nothing moves when a page is turned.
 */
export class Pagination {
  constructor({ data, itemsPerPage, container, renderItem, prevBtn, nextBtn, pageInfo, onPageChange }) {
    this.sheets = Array.from({ length: Math.ceil(data.length / itemsPerPage) }, (_, page) => {
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      const start = page * itemsPerPage;
      for (let i = start; i < start + itemsPerPage; i += 1) {
        // The last page is filled up with empty places, so its cards keep the size of the others.
        sheet.append(i < data.length ? renderItem(data[i], i) : document.createElement('div'));
      }
      return sheet;
    });
    Object.assign(this, { page: 0, prevBtn, nextBtn, pageInfo, onPageChange });
    container.replaceChildren(...this.sheets);
    prevBtn.addEventListener('click', () => this.turn(-1));
    nextBtn.addEventListener('click', () => this.turn(1));
    this.show();
  }

  turn(by) {
    const pressed = document.activeElement;
    this.page += by;
    this.show();
    // At the first and the last page, one of the two buttons rests. The other one takes over the focus of the keyboard.
    if (pressed === this.prevBtn && pressed.disabled) this.nextBtn.focus();
    if (pressed === this.nextBtn && pressed.disabled) this.prevBtn.focus();
    this.onPageChange?.();
  }

  show() {
    this.sheets.forEach((sheet, page) => sheet.classList.toggle('is-open', page === this.page));
    this.pageInfo.textContent = `${this.page + 1} / ${this.sheets.length}`;
    this.prevBtn.disabled = this.page === 0;
    this.nextBtn.disabled = this.page === this.sheets.length - 1;
  }
}
