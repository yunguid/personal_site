// Montana Wilderness Gallery entry point

const fullBaseUrl = '/assets/img/montana_full';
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

const PHOTO_META = {
  'FullSizeRender (1).jpg': {
    width: 1600,
    height: 900,
    alt: 'Young pine regrowth and standing burnt snags in a broad mountain valley under blue sky and scattered clouds',
    caption: 'Young pines rising through standing snags across a broad valley.'
  },
  'FullSizeRender (2).jpg': {
    width: 1600,
    height: 900,
    alt: 'Pink fireweed blooming across a former burn meadow with standing dead timber and grassy mountain ridges behind',
    caption: 'Fireweed blooming across a high burn meadow below open ridges.'
  },
  'FullSizeRender.jpg': {
    width: 1600,
    height: 900,
    alt: 'Low mountain mist drifting through tall evergreen trees and across a steep rocky cliff face',
    caption: 'Morning mist drifting across timbered cliffs.'
  },
  'IMG_0812.jpg': {
    width: 1600,
    height: 1200,
    alt: 'White canvas bell tent pitched in a green alpine meadow below a band of low morning fog and tall spruce trees',
    caption: 'Base camp beneath a low band of morning fog.'
  },
  'IMG_1848.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Steep forested limestone cliff rising beside a mist-wrapped distant peak under a clear blue sky',
    caption: 'Limestone ramparts and a cloud-ringed peak on a clear morning.'
  },
  'IMG_1905.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Winding wilderness river cutting through a green canyon floor framed by steep mountain slopes',
    caption: 'River bend winding along the canyon floor.'
  },
  'IMG_2033.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Horseback rider in a wide-brimmed hat moving along a backcountry trail lined with pink fireweed and charred lodgepole trunks',
    caption: 'Riding through fireweed and charred lodgepole pines.'
  },
  'IMG_2051.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Two white canvas bell tents set in an open mountain meadow as low fog rolls along the ridge behind dark spruce trees',
    caption: 'Fog lifting off the ridge behind camp.'
  },
  'IMG_4325.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Angler wading knee-deep in a clear green wilderness river, holding a freshly caught trout beside a wooded bank',
    caption: 'Catch and release along a clear river pool.'
  },
  'IMG_5392.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Sunlit granite mountain peak towering above a gravel-bar river bend and willow-lined banks under cumulus clouds',
    caption: 'Granite peak towering over a gravel-bar river bend.'
  },
  'IMG_5399.jpg': {
    width: 1200,
    height: 1600,
    alt: 'Rain-swept mountain slope and two white camp tents viewed from beneath the dark shelter of an overhead tarp',
    caption: 'Watching rain sweep the hillside from under the camp tarp.'
  },
  'IMG_5401.jpg': {
    width: 1200,
    height: 1600,
    alt: 'Two white canvas bell tents and a stand of tall spruce trees set against a misty grey mountainside',
    caption: 'Quiet mist settling across the meadow and spruce line.'
  },
  'IMG_5404.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Three white canvas bell tents camped in a sunlit meadow beneath a towering green alpine slope',
    caption: 'Sun breaking across the meadow camp.'
  },
  'IMG_5417.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Black camp dog resting in the grass beside folding chairs and canvas tents in warm afternoon sunlight',
    caption: 'Camp dog resting in warm afternoon sun.'
  },
  'IMG_5424.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Dark silhouettes of pointed spruce trees framing a starry night sky in the wilderness',
    caption: 'Spruce silhouettes against the wilderness night sky.'
  },
  'IMG_5425.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Starry night sky above a dimly lit mountain ridgeline framed by dark evergreen branches',
    caption: 'Starlight rising above the eastern ridge.'
  },
  'IMG_5426.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Deep midnight sky sprinkled with stars above a silhouetted mountain ridge',
    caption: 'Clear alpine sky after dark.'
  },
  'IMG_5429.jpg': {
    width: 1600,
    height: 1200,
    alt: 'Constellations glowing across a clear night sky above a dark mountain crest',
    caption: 'Constellations over the ridge at midnight.'
  }
};

const GRID_SIZES = '(max-width: 559px) calc(100vw - 2rem), (max-width: 959px) calc(50vw - 2.25rem), 328px';
const EAGER_ABOVE_FOLD_COUNT = 6;
const SWIPE_MIN_DISTANCE = 48;

let currentIndex = 0;
let loadToken = 0;
let lastTrigger = null;
let activePhotoView = null;
const preloadedUrls = new Set();

const lightbox = document.getElementById('lightbox');
const lightboxStage = document.getElementById('lightbox-stage');
const lightboxMedia = document.getElementById('lightbox-media');
const lightboxPreview = document.getElementById('lightbox-preview');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxCounter = document.getElementById('lightbox-counter');
const lightboxCaption = document.getElementById('lightbox-caption');
const lightboxStatus = document.getElementById('lightbox-status');

function webpFileName(imageName) {
  return encodeURIComponent(imageName.replace(/\.jpe?g$/i, '.webp'));
}

function getPhotoMeta(imageName, index) {
  return PHOTO_META[imageName] || {
    width: 1600,
    height: 1200,
    alt: `Bob Marshall Wilderness photograph ${index + 1}`,
    caption: `Bob Marshall Wilderness photograph ${index + 1}`
  };
}

function thumbnailSources(imageName) {
  const file = webpFileName(imageName);
  return {
    src: `${thumbnailBaseUrl}/400/${file}`,
    preview: `${thumbnailBaseUrl}/640/${file}`,
    srcset: [320, 400, 640]
      .map((width) => `${thumbnailBaseUrl}/${width}/${file} ${width}w`)
      .join(', ')
  };
}

function fullSource(imageName) {
  return `${fullBaseUrl}/${webpFileName(imageName)}`;
}

function shouldPreloadNeighbor() {
  return !navigator.connection?.saveData;
}

function preloadNextNeighbor(index) {
  if (!shouldPreloadNeighbor()) return;
  const nextIndex = (index + 1) % imageNames.length;
  const url = fullSource(imageNames[nextIndex]);
  if (preloadedUrls.has(url)) return;
  preloadedUrls.add(url);
  const preloader = new Image();
  preloader.decoding = 'async';
  preloader.src = url;
}

function flushPhotoDwell() {
  if (!activePhotoView) return;
  const ms = Math.max(0, Math.round(performance.now() - activePhotoView.startedAt));
  const { index, file } = activePhotoView;
  activePhotoView = null;
  if (ms > 0) {
    window.yngTrack?.('montana_dwell', { index, file, ms });
  }
}

function beginPhotoView(index, imageName, meta) {
  flushPhotoDwell();
  const file = imageName.replace(/\.jpe?g$/i, '.webp');
  activePhotoView = {
    index,
    file,
    startedAt: performance.now()
  };
  window.yngTrack?.('montana_open', {
    index,
    file,
    caption: meta.caption
  });
}

function scheduleAnalytics() {
  const loadTracker = () => {
    import('./js/analytics/tracker.js')
      .then((m) => m.initAnalytics?.())
      .catch(() => {});
  };
  const schedule = () => {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(loadTracker, { timeout: 2500 });
    } else {
      window.setTimeout(loadTracker, 400);
    }
  };
  if (document.readyState === 'complete') {
    schedule();
  } else {
    window.addEventListener('load', schedule, { once: true });
  }
}

function initGallery() {
  const gallery = document.getElementById('gallery');
  if (!gallery) return;

  const fragment = document.createDocumentFragment();

  imageNames.forEach((imageName, index) => {
    const meta = getPhotoMeta(imageName, index);
    const sources = thumbnailSources(imageName);

    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'gallery-item';
    item.dataset.index = String(index);
    item.setAttribute('aria-label', `Open photograph ${index + 1} of ${imageNames.length}: ${meta.caption}`);

    const img = document.createElement('img');
    img.src = sources.src;
    img.srcset = sources.srcset;
    img.sizes = GRID_SIZES;
    img.alt = meta.alt;
    img.width = 400;
    img.height = 300;
    img.decoding = index < 2 ? 'sync' : 'async';

    if (index < EAGER_ABOVE_FOLD_COUNT) {
      img.loading = 'eager';
      img.fetchPriority = 'high';
    } else {
      img.loading = 'lazy';
    }

    item.appendChild(img);
    fragment.appendChild(item);
  });

  gallery.appendChild(fragment);

  gallery.addEventListener('click', (event) => {
    const item = event.target.closest('.gallery-item');
    if (!item) return;
    openLightbox(Number(item.dataset.index), item);
  });
}

function updateLightboxImage() {
  if (!lightboxImg || !lightboxMedia) return;

  const token = ++loadToken;
  const imageName = imageNames[currentIndex];
  const meta = getPhotoMeta(imageName, currentIndex);
  const thumbs = thumbnailSources(imageName);
  const fullUrl = fullSource(imageName);

  beginPhotoView(currentIndex, imageName, meta);

  if (lightboxCounter) {
    lightboxCounter.textContent = `${currentIndex + 1} / ${imageNames.length}`;
  }
  if (lightboxCaption) {
    lightboxCaption.textContent = meta.caption;
  }
  if (lightboxStatus) {
    lightboxStatus.textContent = `Photograph ${currentIndex + 1} of ${imageNames.length}: ${meta.caption}`;
  }

  lightboxMedia.dataset.loading = 'true';
  if (lightboxPreview) {
    lightboxPreview.src = thumbs.preview;
  }

  lightboxImg.width = meta.width;
  lightboxImg.height = meta.height;
  lightboxImg.alt = meta.alt;
  lightboxImg.fetchPriority = 'high';

  let usedFallback = false;

  const reveal = (shouldPreload) => {
    if (token !== loadToken) return;
    lightboxMedia.dataset.loading = 'false';
    if (shouldPreload) {
      preloadNextNeighbor(currentIndex);
    }
  };

  lightboxImg.onload = () => {
    if (token !== loadToken) return;
    if (typeof lightboxImg.decode === 'function') {
      lightboxImg.decode().then(
        () => reveal(!usedFallback),
        () => reveal(!usedFallback)
      );
    } else {
      reveal(!usedFallback);
    }
  };

  lightboxImg.onerror = () => {
    if (token !== loadToken) return;
    if (!usedFallback) {
      usedFallback = true;
      lightboxImg.src = thumbs.preview;
    } else {
      lightboxMedia.dataset.loading = 'false';
    }
  };

  lightboxImg.src = fullUrl;

  if (lightboxImg.complete && lightboxImg.naturalWidth > 0) {
    reveal(true);
  }
}

function openLightbox(index, trigger = null) {
  if (!lightbox) return;
  lastTrigger = trigger || document.activeElement;
  currentIndex = ((index % imageNames.length) + imageNames.length) % imageNames.length;
  updateLightboxImage();
  if (!lightbox.open) {
    lightbox.showModal();
  }
}

function closeLightbox() {
  if (lightbox && lightbox.open) {
    lightbox.close();
  }
}

function nextImage() {
  currentIndex = (currentIndex + 1) % imageNames.length;
  updateLightboxImage();
}

function prevImage() {
  currentIndex = (currentIndex - 1 + imageNames.length) % imageNames.length;
  updateLightboxImage();
}

function setupSwipeNavigation() {
  if (!lightboxStage) return;

  let startX = 0;
  let startY = 0;
  let tracking = false;

  lightboxStage.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) {
      tracking = false;
      return;
    }
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
    tracking = true;
  }, { passive: true });

  lightboxStage.addEventListener('touchcancel', () => {
    tracking = false;
  }, { passive: true });

  lightboxStage.addEventListener('touchend', (event) => {
    if (!tracking || event.changedTouches.length !== 1) return;
    tracking = false;

    const dx = event.changedTouches[0].clientX - startX;
    const dy = event.changedTouches[0].clientY - startY;

    if (Math.abs(dx) >= SWIPE_MIN_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) nextImage();
      else prevImage();
    }
  }, { passive: true });
}

document.addEventListener('DOMContentLoaded', () => {
  initGallery();
  scheduleAnalytics();

  const closeBtn = document.querySelector('.lightbox-close');
  const prevBtn = document.querySelector('.lightbox-prev');
  const nextBtn = document.querySelector('.lightbox-next');

  if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
  if (prevBtn) prevBtn.addEventListener('click', prevImage);
  if (nextBtn) nextBtn.addEventListener('click', nextImage);

  document.addEventListener('keydown', (event) => {
    if (!lightbox || !lightbox.open) return;

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      nextImage();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      prevImage();
    } else if (event.key === 'Home') {
      event.preventDefault();
      currentIndex = 0;
      updateLightboxImage();
    } else if (event.key === 'End') {
      event.preventDefault();
      currentIndex = imageNames.length - 1;
      updateLightboxImage();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPhotoDwell();
    } else if (lightbox && lightbox.open && !activePhotoView) {
      const imageName = imageNames[currentIndex];
      activePhotoView = {
        index: currentIndex,
        file: imageName.replace(/\.jpe?g$/i, '.webp'),
        startedAt: performance.now()
      };
    }
  });

  window.addEventListener('pagehide', flushPhotoDwell);

  if (lightbox) {
    lightbox.addEventListener('click', (event) => {
      if (event.target === lightbox || event.target === lightboxStage) {
        closeLightbox();
      }
    });

    lightbox.addEventListener('close', () => {
      loadToken++;
      flushPhotoDwell();
      if (lastTrigger && typeof lastTrigger.focus === 'function' && lastTrigger.isConnected) {
        lastTrigger.focus({ preventScroll: true });
      }
      lastTrigger = null;
    });
  }

  setupSwipeNavigation();
});
