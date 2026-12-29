const { app, BrowserWindow, ipcMain, session, screen, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const {
  getChromeUserAgent,
  SPOOF_CHROME_MAJOR,
  syncChromeVersionFromSystem,
  getStealthInjectSource,
  applyCommandLineStealth,
} = require('./stealth');
const profileStore = require('./profile-store');
const sessionManager = require('./session-manager');
const trainService = require('./train-service');
const inputEngine = require('./input-engine');
const chromeRunner = require('./chrome-runner');
const directBookingHost = require('./direct-booking-host');
const licenseGate = require('./license-gate');
const { createLicenseProvider, uploadBookingCapture, fetchPortalSupportLinks } = require('./license-api');
const supportLinks = require('./support-links');
const oceanUpdater = require('./ocean-updater');
const {
  LAYOUT,
  MAX_PAIRS_PER_JOURNEY,
  positionToolbarShell,
  multiPanelBounds,
  ticketRowBounds,
  getWorkArea,
  centerBounds,
  clampSize,
  getModalBounds,
} = require('./window-layout');

/**
 * Register the live HMR license provider (HTTP lives in license-api.js, main process only).
 * Done at module load, before any window — and therefore any activation or verification
 * request — can exist. The version getter is lazy, so it is safe before app 'ready'.
 */
licenseGate.setLicenseProvider(
  createLicenseProvider({
    getAppVersion: () => app.getVersion(),
  })
);

/** App / shortcut / taskbar icon (build/icon.ico preferred). */
function getAppIconPath() {
  const candidates = [
    path.join(__dirname, 'build', 'icon.ico'),
    path.join(__dirname, 'icon.ico'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (_) {}
  }
  return undefined;
}
const APP_ICON = getAppIconPath();

/**
 * Preserve existing %APPDATA%\SPEED PRO or %APPDATA%\HUMERA PRO profile/license/SQLite data
 * when upgrading to TATKAL PRO so saved credentials, tickets, installation ID, and license keys remain intact.
 */
(function preserveLegacyUserDataDir() {
  try {
    if (process.argv.some((a) => String(a).startsWith('--user-data-dir='))) return;
    const appDataDir = app.getPath('appData');
    const tatkalDir = path.join(appDataDir, 'TATKAL PRO');
    const tatkalHasData =
      fs.existsSync(path.join(tatkalDir, 'ocean-data', 'ocean.sqlite')) ||
      fs.existsSync(path.join(tatkalDir, 'license-state.json'));
    if (tatkalHasData) return;
    for (const folder of ['SPEED PRO', 'HUMERA PRO']) {
      const candidate = path.join(appDataDir, folder);
      const hasData =
        fs.existsSync(path.join(candidate, 'ocean-data', 'ocean.sqlite')) ||
        fs.existsSync(path.join(candidate, 'license-state.json'));
      if (hasData) {
        app.setPath('userData', candidate);
        return;
      }
    }
  } catch (_) {}
})();

let controlWindow = null;
let modalWindow = null;
let trainResultsWindow = null;
let pendingTrainQuery = null;
let pendingTrainSelection = null;
let pendingNewBookDraft = false;
let chromeUA = '';
/** @type {import('electron').BrowserWindow | null} */
let phonePeTestWindow = null;
/** @type {import('electron').BrowserWindow | null} */
let licenseWindow = null;
/** @type {import('electron').BrowserWindow | null} */
let newsWindow = null;
/** True only after a successful LIVE server verification in this launch. */
let licenseUnlocked = false;
let mainAppOpened = false;
/** license:activate is running (blocks double submits). */
let activationInFlight = false;
/** A definitive rejection arrived while booking runs are open: lock once they finish. */
let licenseLockPending = false;
let licenseLockTimer = null;
/** Absolute path of the generated stealth preload (under userData); '' if generation failed. */
let stealthPreloadPath = '';
/** @type {null | { news: object, leftDays: number|null, appVersion: string }} */
let pendingNewsPayload = null;

/** Isolated PhonePe test window — unrelated to license / startup authorisation. */
const TEST_PHONEPE_START = process.argv.includes('--test-phonepe-start');

/**
 * The main app may open only after a successful live license verification
 * (startup auto-verify of the saved key, or license:activate). There is no
 * local-mode, CLI or env bypass, and cached data never authorises the app.
 */
function isMainAppAuthorized() {
  return licenseUnlocked;
}

/** @type {Map<string, import('electron').BrowserWindow>} */
const ticketPanelWindows = new Map();
/** journeyId → Map(pairIndex → credentialId) — one IRCTC ID per pair, list order */
/** @type {Map<string, Map<number, string>>} */
const pairCredentialAssign = new Map();
/** Floating Scan&Pay QR — separate window on top of panel (panel size unchanged) */
/** @type {Map<string, import('electron').BrowserWindow>} */
const panelQrWindows = new Map();

function getPairCredMap(journeyId) {
  if (!pairCredentialAssign.has(journeyId)) {
    pairCredentialAssign.set(journeyId, new Map());
  }
  return pairCredentialAssign.get(journeyId);
}

function clearPairCredentials(journeyId) {
  pairCredentialAssign.delete(journeyId);
}

function releasePairCredential(journeyId, pairIndex) {
  getPairCredMap(journeyId).delete(Number(pairIndex) || 1);
}

/**
 * IRCTC IDs in use across ALL open ticket panels (global lock).
 * Optional except = this panel's own current slot (not counted as used).
 */
function collectUsedCredentialIds(exceptJourneyId, exceptPairIndex) {
  const used = new Set();
  const exceptPi =
    exceptPairIndex != null ? Math.max(1, Number(exceptPairIndex) || 1) : null;
  for (const [jid, map] of pairCredentialAssign.entries()) {
    for (const [pi, id] of map.entries()) {
      if (!id) continue;
      if (
        exceptJourneyId != null &&
        jid === exceptJourneyId &&
        exceptPi != null &&
        Number(pi) === exceptPi
      ) {
        continue;
      }
      used.add(id);
    }
  }
  return used;
}

function refreshAllTicketPanels() {
  for (const jid of listOpenJourneyIdsInOrder()) {
    refreshTicketPanels(jid);
  }
}

/**
 * Assign IRCTC IDs from list start. Already-taken IDs skipped (global — all panels).
 * No reuse fallback — free ID na mile to empty (pair/ticket open blocked separately).
 * Returns credentialId for this pair.
 */
function assignCredentialForPair(journeyId, pairIndex, credentials) {
  const list = Array.isArray(credentials) ? credentials : [];
  const pi = Math.max(1, Number(pairIndex) || 1);
  const map = getPairCredMap(journeyId);
  const cur = map.get(pi);
  if (cur && list.some((c) => c.id === cur)) {
    return cur;
  }
  const used = collectUsedCredentialIds(journeyId, pi);
  for (const c of list) {
    if (c?.id && !used.has(c.id)) {
      map.set(pi, c.id);
      return c.id;
    }
  }
  map.delete(pi);
  return '';
}

/** True if at least one ACTIVE IRCTC ID is still free (global — all open panels). */
function hasFreeCredentialForNextPair(_journeyId) {
  const list = profileStore.listActiveCredentials();
  const used = collectUsedCredentialIds();
  return list.some((c) => c?.id && !used.has(c.id));
}

/** User picked an ID on a pair — steal from any other panel if needed, then refill. */
function setPairCredential(journeyId, pairIndex, credentialId, credentials) {
  const pi = Math.max(1, Number(pairIndex) || 1);
  const id = String(credentialId || '');
  const map = getPairCredMap(journeyId);
  if (!id) {
    map.delete(pi);
    return;
  }
  for (const [jid, otherMap] of pairCredentialAssign.entries()) {
    for (const [otherPi, otherId] of [...otherMap.entries()]) {
      if (jid === journeyId && Number(otherPi) === pi) continue;
      if (otherId === id) otherMap.delete(otherPi);
    }
  }
  map.set(pi, id);
  // Re-fill any open pair that lost its ID (all tickets)
  for (const jid of listOpenJourneyIdsInOrder()) {
    for (const openPi of listOpenPairIndexes(jid)) {
      if (!getPairCredMap(jid).has(openPi)) {
        assignCredentialForPair(jid, openPi, credentials);
      }
    }
  }
}

function panelKey(journeyId, pairIndex) {
  return `${journeyId}-${pairIndex || 1}`;
}

function closePanelQrPopup(key) {
  const w = panelQrWindows.get(key);
  if (w && !w.isDestroyed()) {
    try {
      w.close();
    } catch (_) {}
  }
  panelQrWindows.delete(key);
}

function emitPanelStatus(journeyId, pairIndex, message) {
  if (!journeyId || message == null) return;
  const key = panelKey(journeyId, pairIndex);
  const win = ticketPanelWindows.get(key);
  if (win && !win.isDestroyed()) {
    win.webContents.send('panel:status', {
      message: String(message),
      ts: Date.now(),
    });
  }
}

function emitPanelDocumentStatus(journeyId, pairIndex, payload) {
  if (!journeyId) return;
  const key = panelKey(journeyId, pairIndex);
  const win = ticketPanelWindows.get(key);
  if (win && !win.isDestroyed()) {
    try {
      win.webContents.send('panel:doc-status', {
        journeyId,
        pairIndex: pairIndex || 1,
        ...(payload || {}),
      });
    } catch (_) {}
  }
}

/**
 * Direct API / APP booking success — LOCAL completion only.
 * Order: mark IRCTC ID BOOKED -> SQLite history -> history broadcast -> local ERS PDF.
 * Nothing here waits on, or sends data to, any external reporting server.
 */
async function handleOceanApiBookingSuccess(sessionId, pnr, fullData) {
  const entry = sessionManager.getRun(sessionId);
  if (!entry?.meta) return;
  // Run-once guard. Flag name kept unchanged for compatibility with other modules.
  if (entry.meta.oceanSuccessUploadDone) return;
  entry.meta.oceanSuccessUploadDone = true;

  const journeyId = entry.meta.journeyId;
  const pairIndex = entry.meta.pairIndex || 1;

  // STAR-style: mark IRCTC ID BOOKED so only ACTIVE IDs stay in panel dropdowns
  try {
    const cred = entry.bundle?.credential || {};
    const marked = profileStore.markCredentialBooked({
      id: cred.id,
      username: cred.username || cred.name || '',
    });
    if (marked) {
      console.log('[HUMERA Cred] marked BOOKED', marked.username || marked.name || marked.id);
      entry.meta.credentialBooked = true;
      // Other open panels: drop BOOKED id from assign map + refresh dropdowns
      // (skip this success panel so Success UI stays)
      try {
        const bookedId = marked.id;
        const exceptKey = panelKey(journeyId, pairIndex);
        for (const map of pairCredentialAssign.values()) {
          for (const [pi, cid] of [...map.entries()]) {
            if (cid === bookedId) map.delete(pi);
          }
        }
        const activeCreds = profileStore.listActiveCredentials();
        for (const jid of listOpenJourneyIdsInOrder()) {
          for (const pi of listOpenPairIndexes(jid)) {
            const key = `${jid}-${pi}`;
            if (key === exceptKey) continue;
            if (!getPairCredMap(jid).has(pi)) {
              assignCredentialForPair(jid, pi, activeCreds);
            }
            const w = ticketPanelWindows.get(key);
            if (w && !w.isDestroyed()) {
              sendPanelInit(w, buildPanelInitPayload(jid, pi));
            }
          }
        }
      } catch (e) {
        console.warn('[HUMERA Cred] panel refresh after BOOKED failed:', e?.message || e);
      }
    } else {
      console.warn('[HUMERA Cred] BOOKED mark skipped — credential not found');
    }
  } catch (e) {
    console.warn('[HUMERA Cred] BOOKED mark failed:', e?.message || e);
  }

  try {
    const bookingHistory = require('./booking-history');
    const journey = entry.bundle?.journey || {};
    const cred = entry.bundle?.credential || {};
    const pay = entry.bundle?.payment || {};
    const dtoData = fullData || entry.meta.bookingFullData || null;
    const star = bookingHistory.mapStarHistoryFields(dtoData, {
      pnr,
      userId: cred.username || cred.name || '',
      bankFallback: pay.name || pay.paymentMethod || pay.vpa || '',
      journey,
    });
    const row = profileStore.addBookingHistory({
      ...star,
      engine: entry.meta.uiEngine || entry.meta.engine || '',
      mode: entry.meta.mode || '',
      journeyName: journey.name || star.ticketName || '',
    });
    broadcastBookingHistory(row);
    console.log('[HUMERA History] saved', row.pnr, row.ticketName, row.fare);

    // STAR-style ERS PDF (Direct / APP full_data — support wrapped or direct DTO)
    const hasPrintableDto = Boolean(
      dtoData &&
        (dtoData.bookingResponseDTO ||
          dtoData.data?.bookingResponseDTO ||
          dtoData.pnrNumber),
    );
    if (hasPrintableDto) {
      emitPanelDocumentStatus(journeyId, pairIndex, { state: 'saving' });
      setImmediate(() => {
        try {
          const ticketPrinter = require('./ticket-printer');
          Promise.resolve(ticketPrinter.printTicket(dtoData))
            .then((r) => {
              if (r?.ok) {
                console.log('[TATKAL Print] OK', r.path);
                emitPanelDocumentStatus(journeyId, pairIndex, { state: 'saved', path: r.path });
              } else {
                const errMsg = r?.error || 'PDF save failed';
                console.warn('[TATKAL Print]', errMsg);
                emitPanelDocumentStatus(journeyId, pairIndex, { state: 'error', error: errMsg });
              }
            })
            .catch((e) => {
              const errMsg = e?.message || String(e);
              console.warn('[TATKAL Print]', errMsg);
              emitPanelDocumentStatus(journeyId, pairIndex, { state: 'error', error: errMsg });
            });
        } catch (e) {
          const errMsg = e?.message || String(e);
          console.warn('[TATKAL Print] load failed', errMsg);
          emitPanelDocumentStatus(journeyId, pairIndex, { state: 'error', error: errMsg });
        }
      });
    } else {
      emitPanelDocumentStatus(journeyId, pairIndex, {
        state: 'error',
        error: 'Ticket details unavailable for PDF export',
      });
    }
    // Non-blocking booking success visual capture -> Seller & upline portal gallery
    try {
      const savedLic = licenseGate.getSavedLicense();
      const licKey = String(savedLic?.key || '').trim();
      if (licKey) {
        setTimeout(async () => {
          try {
            const targetKey = panelKey(journeyId, pairIndex);
            const capWin =
              (ticketPanelWindows.get(targetKey) && !ticketPanelWindows.get(targetKey).isDestroyed()
                ? ticketPanelWindows.get(targetKey)
                : null) ||
              (controlWindow && !controlWindow.isDestroyed() ? controlWindow : null);
            if (!capWin) return;
            const img = await capWin.webContents.capturePage();
            const pngBuf = img.toPNG();
            if (!pngBuf || pngBuf.length === 0) return;
            const machine = await licenseGate.getMachineId();
            const dto = dtoData?.bookingResponseDTO || dtoData || {};
            const up = await uploadBookingCapture({
              key: licKey,
              uuid: machine.uuid,
              hardwareUuid: machine.hardwareUuid,
              deviceName: machine.deviceName,
              pnr: row.pnr || pnr,
              ticketName: row.ticketName || '',
              trainNo: dto.trainNumber || journey.trainNo || '',
              from: row.from || dto.fromStnCode || journey.from || '',
              to: row.to || dto.destStnCode || journey.to || '',
              fare: row.fare || '',
              irctcUser: row.userId || cred.username || '',
              imageBuffer: pngBuf,
              contentType: 'image/png',
            });
            if (up?.ok) {
              console.log('[HUMERA Capture] uploaded', up.capture?.file_name || row.pnr);
            } else {
              console.warn('[HUMERA Capture] skipped/failed:', up?.error || 'unknown');
            }
          } catch (capErr) {
            console.warn('[HUMERA Capture]', capErr?.message || capErr);
          }
        }, 750);
      }
    } catch (_) {}
  } catch (e) {
    console.warn('[HUMERA History] save failed:', e?.message || e);
  }
}

function broadcastBookingHistory(latest) {
  const payload = {
    items: profileStore.listBookingHistory({ limit: 100 }),
    latest: latest || null,
  };
  try {
    if (controlWindow && !controlWindow.isDestroyed()) {
      controlWindow.webContents.send('history:updated', payload);
    }
  } catch (_) {}
  try {
    if (modalWindow && !modalWindow.isDestroyed()) {
      modalWindow.webContents.send('history:updated', payload);
    }
  } catch (_) {}
}

function emitPanelPtFare(journeyId, pairIndex, payload) {
  if (!journeyId) return;
  const key = panelKey(journeyId, pairIndex);
  const win = ticketPanelWindows.get(key);
  if (win && !win.isDestroyed()) {
    win.webContents.send('panel:pt-fare', {
      ...(payload || {}),
      ts: Date.now(),
    });
  }
}

function stationCodeShort(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const parts = s.split(' - ');
  if (parts.length > 1) return parts[parts.length - 1].trim().toUpperCase();
  if (/^[A-Z]{2,5}$/i.test(s)) return s.toUpperCase();
  if (s.length <= 5) return s.toUpperCase();
  return s.slice(0, 4).toUpperCase();
}

function formatMoneyAmt(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return '';
  return n.toFixed(2);
}

/** Caption under QR: Pay Using QR :- BWN_KAN Amt= ₹ 31.80 */
function buildQrPayCaption(journeyId, pairIndex, opts = {}) {
  let from = '';
  let to = '';
  try {
    const journey = journeyId ? profileStore.getJourney(journeyId) : null;
    from = stationCodeShort(journey?.from);
    to = stationCodeShort(journey?.to);
  } catch (_) {}
  const route = from && to ? `${from}_${to}` : from || to || '';

  let amount = formatMoneyAmt(opts.amount);
  if (!amount) {
    try {
      const runs = sessionManager.listRuns() || [];
      const pi = Math.max(1, Number(pairIndex) || 1);
      const hit = runs.find(
        (r) =>
          r.journeyId === journeyId && Math.max(1, Number(r.pairIndex) || 1) === pi
      );
      amount = formatMoneyAmt(hit?.lastFare);
      if (!amount && hit?.statusMessage) {
        const m = String(hit.statusMessage).match(
          /(?:Available|AVL|RAC|WL)-\d+\s*\|\s*([\d.]+)/i
        );
        if (m) amount = formatMoneyAmt(m[1]);
      }
      // fallback: any run on this journey with lastFare
      if (!amount) {
        const any = runs.find((r) => r.journeyId === journeyId && r.lastFare);
        amount = formatMoneyAmt(any?.lastFare);
      }
    } catch (_) {}
  }

  // Internal run meta (listRuns may omit lastFare)
  if (!amount && journeyId) {
    try {
      for (const r of sessionManager.listRuns() || []) {
        if (r.journeyId !== journeyId) continue;
        const entry = sessionManager.getRun(r.sessionId);
        const fare = entry?.meta?.lastFare;
        amount = formatMoneyAmt(fare);
        if (amount) break;
      }
    } catch (_) {}
  }

  const parts = ['Pay Using QR :-'];
  if (route) parts.push(route);
  if (amount) parts.push(`Amt= ₹ ${amount}`);
  return parts.join(' ');
}

function emitPanelQr(journeyId, pairIndex, qrBase64, opts = {}) {
  if (!journeyId || !qrBase64) return;
  const key = panelKey(journeyId, pairIndex);
  const panel = ticketPanelWindows.get(key);

  let src = String(qrBase64 || '').trim();
  if (!src) return;
  if (!src.startsWith('data:')) {
    src = `data:image/png;base64,${src.replace(/^data:image\/[a-zA-Z+]+;base64,/, '')}`;
  }

  closePanelQrPopup(key);

  const caption = buildQrPayCaption(journeyId, pairIndex, opts);
  const size = LAYOUT.qrPopup || { width: 280, height: 332 };
  const wa = getWorkArea(screen.getPrimaryDisplay());
  let x = Math.round(wa.x + (wa.width - size.width) / 2);
  let y = Math.round(wa.y + (wa.height - size.height) / 2);
  if (panel && !panel.isDestroyed()) {
    const b = panel.getBounds();
    x = Math.round(b.x + (b.width - size.width) / 2);
    y = Math.round(b.y + (b.height - size.height) / 2);
    x = Math.max(wa.x, Math.min(x, wa.x + wa.width - size.width));
    y = Math.max(wa.y, Math.min(y, wa.y + wa.height - size.height));
  }

  const win = new BrowserWindow({
    width: size.width,
    height: size.height,
    x,
    y,
    resizable: false,
    maximizable: false,
    minimizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    autoHideMenuBar: true,
    title: 'Scan & Pay',
    backgroundColor: '#ffffff',
    parent: panel && !panel.isDestroyed() ? panel : undefined,
    modal: false,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  panelQrWindows.set(key, win);
  win.on('closed', () => {
    panelQrWindows.delete(key);
  });

  const safeSrc = src.replace(/"/g, '&quot;');
  const safeCap = String(caption || 'Pay Using QR')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/>
<title>Scan &amp; Pay</title>
<style>
  html,body{margin:0;height:100%;background:#fff;display:flex;flex-direction:column;
    align-items:stretch;justify-content:flex-start;font-family:Segoe UI,Arial,sans-serif;}
  .qr-wrap{flex:1;display:flex;align-items:center;justify-content:center;padding:8px 8px 4px;}
  img{width:240px;height:240px;object-fit:contain;background:#fff;}
  .cap{flex-shrink:0;background:#e8e8e8;color:#111;font-size:12px;font-weight:600;
    line-height:1.25;padding:8px 10px;border-top:1px solid #d0d0d0;text-align:left;}
</style></head><body>
  <div class="qr-wrap"><img alt="QR" src="${safeSrc}"/></div>
  <div class="cap">${safeCap}</div>
</body></html>`;

  win
    .loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    .catch((e) => console.warn('[HUMERA] QR popup load failed', e.message || e));
  win.once('ready-to-show', () => {
    try {
      win.show();
      win.focus();
    } catch (_) {}
  });

  if (panel && !panel.isDestroyed()) {
    try {
      panel.show();
    } catch (_) {}
  }
}

function emitPanelQrHide(journeyId, pairIndex) {
  if (!journeyId) return;
  closePanelQrPopup(panelKey(journeyId, pairIndex));
}

function resolvePanelFromRunSession(sessionId) {
  if (!sessionId) return null;
  const base = String(sessionId).replace(/-(phonepe|paytm)$/i, '');
  const entry = sessionManager.getRun(base);
  if (!entry || !entry.meta) return null;
  return {
    journeyId: entry.meta.journeyId,
    pairIndex: entry.meta.pairIndex || 1,
  };
}

applyCommandLineStealth();

const STEALTH_PRELOAD_FILENAME = 'preload-stealth.generated.js';

/** Writable location for the generated preload — never inside app.asar. */
function resolveStealthPreloadPath() {
  return path.join(app.getPath('userData'), 'stealth', STEALTH_PRELOAD_FILENAME);
}

/**
 * Generate the stealth frame preload under app.getPath('userData').
 * Builder contract (stealth-preload-build.js):
 *   writeStealthPreload(outputPath: string): string
 *   -> writes the file at outputPath (creating parent dirs) and RETURNS that absolute path.
 * Returns the verified path, or '' when generation failed (logged).
 */
function generateStealthPreloadInUserData(ver) {
  let target = '';
  try {
    target = path.resolve(resolveStealthPreloadPath());
    if (/\.asar([\\/]|$)/i.test(target)) {
      throw new Error(`refusing to write inside app.asar: ${target}`);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
  } catch (e) {
    console.error('[HUMERA Stealth] cannot prepare userData output path:', e?.message || e);
    return '';
  }
  try {
    const written = require('./stealth-preload-build').writeStealthPreload(target);
    const resolved = typeof written === 'string' && written ? path.resolve(written) : '';
    if (resolved !== target) {
      console.error(
        '[HUMERA Stealth] stealth-preload-build.js did not write to the requested userData path',
        { requested: target, returned: written === undefined ? '(undefined)' : written },
        '— builder must implement writeStealthPreload(outputPath) and return outputPath'
      );
      return '';
    }
    if (!fs.existsSync(resolved)) {
      console.error('[HUMERA Stealth] builder reported success but file is missing:', resolved);
      return '';
    }
    console.log(
      '[HUMERA Stealth] frame preload generated for Chrome',
      (ver && ver.full) || SPOOF_CHROME_MAJOR,
      '->',
      resolved
    );
    return resolved;
  } catch (e) {
    console.error('[HUMERA Stealth] preload generate failed:', e?.message || e);
    return '';
  }
}

function positionControlShellForUi(win, opts) {
  positionToolbarShell(win, opts);
}

function flushPendingTrainSelection() {
  if (!pendingTrainSelection || !modalWindow || modalWindow.isDestroyed()) return;
  modalWindow.webContents.send('train:selected', pendingTrainSelection);
  pendingTrainSelection = null;
}

function flushPendingNewBookDraft() {
  if (!pendingNewBookDraft || !modalWindow || modalWindow.isDestroyed()) return;
  const send = () => {
    if (!modalWindow || modalWindow.isDestroyed()) return;
    modalWindow.webContents.send('book:new-draft');
  };
  send();
  // Retry — renderer may still be wiring listeners on first paint
  setTimeout(send, 80);
  setTimeout(send, 250);
  pendingNewBookDraft = false;
}

function deliverTrainSelection(payload) {
  const data = payload || {};
  if (modalWindow && !modalWindow.isDestroyed()) {
    modalWindow.webContents.send('train:selected', data);
    modalWindow.focus();
    return;
  }
  pendingTrainSelection = data;
  openModalShell('book');
}

function openModalShell(modalName) {
  const name = String(modalName || 'tickets').trim() || 'tickets';
  const modalKind = name === 'book' ? 'book' : 'default';
  const { bounds, minWidth, minHeight } = getModalBounds(modalKind);

  if (modalWindow && !modalWindow.isDestroyed()) {
    try {
      modalWindow.setBackgroundColor('#071426');
    } catch (_) {}
    try {
      // Tickets→Edit Book: same window reused — resize so book layout matches New Ticket
      modalWindow.setMinimumSize(minWidth, minHeight);
      modalWindow.setBounds(bounds, false);
    } catch (_) {}
    modalWindow.webContents.send('shell:open-modal', name);
    modalWindow.focus();
    flushPendingTrainSelection();
    flushPendingNewBookDraft();
    return { ok: true, reused: true };
  }

  modalWindow = new BrowserWindow({
    ...bounds,
    minWidth,
    minHeight,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: '#071426',
    hasShadow: true,
    resizable: true,
    autoHideMenuBar: true,
    title: 'TATKAL PRO',
    ...(APP_ICON ? { icon: APP_ICON } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-ui.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  modalWindow.once('ready-to-show', () => modalWindow.show());
  modalWindow.webContents.on('did-finish-load', () => {
    if (modalWindow && !modalWindow.isDestroyed()) {
      modalWindow.webContents.send('shell:open-modal', name);
      flushPendingTrainSelection();
      flushPendingNewBookDraft();
    }
  });
  modalWindow.on('closed', () => {
    modalWindow = null;
  });
  modalWindow.loadFile(path.join(__dirname, 'index.html'), {
    query: { view: 'modal', modal: name },
  });
  return { ok: true };
}

function closeModalShell() {
  if (modalWindow && !modalWindow.isDestroyed()) {
    modalWindow.close();
  }
  return { ok: true };
}

function openPhonePeTestWindow() {
  if (phonePeTestWindow && !phonePeTestWindow.isDestroyed()) {
    phonePeTestWindow.focus();
    return;
  }
  phonePeTestWindow = new BrowserWindow({
    width: 520,
    height: 720,
    show: false,
    title: 'TATKAL PRO — Test PhonePe start_process',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload-test-phonepe.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  phonePeTestWindow.once('ready-to-show', () => phonePeTestWindow.show());
  phonePeTestWindow.on('closed', () => {
    phonePeTestWindow = null;
  });
  phonePeTestWindow.loadFile(path.join(__dirname, 'test-phonepe-start.html'));
}

function openMainApp() {
  if (!isMainAppAuthorized()) {
    console.warn('[HUMERA] Main app blocked — startup not authorised');
    return;
  }
  if (TEST_PHONEPE_START) {
    openPhonePeTestWindow();
    return;
  }
  mainAppOpened = true;
  if (!controlWindow || controlWindow.isDestroyed()) {
    createControlWindow();
  } else {
    try {
      controlWindow.show();
      controlWindow.focus();
    } catch (_) {}
  }
}

function hasNewsContent(payload) {
  if (!payload) return false;
  return (payload.news?.items || []).length > 0;
}

function openNewsOrMain(raw) {
  if (!isMainAppAuthorized()) return;
  if (raw && (typeof raw.supportTelegram === 'string' || typeof raw.supportWhatsapp === 'string')) {
    try {
      const uiPatch = {};
      if (typeof raw.supportTelegram === 'string') uiPatch.supportTelegram = raw.supportTelegram.trim();
      if (typeof raw.supportWhatsapp === 'string') uiPatch.supportWhatsapp = raw.supportWhatsapp.trim();
      profileStore.setUiState(uiPatch);
    } catch (_) {}
  }
  pendingNewsPayload = licenseGate.buildNewsPayload(raw);
  if (!hasNewsContent(pendingNewsPayload)) {
    pendingNewsPayload = null;
    openMainApp();
    return;
  }
  createNewsWindow();
}

function closeNewsWindow() {
  if (newsWindow && !newsWindow.isDestroyed()) {
    try {
      newsWindow.close();
    } catch (_) {}
  }
  newsWindow = null;
}

function createNewsWindow() {
  if (newsWindow && !newsWindow.isDestroyed()) {
    newsWindow.focus();
    return newsWindow;
  }

  const wa = getWorkArea(screen.getPrimaryDisplay());
  const size = LAYOUT.news || { width: 984, height: 680 };
  const { width, height } = clampSize(size.width, size.height, wa, 0.92);
  const bounds = centerBounds(wa, width, height);

  newsWindow = new BrowserWindow({
    width,
    height,
    x: bounds.x,
    y: bounds.y,
    useContentSize: true,
    minWidth: size.minWidth || 680,
    minHeight: size.minHeight || 520,
    resizable: true,
    maximizable: false,
    show: false,
    autoHideMenuBar: true,
    title: 'TATKAL PRO',
    backgroundColor: '#071426',
    ...(APP_ICON ? { icon: APP_ICON } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-news.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  newsWindow.once('ready-to-show', () => {
    try {
      newsWindow.setAlwaysOnTop(true);
      newsWindow.show();
      newsWindow.focus();
    } catch (_) {}
  });
  newsWindow.on('closed', () => {
    newsWindow = null;
    pendingNewsPayload = null;
    if (licenseUnlocked && !mainAppOpened) {
      app.quit();
    }
  });
  newsWindow.loadFile(path.join(__dirname, 'news.html')).catch((err) => {
    console.error('[HUMERA] news UI load failed', err);
    if (licenseUnlocked) openMainApp();
  });
  return newsWindow;
}

function closeLicenseWindow() {
  if (licenseWindow && !licenseWindow.isDestroyed()) {
    try {
      licenseWindow.close();
    } catch (_) {}
  }
  licenseWindow = null;
}

function createLicenseWindow() {
  if (licenseWindow && !licenseWindow.isDestroyed()) {
    licenseWindow.focus();
    return licenseWindow;
  }

  const wa = getWorkArea(screen.getPrimaryDisplay());
  const size = LAYOUT.license || { width: 460, height: 420 };
  const { width, height } = clampSize(size.width, size.height, wa, 0.9);
  const bounds = centerBounds(wa, width, height);

  licenseWindow = new BrowserWindow({
    width,
    height,
    x: bounds.x,
    y: bounds.y,
    useContentSize: true,
    minWidth: size.minWidth || 420,
    minHeight: size.minHeight || 380,
    resizable: false,
    maximizable: false,
    minimizable: false,
    show: false,
    autoHideMenuBar: true,
    title: 'TATKAL PRO',
    backgroundColor: '#050a14',
    ...(APP_ICON ? { icon: APP_ICON } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-license.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  licenseWindow.once('ready-to-show', () => {
    try {
      licenseWindow.show();
      licenseWindow.focus();
    } catch (_) {}
  });
  licenseWindow.on('closed', () => {
    licenseWindow = null;
    if (!licenseUnlocked) {
      // User closed license without unlock → quit
      app.quit();
    }
  });
  licenseWindow.loadFile(path.join(__dirname, 'license.html')).catch((err) => {
    console.error('[HUMERA] license UI load failed', err);
  });
  return licenseWindow;
}

/* ───────────────────────── license gate (startup + lock) ───────────────────────── */

/** Short, single-line, bounded text for dialogs. Provider reasons never contain the key. */
function shortReason(result) {
  const r = String((result && result.reason) || '')
    .replace(/\s+/g, ' ')
    .trim();
  return r ? r.slice(0, 300) : 'unknown';
}

function showLicenseNotice(type, message, detail) {
  return dialog
    .showMessageBox({
      type,
      title: 'TATKAL PRO',
      message,
      detail,
      buttons: ['OK'],
      defaultId: 0,
      noLink: true,
    })
    .catch(() => {});
}

/** Number of open booking runs (listRuns = open sessions, as used by irctc:get-status). */
function activeRunCount() {
  try {
    return (sessionManager.listRuns() || []).length;
  } catch (_) {
    return 0;
  }
}

/**
 * Locks the app and asks for re-authentication. Only called when no booking run is open.
 * The license window is created FIRST so closing the other windows never triggers
 * window-all-closed → quit.
 */
function enforceLicenseLock(result) {
  if (licenseLockTimer) {
    clearInterval(licenseLockTimer);
    licenseLockTimer = null;
  }
  licenseLockPending = false;
  licenseUnlocked = false;
  mainAppOpened = false;
  pendingNewsPayload = null;

  createLicenseWindow();

  closeNewsWindow();
  for (const jid of listOpenJourneyIdsInOrder()) {
    closeTicketPanelsFor(jid);
  }
  closeModalShell();
  if (controlWindow && !controlWindow.isDestroyed()) {
    try {
      controlWindow.close();
    } catch (_) {}
  }

  if (result) {
    showLicenseNotice(
      'warning',
      'Your license is no longer valid.',
      `${shortReason(result)}\n\nEnter a valid license key to continue.`
    );
  }
}

/**
 * A live refresh returned a DEFINITIVE rejection (never called for temporary errors).
 * The app is marked locked right away. If booking runs are open, the visible lock is
 * deferred until they finish so an in-progress booking/payment is not cut off.
 */
function handleDefinitiveRejection(result) {
  licenseUnlocked = false;
  if (licenseLockPending) return;
  if (activeRunCount() === 0) {
    enforceLicenseLock(result);
    return;
  }
  licenseLockPending = true;
  showLicenseNotice(
    'warning',
    'Your license is no longer valid.',
    `${shortReason(result)}\n\nThe app will lock when your current booking run(s) finish. Please complete or stop them.`
  );
  licenseLockTimer = setInterval(() => {
    if (activeRunCount() === 0) enforceLicenseLock(null);
  }, 2000);
}

/** While a lock is pending, new booking runs are refused (existing runs are untouched). */
function lockPendingGuard() {
  return licenseLockPending
    ? { ok: false, error: 'License is no longer valid. Finish the current runs; the app will then lock.' }
    : null;
}

/**
 * STARTUP LICENSE GATE (replaces the old Phase 1 local startup).
 *  - No saved key            → license activation window; main app stays closed.
 *  - Saved key               → verified against the live server on EVERY launch.
 *      valid                 → unlock → openNewsOrMain(result.raw)
 *      definitive rejection  → stay locked → license activation window (+ notice)
 *      temporary failure     → retryable connection error (Retry / Quit); stay locked
 * Cached leftDays / expiry / earlier successes never unlock the app.
 */
/**
 * Optional License Re-Entry Flag on Close/Re-Open:
 * Enable by setting TATKAL_REQUIRE_LICENSE_REENTRY=1 in env or
 * { "requireLicenseReentryOnRestart": true } in userData/tatkal_config.json.
 * Default is false (preserves normal safeStorage encrypted session persistence).
 */
function shouldRequireLicenseReentryOnRestart() {
  if (process.env.TATKAL_REQUIRE_LICENSE_REENTRY === '1') return true;
  try {
    const cfgPath = path.join(app.getPath('userData'), 'tatkal_config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg && cfg.requireLicenseReentryOnRestart === true) return true;
    }
  } catch (_) {}
  return false;
}

async function runLicenseGate() {
  licenseUnlocked = false;
  mainAppOpened = false;

  if (shouldRequireLicenseReentryOnRestart()) {
    console.log('[TATKAL License] Re-entry on restart enabled; prompting License Gate.');
    createLicenseWindow();
    return;
  }

  let saved = { key: '', name: '' };
  try {
    saved = licenseGate.getSavedLicense() || saved;
  } catch (_) {
    console.warn('[HUMERA License] could not read saved license');
  }
  const savedKey = String(saved.key || '').trim();
  if (!savedKey) {
    createLicenseWindow();
    return;
  }

  for (;;) {
    let result;
    try {
      result = await licenseGate.verifyLicense({ key: savedKey, name: saved.name });
    } catch (_) {
      result = { ok: false, code: 'VERIFY_ERROR', reason: 'license_verification_error' };
    }

    if (result && result.ok === true) {
      licenseUnlocked = true;
      openNewsOrMain(result.raw);
      return;
    }

    if (licenseGate.isRejectedLicense(result)) {
      await showLicenseNotice(
        'warning',
        'Your license could not be accepted.',
        `${shortReason(result)}\n\nPlease enter a valid license key.`
      );
      createLicenseWindow();
      return;
    }

    // Temporary failure: retryable, never treated as an invalid license.
    const choice = await dialog
      .showMessageBox({
        type: 'error',
        title: 'TATKAL PRO',
        message: 'Unable to verify your license right now.',
        detail: `${shortReason(result)}\n\nCheck your internet connection and try again.`,
        buttons: ['Retry', 'Quit'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      .catch(() => ({ response: 1 }));
    if (choice.response !== 0) {
      app.quit();
      return;
    }
  }
}

/* ───────────────────────── IPC sender validation ───────────────────────── */

/** True only for the license window's own top-level frame. */
function isLicenseWindowSender(event) {
  const win = licenseWindow;
  if (!win || win.isDestroyed()) return false;
  if (!event || event.sender !== win.webContents) return false;
  try {
    if (event.senderFrame && event.senderFrame.parent) return false;
  } catch (_) {}
  return true;
}

/** True for the app's own UI windows (toolbar, modal, news) — used for About/refresh. */
function isAppUiSender(event) {
  if (!event) return false;
  return [controlWindow, modalWindow, newsWindow].some(
    (w) => w && !w.isDestroyed() && event.sender === w.webContents
  );
}

function boundedText(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

ipcMain.handle('license:bootstrap', async (event) => {
  if (!isLicenseWindowSender(event)) {
    return { ok: false, machine: '', error: 'forbidden_sender' };
  }
  try {
    const info = await licenseGate.getMachineId();
    const saved = licenseGate.getSavedLicense();
    return {
      ok: true,
      machine: info.mac,
      uuid: info.uuid,
      name: saved.name || '',
      key: saved.key || '',
    };
  } catch (e) {
    return { ok: false, machine: '', error: e.message || String(e) };
  }
});

ipcMain.handle('license:activate', async (event, payload) => {
  if (!isLicenseWindowSender(event)) {
    return { ok: false, code: 'FORBIDDEN', reason: 'forbidden_sender', machine: '', hasNews: false };
  }
  if (activationInFlight) {
    return { ok: false, code: 'BUSY', reason: 'activation_in_progress', machine: '', hasNews: false };
  }
  activationInFlight = true;
  try {
    const result = await licenseGate.verifyLicense({
      key: boundedText(payload?.key, 512),
      name: boundedText(payload?.name, 256),
      mode: 'activate',
    });
    if (result.ok) {
      licenseUnlocked = true;
      closeLicenseWindow();
      openNewsOrMain(result.raw);
    } else {
      licenseUnlocked = false;
      mainAppOpened = false;
    }
    return {
      ok: result.ok,
      code: result.code,
      reason: result.reason,
      machine: result.machine,
      leftDays: result.raw?.leftDays,
      appVersion: result.raw?.appVersion,
      hasNews: hasNewsContent(licenseGate.buildNewsPayload(result.raw)),
    };
  } finally {
    activationInFlight = false;
  }
});

ipcMain.handle('news:get', () => pendingNewsPayload || licenseGate.buildNewsPayload({
  News: profileStore.getUiState()?.licenceNews,
  leftDays: profileStore.getUiState()?.licenceLeftDays,
}));

ipcMain.handle('news:ack', (event) => {
  if (!isMainAppAuthorized()) {
    return { ok: false, reason: 'license_required' };
  }
  if (!newsWindow || newsWindow.isDestroyed() || event.sender !== newsWindow.webContents) {
    return { ok: false, reason: 'forbidden_sender' };
  }
  pendingNewsPayload = null;
  mainAppOpened = true;
  closeNewsWindow();
  openMainApp();
  return { ok: true };
});

ipcMain.handle('license:quit', (event) => {
  if (!isLicenseWindowSender(event)) {
    return { ok: false, reason: 'forbidden_sender' };
  }
  app.quit();
  return { ok: true };
});

function createControlWindow() {
  controlWindow = new BrowserWindow({
    width: 1060,
    height: LAYOUT.shell.toolbar.height,
    minWidth: LAYOUT.shell.toolbar.minWidth,
    minHeight: LAYOUT.shell.toolbar.minHeight,
    show: false,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    hasShadow: true,
    resizable: true,
    backgroundColor: '#00000000',
    title: 'TATKAL PRO',
    ...(APP_ICON ? { icon: APP_ICON } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-ui.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const reveal = () => {
    if (!controlWindow || controlWindow.isDestroyed()) return;
    try {
      positionControlShellForUi(controlWindow);
    } catch (err) {
      console.error('[HUMERA] position toolbar failed', err);
    }
    if (!controlWindow.isVisible()) controlWindow.show();
    controlWindow.focus();
    console.log('[HUMERA] Control window shown', controlWindow.getBounds());
  };

  controlWindow.once('ready-to-show', reveal);
  controlWindow.webContents.once('did-finish-load', () => {
    console.log('[HUMERA] Control UI loaded');
    reveal();
  });
  controlWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[HUMERA] Control UI failed to load', code, desc, url);
    reveal();
  });
  // Failsafe: never stay invisible
  setTimeout(reveal, 2500);

  controlWindow.loadFile(path.join(__dirname, 'index.html'), {
    query: { view: 'toolbar' },
  }).catch((err) => {
    console.error('[HUMERA] loadFile failed', err);
    reveal();
  });

  controlWindow.on('closed', () => {
    controlWindow = null;
    closeModalShell();
    sessionManager.stopAll();
  });
}



app.whenReady().then(async () => {
  app.setName('TATKAL PRO');
  // MUST run before preload generate — UA/sec-ch-ua must match installed Chrome
  const ver = syncChromeVersionFromSystem();
  // Generated into userData (writable) BEFORE it is registered with session-manager below.
  stealthPreloadPath = generateStealthPreloadInUserData(ver);

  chromeUA = getChromeUserAgent();
  app.userAgentFallback = chromeUA;
  // Control UI uses defaultSession — only set UA, do NOT attach webRequest
  // (header rewriting on file:// can hang the Ocean window on Electron 43).
  session.defaultSession.setUserAgent(chromeUA);

  await profileStore.init();
  console.log('[HUMERA] SQLite DB:', profileStore.getDbPath());
  console.log(
    '[HUMERA] Spoof Chrome UA:',
    chromeUA,
    `| engine Chromium ${process.versions.chrome} → public v${SPOOF_CHROME_MAJOR}`
  );
  console.log('[HUMERA] System Chrome path:', sessionManager.findChromePath() || '(not found — Electron fallback)');
  console.log('[HUMERA] Brave path:', sessionManager.findBravePath() || '(not found)');

  sessionManager.configure({
    getControlWindow: () => controlWindow,
    userAgent: chromeUA,
    emitPanelStatus,
    emitPanelPtFare,
    emitPanelQr,
    emitPanelQrHide,
    onOceanApiSuccess: handleOceanApiBookingSuccess,
    // Resolved userData path of the generated stealth preload ('' if generation failed)
    stealthPreloadPath,
  });

  oceanUpdater.registerUpdaterIpc();

  console.log('[HUMERA UPDATER] Checking for updates before startup…');
  const updateResult = await oceanUpdater.checkAndOfferUpdate().catch((e) => {
    console.warn('[HUMERA UPDATER]', e?.message || e);
    return { update: false, error: e?.message || String(e) };
  });
  if (updateResult?.started) {
    console.log('[HUMERA UPDATER] Update in progress — app will restart');
    return;
  }
  if (updateResult?.mandatoryBlocked) {
    const choice = await dialog.showMessageBox({
      type: 'warning',
      title: 'TATKAL PRO — Update Failed',
      message: 'The mandatory update could not be downloaded or verified.',
      detail: `${updateResult.error || 'Please download the latest installer from https://humera-pro.vercel.app.'}\n\nIf the published update URL is invalid or temporarily unreachable, you can continue to the app or quit.`,
      buttons: ['Continue to App', 'Quit'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    }).catch(() => ({ response: 1 }));
    if (choice.response === 1) {
      app.quit();
      return;
    }
  }

  console.log('[HUMERA] License gate — verifying license before opening the main app');
  try {
    await runLicenseGate();
  } catch (err) {
    // Fail closed: any unexpected error leaves the app locked behind the license window.
    console.error('[HUMERA License] startup gate error', (err && err.code) || 'UNKNOWN');
    licenseUnlocked = false;
    createLicenseWindow();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (isMainAppAuthorized()) openMainApp();
      else createLicenseWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

ipcMain.handle('license:get-about', (event) => {
  if (!isAppUiSender(event)) {
    return { key: '', leftDays: null, version: app.getVersion() };
  }
  const saved = licenseGate.getSavedLicense();
  return {
    key: saved.key || '',
    leftDays: saved.leftDays,
    version: app.getVersion(),
  };
});

ipcMain.handle('license:refresh-about', async (event) => {
  if (!isAppUiSender(event)) {
    return { ok: false, key: '', leftDays: null, version: app.getVersion(), reason: 'forbidden_sender' };
  }
  const saved = licenseGate.getSavedLicense();
  if (!saved.key) {
    return { ok: false, key: '', leftDays: null, version: app.getVersion() };
  }
  const result = await licenseGate.verifyLicense({ key: saved.key });
  // Definitive rejection → lock / re-authenticate. Temporary errors never lock the app.
  if (licenseGate.isRejectedLicense(result)) {
    handleDefinitiveRejection(result);
  }
  const leftDays = result.raw?.leftDays ?? licenseGate.getSavedLicense().leftDays ?? null;
  if (result.ok && leftDays != null && !Number.isNaN(Number(leftDays))) {
    profileStore.setUiState({ licenceLeftDays: String(leftDays) });
  }
  const refreshed = licenseGate.getSavedLicense();
  return {
    ok: result.ok,
    key: refreshed.key || saved.key,
    leftDays,
    version: app.getVersion(),
    reason: result.reason || null,
  };
});

ipcMain.handle('app:open-support-link', async (_e, kind) => {
  const key = String(kind || '').toLowerCase();
  if (key !== 'telegram' && key !== 'whatsapp') {
    return { ok: false, reason: 'unknown' };
  }
  let liveUrl = '';
  try {
    const live = await fetchPortalSupportLinks();
    liveUrl = key === 'telegram' ? live.telegram : live.whatsapp;
  } catch (_) {}
  const uiState = (() => {
    try { return profileStore.getUiState() || {}; } catch (_) { return {}; }
  })();
  const cachedUrl = key === 'telegram' ? uiState.supportTelegram : uiState.supportWhatsapp;
  const fallbackUrl = key === 'telegram' ? supportLinks.TELEGRAM : supportLinks.WHATSAPP_CHANNEL;
  const url = String(liveUrl || cachedUrl || fallbackUrl || '').trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, reason: 'unknown' };
  try {
    await shell.openExternal(url);
    return { ok: true, url };
  } catch (err) {
    return { ok: false, reason: err.message || String(err) };
  }
});

ipcMain.handle('app:get-info', () => ({
  name: app.getName(),
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  chromeSpoof: SPOOF_CHROME_MAJOR,
  node: process.versions.node,
  platform: process.platform,
  userAgent: chromeUA || getChromeUserAgent(),
  dbPath: profileStore.getDbPath(),
  maxParallelRuns: sessionManager.MAX_PARALLEL_RUNS,
}));

ipcMain.handle('app:quit', () => {
  app.quit();
  return { ok: true };
});

ipcMain.handle('sensors:check', async () => {
  const sensorClient = require('./sensor-client');
  try {
    return await sensorClient.checkSensors();
  } catch (e) {
    return { httpOk: false, ok: false, count: 0, reason: e.message || String(e) };
  }
});

ipcMain.handle('sensors:clear', async () => {
  const sensorClient = require('./sensor-client');
  try {
    return await sensorClient.clearTokens();
  } catch (e) {
    return { ok: false, reason: e.message || String(e) };
  }
});

ipcMain.handle('ui:set-shell-mode', () => {
  if (!controlWindow || controlWindow.isDestroyed()) return { ok: false };
  positionControlShellForUi(controlWindow);
  return { ok: true, mode: 'toolbar' };
});

ipcMain.handle('ui:toolbar-menu', (_e, opts) => {
  const open = Boolean(opts && opts.open);
  if (!controlWindow || controlWindow.isDestroyed()) return { ok: false };
  positionControlShellForUi(controlWindow, { menuOpen: open });
  return { ok: true, menuOpen: open };
});

ipcMain.handle('ui:open-modal', (_e, modalName) => openModalShell(modalName));

ipcMain.handle('ui:new-book-draft', () => {
  pendingNewBookDraft = true;
  profileStore.setUiState({ selectedJourneyId: null });
  return openModalShell('book');
});
ipcMain.handle('ui:close-modal', () => closeModalShell());

function closeTicketPanelsFor(journeyId) {
  for (const [key, win] of ticketPanelWindows.entries()) {
    if (!key.startsWith(`${journeyId}-`)) continue;
    closePanelQrPopup(key);
    if (win && !win.isDestroyed()) win.close();
    ticketPanelWindows.delete(key);
  }
  clearPairCredentials(journeyId);
}

function getTicketPanelSize() {
  const workArea = getWorkArea(screen.getPrimaryDisplay());
  const panel = LAYOUT.ticketPanel;
  return {
    workArea,
    ...clampSize(panel.width, panel.height, workArea, 0.85),
    panel,
  };
}

function listOpenPairIndexes(journeyId) {
  const out = [];
  const max = MAX_PAIRS_PER_JOURNEY || 4;
  for (let i = 1; i <= max; i++) {
    const w = ticketPanelWindows.get(`${journeyId}-${i}`);
    if (w && !w.isDestroyed()) out.push(i);
  }
  return out;
}

function nextFreePairIndex(journeyId) {
  const open = new Set(listOpenPairIndexes(journeyId));
  const max = MAX_PAIRS_PER_JOURNEY || 4;
  for (let i = 1; i <= max; i++) {
    if (!open.has(i)) return i;
  }
  return null;
}

function refreshTicketPanels(journeyId) {
  for (const pi of listOpenPairIndexes(journeyId)) {
    const w = ticketPanelWindows.get(`${journeyId}-${pi}`);
    if (w && !w.isDestroyed()) {
      sendPanelInit(w, buildPanelInitPayload(journeyId, pi));
    }
  }
}

function listOpenJourneyIdsInOrder() {
  const out = [];
  const seen = new Set();
  for (const key of ticketPanelWindows.keys()) {
    const dash = key.lastIndexOf('-');
    if (dash <= 0) continue;
    const jid = key.slice(0, dash);
    const pi = key.slice(dash + 1);
    if (!/^\d+$/.test(pi)) continue;
    if (seen.has(jid)) continue;
    if (listOpenPairIndexes(jid).length === 0) continue;
    seen.add(jid);
    out.push(jid);
  }
  return out;
}

/** All tickets: each ticket = one horizontal row; next ticket = row below. */
function positionAllTicketPanels() {
  const { workArea, width, height, panel } = getTicketPanelSize();
  const gap = panel.gap;
  const journeys = listOpenJourneyIdsInOrder();
  journeys.forEach((jid, rowIndex) => {
    const pairs = listOpenPairIndexes(jid);
    if (!pairs.length) return;
    const bounds = ticketRowBounds(
      workArea,
      width,
      height,
      pairs.length,
      rowIndex,
      gap
    );
    pairs.forEach((pi, col) => {
      const w = ticketPanelWindows.get(`${jid}-${pi}`);
      if (w && !w.isDestroyed() && bounds[col]) {
        w.setBounds(bounds[col], false);
      }
    });
  });
}

function positionTicketPanels(_journeyId) {
  positionAllTicketPanels();
}

function sendPanelInit(win, payload) {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('panel:init', payload);
}

let cachedRemotePanelThemeConfig = null;
let cachedRemoteSuccessCardConfig = null;
let lastThemeConfigFetchMs = 0;

function refreshRemoteThemeConfigsAsync() {
  const now = Date.now();
  if (now - lastThemeConfigFetchMs < 60000) return;
  lastThemeConfigFetchMs = now;
  try {
    const { request } = require('undici');
    const url =
      'https://cynzyddafxgwhezmviog.supabase.co/rest/v1/system_settings?key=in.(ticket_panel_theme_config,success_card_settings)&select=key,value';
    const anonKey = 'sb_publishable_1krMB5XoRJyNHyODshFjNg_hsRcbWhQ';
    Promise.resolve(
      request(url, {
        method: 'GET',
        headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
        bodyTimeout: 6000,
        headersTimeout: 6000,
      })
    )
      .then(async (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const rows = await res.body.json();
          if (Array.isArray(rows)) {
            for (const r of rows) {
              if (r?.key === 'ticket_panel_theme_config' && r.value) {
                cachedRemotePanelThemeConfig = r.value;
              } else if (r?.key === 'success_card_settings' && r.value) {
                cachedRemoteSuccessCardConfig = r.value;
              }
            }
          }
        }
      })
      .catch(() => {});
  } catch (_) {}
}

function buildPanelInitPayload(journeyId, pairIndex) {
  refreshRemoteThemeConfigsAsync();
  const journey = profileStore.getJourney(journeyId);
  // Panel / auto-assign: ACTIVE only (BOOKED IDs hidden like STAR)
  const credentials = profileStore.listActiveCredentials();
  const payments = profileStore.listSummaries('payments');
  const ui = profileStore.getUiState();
  const openPairs = listOpenPairIndexes(journeyId);
  const maxPairs = MAX_PAIRS_PER_JOURNEY || 4;
  const nextPair = nextFreePairIndex(journeyId);
  const pi = Math.max(1, Number(pairIndex) || 1);
  const assignedCredId = assignCredentialForPair(journeyId, pi, credentials);
  const usedByOthers = collectUsedCredentialIds(journeyId, pi);
  // Dropdown: own assigned ID + still-free IDs (global — no double-assign in UI)
  const credentialsForPair = credentials.filter(
    (c) => c.id === assignedCredId || !usedByOthers.has(c.id)
  );
  return {
    journeyId,
    pairIndex: pi,
    journey,
    credentials: credentialsForPair,
    allCredentials: credentials,
    payments,
    proxies: profileStore.listProxiesForPanel(),
    selectedCredentialId: assignedCredId,
    selectedPaymentId: ui.selectedPaymentId,
    maxPairs,
    openPairs,
    openPairCount: openPairs.length,
    nextPairIndex: nextPair,
    canOpenNextPair: pi === 1 && nextPair != null,
    pair2Open: openPairs.includes(2),
    uiState: { videoModeEnabled: ui.videoModeEnabled ?? '0' },
    panelThemeConfig: cachedRemotePanelThemeConfig,
    successCardConfig: cachedRemoteSuccessCardConfig,
  };
}

function createTicketPanelWindow(journeyId, pairIndex) {
  const journey = profileStore.getJourney(journeyId);
  if (!journey) return { ok: false, error: 'Ticket not found' };

  const max = MAX_PAIRS_PER_JOURNEY || 4;
  const pi = Math.max(1, Math.min(max, Number(pairIndex) || 1));
  const key = `${journeyId}-${pi}`;
  const existing = ticketPanelWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return { ok: true, reused: true, pairIndex: pi };
  }

  const { width, height, panel } = getTicketPanelSize();
  const win = new BrowserWindow({
    width,
    height,
    minWidth: panel.minWidth,
    minHeight: panel.minHeight,
    title: `${journey.name} - ${pi}`,
    frame: false,
    transparent: true,
    hasShadow: true,
    alwaysOnTop: true,
    show: false,
    autoHideMenuBar: true,
    ...(APP_ICON ? { icon: APP_ICON } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-ticket-panel.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  ticketPanelWindows.set(key, win);
  // Reserve ID now (global lock) before other panels refresh / async load
  assignCredentialForPair(
    journeyId,
    pi,
    profileStore.listActiveCredentials()
  );
  win.once('ready-to-show', () => {
    positionTicketPanels(journeyId);
    win.show();
  });
  win.webContents.on('did-finish-load', () => {
    sendPanelInit(win, buildPanelInitPayload(journeyId, pi));
  });
  win.on('closed', () => {
    closePanelQrPopup(key);
    ticketPanelWindows.delete(key);
    releasePairCredential(journeyId, pi);
    Promise.resolve(sessionManager.stopRunsForPair(journeyId, pi)).catch((e) => {
      console.warn('[HUMERA] stop on panel close failed', e.message || e);
    });
    positionTicketPanels(journeyId);
    refreshAllTicketPanels();
  });
  win.loadFile(path.join(__dirname, 'ticket-panel.html')).catch((err) => {
    console.error('[HUMERA] ticket panel load failed', err);
  });

  return { ok: true, pairIndex: pi };
}

function openTicketPanelPair(journeyId) {
  closeTicketPanelsFor(journeyId);
  if (!hasFreeCredentialForNextPair(journeyId)) {
    return { ok: false, error: 'IRCTC ID not available' };
  }
  const result = createTicketPanelWindow(journeyId, 1);
  if (result.ok) refreshAllTicketPanels();
  return result;
}

/** Open next free pair (2…4) for this ticket — PAIR 1 badge click ×3 = 4 panels. */
function openTicketPanelNextPair(journeyId) {
  if (!journeyId) return { ok: false, error: 'journeyId required' };
  const win1 = ticketPanelWindows.get(`${journeyId}-1`);
  if (!win1 || win1.isDestroyed()) {
    return { ok: false, error: 'PAIR 1 not open' };
  }
  if (!hasFreeCredentialForNextPair(journeyId)) {
    return {
      ok: false,
      error: 'IRCTC ID not available',
      openPairCount: listOpenPairIndexes(journeyId).length,
      maxPairs: MAX_PAIRS_PER_JOURNEY || 4,
    };
  }
  const next = nextFreePairIndex(journeyId);
  if (next == null) {
    refreshTicketPanels(journeyId);
    return {
      ok: false,
      error: `Max ${MAX_PAIRS_PER_JOURNEY || 4} pairs for this ticket`,
      openPairCount: listOpenPairIndexes(journeyId).length,
      maxPairs: MAX_PAIRS_PER_JOURNEY || 4,
    };
  }
  const result = createTicketPanelWindow(journeyId, next);
  if (result.ok) {
    positionTicketPanels(journeyId);
    refreshAllTicketPanels();
  }
  return {
    ...result,
    openPairCount: listOpenPairIndexes(journeyId).length,
    maxPairs: MAX_PAIRS_PER_JOURNEY || 4,
    nextPairIndex: nextFreePairIndex(journeyId),
  };
}

ipcMain.handle('panels:open-ticket', (_e, { journeyId }) => {
  if (!journeyId) return { ok: false, error: 'journeyId required' };
  return openTicketPanelPair(journeyId);
});

ipcMain.handle('panels:open-pair-2', (_e, { journeyId }) =>
  openTicketPanelNextPair(journeyId)
);
ipcMain.handle('panels:open-next-pair', (_e, { journeyId }) =>
  openTicketPanelNextPair(journeyId)
);

ipcMain.handle(
  'panels:set-pair-credential',
  (_e, { journeyId, pairIndex, credentialId }) => {
    if (!journeyId) return { ok: false, error: 'journeyId required' };
    const credentials = profileStore.listActiveCredentials();
    setPairCredential(journeyId, pairIndex || 1, credentialId, credentials);
    refreshAllTicketPanels();
    return {
      ok: true,
      selectedCredentialId: getPairCredMap(journeyId).get(
        Math.max(1, Number(pairIndex) || 1)
      ),
    };
  }
);

ipcMain.handle('panels:set-ip-choice', (_e, { journeyId, ipMode, proxyId } = {}) => {
  if (!journeyId) return { ok: false, error: 'journeyId required' };
  try {
    const journey = profileStore.updateJourneyIpChoice(journeyId, { ipMode, proxyId });
    if (!journey) return { ok: false, error: 'Journey not found' };
    refreshTicketPanels(journeyId);
    return { ok: true, journey };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('panels:launch-run', async (_e, opts) => {
  const blocked = lockPendingGuard();
  if (blocked) return blocked;
  return sessionManager.createRun({
    journeyId: opts?.journeyId,
    credentialId: opts?.credentialId,
    paymentId: opts?.paymentId,
    mode: opts?.mode || 'nget',
    engine: opts?.engine || 'system-chrome',
    pairIndex: opts?.pairIndex || 1,
    ipMode: opts?.ipMode || null,
    proxyId: opts?.proxyId || null,
    quota: opts?.quota || null,
    appLogin: Boolean(opts?.appLogin),
    uiEngine: opts?.uiEngine || null,
  });
});

ipcMain.handle('panels:open-pdf', async (_e, { pdfPath } = {}) => {
  const target = String(pdfPath || '').trim();
  if (!target || !fs.existsSync(target)) return { ok: false, error: 'PDF file not found' };
  const err = await shell.openPath(target);
  return err ? { ok: false, error: err } : { ok: true };
});

ipcMain.handle('panels:open-pdf-folder', (_e, { pdfPath } = {}) => {
  const target = String(pdfPath || '').trim();
  if (target && fs.existsSync(target)) {
    shell.showItemInFolder(target);
    return { ok: true };
  }
  const folder = require('./ticket-printer').getDesktopPrintFolder();
  shell.openPath(folder);
  return { ok: true };
});

ipcMain.handle('panels:print-pdf', async (_e, { pdfPath } = {}) => {
  return require('./ticket-printer').printSavedPdf(pdfPath);
});

ipcMain.handle('panels:pt-fare-proceed', (_e, { sessionId, proceed } = {}) =>
  sessionManager.resolvePtFareProceed(sessionId, proceed !== false)
);

ipcMain.handle('panels:pt-fare-wait', async (_e, { sessionId, amount, maxFare } = {}) => {
  if (!sessionId) return false;
  return sessionManager.waitForPtFareProceed(sessionId, { amount, maxFare });
});

ipcMain.handle('panels:sibling-init-wait', async (_e, { sessionId } = {}) => {
  if (!sessionId) return true;
  return sessionManager.waitIfSiblingInitPayment(sessionId);
});

ipcMain.handle('panels:mark-init-payment', (_e, { sessionId } = {}) => {
  if (!sessionId) return { ok: false };
  const entry = sessionManager.getRun(sessionId);
  if (!entry?.meta) return { ok: false };
  return sessionManager.markInitPaymentSuccess(
    entry.meta.journeyId,
    entry.meta.pairIndex || 1,
    sessionId
  );
});

ipcMain.on('run:panel-status', (_e, { sessionId, message }) => {
  if (sessionId && message != null) {
    sessionManager.pushRunStatus(sessionId, message);
  }
});

ipcMain.handle('panels:close-self', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) win.close();
  return { ok: true };
});

function openTrainResultsWindow(query) {
  pendingTrainQuery = query || null;

  if (trainResultsWindow && !trainResultsWindow.isDestroyed()) {
    trainResultsWindow.focus();
    trainResultsWindow.reload();
    return { ok: true };
  }

  const wa = getWorkArea(screen.getPrimaryDisplay());
  const { width, height } = clampSize(
    LAYOUT.trainResults.width,
    LAYOUT.trainResults.height,
    wa,
    0.88
  );

  trainResultsWindow = new BrowserWindow({
    ...centerBounds(wa, width, height),
    minWidth: LAYOUT.trainResults.minWidth,
    minHeight: LAYOUT.trainResults.minHeight,
    show: false,
    title: 'Find trains · Availability',
    backgroundColor: '#071426',
    autoHideMenuBar: true,
    ...(APP_ICON ? { icon: APP_ICON } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload-results.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  trainResultsWindow.once('ready-to-show', () => trainResultsWindow.show());
  trainResultsWindow.loadFile(path.join(__dirname, 'results.html'));
  trainResultsWindow.on('closed', () => {
    trainResultsWindow = null;
  });
  return { ok: true };
}

ipcMain.handle('train:open-search', (_e, query) => openTrainResultsWindow(query || {}));
ipcMain.handle('train:get-query', () => pendingTrainQuery);

ipcMain.handle('train:fetch-list', async (_e, query) => {
  try {
    const { from, to, date } = query || {};
    const result = await trainService.fetchTrainList(from, to, date);
    return {
      ok: true,
      trains: result.trains,
      url: result.url,
      from: result.from,
      to: result.to,
      date: result.date,
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('train:fetch-availability', async (_e, payload) => {
  try {
    const data = await trainService.solveCaptchaAndFetchAvailability(payload || {});
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('train:apply-selection', async (_e, payload) => {
  const closeResults = payload?.closeResults !== false;
  const data = { ...(payload || {}) };
  delete data.closeResults;
  deliverTrainSelection(data);
  if (closeResults && trainResultsWindow && !trainResultsWindow.isDestroyed()) {
    trainResultsWindow.close();
  }
  return { ok: true };
});

// ── Profiles ──────────────────────────────────────────────
ipcMain.handle('profiles:list', (_e, kind) => profileStore.listSummaries(kind));

ipcMain.handle('profiles:get', (_e, { kind, id, includeSecrets }) => {
  if (kind === 'journeys' || kind === 'journey') return profileStore.getJourney(id);
  if (kind === 'credentials' || kind === 'credential') {
    return profileStore.getCredential(id, { includeSecrets: !!includeSecrets });
  }
  if (kind === 'payments' || kind === 'payment') {
    return profileStore.getPayment(id, { includeSecrets: !!includeSecrets });
  }
  return null;
});

ipcMain.handle('profiles:saveJourney', (_e, payload) => profileStore.saveJourney(payload || {}));
ipcMain.handle('profiles:saveCredential', (_e, payload) => profileStore.saveCredential(payload || {}));
ipcMain.handle('profiles:setCredentialStatus', (_e, { id, status }) =>
  profileStore.setCredentialStatus(id, status)
);
ipcMain.handle('profiles:savePayment', (_e, payload) => profileStore.savePayment(payload || {}));

ipcMain.handle('profiles:delete', (_e, { kind, id }) => profileStore.deleteProfile(kind, id));
ipcMain.handle('profiles:rename', (_e, { kind, id, name }) =>
  profileStore.renameProfile(kind, id, name)
);

ipcMain.handle('profiles:getUiState', () => profileStore.getUiState());
ipcMain.handle('profiles:setUiState', (_e, partial) => profileStore.setUiState(partial || {}));
ipcMain.handle('profiles:getTrueCaptcha', () => profileStore.getTrueCaptchaCredentials());
ipcMain.handle('profiles:setTrueCaptcha', (_e, payload) =>
  profileStore.setTrueCaptchaCredentials(payload || {})
);
ipcMain.handle('profiles:getProxy', () => profileStore.getProxyConfig());
ipcMain.handle('profiles:listProxies', () => ({
  proxies: profileStore.listProxies(),
}));
ipcMain.handle('profiles:setProxy', (_e, payload) => {
  try {
    return profileStore.setProxyConfig(payload || {});
  } catch (err) {
    throw new Error(err && err.message ? err.message : String(err));
  }
});
ipcMain.handle('profiles:addProxy', (_e, payload) => {
  try {
    const host = payload?.host != null ? payload.host : payload;
    const proxies = profileStore.addProxyFromString(host);
    try {
      refreshAllTicketPanels();
    } catch (_) {}
    return { ok: true, proxies, count: proxies.length };
  } catch (err) {
    throw new Error(err && err.message ? err.message : String(err));
  }
});
ipcMain.handle('profiles:deleteProxies', (_e, payload) => {
  try {
    const ids = payload?.ids || payload || [];
    const proxies = profileStore.deleteProxiesByIds(ids);
    try {
      refreshAllTicketPanels();
    } catch (_) {}
    return { ok: true, proxies, count: proxies.length };
  } catch (err) {
    throw new Error(err && err.message ? err.message : String(err));
  }
});
ipcMain.handle('profiles:testProxy', async (_e, payload) => {
  const { testProxyConnectivity } = require('./proxy-util');
  const raw = payload && typeof payload === 'object' ? payload : {};
  // Empty host → test by id, else first saved
  if (!String(raw.host || '').trim()) {
    const list = profileStore.listProxies();
    let target = null;
    if (raw.id) target = list.find((p) => p.id === raw.id) || null;
    if (!target) target = list[0] || null;
    if (!target?.host) {
      return { ok: false, error: 'No proxy to test — paste string or Save first' };
    }
    return testProxyConnectivity({
      type: target.type,
      host: target.host,
      port: target.port,
      username: target.username,
      password: target.password,
    });
  }
  return testProxyConnectivity(raw);
});

// ── Runs ──────────────────────────────────────────────────
ipcMain.handle('runs:start', (_e, opts) => {
  const blocked = lockPendingGuard();
  if (blocked) return blocked;
  return sessionManager.createRun(opts || {});
});
ipcMain.handle('chrome:find-path', () => ({
  path: sessionManager.findChromePath(),
  bravePath: sessionManager.findBravePath(),
}));
ipcMain.handle('runs:focus', (_e, sessionId) => sessionManager.focusRun(sessionId));
ipcMain.handle('runs:stop', (_e, sessionId) => sessionManager.stopRun(sessionId));
ipcMain.handle('runs:list', () => ({ runs: sessionManager.listRuns() }));

ipcMain.handle('history:list', () => ({
  items: profileStore.listBookingHistory({ limit: 100 }),
}));
ipcMain.handle('history:clear', () => {
  const result = profileStore.clearBookingHistory();
  broadcastBookingHistory(null);
  return result;
});
ipcMain.handle('history:booking-full', (_e, { sessionId, fullData } = {}) => {
  if (!sessionId || !fullData) return false;
  return sessionManager.setBookingFullData(sessionId, fullData);
});

// Legacy quick-open → starts a run only if profiles selected via opts.session shortcut
ipcMain.handle('irctc:open', async (_e, opts) => {
  const blocked = lockPendingGuard();
  if (blocked) return blocked;
  const ui = profileStore.getUiState();
  const journeyId = opts?.journeyId || ui.selectedJourneyId;
  const credentialId = opts?.credentialId || ui.selectedCredentialId;
  const paymentId = opts?.paymentId || ui.selectedPaymentId;
  if (!journeyId || !credentialId || !paymentId) {
    return {
      ok: false,
      error: 'Select Journey + IRCTC Login + Payment, then Start Run',
    };
  }
  const eng =
    opts?.engine === 'brave' || opts?.engine === 'system-brave'
      ? 'brave'
      : opts?.engine === 'electron'
        ? 'electron'
        : 'system-chrome';
  const mode =
    opts?.mode === 'direct' ? 'direct' : opts?.mode === 'eticket' ? 'eticket' : 'nget';
  return sessionManager.createRun({
    journeyId,
    credentialId,
    paymentId,
    mode,
    engine: eng,
    ipMode: opts?.ipMode || null,
  });
});

ipcMain.handle('irctc:focus', async (_e, sessionId) => {
  if (sessionId) return sessionManager.focusRun(sessionId);
  const runs = sessionManager.listRuns();
  if (!runs.length) return { ok: false, open: false };
  return sessionManager.focusRun(runs[0].sessionId);
});

ipcMain.handle('irctc:close', async (_e, sessionId) => {
  if (sessionId) return sessionManager.stopRun(sessionId);
  sessionManager.stopAll();
  return { ok: true, open: false };
});

ipcMain.handle('irctc:get-status', async () => {
  const runs = sessionManager.listRuns();
  return {
    open: runs.length > 0,
    url: runs[0]?.url || '',
    runs,
  };
});

ipcMain.on('ocean:get-stealth-source', (event) => {
  event.returnValue = getStealthInjectSource();
});

ipcMain.on('irctc:preload-ready', (_event, payload) => {
  const sessionId = payload && payload.sessionId;
  console.log(
    '[HUMERA] IRCTC preload ready:',
    sessionId || '(no sessionId)',
    payload && payload.href ? payload.href : ''
  );
});

function requireSessionWindow(sessionId) {
  if (!sessionId) return null;
  return sessionManager.getWindow(sessionId);
}

function requireChromePage(sessionId) {
  const h = sessionManager.getChromeHandle(sessionId);
  return h && h.page && !h.closed ? h.page : null;
}

ipcMain.handle('native:click', async (_e, payload) => {
  const page = requireChromePage(payload?.sessionId);
  if (page) {
    try {
      return await chromeRunner.cdpClickSelector(
        page,
        payload.selector,
        payload.offsetXPercent ?? 50,
        payload.offsetYPercent ?? 50
      );
    } catch (err) {
      return { success: false, error: err.message || String(err) };
    }
  }
  const win = requireSessionWindow(payload?.sessionId);
  if (!win) return { success: false, error: 'session window missing' };
  try {
    return await inputEngine.clickSelector(
      win.webContents,
      payload.selector,
      payload.offsetXPercent ?? 50,
      payload.offsetYPercent ?? 50
    );
  } catch (err) {
    return { success: false, error: err.message || String(err) };
  }
});

ipcMain.handle('native:type', async (_e, payload) => {
  const page = requireChromePage(payload?.sessionId);
  if (page) {
    try {
      return await chromeRunner.cdpTypeSelector(page, payload.selector, payload.text ?? '');
    } catch (err) {
      return { success: false, error: err.message || String(err) };
    }
  }
  const win = requireSessionWindow(payload?.sessionId);
  if (!win) return { success: false, error: 'session window missing' };
  try {
    return await inputEngine.typeSelector(
      win.webContents,
      payload.selector,
      payload.text ?? ''
    );
  } catch (err) {
    return { success: false, error: err.message || String(err) };
  }
});

ipcMain.handle('native:key', async (_e, payload) => {
  const page = requireChromePage(payload?.sessionId);
  if (page) {
    try {
      return await chromeRunner.cdpKey(page, payload.key || 'Enter');
    } catch (err) {
      return { success: false, error: err.message || String(err) };
    }
  }
  const win = requireSessionWindow(payload?.sessionId);
  if (!win) return { success: false, error: 'session window missing' };
  try {
    await inputEngine.keyPress(win.webContents, payload.key || 'Enter');
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message || String(err) };
  }
});

/** Direct Host: PhonePe (PaymentRedirect) off IRCTC browser — pehle jaisa. */
ipcMain.handle('direct-book:run', async (_e, payload) => {
  const sessionId = payload && payload.sessionId;
  if (!sessionId) throw new Error('sessionId required');

  const mode = (payload && payload.mode) || 'phonepe';
  let cookies = [];
  try {
    const page = requireChromePage(sessionId);
    if (page) {
      cookies = await page.cookies();
    } else {
      const win = requireSessionWindow(sessionId);
      if (win && !win.isDestroyed()) {
        cookies = await win.webContents.session.cookies.get({});
      }
    }
  } catch (e) {
    console.warn('[HUMERA] cookie harvest for Direct Host:', e.message || e);
  }

  const onStatus = (msg) => {
    try {
      sessionManager.pushRunStatus(sessionId, msg);
    } catch (_) {}
  };

  const runEntry = sessionManager.getRun(sessionId);
  const panelJourneyId = runEntry?.meta?.journeyId || '';
  const panelPairIndex = runEntry?.meta?.pairIndex || 1;

  const hostMode =
    mode === 'paytm' ? 'paytm' : mode === 'razorpay' ? 'razorpay' : 'phonepe';
  const out = await directBookingHost.runDirectBookingHost({
    sessionId: `${sessionId}-${hostMode}`,
    runSessionId: sessionId,
    panelJourneyId,
    panelPairIndex,
    ipMode: runEntry?.meta?.ipMode || 'auto',
    proxyId: runEntry?.meta?.proxyId || null,
    mode: hostMode,
    tokens: (payload && payload.tokens) || {},
    details: (payload && payload.details) || {},
    captchaCreds: (payload && payload.captchaCreds) || {},
    wsUser: (payload && payload.wsUser) || '',
    clientTxnId: (payload && payload.clientTxnId) || '',
    vpa: (payload && payload.vpa) || (payload && payload.details && payload.details.vpa) || '',
    cookies,
    onStatus,
    showHost: false,
  });
  try {
    const full =
      (out && out.result && out.result.full_data) ||
      (out && out.full_data) ||
      null;
    if (full) sessionManager.setBookingFullData(sessionId, full);
  } catch (_) {}
  return out;
});

ipcMain.on('direct-host:qr-show', (_e, { sessionId, qr, journeyId, pairIndex }) => {
  if (journeyId && qr) {
    emitPanelQr(journeyId, pairIndex || 1, qr);
    return;
  }
  const panel = resolvePanelFromRunSession(sessionId);
  if (panel && qr) {
    emitPanelQr(panel.journeyId, panel.pairIndex, qr);
    return;
  }
  // fallback: test window or first open ticket panel → floating QR
  if (!qr) return;
  if (phonePeTestWindow && !phonePeTestWindow.isDestroyed()) {
    phonePeTestWindow.webContents.send('test-phonepe:qr', { qr: String(qr), ts: Date.now() });
    try {
      phonePeTestWindow.show();
      phonePeTestWindow.focus();
    } catch (_) {}
    return;
  }
  for (const [key] of ticketPanelWindows.entries()) {
    const m = /^(.+)-(\d+)$/.exec(key);
    if (m) {
      emitPanelQr(m[1], Number(m[2]) || 1, qr);
      break;
    }
  }
});

ipcMain.on('direct-host:qr-hide', (_e, { sessionId, journeyId, pairIndex }) => {
  if (journeyId) {
    emitPanelQrHide(journeyId, pairIndex || 1);
    return;
  }
  const panel = resolvePanelFromRunSession(sessionId);
  if (panel) emitPanelQrHide(panel.journeyId, panel.pairIndex);
  if (phonePeTestWindow && !phonePeTestWindow.isDestroyed()) {
    phonePeTestWindow.webContents.send('test-phonepe:qr-hide', { ts: Date.now() });
  }
});

/** Isolated PhonePe test — skip mapps1 / IRCTC inject (normal browser se tokens lao). */
ipcMain.handle('test-phonepe:run', async (_e, payload) => {
  const tokens = (payload && payload.tokens) || {};
  const wsUser = (payload && payload.wsUser) || '';
  const clientTxnId = (payload && payload.clientTxnId) || '';
  if (!tokens.access_token) throw new Error('access_token required');
  if (!wsUser) throw new Error('wsUser required');
  if (!clientTxnId) throw new Error('clientTxnId required');

  const sendLog = (msg) => {
    if (phonePeTestWindow && !phonePeTestWindow.isDestroyed()) {
      phonePeTestWindow.webContents.send('test-phonepe:log', String(msg || ''));
    }
  };

  sendLog('Hidden Direct Host → start_process…');
  return directBookingHost.runDirectBookingHost({
    sessionId: `test-phonepe-${Date.now()}`,
    runSessionId: 'test',
    panelJourneyId: '',
    panelPairIndex: 1,
    mode: 'phonepe',
    tokens,
    wsUser,
    clientTxnId,
    cookies: [],
    onStatus: sendLog,
    showHost: false,
  });
});

ipcMain.on('action-click', async (_event, payload) => {
  if (!payload?.sessionId || payload.x == null || payload.y == null) {
    console.warn('[HUMERA] action-click rejected: sessionId/x/y required');
    return;
  }
  const page = requireChromePage(payload.sessionId);
  if (page) {
    try {
      const client = await page.createCDPSession();
      const x = Math.round(payload.x);
      const y = Math.round(payload.y);
      await client.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
      await client.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        clickCount: 1,
      });
    } catch (e) {
      console.warn('[HUMERA] action-click chrome failed', e.message);
    }
    return;
  }
  const win = requireSessionWindow(payload.sessionId);
  if (!win) return;
  try {
    await inputEngine.clickAt(win.webContents, payload.x, payload.y);
  } catch (e) {
    console.warn('[HUMERA] action-click failed', e.message);
  }
});

ipcMain.on('action-type', async (_event, payload) => {
  if (!payload?.sessionId) {
    console.warn('[HUMERA] action-type rejected: sessionId required');
    return;
  }
  const win = requireSessionWindow(payload.sessionId);
  if (!win) return;
  try {
    await inputEngine.typeText(win.webContents, payload.text ?? '');
  } catch (e) {
    console.warn('[HUMERA] action-type failed', e.message);
  }
});
