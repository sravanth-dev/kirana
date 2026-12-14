// Picks a barcode detector: Chrome's built-in BarcodeDetector when the phone has one,
// otherwise the vendored ZXing WebAssembly polyfill (vendor/), loaded only when needed.
// The .wasm file is served from vendor/ too, so scanning works offline.

const VENDOR = new URL('../vendor/', import.meta.url).href;

let loading = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}

function loadPolyfill() {
  if (!loading) {
    loading = loadScript(VENDOR + 'barcode-detector-ponyfill.js').then(() => {
      const api = window.BarcodeDetectionAPI;
      api.prepareZXingModule({
        overrides: {
          locateFile: (path, prefix) => (path.endsWith('.wasm') ? VENDOR + path : prefix + path),
        },
        fireImmediately: true,
      });
      return api.BarcodeDetector;
    });
  }
  return loading;
}

// Returns { Detector, source } where source is "built-in" or "polyfill".
// forcePolyfill is for tests and for the scan test's comparison.
export async function getDetectorClass(forcePolyfill) {
  if (!forcePolyfill && 'BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats && formats.length) return { Detector: window.BarcodeDetector, source: 'built-in' };
    } catch (e) { /* fall through to the polyfill */ }
  }
  return { Detector: await loadPolyfill(), source: 'polyfill' };
}

export function wantPolyfill() {
  return /[?&]polyfill=1\b/.test(location.search);
}
