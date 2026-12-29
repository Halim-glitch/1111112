let ctx = null;
let running = false;
let pendingPtFareSessionId = null;
let clockFrozen = false;
let clockTimer = null;
/** @type {{ index: number, text: string } | null} */
let credLabelBackup = null;

function stationCode(raw) {
  const s = String(raw || '').trim();
  if (!s) return '—';
  const parts = s.split(' - ');
  if (parts.length > 1) return parts[parts.length - 1].trim().toUpperCase();
  if (s.length <= 5) return s.toUpperCase();
  return s.slice(0, 4).toUpperCase();
}

function formatDate(iso) {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}-${m[2]}`;
  return iso;
}

/** Digits-only train number from "53047- NAME" style values */
function trainNumberOnly(raw) {
  const s = String(raw || '').trim();
  return (s.match(/(\d{3,5})/) || [])[1] || s.split('-')[0].trim() || '—';
}

/** Header: only FROM_TO station codes (no passenger / ticket name) */
function formatPanelTitle(j) {
  const from = stationCode(j.from);
  const to = stationCode(j.to);
  return `${from}_${to}`;
}

/** One-line summary like reference: BWN_KAN 53047 2S:GN 30-08 */
function formatSummaryHtml(j) {
  const from = stationCode(j.from);
  const to = stationCode(j.to);
  const train = trainNumberOnly(j.trainNo);
  const cls = String(j.class || '—').trim() || '—';
  const quota = String(j.quota || 'GN').trim() || 'GN';
  const date = formatDate(j.date);
  return `${escapeHtml(`${from}_${to} ${train} ${cls}:${quota}`)} <span class="summary-date">${escapeHtml(date)}</span>`;
}

function fillSelect(sel, items, valueKey, labelFn, selectedId) {
  if (!sel) return;
  sel.innerHTML = '';
  for (const item of items) {
    const opt = document.createElement('option');
    opt.value = item[valueKey];
    opt.textContent = labelFn(item);
    sel.appendChild(opt);
  }
  if (selectedId) sel.value = selectedId;
}

function pairPeopleSvg() {
  return (
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path fill="#14532d" d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-4.4 0-8 2.2-8 5v1h16v-1c0-2.8-3.6-5-8-5z"/>' +
    '</svg>'
  );
}

function updatePairButton(data) {
  const pairBtn = document.getElementById('pairBtn');
  if (!pairBtn) return;
  const pair = Math.max(1, Math.min(4, Number(data.pairIndex) || 1));
  const maxPairs = Math.max(2, Number(data.maxPairs) || 4);
  const canOpen = Boolean(data.canOpenNextPair);
  const next = data.nextPairIndex;
  const openCount = Number(data.openPairCount) || 1;

  const icons = Array.from({ length: pair }, () => pairPeopleSvg()).join('');
  pairBtn.innerHTML =
    `<span class="pair-people">${icons}</span>` +
    `<span class="pair-label">PAIR</span>` +
    `<span class="pair-num">${pair}</span>`;
  pairBtn.classList.toggle('is-pair2', pair > 1);

  if (pair !== 1) {
    pairBtn.disabled = true;
    pairBtn.title = `Pair ${pair}`;
    return;
  }

  if (!canOpen || next == null) {
    pairBtn.disabled = true;
    pairBtn.title = `Max ${maxPairs} pairs open (${openCount}/${maxPairs})`;
  } else {
    pairBtn.disabled = false;
    pairBtn.title = `Click to open PAIR ${next} (${openCount}/${maxPairs})`;
  }
}

function setRunning(on) {
  running = Boolean(on);
  document.body.classList.toggle('is-running', running);
  if (on) {
    document.body.classList.remove('is-success');
    restoreCredIdLabel();
    const statusBar = document.getElementById('statusBar');
    if (statusBar) {
      statusBar.classList.remove('is-success-status');
      statusBar.classList.remove('is-error-status');
    }
  }
  // Success pe metrics mat wipe karo (STAR-style clock row rehti hai)
  if (!running && !document.body.classList.contains('is-success')) {
    setMetrics(0, 0);
  }
}

const SUCCESS_THEME_IDS = [
  'electric-blue',
  'midnight-gold',
  'rose-pink',
  'fresh-green',
  'neon-violet',
  'sunset-orange',
  'ocean-teal',
  'soft-lavender',
  'sky-blue',
  'mint-aqua',
];
let successThemeSeqIdx = 0;
let lastSavedPdfPath = '';

function isVideoModeEnabled() {
  try {
    if (window.localStorage.getItem('tatkal_video_mode_v1') === '1') return true;
  } catch (_) {}
  return String(ctx?.uiState?.videoModeEnabled ?? '') === '1';
}

function getActiveSuccessThemePool() {
  try {
    const raw = window.localStorage.getItem('tatkal_success_theme_pool_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((id) => SUCCESS_THEME_IDS.includes(id)).slice(0, 10);
        if (valid.length > 0) return valid;
      }
    }
  } catch (_) {}
  return SUCCESS_THEME_IDS;
}

function getActiveTicketPanelThemePool() {
  try {
    const raw = window.localStorage.getItem('tatkal_ticket_panel_theme_pool_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((id) => SUCCESS_THEME_IDS.includes(id)).slice(0, 10);
        if (valid.length > 0) return valid;
      }
    }
  } catch (_) {}
  return getActiveSuccessThemePool();
}

function shuffleThemeArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pickSuccessTheme(_mode = 'random', _fixedId = 'electric-blue', poolOverride = null) {
  const rawPool = Array.isArray(poolOverride) && poolOverride.length > 0 ? poolOverride : getActiveSuccessThemePool();
  const pool = rawPool.filter((id) => SUCCESS_THEME_IDS.includes(id));
  const activePool = pool.length > 0 ? pool : SUCCESS_THEME_IDS;
  if (activePool.length === 1) return activePool[0];

  let lastTheme = '';
  let deck = [];
  try {
    lastTheme = window.localStorage.getItem('tatkal_last_theme_v1') || '';
    const savedDeck = JSON.parse(window.localStorage.getItem('tatkal_theme_deck_v1') || '[]');
    if (Array.isArray(savedDeck)) {
      deck = savedDeck.filter((id) => activePool.includes(id));
    }
  } catch (_) {}

  if (deck.length === 0) {
    deck = shuffleThemeArray(activePool);
    if (deck.length > 1 && deck[0] === lastTheme) {
      [deck[0], deck[1]] = [deck[1], deck[0]];
    }
  }

  let chosen = deck.shift();
  if (chosen === lastTheme && deck.length > 0) {
    const swap = deck.shift();
    deck.push(chosen);
    chosen = swap;
  }

  try {
    window.localStorage.setItem('tatkal_theme_deck_v1', JSON.stringify(deck));
    window.localStorage.setItem('tatkal_last_theme_v1', chosen);
  } catch (_) {}
  return chosen;
}

if (typeof document !== 'undefined' && document.body && !document.body.dataset.panelTheme) {
  document.body.dataset.panelTheme = pickSuccessTheme('random', 'electric-blue', getActiveTicketPanelThemePool());
}

function setDocumentBar(state, payload = {}) {
  const bar = document.getElementById('docBar');
  const msg = document.getElementById('docMsg');
  const openBtn = document.getElementById('docOpenBtn');
  const folderBtn = document.getElementById('docFolderBtn');
  const printBtn = document.getElementById('docPrintBtn');
  if (!bar || !msg) return;
  if (!state || state === 'clear') {
    lastSavedPdfPath = '';
    bar.classList.remove('is-visible', 'is-err');
    msg.textContent = '';
    openBtn?.classList.add('hidden');
    folderBtn?.classList.add('hidden');
    printBtn?.classList.add('hidden');
    return;
  }
  bar.classList.add('is-visible');
  if (state === 'saving') {
    bar.classList.remove('is-err');
    msg.textContent = 'Saving PDF…';
    openBtn?.classList.add('hidden');
    folderBtn?.classList.add('hidden');
    printBtn?.classList.add('hidden');
  } else if (state === 'saved') {
    lastSavedPdfPath = String(payload.path || '');
    bar.classList.remove('is-err');
    msg.textContent = `PDF saved: ${lastSavedPdfPath}`;
    msg.title = lastSavedPdfPath;
    openBtn?.classList.remove('hidden');
    folderBtn?.classList.remove('hidden');
    printBtn?.classList.remove('hidden');
  } else {
    bar.classList.add('is-err');
    msg.textContent = `PDF/Print: ${payload.error || 'Failed'}`;
    openBtn?.classList.add('hidden');
    folderBtn?.classList.remove('hidden');
    printBtn?.classList.add('hidden');
  }
}

function markSuccessUi() {
  freezeRunClock();
  running = false;
  document.body.classList.remove('is-running');
  if (!document.body.classList.contains('is-success')) {
    const activeSuccessPool = getActiveSuccessThemePool();
    const currentPanelTheme = document.body.dataset.panelTheme;
    document.body.dataset.successTheme =
      currentPanelTheme && activeSuccessPool.includes(currentPanelTheme)
        ? currentPanelTheme
        : pickSuccessTheme('sequential', 'electric-blue', activeSuccessPool);
    document.body.classList.add('is-success');
  }
  // Auto-hide full User ID immediately on confirmed success (XXX in Video Mode, else standard mask)
  hideUserIdOnSuccess(isVideoModeEnabled() ? 'XXX' : '✕ ID hidden');
}

function clearSuccessUi() {
  document.body.classList.remove('is-success');
  delete document.body.dataset.successTheme;
  setDocumentBar('clear');
  restoreCredIdLabel();
  const statusBar = document.getElementById('statusBar');
  if (statusBar) {
    statusBar.classList.remove('is-success-status');
    statusBar.classList.remove('is-final-hit');
    statusBar.classList.remove('is-error-status');
  }
  unfreezeRunClock();
}

function isErrorPanelStatus(text) {
  const t = String(text || '').trim();
  if (!t || /^Ready/i.test(t) || /^PROCEEDING/i.test(t) || /^LAUNCHING/i.test(t) || /^RUNNING/i.test(t) || /^APP LOGIN OK/i.test(t)) {
    return false;
  }
  return /\b(error|failed|fail|unable|invalid|timeout|denied|rejected|blocked|not available|expired|revoked|paused|browser closed|pt fare high|select id|max \d+ pairs|another pair)\b/i.test(
    t
  );
}

function isFinalHitStatus(text) {
  return /^Final Hit For Pnr$/i.test(String(text || '').trim());
}

function setFinalHitAnimation(on) {
  const statusBar = document.getElementById('statusBar');
  if (!statusBar) return;
  statusBar.classList.toggle('is-final-hit', Boolean(on));
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** First 3 digits visible, rest X — stays masked after screenshot */
function maskPnrDigits(pnr) {
  const d = String(pnr || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length <= 3) return d;
  return d.slice(0, 3) + 'X'.repeat(d.length - 3);
}

function trophySvgHtml() {
  return (
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path fill="#eab308" d="M12 2.2c-1.6 0-3 .9-3.7 2.2H6.2c-.7 0-1.2.6-1.1 1.3l.5 3.2c.3 1.7 1.5 3.1 3.1 3.7.4 1.1 1.2 2 2.3 2.4v2.2H8.5c-.4 0-.7.3-.7.7v1.1c0 .4.3.7.7.7h7c.4 0 .7-.3.7-.7v-1.1c0-.4-.3-.7-.7-.7H13v-2.2c1.1-.4 1.9-1.3 2.3-2.4 1.6-.6 2.8-2 3.1-3.7l.5-3.2c.1-.7-.4-1.3-1.1-1.3h-2.1C15 3.1 13.6 2.2 12 2.2zm-4.6 3.5h1.1c0 .5.1 1 .2 1.4H7.8l-.4-1.4zm9.2 0l-.4 1.4h-1.1c.1-.4.2-.9.2-1.4h1.3zM12 4c.9 0 1.7.5 2.1 1.3H9.9C10.3 4.5 11.1 4 12 4zm0 8.2c-1.3 0-2.4-.8-2.8-1.9h5.6c-.4 1.1-1.5 1.9-2.8 1.9z"/>' +
    '<path fill="none" stroke="#ca8a04" stroke-width="1.2" stroke-linecap="round" d="M4.5 8.5c0 2.2 1.2 3.5 2.8 3.5M19.5 8.5c0 2.2-1.2 3.5-2.8 3.5"/>' +
    '</svg>'
  );
}

function errorTriangleSvgHtml() {
  return (
    '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    '<path fill="#ef4444" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round" d="M12 3.2 21.4 20H2.6L12 3.2Z"/>' +
    '<path fill="#ffffff" d="M11.1 9.5h1.8v5.2h-1.8V9.5Zm0 6.8h1.8v1.8h-1.8v-1.8Z"/>' +
    '</svg>'
  );
}

function renderErrorStatus(text) {
  const statusBar = document.getElementById('statusBar');
  if (!statusBar) return;
  const raw = String(text || '').trim();
  const splitIdx = raw.search(/\bdue to\b/i);
  let bodyHtml;
  if (splitIdx !== -1) {
    const splitEnd = splitIdx + 6;
    bodyHtml = `${escapeHtml(raw.slice(0, splitEnd))} <span class="status-err-accent">${escapeHtml(raw.slice(splitEnd).trim())}</span>`;
  } else {
    const words = raw.split(/\s+/);
    if (words.length >= 4) {
      const prefix = words.slice(0, -2).join(' ');
      const tail = words.slice(-2).join(' ');
      bodyHtml = `${escapeHtml(prefix)} <span class="status-err-accent">${escapeHtml(tail)}</span>`;
    } else {
      bodyHtml = `<span class="status-err-accent">${escapeHtml(raw)}</span>`;
    }
  }
  statusBar.classList.remove('is-success-status');
  statusBar.classList.add('is-error-status');
  statusBar.innerHTML =
    `<span class="status-err-icon">${errorTriangleSvgHtml()}</span>` +
    `<span class="status-err-msg">${bodyHtml}</span>`;
}

function isSuccessPanelStatus(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  return (
    /^(?:Success By\s+(?:TATKAL(?:\s+PRO)?|SPEED(?:\s+PRO)?|HUMERA(?:\s+TRAVELS|\s+PRO)?|OCEAN)|(?:TATKAL PRO|SPEED PRO|HUMERA TRAVELS))\b/i.test(t) ||
    /^(?:BOOKED!?\s*PNR|Done PNR|SUCCESS!?\s*PNR)/i.test(t)
  );
}

/** Success bar: trophy + white head + gold masked PNR */
function renderSuccessStatus(text) {
  const statusBar = document.getElementById('statusBar');
  if (!statusBar) return;
  setFinalHitAnimation(false);
  const t = String(text || '').trim();
  const m =
    t.match(/^(Success By (?:TATKAL(?:\s+PRO)?|SPEED(?:\s+PRO)?|HUMERA(?:\s+TRAVELS|\s+PRO)?|OCEAN)\s+\S+)\s*[·\-–—]\s*PNR\s+(\d{3,})/i) ||
    t.match(/^(Success By (?:TATKAL(?:\s+PRO)?|SPEED(?:\s+PRO)?|HUMERA(?:\s+TRAVELS|\s+PRO)?|OCEAN).+?)\s+PNR\s+(\d{3,})/i);
  let head = t;
  let pnrMasked = '';
  if (m) {
    head = m[1].trim();
    pnrMasked = maskPnrDigits(m[2]);
  } else {
    const pnrOnly = t.match(/\bPNR[=:\s]+(\d{3,})/i);
    if (pnrOnly) {
      pnrMasked = maskPnrDigits(pnrOnly[1]);
      head =
        t.replace(/\s*[·\-–—]?\s*\bPNR[=:\s]+\d{3,}.*$/i, '').trim() ||
        'Success By TATKAL PRO';
    }
  }
  head = head.replace(/\b(?:HUMERA TRAVELS|HUMERA PRO|HUMERA|SPEED PRO|SPEED|OCEAN)\b/gi, 'TATKAL PRO');
  statusBar.classList.remove('is-error-status');
  statusBar.classList.add('is-success-status');
  statusBar.innerHTML =
    `<span class="status-trophy">${trophySvgHtml()}</span>` +
    `<span class="status-success-text">${escapeHtml(head)}${pnrMasked ? ' - ' : ''}</span>` +
    (pnrMasked ? `<span class="status-pnr">PNR ${escapeHtml(pnrMasked)}</span>` : '');
}

function hideUserIdOnSuccess(label = '✕ ID hidden') {
  const sel = document.getElementById('credSelect');
  if (!sel || sel.selectedIndex < 0) return;
  const opt = sel.options[sel.selectedIndex];
  if (!opt) return;
  if (!credLabelBackup) {
    credLabelBackup = { index: sel.selectedIndex, text: opt.textContent };
  }
  opt.textContent = label;
  opt.removeAttribute('title');
  sel.removeAttribute('title');
  sel.setAttribute('aria-label', 'IRCTC ID hidden');
}

function maskCredIdLabel() {
  hideUserIdOnSuccess(isVideoModeEnabled() ? 'XXX' : '✕ ID hidden');
}

function restoreCredIdLabel() {
  const sel = document.getElementById('credSelect');
  if (!sel || !credLabelBackup) return;
  const opt = sel.options[credLabelBackup.index];
  if (opt) opt.textContent = credLabelBackup.text;
  credLabelBackup = null;
}

/** Clock row: AVL-N|amount, RAC-N|amount, WL-N|amount */
function setMetrics(seats, amount, label = 'AVL') {
  const el = document.getElementById('runMetrics');
  if (!el) return;
  const s = Number(seats);
  const a = Number(amount);
  const seatTxt = Number.isFinite(s) ? String(Math.trunc(s)) : '0';
  let amtTxt = '0';
  if (Number.isFinite(a)) {
    amtTxt = Number.isInteger(a) ? String(a) : String(Math.round(a * 10) / 10);
  }
  const prefix = String(label || 'AVL').trim() || 'AVL';
  el.textContent = `${prefix}-${seatTxt}|${amtTxt}`;
}

function isTerminalRunStatus(text) {
  const t = String(text || '').trim();
  if (!t) return false;

  // Mid-run retry / progress labels — buttons mat restore
  if (/Passenger Submit/i.test(t)) {
    if (/3 retries failed|Script stop/i.test(t)) return true;
    return false;
  }
  if (/Checking (availability|boarding)/i.test(t)) return false;
  if (/\(\d+\)\s*\((?:Akamai|high-load|510|Client IP)/i.test(t)) return false;

  if (/^SCRIPT END/i.test(t)) return true;
  if (isSuccessPanelStatus(t)) return true;
  if (/^NOT AVAILABLE$/i.test(t) || /^REGRET$/i.test(t)) return true;
  if (/^No seats available/i.test(t) || /^Seat not open/i.test(t)) return true;
  if (/RAC · No seat|WL · No seat/i.test(t)) return true;
  if (/TRAIN DEPARTED|CANCELLED/i.test(t)) return true;
  if (/No Transaction found/i.test(t)) return true;
  if (/berth.*not met|preference.*not met|Confirm Berth/i.test(t)) return true;
  if (/unable to provide|could not be allotted|booking could not/i.test(t)) return true;
  if (/^FAILED!/i.test(t)) return true;
  if (/Direct Book Error:/i.test(t)) return true;
  if (/^BOOKED!?\s*PNR/i.test(t) || /^Done PNR/i.test(t) || /^SUCCESS!?\s*PNR/i.test(t))
    return true;
  if (/^Direct API done$/i.test(t)) return true;
  if (/PNR Fetch Timeout/i.test(t)) return true;
  if (/510 Unable to Process|Client IP — 3 retries failed/i.test(t)) return true;
  if (/\bFAILED\b/i.test(t) || /^ERROR\b/i.test(t) || /\bSTOPPED\b/i.test(t)) return true;
  if (/\bDISCONNECT/i.test(t)) return true;
  return false;
}

/** Pull seats + amount from status; show once as AVL-N|amount */
function ingestStatusMetrics(text) {
  const t = String(text || '');
  let seats = null;
  let amount = null;
  let label = 'AVL';

  const availableFmt = t.match(/(?:Available|AVL)[-\s]?(\d+)\s*\|\s*(\d+(?:\.\d+)?)/i);
  if (availableFmt) {
    seats = Number(availableFmt[1]);
    amount = Number(availableFmt[2]);
    label = 'AVL';
  }

  const racFmt = t.match(/RAC[-\s]?(\d+)\s*\|\s*(\d+(?:\.\d+)?)/i);
  if (racFmt) {
    seats = Number(racFmt[1]);
    amount = Number(racFmt[2]);
    label = 'RAC';
  }

  const wlFmt = t.match(/WL[-\s]?(\d+)\s*\|\s*(\d+(?:\.\d+)?)/i);
  if (wlFmt) {
    seats = Number(wlFmt[1]);
    amount = Number(wlFmt[2]);
    label = 'WL';
  }

  const pair = t.match(/(?:IN\s*[-–—]\s*)?(\d{1,4})\s*:\s*(\d{1,6}(?:\.\d+)?)/i);
  if (pair && seats == null) {
    seats = Number(pair[1]);
    amount = Number(pair[2]);
  }

  const availDash = t.match(/(?:AVAILABLE|AVL)[-\s]*(\d+)/i);
  if (availDash && seats == null) seats = parseInt(availDash[1], 10);

  const fare = t.match(/(?:fare|amount|₹|rs\.?)\s*[:=]?\s*(\d{2,6}(?:\.\d+)?)/i);
  if (fare && amount == null) amount = Number(fare[1]);

  if (seats != null || amount != null) {
    const cur = document.getElementById('runMetrics')?.textContent || '';
    const curM = cur.match(/(Available|AVL|RAC|WL)-(\d+)\|(\d+(?:\.\d+)?)/i);
    const curS = curM ? Number(curM[2]) : 0;
    const curA = curM ? Number(curM[3]) : 0;
    const curLabel = curM ? (curM[1].toLowerCase() === 'available' ? 'AVL' : curM[1]) : label;
    setMetrics(seats != null ? seats : curS, amount != null ? amount : curA, label !== 'AVL' ? label : curLabel);
  }
}

function parseIpSelectValue(val) {
  const v = String(val || '').trim();
  if (!v || v === 'auto') return { ipMode: 'auto', proxyId: null };
  if (v.startsWith('proxy:')) {
    const id = v.slice(6).trim();
    return { ipMode: 'proxy', proxyId: id || null };
  }
  if (v === 'proxy') return { ipMode: 'proxy', proxyId: null };
  return { ipMode: 'auto', proxyId: null };
}

function buildIpSelectValue(ipMode, proxyId, proxies) {
  const list = Array.isArray(proxies) ? proxies : [];
  if (ipMode !== 'proxy') return 'auto';
  if (proxyId && list.some((p) => p.id === proxyId)) return `proxy:${proxyId}`;
  if (list.length) return `proxy:${list[0].id}`;
  return 'auto';
}

function fillIpSelect(proxies, journey, keepCurrent = false) {
  const sel = document.getElementById('ipSelect');
  if (!sel) return;
  const list = Array.isArray(proxies) ? proxies : [];
  const prev = keepCurrent ? String(sel.value || '').trim() : '';
  sel.innerHTML = '';
  const home = document.createElement('option');
  home.value = 'auto';
  home.textContent = 'Home IP';
  sel.appendChild(home);
  list.forEach((p, i) => {
    const opt = document.createElement('option');
    opt.value = `proxy:${p.id}`;
    opt.textContent = p.label || `Proxy${i + 1}`;
    opt.title = p.host && p.port ? `${p.host}:${p.port}` : '';
    sel.appendChild(opt);
  });
  if (prev && [...sel.options].some((o) => o.value === prev)) {
    sel.value = prev;
    return;
  }
  sel.value = buildIpSelectValue(
    journey?.options?.ipMode || 'auto',
    journey?.options?.proxyId || null,
    list
  );
}

function getIpChoiceFromPanel() {
  return parseIpSelectValue(document.getElementById('ipSelect')?.value);
}

function applyInit(data) {
  ctx = data;
  try {
    if (Array.isArray(data?.panelThemeConfig?.selectedThemeIds) && data.panelThemeConfig.selectedThemeIds.length > 0) {
      window.localStorage.setItem('tatkal_ticket_panel_theme_pool_v1', JSON.stringify(data.panelThemeConfig.selectedThemeIds));
    }
    if (Array.isArray(data?.successCardConfig?.selectedThemeIds) && data.successCardConfig.selectedThemeIds.length > 0) {
      window.localStorage.setItem('tatkal_success_theme_pool_v1', JSON.stringify(data.successCardConfig.selectedThemeIds));
    }
    if (data?.uiState?.videoModeEnabled !== undefined) {
      window.localStorage.setItem('tatkal_video_mode_v1', String(data.uiState.videoModeEnabled) === '1' ? '1' : '0');
    }
  } catch (_) {}
  if (document.body && !document.body.dataset.panelThemeSynced) {
    const pool = getActiveTicketPanelThemePool();
    document.body.dataset.panelTheme = pickSuccessTheme('random', 'electric-blue', pool);
    document.body.dataset.panelThemeSynced = '1';
  }
  const j = data.journey || {};
  const pair = data.pairIndex || 1;
  document.getElementById('panelTitle').textContent = formatPanelTitle(j);
  document.getElementById('summaryLine').innerHTML = formatSummaryHtml(j);
  updatePairButton(data);
  document.getElementById('quotaSelect').value = j.quota || 'GN';

  // Main assigns unique IDs from list start (1→first, 2→second…). Never reuse.
  const credId = data.selectedCredentialId || data.credentials?.[0]?.id || '';
  const payments = data.payments || [];
  const paySel = document.getElementById('paySelect');
  // Keep user's panel payment choice across re-init (e.g. ID change → refresh).
  // Only fall back to saved/default when empty or no longer in the list.
  const currentPay = String(paySel?.value || '').trim();
  const payStillValid = currentPay && payments.some((p) => p.id === currentPay);
  const payId = payStillValid
    ? currentPay
    : data.selectedPaymentId || payments[0]?.id || '';

  fillSelect(
    document.getElementById('credSelect'),
    data.credentials || [],
    'id',
    (c) => c.username || c.name || 'ID',
    credId
  );
  fillSelect(
    paySel,
    payments,
    'id',
    (p) => {
      const method = String(p.paymentMethod || p.name || 'PAY').trim();
      const label =
        p.name && String(p.name).trim().toUpperCase() !== method.toUpperCase()
          ? `${String(p.name).trim()} (${method})`
          : method;
      const extra = String(p.vpa || p.upiId || p.mobile || '').trim();
      if (extra && extra.toUpperCase() !== method.toUpperCase()) {
        return `${label} · ${extra.slice(0, 22)}`;
      }
      return label;
    },
    payId
  );
  if (paySel) {
    const syncPayTitle = () => {
      const opt = paySel.options[paySel.selectedIndex];
      paySel.title = opt ? opt.textContent : 'Payment / UPI ID / PhonePe';
    };
    syncPayTitle();
    paySel.onchange = syncPayTitle;
  }

  fillIpSelect(data.proxies || [], j, true);
  setPanelMethod(j.options?.panelMethod || 'api');
  if (!running && !document.body.classList.contains('is-success')) {
    setRunning(false);
    setPanelStatus('Ready · STANDBY');
  }
}

const METHOD_MODES = {
  classic: 'nget',
  beta: 'eticket',
  api: 'direct',
};

function getPanelMethod() {
  const v = document.getElementById('methodSelect')?.value;
  if (v === 'beta' || v === 'api') return v;
  if (v === 'classic') return 'classic';
  return 'api';
}

function setPanelMethod(method) {
  const m = method === 'beta' || method === 'classic' ? method : 'api';
  const sel = document.getElementById('methodSelect');
  if (sel) sel.value = m;
}

function resolveRunMode(method) {
  return METHOD_MODES[method] || 'nget';
}

function showPanelToast(message) {
  const el = document.getElementById('panelToast');
  if (!el) return;
  const text = String(message || '').trim();
  if (!text) return;
  el.textContent = text;
  el.hidden = false;
  clearTimeout(showPanelToast._t);
  showPanelToast._t = setTimeout(() => {
    el.hidden = true;
  }, 2800);
}

/** Status ONLY on top bar. Metrics line → clock row only (Available-N|amount). */
function setPanelStatus(message) {
  const text = String(message || '').trim();
  if (!text) return;
  // SCRIPT END → idle only (keep last status); browser closed → show only that (no SCRIPT END)
  if (/^SCRIPT END/i.test(text)) {
    if (/browser closed/i.test(text)) {
      const statusBar = document.getElementById('statusBar');
      if (statusBar) {
        setFinalHitAnimation(false);
        renderErrorStatus('browser closed');
      }
      if (running) {
        hidePtFareProceed();
        setRunning(false);
      }
      return;
    }
    if (running) {
      hidePtFareProceed();
      setRunning(false);
    }
    return;
  }
  // Countdown must show on green status bar (not metrics-only skip)
  const paxSubmit = text.match(/Passenger Submit IN\s*[-–—]\s*(\d+)/i);
  if (paxSubmit) {
    const statusBar = document.getElementById('statusBar');
    if (statusBar) {
      setFinalHitAnimation(false);
      statusBar.textContent = `Passenger Submit IN - ${paxSubmit[1]}`;
    }
    return;
  }
  const metricsOnly =
    /^(Available|AVL|RAC|WL)-\d+\s*\|/i.test(text) ||
    /^Get Availability\|/i.test(text);
  ingestStatusMetrics(text);
  if (metricsOnly) return;
  const statusBar = document.getElementById('statusBar');
  if (isSuccessPanelStatus(text)) {
    hidePtFareProceed();
    markSuccessUi();
    renderSuccessStatus(text);
    return;
  }
  if (statusBar) {
    statusBar.classList.remove('is-success-status');
    setFinalHitAnimation(isFinalHitStatus(text));
    if (isErrorPanelStatus(text)) {
      renderErrorStatus(text);
    } else {
      statusBar.classList.remove('is-error-status');
      statusBar.textContent = text;
    }
  }
  if (running && isTerminalRunStatus(text)) {
    hidePtFareProceed();
    setRunning(false);
  }
}

function showPanelQr(_qrBase64) {
  /* QR opens as separate always-on-top window from main — panel size stays fixed */
}

function hidePanelQr() {
  /* no in-panel overlay */
}

function showPtFareProceed(sessionId) {
  pendingPtFareSessionId = sessionId || pendingPtFareSessionId;
  const wrap = document.getElementById('ptFareWrap');
  if (!wrap) return;
  wrap.classList.add('is-visible');
  wrap.setAttribute('aria-hidden', 'false');
}

function hidePtFareProceed() {
  pendingPtFareSessionId = null;
  const wrap = document.getElementById('ptFareWrap');
  if (!wrap) return;
  wrap.classList.remove('is-visible');
  wrap.setAttribute('aria-hidden', 'true');
}

async function onPtFareProceedClick() {
  const sid = pendingPtFareSessionId;
  hidePtFareProceed();
  if (!sid) return;
  setPanelStatus('PROCEEDING…');
  try {
    await window.panel.proceedPtFare(sid, true);
  } catch (_) {}
}

async function launch(engineKey) {
  if (!ctx?.journey?.id) return;
  hidePtFareProceed();
  clearSuccessUi();
  const credId = document.getElementById('credSelect').value;
  const payId = document.getElementById('paySelect').value;
  if (!credId || !payId) {
    setPanelStatus('SELECT ID + BANK');
    return;
  }
  if (isVideoModeEnabled()) {
    hideUserIdOnSuccess('XXXXXX');
  }
  const method = getPanelMethod();
  const engineMap = {
    web2: 'system-chrome',
    web3: 'brave',
    app: 'system-chrome',
  };
  const mode = resolveRunMode(method);

  setRunning(true);
  setPanelStatus(`LAUNCHING · ${method.toUpperCase()}…`);

  const ipChoice = getIpChoiceFromPanel();
  const result = await window.panel.launchRun({
    journeyId: ctx.journey.id,
    pairIndex: ctx.pairIndex,
    credentialId: credId,
    paymentId: payId,
    engine: engineMap[engineKey] || 'system-chrome',
    mode,
    ipMode: ipChoice.ipMode,
    proxyId: ipChoice.proxyId,
    quota: document.getElementById('quotaSelect')?.value || null,
    appLogin: engineKey === 'app',
    uiEngine: engineKey === 'web3' ? 'web3' : engineKey === 'app' ? 'app' : 'web2',
  });

  if (result?.ok) {
    if (result.pnr) {
      const msg = String(result.run?.statusMessage || '').trim();
      if (isSuccessPanelStatus(msg)) {
        setPanelStatus(msg);
      } else {
        setPanelStatus(`BOOKED PNR=${result.pnr}`);
      }
    } else if (result.appLoginOnly || result.run?.appAuth) {
      setRunning(false);
      setPanelStatus(result.run?.statusMessage || 'APP LOGIN OK');
    } else {
      setPanelStatus('RUNNING · waiting login…');
    }
  } else {
    setRunning(false);
    setPanelStatus(result?.error || 'FAILED');
  }
}

function tickClocks() {
  if (clockFrozen) return;
  const now = new Date().toLocaleTimeString('en-GB', { hour12: false });
  const run = document.getElementById('runClock');
  if (run) run.textContent = now;
}

function freezeRunClock() {
  if (clockFrozen) return;
  const now = new Date().toLocaleTimeString('en-GB', { hour12: false });
  const run = document.getElementById('runClock');
  if (run) {
    run.textContent = now;
    run.classList.add('is-frozen');
    run.title = `Locked on success at ${now}`;
  }
  const lbl = document.getElementById('runClockLabel');
  if (lbl) lbl.textContent = 'BOOKED TIME';
  clockFrozen = true;
  if (clockTimer) {
    clearInterval(clockTimer);
    clockTimer = null;
  }
}

/** STAR-style: push frozen CURRENT TIME back N seconds so screenshot shows earlier time. */
function rewindFrozenClock(seconds = 7) {
  const run = document.getElementById('runClock');
  if (!run) return '';
  const cur = String(run.textContent || '').trim();
  const applyFrozen = (next) => {
    run.textContent = next;
    run.classList.add('is-frozen');
    const lbl = document.getElementById('runClockLabel');
    if (lbl) lbl.textContent = 'BOOKED TIME';
    clockFrozen = true;
    if (clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
    return next;
  };
  try {
    const parts = cur.split(':').map((x) => Number(x));
    if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
      throw new Error('bad clock');
    }
    let total = parts[0] * 3600 + parts[1] * 60 + parts[2] - Math.max(0, Number(seconds) || 0);
    total = ((total % 86400) + 86400) % 86400;
    const hh = String(Math.floor(total / 3600)).padStart(2, '0');
    const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    const ss = String(total % 60).padStart(2, '0');
    return applyFrozen(`${hh}:${mm}:${ss}`);
  } catch (_) {
    const d = new Date(Date.now() - Math.max(0, Number(seconds) || 0) * 1000);
    return applyFrozen(d.toLocaleTimeString('en-GB', { hour12: false }));
  }
}

function unfreezeRunClock() {
  clockFrozen = false;
  const run = document.getElementById('runClock');
  if (run) {
    run.classList.remove('is-frozen');
    run.removeAttribute('title');
  }
  const lbl = document.getElementById('runClockLabel');
  if (lbl) lbl.textContent = 'CURRENT TIME';
  startClock();
}

function startClock() {
  tickClocks();
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(tickClocks, 1000);
}

document.addEventListener('DOMContentLoaded', () => {
  startClock();
  window.panel.onInit(applyInit);
  window.panel.onPanelStatus((data) => {
    if (data?.message) setPanelStatus(data.message);
  });
  window.panel.onPanelPtFare((data) => {
    if (data?.show === false) {
      hidePtFareProceed();
      return;
    }
    if (data?.show) {
      if (data.statusMessage) setPanelStatus(data.statusMessage);
      else if (data.reason === 'sibling-init') setPanelStatus('ANOTHER PAIR ALREADY PROCEED');
      else if (data.message || data.amount) setPanelStatus('PT FARE HIGH');
      showPtFareProceed(data.sessionId);
    }
  });
  window.panel.onPanelQr(() => {});
  window.panel.onPanelQrHide(() => {});
  if (typeof window.panel.onPanelDocumentStatus === 'function') {
    window.panel.onPanelDocumentStatus((data) => {
      if (data?.state) setDocumentBar(data.state, data);
    });
  }
  document.getElementById('docOpenBtn')?.addEventListener('click', () => {
    if (lastSavedPdfPath && typeof window.panel.openPdf === 'function') {
      void window.panel.openPdf(lastSavedPdfPath);
    }
  });
  document.getElementById('docFolderBtn')?.addEventListener('click', () => {
    if (typeof window.panel.openPdfFolder === 'function') {
      void window.panel.openPdfFolder(lastSavedPdfPath);
    }
  });
  document.getElementById('docPrintBtn')?.addEventListener('click', async () => {
    if (!lastSavedPdfPath || typeof window.panel.printPdf !== 'function') return;
    const msg = document.getElementById('docMsg');
    if (msg) msg.textContent = 'Opening printer…';
    const res = await window.panel.printPdf(lastSavedPdfPath);
    if (res?.ok) {
      if (msg) msg.textContent = `Printed: ${lastSavedPdfPath}`;
    } else {
      setDocumentBar('error', { error: res?.error || 'Print failed — click Open PDF to retry' });
    }
  });
  if (typeof window.panel.onPrivacyMask === 'function') {
    window.panel.onPrivacyMask(() => {
      // Screenshot prep: clock −7s (STAR), then mask ID
      rewindFrozenClock(7);
      maskCredIdLabel();
    });
  }
  if (typeof window.panel.onPrivacyRestore === 'function') {
    window.panel.onPrivacyRestore(() => {
      restoreCredIdLabel();
    });
  }
  document.getElementById('qrClose')?.addEventListener('click', () => {});
  document.getElementById('ptFareProceed')?.addEventListener('click', () => {
    onPtFareProceedClick();
  });
  document.getElementById('credSelect')?.addEventListener('change', async () => {
    if (!ctx?.journeyId) return;
    const credentialId = document.getElementById('credSelect')?.value || '';
    if (!credentialId || typeof window.panel.setPairCredential !== 'function') return;
    try {
      await window.panel.setPairCredential(
        ctx.journeyId,
        ctx.pairIndex || 1,
        credentialId
      );
    } catch (_) {}
  });
  document.getElementById('ipSelect')?.addEventListener('change', async () => {
    if (!ctx?.journeyId || typeof window.panel.setIpChoice !== 'function') return;
    const choice = getIpChoiceFromPanel();
    try {
      await window.panel.setIpChoice({
        journeyId: ctx.journeyId,
        ipMode: choice.ipMode,
        proxyId: choice.proxyId,
      });
    } catch (_) {}
  });
  document.getElementById('runSlot')?.addEventListener('click', () => {
    if (running || document.body.classList.contains('is-success')) {
      clearSuccessUi();
      setRunning(false);
    }
  });
  document.getElementById('panelPowerBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      if (typeof window.panel?.close === 'function') {
        Promise.resolve(window.panel.close()).catch(() => {});
      }
    } catch (_) {}
  });
  document.getElementById('pairBtn')?.addEventListener('click', async () => {
    if (!ctx?.journeyId || Number(ctx.pairIndex) !== 1) return;
    const maxPairs = Math.max(2, Number(ctx.maxPairs) || 4);
    const openCount = Number(ctx.openPairCount) || 1;
    if (openCount >= maxPairs && !ctx.canOpenNextPair) {
      setPanelStatus(`Max ${maxPairs} pairs`);
      return;
    }
    const pairBtn = document.getElementById('pairBtn');
    if (pairBtn) pairBtn.disabled = true;
    try {
      const openNext =
        typeof window.panel.openNextPair === 'function'
          ? window.panel.openNextPair
          : window.panel.openPair2;
      const result = await openNext(ctx.journeyId);
      if (!result?.ok) {
        if (pairBtn) pairBtn.disabled = false;
        const err = String(result?.error || 'PAIR OPEN FAILED');
        if (/IRCTC ID not available/i.test(err)) {
          showPanelToast(err);
        } else {
          setPanelStatus(err);
        }
        updatePairButton(ctx);
        return;
      }
      // main refreshTicketPanels → panel:init updates canOpenNextPair for PAIR 3/4
      // Don't force-lock the badge here (that blocked pair 3+).
    } catch (e) {
      if (pairBtn) pairBtn.disabled = false;
      setPanelStatus(e?.message || 'PAIR OPEN FAILED');
      updatePairButton(ctx);
    }
  });
  document.querySelectorAll('.field-pill').forEach((pill) => {
    pill.addEventListener('click', (e) => {
      const sel = pill.querySelector('select');
      if (!sel || e.target === sel) return;
      sel.focus();
      if (typeof sel.showPicker === 'function') {
        try { sel.showPicker(); } catch (_) {}
      }
    });
  });
  document.querySelectorAll('.eng').forEach((btn) => {
    btn.addEventListener('click', () => launch(btn.dataset.engine));
  });
});
