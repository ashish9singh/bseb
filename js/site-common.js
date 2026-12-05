/* ==========================================================================
   BSEBWALA.IN — SHARED SITE ENGINE
   --------------------------------------------------------------------------
   01. Async Fonts & Slow-Network Detection (2G / Save-Data)
   02. Shared Safe Utilities (URL check, debounce, spreadsheet guard)
   03. Light / Dark Theme Switcher
   04. Responsive Mobile Header Menu
   05. Lightweight Desktop 3D Card Tilt (auto-disabled on touch / 2G)
   06. Fast Nav Prefetch, BSEB Assistant Loader, Deferred Ads/GA & SW
   ========================================================================== */
(function initBsebCommon() {
  'use strict';

  const THEME_KEY = 'bseb-hub-theme';
  const GA_ID = 'G-JNFE9PSTH3';
  const ADSENSE_ID = 'ca-pub-7625973314285149';
  const ASSET_VERSION = '6';

  /* ------------------------------------------------------------------------
     01. ASYNC FONTS & SLOW-NETWORK DETECTION
     ------------------------------------------------------------------------ */
  function activateAsyncFonts() {
    document.querySelectorAll('link[data-async-font]').forEach((link) => {
      if (link.sheet) {
        link.media = 'all';
        return;
      }
      link.addEventListener('load', () => {
        link.media = 'all';
      }, { once: true });
      setTimeout(() => {
        link.media = 'all';
      }, 400);
    });
  }

  function isSlowNetwork() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return false;
    return Boolean(conn.saveData) || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g';
  }

  function syncNetworkClass() {
    document.documentElement.classList.toggle('slow-network', isSlowNetwork());
  }

  // Run immediately so styles adapt before first paint
  syncNetworkClass();
  activateAsyncFonts();

  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (conn && typeof conn.addEventListener === 'function') {
    conn.addEventListener('change', syncNetworkClass);
  }

  /* ------------------------------------------------------------------------
     02. SHARED SAFE UTILITIES
     ------------------------------------------------------------------------ */
  function safeHttpUrl(rawUrl, allowRelative = false) {
    if (typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    if (allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return trimmed;
    }
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
    } catch {
      return null;
    }
  }

  function debounce(fn, delayMs = 120) {
    let timer = null;
    return function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delayMs);
    };
  }

  function neutralizeSpreadsheetFormula(value) {
    const str = String(value || '');
    return /^[=+\-@\t\r]/.test(str) ? "'" + str : str;
  }

  window.BSEBCommon = {
    safeHttpUrl,
    debounce,
    neutralizeSpreadsheetFormula,
    isSlowNetwork,
  };

  /* ------------------------------------------------------------------------
     03. LIGHT / DARK THEME SWITCHER
     ------------------------------------------------------------------------ */
  function setupThemeToggle() {
    const root = document.documentElement;
    const btn = document.getElementById('themeToggle');
    const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');

    function isDark() {
      const saved = root.getAttribute('data-theme');
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return darkMedia.matches;
    }

    function applyTheme(theme) {
      if (theme === 'dark' || theme === 'light') {
        root.setAttribute('data-theme', theme);
      } else {
        root.removeAttribute('data-theme');
      }
      if (btn) {
        const dark = isDark();
        btn.textContent = dark ? '☀️' : '🌙';
        const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
        btn.setAttribute('aria-label', label);
        btn.setAttribute('title', label);
      }
    }

    let savedTheme = null;
    try {
      savedTheme = localStorage.getItem(THEME_KEY);
    } catch {
      savedTheme = null;
    }
    applyTheme(savedTheme);

    if (typeof darkMedia.addEventListener === 'function') {
      darkMedia.addEventListener('change', () => {
        if (!root.getAttribute('data-theme')) applyTheme(null);
      });
    }

    if (btn) {
      btn.addEventListener('click', () => {
        const next = isDark() ? 'light' : 'dark';
        applyTheme(next);
        try {
          localStorage.setItem(THEME_KEY, next);
        } catch {
          // Ignore private-mode storage errors
        }
      });
    }
  }

  /* ------------------------------------------------------------------------
     04. RESPONSIVE MOBILE HEADER MENU
     ------------------------------------------------------------------------ */
  function setupMobileMenu() {
    const menuBtn = document.getElementById('menuToggle');
    const nav = document.querySelector('.main-nav');
    if (!menuBtn || !nav) return;

    function setOpen(open) {
      nav.classList.toggle('open', open);
      menuBtn.textContent = open ? '✕' : '☰';
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    }

    setOpen(false);

    menuBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setOpen(!nav.classList.contains('open'));
    });

    nav.addEventListener('click', (e) => {
      if (e.target && e.target.closest('a')) setOpen(false);
    });

    document.addEventListener('click', (e) => {
      if (nav.classList.contains('open') && !nav.contains(e.target) && !menuBtn.contains(e.target)) {
        setOpen(false);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && nav.classList.contains('open')) {
        setOpen(false);
        menuBtn.focus();
      }
    });
  }

  /* ------------------------------------------------------------------------
     05. LIGHTWEIGHT DESKTOP 3D CARD TILT (Compositor-only, 0KB overhead)
     ------------------------------------------------------------------------ */
  function setupDesktop3DTilt() {
    if (isSlowNetwork()) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

    const SELECTOR = '.hero-panel, .grid .card, .news-card, .course-card, .ai-card, .rule-card, .download-card';
    let activeEl = null;
    let rafId = 0;
    let pointerEvent = null;

    function clearTilt(el) {
      if (!el) return;
      el.style.removeProperty('--rx');
      el.style.removeProperty('--ry');
      el.style.removeProperty('--mx');
      el.style.removeProperty('--my');
      el.classList.remove('is-tilting');
    }

    function renderTilt() {
      rafId = 0;
      if (!activeEl || !pointerEvent || isSlowNetwork()) return;
      const rect = activeEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const px = Math.min(Math.max((pointerEvent.clientX - rect.left) / rect.width, 0), 1);
      const py = Math.min(Math.max((pointerEvent.clientY - rect.top) / rect.height, 0), 1);
      const maxDeg = activeEl.classList.contains('hero-panel') ? 5 : 3.8;

      activeEl.style.setProperty('--rx', `${((0.5 - py) * maxDeg * 2).toFixed(2)}deg`);
      activeEl.style.setProperty('--ry', `${((px - 0.5) * maxDeg * 2).toFixed(2)}deg`);
      activeEl.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      activeEl.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
      activeEl.classList.add('is-tilting');
    }

    document.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const target = e.target && e.target.closest ? e.target.closest(SELECTOR) : null;
      if (target !== activeEl) {
        clearTilt(activeEl);
        activeEl = target;
      }
      if (!activeEl) return;
      pointerEvent = e;
      if (!rafId) rafId = window.requestAnimationFrame(renderTilt);
    }, { passive: true });

    document.addEventListener('pointerleave', () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      clearTilt(activeEl);
      activeEl = null;
    }, true);
  }

  /* ------------------------------------------------------------------------
     06. NAV PREFETCH, ASSISTANT LOADER, DEFERRED THIRD-PARTY & SERVICE WORKER
     ------------------------------------------------------------------------ */
  function setupFastNavPrefetch() {
    if (isSlowNetwork()) return;
    const nav = document.querySelector('.main-nav');
    if (!nav) return;

    const prefetched = new Set();
    function prefetch(anchor) {
      if (!anchor || isSlowNetwork()) return;
      const href = anchor.getAttribute('href') || '';
      if (!href.startsWith('/') || href.startsWith('//') || href === window.location.pathname || prefetched.has(href)) {
        return;
      }
      prefetched.add(href);
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = href;
      link.as = 'document';
      document.head.appendChild(link);
    }

    nav.addEventListener('pointerenter', (e) => prefetch(e.target && e.target.closest ? e.target.closest('a') : null), true);
    nav.addEventListener('pointerdown', (e) => prefetch(e.target && e.target.closest ? e.target.closest('a') : null), true);
  }

  function loadAssistantWidget() {
    if (document.getElementById('bseb-assistant-script')) return;
    const script = document.createElement('script');
    script.id = 'bseb-assistant-script';
    script.src = `/js/bseb-assistant.js?v=${ASSET_VERSION}`;
    script.defer = true;
    document.body.appendChild(script);
  }

  function scheduleDeferredThirdParty() {
    const loadScripts = () => {
      if (!window.__bsebAnalyticsLoaded) {
        window.__bsebAnalyticsLoaded = true;
        window.dataLayer = window.dataLayer || [];
        window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
        window.gtag('js', new Date());
        window.gtag('config', GA_ID, { transport_type: 'beacon' });

        const ga = document.createElement('script');
        ga.async = true;
        ga.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
        document.head.appendChild(ga);
      }

      const adDelay = isSlowNetwork() ? 3500 : 1200;
      setTimeout(() => {
        if (window.__bsebAdsLoaded) return;
        window.__bsebAdsLoaded = true;
        const ads = document.createElement('script');
        ads.async = true;
        ads.crossOrigin = 'anonymous';
        ads.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_ID}`;
        document.head.appendChild(ads);
      }, adDelay);
    };

    const onIdle = () => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(loadScripts, { timeout: 3000 });
      } else {
        setTimeout(loadScripts, 1500);
      }
    };

    if (document.readyState === 'complete') onIdle();
    else window.addEventListener('load', onIdle, { once: true });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }, { once: true });
  }

  /**
   * Server middleware already logs live HTTP page fetches.
   * This lightweight beacon only fires when a page was served from Service Worker
   * cache or bfcache (transferSize === 0) so cached visits are logged too without double-counting.
   */
  function trackCachedPageVisit() {
    const sendHit = () => {
      const payload = JSON.stringify({ path: window.location.pathname || '/' });
      fetch('/api/ip-logs/hit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'BSEB-Assistant',
        },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    };

    try {
      const navEntries = performance.getEntriesByType && performance.getEntriesByType('navigation');
      const nav = navEntries && navEntries[0];
      if (nav && nav.transferSize === 0) {
        sendHit();
      }
    } catch {
      // Ignore browsers without Navigation Timing API
    }

    window.addEventListener('pageshow', (e) => {
      if (e.persisted) sendHit();
    });
  }

  function bootstrap() {
    activateAsyncFonts();
    setupThemeToggle();
    setupMobileMenu();
    setupDesktop3DTilt();
    setupFastNavPrefetch();
    loadAssistantWidget();
    trackCachedPageVisit();
    scheduleDeferredThirdParty();
    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
