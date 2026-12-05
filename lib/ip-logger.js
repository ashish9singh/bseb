/* ==========================================================================
   BSEBWALA.IN — VISITOR IP LOGGER & GOOGLE SHEETS v4 SYNC ENGINE
   --------------------------------------------------------------------------
   Target Spreadsheet:
   - Spreadsheet ID : 1cjcqNGr7nDOP29VLc8EacRBaQx1o3ve60xZVJCMVt1M
   - Sheet Tab      : LogBSEB (gid = 60461757)
   - Columns (A:C)  : IP Address | Last Fetch Time | Total Fetches
   ========================================================================== */
import fs from 'fs';
import path from 'path';

export const TARGET_SPREADSHEET_ID = '1cjcqNGr7nDOP29VLc8EacRBaQx1o3ve60xZVJCMVt1M';
export const TARGET_SHEET_GID = 60461757;
export const DEFAULT_SHEET_NAME = 'LogBSEB';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const MAX_STORED_IPS = 5000;
const SAVE_DEBOUNCE_MS = 2500;
const VALID_IP_RE = /^[0-9a-fA-F:.]{2,45}$/;

/**
 * Neutralize leading characters that spreadsheet apps interpret as formulas.
 */
function neutralizeCell(value) {
  const str = String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return /^[=+\-@\t\r]/.test(str) ? "'" + str : str;
}

/**
 * Format a Date as human-readable IST timestamp: "YYYY-MM-DD HH:mm:ss IST".
 */
export function formatIstTimestamp(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const byType = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${byType.year}-${byType.month}-${byType.day} ${byType.hour}:${byType.minute}:${byType.second} IST`;
  } catch {
    return date.toISOString();
  }
}

/**
 * Normalize and validate client IP address from Express request headers/socket.
 */
export function extractClientIp(req) {
  const candidates = [];
  const cfIp = req.headers?.['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) candidates.push(cfIp.trim());

  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const first = xff.split(',')[0].trim();
    if (first) candidates.push(first);
  }

  if (typeof req.ip === 'string' && req.ip.trim()) candidates.push(req.ip.trim());
  if (typeof req.socket?.remoteAddress === 'string' && req.socket.remoteAddress.trim()) {
    candidates.push(req.socket.remoteAddress.trim());
  }

  for (let raw of candidates) {
    // Strip IPv4-mapped IPv6 prefix
    if (raw.startsWith('::ffff:')) raw = raw.slice(7);
    // Strip IPv6 brackets or IPv4:port suffix
    if (raw.startsWith('[') && raw.includes(']')) {
      raw = raw.slice(1, raw.indexOf(']'));
    } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(raw)) {
      raw = raw.slice(0, raw.lastIndexOf(':'));
    }
    if (VALID_IP_RE.test(raw)) {
      return raw;
    }
  }

  return 'unknown';
}

/**
 * Escape single quotes inside a Google Sheets tab name for A1 notation.
 */
function quoteSheetName(name) {
  return `'${String(name || DEFAULT_SHEET_NAME).replace(/'/g, "''")}'`;
}

/**
 * Create a persistent IP Logger + Google Sheets v4 sync controller.
 */
export function createIpLogger(rootDir) {
  const dataDir = path.join(rootDir, '.data');
  const storeFile = path.join(dataDir, 'ip-logs.json');
  const records = new Map();
  let saveTimer = null;

  // Load previously persisted IP logs on server boot
  function loadFromDisk() {
    try {
      if (!fs.existsSync(storeFile)) return;
      const raw = fs.readFileSync(storeFile, 'utf-8');
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.entries)) return;
      for (const item of parsed.entries) {
        if (!item || typeof item.ip !== 'string' || !VALID_IP_RE.test(item.ip)) continue;
        const total = Math.max(1, Number.parseInt(item.totalFetches, 10) || 1);
        const synced = Math.max(0, Math.min(total, Number.parseInt(item.syncedFetches, 10) || 0));
        records.set(item.ip, {
          ip: item.ip,
          lastFetchTime: typeof item.lastFetchTime === 'string' ? item.lastFetchTime : formatIstTimestamp(),
          lastFetchIso: typeof item.lastFetchIso === 'string' ? item.lastFetchIso : new Date().toISOString(),
          totalFetches: total,
          syncedFetches: synced,
          lastPath: typeof item.lastPath === 'string' ? item.lastPath.slice(0, 64) : '/',
        });
      }
    } catch {
      // Ignore corrupt or missing local cache file
    }
  }

  function flushToDisk() {
    saveTimer = null;
    try {
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      }
      const payload = JSON.stringify(
        {
          updatedAt: new Date().toISOString(),
          entries: Array.from(records.values()),
        },
        null,
        2
      );
      const tmpFile = `${storeFile}.tmp`;
      fs.writeFileSync(tmpFile, payload, { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmpFile, storeFile);
    } catch {
      // Non-fatal if filesystem is read-only
    }
  }

  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(flushToDisk, SAVE_DEBOUNCE_MS);
    if (typeof saveTimer.unref === 'function') saveTimer.unref();
  }

  /**
   * Record a single page/resource fetch for the visitor's IP address.
   */
  function recordFetch(req, fetchPath = '/') {
    const ip = extractClientIp(req);
    if (!ip || ip === 'unknown') return null;

    const now = new Date();
    const safePath = typeof fetchPath === 'string' ? fetchPath.slice(0, 64) : '/';
    const existing = records.get(ip);

    if (existing) {
      existing.lastFetchTime = formatIstTimestamp(now);
      existing.lastFetchIso = now.toISOString();
      existing.totalFetches += 1;
      existing.lastPath = safePath;
      // Move to most-recently-used position
      records.delete(ip);
      records.set(ip, existing);
    } else {
      if (records.size >= MAX_STORED_IPS) {
        const oldestKey = records.keys().next().value;
        if (oldestKey) records.delete(oldestKey);
      }
      records.set(ip, {
        ip,
        lastFetchTime: formatIstTimestamp(now),
        lastFetchIso: now.toISOString(),
        totalFetches: 1,
        syncedFetches: 0,
        lastPath: safePath,
      });
    }

    scheduleSave();
    return records.get(ip);
  }

  /**
   * Return sorted snapshot of all locally captured IP entries (newest first).
   */
  function getEntries() {
    return Array.from(records.values())
      .sort((a, b) => (b.lastFetchIso || '').localeCompare(a.lastFetchIso || ''))
      .map((entry) => ({
        ip: entry.ip,
        lastFetchTime: entry.lastFetchTime,
        lastFetchIso: entry.lastFetchIso,
        totalFetches: entry.totalFetches,
        pendingSyncFetches: Math.max(0, entry.totalFetches - entry.syncedFetches),
        lastPath: entry.lastPath,
      }));
  }

  /**
   * Helper to make authenticated Google Sheets v4 API calls using the user's Bearer token.
   */
  async function sheetsRequest(url, accessToken, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          ...(options.headers || {}),
        },
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res.ok) {
        const msg = data?.error?.message || `Google Sheets API error (${res.status})`;
        const err = new Error(msg);
        err.status = res.status;
        throw err;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Verify caller access token against the target spreadsheet and resolve exact tab name for gid=60461757.
   */
  async function resolveTargetSheet(accessToken) {
    const url = `${SHEETS_API_BASE}/${TARGET_SPREADSHEET_ID}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title)`;
    const meta = await sheetsRequest(url, accessToken, { method: 'GET' });
    const sheets = Array.isArray(meta?.sheets) ? meta.sheets : [];

    // Prefer exact gid match first, then exact tab name match
    const byGid = sheets.find((s) => Number(s?.properties?.sheetId) === TARGET_SHEET_GID);
    const byName = sheets.find(
      (s) => String(s?.properties?.title || '').toLowerCase() === DEFAULT_SHEET_NAME.toLowerCase()
    );
    const chosen = byGid || byName;

    if (!chosen || !chosen.properties?.title) {
      const err = new Error(`Target sheet tab "${DEFAULT_SHEET_NAME}" (gid=${TARGET_SHEET_GID}) was not found.`);
      err.status = 404;
      throw err;
    }

    return {
      spreadsheetId: meta.spreadsheetId || TARGET_SPREADSHEET_ID,
      spreadsheetTitle: meta.properties?.title || 'Google Sheet',
      sheetTitle: chosen.properties.title,
      sheetId: Number(chosen.properties.sheetId),
    };
  }

  /**
   * Read existing IP log rows (columns A:C: IP_Address, Total_Fetches, Last_Fetch_Time) from LogBSEB.
   */
  async function readSheetRows(accessToken, sheetTitle) {
    const range = encodeURIComponent(`${quoteSheetName(sheetTitle)}!A:C`);
    const url = `${SHEETS_API_BASE}/${TARGET_SPREADSHEET_ID}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`;
    const data = await sheetsRequest(url, accessToken, { method: 'GET' });
    const rows = Array.isArray(data?.values) ? data.values : [];

    const hasHeader =
      rows.length > 0 &&
      String(rows[0][0] || '')
        .toLowerCase()
        .includes('ip');

    const startIdx = hasHeader ? 1 : 0;
    const sheetMap = new Map();
    const list = [];

    for (let i = startIdx; i < rows.length; i++) {
      const row = rows[i] || [];
      const ip = String(row[0] ?? '').replace(/^'/, '').trim();
      if (!ip) continue;
      // Primary order: IP_Address (A), Total_Fetches (B), Last_Fetch_Time (C)
      const colBNum = Number.parseInt(row[1], 10);
      const colCNum = Number.parseInt(row[2], 10);
      const totalFetches = Number.isFinite(colBNum) && /^\d+$/.test(String(row[1] ?? '').trim())
        ? Math.max(0, colBNum)
        : Math.max(0, colCNum || 0);
      const lastFetchTime = Number.isFinite(colBNum) && /^\d+$/.test(String(row[1] ?? '').trim())
        ? String(row[2] ?? '').trim()
        : String(row[1] ?? '').trim();

      const entry = {
        rowNumber: i + 1,
        ip,
        totalFetches,
        lastFetchTime,
      };
      sheetMap.set(ip, entry);
      list.push(entry);
    }

    return { hasHeader, rawRowCount: rows.length, sheetMap, list };
  }

  /**
   * Compute a preview of pending append-only Google Sheets rows without writing yet
   * (used to populate the explicit confirmation dialog before syncing).
   */
  async function previewSync(accessToken) {
    const target = await resolveTargetSheet(accessToken);
    const existing = await readSheetRows(accessToken, target.sheetTitle);
    const localEntries = getEntries();

    let toAppend = 0;
    for (const entry of localEntries) {
      if (entry.pendingSyncFetches > 0) {
        toAppend += 1;
      }
    }

    return {
      target,
      sheetRows: existing.list,
      localEntries,
      pendingUpdates: 0,
      pendingAppends: toAppend,
      needsHeader: existing.rawRowCount === 0,
    };
  }

  /**
   * Append unsynced IP logs strictly after existing data in LogBSEB (gid=60461757)
   * with columns [IP_Address, Total_Fetches, Last_Fetch_Time] using RAW input.
   */
  async function syncToSheet(accessToken) {
    const target = await resolveTargetSheet(accessToken);
    const existing = await readSheetRows(accessToken, target.sheetTitle);
    const quotedTab = quoteSheetName(target.sheetTitle);

    const rowsToAppend = [];
    const syncedSnapshot = [];

    if (existing.rawRowCount === 0) {
      rowsToAppend.push(['IP_Address', 'Total_Fetches', 'Last_Fetch_Time']);
    }

    for (const entry of records.values()) {
      const delta = Math.max(0, entry.totalFetches - entry.syncedFetches);
      if (delta > 0) {
        rowsToAppend.push([
          neutralizeCell(entry.ip),
          entry.totalFetches,
          neutralizeCell(entry.lastFetchTime),
        ]);
        syncedSnapshot.push({ ip: entry.ip, targetSynced: entry.totalFetches });
      }
    }

    if (rowsToAppend.length > 0) {
      const appendRange = encodeURIComponent(`${quotedTab}!A:C`);
      await sheetsRequest(
        `${SHEETS_API_BASE}/${TARGET_SPREADSHEET_ID}/values/${appendRange}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        accessToken,
        {
          method: 'POST',
          body: JSON.stringify({
            values: rowsToAppend,
          }),
        }
      );
    }

    // Mark synced fetch totals after Sheets API confirms append succeeded
    for (const item of syncedSnapshot) {
      const rec = records.get(item.ip);
      if (rec) {
        rec.syncedFetches = Math.max(rec.syncedFetches, item.targetSynced);
      }
    }
    flushToDisk();

    const refreshed = await readSheetRows(accessToken, target.sheetTitle);

    return {
      target,
      updatedRows: 0,
      appendedRows: syncedSnapshot.length,
      totalSheetRows: refreshed.list.length,
      sheetRows: refreshed.list,
      syncedAt: formatIstTimestamp(new Date()),
    };
  }

  loadFromDisk();

  return {
    recordFetch,
    getEntries,
    resolveTargetSheet,
    previewSync,
    syncToSheet,
  };
}
