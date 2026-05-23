// WA Bulk Sender - Background Service Worker v1.5
//
// v1.5 changes:
//   Fix 1 — Bundled DEFAULT_SEL fallback chains used in executeScript args
//   Fix 2 — loadRemoteSelectors() fetches GitHub JSON on startup, stores in chrome.storage.local
//   Fix 3 — Structural fallbacks in waitForWaReady + checkWaLogin via passed args

const STORAGE_KEY   = 'wa_bulk_campaign';
const SCHED_KEY     = 'wa_scheduled';
const ALARM_NAME    = 'wa_scheduled_campaign';
const HEARTBEAT     = 'wa_heartbeat'; // keeps SW alive between contacts

// Fix 2 — change this URL once you host selectors.json on GitHub
const SELECTOR_URL  = 'https://raw.githubusercontent.com/Luffy3d/whatsapp-bulk-sender/main/selectors.json';

// Fix 1 — bundled defaults used when remote fetch fails or hasn't run yet
const DEFAULT_SEL = {
  chatInput: [
    "div[data-tab='10'][contenteditable='true']",
    "div[contenteditable='true'][data-lexical-editor='true']",
    "footer div[contenteditable='true']",
    "div[role='textbox'][contenteditable='true']",
    "div[title='Type a message']",
  ],
  sendBtn: [
    "button[data-tab='11']",
    "button[aria-label='Send']",
    "[data-testid='send']",
    "[data-testid='compose-btn-send']",
    "span[data-icon='send']",
  ],
  modalSelectors: [
    "[data-testid='popup-contents']",
    "div[role='dialog']",
    "div[data-animate-modal-backdrop]",
  ],
  chatList: [
    "[data-testid='chat-list']",
    "aside[aria-label]",
    "[data-testid='default-user']",
  ],
  qrCode: [
    "canvas[aria-label]",
    "[data-testid='qrcode']",
    "div[data-ref]",
  ],
};

// Fix 2 — fetch remote selectors and store locally; content.js reads same store
async function loadRemoteSelectors() {
  try {
    const res = await fetch(SELECTOR_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const remote = await res.json();
    await chrome.storage.local.set({ wa_selectors: remote });
    console.log('[WA Bulk] Remote selectors loaded v' + (remote._version || '?'));
  } catch (e) {
    // Non-fatal — extension uses bundled DEFAULT_SEL
    console.warn('[WA Bulk] Remote selectors fetch failed, using bundled defaults:', e.message);
  }
}

// Helper: merge remote selectors over defaults (arrays replaced, not concatenated)
async function getActiveSel() {
  try {
    const data = await chrome.storage.local.get('wa_selectors');
    if (data.wa_selectors) {
      const merged = { ...DEFAULT_SEL };
      for (const key of Object.keys(data.wa_selectors)) {
        if (Array.isArray(data.wa_selectors[key])) merged[key] = data.wa_selectors[key];
      }
      return merged;
    }
  } catch (_) {}
  return DEFAULT_SEL;
}

let campaign = defaultCampaign();
let timeoutId = null;
let _broadcastTimer = null; // for debounced broadcastStatus

function defaultCampaign() {
  return {
    running: false,
    paused: false,
    contacts: [],
    currentIndex: 0,
    minDelay: 20,
    maxDelay: 45,
    sentCount: 0,
    failedCount: 0,
    waTabId: null,
    template: '',
    useColumnMessage: false,
    hasAttachment: false,
    defaultCountryCode: '91',
    dailyLimit: 0,        // 0 = unlimited
    todaySentCount: 0,    // messages sent today (across all campaigns)
    todayKey: '',         // wa_daily_YYYY-MM-DD
    results: [],
    failedContacts: [],
    startTime: null,
  };
}

// ─── State Persistence (survives SW restart) ──────────────────────────────────

async function persistState() {
  try {
    // Trim results to last 200 — stays well under 1 MB session storage quota
    const snapshot = { ...campaign, results: campaign.results.slice(-200) };
    await chrome.storage.session.set({ [STORAGE_KEY]: snapshot });
  } catch (e) {
    console.warn('[WA Bulk] persistState failed:', e.message);
  }
}

async function restoreState() {
  try {
    const data = await chrome.storage.session.get(STORAGE_KEY);
    if (data[STORAGE_KEY]?.running) {
      campaign = { ...defaultCampaign(), ...data[STORAGE_KEY] };
      campaign.paused = true; // auto-pause after SW restart
      broadcastStatus('RESTORED');
    }
  } catch (e) {
    console.warn('[WA Bulk] restoreState failed:', e.message);
  }
}

// ─── Heartbeat — prevents SW from being killed between contacts ───────────────
// Chrome kills idle MV3 service workers after ~30s. Between contacts the delay
// can be 20-45s. The heartbeat alarm fires every ~24s to keep the SW awake.

function startHeartbeat() {
  chrome.alarms.create(HEARTBEAT, { periodInMinutes: 0.4 }); // ~24s
}

function stopHeartbeat() {
  chrome.alarms.clear(HEARTBEAT);
}

// ─── Scheduling ───────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name === HEARTBEAT) return; // just wakes SW, no action needed

  if (alarm.name !== ALARM_NAME) return;
  const data = await chrome.storage.local.get(SCHED_KEY);
  if (data[SCHED_KEY]) {
    const payload = data[SCHED_KEY].payload;
    await chrome.storage.local.remove(SCHED_KEY);
    broadcastStatus('SCHEDULE_FIRED');
    await startCampaign(payload);
  }
});

async function getScheduledInfo() {
  const data = await chrome.storage.local.get(SCHED_KEY);
  return data[SCHED_KEY] || null;
}

restoreState();
loadRemoteSelectors(); // Fix 2 — fetch on SW startup (non-blocking)

// ─── Message Handlers ─────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {

    // Fix 2/3 — log selector failures reported by content.js for monitoring
    case 'SELECTOR_FAIL':
      console.warn('[WA Bulk] SELECTOR_FAIL:', msg.selector, '| tried:', msg.tried, '| url:', msg.url);
      // Store last 20 failures for popup display
      chrome.storage.local.get('wa_selector_fails', data => {
        const fails = (data.wa_selector_fails || []).slice(-19);
        fails.push({ selector: msg.selector, timestamp: msg.timestamp, tried: msg.tried });
        chrome.storage.local.set({ wa_selector_fails: fails });
      });
      sendResponse({ ok: true });
      break;

    case 'START_CAMPAIGN':
      startCampaign(msg.payload).then(() => sendResponse({ ok: true }));
      return true;

    case 'PAUSE_CAMPAIGN':
      campaign.paused = true;
      if (timeoutId) clearTimeout(timeoutId);
      persistState().then(() => { broadcastStatus(); sendResponse({ ok: true }); });
      return true;

    case 'RESUME_CAMPAIGN':
      if (campaign.running && campaign.paused) {
        campaign.paused = false;
        persistState().then(() => scheduleNext());
      }
      sendResponse({ ok: true });
      break;

    case 'STOP_CAMPAIGN':
      stopCampaign();
      sendResponse({ ok: true });
      break;

    case 'RETRY_FAILED':
      retryFailed().then(() => sendResponse({ ok: true }));
      return true;

    case 'TEST_SEND':
      if (!campaign.running) {
        testSend(msg.payload).then(() => sendResponse({ ok: true }));
        return true;
      }
      sendResponse({ ok: false, reason: 'Campaign running' });
      break;

    case 'SCHEDULE_CAMPAIGN':
      scheduleCampaign(msg.payload).then(info => sendResponse({ ok: true, info }));
      return true;

    case 'CANCEL_SCHEDULE':
      cancelSchedule().then(() => sendResponse({ ok: true }));
      return true;

    case 'GET_STATUS':
      getScheduledInfo().then(sched => sendResponse({ campaign, scheduled: sched }));
      return true;

    case 'MESSAGE_SENT':
      handleAck(msg.phone, true, null);
      break;

    case 'MESSAGE_FAILED':
      handleAck(msg.phone, false, msg.reason);
      break;
  }
  return true;
});

// ─── Campaign Logic ───────────────────────────────────────────────────────────

async function startCampaign(payload) {
  if (timeoutId) clearTimeout(timeoutId);

  // Load today's sent count for daily limit tracking
  const todayKey = `wa_daily_${new Date().toISOString().slice(0, 10)}`;
  const dailyData = await chrome.storage.local.get(todayKey);
  const todaySentCount = dailyData[todayKey] || 0;

  campaign = {
    ...defaultCampaign(),
    running: true,
    contacts: payload.contacts,
    minDelay: payload.minDelay,
    maxDelay: payload.maxDelay,
    template: payload.template || '',
    useColumnMessage: payload.useColumnMessage || false,
    hasAttachment: payload.hasAttachment || false,
    defaultCountryCode: payload.defaultCountryCode || '91',
    dailyLimit: payload.dailyLimit || 0,
    todaySentCount,
    todayKey,
    startTime: Date.now(),
  };

  await ensureWaTab();
  await persistState();
  broadcastStatus();
  startHeartbeat();
  scheduleNext();
}

async function retryFailed() {
  if (!campaign.failedContacts.length) return;
  const toRetry = [...campaign.failedContacts];

  const todayKey = `wa_daily_${new Date().toISOString().slice(0, 10)}`;
  const dailyData = await chrome.storage.local.get(todayKey);
  const todaySentCount = dailyData[todayKey] || 0;

  campaign = {
    ...defaultCampaign(),
    running: true,
    contacts: toRetry,
    minDelay: campaign.minDelay,
    maxDelay: campaign.maxDelay,
    template: campaign.template,
    useColumnMessage: campaign.useColumnMessage,
    hasAttachment: campaign.hasAttachment,
    defaultCountryCode: campaign.defaultCountryCode,
    dailyLimit: campaign.dailyLimit,
    todaySentCount,
    todayKey,
    waTabId: campaign.waTabId,
    startTime: Date.now(),
  };
  await ensureWaTab();
  await persistState();
  broadcastStatus();
  startHeartbeat();
  scheduleNext();
}

async function testSend(payload) {
  await startCampaign({
    contacts: [{ phone: payload.phone, name: payload.name || 'Test', custom1: '', custom2: '', message: '' }],
    minDelay: 1,
    maxDelay: 1,
    template: payload.template,
    useColumnMessage: false,
    hasAttachment: payload.hasAttachment || false,
    defaultCountryCode: payload.defaultCountryCode || '91',
    dailyLimit: 0,
  });
}

async function scheduleCampaign(payload) {
  await chrome.alarms.clear(ALARM_NAME);
  const info = {
    scheduledAt: payload.scheduledAt,
    label: new Date(payload.scheduledAt).toLocaleString('en-IN'),
    payload,
  };
  await chrome.storage.local.set({ [SCHED_KEY]: info });
  await chrome.alarms.create(ALARM_NAME, { when: payload.scheduledAt });
  broadcastScheduled(info);
  return info;
}

async function cancelSchedule() {
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.storage.local.remove(SCHED_KEY);
  broadcastScheduled(null);
}

function scheduleNext() {
  if (!campaign.running || campaign.paused) return;
  if (campaign.currentIndex >= campaign.contacts.length) {
    finishCampaign();
    return;
  }

  // ── Daily limit check ──────────────────────────────────────────────────────
  if (campaign.dailyLimit > 0 && campaign.todaySentCount >= campaign.dailyLimit) {
    campaign.paused = true;
    persistState().then(() => broadcastStatus('DAILY_LIMIT'));
    return;
  }

  const delay = campaign.currentIndex === 0
    ? 1000
    : randomDelay(campaign.minDelay, campaign.maxDelay) * 1000;

  broadcastStatus();

  timeoutId = setTimeout(() => {
    sendToContact(campaign.contacts[campaign.currentIndex]);
  }, delay);
}

async function sendToContact(contact) {
  if (!campaign.running || campaign.paused) return;

  const message = buildMessage(contact);
  const phone   = sanitizePhone(contact.phone, campaign.defaultCountryCode);

  try {
    const waUrl = `https://web.whatsapp.com/send?phone=${phone}&text=`;
    await chrome.tabs.update(campaign.waTabId, { url: waUrl });
    await waitForTabLoad(campaign.waTabId);
    await waitForWaReady(campaign.waTabId); // adaptive poll — replaces fixed sleep(3500)

    await sendMessageWithTimeout(campaign.waTabId, {
      type: 'SEND_MESSAGE',
      message,
      phone,
      hasAttachment: campaign.hasAttachment,
    }, 45000); // 45s — extra headroom for large attachment uploads

  } catch (err) {
    console.error('[WA Bulk] sendToContact error:', err.message);
    await handleAck(phone, false, err.message);
  }
}

async function handleAck(phone, success, reason) {
  const contact = campaign.contacts[campaign.currentIndex];
  if (success) {
    campaign.sentCount++;
    // Persist daily count for limit tracking
    campaign.todaySentCount++;
    chrome.storage.local.set({ [campaign.todayKey]: campaign.todaySentCount }).catch(() => {});
  } else {
    campaign.failedCount++;
    if (contact) campaign.failedContacts.push(contact);
  }
  campaign.results.push({
    phone,
    name:      contact ? (contact.name || '') : '',
    status:    success ? 'sent' : 'failed',
    reason:    success ? '' : (reason || 'unknown'),
    timestamp: new Date().toISOString(),
  });
  campaign.currentIndex++;
  await persistState();
  broadcastStatus();
  if (campaign.running && !campaign.paused) scheduleNext();
}

// ── Spintax — {opt1|opt2|opt3} picks one at random ────────────────────────────
// Runs before variable substitution so spintax and {name} coexist cleanly.
// Only matches {x|y} patterns (must have pipe) — leaves {name}/{phone} alone.
function applySpintax(text) {
  return text.replace(/\{([^{}]+)\}/g, (match, inner) => {
    if (!inner.includes('|')) return match; // not spintax — leave for variable replacement
    const opts = inner.split('|');
    return opts[Math.floor(Math.random() * opts.length)].trim();
  });
}

function buildMessage(contact) {
  const tmpl = (campaign.useColumnMessage && contact.message)
    ? contact.message
    : campaign.template;
  const spun = applySpintax(tmpl);   // spintax first
  return personalizeTemplate(spun, contact); // variables second
}

// FIX: function replacer prevents $1/$&/$$ in contact data from corrupting output
function personalizeTemplate(template, contact) {
  return template
    .replace(/\{name\}/gi,    () => contact.name    || '')
    .replace(/\{phone\}/gi,   () => contact.phone   || '')
    .replace(/\{custom1\}/gi, () => contact.custom1 || '')
    .replace(/\{custom2\}/gi, () => contact.custom2 || '');
}

// ── Phone sanitization — configurable country code ─────────────────────────────
// cc: 2-3 digit country code string e.g. "91", "1", "44"
// Rules:
//   10-digit number  → prepend country code (most common: local number without CC)
//   0 + 10 digits    → strip leading 0, prepend CC (used in some countries)
//   already has CC   → use as-is
function sanitizePhone(phone, cc) {
  let p = String(phone).replace(/\D/g, '');
  const countryCode = String(cc || '91').replace(/\D/g, '');
  const ccLen = countryCode.length;
  if (p.length === 10) {
    p = countryCode + p;
  } else if (p.startsWith('0') && p.length === 10 + ccLen - 1) {
    // e.g. 0XXXXXXXXXX (11 digits for 2-digit CC) → strip 0, prepend CC
    p = countryCode + p.slice(1);
  }
  // else: already includes country code or unknown format — use as-is
  return p;
}

function stopCampaign() {
  campaign.running = false;
  campaign.paused  = false;
  if (timeoutId) clearTimeout(timeoutId);
  stopHeartbeat();
  persistState();
  broadcastStatus();
}

function finishCampaign() {
  campaign.running = false;
  campaign.paused  = false;
  stopHeartbeat();
  persistState();
  broadcastStatus('FINISHED');
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function ensureWaTab() {
  if (campaign.waTabId !== null) {
    try {
      const tab = await chrome.tabs.get(campaign.waTabId);
      if (tab?.url?.startsWith('https://web.whatsapp.com')) {
        await chrome.tabs.update(campaign.waTabId, { active: true });
        return;
      }
    } catch (e) {
      campaign.waTabId = null;
    }
  }

  const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (tabs.length > 0) {
    campaign.waTabId = tabs[0].id;
    await chrome.tabs.update(campaign.waTabId, { active: true });
  } else {
    // New tab — navigate to WA home and verify login before starting
    const tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com/' });
    campaign.waTabId = tab.id;
    await waitForTabLoad(campaign.waTabId);

    const loginStatus = await checkWaLogin(campaign.waTabId);
    if (loginStatus === false) {
      // QR screen detected — abort with clear error
      campaign.running = false;
      stopHeartbeat();
      broadcastStatus('NOT_LOGGED_IN');
      throw new Error('WhatsApp not logged in — scan the QR code in the new tab, then try again');
    }
    // loginStatus === true or null (unknown/timeout) — proceed optimistically
  }
}

// Poll WA Web for login state — only meaningful on the home page (non-/send URL).
// Returns: true = logged in, false = QR screen shown, null = timed out / unknown
// Fix 1/2/3 — uses active selectors (remote override if available) passed as args
async function checkWaLogin(tabId) {
  const sel = await getActiveSel();
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await sleep(600);
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId },
        args: [sel.chatList, sel.qrCode],
        func: (chatListSels, qrCodeSels) => {
          // Fix 1 — try all chat list selectors
          for (const s of chatListSels) {
            if (document.querySelector(s)) return 'ok';
          }
          // Fix 3 — structural: sidebar = logged in
          if (document.querySelector('aside') && document.querySelector('header')) return 'ok';

          // Fix 1 — try all QR code selectors
          for (const s of qrCodeSels) {
            if (document.querySelector(s)) return 'qr';
          }
          // Fix 3 — structural: canvas on page with no sidebar = QR screen
          if (document.querySelector('canvas') && !document.querySelector('aside')) return 'qr';

          return null;
        },
      });
      if (result === 'ok')  return true;
      if (result === 'qr')  return false;
    } catch (_) {}
  }
  return null; // timeout — proceed optimistically
}

// Adaptive poll for WA Web UI readiness — replaces all hardcoded sleep() delays.
// Exits when chat input appears OR error modal detected.
// Fix 1/2/3 — active selectors passed as args; structural fallbacks in injected func.
async function waitForWaReady(tabId) {
  const sel = await getActiveSel();
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    await sleep(400);
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId },
        args: [sel.chatInput, sel.modalSelectors],
        func: (chatInputSels, modalSels) => {
          // Fix 1 — try all chat input selectors
          for (const s of chatInputSels) {
            if (document.querySelector(s)) return true;
          }
          // Fix 3 — structural: contenteditable inside footer (any WA version)
          const footer = document.querySelector('footer');
          if (footer && footer.querySelector("[contenteditable='true']")) return true;

          // Universal modal detection — Fix 3: structural (any language)
          for (const sel of modalSels) {
            const modal = document.querySelector(sel);
            if (!modal) continue;
            if (modal.querySelector('button')) return true; // modal + dismiss btn = error
            // Multi-language text fallback
            const t = modal.textContent.toLowerCase();
            if (
              t.includes('not registered') || t.includes('invalid') ||
              t.includes('no account')     || t.includes('no está registrado') ||
              t.includes('não está')       || t.includes('nicht registriert')
            ) return true;
          }
          return false;
        },
      });
      if (result) return;
    } catch (_) { /* tab still loading — retry next tick */ }
  }
  // Max wait exceeded — proceed; content script handles error cases
}

function sendMessageWithTimeout(tabId, message, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Content script timed out'));
    }, timeoutMs);
    chrome.tabs.sendMessage(tabId, message, response => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(response);
    });
  });
}

function waitForTabLoad(tabId) {
  return new Promise(async resolve => {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.status === 'complete') { resolve(); return; }
    } catch (e) {}

    let resolved = false;
    const done = () => {
      if (resolved) return;
      resolved = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(fallback);
      resolve();
    };
    const listener = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const fallback  = setTimeout(done, 30000);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function computeEta() {
  if (!campaign.startTime) return null;
  const processed = campaign.sentCount + campaign.failedCount;
  if (processed === 0) return null;
  const avgMs     = (Date.now() - campaign.startTime) / processed;
  const remaining = campaign.contacts.length - campaign.currentIndex;
  return Math.round(avgMs * remaining);
}

// Debounced broadcastStatus:
//   Named events (FINISHED, RESTORED, SCHEDULE_FIRED, DAILY_LIMIT, NOT_LOGGED_IN) fire immediately.
//   Bare PROGRESS calls from handleAck are coalesced into one send per 150ms.
function broadcastStatus(event) {
  if (event) {
    clearTimeout(_broadcastTimer);
    _broadcastTimer = null;
    _sendBroadcast(event);
  } else {
    if (_broadcastTimer) return; // already queued
    _broadcastTimer = setTimeout(() => {
      _broadcastTimer = null;
      _sendBroadcast('PROGRESS');
    }, 150);
  }
}

function _sendBroadcast(event) {
  chrome.runtime.sendMessage({
    type: 'STATUS_UPDATE',
    event,
    campaign: {
      running:             campaign.running,
      paused:              campaign.paused,
      total:               campaign.contacts.length,
      currentIndex:        campaign.currentIndex,
      sentCount:           campaign.sentCount,
      failedCount:         campaign.failedCount,
      currentContact:      campaign.contacts[campaign.currentIndex] || null,
      failedContactsCount: campaign.failedContacts.length,
      results:             campaign.results.slice(-200), // cap broadcast payload
      etaMs:               computeEta(),
      todaySentCount:      campaign.todaySentCount,
      dailyLimit:          campaign.dailyLimit,
    }
  }).catch(() => {});
}

function broadcastScheduled(info) {
  chrome.runtime.sendMessage({ type: 'SCHEDULED_UPDATE', info }).catch(() => {});
}

function randomDelay(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
