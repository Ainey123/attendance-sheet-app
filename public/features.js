/* features.js - Late Login Tracker + First-time Documents Verification + shared Download helpers.
   Loaded after app.js; uses its globals (fetchJson, showToast, selectedEmployee, adminPasscode, escapeHtml). */
(function () {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isAdminNow = () => typeof adminPasscode === 'string' && adminPasscode.trim() !== '';
  const toast = (m, t) => { try { showToast(m, t || 'info'); } catch (e) { console.log(m); } };

  /* ------------------------------------------------------------ Downloads */
  // columns: [{key,label}], rows: [{...}]. format: 'xlsx' | 'pdf'
  async function downloadTable(title, columns, rows, format, fileBase) {
    const base = (fileBase || title).replace(/[^\w\-]+/g, '_') + '_' + new Date().toISOString().slice(0, 10);
    if (format === 'pdf') {
      if (typeof html2pdf === 'undefined') return toast('PDF library load nahi hui, internet check karein', 'error');
      const wrap = document.createElement('div');
      wrap.style.cssText = 'padding:12px;font-family:Arial,sans-serif;color:#000;background:#fff;';
      wrap.innerHTML = `<h2 style="margin:0 0 8px">${esc(title)}</h2><div style="font-size:11px;margin-bottom:8px">Generated: ${new Date().toLocaleString()}</div>
        <table style="border-collapse:collapse;width:100%;font-size:10px"><thead><tr>${columns.map(c => `<th style="border:1px solid #444;padding:4px;background:#e5e7eb;text-align:left">${esc(c.label)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr>${columns.map(c => `<td style="border:1px solid #888;padding:4px">${esc(r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      return html2pdf().set({ margin: 8, filename: base + '.pdf', jsPDF: { orientation: 'landscape', unit: 'mm', format: 'a4' } }).from(wrap).save();
    }
    if (typeof ExcelJS !== 'undefined') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(title.slice(0, 30));
      ws.columns = columns.map(c => ({ header: c.label, key: c.key, width: Math.max(14, c.label.length + 4) }));
      ws.getRow(1).font = { bold: true };
      rows.forEach(r => ws.addRow(columns.reduce((o, c) => (o[c.key] = r[c.key], o), {})));
      const buf = await wb.xlsx.writeBuffer();
      return saveBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), base + '.xlsx');
    }
    const csv = [columns.map(c => c.label), ...rows.map(r => columns.map(c => r[c.key]))]
      .map(l => l.map(v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`).join(',')).join('\n');
    return saveBlob(new Blob(['\ufeff' + csv], { type: 'text/csv' }), base + '.csv');
  }
  function saveBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function saveDataUrl(dataUrl, name) {
    const a = document.createElement('a'); a.href = dataUrl; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }
  window.FeatureDownload = { table: downloadTable, blob: saveBlob, dataUrl: saveDataUrl };

  /* ------------------------------------------------ First-time documents */
  const DOCS_CACHE_PREFIX = 'docs_submitted_v1_';
  const isDocsCachedDone = (id) => {
    try { return Boolean(id && localStorage.getItem(DOCS_CACHE_PREFIX + id) === '1'); } catch (e) { return false; }
  };
  const markDocsCachedDone = (id) => {
    try { if (id) localStorage.setItem(DOCS_CACHE_PREFIX + id, '1'); } catch (e) {}
  };

  // Compress images via canvas so phone photos (~4MB) shrink to ~150KB (stays well under Vercel 4.5MB limit).
  const readFile = (file) => new Promise((res, rej) => {
    if (!file) return rej(new Error('File select karein'));
    if (file.type && file.type.startsWith('image/')) {
      const fr = new FileReader();
      fr.onerror = () => rej(new Error('File read nahi ho saki'));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => res({ name: file.name, type: file.type, dataUrl: fr.result });
        img.onload = () => {
          const maxDim = 1400;
          let w = img.width, h = img.height;
          if (w > maxDim || h > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          res({ name: file.name.replace(/\.[^.]+$/, '') + '.jpg', type: 'image/jpeg', dataUrl });
        };
        img.src = fr.result;
      };
      return fr.readAsDataURL(file);
    }
    if (file.size > 3 * 1024 * 1024) return rej(new Error('PDF/Doc file 3MB se choti honi chahiye'));
    const fr = new FileReader();
    fr.onload = () => res({ name: file.name, type: file.type, dataUrl: fr.result });
    fr.onerror = () => rej(new Error('File read nahi ho saki'));
    fr.readAsDataURL(file);
  });

  function ensureDocsModal() {
    let m = document.getElementById('modal-docs-required');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'modal-docs-required';
    m.className = 'modal-overlay hidden';
    m.style.zIndex = 10020;
    m.innerHTML = `
      <div class="modal-content" style="max-width:520px;width:94%;background:#0f172a;border:1px solid rgba(245,158,11,.5);border-radius:14px;padding:1.4rem;color:#f1f5f9;max-height:92vh;overflow:auto">
        <h3 style="margin:0 0 .3rem;color:#fbbf24">📄 Documents Submit Karein</h3>
        <p style="margin:0 0 1rem;font-size:.85rem;color:#94a3b8">Aap ne ye Documents pehle submit nahi kiye. Jab tak ye sab submit nahi honge, Login / Clocking nahi ho sakti.</p>
        <form id="docs-form" style="display:flex;flex-direction:column;gap:.7rem">
          <label>Name<input id="docs-name" required class="form-control" style="width:100%"></label>
          <label>Father Name<input id="docs-father" required class="form-control" style="width:100%"></label>
          <label>CNIC (13 digits)<input id="docs-cnic" required inputmode="numeric" maxlength="15" placeholder="35202-1234567-1" class="form-control" style="width:100%"></label>
          <label>CV (PDF / Image / Word)<input id="docs-cv" type="file" required accept=".pdf,.doc,.docx,image/*" style="width:100%"></label>
          <label>ID Card ki Photocopy<input id="docs-id" type="file" required accept=".pdf,image/*" style="width:100%"></label>
          <div id="docs-err" style="color:#f87171;font-size:.85rem"></div>
          <button type="submit" id="docs-submit" class="btn btn-primary" style="padding:.6rem;font-weight:700;cursor:pointer">Submit Documents</button>
        </form>
      </div>`;
    document.body.appendChild(m);
    m.querySelector('#docs-form').addEventListener('submit', onDocsSubmit);
    return m;
  }

  let docsEmployee = null;
  window.openDocsPrompt = function (emp) {
    emp = emp || (typeof selectedEmployee !== 'undefined' ? selectedEmployee : null);
    if (!emp) return;
    docsEmployee = emp;
    const m = ensureDocsModal();
    const nameEl = m.querySelector('#docs-name');
    if (!nameEl.value) nameEl.value = emp.name || '';
    m.classList.remove('hidden');
  };

  async function onDocsSubmit(ev) {
    ev.preventDefault();
    const err = document.getElementById('docs-err'); err.textContent = '';
    const btn = document.getElementById('docs-submit');
    btn.disabled = true; btn.textContent = 'Uploading...';
    try {
      const cv = await readFile(document.getElementById('docs-cv').files[0]);
      const idCopy = await readFile(document.getElementById('docs-id').files[0]);
      const res = await fetchJson('/api/onboarding/submit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: docsEmployee.id,
          name: document.getElementById('docs-name').value,
          fatherName: document.getElementById('docs-father').value,
          cnic: document.getElementById('docs-cnic').value,
          cv, idCopy
        })
      });
      if (res && res.success) {
        markDocsCachedDone(docsEmployee.id);
        document.getElementById('modal-docs-required').classList.add('hidden');
        document.getElementById('docs-form').reset();
        toast('✅ Documents submit ho gaye. Ab aap Clock In kar sakte hain.', 'success');
      } else err.textContent = (res && res.error) || 'Submit nahi ho saka';
    } catch (e) {
      err.textContent = e.message;
    } finally {
      btn.disabled = false; btn.textContent = 'Submit Documents';
    }
  }

  async function checkDocsFor(emp) {
    if (!emp || !emp.id) return;
    if (isDocsCachedDone(emp.id)) {
      const m = document.getElementById('modal-docs-required');
      if (m) m.classList.add('hidden');
      return;
    }
    try {
      const st = await fetchJson('/api/onboarding/status?employeeId=' + encodeURIComponent(emp.id));
      if (st && st.complete === true) {
        if (!st.transient) markDocsCachedDone(emp.id);
        const m = document.getElementById('modal-docs-required');
        if (m) m.classList.add('hidden');
      } else if (st && st.complete === false) {
        window.openDocsPrompt(emp);
      }
    } catch (e) { /* offline - the server still enforces the gate */ }
  }

  // Open the prompt as soon as an employee opens their page.
  if (typeof window.selectEmployee === 'function') {
    const orig = window.selectEmployee;
    window.selectEmployee = async function (employee) {
      const r = await orig.apply(this, arguments);
      checkDocsFor(employee);
      return r;
    };
  }

  /* ------------------------------------------------------ Late tracker */
  let lateSeen = null;            // Set of "empId|date" already announced
  let lateTimer = null;
  let lastLate = { late: [], dutyLabel: '9:00 AM', date: '' };
  const LATE_POLL_MS = 30000;

  function lateColumns() {
    return [
      { key: 'employeeName', label: 'Employee' }, { key: 'role', label: 'Role' },
      { key: 'date', label: 'Date' }, { key: 'clockInPkt', label: 'Clock-in Time' },
      { key: 'lateMinutes', label: 'Minutes Late' }
    ];
  }

  function ensureLateWidget() {
    let w = document.getElementById('late-tracker-widget');
    if (w) return w;
    w = document.createElement('div');
    w.id = 'late-tracker-widget';
    w.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9000;max-width:320px;font-size:.82rem;color:#f1f5f9';
    document.body.appendChild(w);
    return w;
  }

  function renderLateWidget() {
    const w = ensureLateWidget();
    const n = lastLate.late.length;
    if (!n) { w.style.display = 'none'; return; }
    w.style.display = 'block';
    const open = w.dataset.open === '1';
    w.innerHTML = `
      <div style="background:#7f1d1d;border:1px solid #ef4444;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5);overflow:hidden">
        <div id="late-w-head" style="padding:.5rem .75rem;cursor:pointer;font-weight:700">⏰ Aaj ${n} log Late aaye (${esc(lastLate.dutyLabel)}) ${open ? '▾' : '▸'}</div>
        ${open ? `<div style="max-height:220px;overflow:auto;background:#0f172a;padding:.4rem .75rem">${lastLate.late.map(r =>
          `<div style="padding:.25rem 0;border-bottom:1px solid rgba(255,255,255,.08)"><b>${esc(r.employeeName)}</b> - ${esc(r.clockInPkt)} <span style="color:#f87171">(${r.lateMinutes} min late)</span></div>`).join('')}</div>` : ''}
      </div>`;
    w.querySelector('#late-w-head').onclick = () => { w.dataset.open = open ? '0' : '1'; renderLateWidget(); };
  }

  function ensureAdminLatePanel() {
    if (!isAdminNow()) return null;
    let p = document.getElementById('admin-late-tracker-panel');
    if (p) return p;
    const anchor = document.querySelector('#tab-dashboard .stats-grid');
    if (!anchor) return null;
    p = document.createElement('div');
    p.id = 'admin-late-tracker-panel';
    p.className = 'panel';
    p.style.cssText = 'margin:1rem 0;border:1px solid rgba(239,68,68,.4);';
    anchor.insertAdjacentElement('afterend', p);
    return p;
  }

  function renderAdminLatePanel() {
    const p = ensureAdminLatePanel(); if (!p) return;
    const d = lastLate;
    p.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.6rem">
        <h3 style="margin:0">⏰ Late Login Tracker <small style="color:#94a3b8">(Duty ${esc(d.dutyLabel)} - ${esc(d.date)})</small></h3>
        <div style="display:flex;gap:.4rem;align-items:center">
          <input type="date" id="late-date" value="${esc(d.date)}" class="form-control">
          <button class="btn" id="late-xlsx">⬇ Excel</button><button class="btn" id="late-pdf">⬇ PDF</button>
        </div>
      </div>
      ${d.late.length ? `<div class="table-container" style="overflow-x:auto"><table class="data-table" style="width:100%"><thead><tr>
        <th>Employee</th><th>Role</th><th>Clock-in</th><th>Minutes Late</th></tr></thead><tbody>
        ${d.late.map(r => `<tr><td>${esc(r.employeeName)}</td><td>${esc(r.role)}</td><td>${esc(r.clockInPkt)}</td><td style="color:#f87171;font-weight:700">${r.lateMinutes} min</td></tr>`).join('')}
        </tbody></table></div>` : '<div style="color:#34d399">Is din koi Late nahi aaya ✅</div>'}`;
    p.querySelector('#late-xlsx').onclick = () => downloadTable('Late Login Report ' + d.date, lateColumns(), d.late, 'xlsx', 'Late_Login');
    p.querySelector('#late-pdf').onclick = () => downloadTable('Late Login Report ' + d.date, lateColumns(), d.late, 'pdf', 'Late_Login');
    p.querySelector('#late-date').onchange = (e) => pollLate(e.target.value);
  }

  function announce(entry) {
    const msg = `⏰ ${entry.employeeName} Late aaya: ${entry.clockInPkt} (${entry.lateMinutes} min late)`;
    toast(msg, 'warning');
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification('Late Login', { body: msg });
      }
    } catch (e) { /* ignore */ }
  }

  async function pollLate(dateOverride) {
    try {
      const q = (isAdminNow() && dateOverride) ? '?date=' + encodeURIComponent(dateOverride) : '';
      const d = await fetchJson('/api/late-tracker' + q);
      if (!d || !Array.isArray(d.late)) return;
      const viewingToday = !dateOverride;
      if (viewingToday) {
        const firstLoad = lateSeen === null;
        if (firstLoad) lateSeen = new Set(JSON.parse(sessionStorage.getItem('lateSeen') || '[]'));
        d.late.forEach(r => {
          const key = r.employeeId + '|' + r.date;
          if (lateSeen.has(key)) return;
          lateSeen.add(key);
          announce(r);
          // The late person themself gets the full notice
          if (typeof selectedEmployee !== 'undefined' && selectedEmployee && selectedEmployee.id === r.employeeId && !isAdminNow()
              && typeof showLateArrivalModal === 'function') {
            showLateArrivalModal({ lateWarning: r.message + ` (Aap ${r.clockInPkt} par aaye, ${r.lateMinutes} minute late.)` });
          }
        });
        sessionStorage.setItem('lateSeen', JSON.stringify([...lateSeen]));
        lastLate = d; renderLateWidget();
      }
      if (isAdminNow()) { lastLate = d; renderAdminLatePanel(); }
    } catch (e) { /* offline: try next tick */ }
  }

  function startLatePolling() {
    if (lateTimer) return;
    const tick = () => {
      if (document.visibilityState === 'visible' && !window.__APP_ASLEEP) pollLate();
    };
    pollLate();
    lateTimer = setInterval(tick, LATE_POLL_MS);   // paused automatically while tab hidden or app auto-sleeping
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && !window.__APP_ASLEEP) pollLate();
    });
  }

  /* --------------------------------------- Idle Auto-Sleep (CPU Saving) */
  // When user is inactive for 3 minutes (or tab is hidden), stop all background polling
  // so Vercel serverless functions scale to 0 (0 CPU used).
  const IDLE_MS = 3 * 60 * 1000;
  let idleTimer = null;
  let lastActivity = 0;
  window.__APP_ASLEEP = false;

  function renderSleepBanner(show) {
    let el = document.getElementById('app-auto-sleep-pill');
    if (!show) { if (el) el.remove(); return; }
    if (el) return;
    el = document.createElement('div');
    el.id = 'app-auto-sleep-pill';
    el.style.cssText = 'position:fixed;bottom:14px;left:50%;transform:translateX(-50%);z-index:99999;background:rgba(15,23,42,.95);border:1px solid rgba(56,189,248,.6);color:#e2e8f0;padding:8px 16px;border-radius:999px;box-shadow:0 10px 30px rgba(0,0,0,.55);font-size:13px;font-weight:600;display:flex;align-items:center;gap:10px;cursor:pointer';
    el.innerHTML = '<span>💤 Auto-Sleep Active (CPU Saving — Server Paused)</span><span style="background:#0ea5e9;color:#0f172a;padding:2px 10px;border-radius:999px;font-size:12px;font-weight:700">Resume</span>';
    el.onclick = wakeFromSleep;
    document.body.appendChild(el);
  }

  function enterSleep() {
    if (window.__APP_ASLEEP) return;
    window.__APP_ASLEEP = true;
    renderSleepBanner(true);
  }

  function wakeFromSleep() {
    const now = Date.now();
    if (!window.__APP_ASLEEP && now - lastActivity < 1000) return;
    lastActivity = now;
    if (window.__APP_ASLEEP) {
      window.__APP_ASLEEP = false;
      renderSleepBanner(false);
      pollLate();
    }
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(enterSleep, IDLE_MS);
  }

  ['pointerdown', 'keydown', 'scroll', 'touchstart', 'mousemove'].forEach(ev =>
    window.addEventListener(ev, wakeFromSleep, { passive: true })
  );
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) enterSleep();
    else wakeFromSleep();
  });
  idleTimer = setTimeout(enterSleep, IDLE_MS);

  /* -------------------------------------------- Admin: documents status */
  const docCols = [
    { key: 'employeeName', label: 'Employee' }, { key: 'role', label: 'Role' }, { key: 'status', label: 'Status' },
    { key: 'name', label: 'Name' }, { key: 'fatherName', label: 'Father Name' }, { key: 'cnic', label: 'CNIC' },
    { key: 'cvText', label: 'CV' }, { key: 'idText', label: 'ID Copy' }, { key: 'submittedAt', label: 'Submitted At' }
  ];
  let docsRows = [];

  async function loadAdminDocs() {
    if (!isAdminNow()) return;
    let p = document.getElementById('admin-docs-status-panel');
    if (!p) {
      const anchor = document.getElementById('admin-late-tracker-panel') || document.querySelector('#tab-dashboard .stats-grid');
      if (!anchor) return;
      p = document.createElement('div');
      p.id = 'admin-docs-status-panel'; p.className = 'panel';
      p.style.cssText = 'margin:1rem 0;border:1px solid rgba(245,158,11,.4);';
      anchor.insertAdjacentElement('afterend', p);
    }
    try {
      const d = await fetchJson('/api/onboarding/admin');
      docsRows = d.rows.map(r => ({ ...r, cvText: r.hasCv ? 'Yes' : 'No', idText: r.hasIdCopy ? 'Yes' : 'No', submittedAt: r.submittedAt ? new Date(r.submittedAt).toLocaleString() : '' }));
      p.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.6rem">
          <h3 style="margin:0">📄 Documents Status <small style="color:#94a3b8">Submitted: ${d.submitted} | Pending: ${d.pending}</small></h3>
          <div style="display:flex;gap:.4rem"><button class="btn" id="docs-xlsx">⬇ Excel</button><button class="btn" id="docs-pdf">⬇ PDF</button></div>
        </div>
        <div class="table-container" style="overflow-x:auto;max-height:340px"><table class="data-table" style="width:100%"><thead><tr>
          <th>Employee</th><th>Status</th><th>Father</th><th>CNIC</th><th>Files</th></tr></thead><tbody>
          ${docsRows.map(r => `<tr><td>${esc(r.employeeName)}</td>
            <td style="font-weight:700;color:${r.status === 'SUBMITTED' ? '#34d399' : '#f87171'}">${r.status === 'SUBMITTED' ? '✅ Submitted' : '⏳ Pending'}</td>
            <td>${esc(r.fatherName)}</td><td>${esc(r.cnic)}</td>
            <td>${r.hasCv ? `<a href="#" data-dl="${esc(r.employeeId)}|cv">⬇ CV</a>` : ''} ${r.hasIdCopy ? `<a href="#" data-dl="${esc(r.employeeId)}|idCopy">⬇ ID</a>` : ''}</td></tr>`).join('')}
        </tbody></table></div>`;
      p.querySelector('#docs-xlsx').onclick = () => downloadTable('Documents Status', docCols, docsRows, 'xlsx', 'Documents_Status');
      p.querySelector('#docs-pdf').onclick = () => downloadTable('Documents Status', docCols, docsRows, 'pdf', 'Documents_Status');
      p.querySelectorAll('a[data-dl]').forEach(a => a.onclick = async (e) => {
        e.preventDefault();
        const [id, field] = a.dataset.dl.split('|');
        try {
          const doc = await fetchJson(`/api/onboarding/document?employeeId=${encodeURIComponent(id)}&field=${field}`);
          saveDataUrl(doc.dataUrl, doc.name);
        } catch (er) { toast(er.message, 'error'); }
      });
    } catch (e) { /* ignore */ }
  }

  // Lightbox preview modal for CV & ID Card pictures
  function openDocPreviewModal(title, dataUrl, fileName) {
    let m = document.getElementById('modal-doc-preview');
    if (!m) {
      m = document.createElement('div');
      m.id = 'modal-doc-preview';
      m.className = 'modal-overlay';
      m.style.zIndex = 10030;
      document.body.appendChild(m);
    }
    const isImg = /^data:image\//i.test(dataUrl);
    m.classList.remove('hidden');
    m.innerHTML = `
      <div class="modal-content" style="max-width:760px;width:94%;max-height:90vh;overflow:auto;background:#0f172a;border:1px solid #38bdf8;border-radius:14px;padding:1.2rem;color:#f1f5f9">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.8rem">
          <h3 style="margin:0;font-size:1.05rem">${esc(title)}</h3>
          <div style="display:flex;gap:.5rem">
            <button type="button" class="btn btn-primary" id="doc-prev-dl">⬇ Download</button>
            <button type="button" class="btn" id="doc-prev-close">✕ Close</button>
          </div>
        </div>
        ${isImg
          ? `<img src="${dataUrl}" alt="${esc(title)}" style="max-width:100%;max-height:70vh;display:block;margin:0 auto;border-radius:8px;border:1px solid rgba(255,255,255,.15)">`
          : `<iframe src="${dataUrl}" style="width:100%;height:70vh;border:1px solid rgba(255,255,255,.15);border-radius:8px;background:#fff"></iframe>`}
      </div>`;
    m.querySelector('#doc-prev-dl').onclick = () => saveDataUrl(dataUrl, fileName || 'document');
    m.querySelector('#doc-prev-close').onclick = () => m.classList.add('hidden');
  }

  async function fetchAndShowDoc(empId, empName, field, downloadOnly) {
    try {
      const doc = await fetchJson(`/api/onboarding/document?employeeId=${encodeURIComponent(empId)}&field=${field}`);
      if (downloadOnly) return saveDataUrl(doc.dataUrl, doc.name);
      openDocPreviewModal(`${empName} — ${field === 'idCopy' ? 'ID Card Picture' : 'CV'}`, doc.dataUrl, doc.name);
    } catch (er) {
      toast(er.message || 'Document load failed', 'error');
    }
  }

  // Show all login-submitted onboarding documents (CV + ID Card picture) inside Form Submissions tab too!
  async function loadOnboardingInFormsTab() {
    if (!isAdminNow()) return;
    const tab = document.getElementById('tab-forms');
    if (!tab) return;
    let p = document.getElementById('admin-forms-onboarding-panel');
    if (!p) {
      p = document.createElement('div');
      p.id = 'admin-forms-onboarding-panel';
      p.className = 'panel';
      p.style.cssText = 'margin:0 0 1.25rem;border:1px solid rgba(56,189,248,.45);';
      const dataPanel = tab.querySelector('.data-panel');
      if (dataPanel) tab.insertBefore(p, dataPanel);
      else tab.appendChild(p);
    }
    try {
      const d = await fetchJson('/api/onboarding/admin');
      const submitted = (d.rows || []).filter(r => r.status === 'SUBMITTED');
      const rows = submitted.map(r => ({
        ...r,
        cvText: r.hasCv ? 'Submitted' : 'No',
        idText: r.hasIdCopy ? 'Submitted' : 'No',
        submittedAt: r.submittedAt ? new Date(r.submittedAt).toLocaleString() : ''
      }));
      p.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.75rem">
          <div>
            <h3 style="margin:0;color:#38bdf8">📄 Login Submitted Forms — CV &amp; ID Card Pictures <small style="color:#94a3b8">(Submitted: ${submitted.length} / ${d.total})</small></h3>
            <div style="font-size:.8rem;color:#94a3b8">Jo employees ne login karte waqt Name, Father Name, CNIC, CV aur ID Card picture submit ki thi.</div>
          </div>
          <div style="display:flex;gap:.4rem">
            <button type="button" class="btn" id="forms-onb-xlsx">⬇ Excel</button>
            <button type="button" class="btn" id="forms-onb-pdf">⬇ PDF</button>
          </div>
        </div>
        ${rows.length ? `<div class="table-container" style="overflow-x:auto;max-height:360px"><table class="data-table" style="width:100%"><thead><tr>
          <th>Employee</th><th>Submitted Name</th><th>Father Name</th><th>CNIC</th><th>Date</th><th>CV</th><th>ID Card Picture</th></tr></thead><tbody>
          ${rows.map(r => `<tr>
            <td><strong>${esc(r.employeeName)}</strong></td>
            <td>${esc(r.name)}</td>
            <td>${esc(r.fatherName)}</td>
            <td>${esc(r.cnic)}</td>
            <td style="font-size:.78rem">${esc(r.submittedAt)}</td>
            <td>${r.hasCv ? `<button type="button" class="btn" style="padding:3px 8px;font-size:.78rem" data-fdoc="view|${esc(r.employeeId)}|${esc(r.employeeName)}|cv">👁 View CV</button> <button type="button" class="btn" style="padding:3px 8px;font-size:.78rem" data-fdoc="dl|${esc(r.employeeId)}|${esc(r.employeeName)}|cv">⬇</button>` : '—'}</td>
            <td>${r.hasIdCopy ? `<button type="button" class="btn" style="padding:3px 8px;font-size:.78rem;border-color:#38bdf8;color:#38bdf8" data-fdoc="view|${esc(r.employeeId)}|${esc(r.employeeName)}|idCopy">🖼 View ID Card</button> <button type="button" class="btn" style="padding:3px 8px;font-size:.78rem" data-fdoc="dl|${esc(r.employeeId)}|${esc(r.employeeName)}|idCopy">⬇</button>` : '—'}</td>
          </tr>`).join('')}
        </tbody></table></div>` : '<div style="color:#94a3b8">Abhi kisi employee ne login documents submit nahi kiye.</div>'}`;
      p.querySelector('#forms-onb-xlsx').onclick = () => downloadTable('Login Submitted Forms', docCols, rows, 'xlsx', 'Login_Submitted_Forms');
      p.querySelector('#forms-onb-pdf').onclick = () => downloadTable('Login Submitted Forms', docCols, rows, 'pdf', 'Login_Submitted_Forms');
      p.querySelectorAll('button[data-fdoc]').forEach(btn => btn.onclick = () => {
        const [mode, id, name, field] = btn.dataset.fdoc.split('|');
        fetchAndShowDoc(id, name, field, mode === 'dl');
      });
    } catch (e) { /* ignore */ }
  }

  if (typeof window.loadAdminForms === 'function') {
    const origForms = window.loadAdminForms;
    window.loadAdminForms = async function () {
      const r = await origForms.apply(this, arguments);
      loadOnboardingInFormsTab();
      return r;
    };
  }

  // Refresh the admin panels whenever the admin dashboard loads.
  if (typeof window.loadAdminDashboard === 'function') {
    const origDash = window.loadAdminDashboard;
    window.loadAdminDashboard = async function () {
      const r = await origDash.apply(this, arguments);
      pollLate(); loadAdminDocs();
      return r;
    };
  }

  /* ---------------------- Admin: Salary Manual Deduction (-) & Add-Up (+) */
  async function loadSalaryAdjustmentsPanel(monthOverride) {
    if (!isAdminNow()) return;
    const tab = document.getElementById('tab-salary');
    if (!tab) return;
    const picker = document.getElementById('salary-month-picker');
    const month = monthOverride || (picker && picker.value) || new Date().toISOString().slice(0, 7);
    let p = document.getElementById('admin-salary-adj-panel');
    if (!p) {
      p = document.createElement('div');
      p.id = 'admin-salary-adj-panel';
      p.className = 'panel';
      p.style.cssText = 'margin:1rem 0;border:1px solid rgba(52,211,153,.45);';
      tab.insertBefore(p, tab.children[1] || null);
    }
    try {
      const rep = await fetchJson('/api/salary/finalized-report?month=' + encodeURIComponent(month));
      const emps = (rep && (rep.employees || rep.employeeReports)) || [];
      p.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.6rem">
          <h3 style="margin:0">💰 Manual Salary Sheet Upload &amp; Adjustments <small style="color:#94a3b8">(${esc(month)})</small></h3>
          <div style="display:flex;gap:.45rem;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn" id="sal-dl-tpl" style="font-size:.8rem">⬇ Sample Template (.xlsx)</button>
            <label class="btn btn-primary" style="font-size:.8rem;cursor:pointer;margin:0">
              📤 Upload Salary Sheet (.xlsx / .csv)
              <input type="file" id="sal-upload-input" accept=".xlsx,.xls,.csv" style="display:none">
            </label>
          </div>
        </div>
        <div id="sal-import-preview" style="display:none;margin-bottom:.8rem;padding:.75rem;border-radius:8px;background:rgba(14,165,233,.1);border:1px solid rgba(56,189,248,.4)"></div>
        <div style="font-size:.8rem;color:#94a3b8;margin-bottom:.5rem">Excel/CSV upload karein ya neeche manually Deduction (−) / Add-Up (+) edit karein — Net Salary khud calculate ho gi.</div>
        ${emps.length ? `<div class="table-container" style="overflow-x:auto;max-height:320px"><table class="data-table" style="width:100%"><thead><tr>
          <th>Employee</th><th>Earned</th><th>Deduction (− Rs.)</th><th>Add-Up (+ Rs.)</th><th>Net Payable</th><th>Save</th></tr></thead><tbody>
          ${emps.map(e => `<tr data-sal-emp="${esc(e.id)}">
            <td><strong>${esc(e.name)}</strong></td>
            <td>Rs. ${Number(e.earnedSalary || 0).toLocaleString()}</td>
            <td><input type="number" min="0" step="1" class="form-control sal-ded-in" value="${Number(e.manualDeduction || 0)}" style="width:110px;color:#f87171;font-weight:700"></td>
            <td><input type="number" min="0" step="1" class="form-control sal-add-in" value="${Number(e.manualAddup || 0)}" style="width:110px;color:#34d399;font-weight:700"></td>
            <td style="font-weight:800;color:#38bdf8">Rs. ${Number(e.netSalary || 0).toLocaleString()}</td>
            <td><button type="button" class="btn btn-primary sal-adj-save" data-id="${esc(e.id)}" style="padding:4px 10px;font-size:.8rem">Save</button></td>
          </tr>`).join('')}
        </tbody></table></div>` : '<div style="color:#94a3b8">Is month ka salary data load nahi hua.</div>'}`;

      // Download ready-to-fill Excel template pre-populated with current employees
      const tplBtn = p.querySelector('#sal-dl-tpl');
      if (tplBtn) tplBtn.onclick = () => {
        const cols = [
          { key: 'employeeName', label: 'Employee Name' },
          { key: 'basicSalary', label: 'Basic Salary' },
          { key: 'presentDays', label: 'Present Days' },
          { key: 'sundayBonus', label: 'Sunday Bonus' },
          { key: 'deduction', label: 'Deduction' },
          { key: 'addup', label: 'Add-Up' },
          { key: 'note', label: 'Note' }
        ];
        const tplRows = emps.map(e => ({
          employeeName: e.name,
          basicSalary: Number(e.basicSalary || 0),
          presentDays: e.presentDays ?? '',
          sundayBonus: Number(e.sundayBonus || 0),
          deduction: Number(e.manualDeduction || 0),
          addup: Number(e.manualAddup || 0),
          note: e.manualAdjustmentNote || ''
        }));
        downloadTable('Salary_Template_' + month, cols, tplRows, 'xlsx', 'Salary_Upload_Template_' + month);
      };

      // Parse uploaded Excel (.xlsx) or CSV sheet and show live preview -> Generate Salaries
      const parseSalaryRow = (raw) => {
        const pick = (patterns) => {
          for (const k of Object.keys(raw)) {
            const nk = String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
            if (patterns.some(pt => nk === pt || nk.includes(pt))) {
              const v = raw[k];
              if (v !== undefined && v !== null && String(v).trim() !== '') return v;
            }
          }
          return '';
        };
        return {
          employeeId: pick(['employeeid', 'empid']),
          employeeName: String(pick(['employeename', 'staffname', 'employee', 'name']) || '').trim(),
          basicSalary: pick(['basicsalary', 'basic', 'salary']),
          presentDays: pick(['presentdays', 'present', 'days']),
          sundayBonus: pick(['sundaybonus', 'sunday', 'bonus']),
          deduction: pick(['deduction', 'deduct', 'minus']),
          addup: pick(['addup', 'addition', 'allowance', 'extra', 'plus']),
          note: String(pick(['note', 'remark', 'reason']) || '').trim()
        };
      };
      const parseCsvText = (text) => {
        const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
        if (lines.length < 2) return [];
        const splitLine = (line) => {
          const out = []; let cur = '', q = false;
          for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
            else if (ch === ',' && !q) { out.push(cur.trim()); cur = ''; }
            else cur += ch;
          }
          out.push(cur.trim());
          return out;
        };
        const headers = splitLine(lines[0]);
        return lines.slice(1).map(l => {
          const vals = splitLine(l); const obj = {};
          headers.forEach((h, i) => { obj[h] = vals[i] ?? ''; });
          return parseSalaryRow(obj);
        }).filter(r => r.employeeName || r.employeeId);
      };
      const upInput = p.querySelector('#sal-upload-input');
      const prevBox = p.querySelector('#sal-import-preview');
      if (upInput) upInput.onchange = async (ev) => {
        const file = ev.target.files && ev.target.files[0];
        if (!file) return;
        try {
          let parsed = [];
          if (/\.csv$/i.test(file.name)) {
            parsed = parseCsvText(await file.text());
          } else if (typeof ExcelJS !== 'undefined') {
            const wb = new ExcelJS.Workbook();
            await wb.xlsx.load(await file.arrayBuffer());
            const ws = wb.worksheets[0];
            if (ws) {
              let headers = [];
              ws.eachRow((row, rIdx) => {
                const vals = row.values.slice(1).map(v => (v && typeof v === 'object' && v.result !== undefined) ? v.result : (v ?? ''));
                if (rIdx === 1) { headers = vals.map(h => String(h || '').trim()); return; }
                const obj = {};
                headers.forEach((h, i) => { if (h) obj[h] = vals[i] ?? ''; });
                const rec = parseSalaryRow(obj);
                if (rec.employeeName || rec.employeeId) parsed.push(rec);
              });
            }
          } else {
            return toast('Excel library load nahi hui, CSV file upload karein', 'error');
          }
          if (!parsed.length) return toast('Sheet me koi employee rows nahi mili', 'error');
          prevBox.style.display = 'block';
          prevBox.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.5rem">
              <strong>📄 Preview (${parsed.length} rows from ${esc(file.name)})</strong>
              <div style="display:flex;gap:.4rem">
                <button type="button" class="btn btn-primary" id="sal-confirm-import">✅ Generate Salaries (${parsed.length})</button>
                <button type="button" class="btn" id="sal-cancel-import">Cancel</button>
              </div>
            </div>
            <div style="max-height:180px;overflow:auto"><table class="data-table" style="width:100%;font-size:.8rem"><thead><tr>
              <th>Employee</th><th>Basic</th><th>Present</th><th>Sunday</th><th>Deduction</th><th>Add-Up</th></tr></thead><tbody>
              ${parsed.slice(0, 40).map(r => `<tr><td>${esc(r.employeeName || r.employeeId)}</td><td>${esc(r.basicSalary)}</td><td>${esc(r.presentDays)}</td><td>${esc(r.sundayBonus)}</td><td>${esc(r.deduction)}</td><td>${esc(r.addup)}</td></tr>`).join('')}
            </tbody></table></div>`;
          prevBox.querySelector('#sal-cancel-import').onclick = () => { prevBox.style.display = 'none'; upInput.value = ''; };
          prevBox.querySelector('#sal-confirm-import').onclick = async (e2) => {
            const b = e2.target; b.disabled = true; b.textContent = 'Generating...';
            try {
              const res = await fetchJson('/api/salary/import-sheet', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ month, rows: parsed })
              });
              prevBox.style.display = 'none'; upInput.value = '';
              const extra = (res.unmatched && res.unmatched.length) ? ` | Unmatched: ${res.unmatched.join(', ')}` : '';
              toast(`✅ ${res.importedCount} employee(s) ki salary generate ho gayi!${extra}`, 'success');
              if (typeof window.loadSalarySheet === 'function') window.loadSalarySheet(month, true);
            } catch (err) {
              toast(err.message || 'Import failed', 'error');
              b.disabled = false; b.textContent = `✅ Generate Salaries (${parsed.length})`;
            }
          };
        } catch (err) {
          toast('File read error: ' + err.message, 'error');
        }
      };

      p.querySelectorAll('.sal-adj-save').forEach(btn => btn.onclick = async () => {
        const tr = btn.closest('tr');
        const employeeId = btn.dataset.id;
        const manualDeduction = Math.max(0, Number(tr.querySelector('.sal-ded-in').value) || 0);
        const manualAddup = Math.max(0, Number(tr.querySelector('.sal-add-in').value) || 0);
        btn.disabled = true; btn.textContent = '...';
        try {
          await fetchJson('/api/salary/set-adjustment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ employeeId, month, manualDeduction, manualAddup })
          });
          toast('✅ Deduction / Add-Up saved! Net Salary updated.', 'success');
          if (typeof window.loadSalarySheet === 'function') window.loadSalarySheet(month, true);
        } catch (err) {
          toast(err.message || 'Save failed', 'error');
        } finally {
          btn.disabled = false; btn.textContent = 'Save';
        }
      });
    } catch (e) { /* ignore */ }
  }
  if (typeof window.loadSalarySheet === 'function') {
    const origSal = window.loadSalarySheet;
    window.loadSalarySheet = async function (monthOverride) {
      const r = await origSal.apply(this, arguments);
      loadSalaryAdjustmentsPanel(monthOverride);
      return r;
    };
  }

  /* ------------------------------------ Admin: duplicate bill approvals */
  async function loadDupRequests() {
    if (!isAdminNow()) return;
    const tab = document.getElementById('tab-bills');
    if (!tab) return;
    let p = document.getElementById('admin-dup-requests-panel');
    if (!p) {
      p = document.createElement('div');
      p.id = 'admin-dup-requests-panel'; p.className = 'panel';
      p.style.cssText = 'margin:1rem 0;border:1px solid rgba(239,68,68,.45);';
      tab.insertBefore(p, tab.children[1] || null);
    }
    try {
      const d = await fetchJson('/api/bills/duplicate-requests');
      const rows = d.rows.map(r => ({ ...r, when: r.submittedAt ? new Date(r.submittedAt).toLocaleString() : '' }));
      const cols = [{ key: 'employeeName', label: 'Employee' }, { key: 'siteName', label: 'Site' }, { key: 'amount', label: 'Amount' },
        { key: 'billDate', label: 'Bill Date' }, { key: 'reason', label: 'Reason' }, { key: 'status', label: 'Status' }, { key: 'when', label: 'Requested' }];
      p.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.5rem;margin-bottom:.6rem">
          <h3 style="margin:0">🔁 Duplicate Bill Approvals <small style="color:#f87171">Pending: ${d.pending}</small></h3>
          <div><button class="btn" id="dup-xlsx">⬇ Excel</button> <button class="btn" id="dup-pdf">⬇ PDF</button></div>
        </div>
        ${rows.length ? `<div class="table-container" style="overflow-x:auto;max-height:300px"><table class="data-table" style="width:100%"><thead><tr>
          <th>Employee</th><th>Site</th><th>Amount</th><th>Reason</th><th>Status</th><th></th></tr></thead><tbody>
          ${rows.map(r => `<tr><td>${esc(r.employeeName)}</td><td>${esc(r.siteName)}</td><td>Rs. ${esc(r.amount)}</td><td>${esc(r.reason)}</td><td>${esc(r.status)}</td>
            <td>${r.status === 'PENDING' ? `<button class="btn" data-dup="approve|${esc(r.id)}">✅ Approve</button> <button class="btn" data-dup="reject|${esc(r.id)}">❌ Reject</button>` : ''}</td></tr>`).join('')}
          </tbody></table></div>` : '<div style="color:#94a3b8">Koi duplicate request nahi.</div>'}`;
      p.querySelector('#dup-xlsx').onclick = () => downloadTable('Duplicate Bill Requests', cols, rows, 'xlsx', 'Duplicate_Bills');
      p.querySelector('#dup-pdf').onclick = () => downloadTable('Duplicate Bill Requests', cols, rows, 'pdf', 'Duplicate_Bills');
      p.querySelectorAll('button[data-dup]').forEach(b => b.onclick = async () => {
        const [act, id] = b.dataset.dup.split('|');
        try {
          await fetchJson('/api/bills/duplicate-requests/' + act, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
          toast(act === 'approve' ? 'Approved' : 'Rejected', 'success');
          loadDupRequests();
        } catch (e) { toast(e.message, 'error'); }
      });
    } catch (e) { /* ignore */ }
  }
  if (typeof window.loadAdminBills === 'function') {
    const origBills = window.loadAdminBills;
    window.loadAdminBills = async function () {
      const r = await origBills.apply(this, arguments);
      loadDupRequests();
      return r;
    };
  }

  /* -------- Universal download bar: every visible table / picture, Excel+PDF */
  function visibleScope() {
    const adminView = document.getElementById('admin-panel-view');
    if (adminView && adminView.offsetParent !== null) {
      return adminView.querySelector('.tab-pane.active') || adminView;
    }
    return document.body;
  }
  function visibleTables(scope) {
    return [...scope.querySelectorAll('table')].filter(t => t.offsetParent !== null && t.rows.length > 1 && !t.closest('#modal-docs-required'));
  }
  function tableToData(t) {
    const rows = [...t.rows].map(r => [...r.cells].map(c => (c.innerText || '').replace(/\s+/g, ' ').trim()));
    const headers = rows.shift();
    const columns = headers.map((h, i) => ({ key: 'c' + i, label: h || 'Col ' + (i + 1) }));
    return { columns, rows: rows.map(r => r.reduce((o, v, i) => (o['c' + i] = v, o), {})) };
  }
  async function exportScope(format) {
    const scope = visibleScope();
    const tables = visibleTables(scope);
    if (!tables.length) return toast('Is page par download karne ke liye koi table nahi hai', 'warning');
    const title = (scope.querySelector('h2,h3') || {}).innerText || document.title || 'Report';
    if (format === 'xlsx' && typeof ExcelJS !== 'undefined') {
      const wb = new ExcelJS.Workbook();
      tables.forEach((t, i) => {
        const d = tableToData(t);
        const ws = wb.addWorksheet(('Sheet' + (i + 1)).slice(0, 30));
        ws.addRow(d.columns.map(c => c.label)).font = { bold: true };
        d.rows.forEach(r => ws.addRow(d.columns.map(c => r[c.key])));
        ws.columns.forEach(c => { c.width = 18; });
      });
      const buf = await wb.xlsx.writeBuffer();
      return saveBlob(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        title.replace(/[^\w\-]+/g, '_').slice(0, 40) + '_' + new Date().toISOString().slice(0, 10) + '.xlsx');
    }
    // PDF (and xlsx fallback): first table is exported; others appended in one PDF
    if (format === 'pdf') {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'padding:10px;font-family:Arial;color:#000;background:#fff';
      wrap.innerHTML = `<h2>${esc(title)}</h2>` + tables.map(t => {
        const d = tableToData(t);
        return `<table style="border-collapse:collapse;width:100%;font-size:9px;margin-bottom:14px"><thead><tr>${d.columns.map(c => `<th style="border:1px solid #444;padding:3px;background:#e5e7eb">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${d.rows.map(r => `<tr>${d.columns.map(c => `<td style="border:1px solid #888;padding:3px">${esc(r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      }).join('');
      return html2pdf().set({ margin: 6, filename: title.replace(/[^\w\-]+/g, '_').slice(0, 40) + '.pdf', jsPDF: { orientation: 'landscape', unit: 'mm', format: 'a4' } }).from(wrap).save();
    }
    const d = tableToData(tables[0]);
    return downloadTable(title, d.columns, d.rows, 'xlsx');
  }
  async function exportImages() {
    const scope = visibleScope();
    const imgs = [...scope.querySelectorAll('img')].filter(i => i.offsetParent !== null && i.naturalWidth > 40 && /^(data:image|https?:)/.test(i.src)).slice(0, 60);
    if (!imgs.length) return toast('Is page par download karne ke liye koi picture nahi hai', 'warning');
    toast(`${imgs.length} picture(s) download ho rahi hain...`, 'info');
    for (let i = 0; i < imgs.length; i++) {
      try {
        const blob = await (await fetch(imgs[i].src)).blob();
        saveBlob(blob, `picture_${i + 1}.${(blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`);
      } catch (e) { /* cross-origin picture - skip */ }
      await new Promise(r => setTimeout(r, 250));
    }
  }
  function ensureDownloadBar() {
    if (document.getElementById('universal-download-bar')) return;
    const b = document.createElement('div');
    b.id = 'universal-download-bar';
    b.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:9001;display:flex;gap:6px;background:#0f172a;border:1px solid #38bdf8;border-radius:10px;padding:6px 8px;box-shadow:0 6px 18px rgba(0,0,0,.5);font-size:.8rem';
    b.innerHTML = `<span style="color:#94a3b8;align-self:center">⬇ Download:</span>
      <button class="btn" data-x="xlsx">Excel</button><button class="btn" data-x="pdf">PDF</button><button class="btn" data-x="img">Pictures</button>`;
    b.onclick = (e) => {
      const x = e.target.dataset && e.target.dataset.x;
      if (x === 'img') exportImages(); else if (x) exportScope(x).catch(err => toast(err.message, 'error'));
    };
    document.body.appendChild(b);
  }
  ensureDownloadBar();

  if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
    document.addEventListener('click', () => Notification.requestPermission().catch(() => {}), { once: true });
  }
  startLatePolling();
})();
