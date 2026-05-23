// WA Bulk Sender - Popup Script v1.4

(function () {
  'use strict';

  // ─── State ────────────────────────────────────────────────────────────────────
  let contacts = [];
  let useColumnMessage = false;
  let campaignRunning = false;
  let loggedResultsCount = 0;
  let cachedResults = [];
  let attachmentStored = false;
  let schedEnabled = false;
  let defaultCountryCode = '91';
  let dailyLimit = 0;

  // ─── DOM refs ─────────────────────────────────────────────────────────────────
  const $ = id => document.getElementById(id);
  const fileInput          = $('fileInput');
  const uploadArea         = $('uploadArea');
  const fileInfo           = $('fileInfo');
  const fileName           = $('fileName');
  const fileCount          = $('fileCount');
  const fileClear          = $('fileClear');
  const previewSection     = $('previewSection');
  const previewTable       = $('previewTable');
  const colMsgToggle       = $('colMsgToggle');
  const templateSection    = $('templateSection');
  const msgTemplate        = $('messageTemplate');
  const msgPreview         = $('msgPreview');
  const minDelayEl         = $('minDelay');
  const maxDelayEl         = $('maxDelay');
  const testPhone          = $('testPhone');
  const btnTestSend        = $('btnTestSend');
  const btnStart           = $('btnStart');
  const btnPause           = $('btnPause');
  const btnResume          = $('btnResume');
  const btnStop            = $('btnStop');
  const btnRetryFailed     = $('btnRetryFailed');
  const btnExportResults   = $('btnExportResults');
  const postCampaignBtns   = $('postCampaignBtns');
  const retryCount         = $('retryCount');
  const statusBadge        = $('statusBadge');
  const statusText         = $('statusText');
  const statSent           = $('statSent');
  const statFailed         = $('statFailed');
  const statRemaining      = $('statRemaining');
  const statTotal          = $('statTotal');
  const progressBar        = $('progressBar');
  const logWrap            = $('logWrap');
  const currentContactWrap = $('currentContactWrap');
  const currentContactText = $('currentContactText');
  const etaWrap            = $('etaWrap');
  const etaText            = $('etaText');

  // Attachment refs
  const attachArea         = $('attachArea');
  const attachInput        = $('attachInput');
  const attachInfo         = $('attachInfo');
  const attachName         = $('attachName');
  const attachSize         = $('attachSize');
  const attachIcon         = $('attachIcon');
  const attachClear        = $('attachClear');

  // Settings refs
  const settingsCountryCode = $('settingsCountryCode');
  const settingsDailyLimit  = $('settingsDailyLimit');
  const dailyLimitCard      = $('dailyLimitCard');
  const dailyLimitReached   = $('dailyLimitReached');

  // Schedule refs
  const schedToggle        = $('schedToggle');
  const schedSection       = $('schedSection');
  const schedDatetime      = $('schedDatetime');
  const btnSchedule        = $('btnSchedule');
  const btnCancelSchedule  = $('btnCancelSchedule');
  const schedCard          = $('schedCard');
  const schedLabel         = $('schedLabel');

  // ─── Tabs ─────────────────────────────────────────────────────────────────────
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      $(`panel-${tab.dataset.tab}`).classList.add('active');
    });
  });

  // ─── Load saved settings ──────────────────────────────────────────────────────
  chrome.storage.local.get(['wa_template', 'wa_minDelay', 'wa_maxDelay', 'wa_useColMsg', 'wa_attachment', 'wa_countryCode', 'wa_dailyLimit'], data => {
    if (data.wa_template)  msgTemplate.value = data.wa_template;
    if (data.wa_minDelay)  minDelayEl.value  = data.wa_minDelay;
    if (data.wa_maxDelay)  maxDelayEl.value  = data.wa_maxDelay;
    if (data.wa_useColMsg) {
      useColumnMessage = true;
      colMsgToggle.classList.add('on');
      templateSection.style.display = 'none';
    }
    if (data.wa_attachment) {
      const { fileName, mimeType, base64 } = data.wa_attachment;
      const sizeKb = base64 ? Math.round(base64.length * 0.75 / 1024) : 0;
      attachIcon.textContent = mimeIconFor(mimeType);
      attachName.textContent = fileName;
      attachSize.textContent = `~${sizeKb} KB`;
      attachInfo.classList.add('show');
      attachmentStored = true;
    }
    // Load settings
    if (data.wa_countryCode) {
      defaultCountryCode = data.wa_countryCode;
      settingsCountryCode.value = data.wa_countryCode;
    }
    if (data.wa_dailyLimit !== undefined) {
      dailyLimit = data.wa_dailyLimit;
      settingsDailyLimit.value = data.wa_dailyLimit;
    }
    updatePreview();
  });

  // ─── File Upload ──────────────────────────────────────────────────────────────
  uploadArea.addEventListener('dragover', e => { e.preventDefault(); uploadArea.classList.add('drag'); });
  uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('drag'));
  uploadArea.addEventListener('drop', e => {
    e.preventDefault();
    uploadArea.classList.remove('drag');
    if (e.dataTransfer.files[0]) processFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) processFile(fileInput.files[0]);
  });
  fileClear.addEventListener('click', () => {
    contacts = [];
    fileInfo.classList.remove('show');
    previewSection.style.display = 'none';
    fileInput.value = '';
    updateStartBtn();
  });

  // ─── Attachment upload ────────────────────────────────────────────────────────
  attachArea.addEventListener('dragover', e => { e.preventDefault(); attachArea.classList.add('drag'); });
  attachArea.addEventListener('dragleave', () => attachArea.classList.remove('drag'));
  attachArea.addEventListener('drop', e => {
    e.preventDefault();
    attachArea.classList.remove('drag');
    if (e.dataTransfer.files[0]) processAttachment(e.dataTransfer.files[0]);
  });
  attachInput.addEventListener('change', () => {
    if (attachInput.files[0]) processAttachment(attachInput.files[0]);
  });
  attachClear.addEventListener('click', () => {
    chrome.storage.local.remove('wa_attachment');
    attachInfo.classList.remove('show');
    attachInput.value = '';
    attachmentStored = false;
    addLog('📎 Attachment removed.', 'info');
  });

  function mimeIconFor(mime) {
    if (!mime) return '📎';
    if (mime.startsWith('image/'))                              return '🖼️';
    if (mime === 'application/pdf')                            return '📄';
    if (mime.includes('spreadsheet') || mime.includes('excel')) return '📊';
    if (mime.includes('word') || mime.includes('document'))    return '📝';
    if (mime.startsWith('video/'))                             return '🎬';
    if (mime.startsWith('audio/'))                             return '🎵';
    return '📎';
  }

  function processAttachment(file) {
    const MAX = 16 * 1024 * 1024; // 16 MB (unlimitedStorage in manifest removes old 5MB cap)
    if (file.size > MAX) {
      alert(`File is ${(file.size / 1024 / 1024).toFixed(1)} MB. Maximum is 16 MB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = e => {
      const base64 = e.target.result; // data URL
      chrome.storage.local.set({
        wa_attachment: { base64, fileName: file.name, mimeType: file.type }
      }, () => {
        attachIcon.textContent = mimeIconFor(file.type);
        attachName.textContent = file.name;
        attachSize.textContent = `${(file.size / 1024).toFixed(0)} KB`;
        attachInfo.classList.add('show');
        attachmentStored = true;
        addLog(`📎 Attachment ready: ${file.name} (${(file.size / 1024).toFixed(0)} KB)`, 'info');
      });
    };
    reader.readAsDataURL(file);
  }

  // ─── Schedule toggle & controls ───────────────────────────────────────────────
  schedToggle.addEventListener('click', () => {
    schedEnabled = !schedEnabled;
    schedToggle.classList.toggle('on', schedEnabled);
    schedSection.style.display = schedEnabled ? 'block' : 'none';
    if (schedEnabled && !schedDatetime.value) {
      // Default to 1 hour from now
      const d = new Date(Date.now() + 60 * 60 * 1000);
      schedDatetime.value = d.toISOString().slice(0, 16);
    }
  });

  btnSchedule.addEventListener('click', () => {
    if (contacts.length === 0) { alert('Upload a contact file first.'); return; }
    const template = msgTemplate.value.trim();
    if (!useColumnMessage && !template) { alert('Enter a message template first.'); return; }
    if (!schedDatetime.value)           { alert('Pick a date and time.'); return; }

    const scheduledAt = new Date(schedDatetime.value).getTime();
    if (scheduledAt <= Date.now()) { alert('Scheduled time must be in the future.'); return; }

    const minD = parseInt(minDelayEl.value) || 20;
    const maxD = parseInt(maxDelayEl.value) || 45;
    if (maxD < minD) { alert('Max delay must be ≥ min delay.'); return; }

    chrome.runtime.sendMessage({
      type: 'SCHEDULE_CAMPAIGN',
      payload: { contacts, minDelay: minD, maxDelay: maxD, template, useColumnMessage, hasAttachment: attachmentStored,
                 defaultCountryCode, dailyLimit, scheduledAt }
    }, res => {
      if (res && res.ok) {
        addLog(`📅 Campaign scheduled for ${new Date(scheduledAt).toLocaleString('en-IN')}`, 'info');
        schedEnabled = false;
        schedToggle.classList.remove('on');
        schedSection.style.display = 'none';
        document.querySelector('[data-tab="campaign"]').click();
      }
    });
  });

  btnCancelSchedule.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'CANCEL_SCHEDULE' });
    addLog('📅 Scheduled campaign cancelled.', 'info');
  });

  // ─── Settings handlers ────────────────────────────────────────────────────────
  settingsCountryCode.addEventListener('change', () => {
    defaultCountryCode = settingsCountryCode.value;
    chrome.storage.local.set({ wa_countryCode: defaultCountryCode });
  });

  settingsDailyLimit.addEventListener('change', () => {
    dailyLimit = parseInt(settingsDailyLimit.value) || 0;
    chrome.storage.local.set({ wa_dailyLimit: dailyLimit });
  });

  // Normalize phone for dedup — mirrors background.js sanitizePhone logic
  function normalizePhone(phone) {
    let p = String(phone).replace(/\D/g, '');
    const cc = String(defaultCountryCode || '91').replace(/\D/g, '');
    if (p.length === 10) p = cc + p;
    else if (p.startsWith('0') && p.length === 11) p = cc + p.slice(1);
    return p;
  }

  function processFile(file) {
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

        if (rows.length === 0) { alert('File appears to be empty.'); return; }

        // Normalize column headers + map fields
        const mapped = rows.map(row => {
          const norm = {};
          Object.keys(row).forEach(k => { norm[k.toLowerCase().trim()] = String(row[k]).trim(); });
          return {
            phone:   norm.phone   || norm.mobile || norm.number || norm.whatsapp || '',
            name:    norm.name    || norm.contact || norm.client || '',
            message: norm.message || norm.msg     || '',
            custom1: norm.custom1 || norm.col1    || '',
            custom2: norm.custom2 || norm.col2    || '',
          };
        }).filter(c => c.phone);

        // Deduplicate by normalized phone
        const seen = new Set();
        let dupCount = 0;
        contacts = mapped.filter(c => {
          const key = normalizePhone(c.phone);
          if (seen.has(key)) { dupCount++; return false; }
          seen.add(key);
          return true;
        });

        if (dupCount > 0) {
          addLog(`⚠️ Removed ${dupCount} duplicate phone number(s)`, 'info');
        }

        fileName.textContent = file.name;
        fileCount.textContent = `${contacts.length} contacts`;
        fileInfo.classList.add('show');
        renderPreview();
        previewSection.style.display = 'block';
        updateStartBtn();
        addLog(`Loaded ${contacts.length} contacts from "${file.name}"${dupCount ? ` (${dupCount} dupes removed)` : ''}`, 'info');
      } catch (err) {
        alert('Could not read file: ' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function renderPreview() {
    if (!contacts.length) return;
    const cols = ['phone', 'name', 'message', 'custom1', 'custom2'].filter(c =>
      contacts.some(r => r[c])
    );
    let html = `<thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>`;
    contacts.slice(0, 5).forEach(row => {
      html += `<tr>${cols.map(c => `<td>${row[c] || '—'}</td>`).join('')}</tr>`;
    });
    html += '</tbody>';
    previewTable.innerHTML = html;
  }

  // ─── Column message toggle ────────────────────────────────────────────────────
  colMsgToggle.addEventListener('click', () => {
    useColumnMessage = !useColumnMessage;
    colMsgToggle.classList.toggle('on', useColumnMessage);
    templateSection.style.display = useColumnMessage ? 'none' : 'block';
    chrome.storage.local.set({ wa_useColMsg: useColumnMessage });
  });

  // ─── Variable chips ───────────────────────────────────────────────────────────
  document.querySelectorAll('.var-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const v = chip.dataset.var;
      const s = msgTemplate.selectionStart;
      const e = msgTemplate.selectionEnd;
      const val = msgTemplate.value;
      msgTemplate.value = val.slice(0, s) + v + val.slice(e);
      msgTemplate.focus();
      msgTemplate.selectionStart = msgTemplate.selectionEnd = s + v.length;
      updatePreview();
    });
  });

  // ─── Message preview + save settings ─────────────────────────────────────────
  msgTemplate.addEventListener('input', () => {
    updatePreview();
    chrome.storage.local.set({ wa_template: msgTemplate.value });
  });
  minDelayEl.addEventListener('change', () => chrome.storage.local.set({ wa_minDelay: minDelayEl.value }));
  maxDelayEl.addEventListener('change', () => chrome.storage.local.set({ wa_maxDelay: maxDelayEl.value }));

  function updatePreview() {
    const sample = contacts[0] || { name: 'Ravi Kumar', phone: '9876543210', custom1: 'Manufacturing', custom2: '' };
    // Spintax preview: always show first option (so user knows what a spintax block does)
    const spunPreview = msgTemplate.value.replace(/\{([^{}]+)\}/g, (match, inner) => {
      if (!inner.includes('|')) return match; // not spintax — leave for variable replacement
      return inner.split('|')[0].trim() + ' [+' + (inner.split('|').length - 1) + ']';
    });
    const preview = spunPreview
      .replace(/\{name\}/gi,    () => sample.name    || 'Ravi Kumar')
      .replace(/\{phone\}/gi,   () => sample.phone   || '9876543210')
      .replace(/\{custom1\}/gi, () => sample.custom1 || 'Sample')
      .replace(/\{custom2\}/gi, () => sample.custom2 || '');
    msgPreview.textContent = preview || 'Your preview will appear here…';
  }

  // ─── Start button state ───────────────────────────────────────────────────────
  function updateStartBtn() {
    btnStart.disabled = contacts.length === 0;
  }
  updateStartBtn();

  // ─── Campaign controls ────────────────────────────────────────────────────────
  btnStart.addEventListener('click', () => {
    if (contacts.length === 0) { alert('Upload a contact file first.'); return; }
    const template = msgTemplate.value.trim();
    if (!useColumnMessage && !template) { alert('Enter a message template.'); return; }

    const minD = parseInt(minDelayEl.value) || 20;
    const maxD = parseInt(maxDelayEl.value) || 45;
    if (maxD < minD) { alert('Max delay must be ≥ min delay.'); return; }

    loggedResultsCount = 0;
    cachedResults = [];
    document.querySelector('[data-tab="campaign"]').click();

    chrome.runtime.sendMessage({
      type: 'START_CAMPAIGN',
      payload: { contacts, minDelay: minD, maxDelay: maxD, template, useColumnMessage, hasAttachment: attachmentStored,
                 defaultCountryCode, dailyLimit }
    });
    addLog('Campaign started — opening WhatsApp Web…', 'info');
  });

  btnPause.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'PAUSE_CAMPAIGN' });
    addLog('Campaign paused.', 'info');
  });

  btnResume.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'RESUME_CAMPAIGN' });
    addLog('Campaign resumed.', 'info');
  });

  btnStop.addEventListener('click', () => {
    if (!confirm('Stop campaign? Current progress will be lost.')) return;
    chrome.runtime.sendMessage({ type: 'STOP_CAMPAIGN' });
    addLog('Campaign stopped by user.', 'err');
  });

  // ─── Retry failed ─────────────────────────────────────────────────────────────
  btnRetryFailed.addEventListener('click', () => {
    loggedResultsCount = 0;
    cachedResults = [];
    chrome.runtime.sendMessage({ type: 'RETRY_FAILED' });
    addLog('Retrying failed contacts…', 'info');
  });

  // ─── Export results CSV ───────────────────────────────────────────────────────
  btnExportResults.addEventListener('click', () => {
    if (!cachedResults.length) { alert('No results to export yet.'); return; }
    const headers = ['phone', 'name', 'status', 'reason', 'timestamp'];
    const rows = cachedResults.map(r => [r.phone, r.name, r.status, r.reason || '', r.timestamp]);
    const csv = [headers, ...rows]
      .map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wa_results_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // ─── Test send ────────────────────────────────────────────────────────────────
  btnTestSend.addEventListener('click', () => {
    if (campaignRunning) { alert('Pause or stop the active campaign first.'); return; }
    const phone = testPhone.value.trim();
    const template = msgTemplate.value.trim();
    if (!phone) { alert('Enter a phone number to test.'); return; }
    if (!template) { alert('Enter a message template first.'); return; }
    chrome.runtime.sendMessage({ type: 'TEST_SEND', payload: { phone, template, name: 'Test', defaultCountryCode } });
    addLog(`📤 Test sending to ${phone}…`, 'info');
    document.querySelector('[data-tab="campaign"]').click();
  });

  // ─── Download sample file ─────────────────────────────────────────────────────
  $('btnDownloadSample').addEventListener('click', () => {
    const sampleData = [
      { phone: '919876543210', name: 'Raj Kumar',    message: 'Hi Raj! Custom msg for you.',     custom1: 'Mumbai', custom2: 'VIP'  },
      { phone: '919812345678', name: 'Priya Sharma', message: 'Hi Priya! Special offer inside.', custom1: 'Delhi',  custom2: 'Lead' },
      { phone: '919900011122', name: 'Arjun Singh',  message: '',                                custom1: 'Pune',   custom2: ''     },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Contacts');
    ws['!cols'] = [{ wch: 15 }, { wch: 18 }, { wch: 35 }, { wch: 12 }, { wch: 10 }];
    XLSX.writeFile(wb, 'wa_bulk_sample.xlsx');
  });

  // ─── Status updates from background ──────────────────────────────────────────
  chrome.runtime.onMessage.addListener(msg => {
    if (msg.type === 'STATUS_UPDATE')    applyStatus(msg);
    if (msg.type === 'SCHEDULED_UPDATE') applyScheduled(msg.info);
  });

  // Poll on open — resync if campaign was running or scheduled before popup opened
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, res => {
    if (res && res.campaign) {
      applyStatus({ event: res.campaign.running ? 'PROGRESS' : 'IDLE', campaign: res.campaign });
    }
    if (res && res.scheduled) {
      applyScheduled(res.scheduled);
    }
  });

  function applyStatus({ event, campaign: c }) {
    if (!c) return;

    campaignRunning = c.running;

    const total     = c.total     || 0;
    const sent      = c.sentCount || 0;
    const failed    = c.failedCount || 0;
    const remaining = Math.max(0, total - c.currentIndex);
    const pct       = total > 0 ? Math.round((c.currentIndex / total) * 100) : 0;

    statSent.textContent      = sent;
    statFailed.textContent    = failed;
    statRemaining.textContent = remaining;
    statTotal.textContent     = total;
    progressBar.style.width   = pct + '%';

    // ETA
    if (c.etaMs != null && c.running && !c.paused && remaining > 0) {
      const mins = Math.ceil(c.etaMs / 60000);
      etaText.textContent = mins <= 1 ? '< 1 min' : `~${mins} min`;
      etaWrap.style.display = 'flex';
    } else {
      etaWrap.style.display = 'none';
    }

    // Log new per-contact results
    if (c.results && c.results.length > loggedResultsCount) {
      const newResults = c.results.slice(loggedResultsCount);
      newResults.forEach(r => {
        if (r.status === 'sent') {
          addLog(`✅ ${r.name || r.phone}`, 'ok');
        } else {
          addLog(`❌ ${r.name || r.phone} — ${r.reason || 'failed'}`, 'err');
        }
      });
      loggedResultsCount = c.results.length;
      cachedResults = c.results;
    }

    // Post-campaign buttons
    const hasResults = (sent + failed) > 0;
    postCampaignBtns.style.display = hasResults ? 'flex' : 'none';
    if (c.failedContactsCount > 0) {
      btnRetryFailed.style.display = '';
      retryCount.textContent = c.failedContactsCount;
    } else {
      btnRetryFailed.style.display = 'none';
    }

    // Campaign action buttons
    if (c.running && !c.paused) {
      setStatus('running', '🟢 Running');
      btnStart.style.display  = 'none';
      btnPause.style.display  = '';
      btnResume.style.display = 'none';
      btnStop.style.display   = '';
    } else if (c.paused) {
      const label = event === 'RESTORED' ? '⏸ Paused (restarted)' : '⏸ Paused';
      setStatus('paused', label);
      btnStart.style.display  = 'none';
      btnPause.style.display  = 'none';
      btnResume.style.display = '';
      btnStop.style.display   = '';
    } else {
      setStatus('idle', event === 'FINISHED' ? '✅ Finished' : '⭕ Idle');
      btnStart.style.display  = '';
      btnPause.style.display  = 'none';
      btnResume.style.display = 'none';
      btnStop.style.display   = 'none';
    }

    // Currently sending indicator
    if (c.running && c.currentContact) {
      currentContactWrap.style.display = 'flex';
      currentContactText.textContent = `Sending to ${c.currentContact.name || ''} (${c.currentContact.phone})`;
    } else {
      currentContactWrap.style.display = 'none';
    }

    if (event === 'FINISHED') {
      addLog(`✅ Campaign complete! Sent: ${sent} | Failed: ${failed}`, 'ok');
    }
    if (event === 'RESTORED') {
      addLog('⚠️ Extension restarted mid-campaign. Press Resume to continue.', 'info');
    }
    if (event === 'SCHEDULE_FIRED') {
      applyScheduled(null); // hide scheduled card — it's now running
      addLog('📅 Scheduled campaign is now starting…', 'info');
    }
    if (event === 'DAILY_LIMIT') {
      const limit = c.dailyLimit || 0;
      const sent  = c.todaySentCount || 0;
      addLog(`🛡️ Daily limit reached (${sent}/${limit} sent today). Campaign paused. Resume tomorrow.`, 'info');
      // Show warning card in Settings tab
      if (dailyLimitCard && dailyLimitReached) {
        dailyLimitReached.textContent = sent;
        dailyLimitCard.classList.add('show');
      }
    }
    if (event === 'NOT_LOGGED_IN') {
      addLog('❌ WhatsApp not logged in — a new tab was opened. Scan the QR code, then start again.', 'err');
    }
  }

  function setStatus(type, text) {
    statusBadge.className = 'status-badge ' + type;
    statusText.textContent = text;
  }

  function applyScheduled(info) {
    if (info) {
      schedCard.style.display = 'block';
      schedLabel.textContent = info.label || new Date(info.scheduledAt).toLocaleString('en-IN');
    } else {
      schedCard.style.display = 'none';
    }
  }

  // ─── Log (capped at 200 entries) ──────────────────────────────────────────────
  function addLog(text, type = 'info') {
    const now = new Date().toLocaleTimeString('en-IN', { hour12: false });
    const el = document.createElement('div');
    el.className = `log-entry ${type}`;
    el.textContent = `[${now}] ${text}`;
    logWrap.appendChild(el);
    while (logWrap.children.length > 200) logWrap.removeChild(logWrap.firstChild);
    logWrap.scrollTop = logWrap.scrollHeight;
  }

  // Init
  updatePreview();
})();
