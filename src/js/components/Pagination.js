/**
 * Reusable Pagination Component
 * Eliminates duplicate pagination logic across piano, books, and productions
 */
export class Pagination {
  constructor(options) {
    this.data = Array.isArray(options.data) ? options.data : [];
    this.itemsPerPage = Math.max(1, options.itemsPerPage || 3);
    this.currentPage = 1;
    this.container = options.container;
    this.renderItem = options.renderItem;
    this.prevBtn = options.prevBtn;
    this.nextBtn = options.nextBtn;
    this.pageInfo = options.pageInfo;
    this.onPageChange = options.onPageChange || null;

    this.init();
  }

  get totalPages() {
    return Math.max(1, Math.ceil(this.data.length / this.itemsPerPage));
  }

  get pageData() {
    const start = (this.currentPage - 1) * this.itemsPerPage;
    return this.data.slice(start, start + this.itemsPerPage);
  }

  get startIndex() {
    return (this.currentPage - 1) * this.itemsPerPage;
  }

  init() {
    if (this.prevBtn) {
      this.prevBtn.addEventListener('click', () => this.prev());
    }
    if (this.nextBtn) {
      this.nextBtn.addEventListener('click', () => this.next());
    }
    this.render();
  }

  prev() {
    if (this.currentPage > 1) {
      this.currentPage--;
      this.render();
    }
  }

  next() {
    if (this.currentPage < this.totalPages) {
      this.currentPage++;
      this.render();
    }
  }

  render() {
    if (!this.container) return;

    this.container.innerHTML = '';
    this.pageData.forEach((item, index) => {
      const element = this.renderItem(item, this.startIndex + index);
      if (element) {
        this.container.appendChild(element);
      }
    });
    this.updateControls();

    if (this.onPageChange) {
      this.onPageChange(this.pageData, this.startIndex);
    }
  }

  updateControls() {
    const isEmpty = this.data.length === 0;
    const totalPages = this.totalPages;
    if (this.pageInfo) {
      this.pageInfo.textContent = `${this.currentPage} / ${totalPages}`;
    }
    if (this.prevBtn) {
      this.prevBtn.disabled = isEmpty || totalPages <= 1 || this.currentPage <= 1;
    }
    if (this.nextBtn) {
      this.nextBtn.disabled = isEmpty || totalPages <= 1 || this.currentPage >= totalPages;
    }
  }

  setData(newData) {
    this.data = Array.isArray(newData) ? newData : [];
    this.currentPage = 1;
    this.render();
  }
}
