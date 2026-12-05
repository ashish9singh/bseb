/* ==========================================================================
   BSEB ASSISTANT — FLOATING CHAT WIDGET FOR BSEBWALA.IN
   --------------------------------------------------------------------------
   Simple, modular, XSS-safe (zero innerHTML) assistant supporting:
   1. Live Gemini AI (/api/chat) when the Express backend + API key are active.
   2. Instant grounded site search (/api/search or static /js/search-index-static.json)
      when hosted statically (e.g. GitHub Pages) or offline on slow 2G networks.
   --------------------------------------------------------------------------
   SECTIONS:
   01. Configuration & Bilingual Copy (English / Hindi)
   02. State, URL Safety & Session Persistence
   03. Static / Offline Grounded Search Engine
   04. Backend Capability Check & Question Dispatcher
   05. Accessible DOM Builder & Message Renderer
   06. Event Listeners & Bootstrap
   ========================================================================== */
(function initBsebAssistant() {
  'use strict';

  // Prevent double initialization
  if (document.getElementById('bseb-assistant-root')) return;

  /* ------------------------------------------------------------------------
     01. CONFIGURATION & BILINGUAL COPY
     ------------------------------------------------------------------------ */
  const STORAGE = {
    history: 'bseb-assistant-history-v2',
    lang: 'bseb-assistant-lang-v2',
    index: 'bseb-search-index-v5',
  };
  const MAX_HISTORY = 20;
  const INDEX_TTL_MS = 24 * 60 * 60 * 1000;

  const COPY = {
    en: {
      fab: 'BSEB Assistant',
      title: 'BSEB Assistant',
      subAi: 'Live AI • Exams, Fees & Notes',
      subSearch: 'Instant Search • bsebwala.in',
      langBtn: 'हिंदी',
      clear: 'Clear chat',
      close: 'Close assistant',
      placeholder: 'Ask about BSEB exams, fees, syllabus…',
      send: 'Send message',
      thinking: 'Finding the best answer…',
      welcome:
        'Ask anything about Bihar Board exams, dummy admit cards, Memo 720 school/board fees, Class 9–12 syllabus PDFs, scholarships, or Computer Science videos.',
      starters: [
        'Class 10 & 12 syllabus PDFs',
        'Matric & Inter exam form fees',
        'Dummy admit card & results',
        'PMS & Medhasoft scholarships',
      ],
      internalTag: 'bsebwala.in',
      externalTag: 'Official link',
      retry: 'Try again',
      searchHeader: 'Matching resources found on bsebwala.in:',
      noMatch:
        'No direct match found. Try keywords like "Class 10 fee", "syllabus PDF", "dummy admit card", or "PMS scholarship".',
      timeout: 'Connection timed out. Please try again.',
      genericError: 'Could not reach BSEB Assistant right now. Please try again.',
    },
    hi: {
      fab: 'BSEB सहायक',
      title: 'BSEB Assistant',
      subAi: 'लाइव AI • परीक्षा, शुल्क और नोट्स',
      subSearch: 'त्वरित खोज • bsebwala.in',
      langBtn: 'English',
      clear: 'चैट साफ़ करें',
      close: 'बंद करें',
      placeholder: 'परीक्षा, शुल्क, सिलेबस या छात्रवृत्ति पूछें…',
      send: 'संदेश भेजें',
      thinking: 'उत्तर खोज रहे हैं…',
      welcome:
        'बिहार बोर्ड परीक्षा, डमी एडमिट कार्ड, विद्यालय व बोर्ड शुल्क (Memo 720), कक्षा 9–12 सिलेबस PDF, छात्रवृत्ति या कंप्यूटर वीडियो के बारे में पूछें।',
      starters: [
        'कक्षा 10 व 12 का सिलेबस PDF',
        'मैट्रिक व इंटर परीक्षा फॉर्म शुल्क',
        'डमी एडमिट कार्ड और रिजल्ट लिंक',
        'PMS व मेधासॉफ्ट छात्रवृत्ति',
      ],
      internalTag: 'bsebwala.in',
      externalTag: 'आधिकारिक लिंक',
      retry: 'पुनः प्रयास करें',
      searchHeader: 'bsebwala.in पर मिली संबंधित जानकारी:',
      noMatch:
        'सीधा मिलान नहीं मिला। कृपया "फीस", "सिलेबस PDF", "डमी एडमिट कार्ड" या "PMS छात्रवृत्ति" जैसे शब्द लिखें।',
      timeout: 'नेटवर्क समय समाप्त हो गया। कृपया पुनः प्रयास करें।',
      genericError: 'अभी BSEB Assistant से संपर्क नहीं हो सका। कृपया पुनः प्रयास करें।',
    },
  };

  // Bilingual synonyms so instant search matches Hindi, Hinglish, and English queries
  const SYNONYMS = [
    ['matric', '10th', 'class 10', 'secondary', 'मैट्रिक', 'कक्षा 10', 'दसवीं'],
    ['inter', 'intermediate', '12th', 'class 12', 'senior', 'इंटर', 'कक्षा 12', 'बारहवीं'],
    ['class 9', '9th', 'कक्षा 9', 'नौवीं'],
    ['class 11', '11th', 'कक्षा 11', 'ग्यारहवीं', 'ofss'],
    ['fee', 'fees', 'shulk', 'शुल्क', 'फीस', 'memo 720', 'admission', 'calculator'],
    ['syllabus', 'सिलेबस', 'पाठ्यक्रम', 'curriculum'],
    ['result', 'marksheet', 'scrutiny', 'रिजल्ट', 'परिणाम'],
    ['admit', 'dummy', 'registration', 'panjiyan', 'एडमिट', 'डमी', 'पंजीयन'],
    ['scholarship', 'pms', 'medhasoft', 'nmms', 'छात्रवृत्ति', 'मेधासॉफ्ट'],
    ['video', 'learn', 'python', 'c++', 'excel', 'वीडियो', 'कोर्स'],
    ['letter', 'circular', 'order', 'पत्र', 'आदेश', 'परिपत्र'],
    ['news', 'notice', 'update', 'समाचार', 'न्यूज'],
  ];

  /* ------------------------------------------------------------------------
     02. STATE, URL SAFETY & SESSION PERSISTENCE
     ------------------------------------------------------------------------ */
  const state = {
    open: false,
    loading: false,
    lang: 'en',
    mode: null, // null = unchecked | 'ai' = live Gemini /api/chat | 'search' = grounded site search
    messages: [],
    lastFailedQuery: null,
    statusPromise: null,
    indexItems: null,
    indexPromise: null,
  };

  function safeUrl(raw) {
    if (window.BSEBCommon && typeof window.BSEBCommon.safeHttpUrl === 'function') {
      return window.BSEBCommon.safeHttpUrl(raw, true);
    }
    if (typeof raw !== 'string') return null;
    const t = raw.trim();
    if (t.startsWith('/') && !t.startsWith('//')) return t;
    try {
      const u = new URL(t);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
    } catch {
      return null;
    }
  }

  function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
  }

  function loadSession() {
    try {
      const savedLang = sessionStorage.getItem(STORAGE.lang);
      if (savedLang === 'hi' || savedLang === 'en') state.lang = savedLang;
      else if (document.documentElement.lang === 'hi') state.lang = 'hi';

      const raw = sessionStorage.getItem(STORAGE.history);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        state.messages = parsed
          .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string')
          .slice(-MAX_HISTORY);
      }
    } catch {
      state.messages = [];
    }
  }

  function saveSession() {
    try {
      sessionStorage.setItem(STORAGE.lang, state.lang);
      sessionStorage.setItem(STORAGE.history, JSON.stringify(state.messages.slice(-MAX_HISTORY)));
    } catch {
      // Ignore private-browsing storage quota errors
    }
  }

  /* ------------------------------------------------------------------------
     03. STATIC / OFFLINE GROUNDED SEARCH ENGINE
     ------------------------------------------------------------------------ */
  function readCachedIndex() {
    if (Array.isArray(state.indexItems) && state.indexItems.length > 0) return state.indexItems;
    try {
      const raw = localStorage.getItem(STORAGE.index);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
        state.indexItems = parsed.items;
        return parsed.items;
      }
    } catch {
      return null;
    }
    return null;
  }

  async function ensureLocalIndex() {
    if (Array.isArray(state.indexItems) && state.indexItems.length > 0) return state.indexItems;
    if (state.indexPromise) return state.indexPromise;

    // Return fresh localStorage cache immediately if under TTL
    try {
      const raw = localStorage.getItem(STORAGE.index);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.items) && Date.now() - (parsed.ts || 0) < INDEX_TTL_MS) {
          state.indexItems = parsed.items;
          return state.indexItems;
        }
      }
    } catch {
      // Proceed to network fetch
    }

    // Try Express API first, then static JSON file (works on GitHub Pages / static hosts!)
    state.indexPromise = (async () => {
      const urls = ['/api/search-index.json', '/js/search-index-static.json?v=5'];
      for (const url of urls) {
        try {
          const res = await fetchWithTimeout(url, {}, 6000);
          if (!res.ok) continue;
          const data = await res.json();
          if (data && Array.isArray(data.items) && data.items.length > 0) {
            state.indexItems = data.items;
            try {
              localStorage.setItem(STORAGE.index, JSON.stringify({ ts: Date.now(), items: data.items }));
            } catch {
              // Keep in memory if storage is full
            }
            return state.indexItems;
          }
        } catch {
          // Try next index URL
        }
      }
      return readCachedIndex();
    })().finally(() => {
      state.indexPromise = null;
    });

    return state.indexPromise;
  }

  function expandTokens(query) {
    const clean = String(query || '').trim().toLowerCase();
    const base = clean.replace(/[^\p{L}\p{N}+#]+/gu, ' ').split(/\s+/).filter((w) => w.length >= 2);
    const expanded = new Set(base);
    for (const group of SYNONYMS) {
      if (group.some((term) => clean.includes(term) || base.includes(term))) {
        group.forEach((term) => term.split(/\s+/).forEach((w) => { if (w.length >= 2) expanded.add(w); }));
      }
    }
    return { clean, base, expanded: [...expanded] };
  }

  async function runLocalSearch(query, lang) {
    const items = (await ensureLocalIndex()) || [];
    const t = COPY[lang] || COPY.en;
    const isHi = /[\u0900-\u097F]/.test(query) || lang === 'hi';

    if (items.length === 0) return null;

    const { clean, base, expanded } = expandTokens(query);
    const scored = [];

    for (const item of items) {
      const title = String(item.t || '').toLowerCase();
      const blob = `${item.t || ''} ${item.d || ''} ${item.c || ''} ${item.k || ''}`.toLowerCase();
      let score = 0;

      if (clean.length >= 3 && title.includes(clean)) score += 14;
      else if (clean.length >= 3 && blob.includes(clean)) score += 7;

      for (const tok of base) {
        if (title.includes(tok)) score += 6;
        else if (blob.includes(tok)) score += 3;
      }
      for (const tok of expanded) {
        if (base.includes(tok)) continue;
        if (title.includes(tok)) score += 2.5;
        else if (blob.includes(tok)) score += 1.2;
      }

      if (score > 0) scored.push({ item, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, 6).map((s) => s.item);

    if (top.length === 0) {
      return {
        answer: t.noMatch,
        links: [
          { label: 'BSEB Portal Hub — Home', url: '/', note: 'All official Bihar Board portals', external: false },
          { label: 'Fee Calculator & Structure', url: '/fee', note: 'Class 9–12 Memo 720 & exam fees', external: false },
        ],
        followUps: (isHi ? COPY.hi : COPY.en).starters.slice(0, 3),
      };
    }

    const specific = top.filter((i) => i.c !== 'bsebwala.in Page');
    const summaryItems = (specific.length > 0 ? specific : top).slice(0, 3);
    const lines = [t.searchHeader];
    for (const item of summaryItems) {
      const desc = String(item.d || '');
      lines.push(`- ${item.t}: ${desc.length > 180 ? desc.slice(0, 177).trimEnd() + '…' : desc}`);
    }

    const seen = new Set();
    const links = [];
    for (const item of top) {
      if (item.r && !seen.has(item.r)) {
        seen.add(item.r);
        links.push({ label: item.pt || item.t, url: item.r, note: item.c || 'bsebwala.in', external: false });
      }
      if (links.length >= 4) break;
      if (item.u && !seen.has(item.u)) {
        seen.add(item.u);
        links.push({
          label: item.t,
          url: item.u,
          note: item.c || 'Official link',
          external: item.u.startsWith('http://') || item.u.startsWith('https://'),
        });
      }
      if (links.length >= 4) break;
    }

    return {
      answer: lines.join('\n'),
      links,
      followUps: (isHi ? COPY.hi : COPY.en).starters.slice(0, 3),
    };
  }

  /* ------------------------------------------------------------------------
     04. BACKEND CAPABILITY CHECK & QUESTION DISPATCHER
     ------------------------------------------------------------------------ */
  function detectBackendMode() {
    if (state.mode === 'ai') return Promise.resolve('ai');
    if (state.statusPromise) return state.statusPromise;

    state.statusPromise = fetchWithTimeout('/api/assistant/status', {}, 5000)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.aiEnabled === true) {
          state.mode = 'ai';
        } else {
          state.mode = 'search';
        }
        updateSubtitle();
        return state.mode;
      })
      .catch(() => {
        // Do not lock mode on transient offline error so next question can retry
        updateSubtitle();
        return 'search';
      })
      .finally(() => {
        state.statusPromise = null;
      });

    return state.statusPromise;
  }

  async function askLiveGemini(question) {
    const history = state.messages
      .slice(0, -1)
      .filter((m) => !m.isError)
      .slice(-6)
      .map((m) => ({ role: m.role, text: m.text }));

    const res = await fetchWithTimeout(
      '/api/chat',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'BSEB-Assistant',
        },
        body: JSON.stringify({
          message: question,
          lang: state.lang,
          currentPath: window.location.pathname || '/',
          history,
        }),
      },
      30000
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || COPY[state.lang].genericError);
      err.links = Array.isArray(data.links) ? data.links : [];
      throw err;
    }

    return {
      answer: data.answer || '',
      links: Array.isArray(data.links) ? data.links : [],
      followUps: Array.isArray(data.followUps) ? data.followUps : [],
    };
  }

  async function askGroundedSearch(question) {
    // Try server-side /api/search first, and seamlessly fall back to static local index on 404/offline
    try {
      const params = new URLSearchParams({ q: question, lang: state.lang });
      const res = await fetchWithTimeout(`/api/search?${params.toString()}`, {}, 6000);
      if (res.ok) {
        const data = await res.json();
        return {
          answer: data.answer || '',
          links: Array.isArray(data.links) ? data.links : [],
          followUps: Array.isArray(data.followUps) ? data.followUps : [],
        };
      }
    } catch {
      // Fall through to built-in static search
    }

    const localResult = await runLocalSearch(question, state.lang);
    if (localResult) return localResult;
    throw new Error(COPY[state.lang].genericError);
  }

  async function sendQuestion(rawText, skipUserPush = false) {
    const text = String(rawText || '').trim();
    if (!text || state.loading) return;

    state.lastFailedQuery = null;
    if (!skipUserPush) state.messages.push({ role: 'user', text });

    state.loading = true;
    input.value = '';
    input.disabled = true;
    sendBtn.disabled = true;
    saveSession();
    renderMessages();

    try {
      const mode = await detectBackendMode();
      const reply = mode === 'ai' ? await askLiveGemini(text) : await askGroundedSearch(text);
      state.messages.push({
        role: 'assistant',
        text: reply.answer,
        links: reply.links,
        followUps: reply.followUps,
      });
    } catch (err) {
      state.lastFailedQuery = text;
      const t = COPY[state.lang];
      state.messages.push({
        role: 'assistant',
        text: err && err.name === 'AbortError' ? t.timeout : (err && err.message) || t.genericError,
        links: err && Array.isArray(err.links) ? err.links : [],
        isError: true,
      });
    } finally {
      state.loading = false;
      input.disabled = false;
      sendBtn.disabled = false;
      saveSession();
      renderMessages();
      if (state.open) input.focus();
    }
  }

  /* ------------------------------------------------------------------------
     05. ACCESSIBLE DOM BUILDER & MESSAGE RENDERER (Zero innerHTML)
     ------------------------------------------------------------------------ */
  function createIcon(paths, size = 18) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    (Array.isArray(paths) ? paths : [paths]).forEach((d) => {
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    });
    return svg;
  }

  const root = document.createElement('div');
  root.id = 'bseb-assistant-root';
  root.className = 'bseb-chat-root';

  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'bseb-chat-fab';
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-controls', 'bseb-chat-panel');
  fab.setAttribute('aria-label', 'Open BSEB Assistant');

  const fabLabel = document.createElement('span');
  fabLabel.className = 'bseb-chat-fab-label';
  fab.append(createIcon('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', 19), fabLabel);

  const panel = document.createElement('section');
  panel.id = 'bseb-chat-panel';
  panel.className = 'bseb-chat-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'BSEB Assistant');
  panel.hidden = true;

  const header = document.createElement('div');
  header.className = 'bseb-chat-header';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'bseb-chat-title-wrap';
  const titleEl = document.createElement('h2');
  titleEl.className = 'bseb-chat-title';
  const subtitleEl = document.createElement('p');
  subtitleEl.className = 'bseb-chat-subtitle';
  titleWrap.append(titleEl, subtitleEl);

  const headerActions = document.createElement('div');
  headerActions.className = 'bseb-chat-header-actions';

  const langBtn = document.createElement('button');
  langBtn.type = 'button';
  langBtn.className = 'bseb-chat-lang-btn';

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'bseb-chat-icon-btn';
  clearBtn.appendChild(createIcon(['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6'], 15));

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'bseb-chat-icon-btn';
  closeBtn.appendChild(createIcon(['M18 6L6 18', 'M6 6l12 12'], 16));

  headerActions.append(langBtn, clearBtn, closeBtn);
  header.append(titleWrap, headerActions);

  const messagesEl = document.createElement('div');
  messagesEl.className = 'bseb-chat-messages';
  messagesEl.setAttribute('aria-live', 'polite');

  const form = document.createElement('form');
  form.className = 'bseb-chat-composer';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'bseb-chat-input';
  input.maxLength = 600;
  input.autocomplete = 'off';

  const sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.className = 'bseb-chat-send';
  sendBtn.appendChild(createIcon(['M22 2L11 13', 'M22 2l-7 20-4-9-9-4 20-7z'], 16));

  form.append(input, sendBtn);
  panel.append(header, messagesEl, form);
  root.append(panel, fab);
  document.body.appendChild(root);

  function updateSubtitle() {
    const t = COPY[state.lang];
    subtitleEl.textContent = state.mode === 'ai' ? t.subAi : t.subSearch;
  }

  function appendFormattedText(container, text) {
    const lines = String(text || '').split(/\n+/).filter((l) => l.trim().length > 0);
    let ul = null;

    for (const raw of lines) {
      const line = raw.trim();
      const bullet = line.match(/^[-•*]\s+(.+)/);
      if (bullet) {
        if (!ul) {
          ul = document.createElement('ul');
          ul.className = 'bseb-chat-list';
          container.appendChild(ul);
        }
        const li = document.createElement('li');
        li.textContent = bullet[1];
        ul.appendChild(li);
      } else {
        ul = null;
        const p = document.createElement('p');
        p.textContent = line;
        container.appendChild(p);
      }
    }
  }

  function renderMessages() {
    const t = COPY[state.lang];
    messagesEl.replaceChildren();

    // Welcome screen with quick starter prompts
    if (state.messages.length === 0) {
      const welcome = document.createElement('div');
      welcome.className = 'bseb-chat-welcome';

      const p = document.createElement('p');
      p.textContent = t.welcome;

      const starters = document.createElement('div');
      starters.className = 'bseb-chat-starters';
      t.starters.forEach((prompt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bseb-chat-starter-btn';
        btn.textContent = prompt;
        btn.addEventListener('click', () => sendQuestion(prompt));
        starters.appendChild(btn);
      });

      welcome.append(p, starters);
      messagesEl.appendChild(welcome);
      return;
    }

    // Render conversation history
    state.messages.forEach((msg, idx) => {
      const row = document.createElement('div');
      row.className = `bseb-chat-msg bseb-chat-msg--${msg.role}`;

      const bubble = document.createElement('div');
      bubble.className = `bseb-chat-bubble${msg.isError ? ' bseb-chat-bubble--error' : ''}`;
      appendFormattedText(bubble, msg.text);

      // Retry button on latest error message
      if (msg.isError && state.lastFailedQuery && idx === state.messages.length - 1) {
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'bseb-chat-retry-btn';
        retryBtn.textContent = t.retry;
        retryBtn.addEventListener('click', () => {
          const q = state.lastFailedQuery;
          state.messages.pop();
          sendQuestion(q, true);
        });
        bubble.appendChild(retryBtn);
      }

      row.appendChild(bubble);

      // Verified clickable link cards
      if (msg.role === 'assistant' && Array.isArray(msg.links) && msg.links.length > 0) {
        const list = document.createElement('div');
        list.className = 'bseb-chat-links';

        msg.links.forEach((link) => {
          const url = safeUrl(link.url);
          if (!url) return;

          const a = document.createElement('a');
          a.className = 'bseb-chat-link-card';
          a.href = url;

          const isExt = url.startsWith('http://') || url.startsWith('https://');
          if (isExt) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
          }

          const title = document.createElement('span');
          title.className = 'bseb-chat-link-title';
          title.textContent = link.label;

          const meta = document.createElement('span');
          meta.className = 'bseb-chat-link-meta';
          const source = isExt ? t.externalTag : `${t.internalTag}${url}`;
          meta.textContent = link.note ? `${source} · ${link.note}` : source;

          a.append(title, meta);
          list.appendChild(a);
        });

        if (list.childElementCount > 0) row.appendChild(list);
      }

      // Follow-up suggestions on latest assistant reply
      if (
        msg.role === 'assistant' &&
        idx === state.messages.length - 1 &&
        !state.loading &&
        Array.isArray(msg.followUps) &&
        msg.followUps.length > 0
      ) {
        const followWrap = document.createElement('div');
        followWrap.className = 'bseb-chat-followups';
        msg.followUps.forEach((q) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'bseb-chat-followup-btn';
          btn.textContent = q;
          btn.addEventListener('click', () => sendQuestion(q));
          followWrap.appendChild(btn);
        });
        row.appendChild(followWrap);
      }

      messagesEl.appendChild(row);
    });

    // Loading indicator
    if (state.loading) {
      const row = document.createElement('div');
      row.className = 'bseb-chat-msg bseb-chat-msg--assistant';
      const bubble = document.createElement('div');
      bubble.className = 'bseb-chat-bubble bseb-chat-bubble--loading';
      bubble.textContent = t.thinking;
      row.appendChild(bubble);
      messagesEl.appendChild(row);
    }

    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function applyLanguageCopy() {
    const t = COPY[state.lang];
    fabLabel.textContent = t.fab;
    titleEl.textContent = t.title;
    updateSubtitle();
    langBtn.textContent = t.langBtn;
    clearBtn.title = t.clear;
    clearBtn.setAttribute('aria-label', t.clear);
    closeBtn.title = t.close;
    closeBtn.setAttribute('aria-label', t.close);
    input.placeholder = t.placeholder;
    sendBtn.setAttribute('aria-label', t.send);
    renderMessages();
  }

  function setOpen(nextOpen) {
    state.open = nextOpen;
    panel.hidden = !nextOpen;
    fab.classList.toggle('is-open', nextOpen);
    fab.setAttribute('aria-expanded', String(nextOpen));
    if (nextOpen) {
      detectBackendMode();
      ensureLocalIndex();
      renderMessages();
      setTimeout(() => input.focus(), 40);
    }
  }

  /* ------------------------------------------------------------------------
     06. EVENT LISTENERS & BOOTSTRAP
     ------------------------------------------------------------------------ */
  fab.addEventListener('click', () => setOpen(!state.open));

  closeBtn.addEventListener('click', () => {
    setOpen(false);
    fab.focus();
  });

  langBtn.addEventListener('click', () => {
    state.lang = state.lang === 'en' ? 'hi' : 'en';
    saveSession();
    applyLanguageCopy();
  });

  clearBtn.addEventListener('click', () => {
    state.messages = [];
    state.lastFailedQuery = null;
    saveSession();
    renderMessages();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    sendQuestion(input.value);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.open) {
      setOpen(false);
      fab.focus();
    }
  });

  loadSession();
  applyLanguageCopy();
})();
