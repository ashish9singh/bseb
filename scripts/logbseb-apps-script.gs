/**
 * BSEBWALA.IN — Google Apps Script Web App for LogBSEB IP Logger
 * --------------------------------------------------------------------------
 * Target Spreadsheet ID : 1cjcqNGr7nDOP29VLc8EacRBaQx1o3ve60xZVJCMVt1M
 * Target Sheet Tab      : LogBSEB (gid = 60461757)
 * Behavior              : Strictly appends [IP_Address, Total_Fetches, Last_Fetch_Time]
 *                         after existing rows (never overwrites existing data).
 *
 * SETUP (1 minute):
 * 1. Open your Google Sheet -> Extensions -> Apps Script.
 * 2. Paste this entire code into Code.gs and click Save.
 * 3. Click Deploy -> New deployment -> Select type: Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Click Deploy, authorize once, copy the Web App URL (https://script.google.com/macros/s/.../exec),
 *    and paste it into APPS_SCRIPT_LOG_URL in index.html.
 */

const SPREADSHEET_ID = '1cjcqNGr7nDOP29VLc8EacRBaQx1o3ve60xZVJCMVt1M';
const TARGET_GID = 60461757;
const FALLBACK_SHEET_NAME = 'LogBSEB';

function safeCell(value) {
  var str = String(value == null ? '' : value).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return /^[=+\-@\t\r]/.test(str) ? "'" + str : str;
}

function getTargetSheet() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].getSheetId() === TARGET_GID) {
      return sheets[i];
    }
  }
  return ss.getSheetByName(FALLBACK_SHEET_NAME) || ss.insertSheet(FALLBACK_SHEET_NAME);
}

function formatIstNow() {
  return Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm:ss') + ' IST';
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var ip = String(params.IP_Address || '').trim();
    if (!ip || !/^[0-9a-fA-F:.]{2,45}$/.test(ip)) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Invalid IP' }))
        .setMimeType(ContentService.MimeType.JSON);
    }

    var sheet = getTargetSheet();
    var lastRow = sheet.getLastRow();

    // Add header row only if the sheet is completely empty
    if (lastRow === 0) {
      sheet.appendRow(['IP_Address', 'Total_Fetches', 'Last_Fetch_Time']);
      lastRow = 1;
    }

    // Count existing entries for this IP in Column A so Total_Fetches is accurate across all browsers
    var existingCount = 0;
    if (lastRow > 1) {
      var ipColumn = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (var r = 0; r < ipColumn.length; r++) {
        if (String(ipColumn[r][0] || '').replace(/^'/, '').trim() === ip) {
          existingCount += 1;
        }
      }
    }

    var clientCount = parseInt(params.Total_Fetches, 10) || 1;
    var totalFetches = Math.max(existingCount + 1, clientCount);
    var lastFetchTime = String(params.Last_Fetch_Time || '').trim() || formatIstNow();

    // Strictly append after existing data (never overwrites existing rows)
    sheet.appendRow([safeCell(ip), totalFetches, safeCell(lastFetchTime)]);

    return ContentService.createTextOutput(
      JSON.stringify({
        ok: true,
        IP_Address: ip,
        Total_Fetches: totalFetches,
        Last_Fetch_Time: lastFetchTime,
      })
    ).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ ok: false, error: String(err) })
    ).setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}
