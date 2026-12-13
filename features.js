// features.js
// Shared backend logic used by BOTH server.js (Express) and api/index.js (Vercel).
//  1. Late Login Tracker  (GET /api/late-tracker)
//  2. First-time Documents Verification (onboarding)
//
// handle() returns null when the route is not ours, otherwise { status, body }.

const db = require('./db');

const ONBOARDING_TYPE = 'onboarding_docs';
const MAX_FILE_CHARS = 8 * 1024 * 1024; // ~6MB binary as base64 per document

async function isAdmin(passcode) {
  const clean = String(passcode || '').replace(/^Bearer\s+/i, '').trim();
  if (!clean) return false;
  const s = await db.getSettings().catch(() => ({}));
  const target = (s && s.adminPasscode && String(s.adminPasscode).trim()) || '1280';
  const senior = (s && s.seniorAdminPasscode && String(s.seniorAdminPasscode).trim()) || '9999';
  return clean === target || clean === senior;
}

function todayPkt() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
}

function fmtDuty(t) {
  const [h, m] = String(t || '09:00').split(':').map(n => parseInt(n, 10) || 0);
  const ampm = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${ampm}`;
}

// ---------------------------------------------------------------- Late tracker
const lateCache = new Map(); // date -> { at, value }  (collapses many 30s pollers into one DB read / 15s)
const LATE_TTL_MS = 15000;

async function lateList(date) {
  const hit = lateCache.get(date);
  if (hit && Date.now() - hit.at < LATE_TTL_MS) return hit.value;
  const value = await lateListUncached(date);
  lateCache.set(date, { at: Date.now(), value });
  if (lateCache.size > 20) lateCache.delete(lateCache.keys().next().value);
  return value;
}

async function lateListUncached(date) {
  const settings = await db.getSettings().catch(() => ({}));
  const duty = settings.dutyTiming || '09:00';
  const rows = await db.getLateAttendance(date);
  const late = (rows || []).filter(r => r.isLate).map(r => ({
    employeeId: r.employeeId,
    employeeName: r.employeeName,
    role: r.role,
    date: r.date,
    clockInTime: r.clockInTime,
    clockInPkt: new Date(r.clockInTime).toLocaleTimeString('en-US', {
      timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit', hour12: true
    }),
    lateMinutes: r.lateMinutes || 0,
    message: `${fmtDuty(duty)} se aap ka time upar ho gaya hai, aaj aap Late ho.`
  })).sort((a, b) => new Date(a.clockInTime) - new Date(b.clockInTime));
  return { date, dutyTiming: duty, dutyLabel: fmtDuty(duty), count: late.length, late };
}

// ------------------------------------------------------------------ Onboarding
// Fast in-memory Set of employeeIds already confirmed submitted on this instance (0 DB cost).
const completedOnboardingIds = new Set();

async function latestOnboarding(employeeId) {
  const list = await db.getFormSubmissions(employeeId, ONBOARDING_TYPE);
  return (list && list[0]) || null; // sorted newest first (includes full files, use only for doc download)
}

async function hasOnboardingFast(employeeId) {
  if (!employeeId) return false;
  if (completedOnboardingIds.has(employeeId)) return { id: 'cached', submittedAt: null };
  const hit = await db.hasOnboardingSubmission(employeeId);
  if (hit && hit !== false) {
    completedOnboardingIds.add(employeeId);
    return hit;
  }
  return hit; // false (not submitted) or null (transient DB error)
}

function validate(b) {
  const errs = [];
  const name = String(b.name || '').trim();
  const fatherName = String(b.fatherName || '').trim();
  const cnic = String(b.cnic || '').replace(/[^0-9]/g, '');
  if (name.length < 3) errs.push('Name zaroori hai');
  if (fatherName.length < 3) errs.push('Father Name zaroori hai');
  if (cnic.length !== 13) errs.push('CNIC 13 digits ka hona chahiye');
  const okFile = f => f && typeof f.dataUrl === 'string' && f.dataUrl.startsWith('data:') && f.dataUrl.length <= MAX_FILE_CHARS;
  if (!okFile(b.cv)) errs.push('CV file attach karein (max ~6MB)');
  if (!okFile(b.idCopy)) errs.push('ID Card ki photocopy attach karein (max ~6MB)');
  return { errs, name, fatherName, cnic };
}

async function onboardingRows() {
  const [emps, subs] = await Promise.all([
    db.getEmployees(),
    db.getOnboardingMetadataList().catch(() => [])
  ]);
  const byEmp = {};
  (subs || []).forEach(s => { if (!byEmp[s.employeeId]) byEmp[s.employeeId] = s; });
  const rows = (emps || []).map(e => {
    const s = byEmp[e.id];
    if (s) completedOnboardingIds.add(e.id);
    return {
      employeeId: e.id, employeeName: e.name, role: e.role,
      status: s ? 'SUBMITTED' : 'PENDING',
      name: s ? (s.name || '') : '', fatherName: s ? (s.fatherName || '') : '', cnic: s ? (s.cnic || '') : '',
      hasCv: Boolean(s && s.hasCv), hasIdCopy: Boolean(s && s.hasIdCopy),
      submittedAt: s ? s.submittedAt : null
    };
  });
  return { total: rows.length, submitted: rows.filter(r => r.status === 'SUBMITTED').length, pending: rows.filter(r => r.status === 'PENDING').length, rows };
}

async function getDocument(employeeId, field) {
  const s = await latestOnboarding(employeeId);
  return (s && s.formData && s.formData[field === 'idCopy' ? 'idCopy' : 'cv']) || null;
}


// ------------------------------------------------------------ Duplicate bills
const crypto = require('crypto');
const DUP_TYPE = 'bill_dup_req';
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

function billTotal(b) {
  return Math.round(['transportationExpense', 'materialExpense', 'labourExpense', 'accommodationExpense', 'otherExpense']
    .reduce((t, k) => t + Math.max(0, Number(b[k]) || 0), 0) * 100) / 100;
}

function dupFingerprint(b, total) {
  return sha([b.employeeId, String(b.siteName || '').trim().toLowerCase(), total, b.billDate || b.date || ''].join('|'));
}

async function notify(employeeId, employeeName, message, toAdmin) {
  await db.addComment({ employeeId, employeeName, sender: 'management', senderName: 'Duplicate Bill Tracker', message }).catch(() => {});
  if (toAdmin) {
    await db.addComment({ employeeId: 'system', employeeName: 'System Monitor', sender: 'system', senderName: 'Duplicate Bill Alert', message: toAdmin }).catch(() => {});
  }
}

// Returns null when the bill may be created, otherwise { status, body }.
async function billDuplicateGate(b) {
  if (!b || !b.employeeId) return null;
  try {
    const total = billTotal(b);
    if (total <= 0) return null;
    const probe = {
      employeeId: b.employeeId, employeeName: b.employeeName, siteName: b.siteName,
      billDate: b.billDate || b.date, date: b.date, totalClaimedAmount: total
    };
    const ver = await db.verifyBillDuplicates(probe);
    let matches = ver.matches || [];
    let reason = matches.length ? 'Same Name, Site, Amount' : '';

    // Same picture attached again (exact file match) by this employee
    const atts = (Array.isArray(b.attachments) ? b.attachments : []).map(a => a && a.dataUrl).filter(Boolean).map(sha);
    if (atts.length) {
      const mine = await db.getBills({ employeeId: b.employeeId, lightweight: false }).catch(() => []);
      const hit = (mine || []).find(x => (x.attachments || []).some(a => a && a.dataUrl && atts.includes(sha(a.dataUrl))));
      if (hit) {
        reason = reason ? reason + ' + Same Picture' : 'Same Picture';
        if (!matches.find(m => m.billNumber === hit.billNumber)) matches = [...matches, { billNumber: hit.billNumber, siteName: hit.siteName, totalClaimedAmount: hit.totalClaimedAmount, billDate: hit.billDate, matchType: 'Same picture attached before' }];
      }
    }
    if (!matches.length) return null;

    const fingerprint = dupFingerprint(b, total);
    const reqs = await db.getFormSubmissions(b.employeeId, DUP_TYPE);
    const mine = (reqs || []).filter(r => r.formData && r.formData.fingerprint === fingerprint);
    const approved = mine.find(r => r.formData.status === 'APPROVED');
    if (approved) {
      await db.updateFormSubmission(approved.id, b.employeeId, { formData: { ...approved.formData, status: 'USED', usedAt: new Date().toISOString() } }).catch(() => {});
      return null;
    }
    const pending = mine.find(r => r.formData.status === 'PENDING');
    const top = matches[0];
    const msg = `Aap ne ye bill pehle attach kiya hai (${top.billNumber || 'previous bill'}). Ye aap ki Duplicate hai, jab tak aap Verification / Approval nahi lete, aap is ko Attach nahi kar sakte.`;
    if (!pending) {
      await db.saveFormSubmission(b.employeeId, b.employeeName || '', DUP_TYPE, {
        fingerprint, status: 'PENDING', reason, siteName: b.siteName, amount: total,
        billDate: b.billDate || b.date || '', matches: matches.slice(0, 3), requestedAt: new Date().toISOString()
      });
      await notify(b.employeeId, b.employeeName, '\u26A0\uFE0F ' + msg + ' Admin ko approval request bhej di gayi hai.',
        `\uD83D\uDD01 Duplicate Bill Blocked: ${b.employeeName} | Site: ${b.siteName} | Rs. ${total.toLocaleString()} | Matches ${top.billNumber || 'picture'} (${reason}). Approval chahiye.`);
    }
    return { status: 409, body: { success: false, code: 'DUPLICATE_BILL', error: msg, reason, matches: matches.slice(0, 3), approvalPending: true } };
  } catch (e) {
    console.warn('billDuplicateGate non-fatal:', e.message);
    return null; // never block bills because the checker failed
  }
}

async function dupRequests() {
  const list = await db.getFormSubmissions(null, DUP_TYPE);
  return (list || []).map(r => ({ id: r.id, employeeId: r.employeeId, employeeName: r.employeeName, submittedAt: r.submittedAt, ...r.formData }));
}

async function importSalarySheet(month, rows = [], editedBy = 'Admin (Sheet Upload)') {
  if (!month || !/^\d{4}-\d{2}$/.test(String(month).trim())) {
    throw new Error('Valid month (YYYY-MM) is required');
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Salary sheet me koi valid rows nahi mili');
  }
  const emps = await db.getEmployees(false).catch(() => []);
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const findEmp = (row) => {
    if (row.employeeId) {
      const byId = emps.find(e => e.id === String(row.employeeId).trim());
      if (byId) return byId;
    }
    const target = norm(row.employeeName || row.name);
    if (!target) return null;
    return emps.find(e => norm(e.name) === target)
      || emps.find(e => norm(e.name).includes(target) || target.includes(norm(e.name)))
      || null;
  };
  const numOrNull = (v) => {
    if (v === undefined || v === null || String(v).trim() === '') return null;
    const cleaned = String(v).replace(/[,Rs.\s]/gi, '');
    const n = Number(cleaned);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const updated = [];
  const unmatched = [];
  for (const row of rows) {
    const emp = findEmp(row);
    if (!emp) {
      const label = String(row.employeeName || row.name || row.employeeId || '').trim();
      if (label) unmatched.push(label);
      continue;
    }
    const basic = numOrNull(row.basicSalary);
    const present = numOrNull(row.presentDays);
    const sunday = numOrNull(row.sundayBonus);
    const ded = numOrNull(row.deduction ?? row.manualDeduction);
    const add = numOrNull(row.addup ?? row.manualAddup);
    const note = String(row.note || '').trim();

    if (basic !== null) await db.setSalaryBasic(emp.id, month, basic);
    if (present !== null) await db.setManualPresentDays(emp.id, month, present, editedBy);
    if (sunday !== null) await db.setManualSundayBonus(emp.id, month, sunday, editedBy);
    if (ded !== null || add !== null || note) {
      await db.setManualSalaryAdjustment(emp.id, month, {
        manualDeduction: ded !== null ? ded : 0,
        manualAddup: add !== null ? add : 0,
        note
      }, editedBy);
    }
    const generated = await db.generateSalary(emp.id, month).catch(() => null);
    updated.push({
      employeeId: emp.id,
      employeeName: emp.name,
      basicSalary: generated ? generated.basicSalary : basic,
      netSalary: generated ? generated.netSalary : null
    });
  }
  return { success: true, month, importedCount: updated.length, updated, unmatched };
}

async function handle({ path, method, body, query, passcode }) {
  body = body || {}; query = query || {};

  if (path === 'bills/duplicate-requests' && method === 'GET') {
    if (!(await isAdmin(passcode))) return { status: 401, body: { error: 'Unauthorized' } };
    const rows = await dupRequests();
    return { status: 200, body: { pending: rows.filter(r => r.status === 'PENDING').length, rows } };
  }

  if ((path === 'bills/duplicate-requests/approve' || path === 'bills/duplicate-requests/reject') && method === 'POST') {
    if (!(await isAdmin(passcode))) return { status: 401, body: { error: 'Unauthorized' } };
    const all = await db.getFormSubmissions(null, DUP_TYPE);
    const r = (all || []).find(x => x.id === body.id);
    if (!r) return { status: 404, body: { error: 'Request not found' } };
    const approve = path.endsWith('/approve');
    await db.updateFormSubmission(r.id, r.employeeId, { formData: { ...r.formData, status: approve ? 'APPROVED' : 'REJECTED', decidedAt: new Date().toISOString(), note: body.note || '' } });
    await notify(r.employeeId, r.employeeName, approve
      ? '\u2705 Aap ki Duplicate Bill ki Approval mil gayi hai. Ab aap bill dobara attach kar sakte hain.'
      : '\u274C Aap ki Duplicate Bill ki Approval reject ho gayi hai.', null);
    return { status: 200, body: { success: true } };
  }

  if (path === 'salary/import-sheet' && method === 'POST') {
    if (!(await isAdmin(passcode))) return { status: 401, body: { error: 'Unauthorized' } };
    const { month, rows } = body || {};
    const out = await importSalarySheet(month, rows, 'Admin (Sheet Upload)');
    return { status: 200, body: out };
  }

  if (path === 'salary/set-adjustment' && method === 'POST') {
    if (!(await isAdmin(passcode))) return { status: 401, body: { error: 'Unauthorized' } };
    const { employeeId, month, manualDeduction, manualAddup, note } = body;
    if (!employeeId || !month) return { status: 400, body: { error: 'employeeId and month are required' } };
    const adjustment = await db.setManualSalaryAdjustment(employeeId, month, { manualDeduction, manualAddup, note }, 'Admin');
    return { status: 200, body: { success: true, adjustment } };
  }

  if (path === 'late-tracker' && method === 'GET') {
    const admin = await isAdmin(passcode);
    const date = admin && query.date ? String(query.date) : todayPkt();
    const out = await lateList(date);
    return { status: 200, body: out };
  }

  if (path === 'onboarding/status' && method === 'GET') {
    if (!query.employeeId) return { status: 400, body: { error: 'employeeId required' } };
    const sub = await hasOnboardingFast(query.employeeId);
    // If sub === null (transient DB hiccup), do not falsely re-prompt
    if (sub === null) return { status: 200, body: { complete: true, transient: true } };
    return { status: 200, body: { complete: Boolean(sub), submittedAt: sub ? sub.submittedAt : null } };
  }

  if (path === 'onboarding/submit' && method === 'POST') {
    const { employeeId } = body;
    if (!employeeId) return { status: 400, body: { error: 'employeeId required' } };
    const v = validate(body);
    if (v.errs.length) return { status: 400, body: { success: false, error: v.errs.join(', ') } };
    const emps = await db.getEmployees();
    const emp = (emps || []).find(e => e.id === employeeId);
    if (!emp) return { status: 404, body: { error: 'Employee not found' } };
    const already = await hasOnboardingFast(employeeId);
    if (already && already !== false) return { status: 200, body: { success: true, alreadySubmitted: true } };
    const saved = await db.saveFormSubmission(employeeId, emp.name, ONBOARDING_TYPE, {
      name: v.name, fatherName: v.fatherName, cnic: v.cnic,
      cv: body.cv, idCopy: body.idCopy, status: 'submitted'
    });
    if (!saved) return { status: 500, body: { success: false, error: 'Database save failed. Dobara try karein.' } };
    completedOnboardingIds.add(employeeId);
    return { status: 201, body: { success: true } };
  }

  if (path === 'onboarding/admin' && method === 'GET') {
    if (!(await isAdmin(passcode))) return { status: 401, body: { error: 'Unauthorized' } };
    return { status: 200, body: await onboardingRows() };
  }

  if (path === 'onboarding/document' && method === 'GET') {
    if (!(await isAdmin(passcode))) return { status: 401, body: { error: 'Unauthorized' } };
    const s = await latestOnboarding(query.employeeId);
    const f = s && s.formData && s.formData[query.field === 'idCopy' ? 'idCopy' : 'cv'];
    if (!f) return { status: 404, body: { error: 'Document not found' } };
    return { status: 200, body: { name: f.name || 'document', dataUrl: f.dataUrl } };
  }

  return null;
}

// Gate used by clock-in routes. Returns an error body or null if allowed.
async function onboardingGate(employeeId) {
  if (!employeeId) return null;
  try {
    const sub = await hasOnboardingFast(employeeId);
    // Allow if submitted OR transient DB error (sub === null)
    if (sub !== false) return null;
    return { success: false, code: 'DOCS_REQUIRED', error: 'Clocking se pehle apne Documents submit karein (Name, Father Name, CNIC, CV, ID Card copy).' };
  } catch (e) {
    return null; // never block attendance because of a storage hiccup
  }
}

module.exports = { billDuplicateGate, importSalarySheet, onboardingRows, getDocument, handle, onboardingGate, lateList, fmtDuty, ONBOARDING_TYPE };
