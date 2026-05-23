// WA Bulk Sender - Popup Script

(function () {
  'use strict';

  // ─── State ─────────────────────────────────────────────────────────────────
  let contacts = [];
  let useColumnMessage = false;
  let campaignRunning = false;
  let campaignPaused = false;

  // ─── DOM refs ──────────────────────────────────────────────────────────────
  const $ = id => document.getElementById(id);
  const fileInput       = $('fileInput');
  const uploadArea      = $('uploadArea');
  const fileInfo        = $('fileInfo');
  const fileName        = $('fileName');
  const fileCount       = $('fileCount');
  const fileClear       = $('fileClear');
  const previewSection  = $('previewSection');
  const previewTable    = $('previewTable');
  const colMsgToggle    = $('colMsgToggle');
  const templateSection = $('templateSection');
  const msgTemplate     = $('messageTemplate');
  const msgPreview      = $('msgPreview');
  const minDelayEl      = $('minDelay');
  const maxDelayEl      = $('maxDelay');
  const btnStart        = $('btnStart');
  const btnPause        = $('btnPause');
  const btnResume       = $('btnResume');
  const btnStop         = $('btnStop');
  const statusBadge     = $('statusBadge');
  const statusText      = $('statusText');
  const statSent        = $('statSent');
  const statFailed      = $('statFailed');
  const statRemaining   = $('statRemaining');
  const statTotal       = $('statTotal');
  const progressBar     = $('progressBar');
  const logWrap         = $('logWrap');
  const currentContactWrap = $('currentContactWrap');
  const currentContactText = $('currentContactText');

  // ─── Tabs ──────────────────────────────────────────────────────────────────
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      $(`panel-${tab.dataset.tab}`).classList.add('active');
    });
  });

  // ─── File Upload ───────────────────────────────────────────────────────────
  uploadArea.addEventListener('dragover', e => { e.preventDefault(); uploadArea.classList.add('drag'); });
  uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('drag'));
  uploadArea.addEventListener('drop', e => {
    e.preventDefault();
    uploadArea.classList.remove('drag');
    const file = e.dataTransfer.files[0];
    if (file) processFile(file);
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

  function processFile(file) {
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });

        if (rows.length === 0) { alert('File appears to be empty.'); return; }

        // Normalize headers (lowercase, trim)
        contacts = rows.map(row => {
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

        // Show file info
        fileName.textContent = file.name;
        fileCount.textContent = `${contacts.length} contacts`;
        fileInfo.classList.add('show');
        renderPreview();
        previewSection.style.display = 'block';
        updateStartBtn();
        addLog(`Loaded ${contacts.length} contacts from "${file.name}"`, 'info');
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

  // ─── Column message toggle ─────────────────────────────────────────────────
  colMsgToggle.addEventListener('click', () => {
    useColumnMessage = !useColumnMessage;
    colMsgToggle.classList.toggle('on', useColumnMessage);
    templateSection.style.display = useColumnMessage ? 'none' : 'block';
  });

  // ─── Variable chips ────────────────────────────────────────────────────────
  document.querySelectorAll('.var-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const v = chip.dataset.var;
      const start = msgTemplate.selectionStart;
      const end = msgTemplate.selectionEnd;
      const val = msgTemplate.value;
      msgTemplate.value = val.slice(0, start) + v + val.slice(end);
      msgTemplate.focus();
      msgTemplate.selectionStart = msgTemplate.selectionEnd = start + v.length;
      updatePreview();
    });
  });

  // ─── Message preview ───────────────────────────────────────────────────────
  msgTemplate.addEventListener('input', updatePreview);
  function updatePreview() {
    const sample = contacts[0] || { name: 'Ravi Kumar', phone: '9876543210', custom1: 'Manufacturing', custom2: '' };
    const tmpl = msgTemplate.value;
    const preview = tmpl
      .replace(/\{name\}/gi, sample.name || 'Ravi Kumar')
      .replace(/\{phone\}/gi, sample.phone || '9876543210')
      .replace(/\{custom1\}/gi, sample.custom1 || 'Sample')
      .replace(/\{custom2\}/gi, sample.custom2 || '');
    msgPreview.textContent = preview || 'Your preview will appear here…';
  }

  // ─── Start button state ────────────────────────────────────────────────────
  function updateStartBtn() {
    btnStart.disabled = contacts.length === 0;
  }
  updateStartBtn();

  // ─── Campaign controls ─────────────────────────────────────────────────────
  btnStart.addEventListener('click', () => {
    if (contacts.length === 0) { alert('Please upload a contact file first.'); return; }
    const template = msgTemplate.value.trim();
    if (!useColumnMessage && !template) { alert('Please enter a message template.'); return; }

    const minD = parseInt(minDelayEl.value) || 20;
    const maxD = parseInt(maxDelayEl.value) || 45;
    if (maxD < minD) { alert('Max delay must be ≥ min delay.'); return; }

    // Switch to campaign tab
    document.querySelector('[data-tab="campaign"]').click();

    chrome.runtime.sendMessage({
      type: 'START_CAMPAIGN',
      payload: { contacts, minDelay: minD, maxDelay: maxD, template, useColumnMessage }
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
    if (!confirm('Stop campaign? Progress will be lost.')) return;
    chrome.runtime.sendMessage({ type: 'STOP_CAMPAIGN' });
    addLog('Campaign stopped by user.', 'err');
  });

  // ─── Status updates ────────────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'STATUS_UPDATE') applyStatus(msg);
  });

  // Also poll on open (in case campaign was running before popup opened)
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, res => {
    if (res && res.campaign) {
      applyStatus({ event: res.campaign.running ? 'PROGRESS' : 'IDLE', campaign: res.campaign });
    }
  });

  function applyStatus({ event, campaign: c }) {
    if (!c) return;

    campaignRunning = c.running;
    campaignPaused = c.paused;

    const total = c.total || 0;
    const sent = c.sentCount || 0;
    const failed = c.failedCount || 0;
    const remaining = Math.max(0, total - c.currentIndex);
    const pct = total > 0 ? Math.round((c.currentIndex / total) * 100) : 0;

    statSent.textContent = sent;
    statFailed.textContent = failed;
    statRemaining.textContent = remaining;
    statTotal.textContent = total;
    progressBar.style.width = pct + '%';

    if (c.running && !c.paused) {
      setStatus('running', '🟢 Running');
      btnStart.style.display = 'none';
      btnPause.style.display = '';
      btnResume.style.display = 'none';
      btnStop.style.display = '';
    } else if (c.paused) {
      setStatus('paused', '⏸ Paused');
      btnStart.style.display = 'none';
      btnPause.style.display = 'none';
      btnResume.style.display = '';
      btnStop.style.display = '';
    } else {
      setStatus('idle', event === 'FINISHED' ? '✅ Finished' : '⭕ Idle');
      btnStart.style.display = '';
      btnPause.style.display = 'none';
      btnResume.style.display = 'none';
      btnStop.style.display = 'none';
    }

    if (c.currentContact && c.running) {
      currentContactWrap.style.display = 'flex';
      currentContactText.textContent = `Sending to ${c.currentContact.name || ''} (${c.currentContact.phone})`;
    } else {
      currentContactWrap.style.display = 'none';
    }

    if (event === 'FINISHED') {
      addLog(`✅ Campaign complete! Sent: ${sent} | Failed: ${failed}`, 'ok');
    }
  }

  function setStatus(type, text) {
    statusBadge.className = 'status-badge ' + type;
    statusText.textContent = text;
  }

  // ─── Log ───────────────────────────────────────────────────────────────────
  function addLog(text, type = 'info') {
    const now = new Date().toLocaleTimeString('en-IN', { hour12: false });
    const el = document.createElement('div');
    el.className = `log-entry ${type}`;
    el.textContent = `[${now}] ${text}`;
    logWrap.appendChild(el);
    logWrap.scrollTop = logWrap.scrollHeight;
  }

  // ─── Download Sample File ──────────────────────────────────────────────────
  document.getElementById('btnDownloadSample').addEventListener('click', () => {
    const sampleData = [
      { phone: '919876543210', name: 'Raj Kumar',    message: 'Hi Raj! Custom msg for you.',      custom1: 'Mumbai', custom2: 'VIP'  },
      { phone: '919812345678', name: 'Priya Sharma', message: 'Hi Priya! Special offer inside.',  custom1: 'Delhi',  custom2: 'Lead' },
      { phone: '919900011122', name: 'Arjun Singh',  message: '',                                 custom1: 'Pune',   custom2: ''     },
    ];
    const ws = XLSX.utils.json_to_sheet(sampleData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Contacts');
    ws['!cols'] = [{ wch: 15 }, { wch: 18 }, { wch: 35 }, { wch: 12 }, { wch: 10 }];
    XLSX.writeFile(wb, 'wa_bulk_sample.xlsx');
  });

  // Init
  updatePreview();
})();
