const express = require('express');
const cors = require('cors');
const path = require('path');
const os = require('os');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '.env.local') });
require('dotenv').config();

const db = require('./db');
const integration = require('./integration-client');
const billManagementIntegration = require('./bill-management-integration');
const hrIntegration = require('./hr-integration');
const { runStatementCrossCheck } = require('./statement-crosscheck');

// Initialize Supabase client only if credentials exist
let supabase = null;
if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
  const { createClient } = require('@supabase/supabase-js');
  supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
}

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({
  limit: '50mb',
  verify: (req, _res, buf) => {
    if (buf && buf.length) {
      req.rawBody = buf.toString('utf8');
    }
  }
}));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Serve frontend static assets from public folder
app.use(express.static(path.join(__dirname, 'public')));

// Late tracker + first-time documents verification (shared with api/index.js)
const features = require('./features');
app.use('/api', async (req, res, next) => {
  try {
    const p = req.path.replace(/^\/+|\/+$/g, '');
    if (p === 'attendance/clock-in' && req.method === 'POST') {
      const blocked = await features.onboardingGate(req.body && req.body.employeeId);
      if (blocked) return res.status(403).json(blocked);
      return next();
    }
    if (p === 'bills' && req.method === 'POST') {
      const dup = await features.billDuplicateGate(req.body);
      if (dup) return res.status(dup.status).json(dup.body);
      return next();
    }
    if (!/^(late-tracker|onboarding\/|bills\/duplicate-requests|salary\/set-adjustment|salary\/import-sheet)/.test(p)) return next();
    const out = await features.handle({
      path: p, method: req.method, body: req.body, query: req.query,
      passcode: req.headers['x-admin-passcode'] || req.query.passcode || ''
    });
    if (!out) return next();
    return res.status(out.status).json(out.body);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

// Helper to validate admin passcode strictly
function isPasscodeValid(passcode, settings) {
  const clean = String(passcode || '').trim();
  if (!clean) return false;
  const target = (settings && settings.adminPasscode && String(settings.adminPasscode).trim()) || '1280';
  const senior = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';
  if (clean === target || clean === senior) return true;
  return false;
}

// Helper to check admin password
const checkAdminAuth = async (req, res, next) => {
  const passcode = (req.headers['x-admin-passcode'] || req.headers['x-senior-passcode'] || req.query.passcode || req.query.adminPasscode || (req.body && req.body.adminPasscode) || '').trim();
  if (!passcode) {
    return res.status(401).json({ error: 'Unauthorized. Admin passcode required.' });
  }
  const settings = await db.getSettings();
  if (isPasscodeValid(passcode, settings)) {
    return next();
  }
  return res.status(401).json({ error: 'Unauthorized. Invalid admin passcode.' });
};

// Migration: ensure all employees have a token (now handled by Supabase)
// Tokens are generated at employee creation time in db.js

// --- API Endpoints ---

// Get active office name
app.get('/api/settings', async (req, res) => {
  const settings = await db.getSettings();
  res.json({ officeName: settings.officeName });
});

// Verify admin passcode
app.post('/api/settings/verify', async (req, res) => {
  const { passcode } = req.body;
  const clean = String(passcode || '').trim();
  if (!clean) {
    return res.status(401).json({ success: false, error: 'Passcode is required.' });
  }
  const settings = await db.getSettings();
  if (isPasscodeValid(clean, settings)) {
    return res.json({ success: true, message: 'Passcode verified.' });
  }
  return res.status(401).json({ success: false, error: 'Incorrect passcode.' });
});

// Update office settings
app.post('/api/settings/update', checkAdminAuth, async (req, res) => {
  const { officeName, adminPasscode, seniorAdminPasscode } = req.body;
  const updateData = {};
  if (officeName && String(officeName).trim()) updateData.officeName = String(officeName).trim();
  if (adminPasscode && String(adminPasscode).trim()) updateData.adminPasscode = String(adminPasscode).trim();
  if (seniorAdminPasscode && String(seniorAdminPasscode).trim()) updateData.seniorAdminPasscode = String(seniorAdminPasscode).trim();

  const updated = await db.updateSettings(updateData);
  res.json({ success: true, settings: { officeName: updated.officeName, adminPasscode: updated.adminPasscode } });
});

// Generate permanent admin token
app.post('/api/settings/generate-admin-token', checkAdminAuth, async (req, res) => {
  try {
    const token = await db.generateAdminToken();
    res.json({ success: true, token });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get all employees
app.get('/api/employees', async (req, res) => {
  try {
    const employees = await db.getEmployees();
    res.json(employees);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create new employee (admin only)
app.post('/api/employees', checkAdminAuth, async (req, res) => {
  const { name, role } = req.body;
  if (!name || name.trim() === '') {
    return res.status(400).json({ error: 'Employee name is required.' });
  }
  try {
    const employee = await db.addEmployee(name, role);
    res.status(201).json(employee);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get employee by share token (public)
app.get('/api/employees/token/:token', async (req, res) => {
  const { token } = req.params;
  try {
    const employee = await db.getEmployeeByToken(token);
    if (employee) {
      res.json({ success: true, employee });
    } else {
      res.status(404).json({ success: false, error: 'Invalid token' });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Generate a permanent share token for an employee (admin only)
app.post('/api/employees/:id/generate-token', checkAdminAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const employees = await db.getEmployees();
    const employee = employees.find(e => e.id === id);
    if (!employee) {
      return res.status(404).json({ success: false, error: 'Employee not found' });
    }

    // If employee has no valid token, generate one
    if (!employee.token || employee.token.length !== 8) {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
      let token = '';
      for (let i = 0; i < 8; i++) token += chars.charAt(Math.floor(Math.random() * chars.length));
      employee.token = token;
      // Update using db module (handles both Supabase and local)
      await db.updateEmployeeToken(id, token);
    }

    const link = `${req.protocol}://${req.get('host')}/?mode=employee&token=${employee.token}`;
    res.json({ success: true, link });
  } catch (err) {
    console.error('Token generation error:', err);
    // Return existing employee link anyway
    const employees = await db.getEmployees();
    const employee = employees.find(e => e.id === id);
    if (employee && employee.token) {
      const link = `${req.protocol}://${req.get('host')}/?mode=employee&token=${employee.token}`;
      res.json({ success: true, link });
    } else {
      res.status(500).json({ success: false, error: err.message });
    }
  }
});

// Reset employee token (admin only)
app.post('/api/employees/:id/reset-token', checkAdminAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const result = await db.resetEmployeeToken(id);
    const origin = `${req.protocol}://${req.get('host')}`;
    const link = `${origin}/?mode=employee&token=${result.token}`;
    res.json({ success: true, link, token: result.token });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Delete employee (admin only)
app.delete('/api/employees/:id', checkAdminAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const success = await db.deleteEmployee(id);
    if (success) {
      res.json({ success: true, message: 'Employee deleted.' });
    } else {
      res.status(404).json({ error: 'Employee not found.' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Verify employee PIN
app.post('/api/employees/verify-pin', async (req, res) => {
  const { employeeId, pin } = req.body;
  if (!employeeId || !pin) {
    return res.status(400).json({ success: false, error: 'Employee ID and PIN are required.' });
  }
  try {
    const verified = await db.verifyEmployeePin(employeeId, pin);
    if (verified) {
      res.json({ success: true, message: 'PIN verified.' });
    } else {
      res.status(401).json({ success: false, error: 'Incorrect PIN.' });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Update employee PIN (admin option)
app.post('/api/employees/:id/pin', checkAdminAuth, async (req, res) => {
  const { id } = req.params;
  const { pin } = req.body;
  try {
    const employee = await db.updateEmployeePin(id, pin);
    res.json({ success: true, message: 'Employee PIN updated.', employee: { id: employee.id, name: employee.name } });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Update employee PIN (employee self-update)
app.post('/api/employees/update-pin', async (req, res) => {
  const { employeeId, oldPin, newPin } = req.body;
  if (!employeeId || !oldPin || !newPin) {
    return res.status(400).json({ error: 'Employee ID, current PIN, and new PIN are required.' });
  }
  try {
    const verified = await db.verifyEmployeePin(employeeId, oldPin);
    if (!verified) {
      return res.status(401).json({ error: 'Incorrect current PIN.' });
    }
    await db.updateEmployeePin(employeeId, newPin);
    res.json({ success: true, message: 'PIN updated successfully.' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Get stats summary (can be public or auth depending on privacy, we allow it for dashboard tiles)
app.get('/api/stats', async (req, res) => {
  try {
    const stats = await db.getDashboardStats();
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get attendance logs (admin check)
app.get('/api/attendance', checkAdminAuth, async (req, res) => {
  const { date } = req.query;
  try {
    const attendance = await db.getAttendance(date);
    res.json(attendance);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get daily attendance status of a single employee
app.get('/api/attendance/status/:employeeId', async (req, res) => {
  const { employeeId } = req.params;
  try {
    const status = await db.getTodayAttendanceForEmployee(employeeId);
    res.json({ activeRecord: status });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get monthly attendance summary across all staff with optional tenure date range filter
app.get('/api/attendance/monthly-summary', async (req, res) => {
  const { month, startDate, endDate } = req.query;
  db.autoCompleteOldAttendance().catch(e => console.warn('autoCompleteOldAttendance error:', e.message));
  try {
    const summary = await db.getMonthlySummary(month || null, startDate || null, endDate || null);
    res.json({ success: true, ...summary });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get detailed individual attendance history by employee ID or full name with tenure filter
app.get('/api/attendance/individual', async (req, res) => {
  const { employeeId, employeeName, startDate, endDate, month } = req.query;
  try {
    const data = await db.getIndividualAttendance({ employeeId, employeeName, startDate, endDate, month });
    res.json({ success: true, ...data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Resolve unclocked-out attendance record (admin action)
app.post('/api/attendance/resolve', checkAdminAuth, async (req, res) => {
  const { attendanceId, clockOutTime, performanceNotes, expenseAmount } = req.body;
  if (!attendanceId) return res.status(400).json({ error: 'attendanceId required' });
  try {
    const record = await db.resolveUnclockedOutAttendance(attendanceId, clockOutTime, performanceNotes, expenseAmount);
    res.json({ success: true, record });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Clock In
app.post('/api/attendance/clock-in', async (req, res) => {
  const { employeeId, location } = req.body;
  if (!employeeId) {
    return res.status(400).json({ error: 'Employee ID is required.' });
  }
  if (!location || typeof location.latitude !== 'number' || typeof location.longitude !== 'number') {
    return res.status(400).json({ success: false, error: 'Please turn on location first' });
  }
  try {
    const result = await db.clockIn(employeeId, location);
    res.json({
      success: true,
      message: result.lateWarning || 'Clocked in successfully!',
      isLate: Boolean(result.isLate),
      lateMinutes: result.lateMinutes || 0,
      monthLateCount: result.monthLateCount || 0,
      lateWarning: result.lateWarning || null,
      data: result
    });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Clock Out
app.post('/api/attendance/clock-out', async (req, res) => {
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
  } = req.body;
  if (!employeeId) {
    return res.status(400).json({ error: 'Employee ID is required.' });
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
    res.json({ success: true, message: 'Clocked out successfully!', data: result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// --- Work & Payment Records ---

app.get('/api/work-records', async (req, res) => {
  const { employeeId, month, startDate, endDate, employeeName, siteName, search } = req.query;
  try {
    const records = await db.getWorkRecords(employeeId || null, month || null, {
      startDate: startDate || null,
      endDate: endDate || null,
      employeeName: employeeName || null,
      siteName: siteName || null,
      search: search || null
    });
    res.json(records);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/work-records/profile', async (req, res) => {
  const { employeeId, month } = req.query;
  if (!employeeId || !month) {
    return res.status(400).json({ error: 'employeeId and month are required.' });
  }
  try {
    const profile = await db.getWorkProfile(employeeId, month);
    res.json(profile);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/work-records/profile', async (req, res) => {
  const { employeeId, month, fatherName } = req.body;
  if (!employeeId || !month) {
    return res.status(400).json({ error: 'employeeId and month are required.' });
  }
  try {
    const profile = await db.saveWorkProfile(employeeId, month, fatherName);
    res.json({ success: true, profile });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/work-records', async (req, res) => {
  const { employeeId, month, date, performedWork, workDescriptions } = req.body;
  const resolvedMonth = month || (date ? String(date).substring(0, 7) : '');
  const resolvedWork = (performedWork !== undefined && performedWork !== null && String(performedWork).trim())
    ? String(performedWork).trim()
    : (workDescriptions ? String(workDescriptions).trim() : '');
  if (!employeeId || !resolvedMonth || !date) {
    return res.status(400).json({ error: 'employeeId, month, and date are required.' });
  }
  if (!resolvedWork) {
    return res.status(400).json({ error: 'Work description is required.' });
  }
  try {
    const record = await db.addWorkRecord({
      ...req.body,
      month: resolvedMonth,
      performedWork: resolvedWork
    });
    res.status(201).json({ success: true, record });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/work-records/:id', async (req, res) => {
  const { id } = req.params;
  const { employeeId, ...updates } = req.body;
  if (!employeeId) {
    return res.status(400).json({ error: 'employeeId is required.' });
  }
  try {
    const record = await db.updateWorkRecord(id, employeeId, updates);
    res.json({ success: true, record });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/work-records/:id', async (req, res) => {
  const { id } = req.params;
  const { employeeId } = req.query;
  if (!employeeId) {
    return res.status(400).json({ error: 'employeeId is required.' });
  }
  try {
    const success = await db.deleteWorkRecord(id, employeeId);
    if (success) {
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Record not found.' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Form Submissions ---

// Get form submissions (public endpoint for employee to see their own)
app.get('/api/forms', async (req, res) => {
  const { employeeId, type } = req.query;
  try {
    const submissions = await db.getFormSubmissions(employeeId || null, type || null);
    res.json(submissions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single form submission
app.get('/api/forms/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const submission = await db.getFormSubmission(id);
    if (submission) {
      res.json({ success: true, submission });
    } else {
      res.status(404).json({ success: false, error: 'Form submission not found' });
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Create new form submission (employee submits)
app.post('/api/forms', async (req, res) => {
  const { employeeId, employeeName, formType, formData } = req.body;
  if (!employeeId || !formType || !formData) {
    return res.status(400).json({ error: 'Employee ID, form type, and form data are required.' });
  }
  try {
    const submission = await db.saveFormSubmission(employeeId, employeeName, formType, formData);
    res.status(201).json({ success: true, submission });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update form submission (employee can update their own)
app.put('/api/forms/:id', async (req, res) => {
  const { id } = req.params;
  const { employeeId, ...updates } = req.body;
  if (!employeeId) {
    return res.status(400).json({ error: 'Employee ID is required.' });
  }
  try {
    const submission = await db.updateFormSubmission(id, employeeId, updates);
    res.json({ success: true, submission });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Approve form submission (admin only)
app.post('/api/forms/:id/approve', checkAdminAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const submission = await db.approveLeaveApplication(id);
    res.json({ success: true, submission });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Reject form submission (admin only)
app.post('/api/forms/:id/reject', checkAdminAuth, async (req, res) => {
  const { id } = req.params;
  try {
    const submission = await db.rejectLeaveApplication(id);
    res.json({ success: true, submission });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete form submission (employee can delete their own)
app.delete('/api/forms/:id', async (req, res) => {
  const { id } = req.params;
  const { employeeId } = req.body;
  if (!employeeId) {
    return res.status(400).json({ error: 'Employee ID is required.' });
  }
  try {
    const success = await db.deleteFormSubmission(id, employeeId);
    if (success) {
      res.json({ success: true });
    } else {
      res.status(404).json({ error: 'Record not found.' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Comments API ---
app.get('/api/comments', async (req, res) => {
  try {
    const comments = await db.getComments(req.query.employeeId || null);
    res.json({ comments: Array.isArray(comments) ? comments : [] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/comments', async (req, res) => {
  const { employeeId, employeeName, sender, senderName, message } = req.body;
  if (!employeeId || !message) {
    return res.status(400).json({ error: 'employeeId and message required' });
  }
  try {
    const comment = await db.addComment({ employeeId, employeeName, sender, senderName, message });
    res.status(201).json({ success: true, comment });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/comments/:id', checkAdminAuth, async (req, res) => {
  try {
    const success = await db.deleteComment(req.params.id);
    res.json({ success });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/comments/unread — unread admin messages for an employee
app.get('/api/comments/unread', async (req, res) => {
  try {
    const empId = req.query.employeeId;
    if (!empId) return res.status(400).json({ error: 'employeeId required' });
    const result = await db.getUnreadAdminMessages(empId);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/comments/mark-read — mark all admin messages as read for an employee
app.post('/api/comments/mark-read', async (req, res) => {
  try {
    const { employeeId } = req.body;
    if (!employeeId) return res.status(400).json({ error: 'employeeId required' });
    await db.markMessagesRead(employeeId);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});




// ─── Salary Routes ─────────────────────────────────────────────────────────

// GET /api/salary/finalized-report?month=YYYY-MM — unified calculation for UI & PDF
app.get('/api/salary/finalized-report', checkAdminAuth, async (req, res) => {
  try {
    const report = await db.getFinalizedSalaryReport(req.query.month || null);
    res.json({ success: true, report });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/salary?month=YYYY-MM — list all salary records for a month
app.get('/api/salary', checkAdminAuth, async (req, res) => {
  try {
    const records = await db.getAllSalaries(req.query.month || null);
    res.json({ success: true, salaries: records });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/set-basic
app.post('/api/salary/set-basic', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId, month, basicSalary } = req.body;
    if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
    const rec = await db.setSalaryBasic(employeeId, month, basicSalary || 0);
    res.json({ success: true, salary: rec });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/generate
app.post('/api/salary/generate', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId, month } = req.body;
    if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
    const rec = await db.generateSalary(employeeId, month);
    res.json({ success: true, salary: rec });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/set-present-days
app.post('/api/salary/set-present-days', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId, month, presentDays, editedBy } = req.body;
    if (!employeeId || !month || presentDays === undefined) {
      return res.status(400).json({ error: 'employeeId, month and presentDays required' });
    }
    const result = await db.setManualPresentDays(employeeId, month, presentDays, editedBy || 'Admin');
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/reset-present-days
app.post('/api/salary/reset-present-days', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId, month } = req.body;
    if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
    const result = await db.resetManualPresentDays(employeeId, month);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/set-sunday-bonus
app.post('/api/salary/set-sunday-bonus', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId, month, sundayBonus, editedBy } = req.body;
    if (!employeeId || !month || sundayBonus === undefined) {
      return res.status(400).json({ error: 'employeeId, month and sundayBonus required' });
    }
    const result = await db.setManualSundayBonus(employeeId, month, sundayBonus, editedBy || 'Admin');
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/reset-sunday-bonus
app.post('/api/salary/reset-sunday-bonus', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId, month } = req.body;
    if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
    const result = await db.resetManualSundayBonus(employeeId, month);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/archive-employee
app.post('/api/salary/archive-employee', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId } = req.body;
    if (!employeeId) return res.status(400).json({ error: 'employeeId required' });
    await db.deleteEmployee(employeeId);
    res.json({ success: true, employeeId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Accounts PDF Verification API Routes ─────────────────────────────────────

// GET /api/salary/accounts-pdf?month=YYYY-MM
app.get('/api/salary/accounts-pdf', checkAdminAuth, async (req, res) => {
  try {
    const month = req.query.month;
    const accountsPdf = await db.getAccountsPdf(month);
    res.json({ success: true, accountsPdf });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/accounts-pdf/upload
app.post('/api/salary/accounts-pdf/upload', checkAdminAuth, async (req, res) => {
  try {
    const { month, fileName, pdfBase64, extractedText, replace, pdfId } = req.body;
    const pdfInput = extractedText || pdfBase64;
    if (!month || !pdfInput) {
      return res.status(400).json({ success: false, error: 'month and PDF data or extracted text are required', code: 'MISSING_FIELDS' });
    }
    console.log(`[Server PDF Upload] Month: ${month}, File: ${fileName || 'accounts.pdf'}, Type: ${extractedText ? 'ExtractedText' : 'Base64'}`);
    const accountsPdf = await db.saveAccountsPdf(month, fileName || 'accounts.pdf', pdfInput, 'Admin', Boolean(replace), pdfId);
    res.json({ success: true, accountsPdf });
  } catch (err) {
    console.error('[Server PDF Upload Error]:', err.stack || err.message || err);
    const isClientError = /invalid|required|corrupt|encrypted|password|format/i.test(err.message);
    res.status(isClientError ? 422 : 500).json({
      success: false,
      error: err.message || 'An error occurred processing the PDF upload',
      code: isClientError ? 'PDF_PARSE_ERROR' : 'INTERNAL_SERVER_ERROR'
    });
  }
});

// POST /api/salary/accounts-pdf/reverify
app.post('/api/salary/accounts-pdf/reverify', checkAdminAuth, async (req, res) => {
  try {
    const { month } = req.body;
    if (!month) return res.status(400).json({ success: false, error: 'month required' });
    const accountsPdf = await db.reverifyAccountsPdf(month);
    res.json({ success: true, accountsPdf });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/salary/accounts-pdf/map-employee
app.post('/api/salary/accounts-pdf/map-employee', checkAdminAuth, async (req, res) => {
  try {
    const { month, extractedName, targetEmployeeId } = req.body;
    if (!month || !extractedName) return res.status(400).json({ success: false, error: 'month and extractedName required' });
    const accountsPdf = await db.mapAccountsPdfEmployee(month, extractedName, targetEmployeeId);
    res.json({ success: true, accountsPdf });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/salary/accounts-pdf/file
app.delete('/api/salary/accounts-pdf/file', checkAdminAuth, async (req, res) => {
  try {
    const month = req.query.month || req.body.month;
    const pdfId = req.query.pdfId || req.body.pdfId;
    if (!month || !pdfId) return res.status(400).json({ success: false, error: 'month and pdfId required' });
    const accountsPdf = await db.deleteAccountsPdfFile(month, pdfId, 'Admin');
    res.json({ success: true, accountsPdf });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/salary/accounts-pdf
app.delete('/api/salary/accounts-pdf', checkAdminAuth, async (req, res) => {
  try {
    const month = req.query.month || req.body.month;
    if (!month) return res.status(400).json({ success: false, error: 'month required' });
    await db.deleteAccountsPdf(month, 'Admin');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/salary/accounts-pdf/file-data?month=YYYY-MM&pdfId=...
app.get('/api/salary/accounts-pdf/file-data', checkAdminAuth, async (req, res) => {
  try {
    const { month, pdfId } = req.query;
    const pdfBase64 = await db.getAccountsPdfData(month, pdfId);
    if (!pdfBase64) return res.status(404).json({ success: false, error: 'No PDF data found' });
    res.json({ success: true, pdfData: pdfBase64 });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/salary/accounts-pdf/view?month=YYYY-MM&pdfId=...
app.get('/api/salary/accounts-pdf/view', checkAdminAuth, async (req, res) => {
  try {
    const { month, pdfId } = req.query;
    const pdfBase64 = await db.getAccountsPdfData(month, pdfId);
    if (!pdfBase64) {
      return res.status(404).send('No PDF found for this month');
    }
    const pdfBuffer = Buffer.from(pdfBase64, 'base64');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="accounts_${month || 'statement'}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).send('Error loading PDF: ' + err.message);
  }
});

// GET /api/salary/employee-expenses-detail?employeeId=...&month=YYYY-MM
app.get('/api/salary/employee-expenses-detail', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId, month } = req.query;
    if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
    const map = await db.getAppExpensesMap(month);
    const data = map[employeeId] || { totalExpense: 0, entries: [] };
    res.json({ success: true, details: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/approve
app.post('/api/salary/approve', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId, employeeName, salaryMonth, month, bankTotal, applicationTotal, difference, approvedAmount, notes, verificationRecordId, adminUser } = req.body;
    const approval = await db.approveSalary({
      employeeId,
      employeeName,
      salaryMonth: salaryMonth || month,
      bankTotal,
      applicationTotal,
      difference,
      approvedAmount,
      notes,
      verificationRecordId,
      adminUser: adminUser || 'Admin'
    });
    res.json({ success: true, approval });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/salary/approvals?month=YYYY-MM
app.get('/api/salary/approvals', checkAdminAuth, async (req, res) => {
  try {
    const month = req.query.month;
    const approvals = await db.getSalaryApprovals(month);
    res.json({ success: true, approvals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/salary/approve
app.delete('/api/salary/approve', checkAdminAuth, async (req, res) => {
  try {
    const employeeId = req.query.employeeId || req.body.employeeId;
    const month = req.query.month || req.body.month || req.body.salaryMonth;
    const reason = req.query.reason || req.body.reason || '';
    if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
    await db.revokeSalaryApproval(employeeId, month, reason, 'Admin');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Expense Verification & Senior Admin Approval Routes ─────────────────────

// GET /api/salary/expense-verifications?month=YYYY-MM
app.get('/api/salary/expense-verifications', checkAdminAuth, async (req, res) => {
  try {
    const list = await db.getExpenseVerifications(req.query.month);
    res.json({ success: true, verifications: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/salary/expense/verify (Admin 1 verification)
app.post('/api/salary/expense/verify', async (req, res) => {
  try {
    const { employeeId, employeeName, salaryMonth, month, claimedAmount, verifiedAmount, verifiedBy, notes, passcode } = req.body;
    const settings = await db.getSettings();
    const provided = String(passcode || req.headers['x-admin-passcode'] || '').trim();
    if (!isPasscodeValid(provided, settings)) {
      return res.status(401).json({ error: 'Unauthorized: Valid Admin passcode required' });
    }

    const verification = await db.verifyExpense({
      employeeId,
      employeeName,
      salaryMonth: salaryMonth || month,
      claimedAmount,
      verifiedAmount,
      verifiedBy: verifiedBy || 'Admin 1',
      notes
    });
    res.json({ success: true, verification });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/salary/expense/reject (Admin rejection)
app.post('/api/salary/expense/reject', async (req, res) => {
  try {
    const { employeeId, employeeName, salaryMonth, month, rejectionReason, reason, rejectedBy, notes, passcode } = req.body;
    const settings = await db.getSettings();
    const provided = String(passcode || req.headers['x-admin-passcode'] || '').trim();
    if (!isPasscodeValid(provided, settings)) {
      return res.status(401).json({ error: 'Unauthorized: Valid Admin passcode required' });
    }

    const verification = await db.rejectExpense({
      employeeId,
      employeeName,
      salaryMonth: salaryMonth || month,
      rejectionReason: rejectionReason || reason || notes || '',
      rejectedBy: rejectedBy || 'Admin 1',
      notes: notes || rejectionReason || reason || ''
    });
    res.json({ success: true, verification });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/salary/expense/approve (Senior Admin approval)
app.post('/api/salary/expense/approve', async (req, res) => {
  try {
    const { employeeId, employeeName, salaryMonth, month, claimedAmount, approvedAmount, notes, passcode, seniorPasscode } = req.body;
    const settings = await db.getSettings();
    const provided = passcode || seniorPasscode || req.headers['x-senior-passcode'] || req.headers['x-admin-passcode'];
    const validSenior = settings.seniorAdminPasscode || '9999';

    if (provided !== validSenior) {
      return res.status(403).json({ error: 'Forbidden: Only Senior Admin can approve expenses. Passcode is invalid.' });
    }

    const approval = await db.approveExpense({
      employeeId,
      employeeName,
      salaryMonth: salaryMonth || month,
      claimedAmount,
      approvedAmount,
      approvedBy: req.body.approvedBy || 'Senior Admin',
      notes
    });
    res.json({ success: true, approval });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// DELETE /api/salary/expense/verify
app.delete('/api/salary/expense/verify', checkAdminAuth, async (req, res) => {
  try {
    const employeeId = req.query.employeeId || req.body.employeeId;
    const month = req.query.month || req.body.month || req.body.salaryMonth;
    const reason = req.query.reason || req.body.reason || '';
    if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
    await db.revokeExpenseVerification(employeeId, month, reason, 'Admin 1');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/salary/expense/approve
app.delete('/api/salary/expense/approve', async (req, res) => {
  try {
    const settings = await db.getSettings();
    const seniorPasscode = req.body.passcode || req.headers['x-senior-passcode'] || req.headers['x-admin-passcode'];
    if (seniorPasscode !== (settings.seniorAdminPasscode || '9999')) {
      return res.status(403).json({ error: 'Forbidden: Only Senior Admin can revoke approvals' });
    }
    const employeeId = req.query.employeeId || req.body.employeeId;
    const month = req.query.month || req.body.month || req.body.salaryMonth;
    const reason = req.query.reason || req.body.reason || '';
    if (!employeeId || !month) return res.status(400).json({ error: 'employeeId and month required' });
    await db.revokeExpenseApproval(employeeId, month, reason, 'Senior Admin');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/salary/employee-credit-history?employeeId=...
app.get('/api/salary/employee-credit-history', checkAdminAuth, async (req, res) => {
  try {
    const { employeeId } = req.query;
    if (!employeeId) return res.status(400).json({ error: 'employeeId required' });
    const history = await db.getEmployeeCreditHistory(employeeId);
    res.json({ success: true, history });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/salary/:employeeId?month=YYYY-MM (Generic fallback for single employee salary)
app.get('/api/salary/:employeeId', checkAdminAuth, async (req, res) => {
  try {
    const record = await db.getSalaryRecord(req.params.employeeId, req.query.month || null);
    res.json({ success: true, salary: record });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── MATERIAL SHEETS (CONSUMABLE & FIXED MATERIAL) API ROUTES ──────────────

// GET /api/material-sheets (Scoped to employee if non-admin; all with filters if admin)
app.get('/api/material-sheets', async (req, res) => {
  try {
    const settings = await db.getSettings();
    const adminPass = (req.headers['x-admin-passcode'] || req.headers['x-senior-passcode'] || req.query.passcode || '').trim();
    const isAdmin = isPasscodeValid(adminPass, settings);

    let employeeId = req.query.employeeId || null;
    if (!isAdmin) {
      const clientEmpId = req.headers['x-employee-id'] || employeeId;
      if (!clientEmpId) {
        return res.status(401).json({ error: 'Unauthorized. Employee ID is required.' });
      }
      employeeId = clientEmpId;
    }

    const sheets = await db.getMaterialSheets({
      employeeId,
      materialType: req.query.materialType || null,
      employeeName: req.query.employeeName || null,
      siteName: req.query.siteName || null,
      search: req.query.search || null,
      startDate: req.query.startDate || null,
      endDate: req.query.endDate || null
    });

    res.json({ success: true, sheets });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/material-sheets (Employee submits Consumable or Fixed Material sheet)
app.post('/api/material-sheets', async (req, res) => {
  try {
    const sheet = await db.createMaterialSheet(req.body);
    res.status(201).json({ success: true, sheet });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// DELETE /api/material-sheets/:id
app.delete('/api/material-sheets/:id', async (req, res) => {
  try {
    const settings = await db.getSettings();
    const adminPass = (req.headers['x-admin-passcode'] || req.headers['x-senior-passcode'] || req.query.passcode || '').trim();
    const isAdmin = isPasscodeValid(adminPass, settings);
    const clientEmpId = req.headers['x-employee-id'] || req.query.employeeId || (req.body && req.body.employeeId) || null;
    if (!isAdmin && !clientEmpId) {
      return res.status(401).json({ error: 'Unauthorized.' });
    }
    const result = await db.deleteMaterialSheet(req.params.id, clientEmpId, isAdmin);
    res.json(result);
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// ─── BILL & EXPENSE MANAGEMENT API ROUTES ──────────────────────────────────

// GET /api/bills/next-number (Preview next bill number)
app.get('/api/bills/next-number', async (req, res) => {
  try {
    const nextNum = await db.getNextBillNumber();
    res.json({ success: true, billNumber: nextNum });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/integration/tickets/search (Server-side authenticated proxy to Accounts App)
app.post('/api/integration/tickets/search', async (req, res) => {
  try {
    const settings = await db.getSettings();
    const adminPass = (req.headers['x-admin-passcode'] || req.headers['x-senior-passcode'] || '').trim();
    const isAdmin = isPasscodeValid(adminPass, settings);
    const body = req.body || {};
    const employeeId = String(req.headers['x-employee-id'] || body.employeeId || '').trim();

    if (!isAdmin && !employeeId) {
      return res.status(401).json({
        success: false,
        code: 'UNAUTHORIZED',
        error: 'Employee ID or Admin passcode is required to search tickets.'
      });
    }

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
});

// POST /api/bills (Employee submits a new bill)
app.post('/api/bills', async (req, res) => {
  try {
    const {
      employeeId,
      employeeName,
      siteName,
      date,
      billDate,
      transportationExpense,
      materialExpense,
      labourExpense,
      accommodationExpense,
      otherExpense,
      description,
      attachments,
      externalTicketId,
      externalTicketSerialNo,
      externalJobMetadataId,
      branchName,
      clientName,
      workNature,
      ticketSubject,
      ticketSelectionMode,
      ticketSelectionToken
    } = req.body;

    if (!employeeId) {
      return res.status(400).json({ error: 'Employee ID is required.' });
    }
    if (!siteName || !siteName.trim()) {
      return res.status(400).json({ error: 'Site Name is required.' });
    }

    const bill = await db.createBill({
      employeeId,
      employeeName,
      siteName,
      date,
      billDate,
      transportationExpense,
      materialExpense,
      labourExpense,
      accommodationExpense,
      otherExpense,
      description,
      attachments,
      externalTicketId,
      externalTicketSerialNo,
      externalJobMetadataId,
      branchName,
      clientName,
      workNature,
      ticketSubject,
      ticketSelectionMode,
      ticketSelectionToken
    });

    res.json({ success: true, bill });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// GET /api/bills (List bills: scoped to employee if non-admin; all if admin)
app.get('/api/bills', async (req, res) => {
  try {
    const settings = await db.getSettings();
    const adminPass = (req.headers['x-admin-passcode'] || req.headers['x-senior-passcode'] || req.query.passcode || '').trim();
    const isAdmin = isPasscodeValid(adminPass, settings);

    let employeeId = req.query.employeeId || null;
    if (!isAdmin) {
      // Non-admin can ONLY view their own bills
      const clientEmpId = req.headers['x-employee-id'] || employeeId;
      if (!clientEmpId) {
        return res.status(401).json({ error: 'Unauthorized. Employee ID is required.' });
      }
      employeeId = clientEmpId;
    }

    const lightweight = req.query.full !== 'true';
    const bills = await db.getBills({
      employeeId,
      status: req.query.status || null,
      search: req.query.search || null,
      startDate: req.query.startDate || null,
      endDate: req.query.endDate || null,
      lightweight
    });

    res.json({ success: true, bills });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/admin/statement-crosscheck (Admin Bank Statement & Payment Screenshot Cross-Check)
app.post('/api/admin/statement-crosscheck', checkAdminAuth, async (req, res) => {
  try {
    const body = req.body || {};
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
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message || 'Statement cross-check failed' });
  }
});

// GET /api/bills/stats (Admin stats dashboard)
app.get('/api/bills/stats', checkAdminAuth, async (req, res) => {
  try {
    const stats = await db.getBillStats();
    res.json({ success: true, stats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/bills/:id (Get single bill)
app.get('/api/bills/:id', async (req, res) => {
  try {
    const bill = await db.getBillById(req.params.id);
    if (!bill) {
      return res.status(404).json({ error: 'Bill not found.' });
    }

    const settings = await db.getSettings();
    const adminPass = (req.headers['x-admin-passcode'] || req.headers['x-senior-passcode'] || req.query.passcode || '').trim();
    const isAdmin = isPasscodeValid(adminPass, settings);

    if (!isAdmin) {
      const clientEmpId = req.headers['x-employee-id'] || req.query.employeeId;
      if (bill.employeeId !== clientEmpId) {
        return res.status(403).json({ error: 'Forbidden. You cannot view another employee\'s bill.' });
      }
    }

    res.json({ success: true, bill });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/bills/:id/verify-category (Admin category verification)
app.post('/api/bills/:id/verify-category', checkAdminAuth, async (req, res) => {
  try {
    const { category, verifiedAmount, verifiedBy } = req.body;
    const verificationComment = req.body.verificationComment || req.body.verifiedComment || req.body.comment || '';
    const updated = await db.verifyBillCategory(req.params.id, {
      category,
      verifiedAmount,
      verificationComment,
      verifiedBy: verifiedBy || 'Admin'
    });
    res.json({ success: true, bill: updated });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// POST /api/bills/:id/reject-category (Admin or Senior Admin category rejection)
app.post('/api/bills/:id/reject-category', checkAdminAuth, async (req, res) => {
  try {
    const { category, rejectedBy, stage } = req.body;
    const rejectionReason = req.body.rejectionReason || req.body.reason || '';
    const updated = await db.rejectBillCategory(req.params.id, {
      category,
      rejectionReason,
      reason: rejectionReason,
      rejectedBy: rejectedBy || 'Admin',
      stage: stage || 'verification'
    });
    res.json({ success: true, bill: updated });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// POST /api/bills/:id/approve-category (Senior Admin category approval)
app.post('/api/bills/:id/approve-category', async (req, res) => {
  try {
    const settings = await db.getSettings();
    const provided = (req.body.seniorPasscode || req.body.passcode || req.headers['x-senior-passcode'] || req.headers['x-admin-passcode'] || '').trim();
    const validSenior = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';

    if (!provided || provided !== validSenior) {
      return res.status(401).json({ error: 'Unauthorized: Valid Senior Admin passcode required.' });
    }

    const { category, approvedAmount, approvedBy } = req.body;
    const approvalComment = req.body.approvalComment || req.body.approvedComment || req.body.comment || '';
    const updated = await db.approveBillCategory(req.params.id, {
      category,
      approvedAmount,
      approvalComment,
      approvedBy: approvedBy || 'Senior Admin'
    });
    res.json({ success: true, bill: updated });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// POST /api/bills/:id/verify (Admin verification)
app.post('/api/bills/:id/verify', checkAdminAuth, async (req, res) => {
  try {
    const { verifiedAmount, verificationComment, verifiedBy } = req.body;
    const updated = await db.verifyBill(req.params.id, {
      verifiedAmount,
      verificationComment,
      verifiedBy: verifiedBy || 'Admin'
    });
    res.json({ success: true, bill: updated });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// POST /api/bills/:id/approve (Senior Admin approval)
app.post('/api/bills/:id/approve', async (req, res) => {
  try {
    const settings = await db.getSettings();
    const provided = (req.body.seniorPasscode || req.body.passcode || req.headers['x-senior-passcode'] || req.headers['x-admin-passcode'] || '').trim();
    const validSenior = (settings && settings.seniorAdminPasscode && String(settings.seniorAdminPasscode).trim()) || '9999';

    if (!provided || provided !== validSenior) {
      return res.status(401).json({ error: 'Unauthorized: Valid Senior Admin passcode required.' });
    }

    const { approvedAmount, approvalComment, approvedBy } = req.body;
    const updated = await db.approveBill(req.params.id, {
      approvedAmount,
      approvalComment,
      approvedBy: approvedBy || 'Senior Admin'
    });
    res.json({ success: true, bill: updated });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// POST /api/bills/:id/reject (Admin or Senior Admin rejection)
app.post('/api/bills/:id/reject', checkAdminAuth, async (req, res) => {
  try {
    const { rejectionReason, rejectedBy } = req.body;
    const updated = await db.rejectBill(req.params.id, {
      rejectionReason,
      rejectedBy: rejectedBy || 'Admin'
    });
    res.json({ success: true, bill: updated });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// GET /api/bills/duplicates (List all duplicate bill clusters for admin)
app.get('/api/bills/duplicates', checkAdminAuth, async (req, res) => {
  try {
    const clusters = await db.getDuplicateClusters();
    res.json({ success: true, clusters, count: clusters.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/bills/:id/duplicate-check (Deep duplicate check for a bill)
app.get('/api/bills/:id/duplicate-check', checkAdminAuth, async (req, res) => {
  try {
    const result = await db.verifyBillDuplicates(req.params.id);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// POST /api/bills/:id/reject-duplicate (One-click reject duplicate bill)
app.post('/api/bills/:id/reject-duplicate', checkAdminAuth, async (req, res) => {
  try {
    const { matchedBillNumber, branch, amount, reason, rejectedBy } = req.body;
    const defaultReason = (reason && reason.trim()) ? reason.trim() : `Duplicate bill submission matching ${matchedBillNumber || 'existing bill'}${branch ? ` (Branch: ${branch})` : ''}${amount ? ` (Amount: Rs. ${Number(amount).toLocaleString()})` : ''}`;
    const updated = await db.rejectBill(req.params.id, {
      rejectionReason: defaultReason,
      rejectedBy: rejectedBy || 'Admin'
    });
    res.json({ success: true, bill: updated, message: 'Bill rejected as duplicate.' });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// POST /api/bills/:id/override-duplicate (Admin marks bill as verified legitimate / not a duplicate)
app.post('/api/bills/:id/override-duplicate', checkAdminAuth, async (req, res) => {
  try {
    const { note, verifiedBy } = req.body;
    const updated = await db.overrideBillDuplicate(req.params.id, {
      overrideBy: verifiedBy || 'Admin',
      note: note || 'Admin verified bill is legitimate and not a duplicate.'
    });
    res.json({ success: true, bill: updated, message: 'Bill marked as verified legitimate (not duplicate).' });
  } catch (err) {
    res.status(err.status || 400).json({ error: err.message });
  }
});

// POST /api/bills/retry-failed-syncs (Batch retry all SYNC_FAILED / PENDING_SYNC linked bills)
app.post('/api/bills/retry-failed-syncs', checkAdminAuth, async (req, res) => {
  try {
    const includePending = req.body?.includePending !== false;
    const summary = await db.retryAllFailedBillSyncs({ includePending });
    return res.json({ success: true, ...summary });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/integration/health (Admin operational sync health & retry queue summary)
app.get('/api/integration/health', checkAdminAuth, async (_req, res) => {
  try {
    const health = await db.getIntegrationSyncHealth();
    return res.json({ success: true, health });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/bills/:id/link-ticket (Office-side recovery: link UNLINKED bill to authoritative Accounts ticket)
app.post('/api/bills/:id/link-ticket', checkAdminAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const result = await db.linkBillToAccountsTicket(req.params.id, {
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
});

// POST /api/integration/bills/status-update (HMAC-verified inbound status callback from Accounts App)
app.post('/api/integration/bills/status-update', async (req, res) => {
  try {
    const rawBody = req.rawBody !== undefined ? req.rawBody : JSON.stringify(req.body || {});
    const verification = integration.verifySignedRequest({
      method: 'POST',
      path: req.originalUrl || req.url,
      headers: req.headers,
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

    const result = await db.applyAccountsStatusUpdate(req.body || {});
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
});

// POST /api/bills/:id/sync-accounts (Retry or manually trigger outbound expense sync for LINKED bill)
app.post('/api/bills/:id/sync-accounts', checkAdminAuth, async (req, res) => {
  try {
    const result = await db.syncBillToAccounts(req.params.id);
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
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});

// /api/integration/bill-management/* (HMAC-authenticated full Bill Management endpoints)
app.use('/api/integration/bill-management', async (req, res, next) => {
  try {
    const cleanPath = String(req.originalUrl || req.url || '').split('?')[0].replace(/^\/api\//, '');
    const rawBody = req.method === 'POST'
      ? (req.rawBody !== undefined ? req.rawBody : JSON.stringify(req.body || {}))
      : '';
    const handled = await billManagementIntegration.handleBillManagementRoute({
      method: req.method,
      path: cleanPath,
      url: req.originalUrl || req.url,
      query: req.query || {},
      headers: req.headers,
      rawBody,
      parsedBody: req.method === 'POST' ? (req.body || {}) : null
    });
    if (handled) {
      return res.status(handled.status).json(handled.body);
    }
    return next();
  } catch (err) {
    return res.status(err.status || 500).json({ success: false, error: err.message || 'Bill management request failed.' });
  }
});

// /api/integration/hr/* (HMAC-authenticated HR, Attendance & Media sync endpoints)
app.use('/api/integration/hr', async (req, res, next) => {
  try {
    const cleanPath = String(req.originalUrl || req.url || '').split('?')[0].replace(/^\/api\//, '');
    const rawBody = req.method === 'POST'
      ? (req.rawBody !== undefined ? req.rawBody : JSON.stringify(req.body || {}))
      : '';
    const handled = await hrIntegration.handleHrIntegrationRoute({
      method: req.method,
      path: cleanPath,
      url: req.originalUrl || req.url,
      query: req.query || {},
      headers: req.headers,
      rawBody
    });
    if (handled) {
      return res.status(handled.status).json(handled.body);
    }
    return next();
  } catch (err) {
    return res.status(err.status || 500).json({ success: false, error: err.message || 'HR integration request failed.' });
  }
});

// GET /api/integration/bills/approved (HMAC-authenticated read-only list of all approved bills)
app.get('/api/integration/bills/approved', async (req, res) => {
  try {
    const verification = integration.verifySignedRequest({
      method: 'GET',
      path: req.originalUrl || req.url,
      headers: req.headers,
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

    const result = await db.getApprovedBillsForIntegration({
      status: req.query.status || 'ALL_APPROVED',
      employeeId: req.query.employeeId || null,
      search: req.query.search || null,
      startDate: req.query.startDate || null,
      endDate: req.query.endDate || null
    });

    return res.status(200).json({
      success: true,
      ...result
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message || 'Failed to fetch approved bills.' });
  }
});

// GET /api/integration/bills/:id (HMAC-authenticated read-only full approved bill details)
app.get('/api/integration/bills/:id', async (req, res) => {
  try {
    const verification = integration.verifySignedRequest({
      method: 'GET',
      path: req.originalUrl || req.url,
      headers: req.headers,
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

    const result = await db.getApprovedBillByIdForIntegration(req.params.id);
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
});

// GET /api/integration/bills/:id/attachments/:index (HMAC-authenticated binary receipt streaming)
app.get('/api/integration/bills/:id/attachments/:index', async (req, res) => {
  try {
    const verification = integration.verifySignedRequest({
      method: 'GET',
      path: req.originalUrl || req.url,
      headers: req.headers,
      rawBody: ''
    });

    if (!verification.valid) {
      return res.status(verification.status || 401).json({
        success: false,
        code: verification.code,
        error: verification.error
      });
    }

    const decoded = await db.getBillAttachmentForIntegration(req.params.id, req.params.index);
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
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to stream bill attachment.' });
  }
});

// ── DAILY ATTENDANCE & BILLS WHATSAPP SUMMARY ────────────────────────────────

// GET /api/daily-summary (Fetch daily summary stats and formatted WhatsApp message)
app.get('/api/daily-summary', checkAdminAuth, async (req, res) => {
  try {
    const targetDate = req.query.date || null;
    const summary = await db.generateDailyAttendanceSummary(targetDate);
    res.json({ success: true, summary });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/daily-summary/send (Send daily summary via configured WhatsApp bot/gateway)
app.post('/api/daily-summary/send', checkAdminAuth, async (req, res) => {
  try {
    const { date, isTest, provider, gatewayUrl, groupId, phoneNumber, apiKey } = req.body || {};
    const result = await db.dispatchDailyWhatsAppSummary(date, {
      isTest: Boolean(isTest),
      provider,
      gatewayUrl,
      groupId,
      phoneNumber,
      apiKey,
      isAutomated: false
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/settings/whatsapp (Fetch WhatsApp configuration & dispatch logs)
app.get('/api/settings/whatsapp', checkAdminAuth, async (req, res) => {
  try {
    const settings = await db.getWhatsAppSettings();
    const logs = await db.getWhatsAppDispatchLogs();
    res.json({ success: true, settings, logs });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/settings/whatsapp (Save WhatsApp configuration)
app.post('/api/settings/whatsapp', checkAdminAuth, async (req, res) => {
  try {
    const updated = await db.updateWhatsAppSettings(req.body);
    res.json({ success: true, settings: updated });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/notifications/notify-absent (Trigger management notification for absent staff)
app.post('/api/notifications/notify-absent', checkAdminAuth, async (req, res) => {
  try {
    const { date, isTest, isPreviewOnly } = req.body || {};
    const result = await db.checkAndNotifyAbsentStaff(date, {
      isTest: Boolean(isTest),
      isPreviewOnly: Boolean(isPreviewOnly),
      isAutomated: false
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/notifications/absent-status (Fetch absent staff preview and status)
app.get('/api/notifications/absent-status', checkAdminAuth, async (req, res) => {
  try {
    const targetDate = req.query.date || null;
    const result = await db.checkAndNotifyAbsentStaff(targetDate, { isPreviewOnly: true });
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/cron/daily-summary (Automated trigger endpoint for Vercel Cron or webhooks)
app.get('/api/cron/daily-summary', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'] || '';
    const cronSecret = process.env.CRON_SECRET;
    if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
      const settings = await db.getSettings();
      const clientPasscode = (req.query.passcode || authHeader.replace(/^Bearer\s+/i, '')).trim();
      if (!isPasscodeValid(clientPasscode, settings)) {
        return res.status(401).json({ error: 'Unauthorized: Cron Secret or Admin Passcode required' });
      }
    }
    const result = await db.dispatchDailyWhatsAppSummary(null, { isAutomated: true });
    res.json({ success: true, timestamp: new Date().toISOString(), result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Automated 9:00 PM PKT Scheduler for daily summary & absent staff management alerts
let lastAutomatedSummaryDate = null;
let lastAutomatedAbsentAlertDate = null;
async function checkAutomatedDailySummary() {
  try {
    const now = new Date();
    const pktTimeStr = now.toLocaleTimeString('en-US', {
      timeZone: 'Asia/Karachi',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit'
    });
    const pktDateStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

    // 1. Shift Absent Staff Alert to Management (triggered at 21:05 PKT, right after duty starts at 9:00 PM)
    if (pktTimeStr === '21:05' && lastAutomatedAbsentAlertDate !== pktDateStr) {
      lastAutomatedAbsentAlertDate = pktDateStr;
      console.log(`[Absent Alert] Running automated absent staff check for ${pktDateStr}...`);
      const absentRes = await db.checkAndNotifyAbsentStaff(pktDateStr, { isAutomated: true });
      console.log(`[Absent Alert] Automated check completed: ${absentRes.absentCount} absent staff.`);
    }

    // 2. Daily Summary at 21:00 (9:00 PM) PKT
    if (pktTimeStr === '21:00' && lastAutomatedSummaryDate !== pktDateStr) {
      lastAutomatedSummaryDate = pktDateStr;
      console.log(`[WhatsApp Daily Summary] Triggering 9:00 PM PKT automated summary for ${pktDateStr}...`);
      const res = await db.dispatchDailyWhatsAppSummary(pktDateStr, { isAutomated: true });
      console.log(`[WhatsApp Daily Summary] Automated dispatch result: ${res.status} (${res.message})`);
    }
  } catch (err) {
    console.error('[Automation Scheduler] Scheduler error:', err.message);
  }
}
setInterval(checkAutomatedDailySummary, 30000);

// For any other route, serve index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});


// Start express server
app.listen(PORT, () => {
  console.log('\n================================================================');
  console.log(`⏰ Attendance System running locally at: http://localhost:${PORT}`);

  const nets = os.networkInterfaces();
  let ipFound = false;

  console.log('\n📱 SHAREABLE LINKS FOR EMPLOYEES (On the same Wi-Fi/Network):');
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`   👉  http://${net.address}:${PORT}`);
        ipFound = true;
      }
    }
  }

  if (!ipFound) {
    console.log('   ⚠️  No local network connection found. Connect to Wi-Fi to share.');
  }

  console.log('\n🌍 TO SHARE OVER THE INTERNET (Remote clock-in):');
  console.log('   You can expose this port to the internet. Recommendation:');
  console.log(`   Run this in a separate command prompt: npx localtunnel --port ${PORT}`);
  console.log('================================================================\n');
});
