// WA Bulk Sender - Content Script
// Runs inside web.whatsapp.com — finds chat input and sends messages

(function () {
  'use strict';

  let lastSendAttempt = 0;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'SEND_MESSAGE') {
      handleSend(msg.message, msg.phone);
      sendResponse({ ok: true });
    }
    return true;
  });

  async function handleSend(message, phone) {
    try {
      await waitForChatInput(8000);
      await typeMessage(message);
      await sleep(800);
      await clickSend();
      await sleep(500);
      chrome.runtime.sendMessage({ type: 'MESSAGE_SENT', phone });
    } catch (err) {
      console.warn('[WA Bulk] Send failed:', err.message);
      chrome.runtime.sendMessage({ type: 'MESSAGE_FAILED', phone, reason: err.message });
    }
  }

  // ─── DOM Helpers ────────────────────────────────────────────────────────────

  async function waitForChatInput(timeout = 8000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const box = getChatInputBox();
      if (box) return box;
      await sleep(400);
    }
    throw new Error('Chat input not found — contact may not exist on WhatsApp');
  }

  function getChatInputBox() {
    // WhatsApp Web uses a contenteditable div
    return (
      document.querySelector('div[data-tab="10"][contenteditable="true"]') ||
      document.querySelector('div[contenteditable="true"][data-lexical-editor="true"]') ||
      document.querySelector('footer div[contenteditable="true"]') ||
      document.querySelector('div[title="Type a message"]')
    );
  }

  async function typeMessage(message) {
    const box = getChatInputBox();
    if (!box) throw new Error('Input box not found');

    box.focus();
    await sleep(200);

    // Clear existing content
    box.innerHTML = '';
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);

    // WhatsApp uses React/Lexical — we simulate real keystrokes
    // Split on newlines to handle multi-line messages
    const lines = message.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Insert text via clipboard API (most reliable for special chars & emojis)
      await pasteText(box, line);
      if (i < lines.length - 1) {
        // Shift+Enter for newline inside WA
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
        await sleep(100);
      }
    }
    await sleep(300);
  }

  async function pasteText(el, text) {
    el.focus();
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dataTransfer, bubbles: true }));
    await sleep(150);

    // Fallback: execCommand if paste didn't work
    if (!el.textContent.includes(text.slice(0, 5)) && text.length > 0) {
      document.execCommand('insertText', false, text);
    }
  }

  async function clickSend() {
    // Try send button first
    const sendBtn =
      document.querySelector('button[data-tab="11"]') ||
      document.querySelector('button[aria-label="Send"]') ||
      document.querySelector('[data-icon="send"]')?.closest('button') ||
      document.querySelector('span[data-icon="send"]')?.closest('button');

    if (sendBtn) {
      sendBtn.click();
      return;
    }

    // Fallback: press Enter
    const box = getChatInputBox();
    if (box) {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
      box.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', keyCode: 13, bubbles: true }));
    } else {
      throw new Error('Send button not found');
    }
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

})();
