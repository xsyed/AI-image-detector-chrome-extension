// AI Image Detector - Content Script
(function() {
  'use strict';

  const SERVER_URL = 'http://localhost:3000/api/images/upload';
  const VALID_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
  const MIN_IMAGE_SIZE = 50; // Minimum width/height in pixels to process

  // Track processed images to avoid duplicates
  const processedImages = new WeakSet();

  // Observer instance (global so we can disconnect/reconnect)
  let observer = null;
  let isProcessing = false;
  let pendingImages = [];
  let debounceTimer = null;
  const DEBOUNCE_DELAY = 100; // ms

  // Check if image URL has valid extension
  function isValidImageUrl(src) {
    if (!src) return false;

    // Handle data URLs
    if (src.startsWith('data:image/')) {
      const mimeType = src.split(';')[0].split('/')[1];
      return VALID_EXTENSIONS.includes(mimeType);
    }

    // Handle regular URLs
    try {
      const url = new URL(src, window.location.href);
      const pathname = url.pathname.toLowerCase();
      const searchParams = url.searchParams;
      const hostname = url.hostname.toLowerCase();

      // Check if pathname ends with valid extension
      if (VALID_EXTENSIONS.some(ext => pathname.endsWith('.' + ext))) {
        return true;
      }

      // Check query parameters for format hints (Unsplash uses fm=, Twitter uses format=)
      const formatParam = searchParams.get('fm') || searchParams.get('format') || searchParams.get('f');
      if (formatParam && VALID_EXTENSIONS.includes(formatParam.toLowerCase())) {
        return true;
      }

      // Check for auto=format (Unsplash) which serves appropriate format
      if (searchParams.get('auto') === 'format') {
        return true;
      }

      // Known image CDN hostnames - these serve images even without extensions
      const IMAGE_CDNS = [
        'images.unsplash.com',
        'pbs.twimg.com',
        'abs.twimg.com',
        'ton.twimg.com',
        'i.imgur.com',
        'imgur.com',
        'cdn.discordapp.com',
        'media.discordapp.net'
      ];

      if (IMAGE_CDNS.some(cdn => hostname === cdn || hostname.endsWith('.' + cdn))) {
        return true;
      }

      return false;
    } catch {
      return false;
    }
  }

  // Get the best available image source URL
  function getImageSource(img) {
    // currentSrc contains the browser's chosen URL from srcset
    // Falls back to src if currentSrc is empty
    return img.currentSrc || img.src;
  }

  // Check if element is part of our extension's UI
  function isOurElement(element) {
    if (!element || !element.classList) return false;
    return element.classList.contains('ai-detector-container') ||
           element.classList.contains('ai-detector-save-btn') ||
           element.closest?.('.ai-detector-container');
  }

  // Check if image is hidden by CSS (common on X.com with Emotion CSS)
  function isImageHiddenByCSS(img) {
    const style = window.getComputedStyle(img);

    const opacity = parseFloat(style.opacity);
    const visibility = style.visibility;
    const zIndex = parseInt(style.zIndex, 10);
    const position = style.position;

    // Image is hidden if opacity is 0, visibility is hidden,
    // or has negative z-index with absolute positioning
    return opacity === 0 ||
           visibility === 'hidden' ||
           (zIndex < 0 && position === 'absolute');
  }

  // Fix hidden image by overriding CSS with inline styles
  function fixHiddenImageStyles(img) {
    const style = window.getComputedStyle(img);

    if (parseFloat(style.opacity) === 0) {
      img.style.setProperty('opacity', '1', 'important');
    }

    if (style.visibility === 'hidden') {
      img.style.setProperty('visibility', 'visible', 'important');
    }

    if (parseInt(style.zIndex, 10) < 0) {
      img.style.setProperty('z-index', '1', 'important');
    }

    // Reset position to return image to normal document flow
    if (style.position === 'absolute') {
      img.style.setProperty('position', 'static', 'important');
    }
  }

  // Find the best container for the image (positioned parent that contains mainly the image)
  function findImageContainer(img) {
    let element = img.parentElement;

    // Walk up the DOM tree (max 5 levels)
    for (let i = 0; i < 5 && element; i++) {
      const style = window.getComputedStyle(element);
      const position = style.position;

      // Look for a positioned container
      if (position === 'relative' || position === 'absolute') {
        // Check if this container is image-sized (not a full-page container)
        const rect = element.getBoundingClientRect();
        const imgRect = img.getBoundingClientRect();

        // Container should be similar size to image (within 50% margin)
        const widthRatio = rect.width / imgRect.width;
        const heightRatio = rect.height / imgRect.height;

        if (widthRatio >= 0.8 && widthRatio <= 1.5 &&
            heightRatio >= 0.8 && heightRatio <= 1.5) {
          return element;
        }
      }

      element = element.parentElement;
    }

    return null; // No suitable container found
  }

  // Create download/camera icon SVG
  function createSaveIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.innerHTML = `
      <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
    `;
    return svg;
  }

  // Create checkmark icon SVG
  function createCheckIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.innerHTML = `
      <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>
    `;
    return svg;
  }

  // Create error icon SVG
  function createErrorIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.innerHTML = `
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>
    `;
    return svg;
  }

  // Create spinner element
  function createSpinner() {
    const spinner = document.createElement('div');
    spinner.className = 'ai-detector-spinner';
    return spinner;
  }

  // Fetch image as blob
  async function fetchImageAsBlob(imgElement) {
    const src = getImageSource(imgElement);

    // Try fetching directly first
    try {
      const response = await fetch(src, { mode: 'cors' });
      if (response.ok) {
        return await response.blob();
      }
    } catch (e) {
      // CORS error, fall back to canvas
    }

    // Fall back to canvas for CORS-restricted images
    return new Promise((resolve, reject) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');

      const img = new Image();
      img.crossOrigin = 'anonymous';

      img.onload = () => {
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        ctx.drawImage(img, 0, 0);

        canvas.toBlob((blob) => {
          if (blob) {
            resolve(blob);
          } else {
            reject(new Error('Failed to convert image to blob'));
          }
        }, 'image/png');
      };

      img.onerror = () => reject(new Error('Failed to load image'));
      img.src = src;
    });
  }

  // Upload image to server
  async function uploadImage(imgElement, button) {
    const originalContent = button.innerHTML;

    // Show saving state
    button.classList.add('saving');
    button.classList.remove('success', 'error');
    button.innerHTML = '';
    button.appendChild(createSpinner());

    try {
      const blob = await fetchImageAsBlob(imgElement);

      // Get filename from URL or generate one
      const imgSrc = getImageSource(imgElement);
      let filename = 'image.png';
      try {
        const url = new URL(imgSrc);
        filename = url.pathname.split('/').pop() || 'image.png';
      } catch {
        filename = 'image.png';
      }

      const formData = new FormData();
      formData.append('image', blob, filename);
      formData.append('sourceUrl', imgSrc);
      formData.append('timestamp', new Date().toISOString());

      const response = await fetch(SERVER_URL, {
        method: 'POST',
        body: formData,
      });

      const result = await response.json();

      if (result.success) {
        // Extract analysis data
        const { isAiGenerated, confidence } = result.analysis;

        // Format message
        const aiStatus = isAiGenerated === 'yes' ? 'Yes' :
                         isAiGenerated === 'no' ? 'No' : 'Unknown';
        const confidenceLevel = confidence.charAt(0).toUpperCase() +
                                confidence.slice(1);

        // Display alert
        alert(`AI-Generated: ${aiStatus} (Confidence: ${confidenceLevel})`);

        // Show success state
        button.classList.remove('saving');
        button.classList.add('success');
        button.innerHTML = '';
        button.appendChild(createCheckIcon());

        console.log('[AI Detector] Analysis complete:', result.analysis);

        // Reset after 2 seconds
        setTimeout(() => {
          button.classList.remove('success');
          button.innerHTML = originalContent;
        }, 2000);
      } else {
        throw new Error(result.error || 'Upload failed');
      }
    } catch (error) {
      console.error('[AI Detector] Analysis error:', error);

      // Show error alert with specific message
      alert(`Analysis failed: ${error.message}`);

      // Show error state
      button.classList.remove('saving');
      button.classList.add('error');
      button.innerHTML = '';
      button.appendChild(createErrorIcon());

      // Reset after 2 seconds
      setTimeout(() => {
        button.classList.remove('error');
        button.innerHTML = originalContent;
      }, 2000);
    }
  }

  // Process a single image element
  function processImage(img) {
    // Skip if already processed
    if (processedImages.has(img)) return;

    // Skip our own elements
    if (isOurElement(img) || isOurElement(img.parentElement)) return;

    // Skip if not a valid image type
    const imgSrc = getImageSource(img);
    if (!isValidImageUrl(imgSrc)) return;

    // Skip small images (icons, etc.)
    if (img.naturalWidth < MIN_IMAGE_SIZE || img.naturalHeight < MIN_IMAGE_SIZE) {
      if (!img.complete) {
        img.addEventListener('load', () => processImage(img), { once: true });
      }
      return;
    }
    if (img.width < MIN_IMAGE_SIZE || img.height < MIN_IMAGE_SIZE) return;

    // Fix images hidden by CSS (X.com uses this pattern)
    if (isImageHiddenByCSS(img)) {
      fixHiddenImageStyles(img);
    }

    // Mark as processed BEFORE modifications
    processedImages.add(img);

    // Disconnect observer during DOM modifications
    if (observer) observer.disconnect();

    try {
      // Find existing container or create a wrapper
      let container = findImageContainer(img);
      let wrappedImage = false;

      if (!container) {
        // No suitable container found - create a wrapper
        container = document.createElement('div');
        container.className = 'ai-detector-container';

        const computedStyle = window.getComputedStyle(img);
        if (computedStyle.display === 'block') {
          container.style.display = 'block';
        }

        img.parentNode.insertBefore(container, img);
        container.appendChild(img);
        wrappedImage = true;
      } else {
        // Use existing container - just mark it
        container.classList.add('ai-detector-container');
      }

      // Create save button
      const saveBtn = document.createElement('button');
      saveBtn.className = 'ai-detector-save-btn';
      saveBtn.type = 'button';
      saveBtn.appendChild(createSaveIcon());

      const tooltip = document.createElement('span');
      tooltip.className = 'ai-detector-tooltip';
      tooltip.textContent = 'Analyze with AI Detector';
      saveBtn.appendChild(tooltip);
      container.appendChild(saveBtn);

      // Show button on hover
      container.addEventListener('mouseenter', () => {
        saveBtn.classList.add('visible');
      });

      container.addEventListener('mouseleave', () => {
        if (!saveBtn.classList.contains('saving')) {
          saveBtn.classList.remove('visible');
        }
      });

      // Handle save button click
      saveBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        uploadImage(img, saveBtn);
      });
    } finally {
      // Reconnect observer
      if (observer) {
        observer.observe(document.body, {
          childList: true,
          subtree: true,
        });
      }
    }
  }

  // Process all images on the page
  function processAllImages() {
    const images = document.querySelectorAll('img');
    images.forEach(img => {
      if (img.complete && img.naturalWidth > 0) {
        processImage(img);
      } else {
        img.addEventListener('load', () => processImage(img), { once: true });
      }
    });
  }

  // Set up MutationObserver for dynamic content
  function setupObserver() {
    observer = new MutationObserver((mutations) => {
      // Skip if we're currently processing
      if (isProcessing) return;

      // Collect new images from mutations
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;

          // Skip our own elements
          if (isOurElement(node)) return;

          if (node.tagName === 'IMG') {
            pendingImages.push(node);
          }

          const images = node.querySelectorAll?.('img');
          if (images) {
            images.forEach(img => {
              if (!isOurElement(img)) {
                pendingImages.push(img);
              }
            });
          }
        });
      });

      // Debounce processing
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(processPendingImages, DEBOUNCE_DELAY);
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  // Process pending images (debounced)
  function processPendingImages() {
    if (pendingImages.length === 0) return;

    isProcessing = true;
    const images = [...pendingImages];
    pendingImages = [];

    images.forEach(img => {
      if (img.complete && img.naturalWidth > 0) {
        processImage(img);
      } else {
        img.addEventListener('load', () => processImage(img), { once: true });
      }
    });

    isProcessing = false;
  }

  // Initialize
  function init() {
    console.log('[AI Image Detector] Extension loaded');

    // Delay initial processing to let page render first
    setTimeout(() => {
      processAllImages();
      setupObserver();
    }, 500);
  }

  // Run when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
