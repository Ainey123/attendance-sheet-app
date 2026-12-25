// api/index.js — single serverless function handling ALL routes
const db = require('../db');
const integration = require('../integration-client');
const billManagementIntegration = require('../bill-management-integration');
const hrIntegration = require('../hr-integration');
const { runStatementCrossCheck } = require('../statement-crosscheck');

// Parse request body
// Parse request body
function readRawBody(req) {
  return new Promise((resolve) => {
    if (req.rawBody !== undefined) return resolve(String(req.rawBody));
    if (req.body !== undefined) {
      if (typeof req.body === 'string') return resolve(req.body);
      if (Buffer.isBuffer(req.body)) return resolve(req.body.toString('utf8'));
      if (typeof req.body === 'object') return resolve(JSON.stringify(req.body));
    }
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => resolve(data));
    req.on('error', () => resolve(''));
  });
}

function parseBody(req) {
  return new Promise((resolve) => {
    if (req.body) {
      if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return resolve(req.body);
      if (typeof req.body === 'string') {
        try { return resolve(JSON.parse(req.body)); }
        catch { return resolve({}); }
      }
      if (Buffer.isBuffer(req.body)) {
        try { return resolve(JSON.parse(req.body.toString('utf8'))); }
        catch { return resolve({}); }
      }
    }
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

// Extract path segments after /api/
function getPath(req) {
  const url = req.url.split('?')[0].replace(/^\/api\/?/, '');
  return url.replace(/\/$/, '');
}

function isPasscodeValid(passcode, settings) {
  const clean = String(passcode || '').trim();
  if (!clean) return false;
  const target = (settings && settings.adminPasscode && String(settings.adminPasscode).trim()) || '1280';
  const senior = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';
  if (clean === target || clean === senior) return true;
  return false;
}

module.exports = async (req, res) => {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-passcode, X-Admin-Passcode, x-senior-passcode, X-Senior-Passcode, x-employee-id, X-Employee-Id, authorization, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const path = getPath(req);
  const method = req.method;
  if (path.startsWith('bills') || path.startsWith('integration/')) {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
  }
  const headers = req.headers || {};
  const query = req.query || {};
  const queryPasscode = query.passcode || query.adminPasscode || query.pass || '';
  const headerPasscode = headers['x-admin-passcode'] || headers['X-Admin-Passcode'] || headers['adminpasscode'] || headers['authorization'] || '';
  const adminPasscode = (headerPasscode || queryPasscode || '').replace(/^Bearer\s+/i, '').trim();

  try {
    await db.ensureConnection();

    // Late tracker + first-time documents verification
    {
      const features = require('../features');
      if (path === 'attendance/clock-in' && method === 'POST') {
        const b = await parseBody(req);
        const blocked = await features.onboardingGate(b && b.employeeId);
        if (blocked) return res.status(403).json(blocked);
        req.body = b; // body stream already consumed
      } else if (path === 'bills' && method === 'POST') {
        const b = await parseBody(req);
        const dup = await features.billDuplicateGate(b);
        if (dup) return res.status(dup.status).json(dup.body);
        req.body = b;
      } else if (/^(late-tracker|onboarding\/|bills\/duplicate-requests|salary\/set-adjustment|salary\/import-sheet)/.test(path)) {
        const out = await features.handle({
          path, method, query,
          body: method === 'GET' ? {} : await parseBody(req),
          passcode: adminPasscode
        });
        if (out) return res.status(out.status).json(out.body);
      }
    }

    // Auto-complete any unclosed attendance records from previous days
    if (method === 'GET' && (path === 'attendance/monthly-summary' || path === 'attendance/individual' || path === 'stats')) {
      db.autoCompleteOldAttendance().catch(e => console.warn('autoCompleteOldAttendance error:', e.message));
    }

    // ── GET /api/health ─────────────────────────────────────────────────────
    if (path === 'health' && method === 'GET') {
      return res.json({
        status: 'ok',
        version: 'v288-team-site-overview',
        database: db.useLocalFallback ? 'local_fallback' : 'supabase',
        hasWorker: Boolean(globalThis.pdfjsWorker?.WorkerMessageHandler),
        timestamp: new Date().toISOString()
      });
    }

    // ── GET /api/stats ──────────────────────────────────────────────────────
    if (path === 'stats' && method === 'GET') {
      return res.json(await db.getDashboardStats());
    }

    // ── GET /api/settings ───────────────────────────────────────────────────
    if (path === 'settings' && method === 'GET') {
      const s = await db.getSettings();
      return res.json({ officeName: s.officeName });
    }

    // ── POST /api/settings/verify ────────────────────────────────────────────
    if (path === 'settings/verify' && method === 'POST') {
      const body = await parseBody(req);
      const settings = await db.getSettings();
      const passcode = body && body.passcode ? String(body.passcode).trim() : '';
      if (!passcode) return res.status(401).json({ success: false, error: 'Passcode is required.' });
      if (isPasscodeValid(passcode, settings)) return res.json({ success: true, message: 'Passcode verified.' });
      return res.status(401).json({ success: false, error: 'Incorrect passcode.' });
    }

    // ── POST /api/settings/update ────────────────────────────────────────────
    if (path === 'settings/update' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized: Admin passcode required' });
      const body = await parseBody(req);
      const updateData = {};
      if (body.officeName && String(body.officeName).trim()) {
        updateData.officeName = String(body.officeName).trim();
      }
      if (body.adminPasscode && String(body.adminPasscode).trim()) {
        updateData.adminPasscode = String(body.adminPasscode).trim();
      }
      if (body.seniorAdminPasscode && String(body.seniorAdminPasscode).trim()) {
        updateData.seniorAdminPasscode = String(body.seniorAdminPasscode).trim();
      }
      const updated = await db.updateSettings(updateData);
      return res.json({ success: true, settings: { officeName: updated.officeName, adminPasscode: updated.adminPasscode } });
    }

    // ── GET /api/employees ───────────────────────────────────────────────────
    if (path === 'employees' && method === 'GET') {
      const settings = await db.getSettings();
      let employees = await db.getEmployees();
      // If not admin, scrub sensitive data (pin, token)
      if (!isPasscodeValid(adminPasscode, settings)) {
        employees = employees.map(e => ({ id: e.id, name: e.name, role: e.role, status: e.status, minusScore: e.minusScore || 0, linkExpireCount: e.linkExpireCount || 0 }));
      }
      return res.json(employees);
    }

    // ── POST /api/employees ──────────────────────────────────────────────────
    if (path === 'employees' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.name) return res.status(400).json({ error: 'Name is required' });
      const employee = await db.addEmployee(body.name, body.role || 'Staff');
      return res.json({ success: true, employee });
    }

    // ── DELETE /api/employees/:id ────────────────────────────────────────────
    if (path.startsWith('employees/') && method === 'DELETE') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const id = path.replace('employees/', '');
      const deleted = await db.deleteEmployee(id);
      if (!deleted) return res.status(404).json({ error: 'Employee not found' });
      return res.json({ success: true });
    }

    // ── GET /api/employees/token/:token ──────────────────────────────────────
    if (path.startsWith('employees/token/') && method === 'GET') {
      const token = path.replace('employees/token/', '');
      const employee = await db.getEmployeeByToken(token);
      if (!employee) return res.status(404).json({ error: 'Invalid token' });
      return res.json({ success: true, employee });
    }

    // ── GET /api/employees/generate-token?id=xxx ─────────────────────────────
    if (path === 'employees/generate-token' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const id = query.id;
      const employees = await db.getEmployees();
      const employee = employees.find(e => e.id === id);
      if (!employee) return res.status(404).json({ error: 'Employee not found' });
      const origin = headers.origin || 'https://attendence-sheet-app.vercel.app';
      const link = origin + '/?mode=employee&token=' + employee.token;
      return res.json({ success: true, link, token: employee.token });
    }

    // ── POST /api/employees/:id/reset-token ──────────────────────────────────
    // Generates a FRESH link for an employee WITHOUT deleting them.
    // All attendance history is preserved. Use instead of delete + re-add.
    if (path.match(/^employees\/[^/]+\/reset-token$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const id = path.replace('employees/', '').replace('/reset-token', '');
      const result = await db.resetEmployeeToken(id);
      if (!result) return res.status(404).json({ error: 'Employee not found' });
      const origin = headers.origin || 'https://attendence-sheet-app.vercel.app';
      const link = origin + '/?mode=employee&token=' + result.token;
      return res.json({ success: true, link, token: result.token });
    }

    // ── POST /api/employees/verify-pin ───────────────────────────────────────
    if (path === 'employees/verify-pin' && method === 'POST') {
      const body = await parseBody(req);
      const valid = await db.verifyEmployeePin(body.employeeId, body.pin);
      return res.json({ success: valid });
    }

    // ── POST /api/employees/update-pin ───────────────────────────────────────
    if (path === 'employees/update-pin' && method === 'POST') {
      const body = await parseBody(req);
      const employee = await db.updateEmployeePin(body.employeeId, body.newPin);
      return res.json({ success: true, employee });
    }

    // ── GET /api/attendance ──────────────────────────────────────────────────
    if (path === 'attendance' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const logs = await db.getAttendance(query.date || null);
      return res.json(logs);
    }

    // ── GET /api/attendance/status/:employeeId ────────────────────────────────
    if (path.startsWith('attendance/status') && method === 'GET') {
      const employeeId = path.replace('attendance/status/', '') || query.employeeId;
      if (!employeeId) return res.status(400).json({ error: 'employeeId required' });
      await db.autoCompleteOldAttendance(employeeId).catch(e => console.warn('[AutoClockOut]', e.message));
      const record = await db.getTodayAttendanceForEmployee(employeeId);
      return res.json({ activeRecord: record });
    }

    // Auto-complete any unclosed attendance records from previous days
    if (method === 'GET' && (path === 'attendance/monthly-summary' || path === 'attendance/individual' || path === 'stats')) {
      db.autoCompleteOldAttendance().catch(e => console.warn('[AutoClockOut]', e.message));
    }

    // ── GET /api/attendance/monthly-summary ──────────────────────────────────
    if (path === 'attendance/monthly-summary' && method === 'GET') {
      const summary = await db.getMonthlySummary(query.month || null, query.startDate || null, query.endDate || null);
      return res.json({ success: true, ...summary });
    }

    // ── GET /api/attendance/individual ───────────────────────────────────────
    if (path === 'attendance/individual' && method === 'GET') {
      const data = await db.getIndividualAttendance({
        employeeId: query.employeeId || null,
        employeeName: query.employeeName || null,
        startDate: query.startDate || null,
        endDate: query.endDate || null,
        month: query.month || null
      });
      return res.json({ success: true, ...data });
    }

    // ── POST /api/attendance/resolve ──────────────────────────────────────────
    if (path === 'attendance/resolve' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.attendanceId) return res.status(400).json({ error: 'attendanceId required' });
      const record = await db.resolveUnclockedOutAttendance(body.attendanceId, body.clockOutTime, body.performanceNotes, body.expenseAmount);
      return res.json({ success: true, record });
    }

    // ── POST /api/attendance/clock-in ─────────────────────────────────────────
    if (path === 'attendance/clock-in' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.location || typeof body.location.latitude !== 'number' || typeof body.location.longitude !== 'number') {
        return res.status(400).json({ success: false, error: 'Please turn on location first' });
      }
      try {
        const result = await db.clockIn(body.employeeId, body.location);
        return res.json({
          success: true,
          message: result.lateWarning || 'Clocked in successfully!',
          isLate: Boolean(result.isLate),
          lateMinutes: result.lateMinutes || 0,
          monthLateCount: result.monthLateCount || 0,
          lateWarning: result.lateWarning || null,
          data: result
        });
      } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
      }
    }

    // ── POST /admin/create-link ────────────────────────────────────────
    if (path === 'admin/create-link' && method === 'POST') {
      // admin only
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const token = await db.generateAdminToken();
      const origin = headers.origin || `http://${req.headers.host}`;
      const link = `${origin}/?mode=admin&token=${token}`;
      return res.json({ success: true, link });
    }

    // ── GET /admin/grant ────────────────────────────────────────────────
    if (path === 'admin/grant' && method === 'GET') {
      const token = query.token || req.headers['x-admin-token'];
      if (!token) return res.status(400).json({ error: 'Token required' });
      const settings = await db.getSettings();
      if (token !== settings.adminToken) return res.status(401).json({ error: 'Invalid token' });
      // Return admin credentials (passcode)
      return res.json({ admin: true, passcode: settings.adminPasscode });
    }

    // ── GET /api/work-records ───────────────────────────────────────────────────
    if (path === 'work-records' && method === 'GET') {
      const records = await db.getWorkRecords(query.employeeId || null, query.month || null, {
        startDate: query.startDate || null,
        endDate: query.endDate || null,
        employeeName: query.employeeName || null,
        siteName: query.siteName || null,
        search: query.search || null
      });
      return res.json(records);
    }

    // ── GET /api/work-records/profile ───────────────────────────────────────────
    if (path === 'work-records/profile' && method === 'GET') {
      if (!query.employeeId || !query.month) return res.status(400).json({ error: 'employeeId and month required' });
      const profile = await db.getWorkProfile(query.employeeId, query.month);
      return res.json(profile);
    }

    // ── POST /api/work-records/profile ──────────────────────────────────────────
    if (path === 'work-records/profile' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.employeeId || !body.month) return res.status(400).json({ error: 'employeeId and month required' });
      const profile = await db.saveWorkProfile(body.employeeId, body.month, body.fatherName);
      return res.json({ success: true, profile });
    }

    // ── POST /api/work-records ──────────────────────────────────────────────────
    if (path === 'work-records' && method === 'POST') {
      const body = await parseBody(req);
      const resolvedMonth = body.month || (body.date ? String(body.date).substring(0, 7) : '');
      const resolvedWork = (body.performedWork !== undefined && body.performedWork !== null && String(body.performedWork).trim())
        ? String(body.performedWork).trim()
        : (body.workDescriptions ? String(body.workDescriptions).trim() : '');
      if (!body.employeeId || !resolvedMonth || !body.date) return res.status(400).json({ error: 'Missing required fields' });
      if (!resolvedWork) return res.status(400).json({ error: 'Work description is required' });
      const record = await db.addWorkRecord({
        ...body,
        month: resolvedMonth,
        performedWork: resolvedWork
      });
      return res.status(201).json({ success: true, record });
    }

    // ── PUT /api/work-records/:id ───────────────────────────────────────────────
    if (path.startsWith('work-records/') && method === 'PUT' && path !== 'work-records/profile') {
      const id = path.replace('work-records/', '');
      const body = await parseBody(req);
      if (!body.employeeId) return res.status(400).json({ error: 'employeeId is required' });
      const record = await db.updateWorkRecord(id, body.employeeId, body);
      return res.json({ success: true, record });
    }

    // ── DELETE /api/work-records/:id ────────────────────────────────────────────
    if (path.startsWith('work-records/') && method === 'DELETE') {
      const id = path.replace('work-records/', '');
      const success = await db.deleteWorkRecord(id, query.employeeId);
      return success ? res.json({ success: true }) : res.status(404).json({ error: 'Not found' });
    }

    // ── POST /api/attendance/clock-out ─────────────────────────────────────────
    if (path === 'attendance/clock-out' && method === 'POST') {
      const body = await parseBody(req);
      const {
        employeeId,
        location,
        performanceNotes,
        workDescriptions,
        receivedAmount,
        paymentReceived,
        expenseAmount,
        expenses,
        image,
        date,
        siteName,
        vendorName,
        vendorContact,
        materialReceived,
        materialIssuance,
        materialConsumed,
        materialRemaining,
        materialBalance,
        status,
        otherRemarks
      } = body;
      if (!employeeId) {
        return res.status(400).json({ success: false, error: 'Employee ID is required.' });
      }
      const rawDesc = (performanceNotes !== undefined && performanceNotes !== null && String(performanceNotes).trim())
        ? String(performanceNotes).trim()
        : ((workDescriptions && String(workDescriptions).trim()) || '');
      const notes = rawDesc || 'Shift Completed';
      const extraDetails = {
        date,
        siteName,
        vendorName,
        vendorContact,
        workDescriptions: notes,
        materialReceived: materialReceived !== undefined ? materialReceived : materialIssuance,
        materialConsumed,
        materialRemaining: materialRemaining !== undefined ? materialRemaining : materialBalance,
        status: status !== undefined ? status : otherRemarks
      };
      try {
        const result = await db.clockOut(
          employeeId,
          location,
          notes,
          receivedAmount !== undefined ? receivedAmount : paymentReceived,
          expenseAmount !== undefined ? expenseAmount : expenses,
          image,
          extraDetails
        );
        return res.json({ success: true, data: result });
      } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
      }
    }

    // ── GET /api/forms ──────────────────────────────────────────────────────
    if (path === 'forms' && method === 'GET') {
      const employeeId = query.employeeId || null;
      const formType = query.type || null;
      const submissions = await db.getFormSubmissions(employeeId, formType);
      return res.json(submissions);
    }

    // ── GET /api/forms/:id ───────────────────────────────────────────────────
    if (path.startsWith('forms/') && method === 'GET') {
      const id = path.replace('forms/', '');
      const submission = await db.getFormSubmission(id);
      return res.json({ success: Boolean(submission), submission });
    }

    // ── POST /api/forms ─────────────────────────────────────────────────────
    if (path === 'forms' && method === 'POST') {
      const body = await parseBody(req);
      const { employeeId, employeeName, formType, formData } = body;
      if (!employeeId || !formType || !formData) {
        return res.status(400).json({ error: 'Employee ID, form type, and form data are required.' });
      }
      const submission = await db.saveFormSubmission(employeeId, employeeName, formType, formData);
      return res.status(201).json({ success: true, submission });
    }

    // ── PUT /api/forms/:id ────────────────────────────────────────────────────
    if (path.startsWith('forms/') && method === 'PUT') {
      const id = path.replace('forms/', '');
      const body = await parseBody(req);
      const { employeeId, ...updates } = body;
      if (!employeeId) return res.status(400).json({ error: 'Employee ID is required.' });
      const submission = await db.updateFormSubmission(id, employeeId, updates);
      return res.json({ success: true, submission });
    }

    // ── POST /api/forms/:id/approve ──────────────────────────────────────────
    if (path.match(/^forms\/[^/]+\/approve$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const id = path.replace('forms/', '').replace('/approve', '');
      const result = await db.approveLeaveApplication(id);
      return res.json({ success: true, submission: result });
    }

    // ── POST /api/forms/:id/reject ───────────────────────────────────────────
    if (path.match(/^forms\/[^/]+\/reject$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const id = path.replace('forms/', '').replace('/reject', '');
      const result = await db.rejectLeaveApplication(id);
      return res.json({ success: true, submission: result });
    }

    // ── DELETE /api/forms/:id ─────────────────────────────────────────────────
    if (path.startsWith('forms/') && method === 'DELETE') {
      const id = path.replace('forms/', '');
      const body = await parseBody(req);
      const employeeId = body.employeeId;
      if (!employeeId) return res.status(400).json({ error: 'Employee ID is required.' });
      const success = await db.deleteFormSubmission(id, employeeId);
      return success ? res.json({ success: true }) : res.status(404).json({ error: 'Record not found.' });
    }

    // ── GET /api/comments ───────────────────────────────────────────────────
    if (path === 'comments' && method === 'GET') {
      const comments = await db.getComments(query.employeeId || null);
      return res.json({ comments: Array.isArray(comments) ? comments : [] });
    }

    // ── POST /api/comments ──────────────────────────────────────────────────
    if (path === 'comments' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.employeeId || !body.message) {
        return res.status(400).json({ error: 'employeeId and message are required' });
      }
      const comment = await db.addComment(body);
      return res.status(201).json({ success: true, comment });
    }

    // ── DELETE /api/comments/:id ────────────────────────────────────────────
    if (path.startsWith('comments/') && method === 'DELETE') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const id = path.replace('comments/', '');
      const success = await db.deleteComment(id);
      return res.json({ success });
    }

    // ── GET /api/comments/unread ─────────────────────────────────────────────
    if (path === 'comments/unread' && method === 'GET') {
      const empId = query.employeeId;
      if (!empId) return res.status(400).json({ error: 'employeeId required' });
      const result = await db.getUnreadAdminMessages(empId);
      return res.json(result);
    }

    // ── POST /api/comments/mark-read ─────────────────────────────────────────
    if (path === 'comments/mark-read' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.employeeId) return res.status(400).json({ error: 'employeeId required' });
      await db.markMessagesRead(body.employeeId);
      return res.json({ success: true });
    }


    // ── GET /api/salary/finalized-report ────────────────────────────────────
    if (path === 'salary/finalized-report' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const report = await db.getFinalizedSalaryReport(query.month || null);
      return res.json({ success: true, report });
    }

    // ── GET /api/salary ──────────────────────────────────────────────────────
    if (path === 'salary' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const records = await db.getAllSalaries(query.month || null);
      return res.json({ success: true, salaries: records });
    }

    // ── POST /api/salary/set-basic ───────────────────────────────────────────
    if (path === 'salary/set-basic' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.employeeId || !body.month) return res.status(400).json({ error: 'employeeId and month required' });
      const rec = await db.setSalaryBasic(body.employeeId, body.month, body.basicSalary || 0);
      return res.json({ success: true, salary: rec });
    }

    // ── POST /api/salary/generate ────────────────────────────────────────────
    if (path === 'salary/generate' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.employeeId || !body.month) return res.status(400).json({ error: 'employeeId and month required' });
      const rec = await db.generateSalary(body.employeeId, body.month);
      return res.json({ success: true, salary: rec });
    }

    // ── POST /api/salary/set-present-days ─────────────────────────────────────
    if (path === 'salary/set-present-days' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.employeeId || !body.month || body.presentDays === undefined) {
        return res.status(400).json({ error: 'employeeId, month, and presentDays required' });
      }
      const result = await db.setManualPresentDays(body.employeeId, body.month, body.presentDays, body.editedBy || 'Admin');
      return res.json({ success: true, ...result });
    }

    // ── POST /api/salary/reset-present-days ───────────────────────────────────
    if (path === 'salary/reset-present-days' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.employeeId || !body.month) {
        return res.status(400).json({ error: 'employeeId and month required' });
      }
      const result = await db.resetManualPresentDays(body.employeeId, body.month);
      return res.json({ success: true, ...result });
    }

    // ── POST /api/salary/set-sunday-bonus ─────────────────────────────────────
    if (path === 'salary/set-sunday-bonus' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.employeeId || !body.month || body.sundayBonus === undefined) {
        return res.status(400).json({ error: 'employeeId, month, and sundayBonus required' });
      }
      const result = await db.setManualSundayBonus(body.employeeId, body.month, body.sundayBonus, body.editedBy || 'Admin');
      return res.json({ success: true, ...result });
    }

    // ── POST /api/salary/reset-sunday-bonus ───────────────────────────────────
    if (path === 'salary/reset-sunday-bonus' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.employeeId || !body.month) {
        return res.status(400).json({ error: 'employeeId and month required' });
      }
      const result = await db.resetManualSundayBonus(body.employeeId, body.month);
      return res.json({ success: true, ...result });
    }

    // ── POST /api/salary/archive-employee ─────────────────────────────────────
    if (path === 'salary/archive-employee' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.employeeId) return res.status(400).json({ error: 'employeeId required' });
      await db.deleteEmployee(body.employeeId);
      return res.json({ success: true, employeeId: body.employeeId });
    }

    // ── Emergency Salary Generator Endpoints ─────────────────────────────────────
    if (path === 'emergency-salary' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const month = query.month || getCurrentMonthString();
      const report = await db.getEmergencySalaryData(month);
      return res.json({ success: true, report });
    }

    if (path === 'emergency-salary/upload-pdf' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.salaryMonth) return res.status(400).json({ error: 'salaryMonth required' });
      const replace = Boolean(body.replace);
      
      const files = Array.isArray(body.files) ? body.files : (body.pdfData ? [{ fileName: body.fileName || 'Bank.pdf', pdfData: body.pdfData }] : []);
      if (files.length === 0) return res.status(400).json({ error: 'No PDF files provided' });

      let accountsPdfRecord = null;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const isFirst = (i === 0);
        const shouldReplace = isFirst ? replace : false;
        accountsPdfRecord = await db.saveAccountsPdf(body.salaryMonth, file.fileName || `Bank_${i+1}.pdf`, file.pdfData, 'Admin', shouldReplace);
      }

      const report = await db.getEmergencySalaryData(body.salaryMonth);
      return res.json({ success: true, accountsPdf: accountsPdfRecord, report });
    }

    if (path === 'emergency-salary/verify' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.employeeId || !body.salaryMonth) return res.status(400).json({ error: 'employeeId and salaryMonth required' });

      const verifObj = {
        employeeId: body.employeeId,
        salaryMonth: body.salaryMonth,
        verifiedAmount: Number(body.verifiedAmount),
        verifiedBy: body.verifiedBy || 'Admin 1',
        verificationStatus: body.verificationStatus || 'VERIFIED',
        notes: body.notes || ''
      };

      const record = await db.saveExpenseVerification(verifObj);
      const report = await db.getEmergencySalaryData(body.salaryMonth);
      return res.json({ success: true, record, report });
    }

    if (path === 'emergency-salary/approve' && method === 'POST') {
      const settings = await db.getSettings();
      const body = await parseBody(req);
      const seniorPass = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';
      const targetAdmin = (settings && settings.adminPasscode && String(settings.adminPasscode).trim()) || '';
      const providedPass = String(req.headers['x-admin-passcode'] || body.passcode || adminPasscode || '').trim();
      
      if (!providedPass || (providedPass !== seniorPass && providedPass !== targetAdmin)) {
        return res.status(401).json({ error: 'Invalid Senior Admin Passcode' });
      }

      if (!body.employeeId || !body.salaryMonth) return res.status(400).json({ error: 'employeeId and salaryMonth required' });

      const appObj = {
        employeeId: body.employeeId,
        salaryMonth: body.salaryMonth,
        approvedAmount: Number(body.approvedAmount),
        approvedBy: body.approvedBy || 'Senior Admin',
        approvalStatus: 'APPROVED',
        notes: body.notes || ''
      };

      const record = await db.saveExpenseVerification(appObj);
      const report = await db.getEmergencySalaryData(body.salaryMonth);
      return res.json({ success: true, record, report });
    }

    if (path === 'emergency-salary/pdf-run' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      if (!body.salaryMonth) return res.status(400).json({ error: 'salaryMonth required' });

      const run = await db.saveSalaryPdfRun(body.salaryMonth, body);
      return res.json({ success: true, run });
    }

    // ── Accounts PDF Verification Routes ──────────────────────────────────────
    if (path === 'salary/accounts-pdf' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const accountsPdf = await db.getAccountsPdf(query.month);
      return res.json({ success: true, accountsPdf });
    }

    if (path === 'salary/accounts-pdf/upload' && method === 'POST') {
      try {
        const settings = await db.getSettings();
        if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ success: false, error: 'Unauthorized', code: 'UNAUTHORIZED' });
        const body = await parseBody(req);
        const pdfInput = body.extractedText || body.pdfBase64;
        if (!body.month || !pdfInput) return res.status(400).json({ success: false, error: 'month and PDF data or extracted text required', code: 'MISSING_FIELDS' });
        
        console.log(`[PDF Upload Request] Month: ${body.month}, File: ${body.fileName || 'accounts.pdf'}, Type: ${body.extractedText ? 'ExtractedText' : 'Base64'}`);

        const accountsPdf = await db.saveAccountsPdf(body.month, body.fileName || 'accounts.pdf', pdfInput, 'Admin', Boolean(body.replace), body.pdfId);
        return res.json({ success: true, accountsPdf });
      } catch (err) {
        console.error('[PDF Upload Error]:', err.stack || err.message || err);
        const isClientError = /invalid|required|corrupt|encrypted|password|format/i.test(err.message);
        return res.status(isClientError ? 422 : 500).json({
          success: false,
          error: err.message || 'An error occurred processing the PDF upload',
          code: isClientError ? 'PDF_PARSE_ERROR' : 'INTERNAL_SERVER_ERROR'
        });
      }
    }

    if (path === 'salary/accounts-pdf/reverify' && method === 'POST') {
      try {
        const settings = await db.getSettings();
        if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ success: false, error: 'Unauthorized' });
        const body = await parseBody(req);
        if (!body.month) return res.status(400).json({ success: false, error: 'month required' });
        const accountsPdf = await db.reverifyAccountsPdf(body.month);
        return res.json({ success: true, accountsPdf });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    if (path === 'salary/accounts-pdf/map-employee' && method === 'POST') {
      try {
        const settings = await db.getSettings();
        if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ success: false, error: 'Unauthorized' });
        const body = await parseBody(req);
        if (!body.month || !body.extractedName) return res.status(400).json({ success: false, error: 'month and extractedName required' });
        const accountsPdf = await db.mapAccountsPdfEmployee(body.month, body.extractedName, body.targetEmployeeId);
        return res.json({ success: true, accountsPdf });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    if (path === 'salary/accounts-pdf/file' && method === 'DELETE') {
      try {
        const settings = await db.getSettings();
        if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ success: false, error: 'Unauthorized' });
        const body = await parseBody(req).catch(() => ({}));
        const month = query.month || body.month;
        const pdfId = query.pdfId || body.pdfId;
        if (!month || !pdfId) return res.status(400).json({ success: false, error: 'month and pdfId required' });
        const accountsPdf = await db.deleteAccountsPdfFile(month, pdfId, 'Admin');
        return res.json({ success: true, accountsPdf });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    if (path === 'salary/accounts-pdf' && method === 'DELETE') {
      try {
        const settings = await db.getSettings();
        if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ success: false, error: 'Unauthorized' });
        const body = await parseBody(req).catch(() => ({}));
        const month = query.month || body.month;
        if (!month) return res.status(400).json({ success: false, error: 'month required' });
        await db.deleteAccountsPdf(month, 'Admin');
        return res.json({ success: true });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    if (path === 'salary/accounts-pdf/file-data' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const pdfBase64 = await db.getAccountsPdfData(query.month, query.pdfId);
      if (!pdfBase64) return res.status(404).json({ success: false, error: 'No PDF data found' });
      return res.json({ success: true, pdfData: pdfBase64 });
    }

    if (path === 'salary/accounts-pdf/view' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).send('Unauthorized');
      const pdfBase64 = await db.getAccountsPdfData(query.month, query.pdfId);
      if (!pdfBase64) return res.status(404).send('No PDF found');
      const pdfBuffer = Buffer.from(pdfBase64, 'base64');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="accounts_${query.month || 'statement'}.pdf"`);
      return res.send(pdfBuffer);
    }

    if (path === 'salary/employee-expenses-detail' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const { employeeId, month } = query;
      if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
      const map = await db.getAppExpensesMap(month);
      const data = map[employeeId] || { totalExpense: 0, entries: [] };
      return res.json({ success: true, details: data });
    }

    // ── Salary Approval Routes ────────────────────────────────────────────────
    if (path === 'salary/approvals' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const approvals = await db.getSalaryApprovals(query.month);
      return res.json({ success: true, approvals });
    }

    if (path === 'salary/approve' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req);
      try {
        const approval = await db.approveSalary({
          employeeId: body.employeeId,
          employeeName: body.employeeName,
          salaryMonth: body.salaryMonth || body.month,
          bankTotal: body.bankTotal,
          applicationTotal: body.applicationTotal,
          difference: body.difference,
          approvedAmount: body.approvedAmount,
          notes: body.notes,
          verificationRecordId: body.verificationRecordId,
          adminUser: body.adminUser || 'Admin'
        });
        return res.json({ success: true, approval });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    if (path === 'salary/approve' && method === 'DELETE') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const body = await parseBody(req).catch(() => ({}));
      const employeeId = query.employeeId || body.employeeId;
      const month = query.month || body.month || body.salaryMonth;
      const reason = query.reason || body.reason || '';
      if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
      await db.revokeSalaryApproval(employeeId, month, reason, 'Admin');
      return res.json({ success: true });
    }

    // ── Expense Verification & Senior Admin Approval Routes ───────────────────
    if (path === 'salary/expense-verifications' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      const list = await db.getExpenseVerifications(query.month);
      return res.json({ success: true, verifications: list });
    }

    if (path === 'salary/expense/verify' && method === 'POST') {
      const settings = await db.getSettings();
      const body = await parseBody(req);
      const providedPasscode = String(body.passcode || adminPasscode || '').trim();
      if (!isPasscodeValid(providedPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Valid Admin passcode required' });
      }
      try {
        const verification = await db.verifyExpense({
          employeeId: body.employeeId,
          employeeName: body.employeeName,
          salaryMonth: body.salaryMonth || body.month,
          claimedAmount: body.claimedAmount,
          verifiedAmount: body.verifiedAmount,
          verifiedBy: body.verifiedBy || 'Admin 1',
          notes: body.notes || ''
        });
        return res.json({ success: true, verification });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    if (path === 'salary/expense/reject' && method === 'POST') {
      const settings = await db.getSettings();
      const body = await parseBody(req);
      const providedPasscode = String(body.passcode || adminPasscode || '').trim();
      if (!isPasscodeValid(providedPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Valid Admin passcode required' });
      }
      try {
        const verification = await db.rejectExpense({
          employeeId: body.employeeId,
          employeeName: body.employeeName,
          salaryMonth: body.salaryMonth || body.month,
          rejectionReason: body.rejectionReason || body.reason || body.notes || '',
          rejectedBy: body.rejectedBy || 'Admin 1',
          notes: body.notes || body.rejectionReason || body.reason || ''
        });
        return res.json({ success: true, verification });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    if (path === 'salary/expense/approve' && method === 'POST') {
      const settings = await db.getSettings();
      const body = await parseBody(req);
      const seniorPasscode = String(body.passcode || body.seniorPasscode || headers['x-senior-passcode'] || headers['X-Senior-Passcode'] || adminPasscode || '').trim();
      const validSeniorPasscode = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';

      if (!seniorPasscode || seniorPasscode !== validSeniorPasscode) {
        return res.status(403).json({ error: 'Forbidden: Only Senior Admin can approve expenses. Passcode is invalid.' });
      }

      try {
        const approval = await db.approveExpense({
          employeeId: body.employeeId,
          employeeName: body.employeeName,
          salaryMonth: body.salaryMonth || body.month,
          claimedAmount: body.claimedAmount,
          approvedAmount: body.approvedAmount,
          approvedBy: body.approvedBy || 'Senior Admin',
          notes: body.notes || ''
        });
        return res.json({ success: true, approval });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    if (path === 'salary/expense/verify' && method === 'DELETE') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      const body = await parseBody(req).catch(() => ({}));
      const employeeId = query.employeeId || body.employeeId;
      const month = query.month || body.month || body.salaryMonth;
      const reason = query.reason || body.reason || '';
      if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
      await db.revokeExpenseVerification(employeeId, month, reason, 'Admin 1');
      return res.json({ success: true });
    }

    if (path === 'salary/expense/approve' && method === 'DELETE') {
      const settings = await db.getSettings();
      const body = await parseBody(req).catch(() => ({}));
      const seniorPasscode = String(body.passcode || headers['x-senior-passcode'] || headers['X-Senior-Passcode'] || adminPasscode || '').trim();
      const validSeniorPasscode = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';
      if (!seniorPasscode || seniorPasscode !== validSeniorPasscode) {
        return res.status(403).json({ error: 'Forbidden: Only Senior Admin can revoke expense approvals' });
      }
      const employeeId = query.employeeId || body.employeeId;
      const month = query.month || body.month || body.salaryMonth;
      const reason = query.reason || body.reason || '';
      if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
      await db.revokeExpenseApproval(employeeId, month, reason, 'Senior Admin');
      return res.json({ success: true });
    }

    if (path === 'salary/employee-credit-history' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      const employeeId = query.employeeId;
      if (!employeeId) return res.status(400).json({ error: 'employeeId required' });
      try {
        const history = await db.getEmployeeCreditHistory(employeeId);
        return res.json({ success: true, history });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    // ── GET /api/salary/:employeeId (Generic fallback for single employee salary) ──
    if (path.startsWith('salary/') && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized' });
      const empId = path.replace('salary/', '');
      const record = await db.getSalaryRecord(empId, query.month || null);
      return res.json({ success: true, salary: record });
    }

    
    // ── MATERIAL SHEETS (CONSUMABLE & FIXED MATERIAL) ROUTES ────────────────────
    if (path === 'material-sheets' && method === 'GET') {
      const settings = await db.getSettings();
      const isAdmin = isPasscodeValid(adminPasscode, settings);
      let employeeId = query.employeeId || null;
      if (!isAdmin) {
        const clientEmpId = headers['x-employee-id'] || headers['X-Employee-Id'] || employeeId;
        if (!clientEmpId) return res.status(401).json({ error: 'Unauthorized: Employee ID is required.' });
        employeeId = clientEmpId;
      }
      try {
        const sheets = await db.getMaterialSheets({
          employeeId,
          materialType: query.materialType || null,
          employeeName: query.employeeName || null,
          siteName: query.siteName || null,
          search: query.search || null,
          startDate: query.startDate || null,
          endDate: query.endDate || null
        });
        return res.json({ success: true, sheets });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (path === 'material-sheets' && method === 'POST') {
      const body = await parseBody(req);
      try {
        const sheet = await db.createMaterialSheet(body);
        return res.status(201).json({ success: true, sheet });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path.match(/^material-sheets\/([^\/]+)$/) && method === 'DELETE') {
      const id = decodeURIComponent(path.split('/')[1]);
      const settings = await db.getSettings();
      const isAdmin = isPasscodeValid(adminPasscode, settings);
      const body = await parseBody(req).catch(() => ({}));
      const clientEmpId = headers['x-employee-id'] || headers['X-Employee-Id'] || query.employeeId || body.employeeId || null;
      if (!isAdmin && !clientEmpId) {
        return res.status(401).json({ error: 'Unauthorized.' });
      }
      try {
        const result = await db.deleteMaterialSheet(id, clientEmpId, isAdmin);
        return res.json(result);
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    // ── MATERIAL MANAGEMENT ROUTES ──────────────────────────────────────────────
    if (path === 'materials' && method === 'GET') {
      const employeeId = query.employeeId;
      try {
        const txs = await db.getMaterialTransactions(employeeId);
        return res.json({ success: true, transactions: txs });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (path === 'materials' && method === 'POST') {
      const body = await parseBody(req);
      try {
        const newTx = await db.addMaterialTransaction(body);
        return res.json({ success: true, transaction: newTx });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.code || 'BAD_REQUEST', message: err.message });
      }
    }

    if (path.match(/^materials\/[^\/]+\/verify$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      const id = path.split('/')[1];
      const body = await parseBody(req);
      try {
        const result = await db.verifyMaterialTransaction({
          transactionId: id,
          verifiedBy: body.verifiedBy || 'Admin 1',
          verificationComment: body.verificationComment,
          attachments: body.attachments
        });
        return res.json({ success: true, result });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    if (path.match(/^materials\/[^\/]+\/approve$/) && method === 'POST') {
      const settings = await db.getSettings();
      const body = await parseBody(req);
      const seniorPasscode = String(body.passcode || body.seniorPasscode || headers['x-senior-passcode'] || headers['X-Senior-Passcode'] || adminPasscode || '').trim();
      const validSeniorPasscode = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';
      if (!seniorPasscode || seniorPasscode !== validSeniorPasscode) {
        return res.status(403).json({ error: 'Forbidden: Only Senior Admin can approve. Passcode is invalid.' });
      }
      const id = path.split('/')[1];
      try {
        const result = await db.approveMaterialTransaction({
          transactionId: id,
          approvedBy: body.approvedBy || 'Senior Admin',
          approvalComment: body.approvalComment,
          attachments: body.attachments
        });
        return res.json({ success: true, result });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }
    
    if (path.match(/^materials\/[^\/]+\/reject$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      const id = path.split('/')[1];
      const body = await parseBody(req);
      try {
        const result = await db.rejectMaterialTransaction({
          transactionId: id,
          rejectedBy: body.rejectedBy || 'Admin',
          rejectionComment: body.rejectionComment
        });
        return res.json({ success: true, result });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    // ── Bills & Expense Management Routes ──────────────────────────────────
    if (path === 'integration/tickets/search' && method === 'POST') {
      const settings = await db.getSettings();
      const isAdmin = isPasscodeValid(adminPasscode, settings);
      const body = await parseBody(req);
      const clientEmpId = String(headers['x-employee-id'] || headers['X-Employee-Id'] || body.employeeId || '').trim();

      if (!isAdmin && !clientEmpId) {
        return res.status(401).json({
          success: false,
          code: 'UNAUTHORIZED',
          error: 'Employee ID or Admin passcode is required to search tickets.'
        });
      }

      try {
        const result = await integration.lookupAuthoritativeTickets({
          query: body.query ?? body.q ?? body.search,
          serialNo: body.serialNo ?? body.ticketNumber,
          branchName: body.branchName ?? body.siteName,
          clientName: body.clientName,
          workNature: body.workNature,
          personOfContact: body.personOfContact,
          limit: body.limit
        });

        if (!result.ok && result.status === 400) {
          return res.status(400).json({
            success: false,
            available: true,
            unavailable: false,
            code: result.code,
            error: result.error,
            tickets: []
          });
        }

        return res.status(200).json({
          success: Boolean(result.ok),
          available: !result.unavailable,
          unavailable: Boolean(result.unavailable),
          code: result.code || (result.ok ? 'OK' : 'LOOKUP_FAILED'),
          error: result.error || null,
          count: result.count || 0,
          multipleMatches: Boolean(result.multipleMatches),
          noMatch: Boolean(result.noMatch),
          tickets: Array.isArray(result.tickets) ? result.tickets : []
        });
      } catch (err) {
        return res.status(200).json({
          success: false,
          available: false,
          unavailable: true,
          code: 'TICKET_PROXY_ERROR',
          error: 'Unable to search Accounts tickets right now. You may submit your bill as Unlinked.',
          count: 0,
          multipleMatches: false,
          noMatch: false,
          tickets: []
        });
      }
    }

    if (path === 'bills/next-number' && method === 'GET') {
      try {
        const nextNum = await db.getNextBillNumber();
        return res.json({ success: true, billNumber: nextNum });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (path === 'bills' && method === 'POST') {
      const body = await parseBody(req);
      if (!body.employeeId) return res.status(400).json({ error: 'Employee ID is required.' });
      if (!body.siteName || !body.siteName.trim()) return res.status(400).json({ error: 'Site Name is required.' });

      try {
        const bill = await db.createBill({
          employeeId: body.employeeId,
          employeeName: body.employeeName,
          siteName: body.siteName,
          date: body.date,
          billDate: body.billDate,
          transportationExpense: body.transportationExpense,
          materialExpense: body.materialExpense,
          labourExpense: body.labourExpense,
          accommodationExpense: body.accommodationExpense,
          otherExpense: body.otherExpense,
          description: body.description,
          attachments: body.attachments,
          externalTicketId: body.externalTicketId,
          externalTicketSerialNo: body.externalTicketSerialNo,
          externalJobMetadataId: body.externalJobMetadataId,
          branchName: body.branchName,
          clientName: body.clientName,
          workNature: body.workNature,
          ticketSubject: body.ticketSubject,
          ticketSelectionMode: body.ticketSelectionMode,
          ticketSelectionToken: body.ticketSelectionToken
        });
        return res.json({ success: true, bill });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path === 'bills' && method === 'GET') {
      const settings = await db.getSettings();
      const isAdmin = isPasscodeValid(adminPasscode, settings);

      let employeeId = query.employeeId || null;
      if (!isAdmin) {
        const clientEmpId = headers['x-employee-id'] || employeeId;
        if (!clientEmpId) return res.status(401).json({ error: 'Unauthorized: Employee ID is required.' });
        employeeId = clientEmpId;
      }

      try {
        const lightweight = query.full !== 'true';
        const bills = await db.getBills({
          employeeId,
          status: query.status || null,
          search: query.search || null,
          startDate: query.startDate || null,
          endDate: query.endDate || null,
          lightweight
        });
        return res.json({ success: true, bills });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (path === 'admin/statement-crosscheck' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      try {
        const body = await parseBody(req);
        const allBills = await db.getBills({ lightweight: true });
        const result = await runStatementCrossCheck({
          mode: body.mode || 'STATEMENT',
          fileName: body.fileName || '',
          fileBase64: body.fileBase64 || '',
          csvText: body.csvText || '',
          entries: body.entries || [],
          dateToleranceDays: body.dateToleranceDays ?? 2,
          allBills,
        });
        return res.json({ success: true, ...result });
      } catch (err) {
        return res.status(400).json({ success: false, error: err.message || 'Statement cross-check failed' });
      }
    }

    if (path === 'bills/stats' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      try {
        const stats = await db.getBillStats();
        return res.json({ success: true, stats });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)$/) && method === 'GET') {
      const id = decodeURIComponent(path.split('/')[1]);
      try {
        const bill = await db.getBillById(id);
        if (!bill) return res.status(404).json({ error: 'Bill not found.' });

        const settings = await db.getSettings();
        const isAdmin = isPasscodeValid(adminPasscode, settings);
        if (!isAdmin) {
          const clientEmpId = headers['x-employee-id'] || query.employeeId;
          if (bill.employeeId !== clientEmpId) {
            return res.status(403).json({ error: 'Forbidden. You cannot view another employee\'s bill.' });
          }
        }
        return res.json({ success: true, bill });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/verify-category$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      const body = await parseBody(req);
      const verificationComment = body.verificationComment || body.verifiedComment || body.comment || '';
      try {
        const updated = await db.verifyBillCategory(id, {
          category: body.category,
          verifiedAmount: body.verifiedAmount,
          verificationComment,
          verifiedBy: body.verifiedBy || 'Admin'
        });
        return res.json({ success: true, bill: updated });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/reject-category$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      const body = await parseBody(req);
      const rejectionReason = body.rejectionReason || body.reason || '';
      try {
        const updated = await db.rejectBillCategory(id, {
          category: body.category,
          rejectionReason,
          reason: rejectionReason,
          rejectedBy: body.rejectedBy || 'Admin',
          stage: body.stage || 'verification'
        });
        return res.json({ success: true, bill: updated });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/approve-category$/) && method === 'POST') {
      const settings = await db.getSettings();
      const body = await parseBody(req);
      const provided = String(body.seniorPasscode || body.passcode || headers['x-senior-passcode'] || adminPasscode || '').trim();
      const validSenior = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';

      if (!provided || provided !== validSenior) {
        return res.status(401).json({ error: 'Unauthorized: Valid Senior Admin passcode required.' });
      }

      const id = decodeURIComponent(path.split('/')[1]);
      const approvalComment = body.approvalComment || body.approvedComment || body.comment || '';
      try {
        const updated = await db.approveBillCategory(id, {
          category: body.category,
          approvedAmount: body.approvedAmount,
          approvalComment,
          approvedBy: body.approvedBy || 'Senior Admin'
        });
        return res.json({ success: true, bill: updated });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/verify$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      const body = await parseBody(req);
      try {
        const updated = await db.verifyBill(id, {
          verifiedAmount: body.verifiedAmount,
          verificationComment: body.verificationComment,
          verifiedBy: body.verifiedBy || 'Admin'
        });
        return res.json({ success: true, bill: updated });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/approve$/) && method === 'POST') {
      const settings = await db.getSettings();
      const body = await parseBody(req);
      const provided = String(body.seniorPasscode || body.passcode || headers['x-senior-passcode'] || adminPasscode || '').trim();
      const validSenior = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';

      if (!provided || provided !== validSenior) {
        return res.status(401).json({ error: 'Unauthorized: Valid Senior Admin passcode required.' });
      }

      const id = decodeURIComponent(path.split('/')[1]);
      try {
        const updated = await db.approveBill(id, {
          approvedAmount: body.approvedAmount,
          approvalComment: body.approvalComment,
          approvedBy: body.approvedBy || 'Senior Admin'
        });
        return res.json({ success: true, bill: updated });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/reject$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      const body = await parseBody(req);
      try {
        const updated = await db.rejectBill(id, {
          rejectionReason: body.rejectionReason,
          rejectedBy: body.rejectedBy || 'Admin'
        });
        return res.json({ success: true, bill: updated });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path === 'bills/duplicates' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      try {
        const clusters = await db.getDuplicateClusters();
        return res.json({ success: true, count: clusters.length, clusters });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/duplicate-check$/) && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      try {
        const result = await db.verifyBillDuplicates(id);
        return res.json({ success: true, ...result });
      } catch (err) {
        return res.status(err.status || 500).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/reject-duplicate$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      const body = await parseBody(req);
      const { matchedBillNumber, branch, amount, reason, rejectedBy } = body;
      const defaultReason = (reason && reason.trim()) ? reason.trim() : `Duplicate bill submission matching ${matchedBillNumber || 'existing bill'}${branch ? ` (Branch: ${branch})` : ''}${amount ? ` (Amount: Rs. ${Number(amount).toLocaleString()})` : ''}`;
      try {
        const updated = await db.rejectBill(id, {
          rejectionReason: defaultReason,
          rejectedBy: rejectedBy || 'Admin'
        });
        return res.json({ success: true, bill: updated, message: 'Bill rejected as duplicate.' });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/override-duplicate$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      const body = await parseBody(req);
      const { note, verifiedBy } = body;
      try {
        const updated = await db.overrideBillDuplicate(id, {
          overrideBy: verifiedBy || 'Admin',
          note: note || 'Admin verified bill is legitimate and not a duplicate.'
        });
        return res.json({ success: true, bill: updated, message: 'Bill marked as verified legitimate (not duplicate).' });
      } catch (err) {
        return res.status(err.status || 400).json({ error: err.message });
      }
    }

    if (path === 'bills/retry-failed-syncs' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const body = await parseBody(req).catch(() => ({}));
      try {
        const includePending = body?.includePending !== false;
        const summary = await db.retryAllFailedBillSyncs({ includePending });
        return res.json({ success: true, ...summary });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    if (path === 'integration/health' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      try {
        const health = await db.getIntegrationSyncHealth();
        return res.json({ success: true, health });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/link-ticket$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      const body = await parseBody(req);
      try {
        const result = await db.linkBillToAccountsTicket(id, {
          ticketId: body.ticketId ?? body.externalTicketId,
          serialNo: body.serialNo ?? body.externalTicketSerialNo,
          jobMetadataId: body.jobMetadataId ?? body.externalJobMetadataId,
          branchName: body.branchName,
          clientName: body.clientName,
          workNature: body.workNature,
          subject: body.subject ?? body.ticketSubject,
          ticketSelectionToken: body.ticketSelectionToken,
          linkedBy: body.linkedBy || 'Admin'
        });
        return res.json({
          success: true,
          bill: result.bill,
          syncResult: result.syncResult
        });
      } catch (err) {
        return res.status(err.status || 400).json({ success: false, error: err.message });
      }
    }

    if (path === 'integration/bills/status-update' && method === 'POST') {
      const rawBody = await readRawBody(req);
      const verification = integration.verifySignedRequest({
        method: 'POST',
        path: req.url,
        headers,
        rawBody
      });

      if (!verification.valid) {
        return res.status(verification.status || 401).json({
          success: false,
          code: verification.code,
          error: verification.error
        });
      }

      if (verification.isDuplicateReplay && verification.cachedResult) {
        return res.status(200).json({ ...verification.cachedResult, idempotentReplay: true });
      }

      let parsedBody = {};
      try {
        parsedBody = rawBody && rawBody.trim() ? JSON.parse(rawBody) : {};
      } catch {
        return res.status(400).json({ success: false, code: 'INVALID_JSON', error: 'Invalid JSON body.' });
      }

      try {
        const result = await db.applyAccountsStatusUpdate(parsedBody);
        const responseBody = {
          success: true,
          applied: result.applied,
          conflictIgnored: Boolean(result.conflictIgnored),
          idempotent: Boolean(result.idempotent),
          billId: result.bill.id,
          billNumber: result.bill.billNumber,
          status: result.bill.status,
          accountsApprovalStatus: result.bill.accountsApprovalStatus,
          totalVerifiedAmount: result.bill.totalVerifiedAmount,
          totalApprovedAmount: result.bill.totalApprovedAmount
        };
        integration.storeIdempotencyResult(verification.idempotencyKey, responseBody);
        return res.status(200).json(responseBody);
      } catch (err) {
        return res.status(err.status || 500).json({ success: false, error: err.message });
      }
    }

    if (path.match(/^bills\/([^\/]+)\/sync-accounts$/) && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const id = decodeURIComponent(path.split('/')[1]);
      try {
        const result = await db.syncBillToAccounts(id);
        if (result.skipped) {
          return res.status(400).json({
            success: false,
            code: 'BILL_UNLINKED',
            error: result.syncResult.error,
            bill: result.bill
          });
        }
        return res.json({
          success: result.ok,
          bill: result.bill,
          syncResult: result.syncResult
        });
      } catch (err) {
        return res.status(err.status || 500).json({ success: false, error: err.message });
      }
    }

    if (path.startsWith('integration/bill-management')) {
      const rawBody = method === 'POST' ? await readRawBody(req) : '';
      const handled = await billManagementIntegration.handleBillManagementRoute({
        method,
        path,
        url: req.url,
        query,
        headers,
        rawBody
      });
      if (handled) {
        return res.status(handled.status).json(handled.body);
      }
    }

    if (path.startsWith('integration/hr')) {
      const rawBody = method === 'POST' ? await readRawBody(req) : '';
      const handled = await hrIntegration.handleHrIntegrationRoute({
        method,
        path,
        url: req.url,
        query,
        headers,
        rawBody
      });
      if (handled) {
        return res.status(handled.status).json(handled.body);
      }
    }

    if (path === 'integration/bills/approved' && method === 'GET') {
      const verification = integration.verifySignedRequest({
        method: 'GET',
        path: req.url,
        headers,
        rawBody: '',
        recordIdempotency: false
      });

      if (!verification.valid) {
        return res.status(verification.status || 401).json({
          success: false,
          code: verification.code,
          error: verification.error
        });
      }

      try {
        const result = await db.getApprovedBillsForIntegration({
          status: query.status || 'ALL_APPROVED',
          employeeId: query.employeeId || null,
          search: query.search || null,
          startDate: query.startDate || null,
          endDate: query.endDate || null
        });
        return res.status(200).json({
          success: true,
          ...result
        });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message || 'Failed to fetch approved bills.' });
      }
    }

    if (path.match(/^integration\/bills\/([^\/]+)$/) && method === 'GET') {
      const verification = integration.verifySignedRequest({
        method: 'GET',
        path: req.url,
        headers,
        rawBody: '',
        recordIdempotency: false
      });

      if (!verification.valid) {
        return res.status(verification.status || 401).json({
          success: false,
          code: verification.code,
          error: verification.error
        });
      }

      const billId = decodeURIComponent(path.split('/')[2]);
      try {
        const result = await db.getApprovedBillByIdForIntegration(billId);
        if (!result.found) {
          return res.status(result.status || 404).json({
            success: false,
            error: result.error
          });
        }
        return res.status(200).json({
          success: true,
          bill: result.bill
        });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message || 'Failed to fetch approved bill details.' });
      }
    }

    if (path.match(/^integration\/bills\/([^\/]+)\/attachments\/(\d+)$/) && method === 'GET') {
      const verification = integration.verifySignedRequest({
        method: 'GET',
        path: req.url,
        headers,
        rawBody: ''
      });

      if (!verification.valid) {
        return res.status(verification.status || 401).json({
          success: false,
          code: verification.code,
          error: verification.error
        });
      }

      const parts = path.split('/');
      const billId = decodeURIComponent(parts[2]);
      const attIndex = Number(parts[4]);
      const decoded = await db.getBillAttachmentForIntegration(billId, attIndex);
      if (!decoded.valid) {
        return res.status(decoded.status || 404).json({
          success: false,
          error: decoded.error
        });
      }

      res.setHeader('Content-Type', decoded.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${decoded.fileName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      return res.send(decoded.buffer);
    }

    // ── DAILY ATTENDANCE & BILLS WHATSAPP SUMMARY ────────────────────────────────

    // GET /api/daily-summary
    if (path === 'daily-summary' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      try {
        const targetDate = query.date || null;
        const summary = await db.generateDailyAttendanceSummary(targetDate);
        return res.json({ success: true, summary });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    // POST /api/daily-summary/send
    if (path === 'daily-summary/send' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const body = await parseBody(req);
      const { date, isTest, provider, gatewayUrl, groupId, phoneNumber, apiKey } = body || {};
      try {
        const result = await db.dispatchDailyWhatsAppSummary(date, {
          isTest: Boolean(isTest),
          provider,
          gatewayUrl,
          groupId,
          phoneNumber,
          apiKey,
          isAutomated: false
        });
        return res.json(result);
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    // GET /api/settings/whatsapp
    if (path === 'settings/whatsapp' && method === 'GET') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      try {
        const waSettings = await db.getWhatsAppSettings();
        const logs = await db.getWhatsAppDispatchLogs();
        return res.json({ success: true, settings: waSettings, logs });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    // POST /api/settings/whatsapp
    if (path === 'settings/whatsapp' && method === 'POST') {
      const settings = await db.getSettings();
      if (!isPasscodeValid(adminPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Admin Passcode Required' });
      }
      const body = await parseBody(req);
      try {
        const updated = await db.updateWhatsAppSettings(body);
        return res.json({ success: true, settings: updated });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    // GET /api/cron/daily-summary
    if (path === 'cron/daily-summary' && method === 'GET') {
      try {
        const authHeader = headers['authorization'] || '';
        const cronSecret = process.env.CRON_SECRET;
        if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
          const settings = await db.getSettings();
          const clientPasscode = (query.passcode || authHeader.replace(/^Bearer\s+/i, '')).trim();
          if (!isPasscodeValid(clientPasscode, settings)) {
            return res.status(401).json({ error: 'Unauthorized: Cron Secret or Admin Passcode required' });
          }
        }
        const result = await db.dispatchDailyWhatsAppSummary(null, { isAutomated: true });
        return res.json({ success: true, timestamp: new Date().toISOString(), result });
      } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
      }
    }

    // ── 404 fallback ──────────────────────────────────────────────────────────
    return res.status(404).json({ error: `Unknown route: ${method} /api/${path}` });


  } catch (e) {
    console.error('API error:', e);
    return res.status(500).json({ error: e.message });
  }
};
