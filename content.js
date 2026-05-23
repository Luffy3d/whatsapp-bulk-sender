// WA Bulk Sender - Content Script v1.5
// Runs inside web.whatsapp.com — finds chat input and sends messages
//
// v1.5 changes:
//   Fix 1 — Centralized SEL fallback chains + queryFirst() helper
//   Fix 2 — Remote selector config merged from chrome.storage.local (set by background.js)
//   Fix 3 — Structural fallbacks (footer position, role=textbox, data-icon) as last resort

(function () {
  'use strict';

  // ─── Bundled default selectors (Fix 1) ───────────────────────────────────────
  // Each key is an ordered fallback chain — first match wins.
  // NEVER use CSS class names (hashed by WA build, changes every deploy).
  // Prefer: data-testid > aria-label/role > data-icon > structural position.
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
      "button span[data-icon='send']",
    ],
    attachBtn: [
      "[data-testid='attach-btn']",
      "[data-testid='attach-menu-plus']",
      "[data-testid='clip']",
      "span[data-icon='attach-menu-plus']",
      "span[data-icon='clip']",
      "[title='Attach']",
    ],
    attachMenuImage: [
      "[data-testid='mi-attach-image']",
      "[data-testid='attach-image']",
      "[data-icon='image']",
      "[data-icon='camera']",
      "[data-icon='photo']",
    ],
    attachMenuDocument: [
      "[data-testid='mi-attach-document']",
      "[data-testid='attach-doc']",
      "[data-testid='mi-attach-media']",
      "[data-icon='document']",
      "[data-icon='doc']",
    ],
    attachSendBtn: [
      "[data-testid='send-btn']",
      "[data-testid='media-send-btn']",
      "span[data-icon='send']",
    ],
    captionInput: [
      "[data-testid='media-caption-input']",
      "[data-testid='caption-input']",
    ],
    modalSelectors: [
      "[data-testid='popup-contents']",
      "div[role='dialog']",
      "div[data-animate-modal-backdrop]",
    ],
  };

  // Active selectors — remote overrides bundled defaults (Fix 2)
  let SEL = deepMerge({}, DEFAULT_SEL);

  // Merge remote selectors from storage once on script load
  chrome.storage.local.get('wa_selectors', data => {
    if (data.wa_selectors) {
      SEL = deepMerge(DEFAULT_SEL, data.wa_selectors);
    }
  });

  // ─── Core helpers ──────────────────────────────────────────────────────────────

  // Returns first element matching any selector in the array (Fix 1)
  function queryFirst(selectors, root) {
    const ctx = root || document;
    for (const sel of selectors) {
      try {
        const el = ctx.querySelector(sel);
        if (el) return el;
      } catch (_) {}
    }
    return null;
  }

  // Deep merge: arrays replaced (not concatenated), objects merged
  function deepMerge(target, source) {
    const out = Object.assign({}, target);
    for (const key of Object.keys(source)) {
      if (Array.isArray(source[key])) {
        out[key] = [...source[key]]; // remote replaces default array
      } else if (source[key] && typeof source[key] === 'object') {
        out[key] = deepMerge(target[key] || {}, source[key]);
      } else {
        out[key] = source[key];
      }
    }
    return out;
  }

  // Report selector failure to background (for monitoring)
  function reportSelectorFail(name, tried) {
    try {
      chrome.runtime.sendMessage({
        type: 'SELECTOR_FAIL',
        selector: name,
        tried,
        url: location.href,
        timestamp: new Date().toISOString(),
      });
    } catch (_) {}
  }

  // ─── Message listener ─────────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'SEND_MESSAGE') {
      handleSend(msg.message, msg.phone, msg.hasAttachment);
      sendResponse({ ok: true });
    }
    return true;
  });

  async function handleSend(message, phone, hasAttachment) {
    try {
      await waitForChatInput(10000);

      if (hasAttachment) {
        await sendAttachment(message);
      } else if (message) {
        await typeMessage(message);
        await sleep(800);
        await clickSend();
      }

      await sleep(400);
      chrome.runtime.sendMessage({ type: 'MESSAGE_SENT', phone });
    } catch (err) {
      console.warn('[WA Bulk] Send failed:', err.message);
      chrome.runtime.sendMessage({ type: 'MESSAGE_FAILED', phone, reason: err.message });
    }
  }

  // ─── Attachment ────────────────────────────────────────────────────────────────
  // Strategy:
  //   1. Click paperclip → WA reveals attach-type menu (Photos, Documents, etc.)
  //   2. Click correct menu item by mimeType to get the right <input type="file">
  //      (avoids grabbing wrong input when multiple are revealed)
  //   3. Inject file via native property descriptor — bypasses React's read-only .files
  //      and avoids synthetic DragEvent (isTrusted: false rejected by WA)

  function attachCategory(mimeType) {
    if (!mimeType) return 'document';
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'image'; // WA routes video through photo picker
    return 'document';
  }

  async function clickAttachMenuItem(category) {
    const sels = category === 'image' ? SEL.attachMenuImage : SEL.attachMenuDocument;

    // data-testid + data-icon selectors
    for (const sel of sels) {
      try {
        const el = document.querySelector(sel);
        if (el) { el.click(); return true; }
      } catch (_) {}
    }

    // Fix 3 — structural fallback: find menu item closest to its <li> or <button>
    for (const sel of sels) {
      try {
        const el = document.querySelector(sel)?.closest('li, button');
        if (el) { el.click(); return true; }
      } catch (_) {}
    }

    reportSelectorFail('attachMenuItem_' + category, sels);
    return false;
  }

  async function sendAttachment(caption) {
    const data = await new Promise(r => chrome.storage.local.get('wa_attachment', r));
    if (!data.wa_attachment) throw new Error('No attachment stored — upload a file in Message tab first');

    const { base64, fileName, mimeType } = data.wa_attachment;
    const category = attachCategory(mimeType);

    // data URL → Blob → File
    const res  = await fetch(base64);
    const blob = await res.blob();
    const file = new File([blob], fileName, { type: mimeType });

    // Click paperclip button (Fix 1 + Fix 3 structural)
    const clipBtn = queryFirst(SEL.attachBtn) ||
      // Fix 3 — find any button containing an attach-like icon
      document.querySelector('button span[data-icon]')?.closest('button');
    if (!clipBtn) {
      reportSelectorFail('attachBtn', SEL.attachBtn);
      throw new Error('Attach button not found');
    }
    clipBtn.click();
    await sleep(400);

    // Click correct category menu item
    const menuClicked = await clickAttachMenuItem(category);
    if (menuClicked) await sleep(300);

    // Find correct file input — prefer category-specific accept attribute (Fix 1)
    let fileInput;
    if (category === 'image') {
      fileInput =
        document.querySelector("input[type='file'][accept*='image']") ||
        document.querySelector("input[type='file'][accept*='video']") ||
        // Fix 3 — structural: first file input inside the revealed menu area
        document.querySelector("input[type='file']");
    } else {
      fileInput =
        document.querySelector("input[type='file'][accept*='application']") ||
        document.querySelector("input[type='file'][accept*='*/*']")         ||
        document.querySelectorAll("input[type='file']")[1]                  ||
        document.querySelector("input[type='file']");
    }
    if (!fileInput) {
      reportSelectorFail('fileInput_' + category, []);
      throw new Error('File input not revealed after attach click');
    }

    // Inject via native property descriptor (bypasses React read-only .files)
    const dt = new DataTransfer();
    dt.items.add(file);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')
      .set.call(fileInput, dt.files);
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));

    // Poll for attachment send button (Fix 1)
    const sendBtn = await pollFor(
      () => queryFirst(SEL.attachSendBtn),
      12000
    );
    if (!sendBtn) {
      reportSelectorFail('attachSendBtn', SEL.attachSendBtn);
      throw new Error('Attachment send button not found — preview dialog timeout');
    }

    // Type caption inside the dialog (Fix 1)
    if (caption) {
      const captionBox = queryFirst(SEL.captionInput);
      if (captionBox) {
        captionBox.focus();
        await sleep(200);
        const lines = caption.split('\n');
        for (let i = 0; i < lines.length; i++) {
          await pasteText(captionBox, lines[i]);
          if (i < lines.length - 1) {
            captionBox.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
            await sleep(100);
          }
        }
        await sleep(300);
      }
    }

    sendBtn.click();
  }

  // ─── Polling ───────────────────────────────────────────────────────────────────

  async function pollFor(fn, timeout = 10000, interval = 300) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const result = fn();
      if (result) return result;
      await sleep(interval);
    }
    return null;
  }

  // ─── DOM Helpers ───────────────────────────────────────────────────────────────

  async function waitForChatInput(timeout = 10000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const modalErr = getModalError();
      if (modalErr) { dismissModal(); throw new Error(modalErr); }
      const box = getChatInputBox();
      if (box) return box;
      await sleep(400);
    }
    const modalErr = getModalError();
    if (modalErr) { dismissModal(); throw new Error(modalErr); }
    reportSelectorFail('chatInput', SEL.chatInput);
    throw new Error('Chat input not found — number may not exist on WhatsApp');
  }

  // Universal modal detection — language-agnostic.
  // Primary: modal element + has dismiss button + no footer chat input = error (any language).
  // Secondary: multi-language text fallback for edge cases.
  function getModalError() {
    for (const sel of SEL.modalSelectors) {
      const modal = queryFirst([sel]);
      if (!modal) continue;

      // Primary structural check (Fix 3 — no text dependency)
      const hasButton = !!modal.querySelector('button');
      const hasFooter = !!document.querySelector("footer div[contenteditable='true']");
      if (hasButton && !hasFooter) return 'Number not registered on WhatsApp';

      // Multi-language text fallback
      const t = modal.textContent.toLowerCase();
      if (
        t.includes('not registered')        || // EN
        t.includes('invalid')               || // EN
        t.includes('no account')            || // EN
        t.includes('phone number shared')   || // EN (URL check)
        t.includes('no está registrado')    || // ES
        t.includes('não está registrado')   || // PT
        t.includes('nicht registriert')     || // DE
        t.includes('non registrato')        || // IT
        t.includes('पंजीकृत नहीं')         || // HI
        t.includes('مسجل')                  || // AR
        t.includes('登录')                   || // ZH
        t.includes('등록되지')               // KO
      ) return 'Number not registered on WhatsApp';
    }
    return null;
  }

  function dismissModal() {
    for (const sel of SEL.modalSelectors) {
      document.querySelectorAll(`${sel} button`).forEach(b => b.click());
    }
  }

  // Fix 1 + Fix 3 — queryFirst with structural fallback
  function getChatInputBox() {
    const byChain = queryFirst(SEL.chatInput);
    if (byChain) return byChain;

    // Fix 3 — structural: contenteditable inside footer (any WA version)
    const footer = document.querySelector('footer');
    if (footer) {
      const ce = footer.querySelector("[contenteditable='true']");
      if (ce) return ce;
    }

    // Fix 3 — structural: Lexical editor root anywhere in main pane
    return document.querySelector("[data-lexical-editor='true']") || null;
  }

  async function typeMessage(message) {
    const box = getChatInputBox();
    if (!box) throw new Error('Input box not found');

    box.focus();
    await sleep(200);

    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);
    if (box.textContent.trim()) {
      box.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContent', bubbles: true, cancelable: true }));
    }
    await sleep(100);

    const lines = message.split('\n');
    for (let i = 0; i < lines.length; i++) {
      await pasteText(box, lines[i]);
      if (i < lines.length - 1) {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
        await sleep(100);
      }
    }
    await sleep(300);
  }

  async function pasteText(el, text) {
    if (!text) return;
    el.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
    await sleep(150);

    const check = text.substring(0, Math.min(text.length, 10));
    if (text.length > 0 && !el.textContent.includes(check)) {
      el.dispatchEvent(new InputEvent('beforeinput', {
        data: text, inputType: 'insertText', bubbles: true, cancelable: true,
      }));
      await sleep(80);
      if (!el.textContent.includes(check)) {
        document.execCommand('insertText', false, text);
      }
    }
  }

  async function clickSend() {
    const sendBtn = queryFirst(SEL.sendBtn);
    if (sendBtn) { sendBtn.click(); return; }

    // Fix 3 — structural: press Enter if no send button found
    const box = getChatInputBox();
    if (box) {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      box.dispatchEvent(new KeyboardEvent('keyup',   { key: 'Enter', bubbles: true }));
    } else {
      reportSelectorFail('sendBtn', SEL.sendBtn);
      throw new Error('Send button not found');
    }
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

})();
