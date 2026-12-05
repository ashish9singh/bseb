/* ==========================================================================
   BSEBWALA.IN — IP LOGGER & GOOGLE SHEETS SYNC CLIENT (ES MODULE)
   --------------------------------------------------------------------------
   - Authenticates via Firebase Auth (GoogleAuthProvider) with minimal scope:
     https://www.googleapis.com/auth/spreadsheets
   - Keeps OAuth access token strictly in JS memory (cleared on sign-out).
   - Requires explicit user confirmation in a modal dialog before mutating
     rows in Google Sheet LogBSEB (gid=60461757).
   ========================================================================== */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

const els = {
  authCard: document.getElementById('ipAuthCard'),
  signInBtn: document.getElementById('googleSignInBtn'),
  authNotice: document.getElementById('ipAuthNotice'),
  workspace: document.getElementById('ipWorkspace'),
  userEmail: document.getElementById('ipUserEmail'),
  signOutBtn: document.getElementById('ipSignOutBtn'),
  refreshBtn: document.getElementById('ipRefreshBtn'),
  syncBtn: document.getElementById('ipSyncBtn'),
  statusBanner: document.getElementById('ipStatusBanner'),
  statCaptured: document.getElementById('statCapturedIps'),
  statPending: document.getElementById('statPendingChanges'),
  statSheetRows: document.getElementById('statSheetRows'),
  sheetMetaName: document.getElementById('sheetMetaName'),
  pendingTbody: document.getElementById('pendingLogsTbody'),
  sheetTbody: document.getElementById('sheetLogsTbody'),
  modalOverlay: document.getElementById('syncConfirmModal'),
  modalSummary: document.getElementById('syncConfirmSummary'),
  modalDetails: document.getElementById('syncConfirmDetails'),
  modalCancelBtn: document.getElementById('syncCancelBtn'),
  modalConfirmBtn: document.getElementById('syncConfirmBtn'),
};

// Strict in-memory auth state (NEVER stored in localStorage or sessionStorage)
let auth = null;
let provider = null;
let cachedAccessToken = null;
let isSigningIn = false;
let latestPreview = null;

function setStatus(message, tone = 'info') {
  if (!els.statusBanner) return;
  if (!message) {
    els.statusBanner.hidden = true;
    els.statusBanner.textContent = '';
    els.statusBanner.className = 'iplog-banner';
    return;
  }
  els.statusBanner.hidden = false;
  els.statusBanner.textContent = message;
  els.statusBanner.className = `iplog-banner iplog-banner--${tone}`;
}

function setAuthNotice(message, isError = false) {
  if (!els.authNotice) return;
  if (!message) {
    els.authNotice.hidden = true;
    els.authNotice.textContent = '';
    return;
  }
  els.authNotice.hidden = false;
  els.authNotice.textContent = message;
  els.authNotice.className = isError ? 'iplog-auth-notice iplog-auth-notice--error' : 'iplog-auth-notice';
}

function toggleSignedInView(signedIn, email = '') {
  if (els.authCard) els.authCard.hidden = signedIn;
  if (els.workspace) els.workspace.hidden = !signedIn;
  if (els.userEmail) els.userEmail.textContent = email || '';
}

function createTextCell(text, className = '') {
  const td = document.createElement('td');
  if (className) td.className = className;
  td.textContent = String(text ?? '');
  return td;
}

function renderEmptyRow(tbody, colSpan, message) {
  tbody.replaceChildren();
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = colSpan;
  td.className = 'iplog-empty-cell';
  td.textContent = message;
  tr.appendChild(td);
  tbody.appendChild(tr);
}

function renderPreviewData(data) {
  latestPreview = data;
  const localEntries = Array.isArray(data?.localEntries) ? data.localEntries : [];
  const sheetRows = Array.isArray(data?.sheetRows) ? data.sheetRows : [];
  const pendingTotal = (data?.pendingUpdates || 0) + (data?.pendingAppends || 0);

  if (els.statCaptured) els.statCaptured.textContent = String(localEntries.length);
  if (els.statPending) els.statPending.textContent = String(pendingTotal);
  if (els.statSheetRows) els.statSheetRows.textContent = String(sheetRows.length);

  if (els.sheetMetaName && data?.target) {
    els.sheetMetaName.textContent = `${data.target.spreadsheetTitle} — Tab: ${data.target.sheetTitle} (gid=${data.target.sheetId})`;
  }

  if (els.syncBtn) {
    els.syncBtn.disabled = localEntries.length === 0;
  }

  // Render captured server IP logs (IP_Address, Total_Fetches, Last_Fetch_Time, Sync State)
  if (localEntries.length === 0) {
    renderEmptyRow(els.pendingTbody, 4, 'No index page fetches captured yet.');
  } else {
    const frag = document.createDocumentFragment();
    for (const row of localEntries) {
      const tr = document.createElement('tr');
      tr.appendChild(createTextCell(row.ip, 'iplog-mono'));
      tr.appendChild(createTextCell(row.totalFetches, 'iplog-num'));
      tr.appendChild(createTextCell(row.lastFetchTime, 'iplog-mono'));
      tr.appendChild(
        createTextCell(
          row.pendingSyncFetches > 0 ? `+${row.pendingSyncFetches} unsynced` : 'Synced',
          row.pendingSyncFetches > 0 ? 'iplog-state-pending' : 'iplog-state-synced'
        )
      );
      frag.appendChild(tr);
    }
    els.pendingTbody.replaceChildren(frag);
  }

  // Render existing rows inside Google Sheet LogBSEB (IP_Address, Total_Fetches, Last_Fetch_Time)
  if (sheetRows.length === 0) {
    renderEmptyRow(els.sheetTbody, 3, 'No rows logged in LogBSEB yet. Click "Sync to LogBSEB Sheet" to append captured logs.');
  } else {
    const frag = document.createDocumentFragment();
    for (const row of sheetRows) {
      const tr = document.createElement('tr');
      tr.appendChild(createTextCell(row.ip, 'iplog-mono'));
      tr.appendChild(createTextCell(row.totalFetches, 'iplog-num'));
      tr.appendChild(createTextCell(row.lastFetchTime, 'iplog-mono'));
      frag.appendChild(tr);
    }
    els.sheetTbody.replaceChildren(frag);
  }
}

async function fetchIpLogs() {
  if (!cachedAccessToken) {
    toggleSignedInView(false);
    return;
  }
  setStatus('Loading live logs from server and LogBSEB…', 'info');
  if (els.refreshBtn) els.refreshBtn.disabled = true;

  try {
    const res = await fetch('/api/ip-logs', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cachedAccessToken}`,
      },
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) {
      cachedAccessToken = null;
      toggleSignedInView(false);
      setAuthNotice(data.error || 'Please sign in with the Google account that owns LogBSEB.', true);
      return;
    }
    if (!res.ok) {
      setStatus(data.error || 'Unable to load LogBSEB spreadsheet data.', 'error');
      return;
    }
    renderPreviewData(data);
    setStatus('', 'info');
  } catch {
    setStatus('Network error while loading IP logs. Please try again.', 'error');
  } finally {
    if (els.refreshBtn) els.refreshBtn.disabled = false;
  }
}

function openSyncConfirmModal() {
  if (!latestPreview || !els.modalOverlay) return;
  const tabName = latestPreview.target?.sheetTitle || 'LogBSEB';
  const gid = latestPreview.target?.sheetId ?? 60461757;
  const appends = latestPreview.pendingAppends || 0;
  const needsHeader = Boolean(latestPreview.needsHeader);

  if (appends === 0 && !needsHeader) {
    setStatus('LogBSEB is already up to date — no new IP fetches to append.', 'success');
    return;
  }

  els.modalSummary.textContent = `Append IP logs after existing data in "${tabName}" (gid=${gid})?`;

  const lines = [];
  if (needsHeader) lines.push('Add header row first: IP_Address, Total_Fetches, Last_Fetch_Time.');
  if (appends > 0) lines.push(`Append ${appends} row(s) strictly after existing rows in ${tabName}.`);
  lines.push('Existing rows in the sheet will not be modified or overwritten.');

  els.modalDetails.replaceChildren();
  for (const line of lines) {
    const li = document.createElement('li');
    li.textContent = line;
    els.modalDetails.appendChild(li);
  }

  els.modalOverlay.hidden = false;
  els.modalOverlay.classList.add('open');
  els.modalConfirmBtn?.focus();
}

function closeSyncConfirmModal() {
  if (!els.modalOverlay) return;
  els.modalOverlay.classList.remove('open');
  els.modalOverlay.hidden = true;
}

async function executeConfirmedSync() {
  if (!cachedAccessToken) {
    closeSyncConfirmModal();
    toggleSignedInView(false);
    setAuthNotice('Your Google session expired. Please sign in again.', true);
    return;
  }

  if (els.modalConfirmBtn) {
    els.modalConfirmBtn.disabled = true;
    els.modalConfirmBtn.textContent = 'Syncing…';
  }

  try {
    const res = await fetch('/api/ip-logs/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cachedAccessToken}`,
        'X-Requested-With': 'BSEB-Assistant',
      },
      body: JSON.stringify({ confirmed: true }),
    });
    const data = await res.json().catch(() => ({}));
    closeSyncConfirmModal();

    if (res.status === 401 || res.status === 403) {
      cachedAccessToken = null;
      toggleSignedInView(false);
      setAuthNotice(data.error || 'Permission denied. Please sign in again.', true);
      return;
    }
    if (!res.ok) {
      setStatus(data.error || 'Failed to sync logs to Google Sheets.', 'error');
      return;
    }

    await fetchIpLogs();
    setStatus(
      `Appended ${data.appendedRows} row(s) after existing data in ${data.target?.sheetTitle || 'LogBSEB'} at ${data.syncedAt} (${data.totalSheetRows} total rows in sheet).`,
      'success'
    );
  } catch {
    closeSyncConfirmModal();
    setStatus('Network error while syncing to Google Sheets. Please retry.', 'error');
  } finally {
    if (els.modalConfirmBtn) {
      els.modalConfirmBtn.disabled = false;
      els.modalConfirmBtn.textContent = 'Confirm & Update Sheet';
    }
  }
}

async function handleGoogleSignIn() {
  if (!auth || !provider) {
    setAuthNotice('Google Sign-In is still initializing. Please wait a moment.', true);
    return;
  }
  setAuthNotice('');
  if (els.signInBtn) els.signInBtn.disabled = true;

  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not retrieve Google Sheets access permission.');
    }
    cachedAccessToken = credential.accessToken;
    toggleSignedInView(true, result.user?.email || '');
    await fetchIpLogs();
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/popup-closed-by-user') {
      setAuthNotice('Sign-in window was closed before completion.', false);
    } else if (code === 'auth/popup-blocked') {
      setAuthNotice('Popup was blocked by your browser. Please allow popups for this site and try again.', true);
    } else {
      setAuthNotice(err?.message || 'Sign-in failed. Please try again.', true);
    }
  } finally {
    isSigningIn = false;
    if (els.signInBtn) els.signInBtn.disabled = false;
  }
}

async function handleSignOut() {
  cachedAccessToken = null;
  latestPreview = null;
  if (auth) {
    try {
      await signOut(auth);
    } catch {
      // Ignore sign-out errors
    }
  }
  toggleSignedInView(false);
  setStatus('');
  setAuthNotice('Signed out cleanly.', false);
}

async function init() {
  try {
    const cfgRes = await fetch('/api/firebase-config', { cache: 'no-store' });
    if (!cfgRes.ok) {
      setAuthNotice('Google Sign-In configuration is unavailable on this server.', true);
      if (els.signInBtn) els.signInBtn.disabled = true;
      return;
    }
    const firebaseConfig = await cfgRes.json();
    const app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    provider = new GoogleAuthProvider();
    for (const scope of SCOPES) {
      provider.addScope(scope);
    }

    onAuthStateChanged(auth, (user) => {
      if (user && cachedAccessToken) {
        toggleSignedInView(true, user.email || '');
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        toggleSignedInView(false);
      }
    });
  } catch {
    setAuthNotice('Failed to initialize Google Sign-In. Please reload the page.', true);
    if (els.signInBtn) els.signInBtn.disabled = true;
  }

  els.signInBtn?.addEventListener('click', handleGoogleSignIn);
  els.signOutBtn?.addEventListener('click', handleSignOut);
  els.refreshBtn?.addEventListener('click', fetchIpLogs);
  els.syncBtn?.addEventListener('click', openSyncConfirmModal);
  els.modalCancelBtn?.addEventListener('click', closeSyncConfirmModal);
  els.modalConfirmBtn?.addEventListener('click', executeConfirmedSync);

  els.modalOverlay?.addEventListener('click', (e) => {
    if (e.target === els.modalOverlay) closeSyncConfirmModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.modalOverlay && !els.modalOverlay.hidden) {
      closeSyncConfirmModal();
    }
  });
}

init();
