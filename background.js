// WA Bulk Sender - Background Service Worker
// Manages campaign state, tab reuse, and message scheduling

let campaign = {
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
};

let timeoutId = null;

// ─── Message Handlers ────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.type) {

    case 'START_CAMPAIGN':
      startCampaign(msg.payload);
      sendResponse({ ok: true });
      break;

    case 'PAUSE_CAMPAIGN':
      campaign.paused = true;
      if (timeoutId) clearTimeout(timeoutId);
      broadcastStatus();
      sendResponse({ ok: true });
      break;

    case 'RESUME_CAMPAIGN':
      if (campaign.running && campaign.paused) {
        campaign.paused = false;
        scheduleNext();
      }
      sendResponse({ ok: true });
      break;

    case 'STOP_CAMPAIGN':
      stopCampaign();
      sendResponse({ ok: true });
      break;

    case 'GET_STATUS':
      sendResponse({ campaign });
      break;

    case 'MESSAGE_SENT':
      // Ack from content script
      campaign.sentCount++;
      campaign.currentIndex++;
      broadcastStatus();
      if (campaign.running && !campaign.paused) {
        scheduleNext();
      }
      break;

    case 'MESSAGE_FAILED':
      campaign.failedCount++;
      campaign.currentIndex++;
      broadcastStatus();
      if (campaign.running && !campaign.paused) {
        scheduleNext();
      }
      break;
  }
  return true;
});

// ─── Campaign Logic ───────────────────────────────────────────────────────────

async function startCampaign(payload) {
  campaign = {
    running: true,
    paused: false,
    contacts: payload.contacts,
    currentIndex: 0,
    minDelay: payload.minDelay,
    maxDelay: payload.maxDelay,
    sentCount: 0,
    failedCount: 0,
    waTabId: null,
    template: payload.template || '',
    useColumnMessage: payload.useColumnMessage || false,
  };

  // Find or create WhatsApp Web tab
  const tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
  if (tabs.length > 0) {
    campaign.waTabId = tabs[0].id;
    await chrome.tabs.update(campaign.waTabId, { active: true });
  } else {
    const tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com/' });
    campaign.waTabId = tab.id;
    // Wait for WA to load
    await waitForTabLoad(campaign.waTabId);
    await sleep(5000); // Extra time for WA init
  }

  broadcastStatus();
  scheduleNext();
}

function scheduleNext() {
  if (!campaign.running || campaign.paused) return;
  if (campaign.currentIndex >= campaign.contacts.length) {
    finishCampaign();
    return;
  }

  const contact = campaign.contacts[campaign.currentIndex];
  const delay = campaign.currentIndex === 0
    ? 1000
    : randomDelay(campaign.minDelay, campaign.maxDelay) * 1000;

  broadcastStatus();

  timeoutId = setTimeout(() => {
    sendToContact(contact);
  }, delay);
}

async function sendToContact(contact) {
  if (!campaign.running || campaign.paused) return;

  const message = buildMessage(contact);
  const phone = sanitizePhone(contact.phone);

  try {
    // Navigate to WA chat URL using wa.me link within the same tab
    const waUrl = `https://web.whatsapp.com/send?phone=${phone}&text=`;
    await chrome.tabs.update(campaign.waTabId, { url: waUrl });
    await waitForTabLoad(campaign.waTabId);
    await sleep(3500); // Wait for chat to open

    // Inject message via content script
    await chrome.tabs.sendMessage(campaign.waTabId, {
      type: 'SEND_MESSAGE',
      message: message,
      phone: phone,
    });
  } catch (err) {
    console.error('Send error:', err);
    campaign.failedCount++;
    campaign.currentIndex++;
    broadcastStatus();
    if (campaign.running && !campaign.paused) scheduleNext();
  }
}

function buildMessage(contact) {
  if (campaign.useColumnMessage && contact.message) {
    return personalizeTemplate(contact.message, contact);
  }
  return personalizeTemplate(campaign.template, contact);
}

function personalizeTemplate(template, contact) {
  return template
    .replace(/\{name\}/gi, contact.name || '')
    .replace(/\{phone\}/gi, contact.phone || '')
    .replace(/\{custom1\}/gi, contact.custom1 || '')
    .replace(/\{custom2\}/gi, contact.custom2 || '');
}

function sanitizePhone(phone) {
  // Remove spaces, dashes, +, brackets
  let p = String(phone).replace(/[\s\-\(\)\+]/g, '');
  // If starts with 0, assume India and replace with 91
  if (p.startsWith('0')) p = '91' + p.slice(1);
  // If 10 digits (India), prepend 91
  if (p.length === 10 && !p.startsWith('91')) p = '91' + p;
  return p;
}

function stopCampaign() {
  campaign.running = false;
  campaign.paused = false;
  if (timeoutId) clearTimeout(timeoutId);
  broadcastStatus();
}

function finishCampaign() {
  campaign.running = false;
  campaign.paused = false;
  broadcastStatus('FINISHED');
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function randomDelay(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function waitForTabLoad(tabId) {
  return new Promise(resolve => {
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function broadcastStatus(event) {
  const status = {
    type: 'STATUS_UPDATE',
    event: event || 'PROGRESS',
    campaign: {
      running: campaign.running,
      paused: campaign.paused,
      total: campaign.contacts.length,
      currentIndex: campaign.currentIndex,
      sentCount: campaign.sentCount,
      failedCount: campaign.failedCount,
      currentContact: campaign.contacts[campaign.currentIndex] || null,
    }
  };

  chrome.runtime.sendMessage(status).catch(() => {}); // popup may be closed
}
