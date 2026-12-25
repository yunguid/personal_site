// Montana Gallery entry point

// Image data
const bucketUrl = 'https://lukeyoung-montana-gallery.s3.amazonaws.com/';
const thumbnailBaseUrl = '/assets/img/montana_thumbnails';
const imageNames = [
  'FullSizeRender (1).jpg',
  'FullSizeRender (2).jpg',
  'FullSizeRender.jpg',
  'IMG_0812.jpg',
  'IMG_1848.jpg',
  'IMG_1905.jpg',
  'IMG_2033.jpg',
  'IMG_2051.jpg',
  'IMG_4325.jpg',
  'IMG_5392.jpg',
  'IMG_5399.jpg',
  'IMG_5401.jpg',
  'IMG_5404.jpg',
  'IMG_5417.jpg',
  'IMG_5424.jpg',
  'IMG_5425.jpg',
  'IMG_5426.jpg',
  'IMG_5429.jpg'
];

// Lightbox state
let currentIndex = 0;
let lightboxLoadToken = 0;
const preloadedFullRes = new Set();
const lightbox = document.getElementById('lightbox');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxCounter = document.getElementById('lightbox-counter');

function webpFilename(imageName) {
  return encodeURIComponent(imageName.replace(/\.jpe?g$/i, '.webp'));
}

function thumbnailSources(imageName) {
  const webpName = webpFilename(imageName);
  return {
    src: `${thumbnailBaseUrl}/400/${webpName}`,
    srcset: [320, 400, 640]
      .map((width) => `${thumbnailBaseUrl}/${width}/${webpName} ${width}w`)
      .join(', '),
  };
}

function lightboxFallbackUrl(imageName) {
  return `${thumbnailBaseUrl}/640/${webpFilename(imageName)}`;
}

function loadThumbnail(img) {
  img.src = img.dataset.src;
  img.srcset = img.dataset.srcset;
  img.removeAttribute('data-src');
  img.removeAttribute('data-srcset');
}

// Initialize gallery
function initGallery() {
  const gallery = document.getElementById('gallery');
  if (!gallery) return;

  const deferredImages = [];
  const eagerImageCount = window.innerWidth <= 768 ? 4 : 8;

  imageNames.forEach((imageName, index) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'gallery-item';
    item.dataset.index = index;
    item.setAttribute('aria-label', `Open Montana wilderness photo ${index + 1}`);

    const img = document.createElement('img');
    const sources = thumbnailSources(imageName);
    img.alt = `Montana wilderness photo ${index + 1}`;
    img.width = 400;
    img.height = 300;
    img.decoding = index === 0 ? 'sync' : 'async';
    img.sizes = '(max-width: 768px) calc(50vw - 1.25rem), min(25vw, 340px)';

    if (index < eagerImageCount) {
      img.src = sources.src;
      img.srcset = sources.srcset;
      img.loading = 'eager';
      if (index === 0) img.fetchPriority = 'high';
    } else {
      img.dataset.src = sources.src;
      img.dataset.srcset = sources.srcset;
      deferredImages.push(img);
    }

    item.appendChild(img);
    gallery.appendChild(item);
  });

  gallery.addEventListener('click', (event) => {
    const item = event.target.closest('.gallery-item');
    if (item) openLightbox(Number(item.dataset.index));
  });

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const img = entry.target;
        loadThumbnail(img);
        observer.unobserve(img);
      });
    }, { rootMargin: '120px 0px' });
    deferredImages.forEach((img) => observer.observe(img));
  } else {
    deferredImages.forEach((img) => {
      loadThumbnail(img);
    });
  }
}

function updateLightboxCounter() {
  if (lightboxCounter) {
    lightboxCounter.textContent = `${currentIndex + 1} / ${imageNames.length}`;
  }
}

function preloadAdjacent(index) {
  if (navigator.connection?.saveData) return;
  const nextIndex = (index + 1) % imageNames.length;
  const nextUrl = bucketUrl + encodeURIComponent(imageNames[nextIndex]);
  if (preloadedFullRes.has(nextUrl)) return;
  preloadedFullRes.add(nextUrl);

  const preload = new Image();
  preload.decoding = 'async';
  preload.src = nextUrl;
}

// Lightbox functions
function openLightbox(index) {
  if (!lightbox || !lightboxImg) return;
  currentIndex = index;
  if (!lightbox.open) {
    lightbox.showModal();
  }
  updateLightboxImage();
}

function closeLightbox() {
  if (!lightbox) return;
  lightboxLoadToken++;
  if (lightbox.open) {
    lightbox.close();
  }
}

function updateLightboxImage() {
  if (!lightboxImg) return;
  const loadToken = ++lightboxLoadToken;
  const imageName = imageNames[currentIndex];
  const fallbackUrl = lightboxFallbackUrl(imageName);
  const fullResUrl = bucketUrl + encodeURIComponent(imageName);

  // Immediately render the local cached 640px WebP so the photo never breaks.
  lightboxImg.src = fallbackUrl;
  lightboxImg.alt = `Montana wilderness photo ${currentIndex + 1}`;
  lightboxImg.fetchPriority = 'high';
  updateLightboxCounter();

  // Attempt upgrading to the S3 full-resolution original in the background.
  const fullResProbe = new Image();
  fullResProbe.decoding = 'async';
  fullResProbe.onload = () => {
    if (loadToken !== lightboxLoadToken || !lightbox || !lightbox.open) return;
    lightboxImg.src = fullResUrl;
    preloadAdjacent(currentIndex);
  };
  fullResProbe.onerror = () => {
    // Keep the crisp local 640px WebP displayed on S3 failure or offline state.
  };
  fullResProbe.src = fullResUrl;
}

function nextImage() {
  currentIndex = (currentIndex + 1) % imageNames.length;
  updateLightboxImage();
}

function prevImage() {
  currentIndex = (currentIndex - 1 + imageNames.length) % imageNames.length;
  updateLightboxImage();
}

// Event listeners
document.addEventListener('DOMContentLoaded', () => {
  initGallery();
  if (!lightbox) return;

  // Lightbox controls
  document.querySelector('.lightbox-close')?.addEventListener('click', closeLightbox);
  document.querySelector('.lightbox-prev')?.addEventListener('click', prevImage);
  document.querySelector('.lightbox-next')?.addEventListener('click', nextImage);

  lightbox.addEventListener('close', () => {
    lightboxLoadToken++;
  });

  // Keyboard navigation
  document.addEventListener('keydown', (e) => {
    if (!lightbox.open) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      closeLightbox();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      nextImage();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      prevImage();
    }
  });

  // Touch swipe navigation
  let touchStartX = 0;
  let touchStartY = 0;
  let touchTracking = false;
  const SWIPE_THRESHOLD_PX = 40;

  lightbox.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) {
      touchTracking = false;
      return;
    }
    touchTracking = true;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  lightbox.addEventListener('touchend', (e) => {
    if (!touchTracking || e.changedTouches.length !== 1) return;
    touchTracking = false;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < 0) nextImage();
    else prevImage();
  }, { passive: true });

  lightbox.addEventListener('touchcancel', () => {
    touchTracking = false;
  }, { passive: true });

  // Click outside image to close
  lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) closeLightbox();
  });
});
