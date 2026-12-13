const db = require('./db');
const integration = require('./integration-client');

/**
 * Shared HMAC-SHA256 authenticated handler for HR & Cross-App Sync endpoints
 * across Express (`server.js`) and Vercel (`api/index.js`).
 */
async function handleHrIntegrationRoute({ method, path, url, query = {}, headers = {}, rawBody = '' }) {
  const cleanPath = String(path || '').replace(/^\/?api\//, '').replace(/^\/+/, '');
  if (!cleanPath.startsWith('integration/hr')) {
    return null;
  }

  const verification = integration.verifySignedRequest({
    method,
    path: url || `/${cleanPath}`,
    headers,
    rawBody: rawBody || '',
    recordIdempotency: false
  });

  if (!verification.valid) {
    return {
      status: verification.status || 401,
      body: {
        success: false,
        code: verification.code,
        error: verification.error
      }
    };
  }

  let body = {};
  if (rawBody && method === 'POST') {
    try {
      body = JSON.parse(rawBody);
    } catch {
      return { status: 400, body: { success: false, error: 'Invalid JSON request body' } };
    }
  }

  try {
    // 0. Late login list + first-time documents status (+ single document download)
    if (cleanPath === 'integration/hr/late-docs' && method === 'GET') {
      const features = require('./features');
      const date = query.date ? String(query.date).trim() : new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
      if (query.doc) {
        const f = await features.getDocument(String(query.doc), String(query.field || 'cv'));
        if (!f) return { status: 404, body: { success: false, error: 'Document not found' } };
        return { status: 200, body: { success: true, name: f.name || 'document', dataUrl: f.dataUrl } };
      }
      const [late, docs] = await Promise.all([features.lateList(date), features.onboardingRows()]);
      return { status: 200, body: { success: true, late, docs } };
    }

    // 0b. Manual Salary Adjustment (Deduction / Add-Up) from HR Admin
    if (cleanPath === 'integration/hr/salary-adjustment' && method === 'POST') {
      const { employeeId, month, manualDeduction, manualAddup, note, editedBy } = body || {};
      if (!employeeId || !month) {
        return { status: 400, body: { success: false, error: 'employeeId and month are required' } };
      }
      const adjustment = await db.setManualSalaryAdjustment(
        employeeId,
        month,
        { manualDeduction, manualAddup, note },
        editedBy || 'HR Admin'
      );
      return { status: 200, body: { success: true, adjustment } };
    }

    // 0c. Manual Salary Sheet Upload (Excel/CSV) -> Auto-Generate Salaries from HR Admin
    if (cleanPath === 'integration/hr/salary-import' && method === 'POST') {
      const features = require('./features');
      const { month, rows, editedBy } = body || {};
      const out = await features.importSalarySheet(month, rows, editedBy || 'HR Admin (Sheet Upload)');
      return { status: 200, body: out };
    }

    // 1. GET /api/integration/hr/overview (Fast: <1s — fetches roster, today's attendance & forms)
    if (cleanPath === 'integration/hr/overview' && method === 'GET') {
      const now = new Date();
      const defaultMonth = now.toISOString().slice(0, 7);
      const month = String(query.month || defaultMonth).trim();
      const date = query.date ? String(query.date).trim() : now.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

      const [employees, rawAttendance, forms, settings] = await Promise.all([
        db.getEmployees(false).catch(() => []),
        db.getAttendance(date).catch(() => []),
        db.getFormSubmissions(null, null).catch(() => []),
        typeof db.getSettings === 'function' ? db.getSettings().catch(() => ({})) : Promise.resolve({})
      ]);

      const attendance = (rawAttendance || []).map((a) => ({
        ...a,
        isLate: Boolean(a.isLate),
        lateMinutes: Number(a.lateMinutes || 0),
        expenseAmount: Number(a.expenseAmount || 0),
        hasPhoto: Boolean(a.image && typeof a.image === 'string' && a.image.length > 20)
      }));

      const leaveApplications = (forms || []).filter(
        (f) => String(f.formType || '').toLowerCase().includes('leave')
      );
      const documents = (forms || []).filter(
        (f) => !String(f.formType || '').toLowerCase().includes('leave')
      );

      const recentPhotos = [];
      (attendance || []).forEach((a) => {
        if (a.image && typeof a.image === 'string' && a.image.length > 20) {
          recentPhotos.push({
            id: `att-${a.id}`,
            sourceModule: 'ATTENDANCE',
            employeeName: a.employeeName,
            siteName: 'Field Clock-Out',
            date: a.date,
            imageUrl: a.image.startsWith('http') ? a.image : null,
            hasInlineImage: !a.image.startsWith('http'),
            title: `${a.employeeName} — Clock-Out Verification`
          });
        }
      });

      const presentIds = new Set((attendance || []).map((a) => a.employeeId));

      return {
        status: 200,
        body: {
          success: true,
          syncedAt: new Date().toISOString(),
          month,
          date,
          employees,
          stats: {
            totalEmployees: employees.length,
            activeEmployees: employees.filter((e) => !e.isArchived && e.active !== false).length,
            presentToday: presentIds.size,
            clockedInNow: employees.filter((e) => e.status === 'IN').length,
            lateToday: attendance.filter((a) => a.isLate).length
          },
          settingsSummary: {
            officeName: settings?.officeName || 'FES Office',
            dutyTiming: settings?.dutyTiming || '21:00'
          },
          attendance,
          leaveApplications,
          documentsCount: documents.length,
          documents: documents.slice(0, 50),
          recentPhotos: recentPhotos.slice(0, 30)
        }
      };
    }

    // 1b. GET /api/integration/hr/salaries?month=YYYY-MM (Dedicated salary sheet sync)
    if (cleanPath === 'integration/hr/salaries' && method === 'GET') {
      const month = String(query.month || new Date().toISOString().slice(0, 7)).trim();
      const salaryReport = await db.getFinalizedSalaryReport(month);
      return {
        status: 200,
        body: {
          success: true,
          month,
          salaryReport
        }
      };
    }

    // 1c. GET /api/integration/hr/monthly-bundle?month=YYYY-MM|all&employeeId=...&employeeName=...
    if (cleanPath === 'integration/hr/monthly-bundle' && method === 'GET') {
      const now = new Date();
      const defaultMonth = now.toISOString().slice(0, 7);
      const month = String(query.month || defaultMonth).trim();
      const isAllMonths = month.toLowerCase() === 'all';
      const empIdFilter = query.employeeId ? String(query.employeeId).trim() : '';
      const empNameFilter = query.employeeName ? String(query.employeeName).trim().toLowerCase() : '';

      let startDate = null;
      let endDate = null;
      if (!isAllMonths && /^\d{4}-\d{2}$/.test(month)) {
        const [yStr, mStr] = month.split('-');
        const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
        startDate = `${month}-01`;
        endDate = `${month}-${String(lastDay).padStart(2, '0')}`;
      }

      const [employees, rawAttendance, forms, rawBills, rawWorkRecords, salaryReport] = await Promise.all([
        db.getEmployees(false).catch(() => []),
        db.getAttendance(isAllMonths ? null : month).catch(() => []),
        db.getFormSubmissions(null, null).catch(() => []),
        db.getBills({
          employeeId: empIdFilter || null,
          startDate,
          endDate,
          lightweight: true
        }).catch(() => []),
        db.getWorkRecords(empIdFilter || null, isAllMonths ? null : month).catch(() => []),
        !isAllMonths && /^\d{4}-\d{2}$/.test(month)
          ? db.getFinalizedSalaryReport(month).catch(() => null)
          : Promise.resolve(null)
      ]);

      const matchesEmp = (recEmpId, recEmpName) => {
        if (empIdFilter && String(recEmpId || '') === empIdFilter) return true;
        if (empNameFilter && String(recEmpName || '').trim().toLowerCase() === empNameFilter) return true;
        return !empIdFilter && !empNameFilter;
      };

      const attendance = (rawAttendance || [])
        .filter((a) => matchesEmp(a.employeeId, a.employeeName))
        .map((a) => ({
          id: a.id,
          employeeId: a.employeeId,
          employeeName: a.employeeName,
          role: a.role,
          date: a.date,
          clockInTime: a.clockInTime,
          clockOutTime: a.clockOutTime,
          duration: a.duration,
          isLate: Boolean(a.isLate),
          lateMinutes: a.lateMinutes || 0,
          expenseAmount: Number(a.expenseAmount || 0),
          expenseNotes: a.expenseNotes || '',
          performanceNotes: a.performanceNotes || '',
          location: a.location || '',
          outLocation: a.outLocation || '',
          clockInLocation: a.clockInLocation || null,
          clockOutLocation: a.clockOutLocation || null,
          hasPhoto: Boolean(a.image && String(a.image).length > 20)
        }));

      const leaveApplications = (forms || []).filter(
        (f) => String(f.formType || '').toLowerCase().includes('leave') && matchesEmp(f.employeeId, f.employeeName)
      );

      const bills = (rawBills || []).filter((b) => matchesEmp(b.employeeId, b.employeeName));
      const workRecords = (rawWorkRecords || []).filter((w) => matchesEmp(w.employeeId, w.employeeName));

      return {
        status: 200,
        body: {
          success: true,
          syncedAt: new Date().toISOString(),
          month,
          employees,
          attendance,
          salaryReport,
          bills,
          workRecords,
          leaveApplications
        }
      };
    }

    // 2. POST /api/integration/hr/employees
    if (cleanPath === 'integration/hr/employees' && method === 'POST') {
      const action = String(body.action || 'create').toLowerCase();
      if (action === 'create') {
        const name = String(body.name || body.employeeName || '').trim();
        const role = String(body.role || 'Staff').trim();
        const pin = body.pin ? String(body.pin).trim() : null;
        if (!name) {
          return { status: 400, body: { success: false, error: 'Employee name is required' } };
        }
        const existing = (await db.getEmployees(false)).find(
          (e) => String(e.name || '').toLowerCase().trim() === name.toLowerCase()
        );
        if (existing) {
          if (pin && /^\d{4,6}$/.test(pin)) {
            await db.updateEmployeePin(existing.id, pin);
          }
          return {
            status: 200,
            body: { success: true, action: 'matched_existing', employee: existing }
          };
        }
        const created = await db.addEmployee(name, role);
        if (pin && /^\d{4,6}$/.test(pin) && created?.id) {
          await db.updateEmployeePin(created.id, pin).catch(() => {});
          created.pin = pin;
        }
        return { status: 201, body: { success: true, action: 'created', employee: created } };
      }

      if (action === 'update-pin') {
        const employeeId = String(body.employeeId || '').trim();
        const pin = String(body.pin || '').trim();
        if (!employeeId || !pin) {
          return { status: 400, body: { success: false, error: 'employeeId and pin required' } };
        }
        const updated = await db.updateEmployeePin(employeeId, pin);
        return { status: 200, body: { success: true, employee: updated } };
      }

      if (action === 'delete') {
        const employeeId = String(body.employeeId || '').trim();
        if (!employeeId) {
          return { status: 400, body: { success: false, error: 'employeeId required' } };
        }
        const result = await db.deleteEmployee(employeeId);
        return { status: 200, body: { success: true, result } };
      }

      return { status: 400, body: { success: false, error: `Unknown action: ${action}` } };
    }

    // 3. POST /api/integration/hr/leaves
    if (cleanPath === 'integration/hr/leaves' && method === 'POST') {
      const formId = String(body.formId || '').trim();
      const decision = String(body.decision || '').toUpperCase();
      if (!formId || !['APPROVE', 'REJECT'].includes(decision)) {
        return { status: 400, body: { success: false, error: 'formId and decision (APPROVE/REJECT) required' } };
      }
      const result =
        decision === 'APPROVE'
          ? await db.approveLeaveApplication(formId)
          : await db.rejectLeaveApplication(formId);
      return { status: 200, body: { success: true, decision, result } };
    }

    return { status: 404, body: { success: false, error: 'HR integration route not found' } };
  } catch (err) {
    return {
      status: err.status || 500,
      body: { success: false, error: err.message || 'HR integration error' }
    };
  }
}

module.exports = {
  handleHrIntegrationRoute
};
