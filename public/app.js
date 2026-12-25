// ==========================================================================
// STATE MANAGEMENT & GLOBALS
// ==========================================================================
let allEmployees = [];
let selectedEmployee = null;
let userLocation = null;
let adminPasscode = '';
let currentView = 'employee'; // 'employee' or 'admin'
let activeShiftTimer = null;
let currentAdminTab = 'tab-dashboard';
let selectedDocumentImageBase64 = null;
let settings = {
  organizationName: 'Company Name',
  clockInRadius: 500
};

function getAdminPasscode() {
  if (adminPasscode && typeof adminPasscode === 'string' && adminPasscode.trim()) {
    return adminPasscode.trim();
  }
  return '';
}

async function fetchJson(url, options = {}) {
  options.headers = options.headers || {};
  if (!options.headers['X-Admin-Passcode']) {
    options.headers['X-Admin-Passcode'] = getAdminPasscode();
  }
  if (!options.cache) {
    options.cache = 'no-store';
  }
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => null);
  // Service Worker offline fallback returns 503 with { error: 'Network error' }
  // Treat this as a non-fatal network issue rather than throwing
  if (response.status === 503 && payload && payload.error === 'Network error') {
    const err = new Error('Network error');
    err.isOffline = true;
    throw err;
  }
  if (response.ok) return payload;
  const errorMessage = payload?.error || payload?.message || `${response.status} ${response.statusText}`;
  const error = new Error(errorMessage);
  error.payload = payload;
  throw error;
}

// Base API endpoints
const API = {
  getSettings: () => fetchJson('/api/settings'),
  getEmployees: () => fetchJson('/api/employees', {
    headers: { 'X-Admin-Passcode': getAdminPasscode() }
  }),
  verifyPasscode: (passcode) => fetchJson('/api/settings/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode })
  }),
  updateSettings: (data) => fetchJson('/api/settings/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  getEmployeeByToken: (token) => fetchJson(`/api/employees/token/${token}`),
  addEmployee: (name, role) => fetchJson('/api/employees', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify({ name, role })
  }),
  deleteEmployee: (id) => fetchJson(`/api/employees/${id}`, {
    method: 'DELETE',
    headers: { 'X-Admin-Passcode': getAdminPasscode() }
  }),
  resetEmployeeToken: (id) => fetchJson(`/api/employees/${id}/reset-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() }
  }),
  getComments: (employeeId = null) => {
    let url = '/api/comments';
    if (employeeId) url += `?employeeId=${encodeURIComponent(employeeId)}`;
    return fetchJson(url, { headers: { 'X-Admin-Passcode': getAdminPasscode() } });
  },
  addComment: (data) => fetchJson('/api/comments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  deleteComment: (id) => fetchJson(`/api/comments/${id}`, {
    method: 'DELETE',
    headers: { 'X-Admin-Passcode': getAdminPasscode() }
  }),
  getUnreadMessages: (employeeId) => fetchJson(`/api/comments/unread?employeeId=${encodeURIComponent(employeeId)}`),
  markMessagesRead: (employeeId) => fetchJson('/api/comments/mark-read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId })
  }),
  getStats: () => fetchJson('/api/stats'),
  // Daily Attendance Summary & WhatsApp Automation API
  getDailySummary: (date = null) => {
    let url = '/api/daily-summary';
    if (date) url += `?date=${encodeURIComponent(date)}`;
    return fetchJson(url);
  },
  sendDailySummary: (data) => fetchJson('/api/daily-summary/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }),
  getWhatsAppSettings: () => fetchJson('/api/settings/whatsapp'),
  updateWhatsAppSettings: (data) => fetchJson('/api/settings/whatsapp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }),
  notifyAbsentStaff: (data = {}) => fetchJson('/api/notifications/notify-absent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }),
  getAbsentStatus: (date = null) => {
    let url = '/api/notifications/absent-status';
    if (date) url += `?date=${encodeURIComponent(date)}`;
    return fetchJson(url);
  },
  // Bills API endpoints
  searchAccountsTickets: (data = {}) => {
    const headers = { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() };
    const empId = data.employeeId || (selectedEmployee && selectedEmployee.id) || '';
    if (empId) headers['X-Employee-Id'] = empId;
    return fetchJson('/api/integration/tickets/search', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...data, employeeId: empId })
    });
  },
  getNextBillNumber: () => fetchJson('/api/bills/next-number'),
  submitBill: (data) => fetchJson('/api/bills', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }),
  getBills: (params = {}) => {
    const q = new URLSearchParams();
    if (params.employeeId) q.append('employeeId', params.employeeId);
    if (params.status) q.append('status', params.status);
    if (params.search) q.append('search', params.search);
    if (params.startDate) q.append('startDate', params.startDate);
    if (params.endDate) q.append('endDate', params.endDate);
    const url = `/api/bills${q.toString() ? '?' + q.toString() : ''}`;
    const headers = { 'X-Admin-Passcode': getAdminPasscode() };
    if (params.employeeId) headers['X-Employee-Id'] = params.employeeId;
    return fetchJson(url, { headers });
  },
  getBillStats: () => fetchJson('/api/bills/stats', {
    headers: { 'X-Admin-Passcode': getAdminPasscode() }
  }),
  getBillById: (id) => fetchJson(`/api/bills/${encodeURIComponent(id)}`, {
    headers: { 'X-Admin-Passcode': getAdminPasscode() }
  }),
  retryBillSync: (id) => fetchJson(`/api/bills/${encodeURIComponent(id)}/sync-accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() }
  }),
  retryFailedBillSyncs: () => fetchJson('/api/bills/retry-failed-syncs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify({ includePending: true })
  }),
  getIntegrationHealth: () => fetchJson('/api/integration/health', {
    headers: { 'X-Admin-Passcode': getAdminPasscode() }
  }),
  linkBillToTicket: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/link-ticket`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  verifyBillCategory: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/verify-category`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  rejectBillCategory: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/reject-category`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  approveBillCategory: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/approve-category`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  verifyBill: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  approveBill: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  rejectBill: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  getBillDuplicates: () => fetchJson('/api/bills/duplicates', {
    headers: { 'X-Admin-Passcode': getAdminPasscode() }
  }),
  checkBillDuplicate: (id) => fetchJson(`/api/bills/${encodeURIComponent(id)}/duplicate-check`, {
    headers: { 'X-Admin-Passcode': getAdminPasscode() }
  }),
  rejectDuplicateBill: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/reject-duplicate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  overrideDuplicateBill: (id, data) => fetchJson(`/api/bills/${encodeURIComponent(id)}/override-duplicate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': getAdminPasscode() },
    body: JSON.stringify(data)
  }),
  getAttendanceStatus: (employeeId) => fetchJson(`/api/attendance/status/${employeeId}`),
  getMonthlySummary: (month, startDate, endDate) => {
    const params = new URLSearchParams();
    if (month) params.append('month', month);
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    return fetchJson(`/api/attendance/monthly-summary?${params.toString()}`);
  },
  getIndividualAttendance: (params = {}) => {
    const q = new URLSearchParams();
    if (params.employeeId) q.append('employeeId', params.employeeId);
    if (params.employeeName) q.append('employeeName', params.employeeName);
    if (params.startDate) q.append('startDate', params.startDate);
    if (params.endDate) q.append('endDate', params.endDate);
    if (params.month) q.append('month', params.month);
    return fetchJson(`/api/attendance/individual?${q.toString()}`);
  },
  // Salary APIs
  getFinalizedSalaryReport: (month) => fetchJson(`/api/salary/finalized-report?month=${encodeURIComponent(month)}`, {
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  getSalaries: (month) => fetchJson(`/api/salary?month=${encodeURIComponent(month)}`, {
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  setSalaryBasic: (employeeId, month, basicSalary) => fetchJson('/api/salary/set-basic', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ employeeId, month, basicSalary })
  }),
  generateSalary: (employeeId, month) => fetchJson('/api/salary/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ employeeId, month })
  }),
  generateAllSalaries: (month) => fetchJson('/api/salary/generate-all', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ month })
  }),
  setManualPresentDays: (employeeId, month, presentDays) => fetchJson('/api/salary/set-present-days', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ employeeId, month, presentDays })
  }),
  resetManualPresentDays: (employeeId, month) => fetchJson('/api/salary/reset-present-days', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ employeeId, month })
  }),
  setManualSundayBonus: (employeeId, month, sundayBonus) => fetchJson('/api/salary/set-sunday-bonus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ employeeId, month, sundayBonus })
  }),
  resetManualSundayBonus: (employeeId, month) => fetchJson('/api/salary/reset-sunday-bonus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ employeeId, month })
  }),
  archiveSalaryEmployee: (employeeId) => fetchJson('/api/salary/archive-employee', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ employeeId })
  }),
  // Accounts PDF Verification APIs
  getAccountsPdf: (month) => fetchJson(`/api/salary/accounts-pdf?month=${encodeURIComponent(month)}`, {
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  uploadAccountsPdf: (data) => fetchJson('/api/salary/accounts-pdf/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  reverifyAccountsPdf: (month) => fetchJson('/api/salary/accounts-pdf/reverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ month })
  }),
  mapAccountsPdfEmployee: (month, extractedName, targetEmployeeId) => fetchJson('/api/salary/accounts-pdf/map-employee', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ month, extractedName, targetEmployeeId })
  }),
  deleteAccountsPdf: (month) => fetchJson(`/api/salary/accounts-pdf?month=${encodeURIComponent(month)}`, {
    method: 'DELETE',
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  deleteAccountsPdfFile: (month, pdfId) => fetchJson(`/api/salary/accounts-pdf/file?month=${encodeURIComponent(month)}&pdfId=${encodeURIComponent(pdfId)}`, {
    method: 'DELETE',
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  getEmployeeExpensesDetail: (employeeId, month) => fetchJson(`/api/salary/employee-expenses-detail?employeeId=${encodeURIComponent(employeeId)}&month=${encodeURIComponent(month)}`, {
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  approveSalary: (data) => fetchJson('/api/salary/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  getSalaryApprovals: (month) => fetchJson(`/api/salary/approvals?month=${encodeURIComponent(month)}`, {
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  revokeSalaryApproval: (employeeId, month, reason) => fetchJson('/api/salary/approve', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify({ employeeId, month, reason })
  }),
  getExpenseVerifications: (month) => fetchJson(`/api/salary/expense-verifications?month=${encodeURIComponent(month)}`, {
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  verifyExpense: (data) => fetchJson('/api/salary/expense/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  rejectExpense: (data) => fetchJson('/api/salary/expense/reject', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  approveExpense: (data) => fetchJson('/api/salary/expense/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode, 'X-Senior-Passcode': (data && (data.passcode || data.seniorPasscode)) || '' },
    body: JSON.stringify(data)
  }),
  getEmployeeCreditHistory: (employeeId) => fetchJson(`/api/salary/employee-credit-history?employeeId=${encodeURIComponent(employeeId)}`, {
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  // Emergency Salary Generator APIs
  getEmergencySalary: (month) => fetchJson(`/api/emergency-salary?month=${encodeURIComponent(month)}`, {
    headers: { 'X-Admin-Passcode': adminPasscode }
  }),
  uploadEmergencyBankPdf: (data) => fetchJson('/api/emergency-salary/upload-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  verifyEmergencySalary: (data) => fetchJson('/api/emergency-salary/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  approveEmergencySalary: (data) => fetchJson('/api/emergency-salary/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  logEmergencyPdfRun: (data) => fetchJson('/api/emergency-salary/pdf-run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  resolveAttendance: (body) => fetchJson('/api/attendance/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(body)
  }),
  getAttendanceLogs: (date) => {
    let url = '/api/attendance';
    if (date) url += `?date=${date}`;
    return fetchJson(url, {
      headers: { 'X-Admin-Passcode': adminPasscode }
    });
  },
  clockIn: (employeeId, location) => {
    if (!location || typeof location.latitude !== 'number' || typeof location.longitude !== 'number') {
      return Promise.reject(new Error('Please turn on your location first to clock in'));
    }
    return fetchJson('/api/attendance/clock-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId, location })
    });
  },
  clockOut: (employeeId, location, performanceNotes, receivedAmount, expenseAmount, image, extraDetails = {}) => fetchJson('/api/attendance/clock-out', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      employeeId,
      location,
      performanceNotes,
      receivedAmount,
      expenseAmount,
      image,
      ...(extraDetails && typeof extraDetails === 'object' ? extraDetails : {})
    })
  }),
  verifyEmployeePin: (employeeId, pin) => fetchJson('/api/employees/verify-pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId, pin })
  }),
  updateEmployeePin: (employeeId, oldPin, newPin) => fetchJson('/api/employees/update-pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId, oldPin, newPin })
  }),
  getWorkRecords: (employeeId, month, filters = {}) => {
    const params = [];
    if (employeeId) params.push(`employeeId=${encodeURIComponent(employeeId)}`);
    if (month) params.push(`month=${encodeURIComponent(month)}`);
    if (filters && typeof filters === 'object') {
      if (filters.startDate) params.push(`startDate=${encodeURIComponent(filters.startDate)}`);
      if (filters.endDate) params.push(`endDate=${encodeURIComponent(filters.endDate)}`);
      if (filters.employeeName) params.push(`employeeName=${encodeURIComponent(filters.employeeName)}`);
      if (filters.siteName) params.push(`siteName=${encodeURIComponent(filters.siteName)}`);
      if (filters.search) params.push(`search=${encodeURIComponent(filters.search)}`);
    }
    const qs = params.length ? `?${params.join('&')}` : '';
    return fetch('/api/work-records' + qs).then(r => r.json());
  },
  getWorkProfile: (employeeId, month) =>
    fetch(`/api/work-records/profile?employeeId=${encodeURIComponent(employeeId)}&month=${encodeURIComponent(month)}`).then(r => r.json()),
  saveWorkProfile: (employeeId, month, fatherName) => fetch('/api/work-records/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId, month, fatherName })
  }).then(r => r.json()),
  addWorkRecord: (data) => fetch('/api/work-records', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }).then(r => r.json()),
  updateWorkRecord: (id, data) => fetch(`/api/work-records/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }).then(r => r.json()),
  deleteWorkRecord: (id, employeeId) =>
    fetch(`/api/work-records/${id}?employeeId=${encodeURIComponent(employeeId)}`, { method: 'DELETE' }).then(r => r.json()),
  getFormSubmissions: (employeeId, type) => {
    let url = '/api/forms?';
    const params = [];
    if (employeeId) params.push(`employeeId=${encodeURIComponent(employeeId)}`);
    if (type) params.push(`type=${encodeURIComponent(type)}`);
    return fetchJson(url + params.join('&'));
  },
  saveFormSubmission: (data) => fetchJson('/api/forms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }),
  updateFormSubmission: (id, employeeId, updates) => fetchJson(`/api/forms/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ employeeId, ...updates })
  }),
  deleteFormSubmission: (id, employeeId) =>
    fetchJson(`/api/forms/${id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId })
    }),
  approveFormSubmission: (id) => fetchJson(`/api/forms/${id}/approve`, { method: 'POST' }),

  getMaterialSheets: (filters = {}) => {
    const params = [];
    if (filters.employeeId) params.push(`employeeId=${encodeURIComponent(filters.employeeId)}`);
    if (filters.materialType) params.push(`materialType=${encodeURIComponent(filters.materialType)}`);
    if (filters.employeeName) params.push(`employeeName=${encodeURIComponent(filters.employeeName)}`);
    if (filters.siteName) params.push(`siteName=${encodeURIComponent(filters.siteName)}`);
    if (filters.search) params.push(`search=${encodeURIComponent(filters.search)}`);
    if (filters.startDate) params.push(`startDate=${encodeURIComponent(filters.startDate)}`);
    if (filters.endDate) params.push(`endDate=${encodeURIComponent(filters.endDate)}`);
    const qs = params.length ? `?${params.join('&')}` : '';
    const headers = {};
    if (adminPasscode) headers['X-Admin-Passcode'] = adminPasscode;
    if (selectedEmployee && selectedEmployee.id) headers['X-Employee-Id'] = selectedEmployee.id;
    return fetchJson(`/api/material-sheets${qs}`, { headers });
  },
  createMaterialSheet: (data) => fetchJson('/api/material-sheets', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(selectedEmployee && selectedEmployee.id ? { 'X-Employee-Id': selectedEmployee.id } : {})
    },
    body: JSON.stringify(data)
  }),
  deleteMaterialSheet: (id) => {
    const headers = { 'Content-Type': 'application/json' };
    if (adminPasscode) headers['X-Admin-Passcode'] = adminPasscode;
    if (selectedEmployee && selectedEmployee.id) headers['X-Employee-Id'] = selectedEmployee.id;
    return fetchJson(`/api/material-sheets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ employeeId: selectedEmployee ? selectedEmployee.id : null })
    });
  },

  getMaterialTransactions: (employeeId) => {
    let url = '/api/materials';
    if (employeeId) url += '?employeeId=' + encodeURIComponent(employeeId);
    return fetchJson(url, { headers: { 'X-Admin-Passcode': adminPasscode } });
  },
  addMaterialTransaction: (data) => fetchJson('/api/materials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }),
  verifyMaterialTransaction: (id, data) => fetchJson(`/api/materials/${id}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),
  approveMaterialTransaction: (id, data) => fetchJson(`/api/materials/${id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode, 'X-Senior-Passcode': data.seniorPasscode || '' },
    body: JSON.stringify(data)
  }),
  rejectMaterialTransaction: (id, data) => fetchJson(`/api/materials/${id}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
    body: JSON.stringify(data)
  }),

  rejectFormSubmission: (id) => fetchJson(`/api/forms/${id}/reject`, { method: 'POST' })
};

// ==========================================================================
// TOAST NOTIFICATIONS
// ==========================================================================
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  
  // Set icon based on type
  let iconSvg = '';
  if (type === 'success') {
    iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>`;
  } else if (type === 'error') {
    iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9.75 9.75l4.5 4.5m0-4.5l-4.5 4.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>`;
  } else {
    iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 11.517 1.367l-.517.257a1.25 1.25 0 11-.04-1.604z" /></svg>`;
  }

  toast.innerHTML = `
    <div class="loc-icon">${iconSvg}</div>
    <div class="toast-msg">${message}</div>
  `;
  container.appendChild(toast);
  
  // Slide out after 3.5s
  setTimeout(() => {
    toast.style.animation = 'slideIn 0.3s reverse forwards';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// ==========================================================================
// DYNAMIC LIVE CLOCK
// ==========================================================================
function initClock() {
  const timeEl = document.getElementById('live-time');
  const dateEl = document.getElementById('live-date');
  
  function updateTime() {
    const now = new Date();
    timeEl.innerText = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    dateEl.innerText = now.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }
  
  updateTime();
  setInterval(function () { if (!document.hidden && !window.__APP_ASLEEP) updateTime(); }, 1000); // skip repaint while tab hidden or asleep (CPU)
}

// Helper: YYYY-MM-DD local format (in Asia/Karachi PKT timezone)
function getLocalDateString(dateInput = new Date()) {
  try {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (isNaN(d.getTime())) return new Date().toISOString().split('T')[0];
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Karachi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    return formatter.format(d);
  } catch (err) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    const offset = d.getTimezoneOffset();
    const adjustedDate = new Date(d.getTime() - (offset * 60 * 1000));
    return adjustedDate.toISOString().split('T')[0];
  }
}

function getCurrentMonthString() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function tsoEscapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatWorkDateDisplay(isoDate) {
  if (!isoDate) return '-';
  const parts = String(isoDate).split('-');
  if (parts.length === 3) return `${parts[2]}-${parts[1]}-${parts[0]}`;
  return isoDate;
}

function formatMonthYearLabel(isoDateOrMonth) {
  if (!isoDateOrMonth) return { monthName: '', year: '', combined: '' };
  const parts = String(isoDateOrMonth).split('-');
  const year = parts[0] || '';
  const monthIdx = parseInt(parts[1], 10) - 1;
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthName = (monthIdx >= 0 && monthIdx < 12) ? months[monthIdx] : '';
  return { monthName, year, combined: monthName && year ? `${monthName} ${year}` : (isoDateOrMonth || '') };
}

function computeMaterialRemainingSuggestion(receivedStr, consumedStr) {
  const r = String(receivedStr || '').trim();
  const c = String(consumedStr || '').trim();
  if (!r || !c) return null;
  const rx = /^(\d+(?:\.\d+)?)\s*(.*)$/;
  const mr = r.match(rx);
  const mc = c.match(rx);
  if (!mr || !mc) return null;
  const rNum = parseFloat(mr[1]);
  const cNum = parseFloat(mc[1]);
  if (isNaN(rNum) || isNaN(cNum)) return null;
  const rUnit = (mr[2] || '').trim();
  const cUnit = (mc[2] || '').trim();
  if (rUnit && cUnit && rUnit.toLowerCase() !== cUnit.toLowerCase()) return null;
  const diff = Math.round((rNum - cNum) * 100) / 100;
  const unit = rUnit || cUnit;
  return unit ? `${diff} ${unit}` : String(diff);
}

function formatRemarksBadge(remark) {
  if (!remark) return '<span class="text-muted">—</span>';
  const raw = String(remark).trim();
  const upper = raw.toUpperCase();
  const cls = {
    COMPLETE: 'remarks-complete',
    COMPLETED: 'remarks-complete',
    'IN PROGRESS': 'remarks-in-progress',
    VISIT: 'remarks-visit',
    COMPLICATIONS: 'remarks-complications',
    PENDING: 'remarks-pending',
    'ON HOLD': 'remarks-on-hold'
  }[upper] || '';
  const safe = tsoEscapeHtml(raw);
  return cls
    ? `<span class="remarks-badge ${cls}">${safe}</span>`
    : safe;
}

// Helper: Format datetime for table display
function formatDateTime(isoString) {
  if (!isoString) return '-';
  const d = new Date(isoString);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function isLeaveRecord(recordOrNotes) {
  const notes = typeof recordOrNotes === 'string' ? recordOrNotes : (recordOrNotes?.performanceNotes || '');
  return String(notes).trim().toUpperCase().startsWith('LEAVE');
}

// ==========================================================================
// GEOLOCATION VERIFICATION
// ==========================================================================
function fetchLocation() {
  const locCard = document.getElementById('location-card');
  const locTitle = document.getElementById('loc-status-title');
  const locText = document.getElementById('loc-status-text');
  const locIcon = document.getElementById('loc-icon-indicator');
  const btnRetry = document.getElementById('btn-retry-location');
  const mapContainer = document.getElementById('map-container');

  // ⚠️ ALWAYS clear cached location at the start so stale data never allows clock-in
  userLocation = null;

  locCard.className = 'location-status-card';
  locIcon.className = 'loc-icon spinner';
  locTitle.innerText = 'Detecting GPS Location...';
  locText.innerText = 'Location is required to clock in. Please wait...';
  btnRetry.classList.add('hidden');
  if (mapContainer) mapContainer.classList.add('hidden');

  // Immediately disable clock-in while GPS is being fetched
  updateClockButtonsDisabledState(false);

  if (!navigator.geolocation) {
    locCard.classList.add('error');
    locIcon.className = 'loc-icon';
    locTitle.innerText = '📍 Location Required';
    locText.innerText = 'Your device or browser does not support GPS. Location is required to clock in.';
    btnRetry.classList.add('hidden');
    // userLocation stays null — clock-in remains disabled
    updateClockButtonsDisabledState(false);
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (position) => {
      userLocation = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy
      };

      locCard.classList.add('success');
      locIcon.className = 'loc-icon';
      locTitle.innerText = '✅ GPS Location Secured';
      locText.innerText = `Coordinates: ${userLocation.latitude.toFixed(5)}, ${userLocation.longitude.toFixed(5)} (±${Math.round(userLocation.accuracy)}m)`;

      if (mapContainer) {
        mapContainer.innerHTML = `<iframe width="100%" height="100%" frameborder="0" scrolling="no" marginheight="0" marginwidth="0" src="https://www.openstreetmap.org/export/embed.html?bbox=${userLocation.longitude-0.005},${userLocation.latitude-0.005},${userLocation.longitude+0.005},${userLocation.latitude+0.005}&layer=mapnik&marker=${userLocation.latitude},${userLocation.longitude}"></iframe>`;
        mapContainer.classList.remove('hidden');
      }

      // Location confirmed — now enable clock-in
      updateClockButtonsDisabledState(false);
    },
    (error) => {
      userLocation = null; // ensure it stays null
      locCard.classList.add('error');
      locIcon.className = 'loc-icon';
      btnRetry.classList.remove('hidden');
      if (mapContainer) mapContainer.classList.add('hidden');

      let errMsg = 'Location permission denied. Please enable GPS/Location in your device settings.';
      if (error.code === error.POSITION_UNAVAILABLE) {
        errMsg = 'Location unavailable. Please enable GPS and try again.';
      } else if (error.code === error.TIMEOUT) {
        errMsg = 'Location request timed out. Please enable GPS and tap Retry.';
      }

      locTitle.innerText = '📍 Location Required';
      locText.innerText = `${errMsg} Clock In is blocked until location is enabled.`;

      // Location failed — clock-in must stay disabled
      updateClockButtonsDisabledState(false);
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
  );
}

// Enable/disable clock buttons from employee selection, shift status, and GPS location
function updateClockButtonsDisabledState(disableAll = false) {
  const btnIn = document.getElementById('btn-clock-in');
  const btnOut = document.getElementById('btn-clock-out');
  if (!btnIn || !btnOut) return;

  if (disableAll || !selectedEmployee) {
    btnIn.disabled = true;
    btnOut.disabled = true;
    return;
  }

  // Location is required for clock-in (must have valid coordinates)
  const locationReady = !!(userLocation && typeof userLocation.latitude === 'number' && typeof userLocation.longitude === 'number');

  if (selectedEmployee.status === 'IN') {
    btnIn.disabled = true;
    btnOut.disabled = false;
    btnIn.title = 'Shift currently active';
    btnOut.title = 'Click to clock out';
  } else {
    // Both Clock In and Clock Out are ALLOWED at all times!
    // Employees are never blocked from clocking in or out.
    btnIn.disabled = false;
    btnOut.disabled = false;
    btnIn.title = !locationReady ? 'Location required to clock in' : 'Click to clock in';
    btnOut.title = 'Click to clock out / record shift details';
  }
}

// Helper status badges
function updateEmployeeStatusBadge(status, isCompletedToday = false) {
  const badge = document.getElementById('selected-employee-status');
  const activeShiftCard = document.getElementById('active-shift-card');
  if (!badge) return;
  
  if (status === 'IN') {
    badge.innerText = 'Clocked In';
    badge.className = 'status-indicator status-in';
    if (activeShiftCard) activeShiftCard.classList.remove('hidden');
  } else if (status === 'LEAVE') {
    badge.innerText = 'On Leave';
    badge.className = 'status-indicator status-out';
    if (activeShiftCard) activeShiftCard.classList.add('hidden');
    stopShiftTimer();
  } else if (isCompletedToday || (selectedEmployee && selectedEmployee.isCompletedToday)) {
    badge.innerText = 'Attendance Completed Today';
    badge.className = 'status-indicator status-out';
    if (activeShiftCard) activeShiftCard.classList.add('hidden');
    stopShiftTimer();
  } else {
    badge.innerText = 'Clocked Out';
    badge.className = 'status-indicator status-out';
    if (activeShiftCard) activeShiftCard.classList.add('hidden');
    stopShiftTimer();
  }
}

// ==========================================================================
// INDIVIDUAL SHIFT DURATION TRACKER
// ==========================================================================
function startShiftTimer(clockInIsoString) {
  if (activeShiftTimer) clearInterval(activeShiftTimer);
  
  const startTime = new Date(clockInIsoString);
  const durationVal = document.getElementById('shift-duration');
  
  function updateTicker() {
    const now = new Date();
    const diffMs = now - startTime;
    const diffMins = Math.floor(diffMs / (1000 * 60));
    const hours = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    
    if (hours > 0) {
      durationVal.innerText = `${hours}h ${mins}m`;
    } else {
      durationVal.innerText = `${mins}m`;
    }
  }
  
  updateTicker();
  activeShiftTimer = setInterval(function () { if (!document.hidden && !window.__APP_ASLEEP) updateTicker(); }, 20000); // Update every 20 seconds
}

function stopShiftTimer() {
  if (activeShiftTimer) {
    clearInterval(activeShiftTimer);
    activeShiftTimer = null;
  }
  document.getElementById('shift-duration').innerText = '0m';
}

// ==========================================================================
// EMPLOYEES PORTAL HANDLERS
// ==========================================================================

// Load employee list into sidebar and select matching ID if specified
async function loadEmployeesList(selectedId = null) {
  try {
    const fetched = await API.getEmployees();
    if (Array.isArray(fetched) && fetched.length > 0) {
      allEmployees = fetched;
      Store.saveEmployees(allEmployees);
    } else {
      const cached = (typeof Store !== 'undefined' && Store.loadEmployees) ? Store.loadEmployees() : null;
      if (cached && cached.length > 0) {
        allEmployees = cached;
      } else {
        allEmployees = fetched || [];
      }
    }
    renderEmployeePortalList(allEmployees);
    
    if (selectedId) {
      const refreshed = allEmployees.find(e => e.id === selectedId);
      if (refreshed) {
        selectEmployee(refreshed);
      }
    }
  } catch (err) {
    // Fallback to cached employees from localStorage
    const cached = Store.loadEmployees();
    if (cached && cached.length > 0) {
      allEmployees = cached;
      renderEmployeePortalList(allEmployees);
      showToast('Loaded employee list from cache', 'info');
    } else {
      showToast('Failed to load employee list', 'error');
    }
  }
}

// Search filtering on staff list
function filterPortalEmployees(searchText) {
  const query = searchText.toLowerCase().trim();
  const filtered = allEmployees.filter(e => 
    e.name.toLowerCase().includes(query) || 
    (e.role && e.role.toLowerCase().includes(query))
  );
  renderEmployeePortalList(filtered);
}

// Render employee list elements
function renderEmployeePortalList(list) {
  const ul = document.getElementById('portal-employee-list');
  ul.innerHTML = '';
  
  if (list.length === 0) {
    ul.innerHTML = '<li class="list-empty">No employees found.</li>';
    return;
  }
  
  list.forEach(emp => {
    const li = document.createElement('li');
    li.dataset.id = emp.id;
    if (selectedEmployee && selectedEmployee.id === emp.id) {
      li.className = 'selected';
    }
    
    // Icon badge indicating current status
    const statusDot = emp.status === 'IN' 
      ? '<span class="status-indicator status-in" style="font-size:0.6rem; padding: 0.1rem 0.35rem;">IN</span>' 
      : '<span class="status-indicator status-out" style="font-size:0.6rem; padding: 0.1rem 0.35rem;">OUT</span>';

    li.innerHTML = `
      <div style="flex:1; min-width:0;">
        <div class="emp-name" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(emp.name)}</div>
        <div class="emp-role">${escapeHtml(emp.role || 'Staff')}</div>
      </div>
      <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
        ${statusDot}
      </div>
    `;
    
    li.addEventListener('click', () => clickEmployeeFromList(emp));
    ul.appendChild(li);
  });
}

// Select employee profile and inspect status
async function selectEmployee(employee) {
  selectedEmployee = employee;
  
  // Highlight in sidebar
  document.querySelectorAll('#portal-employee-list li').forEach(li => {
    li.classList.remove('selected');
    if (li.dataset.id === employee.id) {
      li.classList.add('selected');
    }
  });

  // Switch Panel Card View
  document.getElementById('clock-card-placeholder').classList.add('hidden');
  const contentCard = document.getElementById('clock-card-content');
  contentCard.classList.remove('hidden');

  // Fill Employee details
  document.getElementById('selected-employee-name').innerText = employee.name;
  document.getElementById('selected-employee-role').innerText = employee.role || 'Staff';
  
  // Initials Avatar
  const initials = employee.name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
  document.getElementById('employee-avatar').innerText = initials;

  // Sync active status state
  updateEmployeeStatusBadge(employee.status);
  
  // Get location
  if (!userLocation) {
    fetchLocation();
  } else {
    updateClockButtonsDisabledState(false);
  }

  // Load today's history logs
  const leaveDateInput = document.getElementById('leave-date');
  if (leaveDateInput && !leaveDateInput.value) {
    leaveDateInput.value = getLocalDateString();
  }
  await loadSelectedEmployeeLogs(employee.id);
  checkAndShowLinkExpiryNotice(employee);
  // Start polling for unread admin messages and request notification permission
  requestBrowserNotificationPermission();
  startMessageNotificationPolling(employee.id);
}

// Helper status badges
function updateEmployeeStatusBadge(status) {
  const badge = document.getElementById('selected-employee-status');
  const activeShiftCard = document.getElementById('active-shift-card');
  
  if (status === 'IN') {
    badge.innerText = 'Clocked In';
    badge.className = 'status-indicator status-in';
    activeShiftCard.classList.remove('hidden');
  } else if (status === 'LEAVE') {
    badge.innerText = 'On Leave';
    badge.className = 'status-indicator status-out';
    activeShiftCard.classList.add('hidden');
    stopShiftTimer();
  } else {
    badge.innerText = 'Clocked Out';
    badge.className = 'status-indicator status-out';
    activeShiftCard.classList.add('hidden');
    stopShiftTimer();
  }
}

// Load personal checkins list
async function loadSelectedEmployeeLogs(employeeId) {
  const timeline = document.getElementById('employee-log-today');
  timeline.innerHTML = '<div class="timeline-empty">Loading logs...</div>';
  
  try {
    const res = await API.getAttendanceStatus(employeeId);
    const record = res.activeRecord;
    const isActiveShift = record && !record.clockOutTime;
    const isLeave = record && isLeaveRecord(record);

    if (isLeave) {
      selectedEmployee.status = 'LEAVE';
      selectedEmployee.isCompletedToday = false;
      updateEmployeeStatusBadge('LEAVE');
      stopShiftTimer();
      document.getElementById('shift-start-time').innerText = '-';

      timeline.innerHTML = `
        <div class="timeline-item">
          <div class="timeline-times">
            <div class="time-box">
              <span class="time-label">Leave Applied</span>
              <span class="time-value">${record.date || '-'}</span>
            </div>
            <span class="time-arrow">➔</span>
            <div class="time-box">
              <span class="time-label">Status</span>
              <span class="time-value" style="color: var(--color-warning);">Marked as Leave</span>
            </div>
          </div>
          <div class="timeline-duration" style="background-color: rgba(245, 158, 11, 0.16); color: var(--color-warning);">
            Leave
          </div>
        </div>
      `;
    } else if (isActiveShift) {
      selectedEmployee.status = 'IN';
      selectedEmployee.isCompletedToday = false;
      updateEmployeeStatusBadge('IN');
      document.getElementById('shift-start-time').innerText = formatDateTime(record.clockInTime);
      startShiftTimer(record.clockInTime);

      timeline.innerHTML = `
        <div class="timeline-item">
          <div class="timeline-times">
            <div class="time-box">
              <span class="time-label">Clocked In</span>
              <span class="time-value">${formatDateTime(record.clockInTime)}</span>
            </div>
            <span class="time-arrow">➔</span>
            <div class="time-box">
              <span class="time-label">Clocked Out</span>
              <span class="time-value" style="color: var(--text-muted);">Active...</span>
            </div>
          </div>
          <div class="timeline-duration" style="background-color: var(--color-indigo-alpha); color: #fff;">
            Active
          </div>
        </div>
      `;
    } else if (record && record.clockOutTime) {
      selectedEmployee.status = 'OUT';
      selectedEmployee.isCompletedToday = true;
      updateEmployeeStatusBadge('OUT', true);
      stopShiftTimer();
      document.getElementById('shift-start-time').innerText = '-';

      timeline.innerHTML = `
        <div class="timeline-item">
          <div class="timeline-times">
            <div class="time-box">
              <span class="time-label">Clocked In</span>
              <span class="time-value">${formatDateTime(record.clockInTime)}</span>
            </div>
            <span class="time-arrow">➔</span>
            <div class="time-box">
              <span class="time-label">Clocked Out</span>
              <span class="time-value">${formatDateTime(record.clockOutTime)}</span>
            </div>
          </div>
          <div class="timeline-duration">
            ${record.duration}m
          </div>
        </div>
      `;
    } else {
      selectedEmployee.status = 'OUT';
      selectedEmployee.isCompletedToday = false;
      updateEmployeeStatusBadge('OUT', false);
      stopShiftTimer();
      document.getElementById('shift-start-time').innerText = '-';
      timeline.innerHTML = '<div class="timeline-empty">No check-ins logged today. Ready to clock in!</div>';
    }

    await loadEmployeeLeaveRequests();
    updateClockButtonsDisabledState(false);
  } catch (err) {
    timeline.innerHTML = '<div class="timeline-empty">Failed to load shifts.</div>';
    await loadEmployeeLeaveRequests();
    updateClockButtonsDisabledState(false);
  }
}

async function handleLeaveApplicationSubmit(e) {
  e.preventDefault();
  if (!selectedEmployee) return;

  const leaveDate = document.getElementById('leave-date').value;
  const leaveType = document.getElementById('leave-type').value;
  const leaveReason = document.getElementById('leave-reason').value.trim();
  const leaveNotes = document.getElementById('leave-notes').value.trim();

  if (!leaveDate || !leaveReason) {
    showToast('Leave date and reason are required', 'error');
    return;
  }

  try {
    const payload = {
      employeeId: selectedEmployee.id,
      employeeName: selectedEmployee.name,
      formType: 'Leave',
      formData: {
        leaveDate,
        leaveType,
        reason: leaveReason,
        notes: leaveNotes
      }
    };

    const res = await API.saveFormSubmission(payload);
    if (res.success || res.submission) {
      showToast('Leave application submitted successfully', 'success');
      document.getElementById('form-leave-application').reset();
      document.getElementById('leave-date').value = getLocalDateString();
      await loadSelectedEmployeeLogs(selectedEmployee.id);
    } else {
      showToast(res.error || 'Failed to submit leave application', 'error');
    }
  } catch (err) {
    console.error('Leave submission error:', err);
    showToast(err.message || 'Network error while saving leave application', 'error');
  }
}

async function loadEmployeeLeaveRequests() {
  if (!selectedEmployee) return;

  try {
    const response = await API.getFormSubmissions(selectedEmployee.id, 'Leave');
    const submissions = Array.isArray(response) ? response : [];
    const tbody = document.querySelector('#emp-leave-table tbody');
    tbody.innerHTML = '';

    if (submissions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="table-empty">No leave applications submitted yet.</td></tr>';
      return;
    }

    submissions.forEach((sub, idx) => {
      const tr = document.createElement('tr');
      const submittedDate = sub.submittedAt ? new Date(sub.submittedAt).toLocaleDateString() : '-';
      const leaveDate = sub.formData?.leaveDate || '-';
      const leaveType = sub.formData?.leaveType || 'Leave';
      const leaveReason = sub.formData?.reason || '-';
      const leaveNotes = sub.formData?.notes || '-';

      tr.innerHTML = `
        <td class="col-sn">${idx + 1}</td>
        <td>${leaveDate}</td>
        <td><span class="badge-role">${leaveType}</span></td>
        <td>${leaveReason}</td>
        <td>${leaveNotes}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    console.error(err);
    const tbody = document.querySelector('#emp-leave-table tbody');
    tbody.innerHTML = '<tr><td colspan="5" class="table-empty">Failed to load leave requests.</td></tr>';
  }
}

// Clock In trigger — always gets FRESH location at click time
async function handleClockIn() {
  if (!selectedEmployee) return;

  const originalBtn = document.getElementById('btn-clock-in');
  const btnText = originalBtn.querySelector('.btn-text-large');

  // Hard block: no location = no clock-in, period
  if (!userLocation) {
    showToast('📍 Please turn on your location first to clock in', 'error');
    const locCard = document.getElementById('location-card');
    if (locCard) locCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  // Re-verify location is STILL active right now (not stale from earlier)
  btnText.innerText = 'VERIFYING LOCATION...';
  originalBtn.disabled = true;

  const freshLocation = await new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });

  if (!freshLocation) {
    // Location was turned off between page load and clicking clock-in
    userLocation = null;
    updateClockButtonsDisabledState(false);
    btnText.innerText = 'CLOCK IN';
    showToast('📍 Location is OFF. Please turn on your location to clock in', 'error');
    const locCard = document.getElementById('location-card');
    if (locCard) {
      locCard.className = 'location-status-card error';
      document.getElementById('loc-status-title').innerText = '📍 Location Required';
      document.getElementById('loc-status-text').innerText = 'Location was turned off. Please enable GPS and tap Retry.';
      document.getElementById('btn-retry-location').classList.remove('hidden');
      locCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return;
  }

  // ✅ Fresh location confirmed — proceed with clock-in
  userLocation = freshLocation;
  btnText.innerText = 'CLOCKING IN...';
  updateClockButtonsDisabledState(true);

  try {
    const res = await API.clockIn(selectedEmployee.id, userLocation);
    if (res.success) {
      if (res.isLate) {
        showLateArrivalModal(res);
      } else {
        showToast(`Clock In successful for ${selectedEmployee.name}`, 'success');
      }
      selectedEmployee.status = 'IN';
      updateEmployeeStatusBadge('IN');
      await loadEmployeesList(selectedEmployee.id);
      updateClockButtonsDisabledState(false);
    } else {
      showToast(res.error || 'Clock in failed', 'error');
      updateClockButtonsDisabledState(false);
    }
  } catch (err) {
    if (err && err.payload && err.payload.code === 'DOCS_REQUIRED' && typeof window.openDocsPrompt === 'function') {
      window.openDocsPrompt(selectedEmployee);
    } else {
      showToast('Network error during clock in', 'error');
    }
    updateClockButtonsDisabledState(false);
  } finally {
    btnText.innerText = 'CLOCK IN';
  }
}

function updateClockOutMonthYearDisplay() {
  const dateVal = document.getElementById('clockout-date')?.value || getLocalDateString();
  const myEl = document.getElementById('clockout-month-year');
  if (myEl) {
    const info = formatMonthYearLabel(dateVal);
    myEl.value = info.combined;
  }
}

function updateClockOutMaterialRemaining() {
  const recvEl = document.getElementById('clockout-material-received');
  const consEl = document.getElementById('clockout-material-consumed');
  const remEl = document.getElementById('clockout-material-remaining');
  if (!recvEl || !consEl || !remEl) return;
  const suggestion = computeMaterialRemainingSuggestion(recvEl.value, consEl.value);
  if (suggestion !== null) {
    remEl.value = suggestion;
  }
}

async function openClockOutModal() {
  const modal = document.getElementById('clockout-modal');
  if (!modal) return;
  modal.classList.remove('hidden');

  const todayStr = getLocalDateString();
  const dateEl = document.getElementById('clockout-date');
  const empNameEl = document.getElementById('clockout-employee-name');
  const siteEl = document.getElementById('clockout-site-name');
  const vendorNameEl = document.getElementById('clockout-vendor-name');
  const vendorContactEl = document.getElementById('clockout-vendor-contact');
  const notesEl = document.getElementById('performance-notes');
  const startBalEl = document.getElementById('clockout-starting-balance');
  const receivedEl = document.getElementById('clockout-received');
  const expenseEl = document.getElementById('clockout-expense');
  const balanceEl = document.getElementById('clockout-balance');
  const matRecvEl = document.getElementById('clockout-material-received');
  const matConsEl = document.getElementById('clockout-material-consumed');
  const matRemEl = document.getElementById('clockout-material-remaining');
  const statusEl = document.getElementById('clockout-status');

  if (dateEl) dateEl.value = todayStr;
  if (empNameEl) empNameEl.value = selectedEmployee ? selectedEmployee.name : '';
  updateClockOutMonthYearDisplay();

  if (siteEl) siteEl.value = '';
  if (vendorNameEl) vendorNameEl.value = '';
  if (vendorContactEl) vendorContactEl.value = '';
  if (notesEl) notesEl.value = '';
  if (startBalEl) startBalEl.value = '';
  if (receivedEl) receivedEl.value = '0';
  if (expenseEl) expenseEl.value = '0';
  if (balanceEl) balanceEl.value = '';
  if (matRecvEl) matRecvEl.value = '';
  if (matConsEl) matConsEl.value = '';
  if (matRemEl) matRemEl.value = '';
  if (statusEl) statusEl.value = 'Completed';
  resetClockOutPhoto();

  if (siteEl) siteEl.focus();

  if (selectedEmployee) {
    const currentMonthStr = todayStr.substring(0, 7);
    try {
      const records = await API.getWorkRecords(selectedEmployee.id, currentMonthStr);
      if (Array.isArray(records) && records.length) {
        if (typeof populateSiteAutocompleteSuggestions === 'function') {
          populateSiteAutocompleteSuggestions(records);
        }
        const todayRecord = records.find(r => r.date === todayStr);
        if (todayRecord) {
          if (siteEl && todayRecord.siteName) siteEl.value = todayRecord.siteName;
          if (vendorNameEl && todayRecord.vendorName) vendorNameEl.value = todayRecord.vendorName;
          if (vendorContactEl && todayRecord.vendorContact) vendorContactEl.value = todayRecord.vendorContact;
          if (notesEl && todayRecord.performedWork && todayRecord.performedWork !== 'Shift Completed') {
            notesEl.value = todayRecord.performedWork;
          }
          if (receivedEl && todayRecord.receivedAmount) receivedEl.value = todayRecord.receivedAmount;
          if (expenseEl && todayRecord.expenseAmount) expenseEl.value = todayRecord.expenseAmount;
          if (matRecvEl && (todayRecord.materialReceived || todayRecord.materialIssuance)) {
            matRecvEl.value = todayRecord.materialReceived || todayRecord.materialIssuance;
          }
          if (matConsEl && todayRecord.materialConsumed) matConsEl.value = todayRecord.materialConsumed;
          if (matRemEl && (todayRecord.materialRemaining || todayRecord.materialBalance)) {
            matRemEl.value = todayRecord.materialRemaining || todayRecord.materialBalance;
          }
          if (statusEl && (todayRecord.status || todayRecord.otherRemarks)) {
            const stVal = todayRecord.status || todayRecord.otherRemarks;
            const matchOpt = Array.from(statusEl.options).find(o => o.value.toLowerCase() === stVal.toLowerCase());
            statusEl.value = matchOpt ? matchOpt.value : stVal;
          }
        }
      }
    } catch (err) {}
  }

  await updateAutoCalculatedBalance(dateEl?.value || todayStr).catch(() => {});
}

function closeClockOutModal() {
  const modal = document.getElementById('clockout-modal');
  if (modal) modal.classList.add('hidden');
  resetClockOutPhoto();
}

function handleClockOut() {
  if (!selectedEmployee) {
    showToast('Please select an employee profile first', 'error');
    return;
  }
  openClockOutModal();
}

let isSubmittingClockOut = false;

async function submitClockOutDetails(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (isSubmittingClockOut) return;

  if (!selectedEmployee) {
    showToast('Please select an employee profile first', 'error');
    return;
  }

  isSubmittingClockOut = true;

  const dateVal = document.getElementById('clockout-date')?.value || getLocalDateString();
  const siteName = (document.getElementById('clockout-site-name')?.value || '').trim();
  const vendorName = (document.getElementById('clockout-vendor-name')?.value || '').trim();
  const vendorContact = (document.getElementById('clockout-vendor-contact')?.value || '').trim();
  let performanceNotes = (document.getElementById('performance-notes')?.value || '').trim();
  if (!performanceNotes) {
    performanceNotes = 'Shift Completed';
  }
  const receivedAmount = Number(document.getElementById('clockout-received')?.value) || 0;
  const expenseAmount = Number(document.getElementById('clockout-expense')?.value) || 0;
  const materialReceived = (document.getElementById('clockout-material-received')?.value || '').trim();
  const materialConsumed = (document.getElementById('clockout-material-consumed')?.value || '').trim();
  const materialRemaining = (document.getElementById('clockout-material-remaining')?.value || '').trim();
  const status = (document.getElementById('clockout-status')?.value || '').trim();

  const submitBtn = document.getElementById('btn-submit-clockout') || document.querySelector('#form-clockout-details button[type="submit"]');
  const originalBtnText = submitBtn ? submitBtn.innerText : 'Submit Clock Out & Save Sheet Entry';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerText = 'Submitting Clock Out...';
  }

  updateClockButtonsDisabledState(true);

  try {
    const res = await API.clockOut(
      selectedEmployee.id,
      userLocation,
      performanceNotes,
      receivedAmount,
      expenseAmount,
      selectedClockOutPhotoBase64,
      {
        date: dateVal,
        siteName,
        vendorName,
        vendorContact,
        workDescriptions: performanceNotes,
        materialReceived,
        materialConsumed,
        materialRemaining,
        status
      }
    );
    if (res && res.success) {
      showToast(`Clock out & Team/Site Overview saved for ${selectedEmployee.name}`, 'success');
      closeClockOutModal();
      selectedEmployee.status = 'OUT';
      selectedEmployee.isCompletedToday = true;
      updateEmployeeStatusBadge('OUT', true);
      await loadEmployeesList(selectedEmployee.id);
      updateClockButtonsDisabledState(false);
      // Keep Work & Payment view in sync immediately
      loadEmployeeWorkRecords().catch(() => {});
    } else {
      showToast((res && res.error) || 'Clock out failed', 'error');
      updateClockButtonsDisabledState(false);
    }
  } catch (err) {
    showToast('Error during clock out: ' + (err.message || 'Network error'), 'error');
    updateClockButtonsDisabledState(false);
  } finally {
    isSubmittingClockOut = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerText = originalBtnText;
    }
  }
}

// ==========================================================================
// ADMIN DASHBOARD & VERIFICATION SYSTEM
// ==========================================================================

// Authenticate passcode
async function handleAdminAuthSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('auth-passcode');
  const passcode = (input ? input.value : '').trim();
  const errorMsg = document.getElementById('auth-error-msg');
  
  errorMsg.classList.add('hidden');
  
  if (!passcode) {
    errorMsg.textContent = 'Please enter admin passcode.';
    errorMsg.classList.remove('hidden');
    if (input) input.focus();
    return;
  }
  
  try {
    const res = await API.verifyPasscode(passcode);
    if (res && res.success) {
      adminPasscode = passcode;
      // Do not store admin passcode in persistent localStorage
      try {
        localStorage.removeItem('attendance_admin_passcode');
        if (typeof Store !== 'undefined' && Store.clearPasscode) {
          Store.clearPasscode();
        }
      } catch (e) {}
      if (input) input.value = '';
      closeAdminAuthModal();
      
      // Unlock view
      switchView('admin');
      showToast('Admin access granted', 'success');
    } else {
      errorMsg.textContent = (res && res.error) || 'Incorrect passcode.';
      errorMsg.classList.remove('hidden');
      if (input) input.focus();
    }
  } catch (err) {
    const msg = (err && err.payload && err.payload.error) || (err && err.message) || 'Incorrect passcode.';
    errorMsg.textContent = msg;
    errorMsg.classList.remove('hidden');
    if (input) input.focus();
  }
}

// Navigation switcher
function switchView(viewName) {
  currentView = viewName;
  const employeeSec = document.getElementById('employee-portal-view');
  const adminSec = document.getElementById('admin-panel-view');
  const billSec = document.getElementById('bill-submission-view');
  const toggleBtn = document.getElementById('btn-toggle-portal');
  const btnText = toggleBtn.querySelector('.btn-text');

  if (billSec) billSec.classList.remove('active');
  if (toggleBtn) toggleBtn.style.display = '';
  
  if (viewName === 'admin') {
    employeeSec.classList.remove('active');
    adminSec.classList.add('active');
    btnText.innerText = 'Employee Portal';
    
    // Force set active sidebar tab
    switchAdminTab(currentAdminTab);
  } else {
    adminSec.classList.remove('active');
    employeeSec.classList.add('active');
    btnText.innerText = 'Admin Panel';
    
    // Clear admin passcode to log out session on view return
    adminPasscode = '';
    // Clear persisted passcode
    if (typeof Store !== 'undefined' && Store.savePasscode) {
      Store.savePasscode('');
    }
    localStorage.removeItem('attendance_admin_passcode');
    
    // Reload portal listings
    loadEmployeesList(selectedEmployee ? selectedEmployee.id : null);
  }
}

// Switch within Admin panels tabs
async function switchAdminTab(tabId) {
  currentAdminTab = tabId;

  // Auto-collapse mobile admin menu when selecting any tab
  const adminSb = document.getElementById('admin-sidebar');
  if (adminSb) adminSb.classList.remove('mobile-nav-open');
  const toggleBtn = document.getElementById('btn-toggle-admin-nav');
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
  
  // Highlight Sidebar Link
  document.querySelectorAll('.sidebar-nav .nav-link').forEach(btn => {
    btn.classList.remove('active');
    if (btn.getAttribute('data-tab') === tabId) {
      btn.classList.add('active');
    }
  });

  // Display Tab Content Pane
  document.querySelectorAll('.admin-body .tab-pane').forEach(pane => {
    pane.classList.remove('active');
  });
  const targetPane = document.getElementById(tabId);
  if (targetPane) {
    targetPane.classList.remove('hidden');
    targetPane.classList.add('active');
  }

  // Trigger API loads depending on selected tab
  if (tabId === 'tab-dashboard') {
    await loadAdminDashboard();
  } else if (tabId === 'tab-roster') {
    await loadAdminRoster();
  } else if (tabId === 'tab-workrecords') {
    await loadAdminWorkRecords();
  } else if (tabId === 'tab-progress') {
    await loadWorkProgress();
  } else if (tabId === 'tab-settings') {
    await loadAdminSettings();
  } else if (tabId === 'tab-forms') {
    await loadAdminForms();
  } else if (tabId === 'tab-evaluations') {
    await loadEvaluations();
  } else if (tabId === 'tab-monthly-summary') {
    await loadAndRenderMonthlySummary();
  } else if (tabId === 'tab-comments') {
    await loadAdminComments();
  } else if (tabId === 'tab-salary') {
    await loadSalarySheet();
  } else if (tabId === 'tab-bills') {
    await loadAdminBills();
  } else if (tabId === 'tab-material-management') {
    await loadAdminMaterialSheets();
  } else if (tabId === 'tab-emergency-salary') {
    const picker = document.getElementById('emerg-salary-month');
    const month = (picker && picker.value) || currentSalaryMonth || getCurrentMonthString();
    await loadEmergencySalaryGenerator(month);
  }
}

// TAB 1: Load Dashboard widgets & attendance list
let currentAttendanceLogs = []; // Cache logs for live filtering

async function loadAdminDashboard() {
  const statsEl = {
    total: document.getElementById('stat-total-staff'),
    currentIn: document.getElementById('stat-currently-in'),
    present: document.getElementById('stat-present-today'),
    absent: document.getElementById('stat-absent-today')
  };

  try {
    // 1. Fetch Stats
    const stats = await API.getStats();
    statsEl.total.innerText = stats.totalEmployees;
    statsEl.currentIn.innerText = stats.activePresent;
    statsEl.present.innerText = stats.presentToday;
    statsEl.absent.innerText = stats.absentToday;

    // Check pending bills notification badge and alert card
    await updateAdminPendingBillsNotification().catch(console.warn);
    
    // Update main company title if it differs
    if (stats.officeName) {
      document.getElementById('office-title').innerText = stats.officeName;
    }

    // 2. Fetch logs matching current date filter
    let dateFilter = document.getElementById('admin-date-filter').value;
    if (!dateFilter) {
      dateFilter = getLocalDateString();
      document.getElementById('admin-date-filter').value = dateFilter;
    }

    currentAttendanceLogs = await API.getAttendanceLogs(dateFilter);
    renderAttendanceLogsTable(currentAttendanceLogs);

  } catch (err) {
    showToast('Failed to update dashboard data', 'error');
  }
}

// Build table items for dashboard logs
function renderAttendanceLogsTable(logs) {
  const tbody = document.querySelector('#admin-logs-table tbody');
  tbody.innerHTML = '';
  
  if (logs.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="table-empty">No attendance records found for this date.</td></tr>';
    return;
  }

  logs.forEach(log => {
    const tr = document.createElement('tr');
    
    // Location maps links
    const renderLocationLink = (loc) => {
      if (!loc) return '<span class="text-muted" style="font-size: 0.8rem">No GPS</span>';
      return `
        <a href="https://www.google.com/maps?q=${loc.latitude},${loc.longitude}" target="_blank" class="map-link">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
            <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
          </svg>
          Map
        </a>
      `;
    };

    // Photo link rendering
    const renderPhotoLink = (img) => {
      if (!img) return '<span class="text-muted" style="font-size: 0.8rem">No Photo</span>';
      return `
        <button type="button" class="btn-view-photo" data-img="${img}" style="background:none;border:none;color:var(--color-primary);cursor:pointer;padding:0;font-size:0.9rem;text-decoration:underline;display:flex;align-items:center;gap:0.25rem;margin:0 auto;">
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" style="width:16px;height:16px;">
            <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
          </svg>
          View
        </button>
      `;
    };

    // Duration formatting
    let durationText = '-';
    if (log.duration !== null) {
      const hrs = Math.floor(log.duration / 60);
      const mins = log.duration % 60;
      durationText = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
    }

    const isLeave = isLeaveRecord(log);
    const statusCell = isLeave ? '<span class="badge-role" style="background: rgba(245, 158, 11, 0.16); color: var(--color-warning);">Leave</span>' : (log.clockOutTime ? 'Completed' : 'Active');
    const leaveLabel = isLeave ? 'Leave' : (log.clockOutTime ? formatDateTime(log.clockOutTime) : 'Active');
    const lateBadge = log.isLate ? `<span class="badge" style="background:rgba(239,68,68,0.2); color:#f87171; font-size:0.7rem; padding:1px 5px; border-radius:4px; font-weight:700; margin-left:4px;" title="Clocked in late (${log.lateMinutes || 0}m late)">LATE${log.lateMinutes ? ` (${log.lateMinutes}m)` : ''}</span>` : '';

    tr.innerHTML = `
      <td><strong>${log.employeeName}</strong></td>
      <td><span class="badge-role">${log.role || 'Staff'}</span></td>
      <td>${log.date}</td>
      <td style="color: ${isLeave ? 'var(--color-warning)' : 'var(--color-success)'}">${isLeave ? '—' : `${formatDateTime(log.clockInTime)}${lateBadge}`}</td>
      <td style="color: ${isLeave ? 'var(--color-warning)' : (log.clockOutTime ? 'var(--color-danger)' : 'var(--text-muted)')}">
        ${leaveLabel}
      </td>
      <td><strong>${isLeave ? '0m' : durationText}</strong></td>
      <td>${isLeave ? '<span class="text-muted" style="font-size: 0.8rem">—</span>' : renderLocationLink(log.clockInLocation)}</td>
      <td>${isLeave ? '<span class="text-muted" style="font-size: 0.8rem">—</span>' : renderLocationLink(log.clockOutLocation)}</td>
      <td>${isLeave ? '<span class="text-muted" style="font-size: 0.8rem">Leave record</span>' : renderPhotoLink(log.image)}</td>
    `;
    
    // Bind photo click listeners
    tr.querySelectorAll('.btn-view-photo').forEach(btn => {
      btn.addEventListener('click', () => {
        openPhotoModal(btn.getAttribute('data-img'));
      });
    });
    
    tbody.appendChild(tr);
  });
}

// Filter logs list on search key
function filterAdminLogs(searchText) {
  const query = searchText.toLowerCase().trim();
  if (query === '') {
    renderAttendanceLogsTable(currentAttendanceLogs);
    return;
  }
  
  const filtered = currentAttendanceLogs.filter(log => 
    log.employeeName.toLowerCase().includes(query) || 
    (log.role && log.role.toLowerCase().includes(query))
  );
  renderAttendanceLogsTable(filtered);
}

// TAB 2: Roster profile listings
async function loadAdminRoster() {
  try {
    let [employees, todayLogs] = await Promise.all([
      API.getEmployees().catch(() => []),
      API.getAttendanceLogs(getLocalDateString()).catch(() => [])
    ]);
    if ((!employees || employees.length === 0) && typeof Store !== 'undefined' && Store.loadEmployees) {
      const cached = Store.loadEmployees();
      if (cached && cached.length > 0) employees = cached;
    }
    if (employees && employees.length > 0) {
      Store.saveEmployees(employees);
    }
    const tbody = document.querySelector('#admin-roster-table tbody');
    tbody.innerHTML = '';

    if (employees.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Roster is empty. Register a staff member.</td></tr>';
      return;
    }

    const isLeave = (r) => Boolean(r && String(r.performanceNotes || '').trim().toUpperCase().startsWith('LEAVE'));
    const todayMap = new Map();
    (todayLogs || []).forEach(log => {
      if (!isLeave(log)) {
        todayMap.set(log.employeeId, log);
      }
    });

    employees.forEach(emp => {
      const tr = document.createElement('tr');
      const formattedDate = new Date(emp.dateCreated).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
      
      const todayAtt = todayMap.get(emp.id);
      let statusBadge = '<span class="status-indicator status-out" style="background: rgba(148, 163, 184, 0.12); color: #94a3b8; border: 1px solid rgba(148, 163, 184, 0.25);">Not Checked In</span>';
      
      if (todayAtt) {
        if (todayAtt.clockInTime && !todayAtt.clockOutTime) {
          statusBadge = '<span class="status-indicator status-in" style="background: rgba(16, 185, 129, 0.15); color: #10b981; border: 1px solid rgba(16, 185, 129, 0.3);">🟢 Clocked In</span>';
        } else if (todayAtt.clockOutTime) {
          statusBadge = '<span class="status-indicator status-out" style="background: rgba(99, 102, 241, 0.15); color: #818cf8; border: 1px solid rgba(99, 102, 241, 0.3);">🔵 Clocked Out</span>';
        }
      }

      tr.innerHTML = `
        <td><strong>${escapeHtml(emp.name)}</strong></td>
        <td><span class="badge-role">${escapeHtml(emp.role || 'Staff')}</span></td>
        <td>
          <div style="display: flex; align-items: center; gap: 0.25rem;">
            <input type="text" class="roster-pin-input" data-id="${emp.id}" value="${emp.pin || '1234'}" maxlength="4" style="width: 50px; text-align: center; background: rgba(0,0,0,0.25); border: 1px solid var(--border-color); color: var(--color-warning); font-family: monospace; border-radius: 4px; padding: 0.15rem 0.25rem; font-size: 0.8rem; outline: none;">
            <button class="btn-update-pin" data-id="${emp.id}" style="background: none; border: none; color: var(--color-indigo); cursor: pointer; font-size: 0.75rem; font-weight: 600; text-decoration: underline;">Save</button>
          </div>
        </td>
        <td>${statusBadge}</td>
        <td>${formattedDate}</td>
        <td>
          <button class="btn btn-share-link" data-id="${emp.id}" style="padding: 0.25rem 0.5rem; font-size: 0.75rem; background-color: var(--color-indigo); border-color: rgba(99, 102, 241, 0.4); margin-right: 0.25rem;">
            Copy Link
          </button>
          <button class="btn btn-resend-link" data-id="${emp.id}" title="Generate a brand-new link for this employee (keeps all attendance history)" style="padding: 0.25rem 0.5rem; font-size: 0.75rem; background-color: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.4); color: #10b981; margin-right: 0.25rem; border-radius: 6px; cursor: pointer; font-weight: 600;">
            🔄 New Link
          </button>
          <button class="btn btn-danger btn-delete-emp" data-id="${emp.id}" style="padding: 0.25rem 0.5rem; font-size: 0.75rem;">
            Delete
          </button>
        </td>
      `;
      
      // Copy Link listener
 tr.querySelector('.btn-share-link').addEventListener('click', async (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        let token = emp.token;
        if (!token) {
          // Generate token via API if missing
          const res = await fetch(`/api/employees/${id}/generate-token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode }
          }).then(r => r.json());
          if (res.success) {
            token = res.link.split('token=')[1];
            emp.token = token; // update local object
          } else {
            showToast('Failed to generate token', 'error');
            return;
          }
        }
        const shareUrl = `${window.location.origin}/?mode=employee\&token=${token}`;
        navigator.clipboard.writeText(shareUrl).then(() => {
          showToast(`Direct login link copied for ${emp.name}!`, 'success');
        }).catch(err => {
          showToast('Failed to copy link automatically.', 'error');
        });
      });

      // 🔄 New Link listener — generates a NEW token WITHOUT deleting the employee
      tr.querySelector('.btn-resend-link').addEventListener('click', async (e) => {
        const id = e.currentTarget.getAttribute('data-id');
        if (!confirm(`Generate a NEW login link for ${emp.name}?\n\n✅ Their old link will be replaced with a brand-new one.\n✅ ALL their attendance history will be KEPT.\n\nThe new link will be copied to your clipboard so you can send it to them.`)) return;
        try {
          const res = await API.resetEmployeeToken(id);
          if (res && res.success) {
            emp.token = res.token;
            const newUrl = `${window.location.origin}/?mode=employee&token=${res.token}`;
            navigator.clipboard.writeText(newUrl).then(() => {
              showToast(`✅ New link generated & copied for ${emp.name}! Send it to them.`, 'success');
            }).catch(() => {
              prompt(`New link for ${emp.name} (copy this):`, newUrl);
            });
          } else {
            showToast((res && res.error) || 'Failed to generate new link', 'error');
          }
        } catch (err) {
          showToast(err.message || 'Connection error generating new link', 'error');
        }
      });

      // Delete listener
      tr.querySelector('.btn-delete-emp').addEventListener('click', (e) => {
        const id = e.currentTarget.getAttribute('data-id') || emp.id;
        handleDeleteEmployee(id, emp.name);
      });

      // Update PIN listener
      tr.querySelector('.btn-update-pin').addEventListener('click', async (e) => {
        const id = e.target.getAttribute('data-id');
        const input = tr.querySelector(`.roster-pin-input[data-id="${id}"]`);
        const newPin = input.value.trim();
        if (!/^\d{4}$/.test(newPin)) {
          showToast('PIN must be exactly 4 digits.', 'error');
          return;
        }
        try {
          const res = await fetch(`/api/employees/${id}/pin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Admin-Passcode': adminPasscode },
            body: JSON.stringify({ pin: newPin })
          }).then(r => r.json());
          
          if (res.success) {
            showToast(`PIN updated for ${emp.name}`, 'success');
            loadAdminRoster();
          } else {
            showToast(res.error || 'Failed to update PIN', 'error');
          }
        } catch (err) {
          showToast('Connection error updating PIN', 'error');
        }
      });

      tbody.appendChild(tr);
    });
  } catch (err) {
    showToast('Failed to load roster', 'error');
  }
}

// Confirmation dialog modal for deleting employee
function confirmDeleteEmployeeModal(name) {
  return new Promise((resolve) => {
    const modal = document.getElementById('modal-delete-employee');
    const cancelBtn = document.getElementById('btn-cancel-delete-employee');
    const confirmBtn = document.getElementById('btn-confirm-delete-employee');
    const textEl = document.getElementById('delete-employee-modal-text');

    if (!modal || !cancelBtn || !confirmBtn) {
      const ok = window.confirm(`Are you sure you want to delete "${name || 'this employee'}"?\n\n• They will be removed from the active roster and salary sheets.\n• All past historical records will remain safely preserved.\n\nClick OK to confirm.`);
      return resolve(ok);
    }

    if (textEl) {
      textEl.innerHTML = `Are you sure you want to delete <strong>${escapeHtml(name || 'this employee')}</strong>?<br><br><span style="font-size:0.85rem; color:#fca5a5;">They will be removed from the active roster and salary sheet. All past historical records will remain safely preserved.</span>`;
    }

    modal.classList.remove('hidden');

    const onKeydown = (e) => {
      if (e.key === 'Escape') cleanup(false);
    };
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };

    const cleanup = (result) => {
      modal.classList.add('hidden');
      cancelBtn.onclick = null;
      confirmBtn.onclick = null;
      modal.removeEventListener('click', onBackdrop);
      window.removeEventListener('keydown', onKeydown);
      resolve(result);
    };

    cancelBtn.onclick = () => cleanup(false);
    confirmBtn.onclick = () => cleanup(true);
    modal.addEventListener('click', onBackdrop);
    window.addEventListener('keydown', onKeydown);
  });
}

// Delete staff record (SOFT DELETE — all past data is preserved and visible in admin reports)
async function handleDeleteEmployee(id, name) {
  if (!id) {
    showToast('Employee ID is required', 'error');
    return;
  }

  const confirmed = await confirmDeleteEmployeeModal(name);
  if (!confirmed) return;

  try {
    const res = await API.deleteEmployee(id);
    if (res && res.success) {
      showToast(`✅ ${name || 'Employee'} deleted successfully. All past data is preserved.`, 'success');
      
      // 1. Immediately remove row from salary sheet if open and recalculate in-place
      const salRow = document.getElementById(`sal-row-${id}`);
      if (salRow) {
        salRow.remove();
        // Re-number remaining SR column sequentially
        const remainingRows = document.querySelectorAll('#salary-table-body tr[id^="sal-row-"]');
        remainingRows.forEach((row, index) => {
          const srCell = row.querySelector('td:first-child');
          if (srCell) srCell.textContent = index + 1;
        });
        updateSalarySummaryCards();
      }
      clearEmployeeSalaryDirty(id);

      // Clean local salary memory
      if (Array.isArray(currentSalaryEmployees)) {
        currentSalaryEmployees = currentSalaryEmployees.filter(e => e.id !== id);
      }
      if (window.currentFinalizedSalaryReport && Array.isArray(window.currentFinalizedSalaryReport.employees)) {
        window.currentFinalizedSalaryReport.employees = window.currentFinalizedSalaryReport.employees.filter(e => e.id !== id);
      }

      // 2. Also remove from admin roster table immediately if rendered
      const rosterBtn = document.querySelector(`#admin-roster-table [data-id="${id}"]`);
      if (rosterBtn) {
        const rosterTr = rosterBtn.closest('tr');
        if (rosterTr) rosterTr.remove();
      }

      // 3. Clear selected employee if this was the one open
      if (selectedEmployee && selectedEmployee.id === id) {
        selectedEmployee = null;
        localStorage.removeItem('loggedInEmployeeId');
        const cardContent = document.getElementById('clock-card-content');
        const cardPlaceholder = document.getElementById('clock-card-placeholder');
        if (cardContent) cardContent.classList.add('hidden');
        if (cardPlaceholder) cardPlaceholder.classList.remove('hidden');
      }

      // 4. If individual attendance select exists, remove employee option
      const indivSelect = document.getElementById('indiv-employee-select');
      if (indivSelect) {
        const opt = indivSelect.querySelector(`option[value="${id}"]`);
        if (opt) opt.remove();
      }

      // 5. Refresh background lists
      loadAdminRoster().catch(() => {});
      loadEmployeesList().catch(() => {});
    } else {
      const msg = (res && res.error) ? res.error : 'Failed to delete employee';
      showToast(`Error: ${msg}`, 'error');
    }
  } catch (err) {
    const msg = err.message || 'Connection error — please check your internet and try again';
    showToast(`Delete failed: ${msg}`, 'error');
    console.error('Delete employee error:', err);
  }
}

// Register new staff member
async function handleAddEmployeeSubmit(e) {
  e.preventDefault();
  const nameInput = document.getElementById('new-emp-name');
  const roleInput = document.getElementById('new-emp-role');
  
  const name = nameInput.value;
  const role = roleInput.value;

  try {
    const res = await API.addEmployee(name, role);
    if (res && (res.employee || res.id || res.name)) {
      const emp = res.employee || res;
      showToast(`Registered employee: ${emp.name}`, 'success');
      nameInput.value = '';
      roleInput.value = '';
      
      // Reload roster tab
      loadAdminRoster();
    } else {
      showToast(res.error || 'Registration failed', 'error');
    }
  } catch (err) {
    showToast('Connection error', 'error');
  }
}

// TAB 3: Load Office configurations
async function loadAdminSettings() {
  try {
    const res = await API.getSettings();
    document.getElementById('settings-office-name').value = res.officeName || 'My Office';
    document.getElementById('settings-passcode').value = ''; // Leave password empty for inputting a new one
    await loadWhatsAppSettings().catch(() => {});
  } catch (err) {
    showToast('Failed to retrieve settings', 'error');
  }
}

// Submit office settings
async function handleSettingsSubmit(e) {
  e.preventDefault();
  const officeNameInput = document.getElementById('settings-office-name');
  const passcodeInput = document.getElementById('settings-passcode');
  const officeName = (officeNameInput ? officeNameInput.value : '').trim();
  const newPasscode = (passcodeInput ? passcodeInput.value : '').trim();

  const updateBody = {};
  if (officeName) {
    updateBody.officeName = officeName;
  }
  if (newPasscode) {
    updateBody.adminPasscode = newPasscode;
  }

  if (Object.keys(updateBody).length === 0) {
    showToast('No changes to save', 'warning');
    return;
  }

  try {
    const res = await API.updateSettings(updateBody);
    if (res && res.success) {
      showToast('Settings saved successfully', 'success');
      
      // Update global titles
      if (res.settings && res.settings.officeName) {
        const titleEl = document.getElementById('office-title');
        if (titleEl) titleEl.innerText = res.settings.officeName;
      }
      
      if (newPasscode) {
        // If passcode changed, update in-memory session
        adminPasscode = newPasscode;
        try {
          localStorage.removeItem('attendance_admin_passcode');
        } catch (e) {}
        if (passcodeInput) passcodeInput.value = '';
      }
    } else {
      showToast((res && res.error) || 'Failed to update settings', 'error');
    }
  } catch (err) {
    console.error('Settings update error:', err);
    showToast((err && err.message) || 'Failed to update settings', 'error');
  }
}

// Export dashboard logs to CSV
function exportLogsToCSV() {
  if (currentAttendanceLogs.length === 0) {
    showToast('No logs to export', 'warning');
    return;
  }

  const dateFilter = document.getElementById('admin-date-filter').value;
  const headers = ['Employee Name', 'Role', 'Date', 'Clock In', 'Clock Out', 'Duration (Minutes)', 'Clock In Lat', 'Clock In Lng', 'Clock Out Lat', 'Clock Out Lng', 'Performance Notes', 'Money Spent (PKR)', 'Photo Attached'];
  
  const csvRows = [headers.join(',')];

  currentAttendanceLogs.forEach(log => {
    const inLat = log.clockInLocation ? log.clockInLocation.latitude : '';
    const inLng = log.clockInLocation ? log.clockInLocation.longitude : '';
    const outLat = log.clockOutLocation ? log.clockOutLocation.latitude : '';
    const outLng = log.clockOutLocation ? log.clockOutLocation.longitude : '';
    const duration = log.duration !== null ? log.duration : '';

    const row = [
      `"${log.employeeName.replace(/"/g, '""')}"`,
      `"${(log.role || 'Staff').replace(/"/g, '""')}"`,
      log.date,
      log.clockInTime ? new Date(log.clockInTime).toLocaleTimeString() : '',
      log.clockOutTime ? new Date(log.clockOutTime).toLocaleTimeString() : '',
      duration,
      inLat,
      inLng,
      outLat,
      outLng,
      `"${(log.performanceNotes || '').replace(/"/g, '""')}"`,
      log.moneySpent || 0,
      log.image ? 'Yes' : 'No'
    ];
    csvRows.push(row.join(','));
  });

  const csvContent = "data:text/csv;charset=utf-8," + encodeURIComponent(csvRows.join("\n"));
  const link = document.createElement("a");
  link.setAttribute("href", csvContent);
  link.setAttribute("download", `Attendance_Report_${dateFilter}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  
  showToast('Attendance report exported!', 'success');
}

// Export Attendance Logs to PDF (includes attached photos)
async function exportAttendanceLogsToPDF() {
  try {
    const dateFilter = document.getElementById('admin-date-filter').value;
    if (!dateFilter) {
      showToast('Please select a date first', 'warning');
      return;
    }
    const logs = await API.getAttendanceLogs(dateFilter);
    if (!logs || logs.length === 0) {
      showToast('No attendance records found for the selected date', 'warning');
      return;
    }

    showToast('Generating PDF report...', 'info');
    const now = new Date();
    const exportTimestamp = now.toLocaleString();
    const dateObj = new Date(dateFilter + 'T00:00:00');
    const dateDisplay = dateObj.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

    const printContainer = document.createElement('div');
    printContainer.className = 'pdf-report-wrapper';
    printContainer.style.cssText = 'font-family: Arial, sans-serif; color: #1a1a2e; padding: 24px;';

    let htmlContent = `
      <div style="text-align:center; border-bottom: 2px solid #6366f1; padding-bottom: 12px; margin-bottom: 16px;">
        <h1 style="margin:0; font-size:22px; color:#6366f1;">DAILY ATTENDANCE REPORT</h1>
        <div style="font-size:14px; color:#555; margin-top:4px;">${dateDisplay}</div>
        <div style="font-size:11px; color:#888;">Generated: ${exportTimestamp}</div>
        <div style="font-size:11px; color:#888;">Total Records: ${logs.length}</div>
      </div>
      <table style="width:100%; border-collapse:collapse; font-size:11px;">
        <thead>
          <tr style="background:#6366f1; color:#fff;">
            <th style="padding:7px 8px; text-align:left; border:1px solid #d1d5db;">Employee</th>
            <th style="padding:7px 8px; text-align:left; border:1px solid #d1d5db;">Role</th>
            <th style="padding:7px 8px; text-align:center; border:1px solid #d1d5db;">Clock In</th>
            <th style="padding:7px 8px; text-align:center; border:1px solid #d1d5db;">Clock Out</th>
            <th style="padding:7px 8px; text-align:center; border:1px solid #d1d5db;">Duration</th>
            <th style="padding:7px 8px; text-align:left; border:1px solid #d1d5db;">Performance Notes</th>
            <th style="padding:7px 8px; text-align:right; border:1px solid #d1d5db;">Spent</th>
            <th style="padding:7px 8px; text-align:center; border:1px solid #d1d5db;">Photo</th>
          </tr>
        </thead>
        <tbody>
    `;

    logs.forEach((log, i) => {
      const durationText = log.duration !== null
        ? (Math.floor(log.duration / 60) > 0 ? `${Math.floor(log.duration / 60)}h ${log.duration % 60}m` : `${log.duration % 60}m`)
        : 'Active';
      const notes = log.performanceNotes || '\u2014';
      const spent = log.moneySpent ? `PKR ${log.moneySpent.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'PKR 0.00';
      const bg = i % 2 === 0 ? '#f9fafb' : '#fff';

      let photoCell = '<span style="color:#9ca3af; font-size:10px;">None</span>';
      if (log.image) {
        photoCell = `<img src="${log.image}" style="max-width:180px; max-height:140px; border-radius:4px; border:1px solid #d1d5db; object-fit:contain;" />`;
      }

      htmlContent += `
        <tr style="background:${bg};">
          <td style="padding:6px 8px; border:1px solid #d1d5db; font-weight:600;">${log.employeeName}</td>
          <td style="padding:6px 8px; border:1px solid #d1d5db; color:#555;">${log.role || 'Staff'}</td>
          <td style="padding:6px 8px; border:1px solid #d1d5db; text-align:center; color:#059669;">${log.clockInTime ? new Date(log.clockInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '\u2014'}</td>
          <td style="padding:6px 8px; border:1px solid #d1d5db; text-align:center; color:#dc2626;">${log.clockOutTime ? new Date(log.clockOutTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '<em>Active</em>'}</td>
          <td style="padding:6px 8px; border:1px solid #d1d5db; text-align:center;">${durationText}</td>
          <td style="padding:6px 8px; border:1px solid #d1d5db; color:#374151; max-width:150px;">${notes}</td>
          <td style="padding:6px 8px; border:1px solid #d1d5db; text-align:right; font-weight:500;">${spent}</td>
          <td style="padding:6px 8px; border:1px solid #d1d5db; text-align:center; vertical-align:middle;">${photoCell}</td>
        </tr>
      `;
    });

    htmlContent += '</tbody></table>';

    const totalSpent = logs.reduce((s, l) => s + (l.moneySpent || 0), 0);
    htmlContent += `
      <div style="margin-top:14px; padding:10px; background:#f3f4f6; border-radius:6px; font-size:12px; display:flex; justify-content:space-between;">
        <span><strong>Total Spent:</strong> PKR ${totalSpent.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        <span><strong>Total Records:</strong> ${logs.length}</span>
      </div>
    `;

    printContainer.innerHTML = htmlContent;
    document.body.appendChild(printContainer);

    if (window.html2pdf) {
      const opt = {
        margin: [10, 10, 15, 10],
        filename: `Daily_Attendance_${dateFilter}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
        pagebreak: { mode: ['avoid-all', 'css', 'legacy'] }
      };
      await html2pdf().set(opt).from(printContainer).save();
      document.body.removeChild(printContainer);
      showToast('PDF downloaded successfully!', 'success');
    } else {
      showToast('html2pdf library offline. Opening browser print dialog...', 'info');
      window.print();
      document.body.removeChild(printContainer);
    }
  } catch (err) {
    console.error('Error generating attendance PDF:', err);
    showToast('Failed to generate PDF', 'error');
  }
}

// Export Monthly Attendance Logs to PDF (includes attached photos)
async function exportMonthlyAttendanceToPDF() {
  try {
    const dateFilter = document.getElementById('admin-date-filter').value;
    if (!dateFilter) {
      showToast('Please select a date first to determine the month', 'warning');
      return;
    }
    const selectedMonth = dateFilter.substring(0, 7); // "YYYY-MM"

    showToast('Generating monthly PDF report...', 'info');
    const logs = await API.getAttendanceLogs(null);
    const monthlyLogs = logs.filter(log => log.date && log.date.startsWith(selectedMonth));

    if (monthlyLogs.length === 0) {
      showToast(`No logs found for the month of ${selectedMonth}`, 'warning');
      return;
    }

    const dateObj = new Date(selectedMonth + '-02');
    const monthDisplay = dateObj.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const exportTimestamp = new Date().toLocaleString();

    const printContainer = document.createElement('div');
    printContainer.className = 'pdf-report-wrapper';
    printContainer.style.cssText = 'font-family: Arial, sans-serif; color: #1a1a2e; padding: 24px;';

    let htmlContent = `
      <div style="text-align:center; border-bottom: 2px solid #6366f1; padding-bottom: 12px; margin-bottom: 16px;">
        <h1 style="margin:0; font-size:22px; color:#6366f1;">MONTHLY ATTENDANCE REPORT</h1>
        <div style="font-size:14px; color:#555; margin-top:4px;">${monthDisplay}</div>
        <div style="font-size:11px; color:#888;">Generated: ${exportTimestamp}</div>
        <div style="font-size:11px; color:#888;">Total Records: ${monthlyLogs.length}</div>
      </div>
      <table style="width:100%; border-collapse:collapse; font-size:10px;">
        <thead>
          <tr style="background:#6366f1; color:#fff;">
            <th style="padding:6px 7px; text-align:left; border:1px solid #d1d5db;">Employee</th>
            <th style="padding:6px 7px; text-align:left; border:1px solid #d1d5db;">Role</th>
            <th style="padding:6px 7px; text-align:center; border:1px solid #d1d5db;">Date</th>
            <th style="padding:6px 7px; text-align:center; border:1px solid #d1d5db;">Clock In</th>
            <th style="padding:6px 7px; text-align:center; border:1px solid #d1d5db;">Clock Out</th>
            <th style="padding:6px 7px; text-align:center; border:1px solid #d1d5db;">Duration</th>
            <th style="padding:6px 7px; text-align:left; border:1px solid #d1d5db;">Notes</th>
            <th style="padding:6px 7px; text-align:right; border:1px solid #d1d5db;">Spent</th>
            <th style="padding:6px 7px; text-align:center; border:1px solid #d1d5db;">Photo</th>
          </tr>
        </thead>
        <tbody>
    `;

    monthlyLogs.forEach((log, i) => {
      const durationText = log.duration !== null
        ? (Math.floor(log.duration / 60) > 0 ? `${Math.floor(log.duration / 60)}h ${log.duration % 60}m` : `${log.duration % 60}m`)
        : 'Active';
      const notes = log.performanceNotes || '\u2014';
      const spent = log.moneySpent ? `PKR ${log.moneySpent.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'PKR 0.00';
      const bg = i % 2 === 0 ? '#f9fafb' : '#fff';

      let photoCell = '<span style="color:#9ca3af; font-size:9px;">None</span>';
      if (log.image) {
        photoCell = `<img src="${log.image}" style="max-width:180px; max-height:140px; border-radius:4px; border:1px solid #d1d5db; object-fit:contain;" />`;
      }

      htmlContent += `
        <tr style="background:${bg};">
          <td style="padding:5px 7px; border:1px solid #d1d5db; font-weight:600;">${log.employeeName}</td>
          <td style="padding:5px 7px; border:1px solid #d1d5db; color:#555;">${log.role || 'Staff'}</td>
          <td style="padding:5px 7px; border:1px solid #d1d5db; text-align:center;">${log.date}</td>
          <td style="padding:5px 7px; border:1px solid #d1d5db; text-align:center; color:#059669;">${log.clockInTime ? new Date(log.clockInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '\u2014'}</td>
          <td style="padding:5px 7px; border:1px solid #d1d5db; text-align:center; color:#dc2626;">${log.clockOutTime ? new Date(log.clockOutTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '<em>Active</em>'}</td>
          <td style="padding:5px 7px; border:1px solid #d1d5db; text-align:center;">${durationText}</td>
          <td style="padding:5px 7px; border:1px solid #d1d5db; color:#374151; max-width:130px; word-wrap:break-word;">${notes}</td>
          <td style="padding:5px 7px; border:1px solid #d1d5db; text-align:right; font-weight:500;">${spent}</td>
          <td style="padding:5px 7px; border:1px solid #d1d5db; text-align:center; vertical-align:middle;">${photoCell}</td>
        </tr>
      `;
    });

    htmlContent += '</tbody></table>';

    const totalSpent = monthlyLogs.reduce((s, l) => s + (l.moneySpent || 0), 0);
    htmlContent += `
      <div style="margin-top:14px; padding:10px; background:#f3f4f6; border-radius:6px; font-size:12px; display:flex; justify-content:space-between;">
        <span><strong>Total Spent:</strong> PKR ${totalSpent.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        <span><strong>Total Records:</strong> ${monthlyLogs.length}</span>
      </div>
    `;

    printContainer.innerHTML = htmlContent;
    document.body.appendChild(printContainer);

    if (window.html2pdf) {
      const opt = {
        margin: [10, 10, 15, 10],
        filename: `Monthly_Attendance_${selectedMonth}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
        pagebreak: { mode: ['avoid-all', 'css', 'legacy'] }
      };
      await html2pdf().set(opt).from(printContainer).save();
      document.body.removeChild(printContainer);
      showToast('Monthly PDF downloaded successfully!', 'success');
    } else {
      showToast('html2pdf library offline. Opening browser print dialog...', 'info');
      window.print();
      document.body.removeChild(printContainer);
    }
  } catch (err) {
    console.error('Error generating monthly PDF:', err);
    showToast('Failed to generate monthly PDF', 'error');
  }
}

// Export Monthly Attendance Report to CSV
async function exportMonthlyAttendanceToCSV() {
  const dateFilter = document.getElementById('admin-date-filter').value;
  if (!dateFilter) {
    showToast('Please select a date first to determine the month', 'warning');
    return;
  }
  const selectedMonth = dateFilter.substring(0, 7); // "YYYY-MM"
  
  try {
    showToast('Generating monthly attendance report...', 'info');
    // Fetch ALL logs (passing no date fetches all)
    const logs = await API.getAttendanceLogs(null);
    
    // Filter for selected month
    const monthlyLogs = logs.filter(log => log.date && log.date.startsWith(selectedMonth));
    
    if (monthlyLogs.length === 0) {
      showToast(`No logs found for the month of ${selectedMonth}`, 'warning');
      return;
    }

  const headers = ['Employee Name', 'Role', 'Date', 'Clock In', 'Clock Out', 'Duration (Minutes)', 'Clock In Lat', 'Clock In Lng', 'Clock Out Lat', 'Clock Out Lng', 'Performance Notes', 'Money Spent (PKR)', 'Photo Attached'];
  const csvRows = [headers.join(',')];

    monthlyLogs.forEach(log => {
      const inLat = log.clockInLocation ? log.clockInLocation.latitude : '';
      const inLng = log.clockInLocation ? log.clockInLocation.longitude : '';
      const outLat = log.clockOutLocation ? log.clockOutLocation.latitude : '';
      const outLng = log.clockOutLocation ? log.clockOutLocation.longitude : '';
      const duration = log.duration !== null ? log.duration : '';

      const row = [
        `"${log.employeeName.replace(/"/g, '""')}"`,
        `"${(log.role || 'Staff').replace(/"/g, '""')}"`,
        log.date,
        log.clockInTime ? new Date(log.clockInTime).toLocaleTimeString() : '',
        log.clockOutTime ? new Date(log.clockOutTime).toLocaleTimeString() : '',
        duration,
        inLat,
        inLng,
        outLat,
        outLng,
        `"${(log.performanceNotes || '').replace(/"/g, '""')}"`,
        log.moneySpent || 0,
        log.image ? 'Yes' : 'No'
      ];
      csvRows.push(row.join(','));
    });

    const csvContent = "data:text/csv;charset=utf-8," + encodeURIComponent(csvRows.join("\n"));
    const link = document.createElement("a");
    link.setAttribute("href", csvContent);
    link.setAttribute("download", `Monthly_Attendance_Report_${selectedMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    
    showToast(`Monthly report for ${selectedMonth} exported!`, 'success');
  } catch (err) {
    showToast('Failed to export monthly attendance', 'error');
    console.error(err);
  }
}

// ==========================================================================
// EMPLOYEE TAB NAVIGATION & TEAM/SITE OVERVIEW STATE
// ==========================================================================

function switchEmployeeTab(tabId) {
  document.querySelectorAll('.emp-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-emp-tab') === tabId);
  });
  document.querySelectorAll('.emp-tab-pane').forEach(pane => {
    const isActive = pane.id === tabId;
    pane.classList.toggle('active', isActive);
    if (isActive) pane.classList.remove('hidden');
    else pane.classList.add('hidden');
  });
  const grid = document.getElementById('portal-grid');
  if (tabId === 'emp-pane-workrecord') {
    grid.classList.add('work-record-active');
    loadEmployeeWorkRecords();
  } else if (tabId === 'emp-pane-forms') {
    grid.classList.add('work-record-active');
    loadEmployeeForms();
  } else if (tabId === 'emp-pane-attendance') {
    grid.classList.remove('work-record-active');
    if (selectedEmployee) {
      loadSelectedEmployeeLogs(selectedEmployee.id);
    }
  } else if (tabId === 'emp-pane-comments') {
    grid.classList.remove('work-record-active');
    if (selectedEmployee) {
      loadEmployeeComments();
      markMessagesAsRead();
    }
  } else if (tabId === 'emp-pane-material') {
    grid.classList.add('work-record-active');
    if (selectedEmployee) {
      initAndLoadEmployeeMaterialPane();
    }
  } else if (tabId === 'emp-pane-my-bills') {
    grid.classList.remove('work-record-active');
    if (selectedEmployee) {
      loadEmployeeBills();
    }
  } else {
    grid.classList.remove('work-record-active');
  }
}

// ==========================================================================
// TEAM / SITE OVERVIEW SHEET — WORK & PAYMENT RECORDS (EMPLOYEE + ADMIN)
// ==========================================================================
let currentEmployeeWorkRecords = [];
let currentEmployeeWorkRecordsFiltered = [];
let empWorkViewScope = 'MY'; // 'MY' | 'ALL'
let currentAdminWorkRecords = [];
let currentAdminWorkRecordsFiltered = [];

const TSO_SHEET_HEADERS = [
  'Sr. No',
  'Date',
  'Employee Name',
  'Site Name',
  'Vendor Name',
  'Vendor Contact',
  'Work Descriptions',
  'Payment Received',
  'Expenses',
  'Remaining Payment',
  'Material Received',
  'Material Consumed',
  'Material Remaining',
  'Status'
];

function computeTenureDateRange(preset) {
  const now = new Date();
  const fmt = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  if (preset === 'ALL') return { from: '', to: '', month: '' };
  if (preset === 'TODAY') {
    const t = getLocalDateString();
    return { from: t, to: t, month: t.substring(0, 7) };
  }
  if (preset === 'LAST_7_DAYS') {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    return { from: fmt(start), to: fmt(now), month: '' };
  }
  if (preset === 'THIS_MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { from: fmt(start), to: fmt(end), month: fmt(start).substring(0, 7) };
  }
  if (preset === 'LAST_MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: fmt(start), to: fmt(end), month: fmt(start).substring(0, 7) };
  }
  if (preset === 'LAST_3_MONTHS') {
    const start = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { from: fmt(start), to: fmt(end), month: '' };
  }
  if (preset === 'THIS_YEAR') {
    return { from: `${now.getFullYear()}-01-01`, to: `${now.getFullYear()}-12-31`, month: '' };
  }
  return null;
}

function getMonthDateBounds(monthStr) {
  if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr)) return { from: '', to: '' };
  const [yStr, mStr] = monthStr.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    from: `${yStr}-${mStr}-01`,
    to: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`
  };
}

function populateWorkSiteDropdown(selectId, records) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const prev = sel.value;
  const uniqueSites = Array.from(new Set(
    (records || [])
      .map(r => String(r.siteName || '').trim())
      .filter(s => s && s !== '-' && s !== '—')
  )).sort((a, b) => a.localeCompare(b));
  sel.innerHTML = '<option value="">All Sites</option>' +
    uniqueSites.map(site => `<option value="${tsoEscapeHtml(site)}">${tsoEscapeHtml(site)}</option>`).join('');
  if (prev && uniqueSites.includes(prev)) sel.value = prev;
  if (typeof populateSiteAutocompleteSuggestions === 'function') {
    populateSiteAutocompleteSuggestions(records || []);
  }
}

function renderWorkRecordRows(records, tbodySelector, options = {}) {
  const allowActions = typeof options === 'boolean' ? options : Boolean(options.allowActions);
  const currentEmployeeId = typeof options === 'object' ? (options.currentEmployeeId || null) : (selectedEmployee ? selectedEmployee.id : null);

  const tbody = document.querySelector(`${tbodySelector} tbody`);
  if (!tbody) return;
  tbody.innerHTML = '';

  if (!records || !records.length) {
    const cols = allowActions ? 15 : 14;
    tbody.innerHTML = `<tr><td colspan="${cols}" class="table-empty">No entries found for the selected search / tenure filters.</td></tr>`;
    return;
  }

  records.forEach((rec, idx) => {
    const tr = document.createElement('tr');

    const received = Number(rec.paymentReceived ?? rec.receivedAmount ?? rec.paymentIssuance ?? 0) || 0;
    const startingBalance = Number(rec.carriedOverBalance || 0) || 0;
    const expenses = Number(rec.expenses ?? rec.expenseAmount ?? 0) || 0;
    const remaining = rec.remainingPayment !== undefined
      ? Number(rec.remainingPayment) || 0
      : (rec.remainingBalance !== undefined ? Number(rec.remainingBalance) || 0 : (startingBalance + received - expenses));

    const fmtReceived = received.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const fmtExpenses = expenses.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const fmtRemaining = remaining.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const matReceived = rec.materialReceived || rec.materialIssuance || '';
    const matConsumed = rec.materialConsumed || '';
    const matRemaining = rec.materialRemaining || rec.materialBalance || '';
    const statusVal = rec.status || rec.otherRemarks || '';
    const workDesc = rec.workDescriptions || rec.performedWork || '';

    tr.innerHTML = `
      <td class="col-sn">${idx + 1}</td>
      <td style="white-space: nowrap;">${tsoEscapeHtml(formatWorkDateDisplay(rec.date))}</td>
      <td style="font-weight: 600; color: #f8fafc; white-space: nowrap;">${tsoEscapeHtml(rec.employeeName || '—')}</td>
      <td>${rec.siteName ? tsoEscapeHtml(rec.siteName) : '<span class="text-muted">—</span>'}</td>
      <td>${rec.vendorName ? tsoEscapeHtml(rec.vendorName) : '<span class="text-muted">—</span>'}</td>
      <td style="white-space: nowrap;">${rec.vendorContact ? tsoEscapeHtml(rec.vendorContact) : '<span class="text-muted">—</span>'}</td>
      <td class="col-work">${workDesc ? tsoEscapeHtml(workDesc) : '<span class="text-muted">—</span>'}</td>
      <td class="tso-num-cell amount-added-cell">${fmtReceived}</td>
      <td class="tso-num-cell expense-cell">${fmtExpenses}</td>
      <td class="tso-num-cell balance-cell">${fmtRemaining}</td>
      <td>${matReceived ? tsoEscapeHtml(matReceived) : '<span class="text-muted">—</span>'}</td>
      <td>${matConsumed ? tsoEscapeHtml(matConsumed) : '<span class="text-muted">—</span>'}</td>
      <td>${matRemaining ? tsoEscapeHtml(matRemaining) : '<span class="text-muted">—</span>'}</td>
      <td style="text-align: center;">${formatRemarksBadge(statusVal)}</td>
      ${allowActions ? '<td style="white-space: nowrap;"></td>' : ''}
    `;

    if (allowActions) {
      const canModify = !currentEmployeeId || rec.employeeId === currentEmployeeId;
      if (canModify) {
        const wrap = document.createElement('div');
        wrap.className = 'tso-action-btns';

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn-edit-work';
        editBtn.textContent = 'Edit';
        editBtn.addEventListener('click', () => startEditWorkRecord(rec));

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-delete-work';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => handleDeleteWorkRecord(rec.id));

        wrap.appendChild(editBtn);
        wrap.appendChild(delBtn);
        tr.lastElementChild.appendChild(wrap);
      } else {
        tr.lastElementChild.innerHTML = '<span class="text-muted" style="font-size:0.72rem;">View only</span>';
      }
    }

    tbody.appendChild(tr);
  });
}

function computeWorkRecordsTotals(records) {
  let totalReceived = 0;
  let totalExpenses = 0;
  const lastRemainingByKey = new Map();

  (records || []).forEach(r => {
    const recv = Number(r.paymentReceived ?? r.receivedAmount ?? r.paymentIssuance ?? 0) || 0;
    const exp = Number(r.expenses ?? r.expenseAmount ?? 0) || 0;
    const rem = r.remainingPayment !== undefined
      ? (Number(r.remainingPayment) || 0)
      : (r.remainingBalance !== undefined ? (Number(r.remainingBalance) || 0) : (recv - exp));
    totalReceived += recv;
    totalExpenses += exp;
    const key = `${r.employeeId || r.employeeName || 'emp'}__${r.month || String(r.date || '').substring(0, 7)}`;
    lastRemainingByKey.set(key, rem);
  });

  // Net Remaining: if single employee & single month, use exact carry-over ending balance; otherwise sum(received - expenses)
  let netRemaining = totalReceived - totalExpenses;
  if (lastRemainingByKey.size === 1) {
    netRemaining = Array.from(lastRemainingByKey.values())[0];
  }

  return {
    count: (records || []).length,
    totalReceived: Math.round(totalReceived * 100) / 100,
    totalExpenses: Math.round(totalExpenses * 100) / 100,
    netRemaining: Math.round(netRemaining * 100) / 100
  };
}

function updateEmpWorkHeaderMeta(filteredRecords) {
  const projectSiteInput = document.getElementById('emp-work-project-site');
  const monthMetaEl = document.getElementById('emp-work-meta-month');
  const yearMetaEl = document.getElementById('emp-work-meta-year');
  const empNameEl = document.getElementById('emp-work-name');

  const monthVal = document.getElementById('emp-work-month')?.value || '';
  const fromDate = document.getElementById('emp-work-date-from')?.value || '';
  const toDate = document.getElementById('emp-work-date-to')?.value || '';
  const siteSelect = (document.getElementById('emp-work-site-select')?.value || '').trim();
  const siteSearch = (document.getElementById('emp-work-search-site')?.value || '').trim();
  const nameSearch = (document.getElementById('emp-work-search-name')?.value || '').trim();

  if (monthVal) {
    const info = formatMonthYearLabel(monthVal);
    if (monthMetaEl) monthMetaEl.value = info.monthName;
    if (yearMetaEl) yearMetaEl.value = info.year;
  } else if (fromDate || toDate) {
    const startInfo = fromDate ? formatMonthYearLabel(fromDate) : { monthName: '', year: '' };
    const endInfo = toDate ? formatMonthYearLabel(toDate) : { monthName: '', year: '' };
    if (monthMetaEl) {
      monthMetaEl.value = (fromDate && toDate)
        ? `${formatWorkDateDisplay(fromDate)} to ${formatWorkDateDisplay(toDate)}`
        : (startInfo.monthName || endInfo.monthName || 'Custom');
    }
    if (yearMetaEl) {
      yearMetaEl.value = (startInfo.year && endInfo.year && startInfo.year !== endInfo.year)
        ? `${startInfo.year}-${endInfo.year}`
        : (startInfo.year || endInfo.year || String(new Date().getFullYear()));
    }
  } else {
    if (monthMetaEl) monthMetaEl.value = 'All Time';
    if (yearMetaEl) yearMetaEl.value = 'All';
  }

  if (empNameEl) {
    if (empWorkViewScope === 'MY' && !nameSearch) {
      empNameEl.value = selectedEmployee ? selectedEmployee.name : '';
    } else if (nameSearch) {
      const uniqueNames = Array.from(new Set((filteredRecords || []).map(r => r.employeeName).filter(Boolean)));
      empNameEl.value = uniqueNames.length === 1 ? uniqueNames[0] : `Filtered: ${nameSearch}`;
    } else {
      const uniqueNames = Array.from(new Set((filteredRecords || []).map(r => r.employeeName).filter(Boolean)));
      empNameEl.value = uniqueNames.length === 1 ? uniqueNames[0] : 'All Team';
    }
  }

  if (projectSiteInput && !projectSiteInput.dataset.userEdited) {
    if (siteSelect) projectSiteInput.value = siteSelect;
    else if (siteSearch) projectSiteInput.value = siteSearch;
    else {
      const uniqueSites = Array.from(new Set((filteredRecords || []).map(r => String(r.siteName || '').trim()).filter(Boolean)));
      projectSiteInput.value = uniqueSites.length === 1 ? uniqueSites[0] : '';
    }
  }
}

function applyEmpWorkLocalFilters() {
  const nameQuery = (document.getElementById('emp-work-search-name')?.value || '').trim().toLowerCase();
  const siteSelect = (document.getElementById('emp-work-site-select')?.value || '').trim().toLowerCase();
  const siteSearch = (document.getElementById('emp-work-search-site')?.value || '').trim().toLowerCase();
  const fromDate = document.getElementById('emp-work-date-from')?.value || '';
  const toDate = document.getElementById('emp-work-date-to')?.value || '';

  let filtered = (currentEmployeeWorkRecords || []).slice();

  // If scope is MY and no cross-team Name search is active, scope strictly to selectedEmployee
  if (empWorkViewScope === 'MY' && !nameQuery && selectedEmployee) {
    filtered = filtered.filter(r => r.employeeId === selectedEmployee.id);
  }
  if (nameQuery) {
    filtered = filtered.filter(r =>
      String(r.employeeName || '').toLowerCase().includes(nameQuery) ||
      String(r.vendorName || '').toLowerCase().includes(nameQuery)
    );
  }
  if (siteSelect) {
    filtered = filtered.filter(r => String(r.siteName || '').trim().toLowerCase() === siteSelect);
  }
  if (siteSearch) {
    filtered = filtered.filter(r => String(r.siteName || '').toLowerCase().includes(siteSearch));
  }
  if (fromDate) {
    filtered = filtered.filter(r => String(r.date || '') >= fromDate);
  }
  if (toDate) {
    filtered = filtered.filter(r => String(r.date || '') <= toDate);
  }

  currentEmployeeWorkRecordsFiltered = filtered;

  renderWorkRecordRows(filtered, '#emp-work-table', {
    allowActions: true,
    currentEmployeeId: selectedEmployee ? selectedEmployee.id : null
  });

  const totals = computeWorkRecordsTotals(filtered);
  const elCount = document.getElementById('emp-work-sum-count');
  const elRecv = document.getElementById('emp-work-sum-received');
  const elExp = document.getElementById('emp-work-sum-expenses');
  const elRem = document.getElementById('emp-work-sum-remaining');
  const pill = document.getElementById('emp-work-results-summary');

  if (elCount) elCount.textContent = totals.count;
  if (elRecv) elRecv.textContent = `PKR ${totals.totalReceived.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (elExp) elExp.textContent = `PKR ${totals.totalExpenses.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (elRem) elRem.textContent = `PKR ${totals.netRemaining.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (pill) {
    const scopeLabel = (empWorkViewScope === 'ALL' || nameQuery) ? 'Team Overview' : 'My Records';
    pill.textContent = `${scopeLabel} • ${totals.count} entr${totals.count === 1 ? 'y' : 'ies'}`;
  }

  updateEmpWorkHeaderMeta(filtered);
}

let empWorkInitDone = false;

async function loadEmployeeWorkRecords() {
  if (!selectedEmployee) return;

  const monthInput = document.getElementById('emp-work-month');
  const fromInput = document.getElementById('emp-work-date-from');
  const toInput = document.getElementById('emp-work-date-to');
  const presetEl = document.getElementById('emp-work-tenure-preset');

  if (!empWorkInitDone) {
    empWorkInitDone = true;
    const defRange = computeTenureDateRange('THIS_MONTH');
    if (presetEl) presetEl.value = 'THIS_MONTH';
    if (monthInput) monthInput.value = defRange.month;
    if (fromInput) fromInput.value = defRange.from;
    if (toInput) toInput.value = defRange.to;
  }

  const formEmpName = document.getElementById('work-entry-emp-name');
  if (formEmpName) formEmpName.value = selectedEmployee.name;

  const nameQuery = (document.getElementById('emp-work-search-name')?.value || '').trim();
  const fetchEmployeeId = (empWorkViewScope === 'ALL' || nameQuery) ? null : selectedEmployee.id;
  const monthVal = monthInput?.value || '';
  const fromVal = fromInput?.value || '';
  const toVal = toInput?.value || '';

  // Pass month filter to API only when monthVal matches the exact range (faster query), otherwise fetch date range
  const useMonthParam = monthVal && !fromVal && !toVal
    ? monthVal
    : (monthVal && fromVal.startsWith(monthVal) && toVal.startsWith(monthVal) ? monthVal : null);

  try {
    const records = await API.getWorkRecords(fetchEmployeeId, useMonthParam, {
      startDate: useMonthParam ? null : (fromVal || null),
      endDate: useMonthParam ? null : (toVal || null)
    });
    currentEmployeeWorkRecords = Array.isArray(records) ? records : [];
    populateWorkSiteDropdown('emp-work-site-select', currentEmployeeWorkRecords);
    applyEmpWorkLocalFilters();

    const dateInput = document.getElementById('work-entry-date');
    if (dateInput && !dateInput.value) dateInput.value = getLocalDateString();

    await updateAutoCalculatedBalance(getLocalDateString()).catch(() => {});
    await updateWorkEntryBalance().catch(() => {});
  } catch (err) {
    showToast('Failed to load work records', 'error');
  }
}

function updateWorkEntryMaterialRemaining() {
  const recvEl = document.getElementById('work-entry-material');
  const consEl = document.getElementById('work-entry-mat-consumed');
  const remEl = document.getElementById('work-entry-mat-balance');
  if (!recvEl || !consEl || !remEl) return;
  const suggestion = computeMaterialRemainingSuggestion(recvEl.value, consEl.value);
  if (suggestion !== null) {
    remEl.value = suggestion;
  }
}

function startEditWorkRecord(rec) {
  if (!rec) return;
  const editIdEl = document.getElementById('work-entry-edit-id');
  const headingEl = document.getElementById('work-entry-form-heading');
  const submitBtn = document.getElementById('btn-submit-work-entry');
  const cancelBtn = document.getElementById('btn-cancel-work-edit');

  if (editIdEl) editIdEl.value = rec.id;
  if (headingEl) headingEl.textContent = `✏️ Edit Entry (${formatWorkDateDisplay(rec.date)})`;
  if (submitBtn) submitBtn.textContent = 'Update Entry';
  if (cancelBtn) cancelBtn.classList.remove('hidden');

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v ?? '';
  };

  setVal('work-entry-date', rec.date || getLocalDateString());
  setVal('work-entry-emp-name', rec.employeeName || (selectedEmployee ? selectedEmployee.name : ''));
  setVal('work-entry-site', rec.siteName || '');
  setVal('work-entry-vendor-name', rec.vendorName || '');
  setVal('work-entry-vendor-contact', rec.vendorContact || '');
  setVal('work-entry-work', rec.workDescriptions || rec.performedWork || '');
  setVal('work-entry-payment', rec.paymentReceived ?? rec.receivedAmount ?? 0);
  setVal('work-entry-expense', rec.expenses ?? rec.expenseAmount ?? 0);
  setVal('work-entry-material', rec.materialReceived || rec.materialIssuance || '');
  setVal('work-entry-mat-consumed', rec.materialConsumed || '');
  setVal('work-entry-mat-balance', rec.materialRemaining || rec.materialBalance || '');

  const statusEl = document.getElementById('work-entry-remarks');
  if (statusEl) {
    const st = rec.status || rec.otherRemarks || '';
    const matchOpt = Array.from(statusEl.options).find(o => o.value.toLowerCase() === st.toLowerCase());
    statusEl.value = matchOpt ? matchOpt.value : '';
  }

  updateWorkEntryBalance().catch(() => {});
  document.getElementById('form-add-work-entry')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function resetWorkEntryForm() {
  const editIdEl = document.getElementById('work-entry-edit-id');
  const headingEl = document.getElementById('work-entry-form-heading');
  const submitBtn = document.getElementById('btn-submit-work-entry');
  const cancelBtn = document.getElementById('btn-cancel-work-edit');

  if (editIdEl) editIdEl.value = '';
  if (headingEl) headingEl.textContent = '➕ Add Daily Team / Site Entry';
  if (submitBtn) submitBtn.textContent = 'Add Entry';
  if (cancelBtn) cancelBtn.classList.add('hidden');

  [
    'work-entry-site',
    'work-entry-vendor-name',
    'work-entry-vendor-contact',
    'work-entry-work',
    'work-entry-payment',
    'work-entry-expense',
    'work-entry-starting-balance',
    'work-entry-remaining-balance',
    'work-entry-material',
    'work-entry-mat-consumed',
    'work-entry-mat-balance',
    'work-entry-remarks'
  ].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });

  const dateEl = document.getElementById('work-entry-date');
  if (dateEl) dateEl.value = getLocalDateString();
  updateWorkEntryBalance().catch(() => {});
}

async function handleSaveWorkProfile() {
  // Retained for backward compatibility
  showToast('Sheet header ready', 'info');
}

async function handleAddWorkEntry(e) {
  e.preventDefault();
  if (!selectedEmployee) return;

  const editId = (document.getElementById('work-entry-edit-id')?.value || '').trim();
  const date = document.getElementById('work-entry-date')?.value || '';
  const month = date ? date.substring(0, 7) : (document.getElementById('emp-work-month')?.value || getCurrentMonthString());
  const performedWork = (document.getElementById('work-entry-work')?.value || '').trim();

  if (!date || !performedWork) {
    showToast('Date and Work Descriptions are required', 'error');
    return;
  }

  const payload = {
    employeeId: selectedEmployee.id,
    employeeName: selectedEmployee.name,
    month,
    date,
    siteName: (document.getElementById('work-entry-site')?.value || '').trim(),
    vendorName: (document.getElementById('work-entry-vendor-name')?.value || '').trim(),
    vendorContact: (document.getElementById('work-entry-vendor-contact')?.value || '').trim(),
    performedWork,
    workDescriptions: performedWork,
    receivedAmount: Number(document.getElementById('work-entry-payment')?.value) || 0,
    expenseAmount: Number(document.getElementById('work-entry-expense')?.value) || 0,
    materialIssuance: (document.getElementById('work-entry-material')?.value || '').trim(),
    materialReceived: (document.getElementById('work-entry-material')?.value || '').trim(),
    materialConsumed: (document.getElementById('work-entry-mat-consumed')?.value || '').trim(),
    materialBalance: (document.getElementById('work-entry-mat-balance')?.value || '').trim(),
    materialRemaining: (document.getElementById('work-entry-mat-balance')?.value || '').trim(),
    otherRemarks: (document.getElementById('work-entry-remarks')?.value || '').trim(),
    status: (document.getElementById('work-entry-remarks')?.value || '').trim()
  };

  try {
    const res = editId
      ? await API.updateWorkRecord(editId, payload)
      : await API.addWorkRecord(payload);
    if (res && (res.success || res.record)) {
      showToast(editId ? 'Entry updated successfully' : 'Entry added to Team/Site Overview', 'success');
      resetWorkEntryForm();
      await loadEmployeeWorkRecords();
    } else {
      showToast((res && res.error) || 'Failed to save entry', 'error');
    }
  } catch (err) {
    showToast('Connection error', 'error');
  }
}

async function handleDeleteWorkRecord(id) {
  if (!selectedEmployee) return;
  if (!confirm('Delete this work entry?')) return;
  try {
    const res = await API.deleteWorkRecord(id, selectedEmployee.id);
    if (res.success) {
      showToast('Entry deleted', 'success');
      await loadEmployeeWorkRecords();
    } else {
      showToast(res.error || 'Failed to delete', 'error');
    }
  } catch (err) {
    showToast('Connection error', 'error');
  }
}

let adminWorkInitDone = false;

function applyAdminWorkLocalFilters() {
  const empId = document.getElementById('admin-work-employee')?.value || '';
  const nameQuery = (document.getElementById('admin-work-search-name')?.value || '').trim().toLowerCase();
  const siteSelect = (document.getElementById('admin-work-site-select')?.value || '').trim().toLowerCase();
  const siteSearch = (document.getElementById('admin-work-search-site')?.value || '').trim().toLowerCase();
  const fromDate = document.getElementById('admin-work-date-from')?.value || '';
  const toDate = document.getElementById('admin-work-date-to')?.value || '';

  let filtered = (currentAdminWorkRecords || []).slice();

  if (empId) {
    filtered = filtered.filter(r => r.employeeId === empId);
  }
  if (nameQuery) {
    filtered = filtered.filter(r =>
      String(r.employeeName || '').toLowerCase().includes(nameQuery) ||
      String(r.vendorName || '').toLowerCase().includes(nameQuery)
    );
  }
  if (siteSelect) {
    filtered = filtered.filter(r => String(r.siteName || '').trim().toLowerCase() === siteSelect);
  }
  if (siteSearch) {
    filtered = filtered.filter(r => String(r.siteName || '').toLowerCase().includes(siteSearch));
  }
  if (fromDate) {
    filtered = filtered.filter(r => String(r.date || '') >= fromDate);
  }
  if (toDate) {
    filtered = filtered.filter(r => String(r.date || '') <= toDate);
  }

  currentAdminWorkRecordsFiltered = filtered;
  renderWorkRecordRows(filtered, '#admin-work-table', { allowActions: false });

  const totals = computeWorkRecordsTotals(filtered);
  const empSelect = document.getElementById('admin-work-employee');
  const selectedEmpText = empId && empSelect ? (empSelect.options[empSelect.selectedIndex]?.text || 'Selected') : 'All Employees';
  const uniqueSites = Array.from(new Set(filtered.map(r => String(r.siteName || '').trim()).filter(Boolean)));
  const siteLabel = document.getElementById('admin-work-site-select')?.value
    || document.getElementById('admin-work-search-site')?.value?.trim()
    || (uniqueSites.length === 1 ? uniqueSites[0] : 'All Sites');

  const summaryBar = document.getElementById('admin-work-summary');
  if (summaryBar) summaryBar.classList.remove('hidden');
  const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setTxt('admin-work-summary-name', nameQuery && !empId ? `Search: ${nameQuery}` : selectedEmpText);
  setTxt('admin-work-summary-site', siteLabel || 'All Sites');
  setTxt('admin-work-summary-count', totals.count);
  setTxt('admin-work-summary-payment', `PKR ${totals.totalReceived.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  setTxt('admin-work-summary-expenses', `PKR ${totals.totalExpenses.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  setTxt('admin-work-summary-remaining', `PKR ${totals.netRemaining.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
}

async function loadAdminWorkRecords() {
  const monthInput = document.getElementById('admin-work-month');
  const fromInput = document.getElementById('admin-work-date-from');
  const toInput = document.getElementById('admin-work-date-to');
  const presetEl = document.getElementById('admin-work-tenure-preset');
  const empSelect = document.getElementById('admin-work-employee');

  if (!adminWorkInitDone) {
    adminWorkInitDone = true;
    const defRange = computeTenureDateRange('THIS_MONTH');
    if (presetEl) presetEl.value = 'THIS_MONTH';
    if (monthInput) monthInput.value = defRange.month;
    if (fromInput) fromInput.value = defRange.from;
    if (toInput) toInput.value = defRange.to;
  }

  try {
    const monthVal = monthInput?.value || '';
    const fromVal = fromInput?.value || '';
    const toVal = toInput?.value || '';
    const useMonthParam = monthVal && !fromVal && !toVal
      ? monthVal
      : (monthVal && fromVal.startsWith(monthVal) && toVal.startsWith(monthVal) ? monthVal : null);

    const [employees, records] = await Promise.all([
      API.getEmployees().catch(() => []),
      API.getWorkRecords(null, useMonthParam, {
        startDate: useMonthParam ? null : (fromVal || null),
        endDate: useMonthParam ? null : (toVal || null)
      })
    ]);

    currentAdminWorkRecords = Array.isArray(records) ? records : [];

    if (empSelect) {
      const currentVal = empSelect.value;
      const empMap = new Map();
      (employees || []).forEach(emp => {
        if (emp && emp.id && emp.name) empMap.set(emp.id, emp.name);
      });
      currentAdminWorkRecords.forEach(r => {
        if (r.employeeId && r.employeeName && !empMap.has(r.employeeId)) {
          empMap.set(r.employeeId, r.employeeName);
        }
      });
      const sorted = Array.from(empMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
      empSelect.innerHTML = '<option value="">All Employees</option>' +
        sorted.map(([id, name]) => `<option value="${tsoEscapeHtml(id)}">${tsoEscapeHtml(name)}</option>`).join('');
      if (currentVal && empMap.has(currentVal)) empSelect.value = currentVal;
    }

    populateWorkSiteDropdown('admin-work-site-select', currentAdminWorkRecords);
    applyAdminWorkLocalFilters();
  } catch (err) {
    showToast('Failed to load work records', 'error');
  }
}

function buildTeamSiteOverviewExportMeta(source) {
  const isEmp = source === 'employee';
  const records = isEmp ? currentEmployeeWorkRecordsFiltered : currentAdminWorkRecordsFiltered;

  const monthVal = document.getElementById(isEmp ? 'emp-work-month' : 'admin-work-month')?.value || '';
  const fromDate = document.getElementById(isEmp ? 'emp-work-date-from' : 'admin-work-date-from')?.value || '';
  const toDate = document.getElementById(isEmp ? 'emp-work-date-to' : 'admin-work-date-to')?.value || '';
  const siteSelect = (document.getElementById(isEmp ? 'emp-work-site-select' : 'admin-work-site-select')?.value || '').trim();
  const siteSearch = (document.getElementById(isEmp ? 'emp-work-search-site' : 'admin-work-search-site')?.value || '').trim();
  const customProjectSite = isEmp ? (document.getElementById('emp-work-project-site')?.value || '').trim() : '';

  const uniqueSites = Array.from(new Set((records || []).map(r => String(r.siteName || '').trim()).filter(Boolean)));
  const projectSite = customProjectSite || siteSelect || siteSearch || (uniqueSites.length === 1 ? uniqueSites[0] : 'All Sites');

  let monthLabel = 'All Time';
  let yearLabel = String(new Date().getFullYear());
  let periodSlug = 'AllTime';

  if (monthVal) {
    const info = formatMonthYearLabel(monthVal);
    monthLabel = info.monthName || monthVal;
    yearLabel = info.year || yearLabel;
    periodSlug = monthVal;
  } else if (fromDate || toDate) {
    const sInfo = fromDate ? formatMonthYearLabel(fromDate) : { monthName: '', year: '' };
    const eInfo = toDate ? formatMonthYearLabel(toDate) : { monthName: '', year: '' };
    if (fromDate && toDate) {
      monthLabel = `${formatWorkDateDisplay(fromDate)} to ${formatWorkDateDisplay(toDate)}`;
      yearLabel = (sInfo.year && eInfo.year && sInfo.year !== eInfo.year) ? `${sInfo.year}-${eInfo.year}` : (sInfo.year || eInfo.year || yearLabel);
      periodSlug = `${fromDate}_to_${toDate}`;
    } else {
      monthLabel = fromDate ? `From ${formatWorkDateDisplay(fromDate)}` : `Until ${formatWorkDateDisplay(toDate)}`;
      yearLabel = sInfo.year || eInfo.year || yearLabel;
      periodSlug = fromDate || toDate;
    }
  } else {
    yearLabel = 'All';
  }

  let employeeName = 'All Employees';
  if (isEmp) {
    const nameSearch = (document.getElementById('emp-work-search-name')?.value || '').trim();
    if (empWorkViewScope === 'MY' && !nameSearch && selectedEmployee) {
      employeeName = selectedEmployee.name;
    } else {
      const uniqueEmps = Array.from(new Set((records || []).map(r => String(r.employeeName || '').trim()).filter(Boolean)));
      employeeName = uniqueEmps.length === 1 ? uniqueEmps[0] : (nameSearch ? nameSearch : 'All Employees');
    }
  } else {
    const empSelect = document.getElementById('admin-work-employee');
    const empId = empSelect?.value || '';
    const nameSearch = (document.getElementById('admin-work-search-name')?.value || '').trim();
    if (empId && empSelect) {
      employeeName = empSelect.options[empSelect.selectedIndex]?.text || 'Employee';
    } else {
      const uniqueEmps = Array.from(new Set((records || []).map(r => String(r.employeeName || '').trim()).filter(Boolean)));
      employeeName = uniqueEmps.length === 1 ? uniqueEmps[0] : (nameSearch ? nameSearch : 'All Employees');
    }
  }

  const safeSlug = `${employeeName}_${projectSite}_${periodSlug}`
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');

  return {
    records: records || [],
    projectSite,
    monthLabel,
    yearLabel,
    employeeName,
    fileSlug: safeSlug || 'Sheet'
  };
}

function getTeamSiteOverviewRowValues(rec, srNo) {
  const received = Number(rec.paymentReceived ?? rec.receivedAmount ?? rec.paymentIssuance ?? 0) || 0;
  const startingBalance = Number(rec.carriedOverBalance || 0) || 0;
  const expenses = Number(rec.expenses ?? rec.expenseAmount ?? 0) || 0;
  const remaining = rec.remainingPayment !== undefined
    ? Number(rec.remainingPayment) || 0
    : (rec.remainingBalance !== undefined ? Number(rec.remainingBalance) || 0 : (startingBalance + received - expenses));

  return {
    srNo,
    date: formatWorkDateDisplay(rec.date),
    employeeName: rec.employeeName || '',
    siteName: rec.siteName || '',
    vendorName: rec.vendorName || '',
    vendorContact: rec.vendorContact || '',
    workDescriptions: rec.workDescriptions || rec.performedWork || '',
    paymentReceived: Math.round(received * 100) / 100,
    expenses: Math.round(expenses * 100) / 100,
    remainingPayment: Math.round(remaining * 100) / 100,
    materialReceived: rec.materialReceived || rec.materialIssuance || '',
    materialConsumed: rec.materialConsumed || '',
    materialRemaining: rec.materialRemaining || rec.materialBalance || '',
    status: rec.status || rec.otherRemarks || ''
  };
}

function exportTeamSiteOverviewCSV(source = 'admin') {
  const meta = buildTeamSiteOverviewExportMeta(source);
  const records = meta.records;
  if (!records.length) {
    showToast('No records found to export', 'warning');
    return;
  }

  const escCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const rows = [];
  // Exact CSV structure matching the official TEAM/SITE OVERVIEW SHEET template
  rows.push(['TEAM/SITE OVERVIEW SHEET', '', '', '', '', '', '', '', '', '', '', '', '', ''].map(escCsv).join(','));
  rows.push(['', 'Project / Site:', meta.projectSite, '', 'Month:', meta.monthLabel, '', 'Year:', meta.yearLabel, 'Employee Name :', meta.employeeName, '', '', ''].map(escCsv).join(','));
  rows.push(new Array(14).fill('').join(','));
  rows.push(TSO_SHEET_HEADERS.map(escCsv).join(','));

  const totalRows = Math.max(31, records.length);
  for (let i = 0; i < totalRows; i++) {
    if (i < records.length) {
      const r = getTeamSiteOverviewRowValues(records[i], i + 1);
      rows.push([
        r.srNo,
        escCsv(r.date),
        escCsv(r.employeeName),
        escCsv(r.siteName),
        escCsv(r.vendorName),
        escCsv(r.vendorContact),
        escCsv(r.workDescriptions),
        r.paymentReceived,
        r.expenses,
        r.remainingPayment,
        escCsv(r.materialReceived),
        escCsv(r.materialConsumed),
        escCsv(r.materialRemaining),
        escCsv(r.status)
      ].join(','));
    } else {
      rows.push([i + 1, '', '', '', '', '', '', '', '', '', '', '', '', ''].join(','));
    }
  }

  const totals = computeWorkRecordsTotals(records);
  rows.push(['', '', '', '', '', '', 'TOTAL', totals.totalReceived, totals.totalExpenses, totals.netRemaining, '', '', '', ''].join(','));
  rows.push(new Array(14).fill('').join(','));
  rows.push(['Prepared by: ______________', '', '', '', '', 'Checked by: ______________', '', '', '', '', '', 'Approved by: ______________', '', ''].map(escCsv).join(','));

  const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `TEAM_SITE_OVERVIEW_${meta.fileSlug}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  showToast('CSV exported in exact Team/Site Overview format', 'success');
}

async function exportTeamSiteOverviewExcel(source = 'employee') {
  const meta = buildTeamSiteOverviewExportMeta(source);
  const records = meta.records;
  if (!records.length) {
    showToast('No records match your filters to export', 'warning');
    return;
  }

  if (!window.ExcelJS) {
    showToast('ExcelJS library unavailable offline — downloading CSV in exact sheet format...', 'info');
    exportTeamSiteOverviewCSV(source);
    return;
  }

  try {
    showToast('Generating styled Excel (.xlsx) sheet...', 'info');
    const workbook = new window.ExcelJS.Workbook();
    workbook.creator = 'Fast Engineering Solutions';
    workbook.created = new Date();

    const ws = workbook.addWorksheet('TEAM SITE OVERVIEW', {
      pageSetup: {
        paperSize: 9, // A4
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.25, right: 0.25, top: 0.3, bottom: 0.3, header: 0.15, footer: 0.15 }
      }
    });

    ws.columns = [
      { key: 'srNo', width: 7 },
      { key: 'date', width: 13 },
      { key: 'employeeName', width: 18 },
      { key: 'siteName', width: 18 },
      { key: 'vendorName', width: 16 },
      { key: 'vendorContact', width: 16 },
      { key: 'workDescriptions', width: 32 },
      { key: 'paymentReceived', width: 16 },
      { key: 'expenses', width: 14 },
      { key: 'remainingPayment', width: 17 },
      { key: 'materialReceived', width: 18 },
      { key: 'materialConsumed', width: 18 },
      { key: 'materialRemaining', width: 18 },
      { key: 'status', width: 14 }
    ];

    const thinBorder = {
      top: { style: 'thin', color: { argb: 'FF475569' } },
      left: { style: 'thin', color: { argb: 'FF475569' } },
      bottom: { style: 'thin', color: { argb: 'FF475569' } },
      right: { style: 'thin', color: { argb: 'FF475569' } }
    };

    // Row 1: Title Banner (exact template Row 1)
    ws.mergeCells('A1:N1');
    const titleCell = ws.getCell('A1');
    titleCell.value = 'TEAM/SITE OVERVIEW SHEET';
    titleCell.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(1).height = 30;

    // Row 2: Metadata Bar (exact template Row 2 positions)
    ws.getRow(2).height = 22;
    const setMetaLabel = (cellRef, text) => {
      const c = ws.getCell(cellRef);
      c.value = text;
      c.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      c.alignment = { vertical: 'middle', horizontal: 'right' };
    };
    const setMetaValue = (range, cellRef, text, colsToStyle = []) => {
      if (range) ws.mergeCells(range);
      const c = ws.getCell(cellRef);
      c.value = text;
      const targets = colsToStyle.length ? colsToStyle : [cellRef];
      targets.forEach(ref => {
        const cell = ws.getCell(ref);
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E3A5F' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        cell.border = { bottom: { style: 'thin', color: { argb: 'FF334155' } } };
      });
    };

    setMetaLabel('B2', 'Project / Site:');
    setMetaValue('C2:D2', 'C2', meta.projectSite, ['C2', 'D2']);
    setMetaLabel('E2', 'Month:');
    setMetaValue('F2:G2', 'F2', meta.monthLabel, ['F2', 'G2']);
    setMetaLabel('H2', 'Year:');
    setMetaValue(null, 'I2', meta.yearLabel, ['I2']);
    setMetaLabel('J2', 'Employee Name :');
    setMetaValue('K2:N2', 'K2', meta.employeeName, ['K2', 'L2', 'M2', 'N2']);

    // Row 3: Spacer row (exact template Row 3)
    ws.getRow(3).height = 8;

    // Row 4: Exact 14 Column Headers
    const headerRow = ws.getRow(4);
    headerRow.height = 28;
    TSO_SHEET_HEADERS.forEach((hText, colIdx) => {
      const cell = headerRow.getCell(colIdx + 1);
      cell.value = hText;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2C5282' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = thinBorder;
    });

    // Rows 5..35+ (minimum 31 numbered rows matching official template)
    const totalRows = Math.max(31, records.length);
    for (let i = 0; i < totalRows; i++) {
      const excelRowNum = 5 + i;
      const row = ws.getRow(excelRowNum);
      const hasData = i < records.length;
      const vals = hasData ? getTeamSiteOverviewRowValues(records[i], i + 1) : null;

      const rowArr = hasData
        ? [
            vals.srNo,
            vals.date,
            vals.employeeName,
            vals.siteName,
            vals.vendorName,
            vals.vendorContact,
            vals.workDescriptions,
            vals.paymentReceived,
            vals.expenses,
            vals.remainingPayment,
            vals.materialReceived,
            vals.materialConsumed,
            vals.materialRemaining,
            vals.status
          ]
        : [i + 1, '', '', '', '', '', '', '', '', '', '', '', '', ''];

      row.height = hasData
        ? Math.max(20, Math.min(60, Math.ceil((vals.workDescriptions.length || 1) / 30) * 15 + 6))
        : 18;

      const isStriped = hasData && (i % 2 === 1);
      for (let col = 1; col <= 14; col++) {
        const cell = row.getCell(col);
        cell.value = rowArr[col - 1];
        cell.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF0F172A' } };
        cell.border = thinBorder;
        if (isStriped) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        }
        if (col === 1 || col === 2 || col === 14) {
          cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        } else if (col === 8 || col === 9 || col === 10) {
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          if (hasData) cell.numFmt = '#,##0.00';
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        }
      }
    }

    // TOTAL Summary Row
    const totals = computeWorkRecordsTotals(records);
    const totalRowNum = 5 + totalRows;
    ws.mergeCells(`A${totalRowNum}:G${totalRowNum}`);
    const totalRow = ws.getRow(totalRowNum);
    totalRow.height = 24;
    totalRow.getCell(1).value = 'TOTAL';
    totalRow.getCell(8).value = totals.totalReceived;
    totalRow.getCell(9).value = totals.totalExpenses;
    totalRow.getCell(10).value = totals.netRemaining;

    for (let col = 1; col <= 14; col++) {
      const cell = totalRow.getCell(col);
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.border = thinBorder;
      if (col === 1) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (col === 8 || col === 9 || col === 10) {
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
        cell.numFmt = '#,##0.00';
      }
    }

    // Two spacer rows + Signature Footer Row (matching exact template)
    const sigRowNum = totalRowNum + 3;
    ws.getRow(sigRowNum).height = 24;
    ws.mergeCells(`A${sigRowNum}:E${sigRowNum}`);
    ws.mergeCells(`F${sigRowNum}:K${sigRowNum}`);
    ws.mergeCells(`L${sigRowNum}:N${sigRowNum}`);

    const prepCell = ws.getCell(`A${sigRowNum}`);
    prepCell.value = 'Prepared by: ______________';
    prepCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
    prepCell.alignment = { vertical: 'middle', horizontal: 'left' };

    const checkCell = ws.getCell(`F${sigRowNum}`);
    checkCell.value = 'Checked by: ______________';
    checkCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
    checkCell.alignment = { vertical: 'middle', horizontal: 'center' };

    const apprCell = ws.getCell(`L${sigRowNum}`);
    apprCell.value = 'Approved by: ______________';
    apprCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
    apprCell.alignment = { vertical: 'middle', horizontal: 'right' };

    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `TEAM_SITE_OVERVIEW_${meta.fileSlug}.xlsx`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Excel (.xlsx) sheet downloaded!', 'success');
  } catch (err) {
    console.error('Excel export failed:', err);
    showToast('Excel generation error — downloading CSV fallback', 'warning');
    exportTeamSiteOverviewCSV(source);
  }
}

function exportWorkRecordsToCSV() {
  exportTeamSiteOverviewCSV('admin');
}

async function exportAllEmployeesWorkRecordsToCSV() {
  exportTeamSiteOverviewCSV('admin');
}

// ==========================================================================
// WORK PROGRESS DASHBOARD
// ==========================================================================
let progressDataCache = [];

async function loadWorkProgress() {
  const dateFilter = document.getElementById('progress-date-filter');
  if (!dateFilter.value) {
    dateFilter.value = getLocalDateString();
  }

  try {
    const [employees, attendance, workRecords] = await Promise.all([
      API.getEmployees(),
      API.getAttendanceLogs(dateFilter.value),
      API.getWorkRecords(null, null)
    ]);

    // Filter work records for the selected date
    const todayWorkRecords = workRecords.filter(r => r.date === dateFilter.value);

    progressDataCache = { employees, attendance, workRecords: todayWorkRecords };

    // Calculate financial metrics
    const totalMoneySpent = attendance.reduce((sum, r) => sum + (r.moneySpent || 0), 0);
    const activeWorkers = employees.filter(e => e.status === 'IN').length;
    const tasksCompleted = todayWorkRecords.filter(r => r.otherRemarks === 'COMPLETE').length;
    const totalMinutes = attendance.reduce((sum, r) => sum + (r.duration || 0), 0);
    const totalHours = Math.floor(totalMinutes / 60);

    // Update stat cards
    document.getElementById('progress-total-spent').textContent = `PKR ${totalMoneySpent.toLocaleString()}`;
    document.getElementById('progress-active-workers').textContent = activeWorkers;
    document.getElementById('progress-completed-today').textContent = tasksCompleted;
    document.getElementById('progress-total-hours').textContent = `${totalHours}h`;

    // Render progress feed
    renderProgressFeed(employees, attendance, todayWorkRecords);

    // Render cost breakdown table
    renderCostBreakdown(employees, attendance, todayWorkRecords);

  } catch (err) {
    showToast('Failed to load work progress data', 'error');
    console.error(err);
  }
}

function renderProgressFeed(employees, attendance, workRecords) {
  const feedContainer = document.getElementById('progress-feed');
  feedContainer.innerHTML = '';

  // Combine attendance and work records into a timeline
  const timelineItems = [];

  // Add attendance records
  attendance.forEach(att => {
    const employee = employees.find(e => e.id === att.employeeId);
    if (!employee) return;

    const status = att.clockOutTime ? 'Completed' : 'Active';
    const statusClass = att.clockOutTime ? 'status-completed' : 'status-active';

    timelineItems.push({
      type: 'attendance',
      timestamp: att.clockOutTime || att.clockInTime,
      employee,
      status,
      statusClass,
      data: att,
      location: att.clockOutLocation || att.clockInLocation
    });
  });

  // Add work records
  workRecords.forEach(wr => {
    const employee = employees.find(e => e.id === wr.employeeId);
    if (!employee) return;

    const status = wr.otherRemarks === 'COMPLETE' ? 'Completed' : wr.otherRemarks === 'PENDING' ? 'On Break' : 'Active';
    const statusClass = wr.otherRemarks === 'COMPLETE' ? 'status-completed' : wr.otherRemarks === 'PENDING' ? 'status-break' : 'status-active';

    timelineItems.push({
      type: 'work',
      timestamp: wr.createdAt,
      employee,
      status,
      statusClass,
      data: wr,
      location: null
    });
  });

  // Sort by timestamp (newest first)
  timelineItems.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  if (timelineItems.length === 0) {
    feedContainer.innerHTML = '<div class="progress-empty">No work progress recorded for this date.</div>';
    return;
  }

  // Render timeline
  timelineItems.forEach(item => {
    const card = document.createElement('div');
    card.className = 'progress-card';

    const timeStr = formatDateTime(item.timestamp);
    const locationLink = item.location
      ? `<a href="https://www.google.com/maps?q=${item.location.latitude},${item.location.longitude}" target="_blank" class="location-link">
           <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" style="width:14px;height:14px;">
             <path stroke-linecap="round" stroke-linejoin="round" d="M15 10.5a3 3 0 11-6 0 3 3 0 016 0z" />
             <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1115 0z" />
           </svg>
           View Location
         </a>`
      : '<span class="text-muted" style="font-size:0.8rem">No GPS</span>';

    if (item.type === 'attendance') {
      const duration = item.data.duration ? `${item.data.duration}m` : 'Active';
      const notes = item.data.performanceNotes || 'No performance notes';
      const moneySpent = item.data.moneySpent ? `PKR ${item.data.moneySpent.toLocaleString()}` : 'PKR 0';
      const photoHtml = item.data.image ? `
        <div class="progress-detail" style="margin-top: 0.5rem; display: block;">
          <span class="detail-label">Work Photo:</span>
          <img src="${item.data.image}" alt="Work Photo" class="progress-photo-thumbnail" style="max-width: 120px; max-height: 90px; border-radius: var(--radius-sm); border: 1px solid var(--border-color); cursor: pointer; display: block; margin-top: 0.25rem; object-fit: cover;" />
        </div>
      ` : '';

      card.innerHTML = `
        <div class="progress-card-header">
          <div class="progress-employee-info">
            <div class="progress-avatar">${item.employee.name.charAt(0).toUpperCase()}</div>
            <div>
              <strong>${item.employee.name}</strong>
              <span class="badge-role">${item.employee.role || 'Staff'}</span>
            </div>
          </div>
          <span class="progress-badge ${item.statusClass}">${item.status}</span>
        </div>
        <div class="progress-card-body">
          <div class="progress-detail">
            <span class="detail-label">Time:</span>
            <span class="detail-value">${timeStr}</span>
          </div>
          <div class="progress-detail">
            <span class="detail-label">Duration:</span>
            <span class="detail-value">${duration}</span>
          </div>
          <div class="progress-detail">
            <span class="detail-label">Money Spent:</span>
            <span class="detail-value">${moneySpent}</span>
          </div>
          <div class="progress-detail">
            <span class="detail-label">Location:</span>
            <span class="detail-value">${locationLink}</span>
          </div>
          ${photoHtml}
          <div class="progress-notes">
            <span class="detail-label">Notes:</span>
            <p class="detail-notes">${notes}</p>
          </div>
        </div>
      `;
    } else {
      const payment = item.data.paymentIssuance ? `PKR ${item.data.paymentIssuance.toLocaleString()}` : 'PKR 0';
      const workDesc = item.data.performedWork || 'No work description';

      card.innerHTML = `
        <div class="progress-card-header">
          <div class="progress-employee-info">
            <div class="progress-avatar">${item.employee.name.charAt(0).toUpperCase()}</div>
            <div>
              <strong>${item.employee.name}</strong>
              <span class="badge-role">${item.employee.role || 'Staff'}</span>
            </div>
          </div>
          <span class="progress-badge ${item.statusClass}">${item.status}</span>
        </div>
        <div class="progress-card-body">
          <div class="progress-detail">
            <span class="detail-label">Time:</span>
            <span class="detail-value">${timeStr}</span>
          </div>
          <div class="progress-detail">
            <span class="detail-label">Payment:</span>
            <span class="detail-value">${payment}</span>
          </div>
          <div class="progress-notes">
            <span class="detail-label">Work:</span>
            <p class="detail-notes">${workDesc}</p>
          </div>
        </div>
      `;
    }

    // Bind thumbnail click if image exists
    card.querySelectorAll('.progress-photo-thumbnail').forEach(img => {
      img.addEventListener('click', () => {
        openPhotoModal(img.src);
      });
    });

    feedContainer.appendChild(card);
  });
}

function renderCostBreakdown(employees, attendance, workRecords) {
  const tbody = document.querySelector('#progress-cost-table tbody');
  tbody.innerHTML = '';

  if (employees.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="table-empty">No employees found.</td></tr>';
    return;
  }

  employees.forEach(emp => {
    const empAttendance = attendance.filter(a => a.employeeId === emp.id);
    const empWorkRecords = workRecords.filter(w => w.employeeId === emp.id);

    const totalMinutes = empAttendance.reduce((sum, a) => sum + (a.duration || 0), 0);
    const totalHours = (totalMinutes / 60).toFixed(1);
    const totalMoneySpent = empAttendance.reduce((sum, a) => sum + (a.moneySpent || 0), 0);
    const tasksCompleted = empWorkRecords.filter(w => w.otherRemarks === 'COMPLETE').length;

    const statusBadge = emp.status === 'IN'
      ? '<span class="status-indicator status-in">Active</span>'
      : '<span class="status-indicator status-out">Clocked Out</span>';

    const lastLocation = empAttendance.length > 0 && empAttendance[0].clockOutLocation
      ? `<a href="https://www.google.com/maps?q=${empAttendance[0].clockOutLocation.latitude},${empAttendance[0].clockOutLocation.longitude}" target="_blank" class="map-link">View</a>`
      : empAttendance.length > 0 && empAttendance[0].clockInLocation
      ? `<a href="https://www.google.com/maps?q=${empAttendance[0].clockInLocation.latitude},${empAttendance[0].clockInLocation.longitude}" target="_blank" class="map-link">View</a>`
      : '<span class="text-muted">—</span>';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${emp.name}</strong></td>
      <td><span class="badge-role">${emp.role || 'Staff'}</span></td>
      <td>${statusBadge}</td>
      <td>${totalHours}h</td>
      <td>PKR ${totalMoneySpent.toLocaleString()}</td>
      <td>${tasksCompleted}</td>
      <td>${lastLocation}</td>
    `;
    tbody.appendChild(tr);
  });
}

// ==========================================================================
// MODALS LOGIC
// ==========================================================================
function openAdminAuthModal() {
  document.getElementById('admin-auth-modal').classList.remove('hidden');
  document.getElementById('auth-error-msg').classList.add('hidden');
  document.getElementById('auth-passcode').value = '';
  document.getElementById('auth-passcode').focus();
}

// ==========================================================================
// FORM SUBMISSIONS (DOCUMENTS)
// ==========================================================================

// Employee: submit new document
async function handleAddDocumentSubmit(e) {
  e.preventDefault();
  if (!selectedEmployee) return;

  const formType = document.getElementById('doc-type').value;
  const docNumber = document.getElementById('doc-number').value.trim();
  const docNotes = document.getElementById('doc-notes').value.trim();

  if (!formType || !docNumber) {
    showToast('Document type and number/title are required', 'error');
    return;
  }

  try {
    const existingSubmissions = await API.getFormSubmissions(selectedEmployee.id);
    const hasSameDocument = Array.isArray(existingSubmissions)
      ? existingSubmissions.some(sub => sub.formType === formType)
      : false;

    if (hasSameDocument) {
      showToast(`You have already submitted a ${formType} document.`, 'warning');
      return;
    }

    const payload = {
      employeeId: selectedEmployee.id,
      employeeName: selectedEmployee.name,
      formType,
      formData: {
        documentNumber: docNumber,
        notes: docNotes,
        documentImage: selectedDocumentImageBase64 || null
      }
    };

    const res = await API.saveFormSubmission(payload);
    if (res.success || res.submission) {
      showToast('Document submitted successfully', 'success');
      document.getElementById('form-add-document').reset();
      resetDocumentUpload();
      await loadEmployeeForms();
    } else {
      showToast(res.error || 'Failed to submit documents', 'error');
    }
  } catch (err) {
    showToast('Connection error', 'error');
  }
}

// Employee: load their form submissions
async function loadEmployeeForms() {
  if (!selectedEmployee) return;

  try {
    const response = await API.getFormSubmissions(selectedEmployee.id);
    const submissions = Array.isArray(response) ? response : [];
    const documentSubmissions = submissions.filter(sub => sub.formType !== 'Leave');

    const formContainer = document.getElementById('emp-doc-form-container');
    const tableWrapper = document.getElementById('emp-doc-table-wrapper');
    const tbody = document.querySelector('#emp-forms-table tbody');

    // Always show form container and table wrapper so they can submit multiple types
    if (formContainer) formContainer.classList.remove('hidden');
    if (tableWrapper) tableWrapper.classList.remove('hidden');

    // Hide the submitted message panel (it's no longer a one-time block)
    const submittedMessage = document.getElementById('emp-doc-submitted-message');
    if (submittedMessage) submittedMessage.classList.add('hidden');

    // Disable already submitted document types in the dropdown
    const docTypeSelect = document.getElementById('doc-type');
    if (docTypeSelect) {
      const submittedTypes = documentSubmissions.map(sub => sub.formType);
      Array.from(docTypeSelect.options).forEach(opt => {
        if (opt.value && opt.value !== '') {
          const isSubmitted = submittedTypes.includes(opt.value);
          opt.disabled = isSubmitted;
          if (isSubmitted) {
            opt.text = opt.text.replace(' (Submitted)', '') + ' (Submitted)';
          } else {
            opt.text = opt.text.replace(' (Submitted)', '');
          }
        }
      });
      docTypeSelect.value = '';
    }

    if (documentSubmissions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="table-empty">No documents submitted yet.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    documentSubmissions.forEach((sub, idx) => {
      const tr = document.createElement('tr');
      const submittedDate = sub.submittedAt ? new Date(sub.submittedAt).toLocaleDateString() : '-';
      
      const typeLabels = {
        CNIC: 'CNIC / ID Card',
        CV: 'CV / Resume',
        Certificate: 'Certificate',
        Contract: 'Contract / Agreement',
        BankDetails: 'Bank Details',
        Leave: 'Leave Application',
        Other: 'Other'
      };
      const typeLabel = typeLabels[sub.formType] || sub.formType;

      tr.innerHTML = `
        <td class="col-sn">${idx + 1}</td>
        <td>${submittedDate}</td>
        <td><span class="badge-role">${typeLabel}</span></td>
        <td>${sub.formData?.documentNumber || '-'}</td>
        <td>${sub.formData?.notes || '-'}</td>
        <td><span class="status-indicator status-in" style="font-size:0.75rem;">Submitted</span></td>
        <td>-</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    console.error('Failed to load documents:', err);
    showToast('Failed to load documents', 'error');
    const tbody = document.querySelector('#emp-forms-table tbody');
    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="7" class="table-empty">Failed to load documents.</td></tr>';
    }
  }
}

// Admin: load form submissions with filters
async function loadAdminForms() {
  const empSelect = document.getElementById('admin-form-employee');
  const typeSelect = document.getElementById('admin-form-type');

  try {
    const employees = await API.getEmployees();
    const currentVal = empSelect.value;
    empSelect.innerHTML = '<option value="">All Employees</option>';
    employees.forEach(emp => {
      const opt = document.createElement('option');
      opt.value = emp.id;
      opt.textContent = emp.name;
      empSelect.appendChild(opt);
    });
    if (currentVal) empSelect.value = currentVal;

    const employeeId = empSelect.value || null;
    const formType = typeSelect.value || null;

    const response = await API.getFormSubmissions(employeeId, formType);
    const submissions = Array.isArray(response) ? response : [];
    const tbody = document.querySelector('#admin-forms-table tbody');
    tbody.innerHTML = '';

    if (submissions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="table-empty">No form submissions found.</td></tr>';
      return;
    }

    const typeLabels = {
      CNIC: 'CNIC / ID Card',
      CV: 'CV / Resume',
      Certificate: 'Certificate',
      Contract: 'Contract / Agreement',
      BankDetails: 'Bank Details',
      Leave: 'Leave Application',
      Other: 'Other'
    };

    submissions.forEach((sub, idx) => {
      const tr = document.createElement('tr');
      const submittedDate = sub.submittedAt ? new Date(sub.submittedAt).toLocaleDateString() : '-';
      const typeLabel = typeLabels[sub.formType] || sub.formType;
      const filePreviewButton = sub.formData?.documentImage
        ? `<button class="btn btn-secondary btn-view-doc" data-img="${sub.formData.documentImage}">View</button>`
        : '<span class="text-muted" style="font-size:0.85rem;">No file</span>';

      const status = sub.formData?.status || 'SUBMITTED';
      let statusBadge = '<span class="badge" style="background:#6c757d;color:#fff;">Submitted</span>';
      if (status === 'PENDING') {
        statusBadge = '<span class="badge" style="background:#ffc107;color:#212529;">Pending</span>';
      } else if (status === 'APPROVED') {
        statusBadge = '<span class="badge" style="background:#28a745;color:#fff;">Approved</span>';
      } else if (status === 'REJECTED') {
        statusBadge = '<span class="badge" style="background:#dc3545;color:#fff;">Rejected</span>';
      }

      let actionsHtml = '-';
      if (sub.formType === 'Leave' && status === 'PENDING') {
        actionsHtml = `
          <button class="btn btn-sm btn-success btn-approve-leave" data-id="${sub.id}" style="padding:0.2rem 0.5rem;font-size:0.75rem;margin-right:0.25rem;">Approve</button>
          <button class="btn btn-sm btn-danger btn-reject-leave" data-id="${sub.id}" style="padding:0.2rem 0.5rem;font-size:0.75rem;">Reject</button>
        `;
      }

      tr.innerHTML = `
        <td class="col-sn">${idx + 1}</td>
        <td><strong>${sub.employeeName}</strong></td>
        <td>${submittedDate}</td>
        <td><span class="badge-role">${typeLabel}</span></td>
        <td>${sub.formData?.documentNumber || '-'}</td>
        <td>${sub.formData?.notes || '-'}</td>
        <td>${statusBadge}</td>
        <td>${filePreviewButton}</td>
        <td>${actionsHtml}</td>
      `;
      tbody.appendChild(tr);
    });
    tbody.querySelectorAll('.btn-view-doc').forEach(btn => {
      btn.addEventListener('click', () => openPhotoModal(btn.getAttribute('data-img')));
    });
    tbody.querySelectorAll('.btn-approve-leave').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        try {
          btn.disabled = true;
          const res = await API.approveFormSubmission(id);
          if (res.success) {
            showToast('Leave application approved & attendance updated!', 'success');
            await loadAdminForms();
            if (typeof loadAttendanceData === 'function') loadAttendanceData();
          } else {
            showToast(res.error || 'Failed to approve', 'error');
            btn.disabled = false;
          }
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    });
    tbody.querySelectorAll('.btn-reject-leave').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        try {
          btn.disabled = true;
          const res = await API.rejectFormSubmission(id);
          if (res.success) {
            showToast('Leave application rejected', 'info');
            await loadAdminForms();
          } else {
            showToast(res.error || 'Failed to reject', 'error');
            btn.disabled = false;
          }
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    });
  } catch (err) {
    showToast('Failed to load form submissions', 'error');
  }
}

// Export forms to CSV
function exportFormsToCSV() {
  const empSelect = document.getElementById('admin-form-employee');
  const typeSelect = document.getElementById('admin-form-type');
  const empValue = empSelect.value;
  const typeValue = typeSelect.value;

  // Fetch filtered data
  API.getFormSubmissions(empValue || null, typeValue || null).then(submissions => {
    if (!submissions || submissions.length === 0) {
      showToast('No records to export', 'warning');
      return;
    }

    const typeLabels = {
      CNIC: 'CNIC / ID Card',
      CV: 'CV / Resume',
      Certificate: 'Certificate',
      Contract: 'Contract / Agreement',
      BankDetails: 'Bank Details',
      Leave: 'Leave Application',
      Other: 'Other'
    };

    const headers = ['S.No', 'Employee Name', 'Submitted Date', 'Type', 'Number / Title', 'Notes'];
    const rows = [headers.join(',')];

    submissions.forEach((sub, idx) => {
      const submittedDate = sub.submittedAt ? new Date(sub.submittedAt).toLocaleDateString() : '';
      const typeLabel = typeLabels[sub.formType] || sub.formType;
      rows.push([
        idx + 1,
        `"${(sub.employeeName || '').replace(/"/g, '""')}"`,
        submittedDate,
        typeLabel,
        `"${(sub.formData?.documentNumber || '').replace(/"/g, '""')}"`,
        `"${(sub.formData?.notes || '').replace(/"/g, '""')}"`
      ]);
    });

    const csvContent = "data:text/csv;charset=utf-8," + rows.map(e => e.join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Form_Submissions_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Form submissions exported', 'success');
  }).catch(err => {
    console.error('Export error:', err);
    showToast('Failed to export', 'error');
  });
}

// Export forms to PDF
function exportFormsToPDF() {
  const tableContainer = document.getElementById('admin-forms-table');
  if (!tableContainer) return;

  const opt = {
    margin: 0.5,
    filename: `Form_Submissions_${new Date().toISOString().split('T')[0]}.pdf`,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2 },
    jsPDF: { unit: 'in', format: 'a4', orientation: 'landscape' }
  };

  showToast('Generating PDF...', 'info');
  html2pdf().set(opt).from(tableContainer).save().then(() => {
    showToast('PDF Exported Successfully', 'success');
  });
}

// ==========================================================================
// EVALUATIONS LOGIC (AUTOMATIC)
// ==========================================================================
function initEvaluationsTab() {
  const monthInput = document.getElementById('eval-month');
  if (!monthInput) return;
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  
  if (!monthInput.value) {
    monthInput.value = currentMonth;
  }

  monthInput.addEventListener('change', () => {
    if (currentView === 'admin' && getAdminPasscode()) {
      loadEvaluations();
    }
  });
  // Do NOT execute loadEvaluations() eagerly on startup to avoid unauthenticated 401 calls.
  // switchAdminTab('tab-evaluations') calls it when the admin navigates to the evaluations tab.
}

async function loadEvaluations() {
  // Only execute when admin is unlocked and active
  if (currentView !== 'admin' && !getAdminPasscode()) {
    return;
  }
  const monthInput = document.getElementById('eval-month');
  const month = monthInput ? monthInput.value : '';
  if (!month) return;
  
  const tbody = document.querySelector('#evaluations-table tbody');
  if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Calculating...</td></tr>';
  
  try {
    // Fetch all required data for calculation
    const [employees, allAttendance, workRecords] = await Promise.all([
      API.getEmployees().catch(() => []),
      API.getAttendanceLogs().catch(err => {
        if (err && (err.status === 401 || err.message === 'Unauthorized')) return [];
        throw err;
      }),
      API.getWorkRecords().catch(() => [])
    ]);
    
    // Filter attendance and work records by the selected month
    const monthAttendance = allAttendance.filter(a => a.date && a.date.startsWith(month));
    const monthWorkRecords = workRecords.filter(w => w.date && w.date.startsWith(month));

    const stats = {};

    // Initialize stats
    employees.forEach(emp => {
      stats[emp.id] = {
        name: emp.name,
        totalDays: 0,
        totalHours: 0,
        workCount: 0,
        score: 0
      };
    });

    // Process Attendance
    monthAttendance.forEach(a => {
      if (stats[a.employeeId]) {
        stats[a.employeeId].totalDays += 1;
        if (a.duration) {
          stats[a.employeeId].totalHours += (a.duration / 60); // minutes to hours
        }
      }
    });

    // Process Work Records
    monthWorkRecords.forEach(w => {
      if (stats[w.employeeId]) {
        stats[w.employeeId].workCount += 1;
      }
    });

    const evaluations = [];
    
    // Calculate Score (Max ~100)
    for (const id in stats) {
      const s = stats[id];
      // Include all employees, even if they haven't worked this month
      let rawScore = (s.totalDays * 2) + (s.totalHours * 0.2) + (s.workCount * 1);
      s.score = Math.min(100, Math.round(rawScore));
      evaluations.push(s);
    }

    if (evaluations.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty">No employees found.</td></tr>';
      document.getElementById('best-employee-card').innerHTML = 'No employees available';
      return;
    }
    
    // Sort by score descending
    evaluations.sort((a, b) => b.score - a.score);
    
    const bestEval = evaluations[0];
    
    if (bestEval.score > 0) {
      document.getElementById('best-employee-card').innerHTML = `
        <div style="font-size: 2rem;">🌟 ${bestEval.name} 🌟</div>
        <div style="font-size: 1.2rem; margin-top: 0.5rem; font-weight: normal; color: var(--text-muted);">
          Auto-Score: <strong>${bestEval.score}</strong> / 100
        </div>
      `;
    } else {
      document.getElementById('best-employee-card').innerHTML = `
        <div style="font-size: 1.2rem; color: var(--text-muted); margin-top: 0.5rem;">
          No work recorded yet for this month.
        </div>
      `;
    }

    tbody.innerHTML = '';
    evaluations.forEach((ev, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><strong>${ev.name}</strong></td>
        <td>${ev.totalHours.toFixed(1)} hrs</td>
        <td>${ev.totalDays} days</td>
        <td>${ev.workCount}</td>
        <td><span class="badge ${ev.score >= 50 ? 'badge-in' : (ev.score > 0 ? 'badge-out' : '')}">${ev.score}</span></td>
      `;
      tbody.appendChild(tr);
    });
    
  } catch (err) {
    if (err && (err.status === 401 || err.message === 'Unauthorized')) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Admin authentication required to view evaluations.</td></tr>';
      return;
    }
    console.error('Error calculating evaluations:', err);
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="table-empty">Error calculating evaluations.</td></tr>';
  }
}

// ==========================================================================
// PWA INSTALLATION LOGIC
// ==========================================================================
let deferredPrompt;

function showInstallButton() {
  const installBtn = document.getElementById('btn-install-app');
  if (installBtn) {
    installBtn.style.display = 'flex';
  }
}

function hideInstallButton() {
  const installBtn = document.getElementById('btn-install-app');
  if (installBtn) {
    installBtn.style.display = 'none';
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  // Prevent the mini-infobar from appearing on mobile
  e.preventDefault();
  deferredPrompt = e;
  showInstallButton();
});

function handleInstallClick() {
  const installBtn = document.getElementById('btn-install-app');
  if (!deferredPrompt) {
    showToast('Install prompt is not available yet. Please try again later.', 'warning');
    return;
  }

  deferredPrompt.prompt();
  deferredPrompt.userChoice.then(({ outcome }) => {
    console.log(`User response to the install prompt: ${outcome}`);
    deferredPrompt = null;
    hideInstallButton();
  }).catch((err) => {
    console.error('Install prompt error:', err);
    showToast('Unable to show install prompt.', 'error');
  });
}

window.addEventListener('appinstalled', () => {
  hideInstallButton();
  deferredPrompt = null;
  console.log('PWA was installed');
});

function closeAdminAuthModal() {
  document.getElementById('admin-auth-modal').classList.add('hidden');
}

// ==========================================================================
// EMPLOYEE SESSION & PIN AUTH LOGIC
// ==========================================================================
let authTargetEmployee = null;

function clickEmployeeFromList(employee) {
  const sessionId = localStorage.getItem('loggedInEmployeeId');
  if (sessionId === employee.id) {
    selectEmployee(employee);
    setupEmployeeSessionUI(employee);
  } else {
    openEmployeeAuthModal(employee);
  }
}

function openEmployeeAuthModal(employee) {
  authTargetEmployee = employee;
  document.getElementById('emp-auth-title').innerText = `Verify PIN for ${employee.name}`;
  document.getElementById('employee-auth-modal').classList.remove('hidden');
  document.getElementById('emp-auth-error-msg').classList.add('hidden');
  const pinField = document.getElementById('emp-auth-pin');
  pinField.value = '';
  pinField.focus();
}

function closeEmployeeAuthModal() {
  document.getElementById('employee-auth-modal').classList.add('hidden');
  authTargetEmployee = null;
}

async function handleEmployeeAuthSubmit(e) {
  e.preventDefault();
  if (!authTargetEmployee) return;
  
  const pinInput = document.getElementById('emp-auth-pin');
  const pin = pinInput.value;
  const errorMsg = document.getElementById('emp-auth-error-msg');
  
  errorMsg.classList.add('hidden');
  
  try {
    const res = await API.verifyEmployeePin(authTargetEmployee.id, pin);
    if (res.success) {
      localStorage.setItem('loggedInEmployeeId', authTargetEmployee.id);
      const emp = authTargetEmployee;
      closeEmployeeAuthModal();
      
      await selectEmployee(emp);
      setupEmployeeSessionUI(emp);
      showToast(`Welcome, ${emp.name}!`, 'success');
    } else {
      errorMsg.classList.remove('hidden');
      pinInput.value = '';
      pinInput.focus();
    }
  } catch (err) {
    errorMsg.classList.remove('hidden');
    pinInput.value = '';
    pinInput.focus();
  }
}

function setupEmployeeSessionUI(employee) {
  // Hide select list
  document.getElementById('select-employee-panel').classList.add('hidden');
  // Keep admin toggle visible (always protected by admin passcode)
  const toggleBtn = document.getElementById('btn-toggle-portal');
  if (toggleBtn && !strictEmployeeMode) {
    toggleBtn.classList.remove('hidden');
    toggleBtn.style.display = '';
  }
  // Show logout button
  document.getElementById('btn-employee-logout').classList.remove('hidden');
  // Show employee sub-tabs
  document.getElementById('employee-subnav').classList.remove('hidden');
  // Set session active to grid
  document.getElementById('portal-grid').classList.add('session-active');
  switchEmployeeTab('emp-pane-attendance');

  document.getElementById('emp-work-month').value = getCurrentMonthString();
  document.getElementById('emp-work-name').value = employee.name;

  // Make sure to request fresh location
  fetchLocation();
}

async function handleEmployeeLogout() {
  if (!selectedEmployee) return;

  localStorage.removeItem('loggedInEmployeeId');
  
  // Show select list
  document.getElementById('select-employee-panel').classList.remove('hidden');
  // Show admin toggle if not in strict employee mode
  if (!strictEmployeeMode) {
    document.getElementById('btn-toggle-portal').classList.remove('hidden');
  }
  // Hide logout button
  document.getElementById('btn-employee-logout').classList.add('hidden');
  // Clear session active grid
  document.getElementById('portal-grid').classList.remove('session-active', 'work-record-active');
  document.getElementById('employee-subnav').classList.add('hidden');
  switchEmployeeTab('emp-pane-attendance');

  // Reset selected employee details
  document.getElementById('clock-card-content').classList.add('hidden');
  document.getElementById('clock-card-placeholder').classList.remove('hidden');
  
  selectedEmployee = null;
  userLocation = null;
  empWorkViewScope = 'MY';
  empWorkInitDone = false;
  resetWorkEntryForm();
  stopShiftTimer();
  
  // Reload portal employees list
  loadEmployeesList();
  showToast('Logged out successfully', 'info');
}

// Change PIN Modal
function openChangePinModal() {
  if (!selectedEmployee) return;
  document.getElementById('change-pin-modal').classList.remove('hidden');
  document.getElementById('change-pin-error-msg').classList.add('hidden');
  document.getElementById('change-pin-old').value = '';
  document.getElementById('change-pin-new').value = '';
  document.getElementById('change-pin-old').focus();
}

function closeChangePinModal() {
  document.getElementById('change-pin-modal').classList.add('hidden');
}

async function handleChangePinSubmit(e) {
  e.preventDefault();
  if (!selectedEmployee) return;
  
  const oldPin = document.getElementById('change-pin-old').value;
  const newPin = document.getElementById('change-pin-new').value;
  const errorMsg = document.getElementById('change-pin-error-msg');
  
  errorMsg.classList.add('hidden');
  
  if (!/^\d{4}$/.test(newPin)) {
    showToast('New PIN must be exactly 4 digits.', 'error');
    return;
  }
  
  try {
    const res = await API.updateEmployeePin(selectedEmployee.id, oldPin, newPin);
    if (res.success) {
      closeChangePinModal();
      showToast('PIN changed successfully!', 'success');
    } else {
      errorMsg.innerText = res.error || 'Failed to change PIN.';
      errorMsg.classList.remove('hidden');
    }
  } catch (err) {
    errorMsg.innerText = 'Incorrect current PIN or invalid new PIN.';
    errorMsg.classList.remove('hidden');
  }
}

let strictEmployeeMode = false;

async function handleQueryParams() {
  const urlParams = new URLSearchParams(window.location.search);
  
  // 1. Strict Employee Mode check
  if (urlParams.get('mode') === 'employee') {
    strictEmployeeMode = true;
    const btnToggle = document.getElementById('btn-toggle-portal');
    if (btnToggle) btnToggle.classList.add('hidden');
    
    // Hide the employee list so they only see their own login/dashboard
    document.getElementById('select-employee-panel').classList.add('hidden');
    document.getElementById('portal-grid').classList.add('session-active');
  }
  
  // 2. Direct Employee Login link check (by token or empId)
  const tokenParam = urlParams.get('token');
  if (tokenParam) {
    try {
      const res = await API.getEmployeeByToken(tokenParam);
      if (res.success && res.employee) {
        const emp = res.employee;
        localStorage.setItem('loggedInEmployeeId', emp.id);
        selectEmployee(emp);
        setupEmployeeSessionUI(emp);
        checkAndShowLinkExpiryNotice(emp);
        return;
      }
    } catch (e) {
      console.error('Token login failed', e);
    }
  }
  const empIdParam = urlParams.get('empId');
  if (empIdParam) {
    const loggedInId = localStorage.getItem('loggedInEmployeeId');
    if (loggedInId !== empIdParam) {
      // Find the employee in loaded employees
      const emp = allEmployees.find(e => e.id === empIdParam);
      if (emp) {
        clickEmployeeFromList(emp);
      }
    }
  }
}

// ==========================================================================
// PHOTO UPLOAD & VIEW HELPER FUNCTIONS
// ==========================================================================
let selectedClockOutPhotoBase64 = null;

function compressImage(file, maxWidth, maxHeight, quality, callback) {
  const reader = new FileReader();
  reader.readAsDataURL(file);
  reader.onload = function (event) {
    const img = new Image();
    img.src = event.target.result;
    img.onload = function () {
      let width = img.width;
      let height = img.height;

      if (width > height) {
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
      } else {
        if (height > maxHeight) {
          width = Math.round((width * maxHeight) / height);
          height = maxHeight;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      callback(dataUrl);
    };
  };
}

function resetClockOutPhoto() {
  selectedClockOutPhotoBase64 = null;
  const fileInput = document.getElementById('clockout-photo');
  if (fileInput) fileInput.value = '';
  const previewContainer = document.getElementById('photo-preview-container');
  if (previewContainer) previewContainer.classList.add('hidden');
  const previewImg = document.getElementById('photo-preview');
  if (previewImg) previewImg.src = '';
}

function resetDocumentUpload() {
  selectedDocumentImageBase64 = null;
  const fileInput = document.getElementById('doc-file');
  if (fileInput) fileInput.value = '';
  const previewContainer = document.getElementById('doc-file-preview-container');
  if (previewContainer) previewContainer.classList.add('hidden');
  const previewImg = document.getElementById('doc-file-preview');
  if (previewImg) previewImg.src = '';
}

function openPhotoModal(imgSrc) {
  const modal = document.getElementById('photo-view-modal');
  const modalImg = document.getElementById('photo-modal-img');
  if (modal && modalImg) {
    modalImg.src = imgSrc;
    modal.classList.remove('hidden');
  }
}

function closePhotoModal() {
  const modal = document.getElementById('photo-view-modal');
  const modalImg = document.getElementById('photo-modal-img');
  if (modal) {
    modal.classList.add('hidden');
  }
  setTimeout(() => {
    if (modalImg) modalImg.src = '';
  }, 300);
}

// ==========================================================================
// DAILY CASH REGISTRY CARRY-OVER & PDF GENERATION
// ==========================================================================

async function getCarryOverBalanceForDate(employeeId, targetDateStr) {
  try {
    // Only look at records within the same month so balances don't leak across months
    const monthStr = targetDateStr.substring(0, 7); // "YYYY-MM"
    const allRecords = await API.getWorkRecords(employeeId, monthStr);
    if (!Array.isArray(allRecords) || allRecords.length === 0) {
      return 0;
    }
    
    // Sort them chronologically
    allRecords.sort((a, b) => new Date(a.date) - new Date(b.date));
    
    let runningBalance = 0;
    for (const rec of allRecords) {
      if (rec.date < targetDateStr) {
        const received = Number(rec.receivedAmount !== undefined ? rec.receivedAmount : (rec.paymentIssuance || 0));
        const expense = Number(rec.expenseAmount || 0);
        runningBalance = runningBalance + received - expense;
      }
    }
    return runningBalance;
  } catch (err) {
    console.error('Error calculating carry-over balance:', err);
    return 0;
  }
}

async function updateAutoCalculatedBalance(targetDate) {
  if (!selectedEmployee) return;
  
  // Use provided date or default to today
  const dateStr = targetDate || getLocalDateString();
  const receivedInput = document.getElementById('clockout-received');
  const expenseInput = document.getElementById('clockout-expense');
  const balanceInput = document.getElementById('clockout-balance');
  const prevBalanceInput = document.getElementById('clockout-starting-balance');
  
  if (!receivedInput || !expenseInput || !balanceInput || !prevBalanceInput) return;
  
  const receivedVal = Number(receivedInput.value) || 0;
  const expenseVal = Number(expenseInput.value) || 0;
  
  const carryOver = await getCarryOverBalanceForDate(selectedEmployee.id, dateStr);
  
  prevBalanceInput.value = carryOver.toFixed(2);
  
  const totalReceived = carryOver + receivedVal;
  const remaining = totalReceived - expenseVal;
  
  balanceInput.value = remaining.toFixed(2);
}

// Update starting balance and remaining balance in the "Add Daily Entry" form
async function updateWorkEntryBalance() {
  if (!selectedEmployee) return;
  
  const dateInput = document.getElementById('work-entry-date');
  const startingInput = document.getElementById('work-entry-starting-balance');
  const paymentInput = document.getElementById('work-entry-payment');
  const expenseInput = document.getElementById('work-entry-expense');
  const remainingInput = document.getElementById('work-entry-remaining-balance');
  
  if (!dateInput || !startingInput || !paymentInput || !expenseInput || !remainingInput) return;
  
  const targetDate = dateInput.value;
  if (!targetDate) return;
  
  const carryOver = await getCarryOverBalanceForDate(selectedEmployee.id, targetDate);
  const payment = Number(paymentInput.value) || 0;
  const expense = Number(expenseInput.value) || 0;
  const remaining = carryOver + payment - expense;
  
  startingInput.value = carryOver.toFixed(2);
  remainingInput.value = remaining.toFixed(2);
}

async function exportTeamSiteOverviewPDF(source = 'employee') {
  const meta = buildTeamSiteOverviewExportMeta(source);
  const records = meta.records;
  if (!records || records.length === 0) {
    showToast('No records match your filters to export', 'warning');
    return;
  }

  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed; inset:0; background:rgba(15,23,42,0.82); z-index:999995; display:flex; align-items:center; justify-content:center; color:#ffffff; font-family:Inter,sans-serif; font-size:1rem; font-weight:600;';
  overlay.innerHTML = '<div style="background:#1e293b; border:1px solid rgba(99,102,241,0.45); padding:1.25rem 2rem; border-radius:12px; box-shadow:0 20px 50px rgba(0,0,0,0.6);">📄 Generating TEAM/SITE OVERVIEW PDF...</div>';
  document.body.appendChild(overlay);

  const printContainer = document.createElement('div');
  printContainer.id = 'tso-pdf-render-target';
  printContainer.style.cssText = 'position:fixed; left:0; top:0; width:1120px; z-index:999990; background:#ffffff; color:#0f172a; box-sizing:border-box; padding:14px 18px; font-family:Calibri, Arial, Helvetica, sans-serif; font-size:9.5px; line-height:1.25; overflow:visible;';

  const totalRows = Math.max(31, records.length);
  const totals = computeWorkRecordsTotals(records);
  const fmtMoney = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  let rowsHtml = '';
  for (let i = 0; i < totalRows; i++) {
    if (i < records.length) {
      const r = getTeamSiteOverviewRowValues(records[i], i + 1);
      const rowBg = i % 2 === 1 ? '#f8fafc' : '#ffffff';
      rowsHtml += `
        <tr style="background:${rowBg}; page-break-inside:avoid;">
          <td style="border:1px solid #475569; padding:3px 4px; text-align:center; font-weight:600;">${r.srNo}</td>
          <td style="border:1px solid #475569; padding:3px 4px; text-align:center; white-space:nowrap;">${tsoEscapeHtml(r.date)}</td>
          <td style="border:1px solid #475569; padding:3px 4px; font-weight:600;">${tsoEscapeHtml(r.employeeName)}</td>
          <td style="border:1px solid #475569; padding:3px 4px;">${tsoEscapeHtml(r.siteName)}</td>
          <td style="border:1px solid #475569; padding:3px 4px;">${tsoEscapeHtml(r.vendorName)}</td>
          <td style="border:1px solid #475569; padding:3px 4px; white-space:nowrap;">${tsoEscapeHtml(r.vendorContact)}</td>
          <td style="border:1px solid #475569; padding:3px 4px; word-break:break-word;">${tsoEscapeHtml(r.workDescriptions)}</td>
          <td style="border:1px solid #475569; padding:3px 4px; text-align:right; white-space:nowrap;">${fmtMoney(r.paymentReceived)}</td>
          <td style="border:1px solid #475569; padding:3px 4px; text-align:right; white-space:nowrap;">${fmtMoney(r.expenses)}</td>
          <td style="border:1px solid #475569; padding:3px 4px; text-align:right; font-weight:700; white-space:nowrap;">${fmtMoney(r.remainingPayment)}</td>
          <td style="border:1px solid #475569; padding:3px 4px;">${tsoEscapeHtml(r.materialReceived)}</td>
          <td style="border:1px solid #475569; padding:3px 4px;">${tsoEscapeHtml(r.materialConsumed)}</td>
          <td style="border:1px solid #475569; padding:3px 4px;">${tsoEscapeHtml(r.materialRemaining)}</td>
          <td style="border:1px solid #475569; padding:3px 4px; text-align:center; font-weight:600;">${tsoEscapeHtml(r.status)}</td>
        </tr>
      `;
    } else {
      rowsHtml += `
        <tr style="background:#ffffff; height:17px;">
          <td style="border:1px solid #64748b; padding:2px 4px; text-align:center; color:#475569;">${i + 1}</td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
          <td style="border:1px solid #64748b; padding:2px 4px;"></td>
        </tr>
      `;
    }
  }

  printContainer.innerHTML = `
    <div style="width:100%; border:1.5px solid #1e3a5f; background:#ffffff;">
      <!-- Row 1: Exact Template Title -->
      <div style="background:#1e3a5f; color:#ffffff; text-align:center; padding:8px 12px; font-size:15px; font-weight:800; letter-spacing:0.06em;">
        TEAM/SITE OVERVIEW SHEET
      </div>

      <!-- Row 2: Exact Template Header Metadata -->
      <table style="width:100%; border-collapse:collapse; background:#f1f5f9; border-bottom:1.5px solid #334155; font-size:10px;">
        <tr>
          <td style="padding:6px 8px; font-weight:700; color:#0f172a; white-space:nowrap; width:10%;">Project / Site:</td>
          <td style="padding:6px 8px; font-weight:700; color:#1e3a5f; border-right:1px solid #cbd5e1; width:22%;">${tsoEscapeHtml(meta.projectSite)}</td>
          <td style="padding:6px 8px; font-weight:700; color:#0f172a; white-space:nowrap; width:7%;">Month:</td>
          <td style="padding:6px 8px; font-weight:700; color:#1e3a5f; border-right:1px solid #cbd5e1; width:18%;">${tsoEscapeHtml(meta.monthLabel)}</td>
          <td style="padding:6px 8px; font-weight:700; color:#0f172a; white-space:nowrap; width:6%;">Year:</td>
          <td style="padding:6px 8px; font-weight:700; color:#1e3a5f; border-right:1px solid #cbd5e1; width:9%;">${tsoEscapeHtml(meta.yearLabel)}</td>
          <td style="padding:6px 8px; font-weight:700; color:#0f172a; white-space:nowrap; width:12%;">Employee Name :</td>
          <td style="padding:6px 8px; font-weight:700; color:#1e3a5f; width:16%;">${tsoEscapeHtml(meta.employeeName)}</td>
        </tr>
      </table>

      <!-- Row 4+: Exact 14-Column Data Table -->
      <table style="width:100%; border-collapse:collapse; margin-top:6px; font-size:8.6px; table-layout:fixed;">
        <colgroup>
          <col style="width:3.5%;" />
          <col style="width:6.8%;" />
          <col style="width:8.5%;" />
          <col style="width:8.2%;" />
          <col style="width:7.5%;" />
          <col style="width:7.5%;" />
          <col style="width:14.5%;" />
          <col style="width:6.8%;" />
          <col style="width:6.2%;" />
          <col style="width:7.2%;" />
          <col style="width:6.2%;" />
          <col style="width:6.2%;" />
          <col style="width:6.2%;" />
          <col style="width:4.7%;" />
        </colgroup>
        <thead>
          <tr style="background:#2c5282; color:#ffffff;">
            ${TSO_SHEET_HEADERS.map(h => `<th style="border:1px solid #1e293b; padding:5px 3px; text-align:center; font-weight:700; vertical-align:middle; word-wrap:break-word;">${tsoEscapeHtml(h)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
          <tr style="background:#e2e8f0; font-weight:800; color:#0f172a;">
            <td colspan="7" style="border:1px solid #334155; padding:5px 8px; text-align:right; letter-spacing:0.04em;">TOTAL</td>
            <td style="border:1px solid #334155; padding:5px 4px; text-align:right; white-space:nowrap;">${fmtMoney(totals.totalReceived)}</td>
            <td style="border:1px solid #334155; padding:5px 4px; text-align:right; white-space:nowrap;">${fmtMoney(totals.totalExpenses)}</td>
            <td style="border:1px solid #334155; padding:5px 4px; text-align:right; white-space:nowrap;">${fmtMoney(totals.netRemaining)}</td>
            <td colspan="4" style="border:1px solid #334155; padding:5px 4px;"></td>
          </tr>
        </tbody>
      </table>

      <!-- Signature Footer Row (Exact Template Positions) -->
      <table style="width:100%; border-collapse:collapse; margin-top:22px; margin-bottom:10px; font-size:10.5px; font-weight:700; color:#0f172a;">
        <tr>
          <td style="width:33.3%; padding:4px 12px; text-align:left;">Prepared by: ______________</td>
          <td style="width:33.3%; padding:4px 12px; text-align:center;">Checked by: ______________</td>
          <td style="width:33.3%; padding:4px 12px; text-align:right;">Approved by: ______________</td>
        </tr>
      </table>
    </div>
  `;

  document.body.appendChild(printContainer);

  try {
    if (window.html2pdf) {
      const opt = {
        margin: [5, 5, 5, 5],
        filename: `TEAM_SITE_OVERVIEW_${meta.fileSlug}.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: {
          scale: 2,
          useCORS: true,
          logging: false,
          scrollX: 0,
          scrollY: 0,
          windowWidth: 1120
        },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
        pagebreak: { mode: ['css', 'legacy'] }
      };
      await window.html2pdf().set(opt).from(printContainer).save();
      showToast('PDF downloaded in exact Team/Site Overview format!', 'success');
    } else {
      showToast('html2pdf library offline. Opening browser print dialog...', 'info');
      window.print();
    }
  } catch (err) {
    console.error('Error generating Team/Site Overview PDF:', err);
    showToast('Failed to generate PDF', 'error');
  } finally {
    if (document.body.contains(printContainer)) document.body.removeChild(printContainer);
    if (document.body.contains(overlay)) document.body.removeChild(overlay);
  }
}

// Backward-compatible alias
async function exportWorkRecordsToPDF() {
  return exportTeamSiteOverviewPDF('employee');
}

// ==========================================================================
// BOOTSTRAP EVENT BINDINGS
// ==========================================================================
document.addEventListener('DOMContentLoaded', () => {
  // Ensure admin session starts locked on every fresh load
  adminPasscode = '';
  try {
    localStorage.removeItem('attendance_admin_passcode');
    if (typeof Store !== 'undefined' && Store.clearPasscode) {
      Store.clearPasscode();
    }
  } catch (e) {}

  // 1. Init clock
  initClock();
  initEmergencySalaryGenerator();
  
  // Register Service Worker for PWA
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js')
      .then(() => console.log('Service Worker Registered'))
      .catch(err => console.error('Service Worker Registry Failed', err));
  }
  
  // Install button handler
  const installBtn = document.getElementById('btn-install-app');
  if (installBtn) {
    installBtn.addEventListener('click', handleInstallClick);
  }
  
  // 2. Fetch configurations
  API.getSettings().then(res => {
    if (res.officeName) {
      document.getElementById('office-title').innerText = res.officeName;
    }
  });

  // 3. Load Employees in Portal, restore session, and handle direct links
  loadEmployeesList().then(() => {
    const loggedInId = localStorage.getItem('loggedInEmployeeId');
    if (loggedInId) {
      const emp = allEmployees.find(e => e.id === loggedInId);
      if (emp) {
        selectEmployee(emp);
        setupEmployeeSessionUI(emp);
      }
    }
    
    // Check URL parameters for direct login links & strict employee mode
    handleQueryParams();
  });

  // 4. Set default date value on admin date input to today
  document.getElementById('admin-date-filter').value = getLocalDateString();

  // --- BUTTONS/INTERACTION BINDS ---

  // Search staff listing
  document.getElementById('employee-search').addEventListener('input', (e) => {
    filterPortalEmployees(e.target.value);
  });

  // Location retry
  document.getElementById('btn-retry-location').addEventListener('click', fetchLocation);

  // Clock in & out operations
  document.getElementById('btn-clock-in').addEventListener('click', handleClockIn);
  document.getElementById('btn-clock-out').addEventListener('click', handleClockOut);
  document.getElementById('form-clockout-details').addEventListener('submit', submitClockOutDetails);
  const btnSubmitClockOut = document.getElementById('btn-submit-clockout');
  if (btnSubmitClockOut) {
    btnSubmitClockOut.addEventListener('click', (e) => {
      e.preventDefault();
      submitClockOutDetails(e);
    });
  }
  document.getElementById('btn-close-clockout-modal').addEventListener('click', closeClockOutModal);

  // Admin lock modal close
  document.getElementById('btn-close-auth-modal').addEventListener('click', closeAdminAuthModal);

  // Auth passcode submit
  document.getElementById('form-admin-auth').addEventListener('submit', handleAdminAuthSubmit);

  // Employee PIN verify submit & close
  document.getElementById('btn-close-emp-auth-modal').addEventListener('click', closeEmployeeAuthModal);
  document.getElementById('form-employee-auth').addEventListener('submit', handleEmployeeAuthSubmit);
  document.getElementById('btn-employee-logout').addEventListener('click', handleEmployeeLogout);

  // Change PIN bindings
  document.getElementById('btn-change-pin').addEventListener('click', openChangePinModal);
  document.getElementById('btn-close-change-pin-modal').addEventListener('click', closeChangePinModal);
  document.getElementById('form-change-pin').addEventListener('submit', handleChangePinSubmit);

  // Toggle View admin vs employee - ALWAYS require passcode to enter Admin
  document.getElementById('btn-toggle-portal').addEventListener('click', () => {
    if (currentView === 'employee') {
      openAdminAuthModal();
    } else {
      switchView('employee');
    }
  });

  // Exit Admin Sidebar Button
  document.getElementById('btn-lock-admin').addEventListener('click', () => {
    switchView('employee');
  });

  // Delete Employee button on Admin Individual Attendance view
  const btnDeleteIndiv = document.getElementById('btn-delete-individual-emp');
  if (btnDeleteIndiv) {
    btnDeleteIndiv.addEventListener('click', () => {
      const select = document.getElementById('indiv-employee-select');
      const empId = select ? select.value : '';
      if (!empId) {
        showToast('Please select an employee first.', 'warning');
        return;
      }
      const empName = select.options[select.selectedIndex]?.text || 'Employee';
      handleDeleteEmployee(empId, empName);
    });
  }

  // Tab bindings for Admin panel
  document.querySelectorAll('.sidebar-nav button[data-tab]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const tabId = e.currentTarget.getAttribute('data-tab');
      switchAdminTab(tabId);
    });
  });

  // Admin filter event binds
  document.getElementById('admin-date-filter').addEventListener('change', loadAdminDashboard);
  document.getElementById('admin-log-search').addEventListener('input', (e) => {
    filterAdminLogs(e.target.value);
  });

  // Export CSV
  document.getElementById('btn-export-csv').addEventListener('click', exportLogsToCSV);
  document.getElementById('btn-export-monthly-csv').addEventListener('click', exportMonthlyAttendanceToCSV);
  document.getElementById('btn-export-monthly-pdf').addEventListener('click', exportMonthlyAttendanceToPDF);
  document.getElementById('btn-export-pdf').addEventListener('click', exportAttendanceLogsToPDF);

  // Add Employee Form
  document.getElementById('form-add-employee').addEventListener('submit', handleAddEmployeeSubmit);

  // Settings update form
  document.getElementById('form-settings').addEventListener('submit', handleSettingsSubmit);

  // Employee work record tabs, search/filter controls & forms
  document.querySelectorAll('.emp-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchEmployeeTab(btn.getAttribute('data-emp-tab')));
  });

  document.getElementById('form-add-work-entry')?.addEventListener('submit', handleAddWorkEntry);
  document.getElementById('btn-cancel-work-edit')?.addEventListener('click', resetWorkEntryForm);
  document.getElementById('emp-work-project-site')?.addEventListener('input', (e) => {
    e.target.dataset.userEdited = e.target.value.trim() ? '1' : '';
  });

  // Employee View Scope Pills (My Records / All Team)
  document.querySelectorAll('.emp-work-scope-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      empWorkViewScope = btn.getAttribute('data-emp-work-scope') || 'MY';
      document.querySelectorAll('.emp-work-scope-btn').forEach(b => {
        const isAct = b.getAttribute('data-emp-work-scope') === empWorkViewScope;
        b.classList.toggle('active', isAct);
        b.classList.toggle('btn-primary', isAct);
        b.classList.toggle('btn-secondary', !isAct);
      });
      loadEmployeeWorkRecords();
    });
  });

  // Employee Search by Name (triggers team search automatically if non-empty)
  let empNameSearchTimer = null;
  document.getElementById('emp-work-search-name')?.addEventListener('input', () => {
    clearTimeout(empNameSearchTimer);
    empNameSearchTimer = setTimeout(() => {
      loadEmployeeWorkRecords();
    }, 180);
  });

  // Employee Site Select & Search by Site Name
  document.getElementById('emp-work-site-select')?.addEventListener('change', () => {
    const pSite = document.getElementById('emp-work-project-site');
    if (pSite) pSite.dataset.userEdited = '';
    applyEmpWorkLocalFilters();
  });
  document.getElementById('emp-work-search-site')?.addEventListener('input', () => {
    const pSite = document.getElementById('emp-work-project-site');
    if (pSite) pSite.dataset.userEdited = '';
    applyEmpWorkLocalFilters();
  });

  // Employee Tenure-wise Search Preset, Month & Custom From/To Date
  document.getElementById('emp-work-tenure-preset')?.addEventListener('change', (e) => {
    const range = computeTenureDateRange(e.target.value);
    if (range) {
      const mEl = document.getElementById('emp-work-month');
      const fEl = document.getElementById('emp-work-date-from');
      const tEl = document.getElementById('emp-work-date-to');
      if (mEl) mEl.value = range.month || '';
      if (fEl) fEl.value = range.from || '';
      if (tEl) tEl.value = range.to || '';
    }
    loadEmployeeWorkRecords();
  });
  document.getElementById('emp-work-month')?.addEventListener('change', (e) => {
    const bounds = getMonthDateBounds(e.target.value);
    const fEl = document.getElementById('emp-work-date-from');
    const tEl = document.getElementById('emp-work-date-to');
    const pEl = document.getElementById('emp-work-tenure-preset');
    if (fEl) fEl.value = bounds.from;
    if (tEl) tEl.value = bounds.to;
    if (pEl) pEl.value = e.target.value === getCurrentMonthString() ? 'THIS_MONTH' : 'CUSTOM';
    loadEmployeeWorkRecords();
  });
  ['emp-work-date-from', 'emp-work-date-to'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      const pEl = document.getElementById('emp-work-tenure-preset');
      const mEl = document.getElementById('emp-work-month');
      if (pEl) pEl.value = 'CUSTOM';
      if (mEl) mEl.value = '';
      loadEmployeeWorkRecords();
    });
  });
  document.getElementById('btn-emp-work-reset')?.addEventListener('click', () => {
    empWorkViewScope = 'MY';
    document.querySelectorAll('.emp-work-scope-btn').forEach(b => {
      const isAct = b.getAttribute('data-emp-work-scope') === 'MY';
      b.classList.toggle('active', isAct);
      b.classList.toggle('btn-primary', isAct);
      b.classList.toggle('btn-secondary', !isAct);
    });
    const defRange = computeTenureDateRange('THIS_MONTH');
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('emp-work-search-name', '');
    setVal('emp-work-site-select', '');
    setVal('emp-work-search-site', '');
    setVal('emp-work-tenure-preset', 'THIS_MONTH');
    setVal('emp-work-month', defRange.month);
    setVal('emp-work-date-from', defRange.from);
    setVal('emp-work-date-to', defRange.to);
    const pSite = document.getElementById('emp-work-project-site');
    if (pSite) { pSite.value = ''; pSite.dataset.userEdited = ''; }
    loadEmployeeWorkRecords();
  });

  // Real-time balance & material calculations for Clock-Out Modal
  document.getElementById('clockout-date')?.addEventListener('change', (e) => {
    updateClockOutMonthYearDisplay();
    updateAutoCalculatedBalance(e.target.value || getLocalDateString());
  });
  document.getElementById('clockout-received')?.addEventListener('input', () => {
    const dateStr = document.getElementById('clockout-date')?.value || getLocalDateString();
    updateAutoCalculatedBalance(dateStr);
  });
  document.getElementById('clockout-expense')?.addEventListener('input', () => {
    const dateStr = document.getElementById('clockout-date')?.value || getLocalDateString();
    updateAutoCalculatedBalance(dateStr);
  });
  document.getElementById('clockout-material-received')?.addEventListener('input', updateClockOutMaterialRemaining);
  document.getElementById('clockout-material-consumed')?.addEventListener('input', updateClockOutMaterialRemaining);

  // Real-time balance & material calculations for "Add Daily Entry" form
  document.getElementById('work-entry-date')?.addEventListener('change', updateWorkEntryBalance);
  document.getElementById('work-entry-payment')?.addEventListener('input', updateWorkEntryBalance);
  document.getElementById('work-entry-expense')?.addEventListener('input', updateWorkEntryBalance);
  document.getElementById('work-entry-material')?.addEventListener('input', updateWorkEntryMaterialRemaining);
  document.getElementById('work-entry-mat-consumed')?.addEventListener('input', updateWorkEntryMaterialRemaining);

  // Excel (.xlsx) & PDF Exports — Employee Side
  document.getElementById('btn-emp-export-work-excel')?.addEventListener('click', () => {
    exportTeamSiteOverviewExcel('employee');
  });
  document.getElementById('btn-export-work-pdf')?.addEventListener('click', () => {
    exportTeamSiteOverviewPDF('employee');
  });

  // Excel (.xlsx), PDF & CSV Exports — Admin Side
  document.getElementById('btn-export-work-excel-admin')?.addEventListener('click', () => {
    exportTeamSiteOverviewExcel('admin');
  });
  document.getElementById('btn-export-work-pdf-admin')?.addEventListener('click', () => {
    exportTeamSiteOverviewPDF('admin');
  });
  document.getElementById('btn-export-work-csv')?.addEventListener('click', () => {
    exportTeamSiteOverviewCSV('admin');
  });
  document.getElementById('btn-refresh-admin-work')?.addEventListener('click', loadAdminWorkRecords);

  // Admin Work & Payment Search Controls (Employee, Name, Site, Tenure)
  document.getElementById('admin-work-employee')?.addEventListener('change', applyAdminWorkLocalFilters);
  document.getElementById('admin-work-search-name')?.addEventListener('input', applyAdminWorkLocalFilters);
  document.getElementById('admin-work-site-select')?.addEventListener('change', applyAdminWorkLocalFilters);
  document.getElementById('admin-work-search-site')?.addEventListener('input', applyAdminWorkLocalFilters);

  document.getElementById('admin-work-tenure-preset')?.addEventListener('change', (e) => {
    const range = computeTenureDateRange(e.target.value);
    if (range) {
      const mEl = document.getElementById('admin-work-month');
      const fEl = document.getElementById('admin-work-date-from');
      const tEl = document.getElementById('admin-work-date-to');
      if (mEl) mEl.value = range.month || '';
      if (fEl) fEl.value = range.from || '';
      if (tEl) tEl.value = range.to || '';
    }
    loadAdminWorkRecords();
  });
  document.getElementById('admin-work-month')?.addEventListener('change', (e) => {
    const bounds = getMonthDateBounds(e.target.value);
    const fEl = document.getElementById('admin-work-date-from');
    const tEl = document.getElementById('admin-work-date-to');
    const pEl = document.getElementById('admin-work-tenure-preset');
    if (fEl) fEl.value = bounds.from;
    if (tEl) tEl.value = bounds.to;
    if (pEl) pEl.value = e.target.value === getCurrentMonthString() ? 'THIS_MONTH' : 'CUSTOM';
    loadAdminWorkRecords();
  });
  ['admin-work-date-from', 'admin-work-date-to'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      const pEl = document.getElementById('admin-work-tenure-preset');
      const mEl = document.getElementById('admin-work-month');
      if (pEl) pEl.value = 'CUSTOM';
      if (mEl) mEl.value = '';
      loadAdminWorkRecords();
    });
  });
  document.getElementById('btn-admin-work-reset')?.addEventListener('click', () => {
    const defRange = computeTenureDateRange('THIS_MONTH');
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('admin-work-employee', '');
    setVal('admin-work-search-name', '');
    setVal('admin-work-site-select', '');
    setVal('admin-work-search-site', '');
    setVal('admin-work-tenure-preset', 'THIS_MONTH');
    setVal('admin-work-month', defRange.month);
    setVal('admin-work-date-from', defRange.from);
    setVal('admin-work-date-to', defRange.to);
    loadAdminWorkRecords();
  });

  // Work Progress dashboard
  document.getElementById('progress-date-filter').addEventListener('change', loadWorkProgress);
  document.getElementById('btn-refresh-progress').addEventListener('click', loadWorkProgress);

  // Leave applications & forms submission
  document.getElementById('form-leave-application').addEventListener('submit', handleLeaveApplicationSubmit);
  document.getElementById('form-add-document').addEventListener('submit', handleAddDocumentSubmit);
  document.getElementById('doc-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    compressImage(file, 800, 800, 0.7, (compressedBase64) => {
      selectedDocumentImageBase64 = compressedBase64;
      document.getElementById('doc-file-preview').src = compressedBase64;
      document.getElementById('doc-file-preview-container').classList.remove('hidden');
    });
  });
  document.getElementById('btn-remove-doc-photo').addEventListener('click', () => {
    resetDocumentUpload();
  });
  document.getElementById('admin-form-employee').addEventListener('change', loadAdminForms);
  document.getElementById('admin-form-type').addEventListener('change', loadAdminForms);
  document.getElementById('btn-export-forms-csv').addEventListener('click', exportFormsToCSV);
  document.getElementById('btn-export-forms-pdf').addEventListener('click', exportFormsToPDF);

  // Initialize Evaluations Tab
  initEvaluationsTab();

  // Initialize Monthly Summary & PDF Batch Upload Tab
  initMonthlySummaryTab();

  // Initialize Individual Person Attendance Tab
  initIndividualAttendanceTab();

  // Initialize Salary Tab
  initSalaryTab();

  // --- COMMENTS / MESSAGES BINDINGS ---
  const btnRefreshEmpComments = document.getElementById('btn-refresh-emp-comments');
  if (btnRefreshEmpComments) {
    btnRefreshEmpComments.addEventListener('click', loadEmployeeComments);
  }

  const formEmpComment = document.getElementById('form-emp-comment');
  if (formEmpComment) {
    formEmpComment.addEventListener('submit', handleEmpCommentSubmit);
  }

  const btnRefreshAdminComments = document.getElementById('btn-refresh-admin-comments');
  if (btnRefreshAdminComments) {
    btnRefreshAdminComments.addEventListener('click', loadAdminComments);
  }

  const formAdminComment = document.getElementById('form-admin-comment');
  if (formAdminComment) {
    formAdminComment.addEventListener('submit', handleAdminCommentSubmit);
  }

  // Camera upload bindings
  document.getElementById('btn-trigger-camera').addEventListener('click', () => {
    document.getElementById('clockout-photo').click();
  });

  document.getElementById('clockout-photo').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    compressImage(file, 500, 500, 0.6, (compressedBase64) => {
      selectedClockOutPhotoBase64 = compressedBase64;
      document.getElementById('photo-preview').src = compressedBase64;
      document.getElementById('photo-preview-container').classList.remove('hidden');
    });
  });

  document.getElementById('btn-remove-photo').addEventListener('click', () => {
    resetClockOutPhoto();
  });

  // Photo view modal bindings
  document.getElementById('btn-close-photo-modal').addEventListener('click', closePhotoModal);

  // Window clicks to close modals on backdrop
  window.addEventListener('click', (e) => {
    const adminModal = document.getElementById('admin-auth-modal');
    const empModal = document.getElementById('employee-auth-modal');
    const pinModal = document.getElementById('change-pin-modal');
    const clockoutModal = document.getElementById('clockout-modal');
    const photoViewModal = document.getElementById('photo-view-modal');
    const billPromptModal = document.getElementById('modal-clockout-bill-prompt');
    const adminBillModal = document.getElementById('modal-admin-bill-details');
    if (adminModal && e.target === adminModal) {
      closeAdminAuthModal();
    } else if (empModal && e.target === empModal) {
      closeEmployeeAuthModal();
    } else if (pinModal && e.target === pinModal) {
      closeChangePinModal();
    } else if (clockoutModal && e.target === clockoutModal) {
      closeClockOutModal();
    } else if (photoViewModal && e.target === photoViewModal) {
      closePhotoModal();
    } else if (billPromptModal && e.target === billPromptModal) {
      closeClockOutBillPrompt();
    } else if (adminBillModal && e.target === adminBillModal) {
      closeAdminBillDetailsModal();
    }
  });

  // Initialize Bill Management & Submission event listeners
  initBillEventListeners();
});

// ==========================================================================
// MONTHLY ATTENDANCE SUMMARY & BATCH PDF ANALYSIS ENGINE
// ==========================================================================
let selectedPDFBatchFiles = [];
let parsedPDFTextData = [];
let currentMonthlySummaryResults = null;

function initMonthlySummaryTab() {
  const monthInput = document.getElementById('summary-month-input');
  if (monthInput && !monthInput.value) {
    monthInput.value = getCurrentMonthString();
  }

  const btnTriggerUpload = document.getElementById('btn-trigger-summary-pdf');
  const fileInput = document.getElementById('summary-pdf-upload');
  const dropzone = document.getElementById('pdf-upload-dropzone');
  const btnGenerate = document.getElementById('btn-generate-monthly-summary');
  const btnExportPDF = document.getElementById('btn-export-summary-pdf');
  const btnExportCSV = document.getElementById('btn-export-summary-csv');

  if (btnTriggerUpload && fileInput) {
    btnTriggerUpload.addEventListener('click', () => fileInput.click());
  }

  if (dropzone && fileInput) {
    dropzone.addEventListener('click', (e) => {
      if (e.target !== btnTriggerUpload && !e.target.closest('.btn')) {
        fileInput.click();
      }
    });

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.style.borderColor = 'var(--color-primary)';
      dropzone.style.background = 'rgba(99, 102, 241, 0.08)';
    });

    dropzone.addEventListener('dragleave', () => {
      dropzone.style.borderColor = 'var(--border-color)';
      dropzone.style.background = 'rgba(255,255,255,0.02)';
    });

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.style.borderColor = 'var(--border-color)';
      dropzone.style.background = 'rgba(255,255,255,0.02)';
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handlePDFFilesSelection(Array.from(e.dataTransfer.files));
      }
    });

    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        handlePDFFilesSelection(Array.from(e.target.files));
      }
    });
  }

  if (monthInput) {
    monthInput.addEventListener('change', () => {
      loadAndRenderMonthlySummary();
    });
  }

  if (btnGenerate) {
    btnGenerate.addEventListener('click', () => loadAndRenderMonthlySummary());
  }

  if (btnExportPDF) {
    btnExportPDF.addEventListener('click', () => exportMonthlySummaryToPDF());
  }

  if (btnExportCSV) {
    btnExportCSV.addEventListener('click', () => exportMonthlyGridCSV());
  }

  const btnViewGrid = document.getElementById('btn-view-grid-sheet');
  const btnViewOverview = document.getElementById('btn-view-overview-summary');
  const gridContainer = document.getElementById('monthly-grid-sheet-container');
  const overviewContainer = document.getElementById('monthly-overview-container');

  if (btnViewGrid && btnViewOverview && gridContainer && overviewContainer) {
    btnViewGrid.addEventListener('click', () => {
      gridContainer.classList.remove('hidden');
      overviewContainer.classList.add('hidden');
      btnViewGrid.className = 'btn btn-sm btn-primary';
      btnViewOverview.className = 'btn btn-sm btn-secondary';
    });
    btnViewOverview.addEventListener('click', () => {
      overviewContainer.classList.remove('hidden');
      gridContainer.classList.add('hidden');
      btnViewOverview.className = 'btn btn-sm btn-primary';
      btnViewGrid.className = 'btn btn-sm btn-secondary';
    });
  }
}

async function handlePDFFilesSelection(files) {
  const pdfFiles = files.filter(f => f.name.toLowerCase().endsWith('.pdf'));
  if (pdfFiles.length === 0) {
    showToast('Please select valid PDF files (.pdf)', 'warning');
    return;
  }

  selectedPDFBatchFiles = pdfFiles;
  renderPDFFileListTags();
  showToast(`Loaded ${pdfFiles.length} PDF file(s). Extracting text...`, 'info');
  await extractTextFromPDFs(pdfFiles);
  await loadAndRenderMonthlySummary();
}

function renderPDFFileListTags() {
  const listContainer = document.getElementById('pdf-file-list');
  if (!listContainer) return;

  if (selectedPDFBatchFiles.length === 0) {
    listContainer.innerHTML = '';
    return;
  }

  listContainer.innerHTML = selectedPDFBatchFiles.map((file, idx) => `
    <span class="badge-role" style="background: rgba(99, 102, 241, 0.16); color: var(--color-primary); padding: 0.35rem 0.65rem; border-radius: 6px; font-size: 0.825rem; display: inline-flex; align-items: center; gap: 0.35rem;">
      📄 ${file.name}
      <button type="button" onclick="removeSelectedPDFFile(${idx})" style="background: none; border: none; color: #f87171; cursor: pointer; font-size: 0.9rem; padding: 0; margin-left: 0.25rem;">✕</button>
    </span>
  `).join('');
}

function removeSelectedPDFFile(index) {
  if (index >= 0 && index < selectedPDFBatchFiles.length) {
    selectedPDFBatchFiles.splice(index, 1);
    renderPDFFileListTags();
    loadAndRenderMonthlySummary();
  }
}

async function extractTextFromPDFs(files) {
  parsedPDFTextData = [];
  if (!window.pdfjsLib) {
    console.warn('pdf.js library not loaded yet');
    return;
  }

  for (const file of files) {
    try {
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
      let fullText = '';

      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();
        const pageText = textContent.items.map(item => item.str).join(' ');
        fullText += pageText + '\n';
      }

      parsedPDFTextData.push({
        filename: file.name,
        text: fullText
      });
    } catch (err) {
      console.error(`Error reading PDF file ${file.name}:`, err);
    }
  }
}

async function loadAndRenderMonthlySummary() {
  const monthInput = document.getElementById('summary-month-input');
  const startDateInput = document.getElementById('summary-start-date');
  const endDateInput = document.getElementById('summary-end-date');

  const selectedMonth = (monthInput && monthInput.value) ? monthInput.value : getCurrentMonthString();
  const startDate = startDateInput ? startDateInput.value : '';
  const endDate = endDateInput ? endDateInput.value : '';

  const tbody = document.querySelector('#monthly-summary-table tbody');
  
  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Loading and analyzing monthly attendance data...</td></tr>';
  }

  try {
    const res = await API.getMonthlySummary(selectedMonth, startDate, endDate);
    let summaryData = (res && res.summaries) ? res.summaries : [];
    const daysInMonth = res.daysInMonth || 31;
    const daysEvaluated = res.daysEvaluated || 31;

    // Merge text extracted from uploaded PDFs into summary metrics
    if (parsedPDFTextData.length > 0) {
      summaryData = mergePDFTextIntoSummaryData(summaryData, parsedPDFTextData, selectedMonth, daysEvaluated);
    }

    currentMonthlySummaryResults = {
      month: selectedMonth,
      startDate: res.startDate || startDate,
      endDate: res.endDate || endDate,
      daysInMonth,
      daysEvaluated,
      summaries: summaryData
    };

    // Render the Full Day-by-Day Monthly Attendance Sheet Grid Table
    await renderMonthlyGridSheetUI(selectedMonth, startDate, endDate);

    // Update Summary Header Title
    const titleEl = document.getElementById('summary-month-title');
    if (titleEl) {
      const workDays = res.workingDaysToEvaluate || daysEvaluated;
      if (startDate && endDate) {
        titleEl.innerText = `Employee Attendance Summary — Tenure: ${startDate} to ${endDate} (${workDays} Working Days Evaluated)`;
      } else {
        const dateObj = new Date(`${selectedMonth}-01T00:00:00`);
        const monthName = isNaN(dateObj.getTime()) ? selectedMonth : dateObj.toLocaleDateString([], { month: 'long', year: 'numeric' });
        titleEl.innerText = `Monthly Employee Attendance Summary — ${monthName} (${workDays} Working Days Evaluated, Sundays Off)`;
      }
    }

    // Calculate Totals for Stats Grid
    const totalStaffCount = summaryData.length;
    let totalPresentDays = 0;
    let totalMissingDays = 0;
    let totalExpensesSum = 0;

    summaryData.forEach(item => {
      totalPresentDays += item.totalAttendance || 0;
      totalMissingDays += item.missingAttendance || 0;
      totalExpensesSum += item.totalExpensesAdded || 0;
    });

    // Update Stat Cards
    const elStaff = document.getElementById('sum-stat-staff');
    const elPresent = document.getElementById('sum-stat-present');
    const elMissing = document.getElementById('sum-stat-missing');
    const elExpenses = document.getElementById('sum-stat-expenses');

    if (elStaff) elStaff.innerText = totalStaffCount;
    if (elPresent) elPresent.innerText = `${totalPresentDays} Days`;
    if (elMissing) elMissing.innerText = `${totalMissingDays} Days`;
    if (elExpenses) elExpenses.innerText = `PKR ${totalExpensesSum.toLocaleString()}`;

    // Render Summary Table
    if (!tbody) return;
    if (summaryData.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="table-empty">No attendance records or staff entries found for the selected month.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    summaryData.forEach((row, idx) => {
      const tr = document.createElement('tr');
      const presentCount = row.totalAttendance || 0;
      const missingCount = row.missingAttendance || 0;
      const evalWorkingDays = row.workingDaysToEvaluate || (row.daysEvaluated || 30);
      const ratePct = evalWorkingDays > 0 ? Math.min(100, Math.round((presentCount / evalWorkingDays) * 100)) : 0;

      let rateClass = 'remarks-complete';
      if (ratePct < 50) rateClass = 'remarks-complications';
      else if (ratePct < 80) rateClass = 'remarks-visit';

      const archivedBadge = row.isArchived ? '<span class="badge-role" style="background: rgba(239, 68, 68, 0.16); color: #f87171; margin-left: 0.4rem; font-size: 0.75rem;">Archived</span>' : '';
      const sundayBadge = row.sundayPresentCount > 0 ? `<span class="badge-role" style="background: rgba(16, 185, 129, 0.16); color: #34d399; margin-left: 0.35rem; font-size: 0.75rem;" title="${row.sundayPresentCount} Sunday(s) worked">+${row.sundayPresentCount} Sun</span>` : '';
      const workDoneText = row.totalWorkDone || (row.totalWorkDoneCount ? `${row.totalWorkDoneCount} Work Items` : '0 Work Items');
      const expenseFmt = (row.totalExpensesAdded || 0).toLocaleString();

      const minusVal = row.minusScore || 0;
      const minusBadge = minusVal < 0 
        ? `<span class="badge-role" style="background: rgba(239, 68, 68, 0.16); color: #f87171; font-weight: 700;">${minusVal}</span>` 
        : `<span style="color: var(--text-muted);">0</span>`;

      tr.innerHTML = `
        <td class="col-sn">${idx + 1}</td>
        <td style="font-weight: 600;">${row.employeeName}${archivedBadge}</td>
        <td><span class="badge-role">${row.role || 'Staff'}</span></td>
        <td style="color: var(--color-success); font-weight: 600;">${presentCount} Days${sundayBadge}</td>
        <td style="color: ${missingCount > 0 ? 'var(--color-danger)' : 'var(--text-muted)'}; font-weight: 600;">${missingCount} Days</td>
        <td title="${row.workDoneSummary || ''}">${workDoneText}</td>
        <td style="font-weight: 600; color: var(--color-primary);">PKR ${expenseFmt}</td>
        <td style="text-align: center;">${minusBadge}</td>
        <td><span class="remarks-badge ${rateClass}">${ratePct}% Present</span></td>
      `;
      tbody.appendChild(tr);
    });

  } catch (err) {
    console.error('Error loading monthly summary:', err);
    if (tbody) {
      const msg = err.isOffline
        ? 'You appear to be offline. Please check your connection and try again.'
        : 'Failed to load monthly summary report.';
      tbody.innerHTML = `<tr><td colspan="9" class="table-empty">${msg}</td></tr>`;
    }
    if (err.isOffline) showToast('You are offline. Please reconnect.', 'warning');
  }
}

function mergePDFTextIntoSummaryData(existingSummaries, pdfTextList, selectedMonth, daysEvaluated) {
  const summaryMap = new Map();

  // Initialize from existing DB summary entries
  existingSummaries.forEach(s => {
    const key = s.employeeName.toLowerCase().trim();
    summaryMap.set(key, {
      ...s,
      presentDates: new Set(s.presentDatesList || []),
      leaveDates: new Set(s.leaveDatesList || []),
      workDoneDetails: s.workDoneSummary && s.workDoneSummary !== 'None' ? [s.workDoneSummary] : [],
      totalExpensesAdded: s.totalExpensesAdded || 0
    });
  });

  pdfTextList.forEach(pdf => {
    const text = pdf.text || '';
    const lines = text.split(/\r?\n/);

    lines.forEach(line => {
      const dateMatch = line.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
      if (!dateMatch) return;

      const dateStr = dateMatch[1];
      if (!dateStr.startsWith(selectedMonth)) return;

      summaryMap.forEach((empEntry, nameKey) => {
        const nameParts = nameKey.split(/\s+/).filter(p => p.length >= 3);
        const matchesFull = line.toLowerCase().includes(nameKey);
        const matchesParts = nameParts.length > 1 && nameParts.every(part => line.toLowerCase().includes(part));

        if (matchesFull || matchesParts) {
          const pkrMatch = line.match(/PKR\s*([0-9,]+(?:\.[0-9]{2})?)/i);
          if (pkrMatch) {
            const amt = parseFloat(pkrMatch[1].replace(/,/g, ''));
            if (!isNaN(amt) && amt > 0) {
              if (!empEntry.expensesByDate) empEntry.expensesByDate = new Map();
              if (!empEntry.expensesByDate.has(dateStr)) {
                empEntry.expensesByDate.set(dateStr, amt);
              }
            }
          }
        }
      });
    });
  });

  const [yearStr, mStr] = selectedMonth.split('-');
  const year = parseInt(yearStr, 10);
  const monthNum = parseInt(mStr, 10);

  let sundaysInEvaluatedPeriod = 0;
  for (let d = 1; d <= daysEvaluated; d++) {
    const dt = new Date(year, monthNum - 1, d);
    if (dt.getDay() === 0) sundaysInEvaluatedPeriod++;
  }
  const workingDaysToEvaluate = Math.max(0, daysEvaluated - sundaysInEvaluatedPeriod);

  const results = [];
  summaryMap.forEach(emp => {
    let regularPresentCount = 0;
    let sundayPresentCount = 0;
    emp.presentDates.forEach(dateStr => {
      const parts = dateStr.split('-');
      const dt = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      if (dt.getDay() === 0) sundayPresentCount++;
      else regularPresentCount++;
    });

    let regularLeaveCount = 0;
    emp.leaveDates.forEach(dateStr => {
      const parts = dateStr.split('-');
      const dt = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
      if (dt.getDay() !== 0) regularLeaveCount++;
    });

    const totalAttendance = regularPresentCount + sundayPresentCount;
    const leaveDays = regularLeaveCount;
    const missingAttendance = Math.max(0, workingDaysToEvaluate - regularPresentCount - regularLeaveCount);

    let totalExpensesSum = emp.totalExpensesAdded || 0;
    if (emp.expensesByDate && emp.expensesByDate.size > 0) {
      let pdfExpensesSum = 0;
      emp.expensesByDate.forEach(amt => pdfExpensesSum += amt);
      totalExpensesSum = Math.max(totalExpensesSum, pdfExpensesSum);
    }

    results.push({
      employeeId: emp.employeeId,
      employeeName: emp.employeeName,
      role: emp.role || 'Staff',
      isArchived: Boolean(emp.isArchived),
      daysEvaluated,
      sundaysInEvaluatedPeriod,
      workingDaysToEvaluate,
      totalAttendance,
      sundayPresentCount,
      missingAttendance,
      leaveDays,
      totalWorkDone: emp.presentDates.size > 0 ? `${emp.presentDates.size} Work Days` : '0 Work Items',
      totalWorkDoneCount: emp.presentDates.size,
      workDoneSummary: emp.workDoneDetails && emp.workDoneDetails.length > 0 ? emp.workDoneDetails.slice(0, 3).join('; ') : 'Parsed from PDF/DB',
      totalExpensesAdded: Math.round(totalExpensesSum)
    });
  });

  return results;
}

async function exportMonthlySummaryToPDF() {
  if (!currentMonthlySummaryResults || !currentMonthlySummaryResults.summaries) {
    showToast('Please generate a monthly summary first', 'warning');
    return;
  }

  showToast('Generating Monthly Summary PDF Report...', 'info');
  const monthStr = currentMonthlySummaryResults.month;
  const startDate = currentMonthlySummaryResults.startDate;
  const endDate = currentMonthlySummaryResults.endDate;
  const dateObj = new Date(`${monthStr}-01T00:00:00`);
  const monthDisplay = isNaN(dateObj.getTime()) ? monthStr : dateObj.toLocaleDateString([], { month: 'long', year: 'numeric' });
  const periodSubtitle = (startDate && endDate)
    ? `Tenure Period: <strong>${startDate} to ${endDate}</strong> (${currentMonthlySummaryResults.daysEvaluated} Days Evaluated)`
    : `Month: <strong>${monthDisplay}</strong> (${currentMonthlySummaryResults.daysEvaluated} Days Evaluated)`;

  const printContainer = document.createElement('div');
  printContainer.className = 'pdf-report-wrapper';

  const rowsHtml = currentMonthlySummaryResults.summaries.map((s, idx) => {
    const ratePct = s.daysEvaluated > 0 ? Math.round((s.totalAttendance / s.daysEvaluated) * 100) : 0;
    return `
      <tr>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; text-align: center;">${idx + 1}</td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; font-weight: bold;">${s.employeeName} ${s.isArchived ? '(Archived)' : ''}</td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; text-align: center;">${s.role || 'Staff'}</td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; text-align: center; color: #059669; font-weight: bold;">${s.totalAttendance} Days</td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; text-align: center; color: #dc2626; font-weight: bold;">${s.missingAttendance} Days</td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db;">${s.totalWorkDone || '0 Work Items'}</td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; text-align: right; font-weight: bold; color: #4f46e5;">PKR ${(s.totalExpensesAdded || 0).toLocaleString()}</td>
        <td style="padding: 6px 8px; border: 1px solid #d1d5db; text-align: center; font-weight: bold;">${ratePct}%</td>
      </tr>
    `;
  }).join('');

  printContainer.innerHTML = `
    <div style="padding: 20px; font-family: 'Inter', sans-serif; color: #111827; background: #ffffff;">
      <div style="border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 16px;">
        <h1 style="font-size: 20px; margin: 0; color: #4f46e5; text-transform: uppercase; font-weight: 800;">EMPLOYEE ATTENDANCE & EXPENSE SUMMARY</h1>
        <div style="font-size: 14px; color: #4b5563; margin-top: 4px;">${periodSubtitle}</div>
      </div>

      <table style="width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 10px;">
        <thead>
          <tr style="background-color: #f3f4f6; color: #1f2937;">
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">S.No</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: left;">Employee Name</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">Role</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">Total Attendance</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">Missing Days</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: left;">Total Work Done</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: right;">Expenses Added (PKR)</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">Attendance Rate</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div style="margin-top: 24px; font-size: 10px; color: #6b7280; text-align: right;">
        Report Generated: ${new Date().toLocaleString()} | Office Attendance Portal
      </div>
    </div>
  `;

  document.body.appendChild(printContainer);

  if (window.html2pdf) {
    const opt = {
      margin: 8,
      filename: `Monthly_Attendance_Summary_${monthStr}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }
    };

    try {
      await html2pdf().set(opt).from(printContainer).save();
      showToast('Monthly Summary PDF downloaded successfully!', 'success');
    } catch (err) {
      console.error('PDF export error:', err);
      showToast('Failed to export summary PDF', 'error');
    } finally {
      printContainer.remove();
    }
  } else {
    window.print();
    printContainer.remove();
  }
}

function exportMonthlySummaryToCSV() {
  if (!currentMonthlySummaryResults || !currentMonthlySummaryResults.summaries) {
    showToast('Please generate a monthly summary first', 'warning');
    return;
  }

  const monthStr = currentMonthlySummaryResults.month;
  const headers = ['S.No', 'Employee Name', 'Role', 'Status', 'Total Attendance (Days Present)', 'Missing Attendance (Days Absent)', 'Total Work Done', 'Total Expenses Added (PKR)', 'Attendance Rate (%)'];
  const rows = currentMonthlySummaryResults.summaries.map((s, idx) => {
    const ratePct = s.daysEvaluated > 0 ? Math.round((s.totalAttendance / s.daysEvaluated) * 100) : 0;
    return [
      idx + 1,
      `"${s.employeeName.replace(/"/g, '""')}"`,
      `"${(s.role || 'Staff').replace(/"/g, '""')}"`,
      s.isArchived ? 'Archived' : 'Active',
      s.totalAttendance,
      s.missingAttendance,
      `"${(s.totalWorkDone || '0 Work Items').replace(/"/g, '""')}"`,
      s.totalExpensesAdded || 0,
      `${ratePct}%`
    ];
  });

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Monthly_Attendance_Summary_${monthStr}.csv`);
  document.body.appendChild(link);
  link.click();
  link.remove();
  showToast('Monthly Summary CSV exported successfully!', 'success');
}

async function exportMonthlyGridCSV(monthStr) {
  const monthInput = document.getElementById('summary-month-input');
  if (!monthStr && monthInput && monthInput.value) {
    monthStr = monthInput.value;
  }
  if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr)) {
    monthStr = getCurrentMonthString();
  }

  const [yearStr, mStr] = monthStr.split('-');
  const year = parseInt(yearStr, 10);
  const monthNum = parseInt(mStr, 10);
  const daysInMonth = new Date(year, monthNum, 0).getDate();

  const monthDate = new Date(year, monthNum - 1, 1);
  const monthAbbr = monthDate.toLocaleString('en-US', { month: 'short' }).toUpperCase();
  const titleMonth = `${monthAbbr}-${year}`;

  let officeName = 'FAST ENGINEERING SOLUTIONS';
  try {
    const s = await API.getSettings();
    if (s && s.officeName) officeName = s.officeName.toUpperCase();
  } catch (e) {}

  showToast('Generating monthly attendance sheet grid CSV...', 'info');

  try {
    const [employees, allLogs] = await Promise.all([
      API.getEmployees(true),
      API.getAttendanceLogs(null)
    ]);

    const monthLogs = (allLogs || []).filter(l => l.date && l.date.startsWith(monthStr));

    const empAttendanceMap = new Map();

    monthLogs.forEach(log => {
      let empId = log.employeeId;
      if (!empId && log.employeeName) {
        const found = (employees || []).find(e => e.name.toLowerCase().trim() === log.employeeName.toLowerCase().trim());
        if (found) empId = found.id;
      }
      if (!empId) return;

      if (!empAttendanceMap.has(empId)) {
        empAttendanceMap.set(empId, {});
      }
      const day = parseInt(log.date.split('-')[2], 10);
      const isLeave = Boolean(log.performanceNotes && String(log.performanceNotes).trim().toUpperCase().startsWith('LEAVE'));
      let status = 'P';
      if (isLeave) status = 'H';
      else if (log.status === 'ABSENT' || log.status === 'A') status = 'A';

      empAttendanceMap.get(empId)[day] = status;
    });

    const activeEmps = (employees || []).filter(e => e.status !== 'DELETED' && !e.isArchived);

    const totalCols = 3 + daysInMonth + 1;
    const csvRows = [];

    // Line 1: FAST ENGINEERING SOLUTIONS,,,,,,ATTENDENCE SHEET-JUN-2026,,,,,,,,,,,,,,,,,,,,,,,,,,,
    const line1 = Array(totalCols).fill('');
    line1[0] = `"${officeName.replace(/"/g, '""')}"`;
    line1[6] = `ATTENDENCE SHEET-${titleMonth}`;
    csvRows.push(line1.join(','));

    // Line 2: SR,NAME,DESIGNATION,1,2,3,4,...,30,TOTAL
    const headers = ['SR', 'NAME', 'DESIGNATION'];
    for (let d = 1; d <= daysInMonth; d++) {
      headers.push(String(d));
    }
    headers.push('TOTAL');
    csvRows.push(headers.join(','));

    const emptyLine = Array(totalCols).fill('').join(',');

    activeEmps.forEach((emp, idx) => {
      const empDays = empAttendanceMap.get(emp.id) || {};
      let presentCount = 0;
      const empRow = [
        idx + 1,
        `"${(emp.name || '').toUpperCase().replace(/"/g, '""')}"`,
        `"${(emp.role || 'STAFF').toUpperCase().replace(/"/g, '""')}"`
      ];

      for (let d = 1; d <= daysInMonth; d++) {
        const dt = new Date(year, monthNum - 1, d);
        const isSunday = dt.getDay() === 0;
        const st = empDays[d];

        if (st === 'P') {
          empRow.push('P');
          presentCount++;
        } else if (st === 'H') {
          empRow.push('H');
        } else if (st === 'A') {
          empRow.push('A');
        } else if (isSunday) {
          empRow.push('');
        } else {
          empRow.push('');
        }
      }

      empRow.push(presentCount);
      csvRows.push(empRow.join(','));
      csvRows.push(emptyLine);
    });

    const csvContent = "data:text/csv;charset=utf-8," + encodeURIComponent(csvRows.join("\n"));
    const link = document.createElement("a");
    link.setAttribute("href", csvContent);
    link.setAttribute("download", `Employees_Attendance_Sheet_${titleMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    showToast(`Monthly Attendance Grid CSV exported for ${titleMonth}!`, 'success');
  } catch (err) {
    console.error('Error exporting grid CSV:', err);
    showToast('Failed to export grid CSV', 'error');
  }
}

function checkAndShowLinkExpiryNotice(employee) {
  if (!employee) return;
  const count = employee.expireCount || employee.linkExpireCount || 0;
  if (employee.justExpired || (count > 0 && !sessionStorage.getItem('seenExpiryNotice_' + employee.id))) {
    const modal = document.getElementById('link-expiry-notice-modal');
    const promptMsg = document.getElementById('link-expiry-prompt-message');
    if (modal && promptMsg) {
      let msg = "⚠️ Notice: 1 point has been deducted because you did not clock out within 24 hours.";
      if (count > 1) {
        msg = `⚠️ Notice: ${count} points have been deducted for late clock-out (${count} times).`;
      }
      promptMsg.innerText = msg;
      modal.classList.remove('hidden');

      const dismissModal = () => {
        modal.classList.add('hidden');
        sessionStorage.setItem('seenExpiryNotice_' + employee.id, 'true');
      };

      const btnClose = document.getElementById('btn-close-link-expiry-modal');
      if (btnClose) {
        btnClose.onclick = dismissModal;
      }
      modal.onclick = (e) => {
        if (e.target === modal) dismissModal();
      };
      // Auto-dismiss after 6s so it never blocks clock actions
      setTimeout(dismissModal, 6000);
    }
    const toastMsg = count === 1 
      ? "⚠️ Notice: -1 point deducted — please remember to clock out on time" 
      : `⚠️ Notice: -${count} points deducted for late clock-out`;
    showToast(toastMsg, 'warning');
  }
}

async function renderMonthlyGridSheetUI(monthStr, startDate, endDate) {
  const thead = document.getElementById('monthly-grid-sheet-thead');
  const tbody = document.getElementById('monthly-grid-sheet-tbody');
  if (!thead || !tbody) return;

  if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr)) {
    monthStr = getCurrentMonthString();
  }

  const [yearStr, mStr] = monthStr.split('-');
  const year = parseInt(yearStr, 10);
  const monthNum = parseInt(mStr, 10);
  const daysInMonth = new Date(year, monthNum, 0).getDate();

  let headerHtml = '<tr><th style="width: 45px; background: var(--bg-card, #1e293b); color: var(--text-muted); position: sticky; left: 0; z-index: 2;">SR</th><th style="text-align: left; min-width: 160px; background: var(--bg-card, #1e293b); position: sticky; left: 45px; z-index: 2;">NAME</th><th style="text-align: left; min-width: 130px; background: var(--bg-card, #1e293b);">DESIGNATION</th>';
  for (let d = 1; d <= daysInMonth; d++) {
    headerHtml += `<th style="min-width: 32px; padding: 6px 4px; text-align: center;">${d}</th>`;
  }
  headerHtml += '<th style="min-width: 65px; text-align: center;">TOTAL</th></tr>';
  thead.innerHTML = headerHtml;

  tbody.innerHTML = '<tr><td colspan="' + (daysInMonth + 4) + '" class="table-empty">Loading monthly sheet grid...</td></tr>';

  try {
    const [employees, allLogs] = await Promise.all([
      API.getEmployees(true),
      API.getAttendanceLogs(null)
    ]);

    const normalizeName = (name) => String(name || '').trim().toLowerCase();

    const monthLogs = (allLogs || []).filter(l => {
      if (!l.date) return false;
      if (startDate && endDate) return l.date >= startDate && l.date <= endDate;
      return l.date.startsWith(monthStr);
    });

    const empAttendanceMap = new Map();

    monthLogs.forEach(log => {
      const normKey = normalizeName(log.employeeName);
      let matchedEmp = null;
      if (log.employeeId) {
        matchedEmp = (employees || []).find(e => e.id === log.employeeId);
      }
      if (!matchedEmp && normKey) {
        matchedEmp = (employees || []).find(e => normalizeName(e.name) === normKey);
      }
      const key = matchedEmp ? normalizeName(matchedEmp.name) : normKey;
      if (!key) return;

      if (!empAttendanceMap.has(key)) {
        empAttendanceMap.set(key, {});
      }
      const day = parseInt(log.date.split('-')[2], 10);
      const isLeave = Boolean(log.performanceNotes && String(log.performanceNotes).trim().toUpperCase().startsWith('LEAVE'));
      let status = 'P';
      if (isLeave) status = 'H';
      else if (log.status === 'ABSENT' || log.status === 'A') status = 'A';

      empAttendanceMap.get(key)[day] = status;
    });

    // Group active employees by full name identity
    const activeEmpMap = new Map();
    (employees || []).forEach(e => {
      if (e.status !== 'DELETED' && !e.isArchived && e.name && e.name.trim()) {
        const norm = normalizeName(e.name);
        if (!activeEmpMap.has(norm)) {
          activeEmpMap.set(norm, e);
        }
      }
    });

    if (activeEmpMap.size === 0) {
      tbody.innerHTML = '<tr><td colspan="' + (daysInMonth + 4) + '" class="table-empty">No active staff members found for this month.</td></tr>';
      return;
    }

    tbody.innerHTML = '';

    let idx = 0;
    activeEmpMap.forEach((emp, normKey) => {
      idx++;
      const empDays = empAttendanceMap.get(normKey) || {};
      let presentCount = 0;
      let rowHtml = `<tr>
        <td style="font-weight: bold; color: var(--text-muted); background: var(--bg-card, #1e293b); position: sticky; left: 0; z-index: 1;">${idx}</td>
        <td style="text-align: left; font-weight: 600; color: var(--text-color); background: var(--bg-card, #1e293b); position: sticky; left: 45px; z-index: 1;">${(emp.name || '').toUpperCase()}</td>
        <td style="text-align: left; color: var(--text-muted); font-size: 0.8rem;">${(emp.role || 'STAFF').toUpperCase()}</td>`;

      for (let d = 1; d <= daysInMonth; d++) {
        const dt = new Date(year, monthNum - 1, d);
        const isSunday = dt.getDay() === 0;
        const st = empDays[d];

        if (st === 'P') {
          rowHtml += '<td style="color: #10b981; font-weight: 700; background: rgba(16, 185, 129, 0.08); text-align: center;">P</td>';
          presentCount++;
        } else if (st === 'H') {
          rowHtml += '<td style="color: #f59e0b; font-weight: 700; background: rgba(245, 158, 11, 0.08); text-align: center;">H</td>';
        } else if (st === 'A') {
          rowHtml += '<td style="color: #ef4444; font-weight: 700; background: rgba(239, 68, 68, 0.08); text-align: center;">A</td>';
        } else if (isSunday) {
          rowHtml += '<td style="background: rgba(255, 255, 255, 0.02); text-align: center;"></td>';
        } else {
          rowHtml += '<td style="text-align: center;"></td>';
        }
      }

      rowHtml += `<td style="font-weight: 800; color: var(--color-primary); background: rgba(99, 102, 241, 0.12); text-align: center;">${presentCount}</td></tr>`;

      const spacerHtml = `<tr style="height: 4px;"><td colspan="${daysInMonth + 4}" style="padding:0; border:none; background: transparent;"></td></tr>`;
      tbody.insertAdjacentHTML('beforeend', rowHtml + spacerHtml);
    });

  } catch (err) {
    console.error('Error rendering grid sheet UI:', err);
    tbody.innerHTML = '<tr><td colspan="' + (daysInMonth + 4) + '" class="table-empty">Failed to load attendance grid sheet.</td></tr>';
  }
}


// ==========================================================================
// MESSAGES & COMMENTS SYSTEM
// ==========================================================================

let adminCommentSelectedEmployeeId = null;
let adminCommentSelectedEmployeeName = null;

// ---- EMPLOYEE SIDE --------------------------------------------------------

async function loadEmployeeComments() {
  if (!selectedEmployee) return;
  const feed = document.getElementById('emp-comments-feed');
  if (!feed) return;
  feed.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;">Loading...</p>';
  try {
    const data = await API.getComments(selectedEmployee.id);
    const comments = data.comments || data || [];
    if (!comments.length) {
      feed.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;text-align:center;">No messages yet. Send one below!</p>';
      return;
    }
    feed.innerHTML = '';
    comments.forEach(c => {
      feed.insertAdjacentHTML('beforeend', buildCommentBubble(c, false));
    });
    feed.scrollTop = feed.scrollHeight;
    markMessagesAsRead();
  } catch (err) {
    feed.innerHTML = '<p style="color:var(--color-danger);font-size:0.85rem;">Failed to load messages.</p>';
    console.error('loadEmployeeComments error:', err);
  }
}

async function handleEmpCommentSubmit(e) {
  e.preventDefault();
  if (!selectedEmployee) return;
  const input = document.getElementById('emp-comment-input');
  const msg = input.value.trim();
  if (!msg) return;

  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = 'Sending...';

  try {
    await API.addComment({
      employeeId: selectedEmployee.id,
      employeeName: selectedEmployee.name,
      sender: 'employee',
      senderName: selectedEmployee.name,
      message: msg
    });
    input.value = '';
    await loadEmployeeComments();
    showToast('Message sent!', 'success');
  } catch (err) {
    showToast('Failed to send message.', 'error');
    console.error('handleEmpCommentSubmit error:', err);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Send Comment 🚀';
  }
}

// ---- ADMIN SIDE -----------------------------------------------------------

async function loadAdminComments() {
  // Build staff list on the left
  await renderAdminCommentStaffList();
  // If someone was previously selected, reload their thread
  if (adminCommentSelectedEmployeeId) {
    await loadAdminCommentThread(adminCommentSelectedEmployeeId, adminCommentSelectedEmployeeName);
  } else {
    const feed = document.getElementById('admin-comments-feed');
    if (feed) feed.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;text-align:center;">Select a staff member on the left to view their messages.</p>';
  }
}

async function renderAdminCommentStaffList() {
  const list = document.getElementById('admin-comment-staff-list');
  if (!list) return;
  list.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;padding:0.5rem;">Loading...</p>';
  try {
    const data = await API.getComments();
    const comments = data.comments || data || [];
    // Group by employeeId
    const empMap = {};
    comments.forEach(c => {
      if (!empMap[c.employeeId]) {
        empMap[c.employeeId] = { name: c.employeeName, count: 0, latest: c.createdAt };
      }
      empMap[c.employeeId].count++;
      if (c.createdAt > empMap[c.employeeId].latest) empMap[c.employeeId].latest = c.createdAt;
    });
    const employees = await API.getEmployees();
    const roster = (employees.employees || employees || []);
    if (!roster.length) {
      list.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;padding:0.5rem;">No staff found.</p>';
      return;
    }
    list.innerHTML = '';
    roster.forEach(emp => {
      const info = empMap[emp.id];
      const msgCount = info ? info.count : 0;
      const badge = msgCount > 0 ? `<span style="background:var(--color-indigo);color:#fff;font-size:0.72rem;padding:0.1rem 0.45rem;border-radius:12px;font-weight:700;">${msgCount}</span>` : '';
      const isActive = emp.id === adminCommentSelectedEmployeeId;
      const item = document.createElement('div');
      item.className = 'clickable-list-item' + (isActive ? ' active' : '');
      item.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;padding:0.55rem 0.75rem;cursor:pointer;border-radius:8px;transition:background 0.15s;' + (isActive ? 'background:rgba(99,102,241,0.18);' : '');
      item.innerHTML = `<span style="font-weight:600;font-size:0.9rem;">${escapeHtml(emp.name)}</span>${badge}`;
      item.addEventListener('click', () => loadAdminCommentThread(emp.id, emp.name));
      item.addEventListener('mouseenter', () => { if (emp.id !== adminCommentSelectedEmployeeId) item.style.background = 'rgba(255,255,255,0.06)'; });
      item.addEventListener('mouseleave', () => { if (emp.id !== adminCommentSelectedEmployeeId) item.style.background = ''; });
      list.appendChild(item);
    });
  } catch (err) {
    list.innerHTML = '<p style="color:var(--color-danger);font-size:0.85rem;padding:0.5rem;">Failed to load staff.</p>';
    console.error('renderAdminCommentStaffList error:', err);
  }
}

async function loadAdminCommentThread(empId, empName) {
  adminCommentSelectedEmployeeId = empId;
  adminCommentSelectedEmployeeName = empName;

  // Update thread header
  const title = document.getElementById('admin-comment-thread-title');
  const subtitle = document.getElementById('admin-comment-thread-subtitle');
  if (title) title.textContent = `💬 Conversation with ${empName}`;
  if (subtitle) subtitle.textContent = 'All messages between admin and this staff member.';

  // Show the reply form
  const form = document.getElementById('form-admin-comment');
  if (form) form.style.display = 'flex';

  const feed = document.getElementById('admin-comments-feed');
  if (!feed) return;
  feed.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;">Loading...</p>';

  try {
    const data = await API.getComments(empId);
    const comments = data.comments || data || [];
    if (!comments.length) {
      feed.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;text-align:center;">No messages yet for this employee.</p>';
    } else {
      feed.innerHTML = '';
      comments.forEach(c => {
        feed.insertAdjacentHTML('beforeend', buildCommentBubble(c, true));
      });
      feed.scrollTop = feed.scrollHeight;
    }
  } catch (err) {
    feed.innerHTML = '<p style="color:var(--color-danger);font-size:0.85rem;">Failed to load messages.</p>';
    console.error('loadAdminCommentThread error:', err);
  }

  // Highlight selected in list
  document.querySelectorAll('#admin-comment-staff-list .clickable-list-item').forEach(el => {
    el.style.background = '';
  });
  await renderAdminCommentStaffList();
}

async function handleAdminCommentSubmit(e) {
  e.preventDefault();
  if (!adminCommentSelectedEmployeeId) {
    showToast('Please select a staff member first.', 'warning');
    return;
  }
  const input = document.getElementById('admin-comment-input');
  const msg = input.value.trim();
  if (!msg) return;

  const btn = e.target.querySelector('button[type="submit"]');
  btn.disabled = true;
  btn.textContent = 'Sending...';

  try {
    await API.addComment({
      employeeId: adminCommentSelectedEmployeeId,
      employeeName: adminCommentSelectedEmployeeName,
      sender: 'admin',
      senderName: 'Admin',
      message: msg
    });
    input.value = '';
    await loadAdminCommentThread(adminCommentSelectedEmployeeId, adminCommentSelectedEmployeeName);
    showToast('Reply sent!', 'success');
  } catch (err) {
    showToast('Failed to send reply.', 'error');
    console.error('handleAdminCommentSubmit error:', err);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Send Reply 📨';
  }
}

async function handleDeleteComment(commentId) {
  if (!confirm('Delete this message?')) return;
  try {
    await API.deleteComment(commentId);
    showToast('Message deleted.', 'success');
    // Reload whichever side is active
    if (adminCommentSelectedEmployeeId) {
      await loadAdminCommentThread(adminCommentSelectedEmployeeId, adminCommentSelectedEmployeeName);
    } else if (selectedEmployee) {
      await loadEmployeeComments();
    }
  } catch (err) {
    showToast('Failed to delete message.', 'error');
    console.error('handleDeleteComment error:', err);
  }
}

// ---- SHARED HELPERS -------------------------------------------------------

function buildCommentBubble(c, isAdminView) {
  const isAdminSender = c.sender === 'admin';
  const bubbleClass = isAdminSender ? 'comment-bubble-admin' : 'comment-bubble-employee';
  const badgeClass = isAdminSender ? 'badge-sender-admin' : 'badge-sender-employee';
  const label = isAdminSender ? '🛡 Admin' : '👤 ' + escapeHtml(c.senderName || c.employeeName);
  const timeStr = c.createdAt ? new Date(c.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  const canDelete = isAdminView; // Only admin can delete from admin view
  const deleteBtn = canDelete
    ? `<div class="comment-actions"><button class="btn-delete-comment" onclick="handleDeleteComment('${escapeHtml(String(c.id))}')">🗑 Delete</button></div>`
    : '';
  const wrapStyle = isAdminSender ? 'align-items:flex-start;' : 'align-items:flex-end;';
  return `
    <div style="display:flex;flex-direction:column;${wrapStyle}">
      <div class="comment-bubble ${bubbleClass}">
        <div class="comment-header">
          <span class="comment-sender-badge ${badgeClass}">${label}</span>
          <span class="comment-time">${timeStr}</span>
        </div>
        <div class="comment-body">${escapeHtml(c.message)}</div>
        ${deleteBtn}
      </div>
    </div>`;
}

function escapeHtml(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// ==========================================================================
// INDIVIDUAL PERSON ATTENDANCE & TENURE SEARCH ENGINE
// ==========================================================================
let currentIndividualSummaryData = null;

function initIndividualAttendanceTab() {
  const btnSearch = document.getElementById('btn-search-individual-att');
  const btnExportPDF = document.getElementById('btn-export-individual-pdf');
  const btnExportCSV = document.getElementById('btn-export-individual-csv');

  if (btnSearch) {
    btnSearch.addEventListener('click', () => loadAndRenderIndividualAttendance());
  }

  if (btnExportPDF) {
    btnExportPDF.addEventListener('click', () => exportIndividualAttendanceToPDF());
  }

  if (btnExportCSV) {
    btnExportCSV.addEventListener('click', () => exportIndividualAttendanceToCSV());
  }

  const navLink = document.querySelector('[data-tab="tab-individual-attendance"]');
  if (navLink) {
    navLink.addEventListener('click', () => {
      populateIndividualEmployeeDropdown();
    });
  }
}

async function populateIndividualEmployeeDropdown() {
  const select = document.getElementById('indiv-employee-select');
  if (!select) return;

  try {
    const employees = await API.getEmployees(true);
    const nameMap = new Map();
    (employees || []).forEach(e => {
      if (e.name && e.name.trim()) {
        const norm = e.name.trim().toLowerCase();
        if (!nameMap.has(norm)) {
          nameMap.set(norm, e.name.trim());
        }
      }
    });

    const currentVal = select.value;
    select.innerHTML = '<option value="">-- Select Employee Identity --</option>';
    nameMap.forEach((displayName) => {
      const opt = document.createElement('option');
      opt.value = displayName;
      opt.textContent = displayName;
      select.appendChild(opt);
    });

    if (currentVal) select.value = currentVal;
  } catch (err) {
    console.error('Failed to populate individual employee dropdown:', err);
  }
}

async function loadAndRenderIndividualAttendance() {
  const select = document.getElementById('indiv-employee-select');
  const startDateInput = document.getElementById('indiv-start-date');
  const endDateInput = document.getElementById('indiv-end-date');
  const tbody = document.getElementById('individual-attendance-tbody');
  const titleEl = document.getElementById('indiv-person-title');

  const empName = select ? select.value : '';
  if (!empName) {
    showToast('Please select an employee identity first', 'warning');
    return;
  }

  const startDate = startDateInput ? startDateInput.value : '';
  const endDate = endDateInput ? endDateInput.value : '';

  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Loading attendance records...</td></tr>';
  }

  try {
    const res = await API.getIndividualAttendance({ employeeName: empName, startDate, endDate });
    if (!res || !res.success) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="table-empty">No records found.</td></tr>';
      return;
    }

    currentIndividualSummaryData = res;

    const elDays = document.getElementById('indiv-stat-days');
    const elPresent = document.getElementById('indiv-stat-present');
    const elAbsent = document.getElementById('indiv-stat-absent');
    const elHours = document.getElementById('indiv-stat-hours');

    if (elDays) elDays.innerText = `${res.daysEvaluated} Days (${res.workingDays} Working)`;
    if (elPresent) elPresent.innerText = `${res.presentDays} Days`;
    if (elAbsent) elAbsent.innerText = `${res.absentDays} Days`;
    if (elHours) elHours.innerText = `${res.totalHours} hrs`;

    if (titleEl) {
      titleEl.innerText = `Attendance Records for ${res.employeeName} (${res.startDate} to ${res.endDate})`;
    }

    if (!tbody) return;
    if (!res.records || res.records.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8" class="table-empty">No attendance records found for this tenure.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    let rowsHtml = '';
    res.records.forEach(function(r) {
      const inTimeFmt = r.clockInTime ? new Date(r.clockInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
      const rawOutTime = r.clockOutTime ? new Date(r.clockOutTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
      const outTimeFmt = r.autoClockOut ? (rawOutTime + ' ⚠') : rawOutTime;
      const dur = (typeof r.duration === 'number' && r.duration > 0) ? r.duration : 0;
      const durationFmt = dur > 0 ? (Math.floor(dur / 60) + 'h ' + (dur % 60) + 'm') : (r.clockOutTime ? '0m' : 'Incomplete');

      const notesStr = String(r.performanceNotes || '');
      const isLeave = notesStr.trim().toUpperCase().startsWith('LEAVE');

      let statusBadge;
      if (isLeave) {
        statusBadge = '<span class="badge-role" style="background:rgba(99,102,241,.16);color:#818cf8">Leave</span>';
      } else if (r.autoClockOut) {
        statusBadge = '<span class="badge-role" style="background:rgba(245,158,11,.16);color:#f59e0b" title="Auto clock-out by system — employee did not manually clock out">⚠ Auto Clock-Out</span>';
      } else if (!r.clockOutTime) {
        statusBadge = '<span class="badge-role" style="background:rgba(245,158,11,.16);color:#fbbf24">Clocked In (Unclosed)</span>';
      } else {
        statusBadge = '<span class="badge-role" style="background:rgba(16,185,129,.16);color:#34d399">Present</span>';
      }

      const resolveBtn = (!r.clockOutTime && !isLeave && !r.autoClockOut)
        ? '<button type="button" onclick="promptResolveAttendance(\'' + String(r.id).replace(/'/g, "\\'") + '\')" class="btn btn-sm btn-secondary" style="padding:.2rem .5rem;font-size:.75rem">Complete Clock-Out</button>'
        : '<span style="color:var(--text-muted);font-size:.8rem">-</span>';

      const expense = typeof r.expenseAmount === 'number' ? r.expenseAmount : (parseFloat(r.expenseAmount) || 0);
      const notesSafe = String(r.performanceNotes || '-').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

      rowsHtml += '<tr>' +
        '<td style="font-weight:600">' + (r.date || '-') + '</td>' +
        '<td>' + inTimeFmt + '</td>' +
        '<td>' + outTimeFmt + '</td>' +
        '<td>' + durationFmt + '</td>' +
        '<td>' + statusBadge + '</td>' +
        '<td>' + notesSafe + '</td>' +
        '<td style="font-weight:600;color:var(--color-primary)">PKR ' + expense.toLocaleString() + '</td>' +
        '<td>' + resolveBtn + '</td>' +
        '</tr>';
    });
    tbody.innerHTML = rowsHtml || '<tr><td colspan="8" class="table-empty">No attendance records found for this tenure.</td></tr>';
  } catch (err) {
    console.error('Error loading individual attendance:', err);
    const msg = err && err.message ? err.message : String(err);
    if (tbody) tbody.innerHTML = '<tr><td colspan="8" class="table-empty" style="color:#f87171">Error: ' + msg + '</td></tr>';
  }
}

async function promptResolveAttendance(attendanceId) {
  const notes = prompt('Enter performance/work notes for this clock-out (or leave blank):');
  if (notes === null) return;

  const expenseStr = prompt('Enter expense amount in PKR (default 0):', '0');
  const expenseAmount = parseFloat(expenseStr) || 0;

  try {
    showToast('Resolving clock-out record...', 'info');
    await API.resolveAttendance({ attendanceId, clockOutTime: new Date().toISOString(), performanceNotes: notes || 'Resolved by admin', expenseAmount });
    showToast('Attendance record updated and completed!', 'success');
    loadAndRenderIndividualAttendance();
    loadAndRenderMonthlySummary();
  } catch (err) {
    showToast('Failed to resolve attendance: ' + err.message, 'error');
  }
}

async function exportIndividualAttendanceToPDF() {
  if (!currentIndividualSummaryData || !currentIndividualSummaryData.records) {
    showToast('Please search individual employee attendance first', 'warning');
    return;
  }

  const d = currentIndividualSummaryData;
  showToast(`Generating Attendance PDF for ${d.employeeName}...`, 'info');

  const printContainer = document.createElement('div');
  printContainer.className = 'pdf-report-wrapper';

  const rowsHtml = d.records.map((r, idx) => {
    const inTimeFmt = r.clockInTime ? new Date(r.clockInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
    const rawOutFmt = r.clockOutTime ? new Date(r.clockOutTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
    const outTimeFmt = r.autoClockOut ? (rawOutFmt + ' (Auto)') : rawOutFmt;
    const durationFmt = r.duration ? `${Math.floor(r.duration / 60)}h ${r.duration % 60}m` : (r.clockOutTime ? '0m' : 'Incomplete');

    return `
      <tr>
        <td style="padding: 6px; border: 1px solid #d1d5db; text-align: center;">${idx + 1}</td>
        <td style="padding: 6px; border: 1px solid #d1d5db; font-weight: bold;">${r.date}</td>
        <td style="padding: 6px; border: 1px solid #d1d5db; text-align: center;">${inTimeFmt}</td>
        <td style="padding: 6px; border: 1px solid #d1d5db; text-align: center;">${outTimeFmt}</td>
        <td style="padding: 6px; border: 1px solid #d1d5db; text-align: center;">${durationFmt}</td>
        <td style="padding: 6px; border: 1px solid #d1d5db;">${escapeHtml(r.performanceNotes || '-')}</td>
        <td style="padding: 6px; border: 1px solid #d1d5db; text-align: right; color: #4f46e5;">PKR ${(r.expenseAmount || 0).toLocaleString()}</td>
      </tr>
    `;
  }).join('');

  printContainer.innerHTML = `
    <div style="padding: 20px; font-family: 'Inter', sans-serif; color: #111827; background: #ffffff;">
      <div style="border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 16px;">
        <h1 style="font-size: 20px; margin: 0; color: #4f46e5; text-transform: uppercase; font-weight: 800;">INDIVIDUAL ATTENDANCE REPORT</h1>
        <div style="font-size: 14px; color: #4b5563; margin-top: 4px;">Employee: <strong>${escapeHtml(d.employeeName)}</strong> | Tenure: <strong>${d.startDate} to ${d.endDate}</strong></div>
        <div style="font-size: 12px; color: #6b7280; margin-top: 4px;">Present Days: <strong>${d.presentDays}</strong> | Working Days: <strong>${d.workingDays}</strong> | Total Hours: <strong>${d.totalHours} hrs</strong> | Expenses: <strong>PKR ${d.totalExpenses.toLocaleString()}</strong></div>
      </div>

      <table style="width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 10px;">
        <thead>
          <tr style="background-color: #f3f4f6; color: #1f2937;">
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">#</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: left;">Date</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">Clock In</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">Clock Out</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: center;">Duration</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: left;">Work Notes</th>
            <th style="padding: 7px; border: 1px solid #d1d5db; text-align: right;">Expenses</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div style="margin-top: 24px; font-size: 10px; color: #6b7280; text-align: right;">
        Report Generated: ${new Date().toLocaleString()} | Office Attendance Portal
      </div>
    </div>
  `;

  document.body.appendChild(printContainer);

  if (window.html2pdf) {
    const opt = {
      margin: 8,
      filename: `Attendance_${d.employeeName.replace(/\s+/g, '_')}_${d.startDate}_to_${d.endDate}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };
    try {
      await html2pdf().set(opt).from(printContainer).save();
      showToast('Individual Attendance PDF downloaded!', 'success');
    } catch (err) {
      console.error(err);
      showToast('Failed to export PDF', 'error');
    } finally {
      printContainer.remove();
    }
  } else {
    window.print();
    printContainer.remove();
  }
}

function exportIndividualAttendanceToCSV() {
  if (!currentIndividualSummaryData || !currentIndividualSummaryData.records) {
    showToast('Please search individual employee attendance first', 'warning');
    return;
  }
  const d = currentIndividualSummaryData;
  const headers = ['S.No', 'Date', 'Clock In', 'Clock Out', 'Duration', 'Work Notes', 'Expenses (PKR)'];
  const rows = d.records.map((r, idx) => {
    const inTimeFmt = r.clockInTime ? new Date(r.clockInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
    const outTimeFmt = r.clockOutTime ? new Date(r.clockOutTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-';
    const durationFmt = r.duration ? `${Math.floor(r.duration / 60)}h ${r.duration % 60}m` : '-';
    return [
      idx + 1,
      r.date,
      `"${inTimeFmt}"`,
      `"${outTimeFmt}"`,
      `"${durationFmt}"`,
      `"${(r.performanceNotes || '').replace(/"/g, '""')}"`,
      r.expenseAmount || 0
    ].join(',');
  });

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Attendance_${d.employeeName.replace(/\s+/g, '_')}_${d.startDate}_to_${d.endDate}.csv`);
  document.body.appendChild(link);
  link.click();
  link.remove();
}

// ==========================================================================
// ADMIN MESSAGE NOTIFICATION POLLING (EMPLOYEE PORTAL)
// ==========================================================================
let _msgPollInterval = null;
let _lastUnreadCount = 0;

function startMessageNotificationPolling(employeeId) {
  stopMessageNotificationPolling();
  _lastUnreadCount = 0;
  // Immediate first check
  checkAndShowMessageNotification(employeeId);
  // Then every 45 seconds (skip when tab is hidden or app is auto-sleeping to save serverless CPU)
  _msgPollInterval = setInterval(function() {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof window !== 'undefined' && window.__APP_ASLEEP) return;
    checkAndShowMessageNotification(employeeId);
  }, 45000);
}

function stopMessageNotificationPolling() {
  if (_msgPollInterval) {
    clearInterval(_msgPollInterval);
    _msgPollInterval = null;
  }
  _lastUnreadCount = 0;
  clearMessageBadge();
}

async function checkAndShowMessageNotification(employeeId) {
  try {
    const res = await API.getUnreadMessages(employeeId);
    const count = (res && typeof res.count === 'number') ? res.count : 0;
    if (count > 0) {
      showMessageBadge(count);
      if (count > _lastUnreadCount) {
        // New messages since last check — show toast
        showToast('\uD83D\uDCE9 You have ' + count + ' new message' + (count > 1 ? 's' : '') + ' from Admin!', 'info');
        // Also fire a browser push notification if permitted
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification('📩 New Message from Admin', {
              body: 'You have ' + count + ' new message' + (count > 1 ? 's' : '') + '. Open the app to read.',
              icon: '/icon.svg',
              tag: 'admin-msg-' + employeeId
            });
          } catch (ne) { /* ignore notification errors */ }
        }
      }
    } else {
      clearMessageBadge();
    }
    _lastUnreadCount = count;
  } catch (e) {
    // Silently ignore polling errors
  }
}

function showMessageBadge(count) {
  const btn = document.querySelector('[data-emp-tab="emp-pane-comments"]');
  if (!btn) return;
  let badge = btn.querySelector('.msg-badge');
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'msg-badge';
    btn.style.position = 'relative';
    btn.appendChild(badge);
  }
  badge.textContent = count > 9 ? '9+' : String(count);
}

function clearMessageBadge() {
  const btn = document.querySelector('[data-emp-tab="emp-pane-comments"]');
  if (!btn) return;
  const badge = btn.querySelector('.msg-badge');
  if (badge) badge.remove();
}

async function markMessagesAsRead() {
  if (!selectedEmployee) return;
  try {
    await API.markMessagesRead(selectedEmployee.id);
    _lastUnreadCount = 0;
    clearMessageBadge();
  } catch (e) {
    // ignore
  }
}

// ==========================================================================
// BROWSER NOTIFICATION PERMISSION
// ==========================================================================
function requestBrowserNotificationPermission() {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') {
    // Delay slightly so user sees the app first
    setTimeout(() => {
      Notification.requestPermission().catch(() => {});
    }, 2000);
  }
}

// ==========================================================================
// BILL MANAGEMENT & SUBMISSION SYSTEM
// ==========================================================================
let currentBillAttachments = []; // Array of { name, type, size, dataUrl }
let currentGeneratedBillNumber = '';
let currentAdminBills = [];
let currentAdminBillFilter = 'ALL';
let currentActiveAdminBillId = null;
let currentActiveAdminBillData = null;
let isAdminBillsLoading = false;
let currentBillTicketResults = [];
let currentSelectedBillTicket = null;
let currentBillTicketSelectionMode = 'UNLINKED';
let isSearchingAccountsTickets = false;

function openClockOutBillPrompt() {
  const modal = document.getElementById('modal-clockout-bill-prompt');
  if (modal) modal.classList.remove('hidden');
}

function closeClockOutBillPrompt() {
  const modal = document.getElementById('modal-clockout-bill-prompt');
  if (modal) modal.classList.add('hidden');
}

function openBillSubmissionScreen() {
  if (!selectedEmployee) {
    showToast('Select your name first to attach & submit a bill anytime.', 'info');
    const selectPanel = document.getElementById('select-employee-panel');
    if (selectPanel) selectPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const searchInput = document.getElementById('employee-search');
    if (searchInput) searchInput.focus();
    return;
  }
  const employeeSec = document.getElementById('employee-portal-view');
  const adminSec = document.getElementById('admin-panel-view');
  const billSec = document.getElementById('bill-submission-view');
  const toggleBtn = document.getElementById('btn-toggle-portal');

  if (employeeSec) employeeSec.classList.remove('active');
  if (adminSec) adminSec.classList.remove('active');
  if (billSec) billSec.classList.add('active');
  if (toggleBtn) toggleBtn.style.display = 'none';

  if (window.location.hash !== '#/employee/bills/new') {
    try {
      window.history.pushState({ screen: 'bill-submission' }, '', '#/employee/bills/new');
    } catch (e) {}
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
  initBillSubmissionForm();
}

function closeBillSubmissionScreen() {
  const billSec = document.getElementById('bill-submission-view');
  const toggleBtn = document.getElementById('btn-toggle-portal');
  if (billSec) billSec.classList.remove('active');
  if (toggleBtn) toggleBtn.style.display = '';

  if (window.location.hash === '#/employee/bills/new') {
    try {
      window.history.pushState({}, '', '#');
    } catch (e) {}
  }

  switchView('employee');
}

function applyBillSiteLockState(locked, branchValue = null) {
  const siteInput = document.getElementById('bill-site-name');
  const lockHint = document.getElementById('bill-site-lock-hint');
  if (!siteInput) return;

  if (locked && branchValue !== null) {
    siteInput.value = branchValue;
    siteInput.readOnly = true;
    siteInput.style.cursor = 'not-allowed';
    siteInput.style.opacity = '0.88';
    siteInput.style.borderColor = 'rgba(34, 197, 94, 0.45)';
    if (lockHint) lockHint.classList.remove('hidden');
  } else {
    siteInput.readOnly = false;
    siteInput.style.cursor = '';
    siteInput.style.opacity = '';
    siteInput.style.borderColor = '';
    if (lockHint) lockHint.classList.add('hidden');
  }
}

function updateBillTicketModeBadge() {
  const badge = document.getElementById('bill-ticket-mode-badge');
  if (!badge) return;
  if (currentSelectedBillTicket && currentBillTicketSelectionMode === 'LINKED') {
    badge.innerText = `LINKED • TKT #${currentSelectedBillTicket.serialNo}`;
    badge.style.background = 'rgba(34, 197, 94, 0.18)';
    badge.style.color = '#4ade80';
    badge.style.borderColor = 'rgba(34, 197, 94, 0.45)';
  } else {
    badge.innerText = 'UNLINKED';
    badge.style.background = 'rgba(148, 163, 184, 0.18)';
    badge.style.color = '#cbd5e1';
    badge.style.borderColor = 'rgba(148, 163, 184, 0.35)';
  }
}

function resetBillTicketLookupUI(clearInput = true) {
  currentBillTicketResults = [];
  currentSelectedBillTicket = null;
  currentBillTicketSelectionMode = 'UNLINKED';

  const searchInput = document.getElementById('bill-ticket-search-input');
  if (searchInput && clearInput) searchInput.value = '';

  const controls = document.getElementById('bill-ticket-search-controls');
  const selectedCard = document.getElementById('bill-ticket-selected-card');
  const loadingEl = document.getElementById('bill-ticket-search-loading');
  const errorEl = document.getElementById('bill-ticket-search-error');
  const emptyEl = document.getElementById('bill-ticket-search-empty');
  const resultsEl = document.getElementById('bill-ticket-search-results');

  if (controls) controls.classList.remove('hidden');
  if (selectedCard) selectedCard.classList.add('hidden');
  if (loadingEl) loadingEl.classList.add('hidden');
  if (errorEl) {
    errorEl.classList.add('hidden');
    errorEl.innerHTML = '';
  }
  if (emptyEl) emptyEl.classList.add('hidden');
  if (resultsEl) {
    resultsEl.classList.add('hidden');
    resultsEl.innerHTML = '';
  }

  ['bill-auth-branch', 'bill-auth-client', 'bill-auth-work-nature', 'bill-auth-subject'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });

  applyBillSiteLockState(false);
  updateBillTicketModeBadge();
}

function renderBillTicketSearchResults(tickets = [], multipleMatches = false) {
  const resultsEl = document.getElementById('bill-ticket-search-results');
  const emptyEl = document.getElementById('bill-ticket-search-empty');
  if (!resultsEl) return;

  resultsEl.innerHTML = '';
  if (!Array.isArray(tickets) || tickets.length === 0) {
    resultsEl.classList.add('hidden');
    if (emptyEl) emptyEl.classList.remove('hidden');
    return;
  }

  if (emptyEl) emptyEl.classList.add('hidden');

  if (multipleMatches) {
    const headerNote = document.createElement('div');
    headerNote.style.cssText = 'font-size:0.8rem; color:#7dd3fc; font-weight:600; padding:0.35rem 0.5rem; background:rgba(56,189,248,0.1); border-radius:6px;';
    headerNote.innerText = `Found ${tickets.length} matching tickets. Please verify details and choose the exact ticket below:`;
    resultsEl.appendChild(headerNote);
  }

  tickets.forEach(t => {
    const isAlreadySelected = Boolean(currentSelectedBillTicket && Number(currentSelectedBillTicket.ticketId) === Number(t.ticketId));
    const card = document.createElement('div');
    card.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:0.75rem; padding:0.7rem 0.9rem; border-radius:8px; border:1px solid rgba(148,163,184,0.28); background:rgba(15,23,42,0.85);';
    card.innerHTML = `
      <div style="min-width:0; flex:1;">
        <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap; margin-bottom:0.2rem;">
          <strong style="color:#38bdf8; font-size:0.92rem;">TKT #${escapeHtml(t.serialNo)}</strong>
          <span style="font-size:0.72rem; padding:0.12rem 0.45rem; border-radius:999px; background:rgba(56,189,248,0.16); color:#7dd3fc; font-weight:600;">${escapeHtml(t.workNature)}</span>
          ${t.exactMatch ? '<span style="font-size:0.7rem; padding:0.1rem 0.4rem; border-radius:999px; background:rgba(34,197,94,0.18); color:#4ade80; font-weight:700;">EXACT MATCH</span>' : ''}
        </div>
        <div style="font-size:0.84rem; color:#f1f5f9; font-weight:600;">${escapeHtml(t.branchName)} — ${escapeHtml(t.clientName)}</div>
        <div class="text-muted" style="font-size:0.78rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
          ${t.subject ? escapeHtml(t.subject) : 'No subject'}${t.personOfContact ? ` • Contact: ${escapeHtml(t.personOfContact)}` : ''}
        </div>
      </div>
      <button type="button" class="btn btn-sm ${isAlreadySelected ? 'btn-secondary' : 'btn-primary'}" ${isAlreadySelected ? 'disabled' : ''} style="white-space:nowrap; font-weight:600;" onclick="selectAccountsTicketForBill(${Number(t.ticketId)})">
        ${isAlreadySelected ? 'Selected' : 'Select Ticket'}
      </button>
    `;
    resultsEl.appendChild(card);
  });

  resultsEl.classList.remove('hidden');
}

async function searchAccountsTicketsForBill() {
  if (isSearchingAccountsTickets) return;

  const inputEl = document.getElementById('bill-ticket-search-input');
  const siteFallback = (document.getElementById('bill-site-name')?.value || '').trim();
  const queryText = (inputEl?.value || '').trim() || siteFallback;

  const loadingEl = document.getElementById('bill-ticket-search-loading');
  const errorEl = document.getElementById('bill-ticket-search-error');
  const emptyEl = document.getElementById('bill-ticket-search-empty');
  const resultsEl = document.getElementById('bill-ticket-search-results');
  const searchBtn = document.getElementById('btn-bill-ticket-search');

  if (errorEl) {
    errorEl.classList.add('hidden');
    errorEl.innerHTML = '';
  }
  if (emptyEl) emptyEl.classList.add('hidden');
  if (resultsEl) resultsEl.classList.add('hidden');

  if (!queryText) {
    if (errorEl) {
      errorEl.innerHTML = '⚠️ Please enter a ticket number, client name, branch/site, or work nature to search.';
      errorEl.classList.remove('hidden');
    }
    if (inputEl) inputEl.focus();
    return;
  }

  isSearchingAccountsTickets = true;
  if (loadingEl) loadingEl.classList.remove('hidden');
  if (searchBtn) {
    searchBtn.disabled = true;
    searchBtn.innerText = 'Searching...';
  }

  try {
    const res = await API.searchAccountsTickets({
      query: queryText,
      employeeId: selectedEmployee ? selectedEmployee.id : ''
    });

    if (!res || res.success === false) {
      const safeMsg = (res && res.error) || 'Accounts ticket lookup is currently unavailable. You may continue with an Unlinked bill.';
      if (errorEl) {
        errorEl.innerHTML = `⚠️ <strong>Lookup Unavailable:</strong> ${escapeHtml(safeMsg)} <div style="margin-top:0.45rem;"><button type="button" class="btn btn-sm btn-secondary" onclick="continueAsUnlinkedBill()">Continue as Unlinked Bill</button></div>`;
        errorEl.classList.remove('hidden');
      }
      currentBillTicketResults = [];
      return;
    }

    currentBillTicketResults = Array.isArray(res.tickets) ? res.tickets : [];
    renderBillTicketSearchResults(currentBillTicketResults, Boolean(res.multipleMatches));
  } catch (err) {
    const safeMsg = err && err.message ? err.message : 'Network error reaching Accounts lookup service.';
    if (errorEl) {
      errorEl.innerHTML = `⚠️ <strong>Ticket Lookup Notice:</strong> ${escapeHtml(safeMsg)}. Your bill submission is not blocked — you can submit as Unlinked.`;
      errorEl.classList.remove('hidden');
    }
    currentBillTicketResults = [];
  } finally {
    isSearchingAccountsTickets = false;
    if (loadingEl) loadingEl.classList.add('hidden');
    if (searchBtn) {
      searchBtn.disabled = false;
      searchBtn.innerText = '🔍 Search Tickets';
    }
  }
}

function selectAccountsTicketForBill(ticketId) {
  const numericId = Number(ticketId);
  if (currentSelectedBillTicket && Number(currentSelectedBillTicket.ticketId) === numericId) {
    showToast(`Ticket #${currentSelectedBillTicket.serialNo} is already selected.`, 'info');
    return;
  }

  const found = (currentBillTicketResults || []).find(t => Number(t.ticketId) === numericId);
  if (!found || !found.serialNo || !found.jobMetadataId || !found.branchName || !found.clientName || !found.workNature) {
    showToast('Selected ticket is missing required authoritative metadata.', 'error');
    return;
  }

  currentSelectedBillTicket = { ...found };
  currentBillTicketSelectionMode = 'LINKED';

  const controls = document.getElementById('bill-ticket-search-controls');
  const selectedCard = document.getElementById('bill-ticket-selected-card');
  const resultsEl = document.getElementById('bill-ticket-search-results');
  const serialEl = document.getElementById('bill-selected-ticket-serial');
  const branchEl = document.getElementById('bill-auth-branch');
  const clientEl = document.getElementById('bill-auth-client');
  const workEl = document.getElementById('bill-auth-work-nature');
  const subjectEl = document.getElementById('bill-auth-subject');

  if (serialEl) serialEl.innerText = `TKT #${found.serialNo}`;
  if (branchEl) branchEl.value = found.branchName;
  if (clientEl) clientEl.value = found.clientName;
  if (workEl) workEl.value = found.workNature;
  if (subjectEl) subjectEl.value = found.subject || '—';

  if (resultsEl) resultsEl.classList.add('hidden');
  if (controls) controls.classList.add('hidden');
  if (selectedCard) selectedCard.classList.remove('hidden');

  applyBillSiteLockState(true, found.branchName);
  updateBillTicketModeBadge();
  updateBillReviewSummary();
  showToast(`Linked to Accounts Ticket #${found.serialNo}`, 'success');
}

function changeSelectedBillTicket() {
  currentSelectedBillTicket = null;
  currentBillTicketSelectionMode = 'UNLINKED';

  const controls = document.getElementById('bill-ticket-search-controls');
  const selectedCard = document.getElementById('bill-ticket-selected-card');
  const searchInput = document.getElementById('bill-ticket-search-input');

  if (selectedCard) selectedCard.classList.add('hidden');
  if (controls) controls.classList.remove('hidden');

  applyBillSiteLockState(false);
  updateBillTicketModeBadge();
  if (Array.isArray(currentBillTicketResults) && currentBillTicketResults.length > 0) {
    renderBillTicketSearchResults(currentBillTicketResults, currentBillTicketResults.length > 1);
  }
  updateBillReviewSummary();
  if (searchInput) searchInput.focus();
}

function clearSelectedBillTicket() {
  resetBillTicketLookupUI(false);
  updateBillReviewSummary();
  showToast('Ticket unlinked. Bill will be submitted as Unlinked.', 'info');
}

function continueAsUnlinkedBill() {
  resetBillTicketLookupUI(false);
  updateBillReviewSummary();
  const siteInput = document.getElementById('bill-site-name');
  if (siteInput) siteInput.focus();
}

async function initBillSubmissionForm() {
  const formCard = document.getElementById('bill-form-card');
  const successCard = document.getElementById('bill-success-card');
  if (formCard) formCard.classList.remove('hidden');
  if (successCard) successCard.classList.add('hidden');

  resetBillTicketLookupUI(true);

  const siteInput = document.getElementById('bill-site-name');
  if (siteInput) siteInput.value = '';

  ['bill-exp-transportation', 'bill-exp-material', 'bill-exp-labour', 'bill-exp-accommodation', 'bill-exp-other'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });

  const descInput = document.getElementById('bill-description');
  if (descInput) descInput.value = '';

  currentBillAttachments = [];
  renderBillAttachmentPreviews();

  const empNameEl = document.getElementById('bill-emp-name-display');
  const empIdEl = document.getElementById('bill-emp-id-display');
  const dateEl = document.getElementById('bill-date-display');
  const numEl = document.getElementById('bill-number-display');

  if (empNameEl) empNameEl.value = selectedEmployee ? selectedEmployee.name : 'Unknown';
  if (empIdEl) empIdEl.value = selectedEmployee ? selectedEmployee.id : 'Unknown';
  if (dateEl) dateEl.value = getLocalDateString();
  if (numEl) numEl.value = 'Generating...';

  updateBillReviewSummary();

  try {
    const res = await API.getNextBillNumber();
    if (res && res.billNumber) {
      currentGeneratedBillNumber = res.billNumber;
      if (numEl) numEl.value = res.billNumber;
      const revNum = document.getElementById('rev-bill-number');
      if (revNum) revNum.innerText = res.billNumber;
    }
  } catch (err) {
    if (numEl) numEl.value = 'BILL-AUTO';
  }
}

function getBillExpenses() {
  const trans = parseFloat(document.getElementById('bill-exp-transportation')?.value) || 0;
  const mat = parseFloat(document.getElementById('bill-exp-material')?.value) || 0;
  const lab = parseFloat(document.getElementById('bill-exp-labour')?.value) || 0;
  const acc = parseFloat(document.getElementById('bill-exp-accommodation')?.value) || 0;
  const oth = parseFloat(document.getElementById('bill-exp-other')?.value) || 0;
  const total = trans + mat + lab + acc + oth;
  return { trans, mat, lab, acc, oth, total };
}

function updateBillReviewSummary() {
  const { trans, mat, lab, acc, oth, total } = getBillExpenses();
  const site = (document.getElementById('bill-site-name')?.value || '').trim();
  const date = document.getElementById('bill-date-display')?.value || getLocalDateString();
  const empName = selectedEmployee ? selectedEmployee.name : '—';
  const empId = selectedEmployee ? selectedEmployee.id : '—';
  const billNum = currentGeneratedBillNumber || document.getElementById('bill-number-display')?.value || 'BILL-000000';

  const totalEl = document.getElementById('bill-total-claimed-amount');
  if (totalEl) totalEl.innerText = total.toLocaleString();

  const revNum = document.getElementById('rev-bill-number');
  if (revNum) revNum.innerText = billNum;
  const revTicket = document.getElementById('rev-bill-ticket');
  if (revTicket) {
    revTicket.innerText = currentSelectedBillTicket && currentBillTicketSelectionMode === 'LINKED'
      ? `TKT #${currentSelectedBillTicket.serialNo}`
      : 'Unlinked';
  }
  const revClient = document.getElementById('rev-bill-client');
  if (revClient) {
    revClient.innerText = currentSelectedBillTicket ? (currentSelectedBillTicket.clientName || '—') : '—';
  }
  const revWorkNature = document.getElementById('rev-bill-work-nature');
  if (revWorkNature) {
    revWorkNature.innerText = currentSelectedBillTicket ? (currentSelectedBillTicket.workNature || '—') : '—';
  }
  const revSite = document.getElementById('rev-bill-site');
  if (revSite) revSite.innerText = site || '—';
  const revDate = document.getElementById('rev-bill-date');
  if (revDate) revDate.innerText = date;
  const revEmp = document.getElementById('rev-bill-employee');
  if (revEmp) revEmp.innerText = empName;
  const revId = document.getElementById('rev-bill-emp-id');
  if (revId) revId.innerText = empId;

  const setRev = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.innerText = 'Rs. ' + val.toLocaleString();
  };
  setRev('rev-exp-trans', trans);
  setRev('rev-exp-mat', mat);
  setRev('rev-exp-lab', lab);
  setRev('rev-exp-acc', acc);
  setRev('rev-exp-oth', oth);

  const revTotal = document.getElementById('rev-total-claimed');
  if (revTotal) revTotal.innerText = total.toLocaleString();

  const revAtt = document.getElementById('rev-attach-count');
  if (revAtt) revAtt.innerText = currentBillAttachments.length;

  // Real-time duplicate advisory notice for employee
  const dupNoticeEl = document.getElementById('bill-submission-dup-notice');
  if (dupNoticeEl) {
    if (site && total > 0 && selectedEmployee) {
      const match = (currentEmployeeBills || []).find(b => {
        const bSite = (b.siteName || '').toLowerCase().trim();
        const sSite = site.toLowerCase().trim();
        const amtMatch = (Number(b.totalClaimedAmount) || 0) === total;
        const siteMatch = bSite === sSite || (bSite && sSite && (bSite.includes(sSite) || sSite.includes(bSite)));
        return amtMatch && siteMatch;
      });
      if (match) {
        dupNoticeEl.style.display = 'block';
        dupNoticeEl.innerHTML = `ℹ️ <strong>Duplicate Verification Advisory:</strong> You previously submitted a bill for <strong>Rs. ${total.toLocaleString()}</strong> at <strong>${escapeHtml(match.siteName)}</strong> (${match.billNumber} on ${match.billDate || 'earlier'}). The app will automatically cross-verify this on the admin side.`;
      } else {
        dupNoticeEl.style.display = 'none';
      }
    } else {
      dupNoticeEl.style.display = 'none';
    }
  }
}

function handleBillFileInput(e) {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;

  const grid = document.getElementById('bill-attachments-preview-grid');
  if (grid && !currentBillAttachments.length) {
    grid.innerHTML = '<p class="text-muted" style="grid-column: 1 / -1; font-size: 0.85rem; font-style: italic; text-align: center; padding: 1rem;">Compressing and processing receipt photos...</p>';
  }

  let loaded = 0;
  const totalFiles = files.length;

  files.forEach(file => {
    const isImage = (file.type && file.type.startsWith('image/')) || /\.(jpe?g|png|webp|bmp|gif)$/i.test(file.name);
    const isPdf = file.type === 'application/pdf' || (file.name && file.name.toLowerCase().endsWith('.pdf'));

    if (isImage) {
      compressImage(file, 1280, 1280, 0.75, (compressedDataUrl) => {
        if (compressedDataUrl) {
          const approxSize = Math.round((compressedDataUrl.length * 3) / 4);
          currentBillAttachments.push({
            name: file.name,
            type: 'image/jpeg',
            size: approxSize,
            dataUrl: compressedDataUrl
          });
        }
        loaded++;
        if (loaded === totalFiles) {
          renderBillAttachmentPreviews();
          updateBillReviewSummary();
        }
      });
    } else if (isPdf) {
      if (file.size > 4 * 1024 * 1024) {
        showToast(`PDF "${file.name}" exceeds 4MB limit`, 'warning');
        loaded++;
        if (loaded === totalFiles) {
          renderBillAttachmentPreviews();
          updateBillReviewSummary();
        }
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        currentBillAttachments.push({
          name: file.name,
          type: 'application/pdf',
          size: file.size,
          dataUrl: ev.target.result
        });
        loaded++;
        if (loaded === totalFiles) {
          renderBillAttachmentPreviews();
          updateBillReviewSummary();
        }
      };
      reader.onerror = () => {
        loaded++;
        if (loaded === totalFiles) {
          renderBillAttachmentPreviews();
          updateBillReviewSummary();
        }
      };
      reader.readAsDataURL(file);
    } else {
      showToast(`Unsupported file format for "${file.name}"`, 'warning');
      loaded++;
      if (loaded === totalFiles) {
        renderBillAttachmentPreviews();
        updateBillReviewSummary();
      }
    }
  });

  e.target.value = '';
}

function renderBillAttachmentPreviews() {
  const grid = document.getElementById('bill-attachments-preview-grid');
  if (!grid) return;
  grid.innerHTML = '';

  if (!currentBillAttachments.length) {
    grid.innerHTML = '<p id="bill-no-attachments-msg" class="text-muted" style="grid-column: 1 / -1; font-size: 0.85rem; font-style: italic; text-align: center; padding: 1rem;">No pictures attached yet. Click "+ Add Pictures" to attach receipts.</p>';
    return;
  }

  currentBillAttachments.forEach((att, idx) => {
    const item = document.createElement('div');
    item.className = 'bill-attachment-thumb';
    const isPdf = att.type === 'application/pdf' || (att.name && att.name.toLowerCase().endsWith('.pdf'));

    if (isPdf) {
      item.innerHTML = `
        <div class="pdf-preview">
          <svg xmlns="http://www.w3.org/2000/svg" style="width:36px;height:36px;" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
          </svg>
          <span title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</span>
        </div>
        <button type="button" class="bill-thumb-remove-btn" title="Remove attachment" onclick="event.stopPropagation(); removeBillAttachment(${idx})">✖</button>
      `;
    } else {
      item.innerHTML = `
        <img src="${att.dataUrl}" alt="${escapeHtml(att.name)}" />
        <button type="button" class="bill-thumb-remove-btn" title="Remove attachment" onclick="event.stopPropagation(); removeBillAttachment(${idx})">✖</button>
      `;
      item.addEventListener('click', () => {
        openPhotoModal(att.dataUrl);
      });
    }

    grid.appendChild(item);
  });
}

function removeBillAttachment(idx) {
  currentBillAttachments.splice(idx, 1);
  renderBillAttachmentPreviews();
  updateBillReviewSummary();
}

let isSubmittingBill = false;
let currentBillMainCategory = '';

function selectBillMainCategory(cat) {
  currentBillMainCategory = cat === 'OTHER_EXPENSES' ? 'OTHER_EXPENSES' : 'SITE';
  const hiddenInput = document.getElementById('bill-main-category-value');
  if (hiddenInput) hiddenInput.value = currentBillMainCategory;

  const siteBtn = document.getElementById('btn-bill-cat-site');
  const otherBtn = document.getElementById('btn-bill-cat-other');
  const hint = document.getElementById('bill-main-category-selected-hint');
  const ticketPanel = document.getElementById('bill-ticket-lookup-panel');
  const siteLabel = document.querySelector('label[for="bill-site-name"]');
  const siteInput = document.getElementById('bill-site-name');

  const isOther = currentBillMainCategory === 'OTHER_EXPENSES';

  if (siteBtn) {
    siteBtn.style.borderColor = !isOther ? '#38bdf8' : 'rgba(56, 189, 248, 0.25)';
    siteBtn.style.background = !isOther ? 'rgba(56, 189, 248, 0.18)' : 'rgba(15, 23, 42, 0.7)';
  }
  if (otherBtn) {
    otherBtn.style.borderColor = isOther ? '#fb923c' : 'rgba(251, 146, 60, 0.25)';
    otherBtn.style.background = isOther ? 'rgba(251, 146, 60, 0.18)' : 'rgba(15, 23, 42, 0.7)';
  }
  if (hint) {
    hint.classList.remove('hidden');
    hint.innerText = isOther
      ? '✅ Selected Category: Other Expenses — Ye bill Other Expenses category mein save hoga.'
      : '✅ Selected Category: Site — Ye bill Site Expense category mein save hoga.';
  }

  // Toggle Site Ticket Lookup & Site-specific expense inputs
  if (ticketPanel) {
    if (isOther) ticketPanel.classList.add('hidden');
    else ticketPanel.classList.remove('hidden');
  }
  if (siteLabel) {
    siteLabel.innerHTML = isOther
      ? 'Expense Title / Purpose <span style="color: #ef4444;">*</span>'
      : 'Site Name <span style="color: #ef4444;">*</span>';
  }
  if (siteInput) {
    siteInput.placeholder = isOther
      ? 'e.g. Office Rent, Electricity, Stationery, General Expense'
      : 'Enter Site Name (e.g. DHA Phase 8 Site)';
  }

  const siteOnlyIds = ['bill-exp-transportation', 'bill-exp-material', 'bill-exp-labour', 'bill-exp-accommodation'];
  siteOnlyIds.forEach((id) => {
    const inp = document.getElementById(id);
    const wrap = inp ? inp.closest('.form-group') : null;
    if (wrap) {
      if (isOther) {
        wrap.classList.add('hidden');
        if (inp) inp.value = '';
      } else {
        wrap.classList.remove('hidden');
      }
    }
  });
  if (typeof updateBillReviewSummary === 'function') updateBillReviewSummary();
}
window.selectBillMainCategory = selectBillMainCategory;

async function submitBillForm() {
  if (isSubmittingBill) return;

  const errorBanner = document.getElementById('bill-submit-inline-error');
  if (errorBanner) {
    errorBanner.classList.add('hidden');
    errorBanner.innerText = '';
  }

  const chosenCategory = (document.getElementById('bill-main-category-value')?.value || currentBillMainCategory || '').trim();
  if (!chosenCategory) {
    const msg = 'Pehle Bill Category select karein: "Site" ya "Other Expenses".';
    showToast(msg, 'error');
    if (errorBanner) {
      errorBanner.innerText = '⚠️ ' + msg;
      errorBanner.classList.remove('hidden');
    }
    const catPanel = document.getElementById('bill-main-category-panel');
    if (catPanel) catPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  if (!selectedEmployee) {
    const msg = 'Please select an employee profile first';
    showToast(msg, 'error');
    if (errorBanner) {
      errorBanner.innerText = '⚠️ ' + msg;
      errorBanner.classList.remove('hidden');
    }
    return;
  }

  const isOtherCategory = chosenCategory === 'OTHER_EXPENSES';
  let siteName = (document.getElementById('bill-site-name')?.value || '').trim();
  if (!siteName) {
    siteName = isOtherCategory ? 'Other Expenses' : 'General Site';
    const siteInput = document.getElementById('bill-site-name');
    if (siteInput) siteInput.value = siteName;
  } else if (isOtherCategory && !siteName.toLowerCase().includes('other expense')) {
    siteName = `Other Expenses - ${siteName}`;
  }

  const { trans, mat, lab, acc, oth, total } = getBillExpenses();
  if (total <= 0) {
    const msg = 'Please enter at least one expense amount greater than Rs. 0 (e.g. Material, Transportation, etc.)';
    showToast(msg, 'error');
    if (errorBanner) {
      errorBanner.innerText = '⚠️ ' + msg;
      errorBanner.classList.remove('hidden');
    }
    return;
  }

  const description = (document.getElementById('bill-description')?.value || '').trim();
  const date = document.getElementById('bill-date-display')?.value || getLocalDateString();

  const submitBtn = document.getElementById('btn-submit-bill-final');
  const originalText = submitBtn ? submitBtn.innerText : 'SUBMIT BILL';
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerText = 'Submitting Bill...';
  }

  isSubmittingBill = true;

  try {
    const isLinked = !isOtherCategory && Boolean(currentSelectedBillTicket && currentBillTicketSelectionMode === 'LINKED');
    const finalSiteName = isLinked ? currentSelectedBillTicket.branchName : siteName;
    const categoryTag = isOtherCategory ? '[OTHER_EXPENSES]' : '[SITE]';
    const taggedDescription = description
      ? `${categoryTag} ${description}`
      : `${categoryTag} ${isOtherCategory ? 'Other Expense Bill' : 'Site Expense Bill'}`;

    const payload = {
      employeeId: selectedEmployee.id,
      employeeName: selectedEmployee.name,
      billCategory: chosenCategory,
      siteName: finalSiteName,
      date,
      billDate: date,
      transportationExpense: isOtherCategory ? 0 : trans,
      materialExpense: isOtherCategory ? 0 : mat,
      labourExpense: isOtherCategory ? 0 : lab,
      accommodationExpense: isOtherCategory ? 0 : acc,
      otherExpense: oth,
      description: taggedDescription,
      attachments: Array.isArray(currentBillAttachments) ? currentBillAttachments : [],
      ticketSelectionMode: isLinked ? 'LINKED' : 'UNLINKED',
      externalTicketId: isLinked ? currentSelectedBillTicket.ticketId : null,
      externalTicketSerialNo: isLinked ? currentSelectedBillTicket.serialNo : null,
      externalJobMetadataId: isLinked ? currentSelectedBillTicket.jobMetadataId : null,
      branchName: isLinked ? currentSelectedBillTicket.branchName : null,
      clientName: isLinked ? currentSelectedBillTicket.clientName : null,
      workNature: isLinked ? currentSelectedBillTicket.workNature : null,
      ticketSubject: isLinked ? currentSelectedBillTicket.subject : null,
      ticketSelectionToken: isLinked ? (currentSelectedBillTicket.selectionToken || null) : null
    };

    const res = await API.submitBill(payload);
    if (res && res.success && res.bill) {
      const formCard = document.getElementById('bill-form-card');
      const successCard = document.getElementById('bill-success-card');
      if (formCard) formCard.classList.add('hidden');
      if (successCard) successCard.classList.remove('hidden');

      const succNum = document.getElementById('bill-success-number');
      if (succNum) succNum.innerText = res.bill.billNumber;

      showToast(`Bill ${res.bill.billNumber} submitted successfully!`, 'success');
      window.scrollTo({ top: 0, behavior: 'smooth' });

      // Refresh data
      if (selectedEmployee) {
        loadEmployeeBills().catch(() => {});
      }
      updateAdminPendingBillsNotification().catch(() => {});
      loadAdminBills().catch(() => {});
    } else {
      const errMsg = (res && res.error) || 'Failed to submit bill';
      showToast(errMsg, 'error');
      if (errorBanner) {
        errorBanner.innerText = '⚠️ ' + errMsg;
        errorBanner.classList.remove('hidden');
      }
    }
  } catch (err) {
    const errMsg = (err && err.payload && err.payload.code === 'DUPLICATE_BILL')
      ? err.message
      : 'Error submitting bill: ' + (err.message || 'Network error');
    if (err && err.payload && err.payload.code === 'DUPLICATE_BILL') { try { alert('⚠️ ' + errMsg); } catch (e) {} }
    showToast(errMsg, 'error');
    if (errorBanner) {
      errorBanner.innerText = '⚠️ ' + errMsg;
      errorBanner.classList.remove('hidden');
    }
  } finally {
    isSubmittingBill = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerText = originalText;
    }
  }
}

async function loadEmployeeBills() {
  if (!selectedEmployee) return;
  const tbody = document.querySelector('#emp-bills-table tbody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="8" class="table-empty">Loading your bills...</td></tr>';

  try {
    const res = await API.getBills({ employeeId: selectedEmployee.id });
    const bills = res.bills || [];
    if (!bills.length) {
      const empName = (selectedEmployee && selectedEmployee.name) || 'this employee';
      tbody.innerHTML = `<tr><td colspan="8" class="table-empty" style="padding: 2.5rem 1rem; text-align: center;">
        <div style="font-size: 2rem; margin-bottom: 0.5rem;">🧾</div>
        <div style="font-weight: 700; color: #fff; font-size: 1rem; margin-bottom: 0.35rem;">No bills submitted yet for ${escapeHtml(empName)}</div>
        <div class="text-muted" style="font-size: 0.85rem; max-width: 440px; margin: 0 auto 1rem;">Have receipts or expenses from a site visit? Submit your bill here for Admin verification.</div>
        <button type="button" class="btn btn-primary" onclick="openBillSubmissionScreen()" style="font-weight: 600; padding: 0.55rem 1.25rem; display: inline-flex; align-items: center; gap: 0.4rem;">
          ➕ Submit a Bill Now
        </button>
        <div class="text-muted" style="font-size: 0.78rem; margin-top: 0.85rem; font-style: italic;">
          (Note: To review all company bills submitted by other staff, switch to the Admin Panel)
        </div>
      </td></tr>`;
      return;
    }

    tbody.innerHTML = '';
    bills.forEach(bill => {
      const tr = document.createElement('tr');
      const badgeHtml = getBillStatusBadgeHtml(bill.status);
      const verifiedAmt = bill.totalVerifiedAmount !== null && bill.totalVerifiedAmount !== undefined ? bill.totalVerifiedAmount : bill.verifiedAmount;
      const verifiedTxt = verifiedAmt !== null && verifiedAmt !== undefined ? `Rs. ${verifiedAmt.toLocaleString()}` : '—';
      const approvedAmt = bill.totalApprovedAmount !== null && bill.totalApprovedAmount !== undefined ? bill.totalApprovedAmount : bill.approvedAmount;
      const approvedTxt = approvedAmt !== null && approvedAmt !== undefined ? `Rs. ${approvedAmt.toLocaleString()}` : '—';

      tr.innerHTML = `
        <td><strong style="color:#38bdf8;">${bill.billNumber}</strong></td>
        <td>${bill.billDate || bill.date || '—'}</td>
        <td>${escapeHtml(bill.siteName || '—')}</td>
        <td><strong>Rs. ${(bill.totalClaimedAmount || 0).toLocaleString()}</strong></td>
        <td style="color:#60a5fa;">${verifiedTxt}</td>
        <td style="color:#4ade80;">${approvedTxt}</td>
        <td>${badgeHtml}</td>
        <td>
          <button type="button" class="btn btn-sm btn-secondary" onclick="openAdminBillModal('${bill.id}', true)">
            View
          </button>
        </td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="8" class="table-empty text-danger">Failed to load bills.</td></tr>';
  }
}

function getBillStatusBadgeHtml(status) {
  switch (status) {
    case 'PENDING_VERIFICATION':
    case 'SUBMITTED':
      return '<span class="badge-bill-submitted">● Submitted</span>';
    case 'PARTIALLY_VERIFIED':
      return '<span class="badge-bill-partially-verified">◐ Partially Verified</span>';
    case 'VERIFIED':
      return '<span class="badge-bill-verified">✓ Verified</span>';
    case 'PARTIALLY_APPROVED':
      return '<span class="badge-bill-partially-approved">◑ Partially Approved</span>';
    case 'APPROVED':
      return '<span class="badge-bill-approved">★ Approved</span>';
    case 'REJECTED':
      return '<span class="badge-bill-rejected">✖ Rejected</span>';
    default:
      return `<span class="badge">${escapeHtml(status || '—')}</span>`;
  }
}

async function populateAdminBillEmployeeDropdown() {
  const select = document.getElementById('admin-bill-employee-select');
  if (!select) return;

  if (!allEmployees || !allEmployees.length) {
    try {
      const res = await API.getEmployees();
      if (res && res.employees) allEmployees = res.employees;
      else if (Array.isArray(res)) allEmployees = res;
    } catch (e) {}
  }

  const currentVal = select.value;
  select.innerHTML = '<option value="">All Employees</option>';

  const employees = (Array.isArray(allEmployees) && allEmployees.length) ? allEmployees : [];
  const sorted = [...employees].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  sorted.forEach(emp => {
    const opt = document.createElement('option');
    opt.value = emp.id;
    opt.textContent = `${emp.name}${emp.role ? ' (' + emp.role + ')' : ''}`;
    if (opt.value === currentVal) opt.selected = true;
    select.appendChild(opt);
  });
}

function populateAdminBillSiteDropdown() {
  const siteSelect = document.getElementById('admin-bill-site-select');
  if (!siteSelect) return;
  const prevVal = siteSelect.value || '';
  const counts = new Map();
  (currentAdminBills || []).forEach(b => {
    const rawSite = String(b.siteName || 'General / Unspecified Site').trim() || 'General / Unspecified Site';
    const key = rawSite.toLowerCase();
    if (!counts.has(key)) counts.set(key, { name: rawSite, count: 0 });
    counts.get(key).count += 1;
  });
  const sortedSites = Array.from(counts.values()).sort((a, b) => a.name.localeCompare(b.name));
  siteSelect.innerHTML = `<option value="">All Sites (${sortedSites.length})</option>`;
  sortedSites.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s.name;
    opt.textContent = `${s.name} (${s.count})`;
    if (prevVal && s.name.toLowerCase() === prevVal.toLowerCase()) opt.selected = true;
    siteSelect.appendChild(opt);
  });
}

function applyBillTenurePreset(preset) {
  const fromInput = document.getElementById('admin-bill-date-from');
  const toInput = document.getElementById('admin-bill-date-to');
  const monthInput = document.getElementById('admin-bill-month');
  if (!fromInput || !toInput) return;

  if (preset !== 'MONTH' && monthInput) {
    monthInput.value = '';
  }

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-indexed

  const pad = n => String(n).padStart(2, '0');
  const formatYMD = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  if (preset === 'ALL') {
    fromInput.value = '';
    toInput.value = '';
  } else if (preset === 'THIS_MONTH') {
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    fromInput.value = formatYMD(firstDay);
    toInput.value = formatYMD(lastDay);
  } else if (preset === 'LAST_MONTH') {
    const firstDay = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0);
    fromInput.value = formatYMD(firstDay);
    toInput.value = formatYMD(lastDay);
  } else if (preset === 'LAST_3_MONTHS') {
    const firstDay = new Date(year, month - 2, 1);
    const lastDay = new Date(year, month + 1, 0);
    fromInput.value = formatYMD(firstDay);
    toInput.value = formatYMD(lastDay);
  } else if (preset === 'LAST_6_MONTHS') {
    const firstDay = new Date(year, month - 5, 1);
    const lastDay = new Date(year, month + 1, 0);
    fromInput.value = formatYMD(firstDay);
    toInput.value = formatYMD(lastDay);
  } else if (preset === 'THIS_YEAR') {
    fromInput.value = `${year}-01-01`;
    toInput.value = `${year}-12-31`;
  }
}

async function previewBillPdfFromTable(billId, idx) {
  let bill = currentAdminBills.find(b => String(b.id) === String(billId));
  let att = bill && bill.attachments && bill.attachments[idx];
  if (!att || !att.dataUrl) {
    try {
      const res = await API.getBillById(billId);
      if (res && res.bill && res.bill.attachments && res.bill.attachments[idx]) {
        att = res.bill.attachments[idx];
      }
    } catch (e) {}
  }
  if (!att || !att.dataUrl) {
    openAdminBillModal(billId);
    return;
  }
  try {
    const w = window.open();
    if (w) {
      w.document.write('<!DOCTYPE html><html><head><title>' + escapeHtml(att.name || 'Bill Receipt PDF') + '</title><style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:#0f172a;}</style></head><body><iframe src="' + att.dataUrl + '" frameborder="0" style="width:100%;height:100%;border:none;" allowfullscreen></iframe></body></html>');
    } else {
      window.open(att.dataUrl, '_blank');
    }
  } catch (e) {
    window.open(att.dataUrl, '_blank');
  }
}

function normalizeDateToYMD(val) {
  if (!val) return '';
  val = String(val).trim();
  const dmy = val.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  const ymd = val.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }
  return val.slice(0, 10);
}

async function loadAdminIntegrationHealth() {
  try {
    const res = await API.getIntegrationHealth();
    const health = res && res.health ? res.health : null;
    if (!health) return;

    const pill = document.getElementById('sync-config-status-pill');
    if (pill) {
      if (!health.enabled) {
        pill.innerText = 'Disabled';
        pill.style.background = 'rgba(239,68,68,0.18)';
        pill.style.color = '#fca5a5';
      } else if (health.configured) {
        pill.innerText = 'Configured';
        pill.style.background = 'rgba(34,197,94,0.18)';
        pill.style.color = '#4ade80';
      } else {
        pill.innerText = 'Not Configured';
        pill.style.background = 'rgba(245,158,11,0.18)';
        pill.style.color = '#fcd34d';
      }
    }

    const setEl = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.innerText = Number(val || 0).toLocaleString();
    };
    setEl('sync-stat-linked', health.linkedCount);
    setEl('sync-stat-synced', health.syncedCount);
    setEl('sync-stat-pending', health.pendingSyncCount);
    setEl('sync-stat-failed', health.syncFailedCount);
    setEl('sync-stat-unlinked', health.unlinkedCount);

    const failBadge = document.getElementById('badge-sync-failed-count');
    if (failBadge) {
      if (health.syncFailedCount > 0) {
        failBadge.innerText = health.syncFailedCount;
        failBadge.style.display = 'inline-block';
      } else {
        failBadge.style.display = 'none';
      }
    }
  } catch (err) {
    console.warn('Integration health fetch notice:', err.message);
  }
}

async function retrySingleBillSync(billId) {
  try {
    showToast('Retrying Accounts sync...', 'info');
    const res = await API.retryBillSync(billId);
    if (res && res.success) {
      showToast('Bill synced to Accounts App successfully!', 'success');
    } else {
      const msg = res?.syncResult?.integrationSyncError || res?.error || 'Sync failed cleanly (retryable).';
      showToast('Sync retry failed: ' + msg, 'warning');
    }
    await loadAdminBills();
    if (currentActiveAdminBillId === billId) {
      await openAdminBillModal(billId, currentActiveAdminBillIsReadOnly);
    }
  } catch (err) {
    showToast('Sync retry error: ' + err.message, 'error');
  }
}

async function retryModalBillSync() {
  if (!currentActiveAdminBillId) return;
  await retrySingleBillSync(currentActiveAdminBillId);
}

async function retryAllFailedSyncsUI() {
  const btn = document.getElementById('btn-retry-failed-syncs');
  const orig = btn ? btn.innerText : '';
  if (btn) {
    btn.disabled = true;
    btn.innerText = '⏳ Retrying...';
  }
  try {
    const res = await API.retryFailedBillSyncs();
    const msg = `Retry finished: ${res.succeeded || 0} succeeded, ${res.failed || 0} failed (${res.totalAttempted || 0} attempted).`;
    showToast(msg, (res.failed || 0) > 0 ? 'warning' : 'success');
    await loadAdminBills();
  } catch (err) {
    showToast('Bulk retry error: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerText = orig || '🔁 Retry Failed Syncs';
    }
  }
}

let currentAdminModalTicketResults = [];

async function searchAccountsTicketsForAdminModal() {
  const input = document.getElementById('admin-modal-ticket-search-input');
  const statusEl = document.getElementById('admin-modal-ticket-search-status');
  const resultsEl = document.getElementById('admin-modal-ticket-results');
  const q = (input?.value || '').trim();

  if (statusEl) {
    statusEl.classList.add('hidden');
    statusEl.innerText = '';
  }
  if (resultsEl) {
    resultsEl.classList.add('hidden');
    resultsEl.innerHTML = '';
  }

  if (!q) {
    if (statusEl) {
      statusEl.innerText = 'Enter a ticket number, client name, branch, or work nature to search Accounts.';
      statusEl.classList.remove('hidden');
    }
    return;
  }

  try {
    if (statusEl) {
      statusEl.innerText = '⏳ Searching Accounts tickets...';
      statusEl.classList.remove('hidden');
    }
    const res = await API.searchAccountsTickets({ query: q });
    if (!res || res.success === false) {
      if (statusEl) {
        statusEl.innerText = '⚠️ ' + ((res && res.error) || 'Unable to query Accounts App right now.');
        statusEl.classList.remove('hidden');
      }
      return;
    }

    currentAdminModalTicketResults = Array.isArray(res.tickets) ? res.tickets : [];
    if (currentAdminModalTicketResults.length === 0) {
      if (statusEl) {
        statusEl.innerText = 'No active Accounts ticket with complete JobMetadata matched your search.';
        statusEl.classList.remove('hidden');
      }
      return;
    }

    if (statusEl) statusEl.classList.add('hidden');
    if (resultsEl) {
      resultsEl.innerHTML = '';
      currentAdminModalTicketResults.forEach(t => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:0.6rem; padding:0.55rem 0.75rem; border-radius:6px; border:1px solid rgba(148,163,184,0.28); background:rgba(0,0,0,0.3); font-size:0.8rem;';
        row.innerHTML = `
          <div style="min-width:0; flex:1;">
            <strong style="color:#38bdf8;">TKT #${escapeHtml(t.serialNo)}</strong>
            <span style="margin-left:6px; color:#7dd3fc;">[${escapeHtml(t.workNature)}]</span>
            <div style="color:#e2e8f0;">${escapeHtml(t.branchName)} — ${escapeHtml(t.clientName)}</div>
            <div class="text-muted" style="font-size:0.74rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(t.subject || 'No subject')}</div>
          </div>
          <button type="button" class="btn btn-sm btn-primary" onclick="confirmAdminLinkTicket(${Number(t.ticketId)})" style="white-space:nowrap; font-weight:600;">
            Link &amp; Sync
          </button>
        `;
        resultsEl.appendChild(row);
      });
      resultsEl.classList.remove('hidden');
    }
  } catch (err) {
    if (statusEl) {
      statusEl.innerText = '⚠️ Search failed: ' + err.message;
      statusEl.classList.remove('hidden');
    }
  }
}

async function confirmAdminLinkTicket(ticketId) {
  if (!currentActiveAdminBillId) return;
  const ticket = currentAdminModalTicketResults.find(t => Number(t.ticketId) === Number(ticketId));
  if (!ticket) return;

  try {
    const res = await API.linkBillToTicket(currentActiveAdminBillId, {
      ticketId: ticket.ticketId,
      serialNo: ticket.serialNo,
      jobMetadataId: ticket.jobMetadataId,
      branchName: ticket.branchName,
      clientName: ticket.clientName,
      workNature: ticket.workNature,
      subject: ticket.subject,
      ticketSelectionToken: ticket.selectionToken,
      linkedBy: 'Admin'
    });
    if (res && res.success) {
      showToast(`Linked bill to Ticket #${ticket.serialNo}`, 'success');
      await loadAdminBills();
      await openAdminBillModal(currentActiveAdminBillId, currentActiveAdminBillIsReadOnly);
    } else {
      showToast((res && res.error) || 'Failed to link ticket.', 'error');
    }
  } catch (err) {
    showToast('Failed to link ticket: ' + err.message, 'error');
  }
}

async function loadAdminBills() {
  isAdminBillsLoading = true;
  await populateAdminBillEmployeeDropdown();
  loadAdminIntegrationHealth().catch(() => {});

  try {
    const statsRes = await API.getBillStats();
    const stats = (statsRes && statsRes.stats) ? statsRes.stats : (statsRes || {});
    updateAdminPendingBillsBadgeAndAlert(stats);
  } catch (err) {
    console.warn('Error loading bill stats:', err);
  }

  const tbody = document.querySelector('#admin-bills-table tbody');
  if (tbody && (!currentAdminBills || !currentAdminBills.length)) {
    tbody.innerHTML = '<tr><td colspan="10" class="table-empty"><div style="padding:1.5rem; text-align:center;"><span style="font-size:1.1rem; color:#38bdf8;">⏳ Loading bills...</span></div></td></tr>';
  }

  try {
    const res = await API.getBills();
    currentAdminBills = (res && res.bills) ? res.bills : (Array.isArray(res) ? res : []);
    populateAdminBillSiteDropdown();
    renderAdminBillsTable();
  } catch (err) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="10" class="table-empty text-danger">Failed to load bills: ' + escapeHtml(err.message || '') + '</td></tr>';
  } finally {
    isAdminBillsLoading = false;
  }
}

let currentAdminFilteredBills = [];
let currentAdminBillViewMode = 'ALL'; // 'ALL' | 'PERSON' | 'SITE'

function getAdminBillCatClaimed(bill, catKey) {
  if (bill && bill.categories && bill.categories[catKey] && bill.categories[catKey].claimedAmount !== undefined && bill.categories[catKey].claimedAmount !== null) {
    return Number(bill.categories[catKey].claimedAmount) || 0;
  }
  return Number((bill && bill[catKey + 'Expense']) || 0);
}

function setAdminBillViewMode(mode) {
  currentAdminBillViewMode = mode || 'ALL';
  const allWrap = document.getElementById('admin-bill-all-table-wrap');
  const personWrap = document.getElementById('admin-bill-person-summary-wrap');
  const siteWrap = document.getElementById('admin-bill-site-summary-wrap');

  const btnAll = document.getElementById('btn-bill-view-all');
  const btnPerson = document.getElementById('btn-bill-view-person');
  const btnSite = document.getElementById('btn-bill-view-site');

  if (allWrap) allWrap.classList.toggle('hidden', currentAdminBillViewMode !== 'ALL');
  if (personWrap) personWrap.classList.toggle('hidden', currentAdminBillViewMode !== 'PERSON');
  if (siteWrap) siteWrap.classList.toggle('hidden', currentAdminBillViewMode !== 'SITE');

  [
    [btnAll, 'ALL'],
    [btnPerson, 'PERSON'],
    [btnSite, 'SITE']
  ].forEach(([btn, key]) => {
    if (!btn) return;
    if (currentAdminBillViewMode === key) {
      btn.classList.add('btn-primary');
      btn.classList.remove('btn-secondary');
    } else {
      btn.classList.remove('btn-primary');
      btn.classList.add('btn-secondary');
    }
  });
}

function filterAdminBillsByPerson(empId, empName) {
  const empSelect = document.getElementById('admin-bill-employee-select');
  if (empSelect) {
    let matched = false;
    for (const opt of empSelect.options) {
      if ((empId && opt.value === empId) || (empName && opt.textContent.toLowerCase().startsWith(empName.toLowerCase()))) {
        empSelect.value = opt.value;
        matched = true;
        break;
      }
    }
    if (!matched && empName) {
      const searchEl = document.getElementById('admin-bill-search');
      if (searchEl) searchEl.value = empName;
    }
  }
  setAdminBillViewMode('ALL');
  renderAdminBillsTable();
}

function filterAdminBillsBySite(siteName) {
  const siteSelect = document.getElementById('admin-bill-site-select');
  if (siteSelect && siteName) {
    for (const opt of siteSelect.options) {
      if (opt.value.toLowerCase() === siteName.toLowerCase()) {
        siteSelect.value = opt.value;
        break;
      }
    }
  }
  setAdminBillViewMode('ALL');
  renderAdminBillsTable();
}

function computeAdminBillSummaries(billsList) {
  const totals = {
    transportation: 0,
    material: 0,
    labour: 0,
    accommodation: 0,
    other: 0,
    totalClaimed: 0,
    totalVerified: 0,
    totalApproved: 0
  };
  const personMap = new Map();
  const siteMap = new Map();

  (billsList || []).forEach(b => {
    const trp = getAdminBillCatClaimed(b, 'transportation');
    const mat = getAdminBillCatClaimed(b, 'material');
    const lab = getAdminBillCatClaimed(b, 'labour');
    const acc = getAdminBillCatClaimed(b, 'accommodation');
    const oth = getAdminBillCatClaimed(b, 'other');
    const claimed = Number(b.totalClaimedAmount || 0);
    const verified = Number(b.totalVerifiedAmount !== null && b.totalVerifiedAmount !== undefined ? b.totalVerifiedAmount : (b.verifiedAmount || 0));
    const approved = Number(b.totalApprovedAmount !== null && b.totalApprovedAmount !== undefined ? b.totalApprovedAmount : (b.approvedAmount || 0));

    totals.transportation += trp;
    totals.material += mat;
    totals.labour += lab;
    totals.accommodation += acc;
    totals.other += oth;
    totals.totalClaimed += claimed;
    totals.totalVerified += verified;
    totals.totalApproved += approved;

    const empName = String(b.employeeName || 'Unknown Staff').trim() || 'Unknown Staff';
    const empId = String(b.employeeId || '').trim();
    const pKey = (empId || empName).toLowerCase();
    if (!personMap.has(pKey)) {
      personMap.set(pKey, {
        employeeId: empId,
        employeeName: empName,
        billsCount: 0,
        sites: new Set(),
        transportation: 0,
        material: 0,
        labour: 0,
        accommodation: 0,
        other: 0,
        totalClaimed: 0,
        totalVerified: 0,
        totalApproved: 0
      });
    }
    const pRow = personMap.get(pKey);
    pRow.billsCount += 1;
    if (b.siteName && b.siteName !== '—') pRow.sites.add(String(b.siteName).trim());
    pRow.transportation += trp;
    pRow.material += mat;
    pRow.labour += lab;
    pRow.accommodation += acc;
    pRow.other += oth;
    pRow.totalClaimed += claimed;
    pRow.totalVerified += verified;
    pRow.totalApproved += approved;

    const siteName = String(b.siteName || 'General / Unspecified Site').trim() || 'General / Unspecified Site';
    const sKey = siteName.toLowerCase();
    if (!siteMap.has(sKey)) {
      siteMap.set(sKey, {
        siteName,
        clientName: b.clientName || '',
        billsCount: 0,
        staff: new Set(),
        transportation: 0,
        material: 0,
        labour: 0,
        accommodation: 0,
        other: 0,
        totalClaimed: 0,
        totalVerified: 0,
        totalApproved: 0
      });
    }
    const sRow = siteMap.get(sKey);
    sRow.billsCount += 1;
    if (!sRow.clientName && b.clientName) sRow.clientName = b.clientName;
    if (b.employeeName) sRow.staff.add(String(b.employeeName).trim());
    sRow.transportation += trp;
    sRow.material += mat;
    sRow.labour += lab;
    sRow.accommodation += acc;
    sRow.other += oth;
    sRow.totalClaimed += claimed;
    sRow.totalVerified += verified;
    sRow.totalApproved += approved;
  });

  const personRows = Array.from(personMap.values())
    .map(r => ({ ...r, sitesCount: r.sites.size, sitesList: Array.from(r.sites).join(', ') }))
    .sort((a, b) => b.totalClaimed - a.totalClaimed);

  const siteRows = Array.from(siteMap.values())
    .map(r => ({ ...r, staffCount: r.staff.size, staffList: Array.from(r.staff).join(', ') }))
    .sort((a, b) => b.totalClaimed - a.totalClaimed);

  return { totals, personRows, siteRows };
}

function renderAdminBillSummaryPanels(billsList) {
  const { totals, personRows, siteRows } = computeAdminBillSummaries(billsList);

  const metaEl = document.getElementById('admin-bill-summary-meta');
  if (metaEl) {
    metaEl.innerText = `(${billsList.length} bills · ${personRows.length} staff · ${siteRows.length} sites)`;
  }

  const btnAll = document.getElementById('btn-bill-view-all');
  const btnPerson = document.getElementById('btn-bill-view-person');
  const btnSite = document.getElementById('btn-bill-view-site');
  if (btnAll) btnAll.innerText = `🧾 All Bills (${billsList.length})`;
  if (btnPerson) btnPerson.innerText = `👤 Person-wise Summary (${personRows.length})`;
  if (btnSite) btnSite.innerText = `🏢 Site-wise Summary (${siteRows.length})`;

  const stripEl = document.getElementById('admin-bill-cat-summary-strip');
  if (stripEl) {
    const items = [
      { label: '🚗 Transportation', val: totals.transportation, color: '#38bdf8' },
      { label: '🧱 Material', val: totals.material, color: '#a78bfa' },
      { label: '👷 Labour', val: totals.labour, color: '#fbbf24' },
      { label: '🏨 Accommodation', val: totals.accommodation, color: '#34d399' },
      { label: '📦 Other', val: totals.other, color: '#f472b6' },
      { label: '💰 Filtered Claimed', val: totals.totalClaimed, color: '#4ade80', sub: `Approved: Rs. ${Math.round(totals.totalApproved).toLocaleString()}` }
    ];
    stripEl.innerHTML = items.map(it => `
      <div style="padding:0.55rem 0.7rem; border-radius:8px; background:rgba(2,6,23,0.55); border:1px solid rgba(255,255,255,0.08);">
        <div style="font-size:0.7rem; font-weight:700; color:#94a3b8;">${it.label}</div>
        <div style="font-size:0.95rem; font-weight:800; color:${it.color}; margin-top:2px;">Rs. ${Math.round(it.val).toLocaleString()}</div>
        ${it.sub ? `<div style="font-size:0.68rem; color:#86efac;">${it.sub}</div>` : ''}
      </div>
    `).join('');
  }

  // Render Person-wise Summary Table
  const pTbody = document.querySelector('#admin-bill-person-summary-table tbody');
  const pTfoot = document.querySelector('#admin-bill-person-summary-table tfoot');
  if (pTbody) {
    if (!personRows.length) {
      pTbody.innerHTML = '<tr><td colspan="12" class="table-empty">No person-wise bill summary for active filters.</td></tr>';
      if (pTfoot) pTfoot.innerHTML = '';
    } else {
      pTbody.innerHTML = personRows.map(p => `
        <tr>
          <td>
            <strong style="color:#f8fafc;">${escapeHtml(p.employeeName)}</strong>
            ${p.sitesList ? `<div style="font-size:0.72rem; color:#94a3b8; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(p.sitesList)}">Sites: ${escapeHtml(p.sitesList)}</div>` : ''}
          </td>
          <td style="text-align:center; font-weight:700; color:#38bdf8;">${p.billsCount}</td>
          <td style="text-align:center;">${p.sitesCount}</td>
          <td style="text-align:right;">Rs. ${Math.round(p.transportation).toLocaleString()}</td>
          <td style="text-align:right;">Rs. ${Math.round(p.material).toLocaleString()}</td>
          <td style="text-align:right;">Rs. ${Math.round(p.labour).toLocaleString()}</td>
          <td style="text-align:right;">Rs. ${Math.round(p.accommodation).toLocaleString()}</td>
          <td style="text-align:right;">Rs. ${Math.round(p.other).toLocaleString()}</td>
          <td style="text-align:right; font-weight:800; color:#fff;">Rs. ${Math.round(p.totalClaimed).toLocaleString()}</td>
          <td style="text-align:right; font-weight:700; color:#60a5fa;">Rs. ${Math.round(p.totalVerified).toLocaleString()}</td>
          <td style="text-align:right; font-weight:800; color:#4ade80;">Rs. ${Math.round(p.totalApproved).toLocaleString()}</td>
          <td style="text-align:center;">
            <button type="button" class="btn btn-sm btn-primary" onclick="filterAdminBillsByPerson('${escapeHtml(p.employeeId)}', '${escapeHtml(p.employeeName)}')" style="font-size:0.74rem; padding:0.25rem 0.6rem;">View Bills</button>
          </td>
        </tr>
      `).join('');
      if (pTfoot) {
        pTfoot.innerHTML = `
          <tr style="background:rgba(56,189,248,0.1); font-weight:800; border-top:2px solid rgba(56,189,248,0.35);">
            <td style="color:#38bdf8;">GRAND TOTAL (${personRows.length} Staff)</td>
            <td style="text-align:center;">${billsList.length}</td>
            <td style="text-align:center;">${siteRows.length}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.transportation).toLocaleString()}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.material).toLocaleString()}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.labour).toLocaleString()}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.accommodation).toLocaleString()}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.other).toLocaleString()}</td>
            <td style="text-align:right; color:#fff;">Rs. ${Math.round(totals.totalClaimed).toLocaleString()}</td>
            <td style="text-align:right; color:#60a5fa;">Rs. ${Math.round(totals.totalVerified).toLocaleString()}</td>
            <td style="text-align:right; color:#4ade80;">Rs. ${Math.round(totals.totalApproved).toLocaleString()}</td>
            <td></td>
          </tr>
        `;
      }
    }
  }

  // Render Site-wise Summary Table
  const sTbody = document.querySelector('#admin-bill-site-summary-table tbody');
  const sTfoot = document.querySelector('#admin-bill-site-summary-table tfoot');
  if (sTbody) {
    if (!siteRows.length) {
      sTbody.innerHTML = '<tr><td colspan="12" class="table-empty">No site-wise bill summary for active filters.</td></tr>';
      if (sTfoot) sTfoot.innerHTML = '';
    } else {
      sTbody.innerHTML = siteRows.map(s => `
        <tr>
          <td>
            <strong style="color:#f8fafc;">${escapeHtml(s.siteName)}</strong>
            <div style="font-size:0.72rem; color:#94a3b8; max-width:230px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(s.staffList)}">${s.clientName ? escapeHtml(s.clientName) + ' · ' : ''}Staff: ${escapeHtml(s.staffList || '—')}</div>
          </td>
          <td style="text-align:center;">${s.staffCount}</td>
          <td style="text-align:center; font-weight:700; color:#34d399;">${s.billsCount}</td>
          <td style="text-align:right;">Rs. ${Math.round(s.transportation).toLocaleString()}</td>
          <td style="text-align:right;">Rs. ${Math.round(s.material).toLocaleString()}</td>
          <td style="text-align:right;">Rs. ${Math.round(s.labour).toLocaleString()}</td>
          <td style="text-align:right;">Rs. ${Math.round(s.accommodation).toLocaleString()}</td>
          <td style="text-align:right;">Rs. ${Math.round(s.other).toLocaleString()}</td>
          <td style="text-align:right; font-weight:800; color:#fff;">Rs. ${Math.round(s.totalClaimed).toLocaleString()}</td>
          <td style="text-align:right; font-weight:700; color:#60a5fa;">Rs. ${Math.round(s.totalVerified).toLocaleString()}</td>
          <td style="text-align:right; font-weight:800; color:#4ade80;">Rs. ${Math.round(s.totalApproved).toLocaleString()}</td>
          <td style="text-align:center;">
            <button type="button" class="btn btn-sm btn-primary" onclick="filterAdminBillsBySite('${escapeHtml(s.siteName)}')" style="font-size:0.74rem; padding:0.25rem 0.6rem; background:rgba(16,185,129,0.22); border:1px solid rgba(52,211,153,0.5); color:#6ee7b7;">View Site Bills</button>
          </td>
        </tr>
      `).join('');
      if (sTfoot) {
        sTfoot.innerHTML = `
          <tr style="background:rgba(16,185,129,0.1); font-weight:800; border-top:2px solid rgba(52,211,153,0.35);">
            <td style="color:#34d399;">GRAND TOTAL (${siteRows.length} Sites)</td>
            <td style="text-align:center;">${personRows.length}</td>
            <td style="text-align:center;">${billsList.length}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.transportation).toLocaleString()}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.material).toLocaleString()}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.labour).toLocaleString()}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.accommodation).toLocaleString()}</td>
            <td style="text-align:right;">Rs. ${Math.round(totals.other).toLocaleString()}</td>
            <td style="text-align:right; color:#fff;">Rs. ${Math.round(totals.totalClaimed).toLocaleString()}</td>
            <td style="text-align:right; color:#60a5fa;">Rs. ${Math.round(totals.totalVerified).toLocaleString()}</td>
            <td style="text-align:right; color:#4ade80;">Rs. ${Math.round(totals.totalApproved).toLocaleString()}</td>
            <td></td>
          </tr>
        `;
      }
    }
  }
}

async function downloadAdminBillAttachment(billId, idx) {
  let bill = (currentAdminBills || []).find(b => String(b.id) === String(billId));
  let att = bill && Array.isArray(bill.attachments) ? bill.attachments[idx] : null;
  if (!att || !att.dataUrl) {
    try {
      const res = await API.getBillById(billId);
      if (res && res.bill && Array.isArray(res.bill.attachments)) {
        bill = res.bill;
        att = res.bill.attachments[idx];
      }
    } catch (e) {}
  }
  if (!att || !att.dataUrl) {
    showToast('Receipt file binary is not available on this bill.', 'warning');
    return;
  }
  const ext = (att.type === 'application/pdf' || att.isPdf) ? '.pdf' : '.jpg';
  let fileName = String(att.name || `${(bill && bill.billNumber) || 'Bill'}_Receipt_${idx + 1}`).replace(/[^\w.\- ()]/g, '_');
  if (!/\.[a-z0-9]{2,5}$/i.test(fileName)) fileName += ext;

  const a = document.createElement('a');
  a.href = att.dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function getActiveAdminBillFilterSlug() {
  const empText = document.getElementById('admin-bill-employee-select')?.selectedOptions?.[0]?.textContent || 'All_Staff';
  const siteVal = document.getElementById('admin-bill-site-select')?.value || 'All_Sites';
  const monthVal = document.getElementById('admin-bill-month')?.value || '';
  const presetVal = document.getElementById('admin-bill-tenure-preset')?.value || 'ALL';
  const clean = s => String(s || '').replace(/\s*\(.*?\)\s*$/, '').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'All';
  return `${clean(empText)}_${clean(siteVal)}_${clean(monthVal || presetVal)}`;
}

function exportAdminBillsCsv() {
  const list = currentAdminFilteredBills || [];
  if (!list.length) {
    showToast('No bills match current filters to export.', 'warning');
    return;
  }
  const { totals } = computeAdminBillSummaries(list);
  const headers = [
    'Bill Number', 'Date', 'Employee', 'Site / Branch', 'Client', 'Ticket #',
    'Transportation (Rs.)', 'Material (Rs.)', 'Labour (Rs.)', 'Accommodation (Rs.)', 'Other (Rs.)',
    'Total Claimed (Rs.)', 'Total Verified (Rs.)', 'Total Approved (Rs.)', 'Status', 'Description'
  ];
  const escCsv = v => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
  const lines = [headers.map(escCsv).join(',')];
  list.forEach(b => {
    const ver = b.totalVerifiedAmount !== null && b.totalVerifiedAmount !== undefined ? b.totalVerifiedAmount : (b.verifiedAmount || 0);
    const app = b.totalApprovedAmount !== null && b.totalApprovedAmount !== undefined ? b.totalApprovedAmount : (b.approvedAmount || 0);
    lines.push([
      b.billNumber || b.id,
      b.billDate || b.date || '',
      b.employeeName || '',
      b.siteName || '',
      b.clientName || '',
      b.externalTicketSerialNo || '',
      getAdminBillCatClaimed(b, 'transportation'),
      getAdminBillCatClaimed(b, 'material'),
      getAdminBillCatClaimed(b, 'labour'),
      getAdminBillCatClaimed(b, 'accommodation'),
      getAdminBillCatClaimed(b, 'other'),
      Number(b.totalClaimedAmount || 0),
      Number(ver || 0),
      Number(app || 0),
      b.status || '',
      b.description || ''
    ].map(escCsv).join(','));
  });
  lines.push([
    'GRAND TOTAL', `${list.length} Bills`, '', '', '', '',
    totals.transportation, totals.material, totals.labour, totals.accommodation, totals.other,
    totals.totalClaimed, totals.totalVerified, totals.totalApproved, '', ''
  ].map(escCsv).join(','));

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Bills_Summary_${getActiveAdminBillFilterSlug()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function exportAdminBillsExcel() {
  const list = currentAdminFilteredBills || [];
  if (!list.length) {
    showToast('No bills match current filters to download.', 'warning');
    return;
  }
  if (!window.ExcelJS) {
    exportAdminBillsCsv();
    return;
  }
  try {
    const { totals, personRows, siteRows } = computeAdminBillSummaries(list);
    const wb = new window.ExcelJS.Workbook();
    wb.creator = 'Fast Engineering Solutions';

    const styleHeader = (row) => {
      row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    };

    // Sheet 1: Detailed Bills
    const ws1 = wb.addWorksheet('All_Bills');
    ws1.addRow(['Bill #', 'Date', 'Employee', 'Site / Branch', 'Client', 'Ticket #', 'Transport (Rs.)', 'Material (Rs.)', 'Labour (Rs.)', 'Accomm. (Rs.)', 'Other (Rs.)', 'Total Claimed (Rs.)', 'Verified (Rs.)', 'Approved (Rs.)', 'Status', 'Description']);
    styleHeader(ws1.getRow(1));
    list.forEach(b => {
      const ver = b.totalVerifiedAmount !== null && b.totalVerifiedAmount !== undefined ? b.totalVerifiedAmount : (b.verifiedAmount || 0);
      const app = b.totalApprovedAmount !== null && b.totalApprovedAmount !== undefined ? b.totalApprovedAmount : (b.approvedAmount || 0);
      ws1.addRow([
        b.billNumber || b.id, b.billDate || b.date || '', b.employeeName || '', b.siteName || '', b.clientName || '', b.externalTicketSerialNo || '',
        getAdminBillCatClaimed(b, 'transportation'), getAdminBillCatClaimed(b, 'material'), getAdminBillCatClaimed(b, 'labour'),
        getAdminBillCatClaimed(b, 'accommodation'), getAdminBillCatClaimed(b, 'other'),
        Number(b.totalClaimedAmount || 0), Number(ver || 0), Number(app || 0), b.status || '', b.description || ''
      ]);
    });
    const totRow1 = ws1.addRow([
      'GRAND TOTAL', `${list.length} Bills`, '', '', '', '',
      totals.transportation, totals.material, totals.labour, totals.accommodation, totals.other,
      totals.totalClaimed, totals.totalVerified, totals.totalApproved, '', ''
    ]);
    totRow1.font = { bold: true };

    // Sheet 2: Person-wise Bill Summary
    const ws2 = wb.addWorksheet('Person_Wise_Summary');
    ws2.addRow(['Employee Name', 'Bills Count', 'Sites Count', 'Transport (Rs.)', 'Material (Rs.)', 'Labour (Rs.)', 'Accomm. (Rs.)', 'Other (Rs.)', 'Total Claimed (Rs.)', 'Verified (Rs.)', 'Approved (Rs.)']);
    styleHeader(ws2.getRow(1));
    personRows.forEach(p => {
      ws2.addRow([p.employeeName, p.billsCount, p.sitesCount, p.transportation, p.material, p.labour, p.accommodation, p.other, p.totalClaimed, p.totalVerified, p.totalApproved]);
    });
    ws2.addRow(['GRAND TOTAL', list.length, siteRows.length, totals.transportation, totals.material, totals.labour, totals.accommodation, totals.other, totals.totalClaimed, totals.totalVerified, totals.totalApproved]).font = { bold: true };

    // Sheet 3: Site-wise Bill Summary
    const ws3 = wb.addWorksheet('Site_Wise_Summary');
    ws3.addRow(['Site / Branch', 'Client', 'Staff Count', 'Bills Count', 'Transport (Rs.)', 'Material (Rs.)', 'Labour (Rs.)', 'Accomm. (Rs.)', 'Other (Rs.)', 'Total Claimed (Rs.)', 'Verified (Rs.)', 'Approved (Rs.)']);
    styleHeader(ws3.getRow(1));
    siteRows.forEach(s => {
      ws3.addRow([s.siteName, s.clientName || '—', s.staffCount, s.billsCount, s.transportation, s.material, s.labour, s.accommodation, s.other, s.totalClaimed, s.totalVerified, s.totalApproved]);
    });
    ws3.addRow(['GRAND TOTAL', '', personRows.length, list.length, totals.transportation, totals.material, totals.labour, totals.accommodation, totals.other, totals.totalClaimed, totals.totalVerified, totals.totalApproved]).font = { bold: true };

    [ws1, ws2, ws3].forEach(ws => {
      ws.columns.forEach(col => { col.width = 18; });
    });

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Bills_And_Summary_${getActiveAdminBillFilterSlug()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('Downloaded Excel workbook with All Bills, Person-wise & Site-wise Summary!', 'success');
  } catch (err) {
    showToast('Excel generation error: ' + (err.message || ''), 'error');
  }
}

async function exportAdminBillsPdf() {
  const list = currentAdminFilteredBills || [];
  if (!list.length) {
    showToast('No bills match current filters to download.', 'warning');
    return;
  }
  if (!window.html2pdf) {
    window.print();
    return;
  }
  const { totals, personRows, siteRows } = computeAdminBillSummaries(list);
  const empLabel = document.getElementById('admin-bill-employee-select')?.selectedOptions?.[0]?.textContent || 'All Employees';
  const siteLabel = document.getElementById('admin-bill-site-select')?.value || 'All Sites';
  const fromVal = document.getElementById('admin-bill-date-from')?.value || '';
  const toVal = document.getElementById('admin-bill-date-to')?.value || '';
  const tenureTxt = (fromVal || toVal) ? `${fromVal || 'Start'} to ${toVal || 'Present'}` : 'All Time';

  const container = document.createElement('div');
  container.style.cssText = 'padding:18px; font-family:Inter,Arial,sans-serif; color:#0f172a; background:#ffffff; font-size:11px;';
  container.innerHTML = `
    <div style="border-bottom:2px solid #0284c7; padding-bottom:10px; margin-bottom:12px; display:flex; justify-content:space-between; align-items:flex-start;">
      <div>
        <h2 style="margin:0; font-size:17px; color:#0f172a;">FAST ENGINEERING SOLUTIONS — BILL MANAGEMENT &amp; BILL SUMMARY</h2>
        <div style="margin-top:4px; color:#475569; font-size:11px;">Person: <strong>${escapeHtml(empLabel)}</strong> | Site: <strong>${escapeHtml(siteLabel)}</strong> | Tenure: <strong>${escapeHtml(tenureTxt)}</strong> | Status: <strong>${escapeHtml(currentAdminBillFilter)}</strong></div>
      </div>
      <div style="text-align:right; font-size:10px; color:#64748b;">Generated: ${new Date().toLocaleString()}</div>
    </div>
    <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-bottom:14px;">
      <div style="padding:8px; border:1px solid #cbd5e1; border-radius:6px;"><strong>Total Bills:</strong><div style="font-size:14px; font-weight:700;">${list.length}</div></div>
      <div style="padding:8px; border:1px solid #cbd5e1; border-radius:6px;"><strong>Total Claimed:</strong><div style="font-size:14px; font-weight:700;">Rs. ${Math.round(totals.totalClaimed).toLocaleString()}</div></div>
      <div style="padding:8px; border:1px solid #cbd5e1; border-radius:6px;"><strong>Total Verified:</strong><div style="font-size:14px; font-weight:700; color:#2563eb;">Rs. ${Math.round(totals.totalVerified).toLocaleString()}</div></div>
      <div style="padding:8px; border:1px solid #cbd5e1; border-radius:6px;"><strong>Total Approved:</strong><div style="font-size:14px; font-weight:700; color:#15803d;">Rs. ${Math.round(totals.totalApproved).toLocaleString()}</div></div>
    </div>
    <h3 style="font-size:13px; margin:12px 0 6px; color:#0369a1;">1. Person-wise Bill Summary</h3>
    <table style="width:100%; border-collapse:collapse; margin-bottom:14px; font-size:10px;">
      <thead><tr style="background:#0f172a; color:#fff;"><th style="padding:5px; text-align:left;">Employee</th><th style="padding:5px;">Bills</th><th style="padding:5px;">Sites</th><th style="padding:5px; text-align:right;">Transport</th><th style="padding:5px; text-align:right;">Material</th><th style="padding:5px; text-align:right;">Labour</th><th style="padding:5px; text-align:right;">Accomm.</th><th style="padding:5px; text-align:right;">Other</th><th style="padding:5px; text-align:right;">Claimed</th><th style="padding:5px; text-align:right;">Approved</th></tr></thead>
      <tbody>${personRows.map(p => `<tr style="border-bottom:1px solid #e2e8f0;"><td style="padding:4px 5px; font-weight:600;">${escapeHtml(p.employeeName)}</td><td style="padding:4px; text-align:center;">${p.billsCount}</td><td style="padding:4px; text-align:center;">${p.sitesCount}</td><td style="padding:4px; text-align:right;">${Math.round(p.transportation).toLocaleString()}</td><td style="padding:4px; text-align:right;">${Math.round(p.material).toLocaleString()}</td><td style="padding:4px; text-align:right;">${Math.round(p.labour).toLocaleString()}</td><td style="padding:4px; text-align:right;">${Math.round(p.accommodation).toLocaleString()}</td><td style="padding:4px; text-align:right;">${Math.round(p.other).toLocaleString()}</td><td style="padding:4px; text-align:right; font-weight:700;">${Math.round(p.totalClaimed).toLocaleString()}</td><td style="padding:4px; text-align:right; font-weight:700; color:#15803d;">${Math.round(p.totalApproved).toLocaleString()}</td></tr>`).join('')}</tbody>
    </table>
    <h3 style="font-size:13px; margin:12px 0 6px; color:#047857;">2. Site-wise Bill Summary</h3>
    <table style="width:100%; border-collapse:collapse; margin-bottom:14px; font-size:10px;">
      <thead><tr style="background:#0f172a; color:#fff;"><th style="padding:5px; text-align:left;">Site / Branch</th><th style="padding:5px;">Staff</th><th style="padding:5px;">Bills</th><th style="padding:5px; text-align:right;">Transport</th><th style="padding:5px; text-align:right;">Material</th><th style="padding:5px; text-align:right;">Labour</th><th style="padding:5px; text-align:right;">Accomm.</th><th style="padding:5px; text-align:right;">Other</th><th style="padding:5px; text-align:right;">Claimed</th><th style="padding:5px; text-align:right;">Approved</th></tr></thead>
      <tbody>${siteRows.map(s => `<tr style="border-bottom:1px solid #e2e8f0;"><td style="padding:4px 5px; font-weight:600;">${escapeHtml(s.siteName)}</td><td style="padding:4px; text-align:center;">${s.staffCount}</td><td style="padding:4px; text-align:center;">${s.billsCount}</td><td style="padding:4px; text-align:right;">${Math.round(s.transportation).toLocaleString()}</td><td style="padding:4px; text-align:right;">${Math.round(s.material).toLocaleString()}</td><td style="padding:4px; text-align:right;">${Math.round(s.labour).toLocaleString()}</td><td style="padding:4px; text-align:right;">${Math.round(s.accommodation).toLocaleString()}</td><td style="padding:4px; text-align:right;">${Math.round(s.other).toLocaleString()}</td><td style="padding:4px; text-align:right; font-weight:700;">${Math.round(s.totalClaimed).toLocaleString()}</td><td style="padding:4px; text-align:right; font-weight:700; color:#15803d;">${Math.round(s.totalApproved).toLocaleString()}</td></tr>`).join('')}</tbody>
    </table>
    <h3 style="font-size:13px; margin:12px 0 6px; color:#0f172a;">3. Detailed Bills Register (${list.length})</h3>
    <table style="width:100%; border-collapse:collapse; font-size:10px;">
      <thead><tr style="background:#0f172a; color:#fff;"><th style="padding:5px; text-align:left;">Bill #</th><th style="padding:5px; text-align:left;">Date</th><th style="padding:5px; text-align:left;">Employee</th><th style="padding:5px; text-align:left;">Site / Branch</th><th style="padding:5px; text-align:right;">Claimed</th><th style="padding:5px; text-align:right;">Verified</th><th style="padding:5px; text-align:right;">Approved</th><th style="padding:5px;">Status</th></tr></thead>
      <tbody>${list.map(b => {
        const ver = b.totalVerifiedAmount !== null && b.totalVerifiedAmount !== undefined ? b.totalVerifiedAmount : (b.verifiedAmount || 0);
        const app = b.totalApprovedAmount !== null && b.totalApprovedAmount !== undefined ? b.totalApprovedAmount : (b.approvedAmount || 0);
        return `<tr style="border-bottom:1px solid #e2e8f0;"><td style="padding:4px 5px; font-weight:600;">${escapeHtml(b.billNumber || b.id)}</td><td style="padding:4px 5px;">${escapeHtml(b.billDate || b.date || '')}</td><td style="padding:4px 5px;">${escapeHtml(b.employeeName || '')}</td><td style="padding:4px 5px;">${escapeHtml(b.siteName || '')}</td><td style="padding:4px 5px; text-align:right;">Rs. ${Number(b.totalClaimedAmount || 0).toLocaleString()}</td><td style="padding:4px 5px; text-align:right;">Rs. ${Number(ver || 0).toLocaleString()}</td><td style="padding:4px 5px; text-align:right; font-weight:700;">Rs. ${Number(app || 0).toLocaleString()}</td><td style="padding:4px 5px; text-align:center;">${escapeHtml(b.status || '')}</td></tr>`;
      }).join('')}</tbody>
    </table>
  `;
  await window.html2pdf().set({
    margin: 8,
    filename: `Bills_And_Summary_${getActiveAdminBillFilterSlug()}.pdf`,
    image: { type: 'jpeg', quality: 0.96 },
    html2canvas: { scale: 2 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' }
  }).from(container).save();
}

async function downloadSingleAdminBillPdf(billId) {
  let bill = (currentAdminBills || []).find(b => String(b.id) === String(billId));
  if (!bill || !bill.categories) {
    try {
      const res = await API.getBillById(billId);
      if (res && res.bill) bill = res.bill;
    } catch (e) {}
  }
  if (!bill) {
    showToast('Unable to load bill for PDF voucher.', 'error');
    return;
  }
  if (!window.html2pdf) {
    window.print();
    return;
  }
  const cats = BILL_EXPENSE_CATEGORIES_CLIENT.map(c => {
    const cat = (bill.categories && bill.categories[c.key]) || { name: c.label, claimedAmount: getAdminBillCatClaimed(bill, c.key) };
    const claimed = Number(cat.claimedAmount || 0);
    const ver = cat.verifiedAmount !== null && cat.verifiedAmount !== undefined ? `Rs. ${Number(cat.verifiedAmount).toLocaleString()}` : (claimed === 0 ? '—' : 'Pending');
    const app = cat.approvedAmount !== null && cat.approvedAmount !== undefined ? `Rs. ${Number(cat.approvedAmount).toLocaleString()}` : '—';
    return `<tr style="border-bottom:1px solid #e2e8f0;"><td style="padding:6px 8px; font-weight:600;">${escapeHtml(cat.name || c.label)}</td><td style="padding:6px 8px; text-align:right;">Rs. ${claimed.toLocaleString()}</td><td style="padding:6px 8px; text-align:right;">${ver}</td><td style="padding:6px 8px; text-align:right; font-weight:700; color:#15803d;">${app}</td><td style="padding:6px 8px;">${escapeHtml(cat.status || 'SUBMITTED')}</td></tr>`;
  }).join('');

  const verTot = bill.totalVerifiedAmount !== null && bill.totalVerifiedAmount !== undefined ? bill.totalVerifiedAmount : (bill.verifiedAmount || 0);
  const appTot = bill.totalApprovedAmount !== null && bill.totalApprovedAmount !== undefined ? bill.totalApprovedAmount : (bill.approvedAmount || 0);
  const container = document.createElement('div');
  container.style.cssText = 'padding:22px; font-family:Inter,Arial,sans-serif; color:#0f172a; background:#ffffff; font-size:12px;';
  container.innerHTML = `
    <div style="border-bottom:2px solid #0284c7; padding-bottom:10px; margin-bottom:14px;">
      <h2 style="margin:0; font-size:18px; color:#0f172a;">EXPENSE BILL VOUCHER — ${escapeHtml(bill.billNumber || bill.id)}</h2>
      <div style="margin-top:4px; color:#475569;">Fast Engineering Solutions • Status: <strong>${escapeHtml(bill.status || 'SUBMITTED')}</strong></div>
    </div>
    <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:14px; background:#f8fafc; padding:10px; border:1px solid #cbd5e1; border-radius:6px;">
      <div><strong>Employee:</strong> ${escapeHtml(bill.employeeName || '—')} (${escapeHtml(bill.employeeId || '—')})</div>
      <div><strong>Site / Branch:</strong> ${escapeHtml(bill.siteName || '—')}</div>
      <div><strong>Bill Date:</strong> ${escapeHtml(bill.billDate || bill.date || '—')}</div>
      <div><strong>Linked Ticket:</strong> ${bill.externalTicketSerialNo ? 'TKT #' + escapeHtml(bill.externalTicketSerialNo) : 'Unlinked'}</div>
      <div><strong>Verified By:</strong> ${escapeHtml(bill.verifiedBy || 'Pending')}</div>
      <div><strong>Approved By:</strong> ${escapeHtml(bill.approvedBy || 'Pending')}</div>
    </div>
    <table style="width:100%; border-collapse:collapse; margin-bottom:14px;">
      <thead><tr style="background:#0f172a; color:#fff;"><th style="padding:7px 8px; text-align:left;">Category</th><th style="padding:7px 8px; text-align:right;">Claimed</th><th style="padding:7px 8px; text-align:right;">Verified</th><th style="padding:7px 8px; text-align:right;">Approved</th><th style="padding:7px 8px; text-align:left;">Stage</th></tr></thead>
      <tbody>${cats}</tbody>
      <tfoot><tr style="background:#f1f5f9; font-weight:800;"><td style="padding:7px 8px;">TOTAL</td><td style="padding:7px 8px; text-align:right;">Rs. ${Number(bill.totalClaimedAmount || 0).toLocaleString()}</td><td style="padding:7px 8px; text-align:right;">Rs. ${Number(verTot || 0).toLocaleString()}</td><td style="padding:7px 8px; text-align:right; color:#15803d;">Rs. ${Number(appTot || 0).toLocaleString()}</td><td></td></tr></tfoot>
    </table>
    <div style="padding:10px; border:1px solid #e2e8f0; border-radius:6px;"><strong>Description / Notes:</strong> ${escapeHtml(bill.description || '—')}</div>
  `;
  await window.html2pdf().set({
    margin: 10,
    filename: `Bill_${String(bill.billNumber || bill.id).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
    image: { type: 'jpeg', quality: 0.97 },
    html2canvas: { scale: 2 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  }).from(container).save();
}

let currentAdminBillPartition = 'ALL'; // ALL | SITE | OTHER_EXPENSES
let currentAdminCrossCheckResult = null;
let currentAdminCrossCheckFilter = 'ALL'; // ALL | ADJUSTED | NOT_ADJUSTED (for Bills Table)
let currentAdminCrossCheckTab = 'DEBITS'; // DEBITS | CREDITS
let currentAdminCrossCheckStatusFilter = 'ALL'; // ALL | ADJUSTED | NOT_ADJUSTED (inside active tab)
let currentAdminCrossCheckSearch = '';

function switchAdminCrossCheckMode(mode) {
  const stmtBox = document.getElementById('admin-cc-stmt-box');
  const shotBox = document.getElementById('admin-cc-shot-box');
  const btnStmt = document.getElementById('btn-cc-mode-stmt');
  const btnShot = document.getElementById('btn-cc-mode-shot');
  const isShot = mode === 'SCREENSHOT';

  if (stmtBox) stmtBox.classList.toggle('hidden', isShot);
  if (shotBox) shotBox.classList.toggle('hidden', !isShot);
  if (btnStmt) {
    btnStmt.style.background = !isShot ? 'rgba(16,185,129,0.25)' : 'rgba(15,23,42,0.8)';
    btnStmt.style.borderColor = !isShot ? '#10b981' : 'rgba(148,163,184,0.35)';
    btnStmt.style.color = !isShot ? '#fff' : '#cbd5e1';
  }
  if (btnShot) {
    btnShot.style.background = isShot ? 'rgba(16,185,129,0.25)' : 'rgba(15,23,42,0.8)';
    btnShot.style.borderColor = isShot ? '#10b981' : 'rgba(148,163,184,0.35)';
    btnShot.style.color = isShot ? '#fff' : '#cbd5e1';
  }
  const dateInp = document.getElementById('admin-cc-shot-date');
  if (isShot && dateInp && !dateInp.value) {
    dateInp.value = typeof getLocalDateString === 'function' ? getLocalDateString() : new Date().toISOString().slice(0, 10);
  }
}
window.switchAdminCrossCheckMode = switchAdminCrossCheckMode;

function handleAdminScreenshotPreview(event) {
  const file = event?.target?.files?.[0];
  const wrap = document.getElementById('admin-cc-shot-preview-wrap');
  const img = document.getElementById('admin-cc-shot-preview-img');
  if (!file || !wrap || !img) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    img.src = e.target.result;
    wrap.classList.remove('hidden');
  };
  reader.readAsDataURL(file);
}
window.handleAdminScreenshotPreview = handleAdminScreenshotPreview;

function setAdminCrossCheckBillFilter(filter) {
  currentAdminCrossCheckFilter = filter || 'ALL';
  renderAdminBillsTable();
}
window.setAdminCrossCheckBillFilter = setAdminCrossCheckBillFilter;

function switchAdminCrossCheckTab(tab) {
  currentAdminCrossCheckTab = tab === 'CREDITS' ? 'CREDITS' : 'DEBITS';
  currentAdminCrossCheckStatusFilter = 'ALL';
  currentAdminCrossCheckSearch = '';
  if (currentAdminCrossCheckResult) {
    renderAdminCrossCheckResults(currentAdminCrossCheckResult);
  }
}
window.switchAdminCrossCheckTab = switchAdminCrossCheckTab;

function setAdminCrossCheckStatusFilter(status) {
  currentAdminCrossCheckStatusFilter = status || 'ALL';
  if (currentAdminCrossCheckResult) {
    renderAdminCrossCheckResults(currentAdminCrossCheckResult);
  }
}
window.setAdminCrossCheckStatusFilter = setAdminCrossCheckStatusFilter;

function setAdminCrossCheckSearch(val) {
  currentAdminCrossCheckSearch = String(val || '');
  if (currentAdminCrossCheckResult) {
    renderAdminCrossCheckResults(currentAdminCrossCheckResult, { preserveSearchFocus: true });
  }
}
window.setAdminCrossCheckSearch = setAdminCrossCheckSearch;

function clearAdminCrossCheck() {
  currentAdminCrossCheckResult = null;
  currentAdminCrossCheckFilter = 'ALL';
  currentAdminCrossCheckTab = 'DEBITS';
  currentAdminCrossCheckStatusFilter = 'ALL';
  currentAdminCrossCheckSearch = '';
  const wrap = document.getElementById('admin-cc-results-wrap');
  const msg = document.getElementById('admin-cc-status-msg');
  if (wrap) wrap.classList.add('hidden');
  if (msg) msg.classList.add('hidden');
  renderAdminBillsTable();
}
window.clearAdminCrossCheck = clearAdminCrossCheck;

function fmtCcPkr(n) {
  return 'Rs. ' + Math.round((Number(n) || 0) * 100 / 100).toLocaleString();
}

function getCcReportSlug(res) {
  const period = String(res?.period || new Date().toISOString().slice(0, 10))
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return period || new Date().toISOString().slice(0, 10);
}

function renderAdminCrossCheckResults(res, opts = {}) {
  const wrap = document.getElementById('admin-cc-results-wrap');
  const periodEl = document.getElementById('admin-cc-period-badge');
  const paneEl = document.getElementById('admin-cc-active-pane');
  const debBtn = document.getElementById('btn-cc-tab-debits');
  const credBtn = document.getElementById('btn-cc-tab-credits');
  const debMeta = document.getElementById('cc-tab-debits-meta');
  const credMeta = document.getElementById('cc-tab-credits-meta');
  if (!wrap || !paneEl || !res) return;

  const s = res.summary || {};
  if (periodEl) {
    periodEl.innerHTML = `📅 Statement Period: <strong>${escapeHtml(res.period || '—')}</strong> • File: <strong>${escapeHtml(res.fileName || 'Statement')}</strong> • Tolerance: <strong>±${Number(res.dateToleranceDays || 0)}d</strong> • Total Txns: <strong>${Number(res.totalTransactions || 0)}</strong>`;
  }

  if (debMeta) {
    debMeta.innerHTML = `Total: <strong>${s.debitCount || 0} txns (${fmtCcPkr(s.totalDebitAmount)})</strong> • Settled in Bill Mgmt: <strong style="color:#4ade80;">${s.adjustedDebitCount || 0} (${fmtCcPkr(s.adjustedDebitAmount)} • ${s.debitSettlementPercent || 0}%)</strong> • Unsettled: <strong style="color:#fca5a5;">${s.unadjustedDebitCount || 0} (${fmtCcPkr(s.unadjustedDebitAmount)})</strong>`;
  }
  if (credMeta) {
    credMeta.innerHTML = `Total: <strong>${s.creditCount || 0} txns (${fmtCcPkr(s.totalCreditAmount)})</strong> • Settled in Complaint App: <strong style="color:#4ade80;">${s.adjustedCreditCount || 0} (${fmtCcPkr(s.adjustedCreditAmount)} • ${s.creditSettlementPercent || 0}%)</strong> • Unsettled: <strong style="color:#fca5a5;">${s.unadjustedCreditCount || 0} (${fmtCcPkr(s.unadjustedCreditAmount)})</strong>`;
  }

  const isDebits = currentAdminCrossCheckTab === 'DEBITS';
  if (debBtn) {
    debBtn.style.background = isDebits ? 'rgba(56,189,248,0.22)' : 'rgba(15,23,42,0.8)';
    debBtn.style.border = isDebits ? '2px solid #38bdf8' : '1px solid rgba(56,189,248,0.35)';
    debBtn.style.color = isDebits ? '#fff' : '#cbd5e1';
  }
  if (credBtn) {
    credBtn.style.background = !isDebits ? 'rgba(16,185,129,0.22)' : 'rgba(15,23,42,0.8)';
    credBtn.style.border = !isDebits ? '2px solid #10b981' : '1px solid rgba(16,185,129,0.35)';
    credBtn.style.color = !isDebits ? '#fff' : '#cbd5e1';
  }

  const q = currentAdminCrossCheckSearch.trim().toLowerCase();
  const statusFilter = currentAdminCrossCheckStatusFilter;

  let html = '';

  if (isDebits) {
    const allDebits = Array.isArray(res.debitResults) ? res.debitResults : [];
    const settledBills = Array.isArray(res.settledBillsBreakdown) ? res.settledBillsBreakdown : [];
    const unsettledBills = Array.isArray(res.unadjustedBills) ? res.unadjustedBills : [];

    const filteredDebits = allDebits.filter((d) => {
      if (statusFilter === 'ADJUSTED' && d.status !== 'ADJUSTED') return false;
      if (statusFilter === 'NOT_ADJUSTED' && d.status !== 'NOT_ADJUSTED') return false;
      if (q) {
        const hay = `${d.date} ${d.description} ${d.amount} ${d.settledAgainstSummary || ''} ${d.reason || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    html += `
      <!-- DEBITS SUMMARY KPIs -->
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:0.55rem;">
        <div style="padding:0.65rem 0.8rem; border-radius:9px; background:rgba(30,41,59,0.9); border:1px solid rgba(56,189,248,0.35);">
          <div style="font-size:0.7rem; color:#94a3b8; font-weight:700; text-transform:uppercase;">Total Statement Debits (Paid Out)</div>
          <div style="font-size:1.08rem; font-weight:900; color:#38bdf8; margin-top:2px;">${fmtCcPkr(s.totalDebitAmount)}</div>
          <div style="font-size:0.72rem; color:#cbd5e1;">${s.debitCount || 0} transaction(s)</div>
        </div>
        <div style="padding:0.65rem 0.8rem; border-radius:9px; background:rgba(16,185,129,0.14); border:1px solid rgba(34,197,94,0.45);">
          <div style="font-size:0.7rem; color:#86efac; font-weight:700; text-transform:uppercase;">✅ Settled in Bill Management</div>
          <div style="font-size:1.08rem; font-weight:900; color:#4ade80; margin-top:2px;">${fmtCcPkr(s.adjustedDebitAmount)}</div>
          <div style="font-size:0.72rem; color:#bbf7d0;">${s.adjustedDebitCount || 0} txns (${s.debitSettlementPercent || 0}%) • ${s.adjustedBillsCount || 0} Bill(s)</div>
        </div>
        <div style="padding:0.65rem 0.8rem; border-radius:9px; background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.45);">
          <div style="font-size:0.7rem; color:#fca5a5; font-weight:700; text-transform:uppercase;">❌ Not Settled (Debits)</div>
          <div style="font-size:1.08rem; font-weight:900; color:#f87171; margin-top:2px;">${fmtCcPkr(s.unadjustedDebitAmount)}</div>
          <div style="font-size:0.72rem; color:#fecaca;">${s.unadjustedDebitCount || 0} debit transaction(s)</div>
        </div>
        <div style="padding:0.65rem 0.8rem; border-radius:9px; background:rgba(245,158,11,0.14); border:1px solid rgba(245,158,11,0.45);">
          <div style="font-size:0.7rem; color:#fde68a; font-weight:700; text-transform:uppercase;">🧾 Unsettled Bills in Period</div>
          <div style="font-size:1.08rem; font-weight:900; color:#fbbf24; margin-top:2px;">${fmtCcPkr(s.unadjustedBillsInPeriodAmount)}</div>
          <div style="font-size:0.72rem; color:#fef3c7;">${s.unadjustedBillsInPeriodCount || 0} Bill Management entr${(s.unadjustedBillsInPeriodCount || 0) === 1 ? 'y' : 'ies'}</div>
        </div>
      </div>

      <!-- DEBITS FILTER + SEPARATE DOWNLOAD BAR -->
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.55rem; padding:0.55rem 0.75rem; border-radius:9px; background:rgba(15,23,42,0.75); border:1px solid rgba(56,189,248,0.28);">
        <div style="display:flex; gap:0.4rem; flex-wrap:wrap; align-items:center;">
          <button type="button" onclick="setAdminCrossCheckStatusFilter('ALL')" style="padding:0.32rem 0.65rem; border-radius:6px; font-size:0.74rem; font-weight:700; cursor:pointer; background:${statusFilter === 'ALL' ? 'rgba(56,189,248,0.3)' : 'rgba(15,23,42,0.9)'}; border:1px solid #38bdf8; color:#fff;">All Debits (${allDebits.length})</button>
          <button type="button" onclick="setAdminCrossCheckStatusFilter('ADJUSTED')" style="padding:0.32rem 0.65rem; border-radius:6px; font-size:0.74rem; font-weight:700; cursor:pointer; background:${statusFilter === 'ADJUSTED' ? 'rgba(16,185,129,0.35)' : 'rgba(15,23,42,0.9)'}; border:1px solid #22c55e; color:#86efac;">✅ Settled (${s.adjustedDebitCount || 0})</button>
          <button type="button" onclick="setAdminCrossCheckStatusFilter('NOT_ADJUSTED')" style="padding:0.32rem 0.65rem; border-radius:6px; font-size:0.74rem; font-weight:700; cursor:pointer; background:${statusFilter === 'NOT_ADJUSTED' ? 'rgba(239,68,68,0.35)' : 'rgba(15,23,42,0.9)'}; border:1px solid #ef4444; color:#fca5a5;">❌ Not Settled (${s.unadjustedDebitCount || 0})</button>
          <input id="admin-cc-search-input" type="text" value="${escapeHtml(currentAdminCrossCheckSearch)}" oninput="setAdminCrossCheckSearch(this.value)" placeholder="Search employee, bill #, site, narration..." style="padding:0.32rem 0.65rem; border-radius:6px; border:1px solid rgba(255,255,255,0.18); background:rgba(0,0,0,0.35); color:#fff; font-size:0.76rem; min-width:210px;">
        </div>
        <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
          <button type="button" onclick="downloadAdminCrossCheckExcel('DEBITS')" style="padding:0.42rem 0.85rem; border-radius:7px; border:none; background:#10b981; color:#0f172a; font-weight:800; font-size:0.77rem; cursor:pointer;">📊 Download Debits Excel (.xlsx)</button>
          <button type="button" onclick="downloadAdminCrossCheckPdf('DEBITS')" style="padding:0.42rem 0.85rem; border-radius:7px; border:1px solid #38bdf8; background:rgba(56,189,248,0.2); color:#e0f2fe; font-weight:800; font-size:0.77rem; cursor:pointer;">📄 Download Debits PDF</button>
        </div>
      </div>

      <!-- TABLE 1: STATEMENT DEBITS VS BILL MANAGEMENT -->
      <div>
        <div style="font-size:0.8rem; font-weight:800; color:#38bdf8; margin-bottom:5px;">1. Statement Debits (Paid Out) vs Bill Management (${filteredDebits.length} of ${allDebits.length})</div>
        <div style="max-height:340px; overflow:auto; border:1px solid rgba(255,255,255,0.08); border-radius:8px;">
          <table class="data-table" style="width:100%; font-size:0.75rem;">
            <thead>
              <tr>
                <th>#</th>
                <th>Date</th>
                <th>Bank Description / Narration</th>
                <th style="text-align:right;">Debit (PKR)</th>
                <th>Status</th>
                <th>Settled Against (Bill Management — Kis Kis K Against Howa)</th>
              </tr>
            </thead>
            <tbody>
              ${filteredDebits.length === 0
                ? '<tr><td colspan="6" style="text-align:center; padding:1rem; color:#94a3b8;">No debit transactions match this filter.</td></tr>'
                : filteredDebits.map((d) => {
                    const ok = d.status === 'ADJUSTED';
                    const billsHtml = ok && Array.isArray(d.matchedBills) && d.matchedBills.length > 0
                      ? `<div style="display:grid; gap:4px;">${d.matchedBills.map((m) => `
                          <div style="padding:4px 7px; border-radius:6px; background:rgba(16,185,129,0.16); border:1px solid rgba(34,197,94,0.35);">
                            <strong style="color:#6ee7b7;">${escapeHtml(m.billNumber)}</strong> •
                            <strong style="color:#fff;">${escapeHtml(m.employeeName)}</strong> •
                            <span style="color:#bae6fd;">${escapeHtml(m.siteName)}</span>
                            ${m.ticketSerialNo ? ` • <span style="color:#fde68a;">TKT #${escapeHtml(m.ticketSerialNo)}</span>` : ''}
                            <span style="color:#cbd5e1;"> (${m.billCategory === 'OTHER_EXPENSES' ? 'Other Expenses' : 'Site'})</span>
                            — <strong style="color:#4ade80;">${fmtCcPkr(m.matchedAmount)}</strong>
                            <div style="font-size:0.69rem; color:#94a3b8;">Bill Date: ${escapeHtml(m.date)} • Status: ${escapeHtml(m.status)}${m.description ? ` • ${escapeHtml(m.description.slice(0, 70))}` : ''}</div>
                          </div>
                        `).join('')}</div>`
                      : `<span style="color:#fca5a5;">${escapeHtml(d.reason || 'Not settled in Bill Management')}</span>`;
                    return `<tr style="background:${ok ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.07)'};">
                      <td>${d.index}</td>
                      <td style="white-space:nowrap;">${escapeHtml(d.date)}</td>
                      <td style="max-width:260px;">${escapeHtml(d.description || '')}</td>
                      <td style="text-align:right; font-weight:800; white-space:nowrap; color:${ok ? '#4ade80' : '#f87171'};">${fmtCcPkr(d.amount)}</td>
                      <td style="white-space:nowrap;"><span style="padding:2px 7px; border-radius:999px; font-weight:800; background:${ok ? 'rgba(16,185,129,0.25)' : 'rgba(239,68,68,0.25)'}; color:${ok ? '#4ade80' : '#fca5a5'};">${ok ? '✅ SETTLED' : '❌ NOT SETTLED'}</span></td>
                      <td>${billsHtml}</td>
                    </tr>`;
                  }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- TABLE 2: SETTLED BILLS BREAKDOWN (KIS KIS K AGAINST HOWA) -->
      ${settledBills.length > 0 ? `
        <div>
          <div style="font-size:0.8rem; font-weight:800; color:#4ade80; margin-bottom:5px;">2. Bill Management Settlement Breakdown — Kis Kis K Against Settle Howa (${settledBills.length} Bill(s) • ${fmtCcPkr(s.adjustedBillsTotalAmount)})</div>
          <div style="max-height:260px; overflow:auto; border:1px solid rgba(34,197,94,0.28); border-radius:8px;">
            <table class="data-table" style="width:100%; font-size:0.74rem;">
              <thead>
                <tr>
                  <th>Bill #</th>
                  <th>Bill Date</th>
                  <th>Employee</th>
                  <th>Site / Branch</th>
                  <th>Category</th>
                  <th>Ticket #</th>
                  <th style="text-align:right;">Settled Amt</th>
                  <th>Bank Debit Date &amp; Narration</th>
                </tr>
              </thead>
              <tbody>
                ${settledBills.map((b) => `
                  <tr style="background:rgba(16,185,129,0.07);">
                    <td><strong style="color:#6ee7b7;">${escapeHtml(b.billNumber)}</strong></td>
                    <td style="white-space:nowrap;">${escapeHtml(b.date)}</td>
                    <td><strong>${escapeHtml(b.employeeName)}</strong></td>
                    <td>${escapeHtml(b.siteName)}</td>
                    <td>${b.billCategory === 'OTHER_EXPENSES' ? 'Other Expenses' : 'Site'}</td>
                    <td>${b.ticketSerialNo ? `TKT #${escapeHtml(b.ticketSerialNo)}` : '—'}</td>
                    <td style="text-align:right; font-weight:800; color:#4ade80; white-space:nowrap;">${fmtCcPkr(b.matchedAmount)}</td>
                    <td style="font-size:0.71rem; color:#cbd5e1;"><strong>${escapeHtml(b.txDate)}</strong> (${fmtCcPkr(b.txAmount)}) — ${escapeHtml((b.txDescription || '').slice(0, 65))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      ${unsettledBills.length > 0 ? `
        <details style="border:1px solid rgba(245,158,11,0.35); border-radius:8px; padding:0.55rem 0.75rem; background:rgba(245,158,11,0.07);">
          <summary style="cursor:pointer; font-size:0.78rem; font-weight:800; color:#fde68a;">⚠️ Unsettled Bills in Statement Period (${unsettledBills.length} bills • ${fmtCcPkr(s.unadjustedBillsInPeriodAmount)}) — Click to view</summary>
          <div style="max-height:220px; overflow:auto; margin-top:0.5rem;">
            <table class="data-table" style="width:100%; font-size:0.73rem;">
              <thead><tr><th>Bill #</th><th>Date</th><th>Employee</th><th>Site / Branch</th><th>Ticket #</th><th style="text-align:right;">Claimed (PKR)</th><th>Status</th></tr></thead>
              <tbody>
                ${unsettledBills.map((b) => `
                  <tr>
                    <td><strong>${escapeHtml(b.billNumber)}</strong></td>
                    <td style="white-space:nowrap;">${escapeHtml(b.date)}</td>
                    <td>${escapeHtml(b.employeeName)}</td>
                    <td>${escapeHtml(b.siteName)}</td>
                    <td>${b.ticketSerialNo ? `TKT #${escapeHtml(b.ticketSerialNo)}` : '—'}</td>
                    <td style="text-align:right; font-weight:700; color:#fbbf24;">${fmtCcPkr(b.amount)}</td>
                    <td>${escapeHtml(b.status)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </details>
      ` : ''}
    `;
  } else {
    // CREDITS TAB (Payments Received -> Complaint App)
    const allCredits = Array.isArray(res.creditResults) ? res.creditResults : [];
    const settledPayments = Array.isArray(res.settledPaymentsBreakdown) ? res.settledPaymentsBreakdown : [];
    const unmatchedPayments = Array.isArray(res.unmatchedComplaintPayments) ? res.unmatchedComplaintPayments : [];

    const filteredCredits = allCredits.filter((c) => {
      if (statusFilter === 'ADJUSTED' && c.status !== 'ADJUSTED') return false;
      if (statusFilter === 'NOT_ADJUSTED' && c.status !== 'NOT_ADJUSTED') return false;
      if (q) {
        const hay = `${c.date} ${c.description} ${c.amount} ${c.settledAgainstSummary || ''} ${c.reason || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    html += `
      ${s.complaintSyncWarning ? `
        <div style="padding:0.55rem 0.8rem; border-radius:8px; background:rgba(245,158,11,0.18); border:1px solid #f59e0b; color:#fde68a; font-size:0.78rem; font-weight:700;">
          ⚠️ Complaint App Sync Warning: ${escapeHtml(s.complaintSyncWarning)}
        </div>
      ` : ''}

      <!-- CREDITS SUMMARY KPIs -->
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:0.55rem;">
        <div style="padding:0.65rem 0.8rem; border-radius:9px; background:rgba(30,41,59,0.9); border:1px solid rgba(16,185,129,0.4);">
          <div style="font-size:0.7rem; color:#94a3b8; font-weight:700; text-transform:uppercase;">Total Statement Credits (Payments In)</div>
          <div style="font-size:1.08rem; font-weight:900; color:#34d399; margin-top:2px;">${fmtCcPkr(s.totalCreditAmount)}</div>
          <div style="font-size:0.72rem; color:#cbd5e1;">${s.creditCount || 0} incoming transaction(s)</div>
        </div>
        <div style="padding:0.65rem 0.8rem; border-radius:9px; background:rgba(16,185,129,0.14); border:1px solid rgba(34,197,94,0.45);">
          <div style="font-size:0.7rem; color:#86efac; font-weight:700; text-transform:uppercase;">✅ Settled in Complaint App Payments</div>
          <div style="font-size:1.08rem; font-weight:900; color:#4ade80; margin-top:2px;">${fmtCcPkr(s.adjustedCreditAmount)}</div>
          <div style="font-size:0.72rem; color:#bbf7d0;">${s.adjustedCreditCount || 0} txns (${s.creditSettlementPercent || 0}%) • ${s.matchedComplaintPaymentsCount || 0} Payment(s)</div>
        </div>
        <div style="padding:0.65rem 0.8rem; border-radius:9px; background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.45);">
          <div style="font-size:0.7rem; color:#fca5a5; font-weight:700; text-transform:uppercase;">❌ Not Settled (Credits)</div>
          <div style="font-size:1.08rem; font-weight:900; color:#f87171; margin-top:2px;">${fmtCcPkr(s.unadjustedCreditAmount)}</div>
          <div style="font-size:0.72rem; color:#fecaca;">${s.unadjustedCreditCount || 0} credit transaction(s)</div>
        </div>
        <div style="padding:0.65rem 0.8rem; border-radius:9px; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.35);">
          <div style="font-size:0.7rem; color:#7dd3fc; font-weight:700; text-transform:uppercase;">📋 Complaint App Payments Checked</div>
          <div style="font-size:1.08rem; font-weight:900; color:#38bdf8; margin-top:2px;">${s.complaintPaymentsChecked || 0} Checked</div>
          <div style="font-size:0.72rem; color:#bae6fd;">${s.unmatchedComplaintPaymentsCount || 0} unmatched (${fmtCcPkr(s.unmatchedComplaintPaymentsAmount)})</div>
        </div>
      </div>

      <!-- CREDITS FILTER + SEPARATE DOWNLOAD BAR -->
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.55rem; padding:0.55rem 0.75rem; border-radius:9px; background:rgba(15,23,42,0.75); border:1px solid rgba(16,185,129,0.3);">
        <div style="display:flex; gap:0.4rem; flex-wrap:wrap; align-items:center;">
          <button type="button" onclick="setAdminCrossCheckStatusFilter('ALL')" style="padding:0.32rem 0.65rem; border-radius:6px; font-size:0.74rem; font-weight:700; cursor:pointer; background:${statusFilter === 'ALL' ? 'rgba(16,185,129,0.3)' : 'rgba(15,23,42,0.9)'}; border:1px solid #10b981; color:#fff;">All Credits (${allCredits.length})</button>
          <button type="button" onclick="setAdminCrossCheckStatusFilter('ADJUSTED')" style="padding:0.32rem 0.65rem; border-radius:6px; font-size:0.74rem; font-weight:700; cursor:pointer; background:${statusFilter === 'ADJUSTED' ? 'rgba(16,185,129,0.35)' : 'rgba(15,23,42,0.9)'}; border:1px solid #22c55e; color:#86efac;">✅ Settled (${s.adjustedCreditCount || 0})</button>
          <button type="button" onclick="setAdminCrossCheckStatusFilter('NOT_ADJUSTED')" style="padding:0.32rem 0.65rem; border-radius:6px; font-size:0.74rem; font-weight:700; cursor:pointer; background:${statusFilter === 'NOT_ADJUSTED' ? 'rgba(239,68,68,0.35)' : 'rgba(15,23,42,0.9)'}; border:1px solid #ef4444; color:#fca5a5;">❌ Not Settled (${s.unadjustedCreditCount || 0})</button>
          <input id="admin-cc-search-input" type="text" value="${escapeHtml(currentAdminCrossCheckSearch)}" oninput="setAdminCrossCheckSearch(this.value)" placeholder="Search client, branch, ticket #, narration..." style="padding:0.32rem 0.65rem; border-radius:6px; border:1px solid rgba(255,255,255,0.18); background:rgba(0,0,0,0.35); color:#fff; font-size:0.76rem; min-width:210px;">
        </div>
        <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
          <button type="button" onclick="downloadAdminCrossCheckExcel('CREDITS')" style="padding:0.42rem 0.85rem; border-radius:7px; border:none; background:#10b981; color:#0f172a; font-weight:800; font-size:0.77rem; cursor:pointer;">📊 Download Credits Excel (.xlsx)</button>
          <button type="button" onclick="downloadAdminCrossCheckPdf('CREDITS')" style="padding:0.42rem 0.85rem; border-radius:7px; border:1px solid #34d399; background:rgba(16,185,129,0.2); color:#d1fae5; font-weight:800; font-size:0.77rem; cursor:pointer;">📄 Download Credits PDF</button>
        </div>
      </div>

      <!-- TABLE 1: STATEMENT CREDITS VS COMPLAINT APP PAYMENTS -->
      <div>
        <div style="font-size:0.8rem; font-weight:800; color:#34d399; margin-bottom:5px;">1. Statement Credits (Payments In) vs Complaint App Payment Received (${filteredCredits.length} of ${allCredits.length})</div>
        <div style="max-height:340px; overflow:auto; border:1px solid rgba(255,255,255,0.08); border-radius:8px;">
          <table class="data-table" style="width:100%; font-size:0.75rem;">
            <thead>
              <tr>
                <th>#</th>
                <th>Date</th>
                <th>Bank Description / Narration</th>
                <th style="text-align:right;">Credit (PKR)</th>
                <th>Status</th>
                <th>Payment Received Against (Complaint App — Kis Kis K Against Aye Hai)</th>
              </tr>
            </thead>
            <tbody>
              ${filteredCredits.length === 0
                ? '<tr><td colspan="6" style="text-align:center; padding:1rem; color:#94a3b8;">No credit transactions match this filter.</td></tr>'
                : filteredCredits.map((c) => {
                    const ok = c.status === 'ADJUSTED';
                    const paysHtml = ok && Array.isArray(c.matchedPayments) && c.matchedPayments.length > 0
                      ? `<div style="display:grid; gap:4px;">${c.matchedPayments.map((p) => `
                          <div style="padding:4px 7px; border-radius:6px; background:rgba(16,185,129,0.16); border:1px solid rgba(34,197,94,0.35);">
                            ${p.ticketSerialNo ? `<strong style="color:#fde68a;">TKT #${escapeHtml(p.ticketSerialNo)}</strong> • ` : ''}
                            <strong style="color:#fff;">${escapeHtml(p.clientName)}</strong>
                            ${p.branchName ? ` — <span style="color:#bae6fd;">${escapeHtml(p.branchName)}</span>` : ''}
                            ${p.workNature ? ` <span style="color:#c4b5fd;">[${escapeHtml(p.workNature)}]</span>` : ''}
                            — <strong style="color:#4ade80;">${fmtCcPkr(p.matchedAmount)}</strong>
                            ${p.taxDeducted > 0 ? ` <span style="color:#fbbf24;">(Tax: ${fmtCcPkr(p.taxDeducted)})</span>` : ''}
                            <div style="font-size:0.69rem; color:#94a3b8;">Payment #${p.id} • Date: ${escapeHtml(p.date)} • Logged by: ${escapeHtml(p.loggedBy)}${p.ticketSubject ? ` • ${escapeHtml(p.ticketSubject.slice(0, 65))}` : ''}</div>
                          </div>
                        `).join('')}</div>`
                      : `<span style="color:#fca5a5;">${escapeHtml(c.reason || 'Not settled in Complaint App')}</span>`;
                    return `<tr style="background:${ok ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.07)'};">
                      <td>${c.index}</td>
                      <td style="white-space:nowrap;">${escapeHtml(c.date)}</td>
                      <td style="max-width:260px;">${escapeHtml(c.description || '')}</td>
                      <td style="text-align:right; font-weight:800; white-space:nowrap; color:${ok ? '#4ade80' : '#f87171'};">${fmtCcPkr(c.amount)}</td>
                      <td style="white-space:nowrap;"><span style="padding:2px 7px; border-radius:999px; font-weight:800; background:${ok ? 'rgba(16,185,129,0.25)' : 'rgba(239,68,68,0.25)'}; color:${ok ? '#4ade80' : '#fca5a5'};">${ok ? '✅ SETTLED' : '❌ NOT SETTLED'}</span></td>
                      <td>${paysHtml}</td>
                    </tr>`;
                  }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- TABLE 2: SETTLED COMPLAINT PAYMENTS BREAKDOWN (KIS KIS K AGAINST YE PAYMENT AYE HAI) -->
      ${settledPayments.length > 0 ? `
        <div>
          <div style="font-size:0.8rem; font-weight:800; color:#4ade80; margin-bottom:5px;">2. Complaint App Payments Breakdown — Kis Kis K Against Ye Payment Aye Hai (${settledPayments.length} Payment(s) • ${fmtCcPkr(s.matchedComplaintPaymentsAmount)})</div>
          <div style="max-height:260px; overflow:auto; border:1px solid rgba(34,197,94,0.28); border-radius:8px;">
            <table class="data-table" style="width:100%; font-size:0.74rem;">
              <thead>
                <tr>
                  <th>Ticket #</th>
                  <th>Client / Bank</th>
                  <th>Branch / Site</th>
                  <th>Work Nature</th>
                  <th>Complaint Subject</th>
                  <th>Logged By</th>
                  <th>Payment Date</th>
                  <th style="text-align:right;">Amount</th>
                  <th>Bank Credit Date &amp; Narration</th>
                </tr>
              </thead>
              <tbody>
                ${settledPayments.map((p) => `
                  <tr style="background:rgba(16,185,129,0.07);">
                    <td><strong style="color:#fde68a;">${p.ticketSerialNo ? `TKT #${escapeHtml(p.ticketSerialNo)}` : `#${p.id}`}</strong></td>
                    <td><strong>${escapeHtml(p.clientName)}</strong></td>
                    <td>${escapeHtml(p.branchName || '—')}</td>
                    <td>${escapeHtml(p.workNature || '—')}</td>
                    <td style="max-width:190px;">${escapeHtml((p.ticketSubject || p.notes || '—').slice(0, 65))}</td>
                    <td>${escapeHtml(p.loggedBy)}</td>
                    <td style="white-space:nowrap;">${escapeHtml(p.date)}</td>
                    <td style="text-align:right; font-weight:800; color:#4ade80; white-space:nowrap;">${fmtCcPkr(p.matchedAmount)}${p.taxDeducted > 0 ? `<div style="font-size:0.66rem; color:#fbbf24;">Tax: ${fmtCcPkr(p.taxDeducted)}</div>` : ''}</td>
                    <td style="font-size:0.71rem; color:#cbd5e1;"><strong>${escapeHtml(p.txDate)}</strong> (${fmtCcPkr(p.txAmount)}) — ${escapeHtml((p.txDescription || '').slice(0, 60))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      ${unmatchedPayments.length > 0 ? `
        <details style="border:1px solid rgba(56,189,248,0.35); border-radius:8px; padding:0.55rem 0.75rem; background:rgba(56,189,248,0.06);">
          <summary style="cursor:pointer; font-size:0.78rem; font-weight:800; color:#7dd3fc;">ℹ️ Unmatched Complaint App Payments in Statement Period (${unmatchedPayments.length} payment(s) • ${fmtCcPkr(s.unmatchedComplaintPaymentsAmount)}) — Click to view</summary>
          <div style="max-height:220px; overflow:auto; margin-top:0.5rem;">
            <table class="data-table" style="width:100%; font-size:0.73rem;">
              <thead><tr><th>Payment #</th><th>Ticket #</th><th>Client / Bank</th><th>Branch / Site</th><th>Logged By</th><th>Date</th><th style="text-align:right;">Amount (PKR)</th></tr></thead>
              <tbody>
                ${unmatchedPayments.map((p) => `
                  <tr>
                    <td>#${p.id}</td>
                    <td>${p.ticketSerialNo ? `TKT #${escapeHtml(p.ticketSerialNo)}` : '—'}</td>
                    <td><strong>${escapeHtml(p.clientName)}</strong></td>
                    <td>${escapeHtml(p.branchName || '—')}</td>
                    <td>${escapeHtml(p.loggedBy)}</td>
                    <td style="white-space:nowrap;">${escapeHtml(p.date)}</td>
                    <td style="text-align:right; font-weight:700; color:#38bdf8;">${fmtCcPkr(p.amount)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </details>
      ` : ''}
    `;
  }

  paneEl.innerHTML = html;
  wrap.classList.remove('hidden');

  if (opts.preserveSearchFocus) {
    const inp = document.getElementById('admin-cc-search-input');
    if (inp) {
      inp.focus();
      const len = inp.value.length;
      inp.setSelectionRange(len, len);
    }
  }
}

async function downloadAdminCrossCheckExcel(side) {
  const res = currentAdminCrossCheckResult;
  if (!res) {
    showToast('Pehle bank statement cross-check run karein.', 'warning');
    return;
  }
  const isDebits = side !== 'CREDITS';
  const s = res.summary || {};
  const slug = getCcReportSlug(res);

  if (!window.ExcelJS) {
    // CSV fallback if ExcelJS CDN unavailable
    const escCsv = (v) => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`;
    const rows = isDebits
      ? [
          ['Sr#', 'Date', 'Bank Description', 'Debit (PKR)', 'Status', 'Settled (PKR)', 'Unsettled (PKR)', 'Settled Against (Bill Management)'],
          ...(res.debitResults || []).map((d) => [d.index, d.date, d.description, d.amount, d.status === 'ADJUSTED' ? 'SETTLED' : 'NOT SETTLED', d.settledAmount || 0, d.unsettledAmount || 0, d.settledAgainstSummary || d.reason || '']),
        ]
      : [
          ['Sr#', 'Date', 'Bank Description', 'Credit (PKR)', 'Status', 'Settled (PKR)', 'Unsettled (PKR)', 'Payment Received Against (Complaint App)'],
          ...(res.creditResults || []).map((c) => [c.index, c.date, c.description, c.amount, c.status === 'ADJUSTED' ? 'SETTLED' : 'NOT SETTLED', c.settledAmount || 0, c.unsettledAmount || 0, c.settledAgainstSummary || c.reason || '']),
        ];
    const blob = new Blob(['\uFEFF' + rows.map((r) => r.map(escCsv).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isDebits ? `Debits_Bill_Management_${slug}.csv` : `Credits_Complaint_Payments_${slug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return;
  }

  try {
    const wb = new window.ExcelJS.Workbook();
    wb.creator = 'Fast Engineering Solutions';
    wb.created = new Date();

    const styleHeader = (row, argb = 'FF0F172A') => {
      row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10.5 };
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
      row.alignment = { vertical: 'middle', wrapText: true };
      row.height = 24;
    };
    const styleTotal = (row) => {
      row.font = { bold: true, color: { argb: 'FF0F172A' }, size: 10.5 };
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    };
    const styleStatusCell = (cell, ok) => {
      cell.font = { bold: true, color: { argb: ok ? 'FF166534' : 'FF991B1B' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ok ? 'FFDCFCE7' : 'FFFEE2E2' } };
    };

    if (isDebits) {
      const debits = res.debitResults || [];
      const settledBills = res.settledBillsBreakdown || [];
      const unsettledDebits = debits.filter((d) => d.status !== 'ADJUSTED');
      const unsettledBills = res.unadjustedBills || [];

      // Sheet 1: Summary
      const wsSum = wb.addWorksheet('Debits_Summary');
      wsSum.addRow(['FAST ENGINEERING SOLUTIONS — BANK DEBITS (PAID OUT) & BILL MANAGEMENT SETTLEMENT']);
      wsSum.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
      wsSum.addRow(['Statement File', res.fileName || 'Bank Statement', 'Statement Period', res.period || '—']);
      wsSum.addRow(['Generated At', new Date().toLocaleString(), 'Date Tolerance', `±${res.dateToleranceDays || 0} days`]);
      wsSum.addRow([]);
      wsSum.addRow(['Metric', 'Count', 'Amount (PKR)', 'Notes']);
      styleHeader(wsSum.getRow(5), 'FF0369A1');
      wsSum.addRow(['Total Statement Debits (Paid Out)', s.debitCount || 0, s.totalDebitAmount || 0, 'All outgoing bank debit entries in uploaded statement']);
      const rSet = wsSum.addRow(['Settled in Bill Management', s.adjustedDebitCount || 0, s.adjustedDebitAmount || 0, `${s.debitSettlementPercent || 0}% of total debits settled against ${s.adjustedBillsCount || 0} Bill(s)`]);
      styleStatusCell(rSet.getCell(1), true);
      const rUnset = wsSum.addRow(['Not Settled (Unmatched Debits)', s.unadjustedDebitCount || 0, s.unadjustedDebitAmount || 0, 'Bank debits with no matching Bill Management entry']);
      styleStatusCell(rUnset.getCell(1), false);
      wsSum.addRow(['Total Bills Settled (Breakdown Rows)', s.adjustedBillsCount || 0, s.adjustedBillsTotalAmount || 0, 'See sheet "Settled_Against_Bills" for exact person/site/bill details']);
      wsSum.addRow(['Unsettled Bills in Statement Period', s.unadjustedBillsInPeriodCount || 0, s.unadjustedBillsInPeriodAmount || 0, 'Bills in Bill Management during this period without a matching bank debit']);
      wsSum.columns = [{ width: 38 }, { width: 14 }, { width: 20 }, { width: 55 }];

      // Sheet 2: All Debits
      const wsAll = wb.addWorksheet('All_Debits_Statement');
      wsAll.addRow(['Sr#', 'Date', 'Bank Description / Narration', 'Debit (PKR)', 'Status', 'Settled (PKR)', 'Unsettled (PKR)', 'Matched Bills Count', 'Settled Against (Bill #, Employee, Site, Ticket #)', 'Remarks']);
      styleHeader(wsAll.getRow(1), 'FF0F172A');
      debits.forEach((d) => {
        const ok = d.status === 'ADJUSTED';
        const row = wsAll.addRow([
          d.index,
          d.date,
          d.description || '',
          d.amount || 0,
          ok ? 'SETTLED' : 'NOT SETTLED',
          d.settledAmount || 0,
          d.unsettledAmount || 0,
          (d.matchedBills || []).length,
          d.settledAgainstSummary || '—',
          d.reason || '',
        ]);
        styleStatusCell(row.getCell(5), ok);
      });
      styleTotal(wsAll.addRow(['GRAND TOTAL', `${debits.length} Debits`, '', s.totalDebitAmount || 0, `${s.debitSettlementPercent || 0}% Settled`, s.adjustedDebitAmount || 0, s.unadjustedDebitAmount || 0, s.adjustedBillsCount || 0, '', '']));
      wsAll.columns = [{ width: 7 }, { width: 13 }, { width: 42 }, { width: 16 }, { width: 15 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 52 }, { width: 42 }];

      // Sheet 3: Settled Against Bills (Kis Kis K Against Howa)
      const wsBills = wb.addWorksheet('Settled_Against_Bills');
      wsBills.addRow(['Sr#', 'Bank Debit Date', 'Bank Debit (PKR)', 'Bank Narration', 'Match Type', 'Bill #', 'Bill Date', 'Employee Name', 'Site / Branch', 'Category', 'Ticket #', 'Claimed (PKR)', 'Approved (PKR)', 'Settled Amt (PKR)', 'Bill Status', 'Bill Description']);
      styleHeader(wsBills.getRow(1), 'FF047857');
      settledBills.forEach((b, idx) => {
        wsBills.addRow([
          idx + 1,
          b.txDate,
          b.txAmount || 0,
          b.txDescription || '',
          b.matchType || 'Single Bill Match',
          b.billNumber,
          b.date,
          b.employeeName,
          b.siteName,
          b.billCategory === 'OTHER_EXPENSES' ? 'Other Expenses' : 'Site',
          b.ticketSerialNo ? `TKT #${b.ticketSerialNo}` : '—',
          b.claimedAmount || 0,
          b.approvedAmount ?? '',
          b.matchedAmount || 0,
          b.status || '',
          b.description || '',
        ]);
      });
      styleTotal(wsBills.addRow(['TOTAL', `${settledBills.length} Bill(s)`, '', '', '', '', '', '', '', '', '', '', '', s.adjustedBillsTotalAmount || 0, '', '']));
      wsBills.columns = [{ width: 7 }, { width: 14 }, { width: 16 }, { width: 38 }, { width: 18 }, { width: 15 }, { width: 13 }, { width: 22 }, { width: 24 }, { width: 15 }, { width: 13 }, { width: 15 }, { width: 15 }, { width: 16 }, { width: 16 }, { width: 34 }];

      // Sheet 4: Unsettled Debits
      const wsUnDeb = wb.addWorksheet('Unsettled_Debits');
      wsUnDeb.addRow(['Sr#', 'Date', 'Bank Description / Narration', 'Unsettled Debit (PKR)', 'Reason']);
      styleHeader(wsUnDeb.getRow(1), 'FFB91C1C');
      unsettledDebits.forEach((d, idx) => {
        wsUnDeb.addRow([idx + 1, d.date, d.description || '', d.amount || 0, d.reason || '']);
      });
      styleTotal(wsUnDeb.addRow(['TOTAL', `${unsettledDebits.length} Unsettled`, '', s.unadjustedDebitAmount || 0, '']));
      wsUnDeb.columns = [{ width: 7 }, { width: 14 }, { width: 46 }, { width: 20 }, { width: 48 }];

      // Sheet 5: Unsettled Bills In Period
      const wsUnBills = wb.addWorksheet('Unsettled_Bills_In_Period');
      wsUnBills.addRow(['Sr#', 'Bill #', 'Bill Date', 'Employee Name', 'Site / Branch', 'Category', 'Ticket #', 'Claimed (PKR)', 'Status', 'Description']);
      styleHeader(wsUnBills.getRow(1), 'FFB45309');
      unsettledBills.forEach((b, idx) => {
        wsUnBills.addRow([idx + 1, b.billNumber, b.date, b.employeeName, b.siteName, b.billCategory === 'OTHER_EXPENSES' ? 'Other Expenses' : 'Site', b.ticketSerialNo ? `TKT #${b.ticketSerialNo}` : '—', b.amount || 0, b.status || '', b.description || '']);
      });
      styleTotal(wsUnBills.addRow(['TOTAL', `${unsettledBills.length} Bill(s)`, '', '', '', '', '', s.unadjustedBillsInPeriodAmount || 0, '', '']));
      wsUnBills.columns = [{ width: 7 }, { width: 15 }, { width: 13 }, { width: 22 }, { width: 24 }, { width: 15 }, { width: 13 }, { width: 16 }, { width: 16 }, { width: 36 }];
    } else {
      const credits = res.creditResults || [];
      const settledPays = res.settledPaymentsBreakdown || [];
      const unsettledCredits = credits.filter((c) => c.status !== 'ADJUSTED');
      const unmatchedPays = res.unmatchedComplaintPayments || [];

      // Sheet 1: Summary
      const wsSum = wb.addWorksheet('Credits_Summary');
      wsSum.addRow(['FAST ENGINEERING SOLUTIONS — BANK CREDITS (PAYMENTS IN) & COMPLAINT APP SETTLEMENT']);
      wsSum.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
      wsSum.addRow(['Statement File', res.fileName || 'Bank Statement', 'Statement Period', res.period || '—']);
      wsSum.addRow(['Generated At', new Date().toLocaleString(), 'Date Tolerance', `±${res.dateToleranceDays || 0} days`]);
      wsSum.addRow([]);
      wsSum.addRow(['Metric', 'Count', 'Amount (PKR)', 'Notes']);
      styleHeader(wsSum.getRow(5), 'FF047857');
      wsSum.addRow(['Total Statement Credits (Payments In)', s.creditCount || 0, s.totalCreditAmount || 0, 'All incoming bank credit / deposit entries in uploaded statement']);
      const rSet = wsSum.addRow(['Settled with Complaint App Payments', s.adjustedCreditCount || 0, s.adjustedCreditAmount || 0, `${s.creditSettlementPercent || 0}% of total credits matched against ${s.matchedComplaintPaymentsCount || 0} Complaint Payment(s)`]);
      styleStatusCell(rSet.getCell(1), true);
      const rUnset = wsSum.addRow(['Not Settled (Unmatched Credits)', s.unadjustedCreditCount || 0, s.unadjustedCreditAmount || 0, s.complaintSyncWarning ? `Sync Warning: ${s.complaintSyncWarning}` : 'Bank credits with no matching Complaint App Payment Received']);
      styleStatusCell(rUnset.getCell(1), false);
      wsSum.addRow(['Matched Complaint Payments (Breakdown)', s.matchedComplaintPaymentsCount || 0, s.matchedComplaintPaymentsAmount || 0, 'See sheet "Settled_Complaint_Payments" for exact client/branch/ticket details']);
      wsSum.addRow(['Unmatched Complaint Payments in Period', s.unmatchedComplaintPaymentsCount || 0, s.unmatchedComplaintPaymentsAmount || 0, 'Complaint App payments logged in this period without a matching bank credit']);
      wsSum.columns = [{ width: 38 }, { width: 14 }, { width: 20 }, { width: 58 }];

      // Sheet 2: All Credits
      const wsAll = wb.addWorksheet('All_Credits_Statement');
      wsAll.addRow(['Sr#', 'Date', 'Bank Description / Narration', 'Credit (PKR)', 'Status', 'Settled (PKR)', 'Unsettled (PKR)', 'Matched Payments Count', 'Payment Received Against (Ticket #, Client, Branch, Logged By)', 'Remarks']);
      styleHeader(wsAll.getRow(1), 'FF0F172A');
      credits.forEach((c) => {
        const ok = c.status === 'ADJUSTED';
        const row = wsAll.addRow([
          c.index,
          c.date,
          c.description || '',
          c.amount || 0,
          ok ? 'SETTLED' : 'NOT SETTLED',
          c.settledAmount || 0,
          c.unsettledAmount || 0,
          (c.matchedPayments || []).length,
          c.settledAgainstSummary || '—',
          c.reason || '',
        ]);
        styleStatusCell(row.getCell(5), ok);
      });
      styleTotal(wsAll.addRow(['GRAND TOTAL', `${credits.length} Credits`, '', s.totalCreditAmount || 0, `${s.creditSettlementPercent || 0}% Settled`, s.adjustedCreditAmount || 0, s.unadjustedCreditAmount || 0, s.matchedComplaintPaymentsCount || 0, '', '']));
      wsAll.columns = [{ width: 7 }, { width: 13 }, { width: 42 }, { width: 16 }, { width: 15 }, { width: 16 }, { width: 16 }, { width: 18 }, { width: 54 }, { width: 44 }];

      // Sheet 3: Settled Complaint Payments (Kis Kis K Against Ye Payment Aye Hai)
      const wsPays = wb.addWorksheet('Settled_Complaint_Payments');
      wsPays.addRow(['Sr#', 'Bank Credit Date', 'Bank Credit (PKR)', 'Bank Narration', 'Match Type', 'Payment ID', 'Ticket #', 'Client / Bank Name', 'Branch / Site', 'Work Nature', 'Complaint Subject', 'Logged By', 'Payment Date', 'Payment Amt (PKR)', 'Tax Deducted (PKR)', 'Settled Amt (PKR)', 'Notes']);
      styleHeader(wsPays.getRow(1), 'FF047857');
      settledPays.forEach((p, idx) => {
        wsPays.addRow([
          idx + 1,
          p.txDate,
          p.txAmount || 0,
          p.txDescription || '',
          p.matchType || 'Single Payment Match',
          `#${p.id}`,
          p.ticketSerialNo ? `TKT #${p.ticketSerialNo}` : '—',
          p.clientName || 'Client',
          p.branchName || '—',
          p.workNature || '—',
          p.ticketSubject || '—',
          p.loggedBy || 'Complaint Staff',
          p.date,
          p.amount || 0,
          p.taxDeducted || 0,
          p.matchedAmount || 0,
          p.notes || '',
        ]);
      });
      styleTotal(wsPays.addRow(['TOTAL', `${settledPays.length} Payment(s)`, '', '', '', '', '', '', '', '', '', '', '', '', '', s.matchedComplaintPaymentsAmount || 0, '']));
      wsPays.columns = [{ width: 7 }, { width: 14 }, { width: 16 }, { width: 38 }, { width: 18 }, { width: 12 }, { width: 13 }, { width: 22 }, { width: 24 }, { width: 15 }, { width: 32 }, { width: 18 }, { width: 13 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 32 }];

      // Sheet 4: Unsettled Credits
      const wsUnCred = wb.addWorksheet('Unsettled_Credits');
      wsUnCred.addRow(['Sr#', 'Date', 'Bank Description / Narration', 'Unsettled Credit (PKR)', 'Reason']);
      styleHeader(wsUnCred.getRow(1), 'FFB91C1C');
      unsettledCredits.forEach((c, idx) => {
        wsUnCred.addRow([idx + 1, c.date, c.description || '', c.amount || 0, c.reason || '']);
      });
      styleTotal(wsUnCred.addRow(['TOTAL', `${unsettledCredits.length} Unsettled`, '', s.unadjustedCreditAmount || 0, '']));
      wsUnCred.columns = [{ width: 7 }, { width: 14 }, { width: 46 }, { width: 20 }, { width: 48 }];

      // Sheet 5: Unmatched Complaint Payments
      const wsUnPays = wb.addWorksheet('Unmatched_Complaint_Payments');
      wsUnPays.addRow(['Sr#', 'Payment ID', 'Ticket #', 'Client / Bank Name', 'Branch / Site', 'Work Nature', 'Logged By', 'Payment Date', 'Amount (PKR)', 'Tax Deducted (PKR)', 'Notes']);
      styleHeader(wsUnPays.getRow(1), 'FF0369A1');
      unmatchedPays.forEach((p, idx) => {
        wsUnPays.addRow([idx + 1, `#${p.id}`, p.ticketSerialNo ? `TKT #${p.ticketSerialNo}` : '—', p.clientName || 'Client', p.branchName || '—', p.workNature || '—', p.loggedBy || '', p.date, p.amount || 0, p.taxDeducted || 0, p.notes || '']);
      });
      styleTotal(wsUnPays.addRow(['TOTAL', `${unmatchedPays.length} Payment(s)`, '', '', '', '', '', '', s.unmatchedComplaintPaymentsAmount || 0, '', '']));
      wsUnPays.columns = [{ width: 7 }, { width: 12 }, { width: 13 }, { width: 22 }, { width: 24 }, { width: 15 }, { width: 18 }, { width: 13 }, { width: 16 }, { width: 16 }, { width: 36 }];
    }

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isDebits
      ? `Debits_Bill_Management_Settlement_${slug}.xlsx`
      : `Credits_Complaint_Payments_Settlement_${slug}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast(isDebits ? 'Downloaded Debits (Bill Management Settlement) Excel!' : 'Downloaded Credits (Complaint App Payments Settlement) Excel!', 'success');
  } catch (err) {
    showToast('Excel export failed: ' + (err.message || ''), 'error');
  }
}
window.downloadAdminCrossCheckExcel = downloadAdminCrossCheckExcel;

async function downloadAdminCrossCheckPdf(side) {
  const res = currentAdminCrossCheckResult;
  if (!res) {
    showToast('Pehle bank statement cross-check run karein.', 'warning');
    return;
  }
  if (!window.html2pdf) {
    window.print();
    return;
  }
  const isDebits = side !== 'CREDITS';
  const s = res.summary || {};
  const slug = getCcReportSlug(res);

  const container = document.createElement('div');
  container.style.cssText = 'padding:16px; font-family:Inter,Arial,sans-serif; color:#0f172a; background:#ffffff; font-size:10.5px;';

  if (isDebits) {
    const debits = res.debitResults || [];
    const settledBills = res.settledBillsBreakdown || [];
    container.innerHTML = `
      <div style="border-bottom:2px solid #0284c7; padding-bottom:8px; margin-bottom:12px; display:flex; justify-content:space-between; align-items:flex-start;">
        <div>
          <h2 style="margin:0; font-size:16px; color:#0f172a;">FAST ENGINEERING SOLUTIONS — BANK DEBITS (PAID OUT) &amp; BILL MANAGEMENT SETTLEMENT</h2>
          <div style="margin-top:3px; color:#475569; font-size:10.5px;">Statement: <strong>${escapeHtml(res.fileName || 'Bank Statement')}</strong> | Period: <strong>${escapeHtml(res.period || '—')}</strong> | Tolerance: <strong>±${res.dateToleranceDays || 0}d</strong></div>
        </div>
        <div style="text-align:right; font-size:9.5px; color:#64748b;">Generated: ${new Date().toLocaleString()}</div>
      </div>
      <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-bottom:12px;">
        <div style="padding:7px; border:1px solid #cbd5e1; border-radius:6px;"><div style="font-size:9px; color:#475569; font-weight:700;">TOTAL DEBITS</div><div style="font-size:13px; font-weight:800; color:#0369a1;">${fmtCcPkr(s.totalDebitAmount)}</div><div style="font-size:9px; color:#64748b;">${s.debitCount || 0} transactions</div></div>
        <div style="padding:7px; border:1px solid #86efac; background:#f0fdf4; border-radius:6px;"><div style="font-size:9px; color:#166534; font-weight:700;">SETTLED IN BILL MANAGEMENT</div><div style="font-size:13px; font-weight:800; color:#15803d;">${fmtCcPkr(s.adjustedDebitAmount)}</div><div style="font-size:9px; color:#166534;">${s.adjustedDebitCount || 0} txns (${s.debitSettlementPercent || 0}%) • ${s.adjustedBillsCount || 0} bills</div></div>
        <div style="padding:7px; border:1px solid #fca5a5; background:#fef2f2; border-radius:6px;"><div style="font-size:9px; color:#991b1b; font-weight:700;">NOT SETTLED DEBITS</div><div style="font-size:13px; font-weight:800; color:#b91c1c;">${fmtCcPkr(s.unadjustedDebitAmount)}</div><div style="font-size:9px; color:#991b1b;">${s.unadjustedDebitCount || 0} transactions</div></div>
        <div style="padding:7px; border:1px solid #fcd34d; background:#fffbeb; border-radius:6px;"><div style="font-size:9px; color:#92400e; font-weight:700;">UNSETTLED BILLS IN PERIOD</div><div style="font-size:13px; font-weight:800; color:#b45309;">${fmtCcPkr(s.unadjustedBillsInPeriodAmount)}</div><div style="font-size:9px; color:#92400e;">${s.unadjustedBillsInPeriodCount || 0} bills</div></div>
      </div>
      ${settledBills.length > 0 ? `
        <h3 style="font-size:12px; margin:10px 0 5px; color:#15803d;">1. Settled Bills Breakdown — Kis Kis K Against Settle Howa (${settledBills.length} Bills • ${fmtCcPkr(s.adjustedBillsTotalAmount)})</h3>
        <table style="width:100%; border-collapse:collapse; margin-bottom:12px; font-size:9.2px;">
          <thead><tr style="background:#0f172a; color:#fff;"><th style="padding:4px; text-align:left;">Bill #</th><th style="padding:4px; text-align:left;">Bill Date</th><th style="padding:4px; text-align:left;">Employee</th><th style="padding:4px; text-align:left;">Site / Branch</th><th style="padding:4px; text-align:left;">Ticket #</th><th style="padding:4px; text-align:right;">Settled PKR</th><th style="padding:4px; text-align:left;">Bank Debit Date &amp; Narration</th></tr></thead>
          <tbody>${settledBills.map((b) => `<tr style="border-bottom:1px solid #e2e8f0;"><td style="padding:4px; font-weight:700;">${escapeHtml(b.billNumber)}</td><td style="padding:4px;">${escapeHtml(b.date)}</td><td style="padding:4px; font-weight:700;">${escapeHtml(b.employeeName)}</td><td style="padding:4px;">${escapeHtml(b.siteName)}</td><td style="padding:4px;">${b.ticketSerialNo ? `TKT #${escapeHtml(b.ticketSerialNo)}` : '—'}</td><td style="padding:4px; text-align:right; font-weight:700; color:#15803d;">${fmtCcPkr(b.matchedAmount)}</td><td style="padding:4px;">${escapeHtml(b.txDate)} (${fmtCcPkr(b.txAmount)}) — ${escapeHtml((b.txDescription || '').slice(0, 55))}</td></tr>`).join('')}</tbody>
        </table>
      ` : ''}
      <h3 style="font-size:12px; margin:10px 0 5px; color:#0f172a;">2. All Statement Debits Register (${debits.length})</h3>
      <table style="width:100%; border-collapse:collapse; font-size:9.2px;">
        <thead><tr style="background:#0f172a; color:#fff;"><th style="padding:4px;">#</th><th style="padding:4px; text-align:left;">Date</th><th style="padding:4px; text-align:left;">Bank Narration</th><th style="padding:4px; text-align:right;">Debit PKR</th><th style="padding:4px;">Status</th><th style="padding:4px; text-align:left;">Settled Against / Reason</th></tr></thead>
        <tbody>${debits.map((d) => {
          const ok = d.status === 'ADJUSTED';
          return `<tr style="border-bottom:1px solid #e2e8f0; background:${ok ? '#f0fdf4' : '#fef2f2'};"><td style="padding:4px; text-align:center;">${d.index}</td><td style="padding:4px; white-space:nowrap;">${escapeHtml(d.date)}</td><td style="padding:4px;">${escapeHtml((d.description || '').slice(0, 65))}</td><td style="padding:4px; text-align:right; font-weight:700;">${fmtCcPkr(d.amount)}</td><td style="padding:4px; text-align:center; font-weight:700; color:${ok ? '#15803d' : '#b91c1c'};">${ok ? 'SETTLED' : 'NOT SETTLED'}</td><td style="padding:4px;">${escapeHtml(d.settledAgainstSummary || d.reason || '')}</td></tr>`;
        }).join('')}</tbody>
      </table>
    `;
  } else {
    const credits = res.creditResults || [];
    const settledPays = res.settledPaymentsBreakdown || [];
    container.innerHTML = `
      <div style="border-bottom:2px solid #059669; padding-bottom:8px; margin-bottom:12px; display:flex; justify-content:space-between; align-items:flex-start;">
        <div>
          <h2 style="margin:0; font-size:16px; color:#0f172a;">FAST ENGINEERING SOLUTIONS — BANK CREDITS (PAYMENTS IN) &amp; COMPLAINT APP SETTLEMENT</h2>
          <div style="margin-top:3px; color:#475569; font-size:10.5px;">Statement: <strong>${escapeHtml(res.fileName || 'Bank Statement')}</strong> | Period: <strong>${escapeHtml(res.period || '—')}</strong> | Tolerance: <strong>±${res.dateToleranceDays || 0}d</strong></div>
        </div>
        <div style="text-align:right; font-size:9.5px; color:#64748b;">Generated: ${new Date().toLocaleString()}</div>
      </div>
      <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-bottom:12px;">
        <div style="padding:7px; border:1px solid #cbd5e1; border-radius:6px;"><div style="font-size:9px; color:#475569; font-weight:700;">TOTAL CREDITS (PAYMENTS IN)</div><div style="font-size:13px; font-weight:800; color:#047857;">${fmtCcPkr(s.totalCreditAmount)}</div><div style="font-size:9px; color:#64748b;">${s.creditCount || 0} transactions</div></div>
        <div style="padding:7px; border:1px solid #86efac; background:#f0fdf4; border-radius:6px;"><div style="font-size:9px; color:#166534; font-weight:700;">SETTLED IN COMPLAINT APP</div><div style="font-size:13px; font-weight:800; color:#15803d;">${fmtCcPkr(s.adjustedCreditAmount)}</div><div style="font-size:9px; color:#166534;">${s.adjustedCreditCount || 0} txns (${s.creditSettlementPercent || 0}%) • ${s.matchedComplaintPaymentsCount || 0} payments</div></div>
        <div style="padding:7px; border:1px solid #fca5a5; background:#fef2f2; border-radius:6px;"><div style="font-size:9px; color:#991b1b; font-weight:700;">NOT SETTLED CREDITS</div><div style="font-size:13px; font-weight:800; color:#b91c1c;">${fmtCcPkr(s.unadjustedCreditAmount)}</div><div style="font-size:9px; color:#991b1b;">${s.unadjustedCreditCount || 0} transactions</div></div>
        <div style="padding:7px; border:1px solid #7dd3fc; background:#f0f9ff; border-radius:6px;"><div style="font-size:9px; color:#0369a1; font-weight:700;">COMPLAINT PAYMENTS CHECKED</div><div style="font-size:13px; font-weight:800; color:#0369a1;">${s.complaintPaymentsChecked || 0} Checked</div><div style="font-size:9px; color:#0369a1;">${s.unmatchedComplaintPaymentsCount || 0} unmatched (${fmtCcPkr(s.unmatchedComplaintPaymentsAmount)})</div></div>
      </div>
      ${settledPays.length > 0 ? `
        <h3 style="font-size:12px; margin:10px 0 5px; color:#15803d;">1. Complaint App Payments Breakdown — Kis Kis K Against Ye Payment Aye Hai (${settledPays.length} Payments • ${fmtCcPkr(s.matchedComplaintPaymentsAmount)})</h3>
        <table style="width:100%; border-collapse:collapse; margin-bottom:12px; font-size:9.2px;">
          <thead><tr style="background:#0f172a; color:#fff;"><th style="padding:4px; text-align:left;">Ticket #</th><th style="padding:4px; text-align:left;">Client / Bank</th><th style="padding:4px; text-align:left;">Branch / Site</th><th style="padding:4px; text-align:left;">Work / Subject</th><th style="padding:4px; text-align:left;">Logged By</th><th style="padding:4px; text-align:right;">Settled PKR</th><th style="padding:4px; text-align:left;">Bank Credit Date &amp; Narration</th></tr></thead>
          <tbody>${settledPays.map((p) => `<tr style="border-bottom:1px solid #e2e8f0;"><td style="padding:4px; font-weight:700;">${p.ticketSerialNo ? `TKT #${escapeHtml(p.ticketSerialNo)}` : `#${p.id}`}</td><td style="padding:4px; font-weight:700;">${escapeHtml(p.clientName)}</td><td style="padding:4px;">${escapeHtml(p.branchName || '—')}</td><td style="padding:4px;">${escapeHtml((p.workNature ? `[${p.workNature}] ` : '') + (p.ticketSubject || p.notes || '—')).slice(0, 55)}</td><td style="padding:4px;">${escapeHtml(p.loggedBy)}</td><td style="padding:4px; text-align:right; font-weight:700; color:#15803d;">${fmtCcPkr(p.matchedAmount)}</td><td style="padding:4px;">${escapeHtml(p.txDate)} (${fmtCcPkr(p.txAmount)}) — ${escapeHtml((p.txDescription || '').slice(0, 50))}</td></tr>`).join('')}</tbody>
        </table>
      ` : ''}
      <h3 style="font-size:12px; margin:10px 0 5px; color:#0f172a;">2. All Statement Credits Register (${credits.length})</h3>
      <table style="width:100%; border-collapse:collapse; font-size:9.2px;">
        <thead><tr style="background:#0f172a; color:#fff;"><th style="padding:4px;">#</th><th style="padding:4px; text-align:left;">Date</th><th style="padding:4px; text-align:left;">Bank Narration</th><th style="padding:4px; text-align:right;">Credit PKR</th><th style="padding:4px;">Status</th><th style="padding:4px; text-align:left;">Payment Received Against / Reason</th></tr></thead>
        <tbody>${credits.map((c) => {
          const ok = c.status === 'ADJUSTED';
          return `<tr style="border-bottom:1px solid #e2e8f0; background:${ok ? '#f0fdf4' : '#fef2f2'};"><td style="padding:4px; text-align:center;">${c.index}</td><td style="padding:4px; white-space:nowrap;">${escapeHtml(c.date)}</td><td style="padding:4px;">${escapeHtml((c.description || '').slice(0, 65))}</td><td style="padding:4px; text-align:right; font-weight:700;">${fmtCcPkr(c.amount)}</td><td style="padding:4px; text-align:center; font-weight:700; color:${ok ? '#15803d' : '#b91c1c'};">${ok ? 'SETTLED' : 'NOT SETTLED'}</td><td style="padding:4px;">${escapeHtml(c.settledAgainstSummary || c.reason || '')}</td></tr>`;
        }).join('')}</tbody>
      </table>
    `;
  }

  await window.html2pdf().set({
    margin: 7,
    filename: isDebits
      ? `Debits_Bill_Management_Settlement_${slug}.pdf`
      : `Credits_Complaint_Payments_Settlement_${slug}.pdf`,
    image: { type: 'jpeg', quality: 0.96 },
    html2canvas: { scale: 2 },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
  }).from(container).save();
}
window.downloadAdminCrossCheckPdf = downloadAdminCrossCheckPdf;

async function convertXlsxFileToCsvText(file) {
  if (!window.ExcelJS) {
    throw new Error('Excel reader unavailable offline. Please upload CSV or PDF.');
  }
  const arrayBuf = await file.arrayBuffer();
  const wb = new window.ExcelJS.Workbook();
  await wb.xlsx.load(arrayBuf);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('Excel file has no worksheets.');
  const esc = (v) => {
    let val = v;
    if (val && typeof val === 'object') {
      if (val instanceof Date) val = val.toISOString().slice(0, 10);
      else if (val.text !== undefined) val = val.text;
      else if (val.result !== undefined) val = val.result;
      else if (Array.isArray(val.richText)) val = val.richText.map((r) => r.text).join('');
      else val = String(val);
    }
    return `"${String(val === null || val === undefined ? '' : val).replace(/"/g, '""')}"`;
  };
  const lines = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals = [];
    for (let c = 1; c <= row.cellCount; c++) {
      vals.push(esc(row.getCell(c).value));
    }
    if (vals.some((x) => x !== '""')) lines.push(vals.join(','));
  });
  return lines.join('\n');
}

async function runAdminStatementCrossCheck(mode) {
  const msgEl = document.getElementById('admin-cc-status-msg');
  const tol = Number(document.getElementById('admin-cc-tolerance')?.value || 2);
  const showMsg = (type, text) => {
    if (!msgEl) return;
    msgEl.classList.remove('hidden');
    msgEl.style.background = type === 'error' ? 'rgba(239,68,68,0.18)' : 'rgba(16,185,129,0.18)';
    msgEl.style.border = `1px solid ${type === 'error' ? '#ef4444' : '#10b981'}`;
    msgEl.style.color = type === 'error' ? '#fca5a5' : '#6ee7b7';
    msgEl.innerText = text;
  };

  try {
    let payload = { mode, dateToleranceDays: tol };
    let initialTab = 'DEBITS';

    if (mode === 'SCREENSHOT') {
      const date = document.getElementById('admin-cc-shot-date')?.value || '';
      const txType = document.getElementById('admin-cc-shot-type')?.value || 'DEBIT';
      const amount = Number(document.getElementById('admin-cc-shot-amount')?.value || 0);
      const description = (document.getElementById('admin-cc-shot-desc')?.value || '').trim();
      if (!date || amount <= 0) {
        showMsg('error', '⚠️ Payment Date aur Amount (PKR) enter karein.');
        return;
      }
      initialTab = txType === 'CREDIT' ? 'CREDITS' : 'DEBITS';
      payload.entries = [{ date, txType, amount, description: description || 'Payment Screenshot' }];
    } else {
      const fileInp = document.getElementById('admin-cc-stmt-file');
      const file = fileInp?.files?.[0];
      if (!file) {
        showMsg('error', '⚠️ Pehle Bank Statement (PDF, Excel .xlsx, ya CSV) select karein.');
        return;
      }
      if (file.size > 4.2 * 1024 * 1024) {
        showMsg('error', '⚠️ File 4.2 MB se bari hai. Choti statement ya CSV/Excel upload karein.');
        return;
      }
      payload.fileName = file.name;
      const ext = String(file.name || '').split('.').pop().toLowerCase();
      if (ext === 'xlsx') {
        showMsg('ok', `⏳ Reading Excel statement "${file.name}" & cross-checking Bill Management + Complaint App Payments...`);
        payload.csvText = await convertXlsxFileToCsvText(file);
      } else {
        showMsg('ok', `⏳ Reading "${file.name}" & cross-checking Bill Management + Complaint App Payments...`);
        const fileBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Failed to read file'));
          reader.readAsDataURL(file);
        });
        payload.fileBase64 = fileBase64;
      }
    }

    showMsg('ok', '⏳ Cross-checking Bank Debits (Bill Management) & Bank Credits (Complaint App Payments)...');
    const res = await fetchJson('/api/admin/statement-crosscheck', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Passcode': getAdminPasscode(),
      },
      body: JSON.stringify(payload),
    });

    if (!res || !res.success) {
      throw new Error(res?.error || 'Cross-check failed');
    }

    currentAdminCrossCheckResult = res;
    currentAdminCrossCheckFilter = 'ALL';
    currentAdminCrossCheckStatusFilter = 'ALL';
    currentAdminCrossCheckSearch = '';
    // Default to Credits tab if statement only had credits (or screenshot was Credit)
    if (mode === 'SCREENSHOT') {
      currentAdminCrossCheckTab = initialTab;
    } else {
      currentAdminCrossCheckTab = (res.summary?.debitCount || 0) > 0 ? 'DEBITS' : 'CREDITS';
    }
    renderAdminCrossCheckResults(res);
    showMsg(
      'ok',
      `✅ Cross-check complete (${res.period}): Debits ${res.summary.adjustedDebitCount}/${res.summary.debitCount} settled (${fmtCcPkr(res.summary.adjustedDebitAmount)} / ${fmtCcPkr(res.summary.totalDebitAmount)}) | Credits ${res.summary.adjustedCreditCount}/${res.summary.creditCount} settled (${fmtCcPkr(res.summary.adjustedCreditAmount)} / ${fmtCcPkr(res.summary.totalCreditAmount)}).`
    );
    renderAdminBillsTable();
  } catch (err) {
    showMsg('error', '⚠️ ' + (err.message || 'Cross-check error'));
  }
}
window.runAdminStatementCrossCheck = runAdminStatementCrossCheck;

function getBillMainCategory(bill) {
  if (!bill) return 'SITE';
  const rawCat = String(bill.billCategory || '').toUpperCase().trim();
  if (rawCat === 'OTHER_EXPENSES') return 'OTHER_EXPENSES';
  if (rawCat === 'SITE') return 'SITE';
  const desc = String(bill.description || '').toUpperCase();
  const site = String(bill.siteName || '').toLowerCase().trim();
  if (desc.includes('[OTHER_EXPENSES]') || site.startsWith('other expenses')) {
    return 'OTHER_EXPENSES';
  }
  return 'SITE';
}

function setAdminBillCategoryPartition(part) {
  currentAdminBillPartition = part === 'SITE' || part === 'OTHER_EXPENSES' ? part : 'ALL';
  const allBtn = document.getElementById('btn-admin-part-all');
  const siteBtn = document.getElementById('btn-admin-part-site');
  const otherBtn = document.getElementById('btn-admin-part-other');

  if (allBtn) {
    allBtn.style.background = currentAdminBillPartition === 'ALL' ? 'rgba(56,189,248,0.25)' : 'rgba(15,23,42,0.8)';
    allBtn.style.borderColor = currentAdminBillPartition === 'ALL' ? '#38bdf8' : 'rgba(148,163,184,0.3)';
    allBtn.style.color = currentAdminBillPartition === 'ALL' ? '#fff' : '#cbd5e1';
  }
  if (siteBtn) {
    siteBtn.style.background = currentAdminBillPartition === 'SITE' ? 'rgba(14,165,233,0.32)' : 'rgba(15,23,42,0.8)';
    siteBtn.style.borderColor = currentAdminBillPartition === 'SITE' ? '#38bdf8' : 'rgba(56,189,248,0.3)';
    siteBtn.style.color = currentAdminBillPartition === 'SITE' ? '#fff' : '#7dd3fc';
  }
  if (otherBtn) {
    otherBtn.style.background = currentAdminBillPartition === 'OTHER_EXPENSES' ? 'rgba(249,115,22,0.32)' : 'rgba(15,23,42,0.8)';
    otherBtn.style.borderColor = currentAdminBillPartition === 'OTHER_EXPENSES' ? '#fb923c' : 'rgba(251,146,60,0.35)';
    otherBtn.style.color = currentAdminBillPartition === 'OTHER_EXPENSES' ? '#fff' : '#fdba74';
  }
  renderAdminBillsTable();
}
window.setAdminBillCategoryPartition = setAdminBillCategoryPartition;

function renderAdminBillsTable() {
  const tbody = document.querySelector('#admin-bills-table tbody');
  if (!tbody) return;

  if (isAdminBillsLoading && (!currentAdminBills || !currentAdminBills.length)) {
    tbody.innerHTML = '<tr><td colspan="10" class="table-empty"><div style="padding:1.5rem; text-align:center;"><span style="font-size:1.1rem; color:#38bdf8;">⏳ Loading bills...</span></div></td></tr>';
    return;
  }

  tbody.innerHTML = '';

  const empSelect = document.getElementById('admin-bill-employee-select');
  const selectedEmpId = empSelect?.value || '';
  const selectedEmpText = empSelect?.selectedOptions?.[0]?.textContent || '';
  const selectedEmpCleanName = selectedEmpText.replace(/\s*\(.*?\)\s*$/, '').trim().toLowerCase();

  const selectedSite = (document.getElementById('admin-bill-site-select')?.value || '').trim().toLowerCase();
  const dateFrom = document.getElementById('admin-bill-date-from')?.value || '';
  const dateTo = document.getElementById('admin-bill-date-to')?.value || '';
  const query = (document.getElementById('admin-bill-search')?.value || '').toLowerCase().trim();

  // 1. Filter by Employee, Site, Tenure Dates, and Text Query
  let filtered = currentAdminBills;

  if (selectedEmpId) {
    filtered = filtered.filter(b => {
      if (b.employeeId && b.employeeId === selectedEmpId) return true;
      const bName = (b.employeeName || '').toLowerCase().trim();
      if (selectedEmpCleanName && bName && (bName === selectedEmpCleanName || bName.includes(selectedEmpCleanName) || selectedEmpCleanName.includes(bName))) return true;
      if (b.employeeId && b.employeeId.toLowerCase() === selectedEmpId.toLowerCase()) return true;
      return false;
    });
  }

  if (selectedSite) {
    filtered = filtered.filter(b => {
      const bSite = (String(b.siteName || 'General / Unspecified Site').trim() || 'General / Unspecified Site').toLowerCase();
      return bSite === selectedSite;
    });
  }

  const normDateFrom = normalizeDateToYMD(dateFrom);
  const normDateTo = normalizeDateToYMD(dateTo);

  if (normDateFrom || normDateTo) {
    filtered = filtered.filter(b => {
      const rawDate = b.billDate || b.date || b.createdAt || '';
      const normBDate = normalizeDateToYMD(rawDate);
      if (!normBDate) return true;
      if (normDateFrom && normBDate < normDateFrom) return false;
      if (normDateTo && normBDate > normDateTo) return false;
      return true;
    });
  }

  if (query) {
    filtered = filtered.filter(b => {
      const billDateStr = b.billDate || b.date || '';
      return (b.billNumber && b.billNumber.toLowerCase().includes(query)) ||
        (b.employeeName && b.employeeName.toLowerCase().includes(query)) ||
        (b.employeeId && b.employeeId.toLowerCase().includes(query)) ||
        (b.siteName && b.siteName.toLowerCase().includes(query)) ||
        (b.externalTicketSerialNo && String(b.externalTicketSerialNo).toLowerCase().includes(query)) ||
        (b.clientName && b.clientName.toLowerCase().includes(query)) ||
        (billDateStr && billDateStr.toLowerCase().includes(query)) ||
        (b.status && b.status.toLowerCase().includes(query));
    });
  }

  // Update 2-Partition Counters (All / Site Bills / Other Expenses) BEFORE applying partition filter
  const sitePartitionBills = filtered.filter(b => getBillMainCategory(b) === 'SITE');
  const otherPartitionBills = filtered.filter(b => getBillMainCategory(b) === 'OTHER_EXPENSES');
  const sumAmt = (arr) => arr.reduce((s, x) => s + (Number(x.totalClaimedAmount || x.claimedAmount || 0)), 0);

  const elAllC = document.getElementById('admin-part-all-count');
  const elAllA = document.getElementById('admin-part-all-amt');
  const elSiteC = document.getElementById('admin-part-site-count');
  const elSiteA = document.getElementById('admin-part-site-amt');
  const elOtherC = document.getElementById('admin-part-other-count');
  const elOtherA = document.getElementById('admin-part-other-amt');

  if (elAllC) elAllC.innerText = filtered.length;
  if (elAllA) elAllA.innerText = 'Rs. ' + sumAmt(filtered).toLocaleString();
  if (elSiteC) elSiteC.innerText = sitePartitionBills.length;
  if (elSiteA) elSiteA.innerText = 'Rs. ' + sumAmt(sitePartitionBills).toLocaleString();
  if (elOtherC) elOtherC.innerText = otherPartitionBills.length;
  if (elOtherA) elOtherA.innerText = 'Rs. ' + sumAmt(otherPartitionBills).toLocaleString();

  // Apply selected 2-category partition (SITE vs OTHER_EXPENSES)
  if (currentAdminBillPartition === 'SITE') {
    filtered = sitePartitionBills;
  } else if (currentAdminBillPartition === 'OTHER_EXPENSES') {
    filtered = otherPartitionBills;
  }

  // Apply Statement Cross-Check filter (ALL | ADJUSTED | NOT_ADJUSTED)
  if (currentAdminCrossCheckResult && currentAdminCrossCheckFilter !== 'ALL') {
    const adjMap = currentAdminCrossCheckResult.adjustedBillMap || {};
    const unadjSet = new Set(currentAdminCrossCheckResult.unadjustedBillIds || []);
    if (currentAdminCrossCheckFilter === 'ADJUSTED') {
      filtered = filtered.filter(b => Boolean(adjMap[String(b.id)]));
    } else if (currentAdminCrossCheckFilter === 'NOT_ADJUSTED') {
      filtered = filtered.filter(b => !adjMap[String(b.id)] && unadjSet.has(String(b.id)));
    }
  }

  // 2. Compute dynamic stats on filtered set (Total, Pending, Verified, Approved, Rejected, Duplicates)
  const totalBillsCount = filtered.length;
  let totalClaimedAmount = 0;
  let pendingCount = 0;
  let pendingClaimedAmount = 0;
  let verifiedCount = 0;
  let verifiedApprovedAmount = 0;
  let approvedCount = 0;
  let approvedAmount = 0;
  let rejectedCount = 0;
  let rejectedAmount = 0;
  let duplicateCount = 0;
  let duplicateAmount = 0;

  filtered.forEach(b => {
    const claimed = Number(b.totalClaimedAmount || 0);
    const verified = Number(b.totalVerifiedAmount !== null && b.totalVerifiedAmount !== undefined ? b.totalVerifiedAmount : (b.verifiedAmount || 0));
    const approved = Number(b.totalApprovedAmount !== null && b.totalApprovedAmount !== undefined ? b.totalApprovedAmount : (b.approvedAmount || 0));

    totalClaimedAmount += claimed;

    if (b.status === 'SUBMITTED' || b.status === 'PENDING_VERIFICATION' || b.status === 'PARTIALLY_VERIFIED') {
      pendingCount++;
      pendingClaimedAmount += claimed;
    } else if (b.status === 'VERIFIED' || b.status === 'PARTIALLY_APPROVED') {
      verifiedCount++;
      verifiedApprovedAmount += verified;
    } else if (b.status === 'APPROVED') {
      approvedCount++;
      approvedAmount += approved;
    } else if (b.status === 'REJECTED') {
      rejectedCount++;
      rejectedAmount += claimed;
    }

    const isDup = Boolean(b.isDuplicate || (b.duplicateVerification && b.duplicateVerification.isDuplicate));
    if (isDup && b.status !== 'REJECTED') {
      duplicateCount++;
      duplicateAmount += claimed;
    }
  });

  // Update stat cards in DOM
  const totalEl = document.getElementById('bill-stat-total');
  if (totalEl) totalEl.innerText = totalBillsCount.toLocaleString();
  const totalAmtEl = document.getElementById('bill-stat-total-amount');
  if (totalAmtEl) totalAmtEl.innerText = 'PKR ' + totalClaimedAmount.toLocaleString();

  const pendingEl = document.getElementById('bill-stat-pending');
  if (pendingEl) pendingEl.innerText = pendingCount.toLocaleString();
  const pendingAmtEl = document.getElementById('bill-stat-pending-amount');
  if (pendingAmtEl) pendingAmtEl.innerText = 'PKR ' + pendingClaimedAmount.toLocaleString();

  const verifiedEl = document.getElementById('bill-stat-verified');
  if (verifiedEl) verifiedEl.innerText = verifiedCount.toLocaleString();
  const verifiedAmtEl = document.getElementById('bill-stat-verified-amount');
  if (verifiedAmtEl) verifiedAmtEl.innerText = 'PKR ' + verifiedApprovedAmount.toLocaleString();

  const approvedEl = document.getElementById('bill-stat-approved');
  if (approvedEl) approvedEl.innerText = approvedCount.toLocaleString();
  const approvedAmtEl = document.getElementById('bill-stat-approved-amount');
  if (approvedAmtEl) approvedAmtEl.innerText = 'PKR ' + approvedAmount.toLocaleString();

  const rejectedEl = document.getElementById('bill-stat-rejected');
  if (rejectedEl) rejectedEl.innerText = rejectedCount.toLocaleString();
  const rejectedAmtEl = document.getElementById('bill-stat-rejected-amount');
  if (rejectedAmtEl) rejectedAmtEl.innerText = 'PKR ' + rejectedAmount.toLocaleString();

  const dupEl = document.getElementById('bill-stat-duplicates');
  if (dupEl) dupEl.innerText = duplicateCount.toLocaleString();
  const dupAmtEl = document.getElementById('bill-stat-duplicates-amount');
  if (dupAmtEl) dupAmtEl.innerText = 'PKR ' + duplicateAmount.toLocaleString();

  const dupBadge = document.getElementById('badge-duplicates-count');
  if (dupBadge) {
    if (duplicateCount > 0) {
      dupBadge.innerText = duplicateCount;
      dupBadge.style.display = 'inline-block';
    } else {
      dupBadge.style.display = 'none';
    }
  }

  // 3. Filter by Status tab
  let rowsToRender = filtered;
  if (currentAdminBillFilter === 'PENDING_VERIFICATION') {
    rowsToRender = rowsToRender.filter(b => b.status === 'PENDING_VERIFICATION' || b.status === 'SUBMITTED' || b.status === 'PARTIALLY_VERIFIED');
  } else if (currentAdminBillFilter === 'VERIFIED') {
    rowsToRender = rowsToRender.filter(b => b.status === 'VERIFIED' || b.status === 'PARTIALLY_APPROVED');
  } else if (currentAdminBillFilter === 'DUPLICATE') {
    rowsToRender = rowsToRender.filter(b => b.isDuplicate || (b.duplicateVerification && b.duplicateVerification.isDuplicate));
  } else if (currentAdminBillFilter === 'UNLINKED') {
    rowsToRender = rowsToRender.filter(b => (b.ticketSelectionMode || 'UNLINKED') !== 'LINKED');
  } else if (currentAdminBillFilter === 'SYNC_FAILED') {
    rowsToRender = rowsToRender.filter(b => b.ticketSelectionMode === 'LINKED' && b.integrationSyncStatus === 'SYNC_FAILED');
  } else if (currentAdminBillFilter !== 'ALL') {
    rowsToRender = rowsToRender.filter(b => b.status === currentAdminBillFilter);
  }

  currentAdminFilteredBills = rowsToRender;
  renderAdminBillSummaryPanels(rowsToRender);

  if (!rowsToRender.length) {
    tbody.innerHTML = '<tr><td colspan="10" class="table-empty">No bills found matching current filter.</td></tr>';
    return;
  }

  // 4. Render rows (grouped by employee)
  const groupedBills = {};
  rowsToRender.forEach(bill => {
    const empId = bill.employeeId || 'unknown';
    if (!groupedBills[empId]) groupedBills[empId] = [];
    groupedBills[empId].push(bill);
  });

  Object.keys(groupedBills).forEach(empId => {
    let empTotalClaimed = 0;
    let empTotalVerified = 0;
    let empTotalApproved = 0;
    let empName = 'Unknown Employee';

    groupedBills[empId].forEach(bill => {
      empName = bill.employeeName || empName;
      const claimed = Number(bill.totalClaimedAmount || 0);
      const verifiedAmt = bill.totalVerifiedAmount !== null && bill.totalVerifiedAmount !== undefined ? bill.totalVerifiedAmount : bill.verifiedAmount;
      const verified = Number(verifiedAmt || 0);
      const approvedAmt = bill.totalApprovedAmount !== null && bill.totalApprovedAmount !== undefined ? bill.totalApprovedAmount : bill.approvedAmount;
      const approved = Number(approvedAmt || 0);
      
      empTotalClaimed += claimed;
      empTotalVerified += verified;
      empTotalApproved += approved;

      const tr = document.createElement('tr');
      const catValues = bill.categories && typeof bill.categories === 'object' ? Object.values(bill.categories) : [];
      const resolvedVerBy = bill.verifiedBy || catValues.find(c => c && c.verifiedBy)?.verifiedBy || null;
      const resolvedAppBy = bill.approvedBy || catValues.find(c => c && c.approvedBy)?.approvedBy || null;
      const badgeHtml = getBillStatusBadgeHtml(bill.status);
      const verifiedTxt = verifiedAmt !== null && verifiedAmt !== undefined
        ? `<div>Rs. ${verifiedAmt.toLocaleString()}</div>${resolvedVerBy ? `<div style="font-size:0.7rem; color:#93c5fd; font-weight:500;">by ${escapeHtml(resolvedVerBy)}</div>` : ''}`
        : '—';
      const approvedTxt = approvedAmt !== null && approvedAmt !== undefined
        ? `<div>Rs. ${approvedAmt.toLocaleString()}</div>${resolvedAppBy ? `<div style="font-size:0.7rem; color:#86efac; font-weight:500;">by ${escapeHtml(resolvedAppBy)}</div>` : ''}`
        : '—';

      const isDup = Boolean(bill.isDuplicate || (bill.duplicateVerification && bill.duplicateVerification.isDuplicate));
      let dupBadgeHtml = '';
      if (isDup) {
        tr.style.backgroundColor = 'rgba(239, 68, 68, 0.06)';
        tr.style.borderLeft = '3px solid #ef4444';
        const matchCount = (bill.duplicateMatches && bill.duplicateMatches.length) || (bill.duplicateVerification && bill.duplicateVerification.matchCount) || 1;
        const firstMatch = (bill.duplicateMatches && bill.duplicateMatches[0]) || (bill.duplicateVerification && bill.duplicateVerification.matches && bill.duplicateVerification.matches[0]);
        const matchTitle = firstMatch ? `Duplicate Alert: Matches ${firstMatch.billNumber} (${firstMatch.matchType || 'Same Branch & Amount'})` : 'Potential Duplicate Bill';
        dupBadgeHtml = `
          <div style="margin-top: 3px;">
            <span class="badge" onclick="event.stopPropagation(); openAdminBillModal('${bill.id}')" title="${escapeHtml(matchTitle)}" style="background: rgba(239,68,68,0.22); border: 1px solid #ef4444; color: #fca5a5; font-size: 0.7rem; padding: 2px 5px; border-radius: 4px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 3px;">
              <span>⚠️</span> DUPLICATE (${matchCount})
            </span>
          </div>`;
      }

      // Receipt previews
      let attachmentsHtml = '<span class="text-muted" style="font-size:0.8rem;">—</span>';
      const atts = Array.isArray(bill.attachments) ? bill.attachments : [];
      if (atts.length > 0) {
        const badges = atts.map((att, idx) => {
          const isPdf = att.isPdf || att.type === 'application/pdf' || (att.name && att.name.toLowerCase().endsWith('.pdf'));
          const dlBtn = `<button type="button" class="btn btn-sm" onclick="event.stopPropagation(); downloadAdminBillAttachment('${bill.id}', ${idx})" title="Download ${escapeHtml(att.name || 'Receipt')}" style="padding:0.15rem 0.35rem; font-size:0.72rem; background:rgba(16,185,129,0.2); border:1px solid rgba(52,211,153,0.5); color:#6ee7b7; border-radius:5px; cursor:pointer;">⬇</button>`;
          if (isPdf) {
            return `<span style="display:inline-flex; align-items:center; gap:3px;"><button type="button" class="btn btn-sm" onclick="event.stopPropagation(); previewBillPdfFromTable('${bill.id}', ${idx})" title="${escapeHtml(att.name || 'PDF Document')}" style="padding:0.2rem 0.45rem; font-size:0.75rem; background:rgba(239,68,68,0.2); border:1px solid #ef4444; color:#fca5a5; border-radius:6px; display:inline-flex; align-items:center; gap:0.25rem; font-weight:600; cursor:pointer;">
              <span>📄</span> PDF
            </button>${dlBtn}</span>`;
          } else if (att.dataUrl) {
            return `<span style="display:inline-flex; align-items:center; gap:3px;"><img src="${att.dataUrl}" alt="${escapeHtml(att.name || 'Receipt')}" onclick="event.stopPropagation(); openPhotoModal('${att.dataUrl}')" title="${escapeHtml(att.name || 'Click to view receipt')}" style="width:34px; height:34px; object-fit:cover; border-radius:6px; border:1px solid rgba(255,255,255,0.25); cursor:pointer; vertical-align:middle;" />${dlBtn}</span>`;
          } else {
            return `<span style="display:inline-flex; align-items:center; gap:3px;"><button type="button" class="btn btn-sm" onclick="event.stopPropagation(); openAdminBillModal('${bill.id}')" title="Click to view attachment in details modal" style="padding:0.2rem 0.45rem; font-size:0.75rem; background:rgba(56,189,248,0.2); border:1px solid #38bdf8; color:#7dd3fc; border-radius:6px; display:inline-flex; align-items:center; gap:0.25rem; font-weight:600; cursor:pointer;">
              <span>📎</span> ${escapeHtml(att.name || 'Receipt')}
            </button>${dlBtn}</span>`;
          }
        });
        attachmentsHtml = `<div style="display:flex; align-items:center; gap:0.35rem; flex-wrap:wrap;">${badges.join('')}</div>`;
      }

      let btnLabel = 'View Details';
      if (isDup && (bill.status === 'SUBMITTED' || bill.status === 'PENDING_VERIFICATION' || bill.status === 'PARTIALLY_VERIFIED')) {
        btnLabel = '⚠️ Review Duplicate';
      } else if (bill.status === 'SUBMITTED' || bill.status === 'PENDING_VERIFICATION' || bill.status === 'PARTIALLY_VERIFIED') {
        btnLabel = 'Review & Verify';
      } else if (bill.status === 'VERIFIED' || bill.status === 'PARTIALLY_APPROVED') {
        btnLabel = 'Approve / Review';
      }

      const isLinked = bill.ticketSelectionMode === 'LINKED' && bill.externalTicketSerialNo;
      const syncStatus = String(bill.integrationSyncStatus || (isLinked ? 'PENDING_SYNC' : 'UNLINKED_LOCAL')).toUpperCase();
      let syncBadgeHtml = '';
      if (isLinked) {
        const sColor = syncStatus === 'SYNCED' ? '#4ade80' : (syncStatus === 'SYNC_FAILED' ? '#f87171' : '#fbbf24');
        syncBadgeHtml = `<div style="margin-top:3px; font-size:0.7rem; color:${sColor}; font-weight:700;">🎫 TKT #${escapeHtml(bill.externalTicketSerialNo)} • ${escapeHtml(syncStatus)}</div>`;
      } else {
        syncBadgeHtml = `<div style="margin-top:3px; font-size:0.7rem; color:#94a3b8;">🔓 UNLINKED</div>`;
      }

      const billMainCat = getBillMainCategory(bill);
      const catPartitionBadgeHtml = billMainCat === 'OTHER_EXPENSES'
        ? `<div style="margin-top:3px;"><span style="font-size:0.68rem; font-weight:800; padding:1px 6px; border-radius:999px; background:rgba(251,146,60,0.2); border:1px solid rgba(251,146,60,0.5); color:#fdba74;">🧾 Other Expenses</span></div>`
        : `<div style="margin-top:3px;"><span style="font-size:0.68rem; font-weight:800; padding:1px 6px; border-radius:999px; background:rgba(56,189,248,0.18); border:1px solid rgba(56,189,248,0.45); color:#7dd3fc;">🏗️ Site</span></div>`;

      // Green = ADJUSTED / Red = NOT ADJUSTED highlight from Statement/Screenshot Cross-Check
      let crossCheckBadgeHtml = '';
      if (currentAdminCrossCheckResult) {
        const adjInfo = (currentAdminCrossCheckResult.adjustedBillMap || {})[String(bill.id)];
        const unadjSet = new Set(currentAdminCrossCheckResult.unadjustedBillIds || []);
        if (adjInfo) {
          tr.style.backgroundColor = 'rgba(16, 185, 129, 0.13)';
          tr.style.borderLeft = '4px solid #22c55e';
          crossCheckBadgeHtml = `<div style="margin-top:3px;"><span style="font-size:0.7rem; font-weight:800; padding:2px 6px; border-radius:4px; background:rgba(16,185,129,0.25); border:1px solid #22c55e; color:#4ade80;" title="${escapeHtml(adjInfo.txDescription || '')}">✅ ADJUSTED (${escapeHtml(adjInfo.txDate)} • Rs. ${Number(adjInfo.txAmount || 0).toLocaleString()})</span></div>`;
        } else if (unadjSet.has(String(bill.id))) {
          tr.style.backgroundColor = 'rgba(239, 68, 68, 0.10)';
          tr.style.borderLeft = '4px solid #ef4444';
          crossCheckBadgeHtml = `<div style="margin-top:3px;"><span style="font-size:0.7rem; font-weight:800; padding:2px 6px; border-radius:4px; background:rgba(239,68,68,0.25); border:1px solid #ef4444; color:#fca5a5;">❌ NOT ADJUSTED</span></div>`;
        }
      }

      tr.innerHTML = `
        <td>
          <strong style="color:#38bdf8;">${bill.billNumber}</strong>
          ${catPartitionBadgeHtml}
          ${crossCheckBadgeHtml}
          ${syncBadgeHtml}
          ${dupBadgeHtml}
        </td>
        <td>${bill.billDate || bill.date || '—'}</td>
        <td>${escapeHtml(bill.employeeName)}</td>
        <td>${escapeHtml(bill.siteName || '—')}</td>
        <td><strong>Rs. ${(bill.totalClaimedAmount || 0).toLocaleString()}</strong></td>
        <td style="color:#60a5fa;">${verifiedTxt}</td>
        <td style="color:#4ade80;">${approvedTxt}</td>
        <td>${attachmentsHtml}</td>
        <td>${badgeHtml}</td>
        <td>
          <div style="display:flex; gap:0.35rem; flex-wrap:wrap; align-items:center;">
            <button type="button" class="btn btn-sm ${isDup ? 'btn-danger' : 'btn-primary'}" onclick="openAdminBillModal('${bill.id}')">
              ${btnLabel}
            </button>
            <button type="button" class="btn btn-sm btn-secondary" onclick="event.stopPropagation(); downloadSingleAdminBillPdf('${bill.id}')" title="Download Bill PDF Voucher" style="color:#6ee7b7; border-color:rgba(52,211,153,0.45); font-weight:700;">
              ⬇ PDF
            </button>
            ${isLinked && syncStatus === 'SYNC_FAILED' ? `<button type="button" class="btn btn-sm btn-secondary" onclick="event.stopPropagation(); retrySingleBillSync('${bill.id}')" title="Retry failed Accounts sync" style="color:#f87171; border-color:rgba(248,113,113,0.45);">↻ Retry</button>` : ''}
            ${!isLinked ? `<button type="button" class="btn btn-sm btn-secondary" onclick="event.stopPropagation(); openAdminBillModal('${bill.id}')" title="Link to Accounts Ticket">🔗 Link</button>` : ''}
          </div>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Add summary row for this employee
    const summaryTr = document.createElement('tr');
    summaryTr.style.backgroundColor = 'rgba(56, 189, 248, 0.05)';
    summaryTr.innerHTML = `
      <td colspan="4" style="text-align: right; font-weight: bold; color: #38bdf8; padding-right: 1rem;">Total for ${escapeHtml(empName)}:</td>
      <td style="font-weight: bold; color: #f8fafc;">Rs. ${empTotalClaimed.toLocaleString()}</td>
      <td style="font-weight: bold; color: #60a5fa;">Rs. ${empTotalVerified.toLocaleString()}</td>
      <td style="font-weight: bold; color: #4ade80;">Rs. ${empTotalApproved.toLocaleString()}</td>
      <td colspan="3"></td>
    `;
    tbody.appendChild(summaryTr);
  });
}

function updateAdminPendingBillsBadgeAndAlert(stats) {
  const pendingCount = stats ? (stats.pendingVerificationCount || 0) : 0;

  const sidebarBadge = document.getElementById('badge-pending-bills');
  if (sidebarBadge) {
    if (pendingCount > 0) {
      sidebarBadge.innerText = pendingCount > 9 ? '9+' : String(pendingCount);
      sidebarBadge.style.display = 'inline-block';
    } else {
      sidebarBadge.style.display = 'none';
    }
  }

  const alertCard = document.getElementById('admin-pending-bills-alert-card');
  const countEl = document.getElementById('admin-pending-bills-count');
  if (alertCard) {
    if (pendingCount > 0) {
      alertCard.classList.remove('hidden');
      if (countEl) countEl.innerText = pendingCount;
    } else {
      alertCard.classList.add('hidden');
    }
  }
}

async function updateAdminPendingBillsNotification() {
  try {
    const stats = await API.getBillStats();
    updateAdminPendingBillsBadgeAndAlert(stats);

    const listEl = document.getElementById('admin-pending-bills-list');
    if (listEl && stats.pendingVerificationCount > 0) {
      const res = await API.getBills({ status: 'PENDING_VERIFICATION' });
      const pendingBills = (res && res.bills) || [];
      listEl.innerHTML = '';
      pendingBills.slice(0, 5).forEach(b => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; background:rgba(0,0,0,0.25); padding:0.6rem 0.9rem; border-radius:8px; font-size:0.85rem; border:1px solid rgba(239,68,68,0.2);';
        row.innerHTML = `
          <div>
            <strong style="color:#38bdf8;">${b.billNumber}</strong> — 
            <span>${escapeHtml(b.employeeName)}</span> • 
            <span style="color:#4ade80; font-weight:700;">Rs. ${(b.totalClaimedAmount || 0).toLocaleString()}</span>
            <span class="text-muted">(${escapeHtml(b.siteName || 'Site')})</span>
          </div>
          <button type="button" class="btn btn-sm btn-primary" onclick="openAdminBillModal('${b.id}')">
            Review & Verify
          </button>
        `;
        listEl.appendChild(row);
      });
      if (pendingBills.length > 5) {
        const more = document.createElement('div');
        more.className = 'text-muted';
        more.style.fontSize = '0.8rem';
        more.innerText = `+ ${pendingBills.length - 5} more pending bills...`;
        listEl.appendChild(more);
      }
    }
  } catch (err) {
    // Silently ignore background polling errors
  }
}

const BILL_EXPENSE_CATEGORIES_CLIENT = [
  { key: 'transportation', label: 'Transportation' },
  { key: 'material', label: 'Material' },
  { key: 'labour', label: 'Labour' },
  { key: 'accommodation', label: 'Accommodation' },
  { key: 'other', label: 'Other' }
];

let currentActiveCategoryKey = null;
let currentActiveCategoryAction = null;
let currentActiveAdminBillIsReadOnly = false;

function renderBillCategoriesTable(bill, isReadOnly) {
  const tbody = document.getElementById('admin-bill-categories-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  const thActions = document.getElementById('th-bill-cat-actions');
  if (thActions) {
    thActions.innerText = isReadOnly ? 'Status' : 'Actions';
  }

  const categories = bill.categories || {};
  BILL_EXPENSE_CATEGORIES_CLIENT.forEach(c => {
    const cat = categories[c.key] || {
      name: c.label,
      claimedAmount: 0,
      verifiedAmount: null,
      approvedAmount: null,
      status: 'SUBMITTED'
    };

    const claimed = Number(cat.claimedAmount || 0);
    const isZeroClaimed = claimed === 0;

    const isCatRejected = cat.status === 'REJECTED' || cat.approvalStatus === 'REJECTED' || cat.verificationStatus === 'REJECTED';
    const isCatApproved = !isCatRejected && (cat.status === 'APPROVED' || cat.approvalStatus === 'APPROVED');
    const isCatVerified = !isCatRejected && !isCatApproved && (cat.status === 'VERIFIED' || cat.verificationStatus === 'VERIFIED');

    let subNote = '';
    if (isCatRejected && (cat.rejectionReason || cat.rejectedBy)) {
      subNote = `<div style="font-size:0.75rem; color:#f87171; margin-top:2px;">Rej: ${escapeHtml(cat.rejectionReason || 'Rejected')}${cat.rejectedBy ? ` (${escapeHtml(cat.rejectedBy)})` : ''}</div>`;
    } else if (isCatApproved && (cat.approvedComment || cat.approvalComment || cat.approvedBy)) {
      subNote = `<div style="font-size:0.75rem; color:#86efac; margin-top:2px;">Appr: ${escapeHtml(cat.approvedComment || cat.approvalComment || 'Approved')}${cat.approvedBy ? ` (${escapeHtml(cat.approvedBy)})` : ''}</div>`;
    } else if (isCatVerified && (cat.verifiedComment || cat.verificationComment || cat.verifiedBy)) {
      subNote = `<div style="font-size:0.75rem; color:#93c5fd; margin-top:2px;">Ver: ${escapeHtml(cat.verifiedComment || cat.verificationComment || 'Verified')}${cat.verifiedBy ? ` (${escapeHtml(cat.verifiedBy)})` : ''}</div>`;
    }

    let verifiedCell = '';
    if (isZeroClaimed) {
      verifiedCell = '<span class="text-muted" style="font-size:0.8rem;">— (N/A)</span>';
    } else if (isCatRejected) {
      verifiedCell = '<span class="badge-bill-rejected" style="font-size:0.75rem;">Rejected (Rs. 0)</span>';
    } else if (cat.verifiedAmount !== null && cat.verifiedAmount !== undefined) {
      verifiedCell = `<span style="color:#60a5fa; font-weight:700;">Rs. ${Number(cat.verifiedAmount).toLocaleString()}</span>`;
    } else {
      verifiedCell = '<span class="badge-bill-submitted" style="font-size:0.75rem;">Pending</span>';
    }

    let approvedCell = '';
    if (isZeroClaimed) {
      approvedCell = '<span class="text-muted" style="font-size:0.8rem;">— (N/A)</span>';
    } else if (isCatRejected) {
      approvedCell = '<span class="badge-bill-rejected" style="font-size:0.75rem;">Rejected (Rs. 0)</span>';
    } else if (isCatApproved && cat.approvedAmount !== null && cat.approvedAmount !== undefined) {
      approvedCell = `<span style="color:#4ade80; font-weight:700;">Rs. ${Number(cat.approvedAmount).toLocaleString()}</span>`;
    } else {
      approvedCell = '<span class="text-muted" style="font-size:0.8rem;">—</span>';
    }

    let actionsCell = '';
    if (isZeroClaimed) {
      actionsCell = '<span class="text-muted" style="font-size:0.75rem;">N/A</span>';
    } else if (isCatRejected) {
      actionsCell = '<span class="badge-bill-rejected" style="font-size:0.75rem;">✖ Rejected</span>';
    } else if (isCatApproved) {
      actionsCell = '<span class="badge-bill-approved" style="font-size:0.75rem;">★ Approved</span>';
    } else if (isReadOnly) {
      if (isCatVerified) {
        actionsCell = '<span class="badge-bill-verified" style="font-size:0.75rem;">✓ Verified</span>';
      } else {
        actionsCell = '<span class="badge-bill-submitted" style="font-size:0.75rem;">● Pending</span>';
      }
    } else {
      if (bill.status === 'APPROVED') {
        actionsCell = '<span class="badge-bill-approved" style="font-size:0.75rem;">★ Approved</span>';
      } else if (bill.status === 'REJECTED') {
        actionsCell = '<span class="badge-bill-rejected" style="font-size:0.75rem;">✖ Bill Rejected</span>';
      } else if (isCatVerified) {
        actionsCell = `
          <div style="display:flex; gap:0.3rem; justify-content:center; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-success" style="padding:0.25rem 0.6rem; font-size:0.75rem; font-weight:600;" onclick="openCategoryActionBox('${c.key}', 'approve')">Approve</button>
            <button type="button" class="btn btn-sm btn-secondary" style="padding:0.25rem 0.5rem; font-size:0.75rem;" onclick="openCategoryActionBox('${c.key}', 'verify')">Re-verify</button>
            <button type="button" class="btn btn-sm btn-danger" style="padding:0.25rem 0.5rem; font-size:0.75rem;" onclick="openCategoryActionBox('${c.key}', 'reject')">Reject</button>
          </div>
        `;
      } else {
        actionsCell = `
          <div style="display:flex; gap:0.3rem; justify-content:center; flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" style="padding:0.25rem 0.75rem; font-size:0.75rem; font-weight:600;" onclick="openCategoryActionBox('${c.key}', 'verify')">Verify</button>
            <button type="button" class="btn btn-sm btn-danger" style="padding:0.25rem 0.5rem; font-size:0.75rem;" onclick="openCategoryActionBox('${c.key}', 'reject')">Reject</button>
          </div>
        `;
      }
    }

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="vertical-align:middle;">
        <strong style="color:#f8fafc;">${escapeHtml(cat.name || c.label)}</strong>
        ${subNote}
      </td>
      <td style="text-align:right; vertical-align:middle; font-weight:600;">Rs. ${claimed.toLocaleString()}</td>
      <td style="text-align:right; vertical-align:middle;">${verifiedCell}</td>
      <td style="text-align:right; vertical-align:middle;">${approvedCell}</td>
      <td style="text-align:center; vertical-align:middle;">${actionsCell}</td>
    `;
    tbody.appendChild(tr);
  });

  const totClaimed = document.getElementById('admin-bill-modal-total-claimed');
  if (totClaimed) totClaimed.innerText = (bill.totalClaimedAmount || 0).toLocaleString();

  const totVerified = document.getElementById('admin-bill-modal-total-verified');
  const verAmt = bill.totalVerifiedAmount !== null && bill.totalVerifiedAmount !== undefined ? bill.totalVerifiedAmount : (bill.verifiedAmount || 0);
  if (totVerified) totVerified.innerText = Number(verAmt).toLocaleString();

  const totApproved = document.getElementById('admin-bill-modal-total-approved');
  const apprAmt = bill.totalApprovedAmount !== null && bill.totalApprovedAmount !== undefined ? bill.totalApprovedAmount : (bill.approvedAmount || 0);
  if (totApproved) totApproved.innerText = Number(apprAmt).toLocaleString();

  const totBadge = document.getElementById('admin-bill-modal-total-status-badge');
  if (totBadge) totBadge.innerHTML = getBillStatusBadgeHtml(bill.status);
}

function showCatActionError(msg) {
  const errBox = document.getElementById('cat-action-inline-error');
  if (errBox) {
    errBox.innerHTML = `⚠️ <strong>Validation:</strong> ${escapeHtml(msg)}`;
    errBox.classList.remove('hidden');
    errBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  showToast(msg, 'error');
}

function clearCatActionError() {
  const errBox = document.getElementById('cat-action-inline-error');
  if (errBox) {
    errBox.classList.add('hidden');
    errBox.innerHTML = '';
  }
}

function openCategoryActionBox(catKey, actionType) {
  if (!currentActiveAdminBillData) return;
  const bill = currentActiveAdminBillData;
  const cat = (bill.categories && bill.categories[catKey]) || {
    name: catKey,
    claimedAmount: 0,
    verifiedAmount: null,
    approvedAmount: null
  };

  currentActiveCategoryKey = catKey;
  currentActiveCategoryAction = actionType;

  const box = document.getElementById('admin-bill-cat-action-box');
  if (!box) return;
  box.classList.remove('hidden');
  clearCatActionError();

  const catNameEl = document.getElementById('cat-action-catname');
  if (catNameEl) catNameEl.innerText = cat.name || catKey;

  const catClaimedEl = document.getElementById('cat-action-claimed');
  if (catClaimedEl) catClaimedEl.innerText = 'Rs. ' + (cat.claimedAmount || 0).toLocaleString();

  const verWrap = document.getElementById('cat-action-verified-wrapper');
  const catVerEl = document.getElementById('cat-action-verified');
  if (actionType === 'approve') {
    if (verWrap) verWrap.style.display = 'block';
    const vAmt = cat.verifiedAmount !== null && cat.verifiedAmount !== undefined ? cat.verifiedAmount : (cat.claimedAmount || 0);
    if (catVerEl) catVerEl.innerText = 'Rs. ' + Number(vAmt).toLocaleString();
  } else {
    if (verWrap) verWrap.style.display = 'none';
  }

  const vFields = document.getElementById('cat-action-verify-fields');
  const aFields = document.getElementById('cat-action-approve-fields');
  const rFields = document.getElementById('cat-action-reject-fields');
  const titleEl = document.getElementById('cat-action-title');

  if (vFields) vFields.classList.add('hidden');
  if (aFields) aFields.classList.add('hidden');
  if (rFields) rFields.classList.add('hidden');

  if (actionType === 'verify') {
    if (titleEl) titleEl.innerHTML = `🔍 Verify Expense: <span style="color:#fff; margin-left:4px;">${escapeHtml(cat.name || catKey)}</span>`;
    if (vFields) vFields.classList.remove('hidden');
    const maxEl = document.getElementById('cat-verify-max-claimed');
    if (maxEl) maxEl.innerText = (cat.claimedAmount || 0).toLocaleString();
    const input = document.getElementById('cat-verify-amount-input');
    if (input) {
      input.max = cat.claimedAmount || 0;
      input.value = cat.verifiedAmount !== null && cat.verifiedAmount !== undefined ? cat.verifiedAmount : (cat.claimedAmount || 0);
      input.style.borderColor = '';
      input.oninput = () => {
        const val = parseFloat(input.value);
        const maxVal = Number(cat.claimedAmount || 0);
        if (!isNaN(val) && val > maxVal) {
          showCatActionError(`Verified amount (Rs. ${val.toLocaleString()}) cannot exceed claimed amount (Rs. ${maxVal.toLocaleString()}). Maximum allowed is Rs. ${maxVal.toLocaleString()}.`);
          input.style.borderColor = '#ef4444';
        } else {
          clearCatActionError();
          input.style.borderColor = '';
        }
      };
      setTimeout(() => input.focus(), 50);
    }
    const cInput = document.getElementById('cat-verify-comment-input');
    if (cInput) cInput.value = cat.verifiedComment || '';
  } else if (actionType === 'approve') {
    if (titleEl) titleEl.innerHTML = `★ Senior Admin Approve: <span style="color:#fff; margin-left:4px;">${escapeHtml(cat.name || catKey)}</span>`;
    if (aFields) aFields.classList.remove('hidden');
    const maxEl = document.getElementById('cat-approve-max-verified');
    const maxVal = cat.verifiedAmount !== null && cat.verifiedAmount !== undefined ? cat.verifiedAmount : (cat.claimedAmount || 0);
    if (maxEl) maxEl.innerText = Number(maxVal).toLocaleString();
    const input = document.getElementById('cat-approve-amount-input');
    if (input) {
      input.max = maxVal;
      input.value = cat.approvedAmount !== null && cat.approvedAmount !== undefined ? cat.approvedAmount : maxVal;
      input.style.borderColor = '';
      input.oninput = () => {
        const val = parseFloat(input.value);
        if (!isNaN(val) && val > maxVal) {
          showCatActionError(`Approved amount (Rs. ${val.toLocaleString()}) cannot exceed verified amount (Rs. ${Number(maxVal).toLocaleString()}). Maximum allowed is Rs. ${Number(maxVal).toLocaleString()}.`);
          input.style.borderColor = '#ef4444';
        } else {
          clearCatActionError();
          input.style.borderColor = '';
        }
      };
      setTimeout(() => input.focus(), 50);
    }
    const pInput = document.getElementById('cat-approve-senior-passcode');
    if (pInput) pInput.value = '';
    const cInput = document.getElementById('cat-approve-comment-input');
    if (cInput) cInput.value = cat.approvedComment || '';
  } else if (actionType === 'reject') {
    if (titleEl) titleEl.innerHTML = `✖ Reject Category: <span style="color:#ef4444; margin-left:4px;">${escapeHtml(cat.name || catKey)}</span>`;
    if (rFields) rFields.classList.remove('hidden');
    const rInput = document.getElementById('cat-reject-reason-input');
    if (rInput) {
      rInput.value = cat.rejectionReason || '';
      setTimeout(() => rInput.focus(), 50);
    }
  }

  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function closeCategoryActionBox() {
  const box = document.getElementById('admin-bill-cat-action-box');
  if (box) box.classList.add('hidden');
  clearCatActionError();
  currentActiveCategoryKey = null;
  currentActiveCategoryAction = null;
}

async function submitCategoryVerification() {
  if (!currentActiveAdminBillId || !currentActiveCategoryKey) return;
  const bill = currentActiveAdminBillData;
  const cat = (bill && bill.categories && bill.categories[currentActiveCategoryKey]) || {};
  const input = document.getElementById('cat-verify-amount-input');
  const cInput = document.getElementById('cat-verify-comment-input');
  const btn = document.getElementById('btn-submit-cat-verification');

  const verifiedAmount = parseFloat(input?.value);
  if (isNaN(verifiedAmount) || verifiedAmount < 0) {
    showCatActionError('Please enter a valid verified amount (0 or greater).');
    input?.focus();
    return;
  }
  const maxAllowed = Number(cat.claimedAmount || 0);
  if (verifiedAmount > maxAllowed) {
    showCatActionError(`Verified amount (Rs. ${verifiedAmount.toLocaleString()}) cannot exceed claimed amount (Rs. ${maxAllowed.toLocaleString()}). Please enter Rs. ${maxAllowed.toLocaleString()} or less.`);
    input?.focus();
    return;
  }

  clearCatActionError();
  if (btn) btn.disabled = true;
  try {
    const res = await API.verifyBillCategory(currentActiveAdminBillId, {
      category: currentActiveCategoryKey,
      verifiedAmount: verifiedAmount,
      verifiedComment: (cInput?.value || '').trim(),
      verificationComment: (cInput?.value || '').trim()
    });
    if (res && res.success) {
      showToast(`${cat.name || currentActiveCategoryKey} verified successfully!`, 'success');
      closeCategoryActionBox();
      await openAdminBillModal(currentActiveAdminBillId, currentActiveAdminBillIsReadOnly);
      await loadAdminBills();
    } else {
      showCatActionError((res && res.error) || 'Failed to verify category');
    }
  } catch (err) {
    showCatActionError('Error: ' + (err.message || 'Verification failed'));
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function submitCategoryApproval() {
  if (!currentActiveAdminBillId || !currentActiveCategoryKey) return;
  const bill = currentActiveAdminBillData;
  const cat = (bill && bill.categories && bill.categories[currentActiveCategoryKey]) || {};
  const input = document.getElementById('cat-approve-amount-input');
  const pInput = document.getElementById('cat-approve-senior-passcode');
  const cInput = document.getElementById('cat-approve-comment-input');
  const btn = document.getElementById('btn-submit-cat-approval');

  const seniorPasscode = (pInput?.value || '').trim();
  if (!seniorPasscode) {
    showCatActionError('Senior Admin Passcode is required to approve this category.');
    pInput?.focus();
    return;
  }

  const approvedAmount = parseFloat(input?.value);
  if (isNaN(approvedAmount) || approvedAmount < 0) {
    showCatActionError('Please enter a valid approved amount (0 or greater).');
    input?.focus();
    return;
  }
  const maxAllowed = cat.verifiedAmount !== null && cat.verifiedAmount !== undefined ? Number(cat.verifiedAmount) : Number(cat.claimedAmount || 0);
  if (approvedAmount > maxAllowed) {
    showCatActionError(`Approved amount (Rs. ${approvedAmount.toLocaleString()}) cannot exceed verified amount (Rs. ${maxAllowed.toLocaleString()}). Please enter Rs. ${maxAllowed.toLocaleString()} or less.`);
    input?.focus();
    return;
  }

  clearCatActionError();
  if (btn) btn.disabled = true;
  try {
    const res = await API.approveBillCategory(currentActiveAdminBillId, {
      category: currentActiveCategoryKey,
      approvedAmount: approvedAmount,
      approvedComment: (cInput?.value || '').trim(),
      approvalComment: (cInput?.value || '').trim(),
      seniorPasscode: seniorPasscode
    });
    if (res && res.success) {
      showToast(`${cat.name || currentActiveCategoryKey} approved successfully!`, 'success');
      closeCategoryActionBox();
      await openAdminBillModal(currentActiveAdminBillId, currentActiveAdminBillIsReadOnly);
      await loadAdminBills();
    } else {
      showCatActionError((res && res.error) || 'Failed to approve category');
    }
  } catch (err) {
    showCatActionError('Error: ' + (err.message || 'Approval failed'));
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function submitCategoryRejection() {
  if (!currentActiveAdminBillId || !currentActiveCategoryKey) return;
  const bill = currentActiveAdminBillData;
  const cat = (bill && bill.categories && bill.categories[currentActiveCategoryKey]) || {};
  const rInput = document.getElementById('cat-reject-reason-input');
  const btn = document.getElementById('btn-submit-cat-rejection');

  const reason = (rInput?.value || '').trim();
  if (!reason) {
    showCatActionError('Please enter a specific reason for rejecting this category.');
    rInput?.focus();
    return;
  }

  clearCatActionError();
  if (btn) btn.disabled = true;
  try {
    const res = await API.rejectBillCategory(currentActiveAdminBillId, {
      category: currentActiveCategoryKey,
      reason: reason,
      rejectionReason: reason
    });
    if (res && res.success) {
      showToast(`${cat.name || currentActiveCategoryKey} marked as rejected`, 'info');
      closeCategoryActionBox();
      await openAdminBillModal(currentActiveAdminBillId, currentActiveAdminBillIsReadOnly);
      await loadAdminBills();
    } else {
      showCatActionError((res && res.error) || 'Failed to reject category');
    }
  } catch (err) {
    showCatActionError('Error: ' + (err.message || 'Rejection failed'));
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleAdminRejectBill(source) {
  if (!currentActiveAdminBillId) return;
  const reason = prompt('Please enter the reason for rejecting this entire bill:');
  if (reason === null) return;
  if (!reason.trim()) {
    showToast('Rejection reason cannot be empty', 'error');
    return;
  }

  try {
    const res = await API.rejectBill(currentActiveAdminBillId, {
      reason: reason.trim()
    });
    if (res && res.success) {
      showToast('Bill rejected', 'info');
      await openAdminBillModal(currentActiveAdminBillId, currentActiveAdminBillIsReadOnly);
      await loadAdminBills();
    } else {
      showToast((res && res.error) || 'Rejection failed', 'error');
    }
  } catch (err) {
    showToast('Error: ' + (err.message || 'Rejection failed'), 'error');
  }
}

// ─── CLIENT DUPLICATE BILL VERIFICATION HELPERS ────────────────────────────

function areEmployeesMatchingClient(emp1Id, emp1Name, emp2Id, emp2Name) {
  const id1 = String(emp1Id || '').trim();
  const id2 = String(emp2Id || '').trim();
  if (id1 && id2 && id1 === id2) return true;

  const n1 = String(emp1Name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
  const n2 = String(emp2Name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, '');
  if (n1 && n2 && n1 === n2) return true;

  return false;
}

function getBillDuplicateVerificationClient(targetBill, allBills) {
  if (!targetBill || !Array.isArray(allBills)) return { isDuplicate: false, matches: [] };
  const matches = [];
  const targetTotal = Math.round(Number(targetBill.totalClaimedAmount) || 0);
  const targetSite = (targetBill.siteName || '').trim().toLowerCase();
  const targetDate = (targetBill.billDate || targetBill.date || '').slice(0, 10);
  const targetEmpId = String(targetBill.employeeId || '').trim();
  const targetEmpName = String(targetBill.employeeName || '').trim();

  for (const other of allBills) {
    if (!other || String(other.id) === String(targetBill.id) || String(other.billNumber) === String(targetBill.billNumber)) continue;
    const otherTotal = Math.round(Number(other.totalClaimedAmount) || 0);
    const otherSite = (other.siteName || '').trim().toLowerCase();
    const otherDate = (other.billDate || other.date || '').slice(0, 10);
    const otherEmpId = String(other.employeeId || '').trim();
    const otherEmpName = String(other.employeeName || '').trim();

    const cleanT = targetSite.replace(/[^a-z0-9]/g, '');
    const cleanO = otherSite.replace(/[^a-z0-9]/g, '');
    const branchMatch = Boolean(cleanT && cleanO && (cleanT === cleanO || cleanT.includes(cleanO) || cleanO.includes(cleanT)));
    const amountMatch = targetTotal > 0 && targetTotal === otherTotal;
    const empMatch = areEmployeesMatchingClient(targetEmpId, targetEmpName, otherEmpId, otherEmpName);
    const dateMatch = Boolean(targetDate && otherDate && targetDate === otherDate);

    // STRICT USER REQUIREMENT:
    // Only mark the bill as duplicate if Site Name, Employee Name, and Amount ALL THREE MATCH.
    if (branchMatch && empMatch && amountMatch) {
      const reasons = [
        `Matching Site/Branch: "${other.siteName}"`,
        `Same Employee: ${otherEmpName || otherEmpId}`,
        `Matching Claimed Amount: Rs. ${otherTotal.toLocaleString()}`
      ];
      const matchedCriteria = ['branch', 'employee', 'amount'];
      if (dateMatch) {
        matchedCriteria.push('billDate');
        reasons.push(`Same Bill Date: ${targetDate}`);
      }

      matches.push({
        billId: other.id,
        billNumber: other.billNumber,
        employeeId: other.employeeId,
        employeeName: other.employeeName,
        siteName: other.siteName,
        billDate: otherDate,
        totalClaimedAmount: otherTotal,
        status: other.status,
        severity: 'HIGH',
        matchType: dateMatch ? 'Duplicate: Site, Employee, Amount & Date Match' : 'Duplicate: Site, Employee & Amount Match',
        matchedCriteria,
        reasons
      });
    }
  }

  return {
    isDuplicate: matches.length > 0,
    severity: matches.length > 0 ? 'HIGH' : 'NONE',
    matchCount: matches.length,
    matches
  };
}

function renderBillDuplicateVerification(bill) {
  const container = document.getElementById('admin-bill-duplicate-verification-container');
  if (!container) return;

  const dupCheck = bill.duplicateVerification || (currentAdminBills && getBillDuplicateVerificationClient(bill, currentAdminBills)) || { isDuplicate: false, matches: [] };

  if (bill.duplicateOverridden) {
    container.style.display = 'block';
    container.innerHTML = `
      <div style="background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 10px; padding: 0.85rem 1.1rem; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; font-size: 0.85rem;">
        <div style="display: flex; align-items: center; gap: 0.6rem;">
          <span style="font-size: 1.25rem;">✓</span>
          <div>
            <strong style="color: #4ade80;">Duplicate Verification: Verified Legitimate by Admin</strong>
            <div style="color: #cbd5e1; font-size: 0.8rem; margin-top: 2px;">
              Admin (${escapeHtml(bill.duplicateOverrideBy || 'Admin')}) confirmed this bill is genuine: <em>"${escapeHtml(bill.duplicateOverrideNote || 'Verified legitimate')}"</em>
            </div>
          </div>
        </div>
        <span class="badge" style="background: rgba(16, 185, 129, 0.25); color: #86efac; border: 1px solid #10b981; font-size: 0.75rem; padding: 3px 8px;">OVERRIDDEN</span>
      </div>
    `;
    return;
  }

  if (dupCheck.isDuplicate && Array.isArray(dupCheck.matches) && dupCheck.matches.length > 0) {
    container.style.display = 'block';
    const matchCount = dupCheck.matches.length;
    const severityBadge = dupCheck.severity === 'HIGH'
      ? '<span class="badge" style="background:#ef4444; color:#fff; font-weight:700; font-size:0.75rem; padding:3px 8px; border-radius:6px;">⚠️ HIGH RISK DUPLICATE</span>'
      : '<span class="badge" style="background:#f59e0b; color:#fff; font-weight:700; font-size:0.75rem; padding:3px 8px; border-radius:6px;">⚠️ POTENTIAL DUPLICATE</span>';

    const matchesHtml = dupCheck.matches.map((m) => {
      const statusBadge = getBillStatusBadgeHtml(m.status);

      const criteriaBadges = (m.matchedCriteria || []).map(crit => {
        if (crit === 'branch') return '<span style="background:rgba(56,189,248,0.2); border:1px solid #38bdf8; color:#7dd3fc; padding:2px 6px; border-radius:4px; font-size:0.72rem; font-weight:600;">🏷️ Branch Match</span>';
        if (crit === 'amount') return '<span style="background:rgba(245,158,11,0.2); border:1px solid #f59e0b; color:#fde68a; padding:2px 6px; border-radius:4px; font-size:0.72rem; font-weight:600;">💵 Amount Match</span>';
        if (crit === 'billDate') return '<span style="background:rgba(168,85,247,0.2); border:1px solid #a855f7; color:#d8b4fe; padding:2px 6px; border-radius:4px; font-size:0.72rem; font-weight:600;">📅 Date Match</span>';
        if (crit === 'employee') return '<span style="background:rgba(16,185,129,0.2); border:1px solid #10b981; color:#86efac; padding:2px 6px; border-radius:4px; font-size:0.72rem; font-weight:600;">👤 Same Employee</span>';
        if (crit === 'crossEmployee') return '<span style="background:rgba(239,68,68,0.2); border:1px solid #ef4444; color:#fca5a5; padding:2px 6px; border-radius:4px; font-size:0.72rem; font-weight:600;">👥 Cross-Employee</span>';
        return '';
      }).join(' ');

      const reasonsList = (m.reasons || []).map(r => `• ${escapeHtml(r)}`).join('<br>');

      return `
        <div style="background: rgba(0,0,0,0.35); border: 1px solid rgba(239,68,68,0.35); border-radius: 8px; padding: 0.85rem; margin-top: 0.5rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.5rem;">
            <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
              <strong style="color:#38bdf8; font-size:0.95rem;">${escapeHtml(m.billNumber)}</strong>
              <span class="text-muted" style="font-size:0.82rem;">(${escapeHtml(m.employeeName)} • ID: ${escapeHtml(m.employeeId)})</span>
              ${statusBadge}
            </div>
            <div style="display:flex; gap:0.4rem; align-items:center;">
              <button type="button" class="btn btn-sm btn-secondary" onclick="openDuplicateCompareModal('${bill.id}', '${m.billId}')" style="padding:0.25rem 0.6rem; font-size:0.78rem; font-weight:600; display:inline-flex; align-items:center; gap:3px;">
                <span>🔍</span> Compare Side-by-Side
              </button>
              <button type="button" class="btn btn-sm btn-info" onclick="openAdminBillModal('${m.billId}')" style="padding:0.25rem 0.6rem; font-size:0.78rem;">
                Open Bill ↗
              </button>
            </div>
          </div>

          <div style="display:flex; gap:0.35rem; flex-wrap:wrap; margin-bottom:0.45rem;">
            ${criteriaBadges}
          </div>

          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap:0.5rem; font-size:0.8rem; background:rgba(0,0,0,0.2); padding:0.5rem 0.75rem; border-radius:6px; margin-bottom:0.45rem;">
            <div><span class="text-muted">Branch / Site:</span> <strong style="color:#f8fafc;">${escapeHtml(m.siteName || '—')}</strong></div>
            <div><span class="text-muted">Claimed Amount:</span> <strong style="color:#fbbf24;">Rs. ${(m.totalClaimedAmount || 0).toLocaleString()}</strong></div>
            <div><span class="text-muted">Bill Date:</span> <strong style="color:#f8fafc;">${escapeHtml(m.billDate || '—')}</strong></div>
            <div><span class="text-muted">Bill Status:</span> <strong style="color:#f8fafc;">${escapeHtml(m.status)}</strong></div>
          </div>

          <div style="font-size:0.78rem; color:#fca5a5; line-height:1.4;">
            ${reasonsList}
          </div>
        </div>
      `;
    }).join('');

    const topMatch = dupCheck.matches[0];
    const isReadOnly = currentActiveAdminBillIsReadOnly || bill.status === 'APPROVED' || bill.status === 'REJECTED';

    let actionButtonsHtml = '';
    if (!isReadOnly) {
      actionButtonsHtml = `
        <div style="display:flex; gap:0.6rem; flex-wrap:wrap; margin-top:0.85rem; padding-top:0.75rem; border-top:1px solid rgba(239,68,68,0.25);">
          <button type="button" class="btn btn-sm btn-danger" onclick="handleRejectBillAsDuplicate('${bill.id}', '${topMatch.billNumber}', '${escapeHtml(topMatch.siteName)}', ${topMatch.totalClaimedAmount})" style="font-weight:700; padding:0.4rem 0.9rem; display:inline-flex; align-items:center; gap:0.35rem;">
            <span>✖</span> Reject as Duplicate
          </button>
          <button type="button" class="btn btn-sm btn-secondary" onclick="handleOverrideBillDuplicate('${bill.id}')" style="font-size:0.8rem; padding:0.4rem 0.85rem;">
            ✓ Mark Verified (Not Duplicate)
          </button>
        </div>
      `;
    }

    container.innerHTML = `
      <div style="background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.5); border-radius: 10px; padding: 1.1rem; box-shadow: 0 4px 12px rgba(239,68,68,0.15);">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:0.5rem; margin-bottom:0.5rem;">
          <div style="display:flex; align-items:center; gap:0.6rem;">
            <span style="font-size:1.4rem;">⚠️</span>
            <div>
              <h4 style="margin:0; font-size:1rem; color:#f87171; font-weight:700;">
                Automated Duplicate Bill Verification Alert
              </h4>
              <p style="margin:2px 0 0; font-size:0.82rem; color:#fca5a5;">
                The system verified this bill against existing submissions and detected <strong>${matchCount} matching bill(s)</strong> by Bill, Amount, or Branch Name.
              </p>
            </div>
          </div>
          ${severityBadge}
        </div>

        <div style="display:flex; flex-direction:column; gap:0.4rem;">
          ${matchesHtml}
        </div>

        ${actionButtonsHtml}
      </div>
    `;
  } else {
    container.style.display = 'block';
    container.innerHTML = `
      <div style="background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 10px; padding: 0.75rem 1rem; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; font-size: 0.85rem;">
        <div style="display: flex; align-items: center; gap: 0.6rem;">
          <span style="font-size: 1.25rem;">✓</span>
          <div>
            <strong style="color: #4ade80;">Duplicate Verification: Verified Unique</strong>
            <span style="color: #cbd5e1; font-size: 0.8rem; margin-left: 6px;">
              No duplicate submissions found matching this Bill, Claimed Amount, or Branch Name.
            </span>
          </div>
        </div>
        <span class="badge" style="background: rgba(16, 185, 129, 0.2); color: #86efac; border: 1px solid rgba(16,185,129,0.4); font-size: 0.75rem; padding: 2px 7px;">VERIFIED UNIQUE</span>
      </div>
    `;
  }
}

async function openDuplicateCompareModal(billId1, billId2) {
  const modal = document.getElementById('modal-admin-duplicate-compare');
  const body = document.getElementById('dup-compare-modal-body');
  const footerNotice = document.getElementById('dup-compare-footer-notice');
  const rejectBtn = document.getElementById('btn-dup-compare-reject');
  if (!modal || !body) return;

  body.innerHTML = '<div style="padding:2rem; text-align:center; color:#38bdf8;">⏳ Loading bills for comparison...</div>';
  modal.classList.remove('hidden');

  try {
    let billA = (currentAdminBills || []).find(b => b.id === billId1 || b.billNumber === billId1);
    let billB = (currentAdminBills || []).find(b => b.id === billId2 || b.billNumber === billId2);

    if (!billA || !billA.categories) {
      const resA = await API.getBillById(billId1);
      if (resA && resA.bill) billA = resA.bill;
    }
    if (!billB || !billB.categories) {
      const resB = await API.getBillById(billId2);
      if (resB && resB.bill) billB = resB.bill;
    }

    if (!billA || !billB) {
      body.innerHTML = '<div class="text-danger" style="padding:1.5rem; text-align:center;">Could not load both bills for comparison.</div>';
      return;
    }

    const branchMatch = (billA.siteName || '').trim().toLowerCase() === (billB.siteName || '').trim().toLowerCase();
    const amountMatch = (Number(billA.totalClaimedAmount) || 0) === (Number(billB.totalClaimedAmount) || 0);
    const dateMatch = (billA.billDate || billA.date || '') === (billB.billDate || billB.date || '');

    const highlightStyle = 'background: rgba(239,68,68,0.18); color: #fca5a5; font-weight:700;';
    const normalStyle = '';

    const catRows = BILL_EXPENSE_CATEGORIES_CLIENT.map(c => {
      const catA = (billA.categories && billA.categories[c.key]) || { claimedAmount: 0 };
      const catB = (billB.categories && billB.categories[c.key]) || { claimedAmount: 0 };
      const amtA = Number(catA.claimedAmount || 0);
      const amtB = Number(catB.claimedAmount || 0);
      const isCatMatch = amtA > 0 && amtA === amtB;
      const rowStyle = isCatMatch ? highlightStyle : normalStyle;

      return `
        <tr style="${rowStyle}">
          <td style="padding:0.45rem 0.75rem;"><strong>${c.label}</strong></td>
          <td style="text-align:right; padding:0.45rem 0.75rem;">Rs. ${amtA.toLocaleString()}</td>
          <td style="text-align:center; padding:0.45rem; font-size:0.75rem;">${isCatMatch ? '⚠️ Identical' : (amtA === amtB ? '—' : '≠')}</td>
          <td style="text-align:right; padding:0.45rem 0.75rem;">Rs. ${amtB.toLocaleString()}</td>
        </tr>
      `;
    }).join('');

    const renderAttThumbs = (atts) => {
      if (!Array.isArray(atts) || !atts.length) return '<span class="text-muted" style="font-size:0.8rem;">No receipts attached</span>';
      return '<div style="display:flex; gap:0.4rem; flex-wrap:wrap;">' + atts.map(a => {
        if (a.dataUrl) {
          return `<img src="${a.dataUrl}" alt="${escapeHtml(a.name || 'Receipt')}" onclick="openPhotoModal('${a.dataUrl}')" style="width:50px; height:50px; object-fit:cover; border-radius:6px; border:1px solid rgba(255,255,255,0.2); cursor:pointer;" title="Click to view full receipt" />`;
        }
        return `<span style="font-size:0.75rem; background:rgba(255,255,255,0.1); padding:2px 6px; border-radius:4px;">📎 ${escapeHtml(a.name || 'Receipt')}</span>`;
      }).join('') + '</div>';
    };

    body.innerHTML = `
      <div style="display:grid; grid-template-columns: 1fr 1fr; gap:1rem; margin-bottom:1rem;">
        <div style="background:rgba(0,0,0,0.3); border:1px solid #38bdf8; border-radius:10px; padding:1rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:0.5rem;">
            <h4 style="margin:0; color:#38bdf8;">📌 Current Bill: ${escapeHtml(billA.billNumber)}</h4>
            ${getBillStatusBadgeHtml(billA.status)}
          </div>
          <div style="display:flex; flex-direction:column; gap:0.4rem; font-size:0.85rem;">
            <div><span class="text-muted">Employee:</span> <strong>${escapeHtml(billA.employeeName)}</strong> (${escapeHtml(billA.employeeId)})</div>
            <div style="${branchMatch ? highlightStyle : ''}"><span class="text-muted">Branch / Site:</span> <strong>${escapeHtml(billA.siteName)}</strong> ${branchMatch ? '⚠️ [MATCH]' : ''}</div>
            <div style="${dateMatch ? highlightStyle : ''}"><span class="text-muted">Bill Date:</span> <strong>${escapeHtml(billA.billDate || billA.date)}</strong> ${dateMatch ? '⚠️ [MATCH]' : ''}</div>
            <div style="${amountMatch ? highlightStyle : ''}"><span class="text-muted">Total Claimed:</span> <strong>Rs. ${(Number(billA.totalClaimedAmount) || 0).toLocaleString()}</strong> ${amountMatch ? '⚠️ [MATCH]' : ''}</div>
            <div><span class="text-muted">Description:</span> <em>${escapeHtml(billA.description || '—')}</em></div>
            <div style="margin-top:0.4rem;"><span class="text-muted" style="display:block; margin-bottom:0.25rem;">Receipt Attachments:</span> ${renderAttThumbs(billA.attachments)}</div>
          </div>
        </div>

        <div style="background:rgba(0,0,0,0.3); border:1px solid rgba(239,68,68,0.5); border-radius:10px; padding:1rem;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:0.5rem;">
            <h4 style="margin:0; color:#f87171;">⚠️ Matched Bill: ${escapeHtml(billB.billNumber)}</h4>
            ${getBillStatusBadgeHtml(billB.status)}
          </div>
          <div style="display:flex; flex-direction:column; gap:0.4rem; font-size:0.85rem;">
            <div><span class="text-muted">Employee:</span> <strong>${escapeHtml(billB.employeeName)}</strong> (${escapeHtml(billB.employeeId)})</div>
            <div style="${branchMatch ? highlightStyle : ''}"><span class="text-muted">Branch / Site:</span> <strong>${escapeHtml(billB.siteName)}</strong> ${branchMatch ? '⚠️ [MATCH]' : ''}</div>
            <div style="${dateMatch ? highlightStyle : ''}"><span class="text-muted">Bill Date:</span> <strong>${escapeHtml(billB.billDate || billB.date)}</strong> ${dateMatch ? '⚠️ [MATCH]' : ''}</div>
            <div style="${amountMatch ? highlightStyle : ''}"><span class="text-muted">Total Claimed:</span> <strong>Rs. ${(Number(billB.totalClaimedAmount) || 0).toLocaleString()}</strong> ${amountMatch ? '⚠️ [MATCH]' : ''}</div>
            <div><span class="text-muted">Description:</span> <em>${escapeHtml(billB.description || '—')}</em></div>
            <div style="margin-top:0.4rem;"><span class="text-muted" style="display:block; margin-bottom:0.25rem;">Receipt Attachments:</span> ${renderAttThumbs(billB.attachments)}</div>
          </div>
        </div>
      </div>

      <div style="background:rgba(0,0,0,0.25); border:1px solid var(--border-color); border-radius:10px; padding:0.75rem; overflow-x:auto;">
        <h5 style="margin:0 0 0.5rem; font-size:0.9rem; color:#fff;">Expense Categories Comparison</h5>
        <table class="data-table" style="width:100%; font-size:0.85rem;">
          <thead>
            <tr>
              <th>Category</th>
              <th style="text-align:right;">${billA.billNumber} Claim</th>
              <th style="text-align:center;">Match</th>
              <th style="text-align:right;">${billB.billNumber} Claim</th>
            </tr>
          </thead>
          <tbody>
            ${catRows}
          </tbody>
        </table>
      </div>
    `;

    if (footerNotice) {
      footerNotice.innerText = `⚠️ Matched on: ${[branchMatch ? 'Branch' : '', amountMatch ? 'Amount' : '', dateMatch ? 'Date' : ''].filter(Boolean).join(', ')}`;
    }

    if (rejectBtn) {
      rejectBtn.onclick = () => {
        closeDuplicateCompareModal();
        handleRejectBillAsDuplicate(billA.id, billB.billNumber, billB.siteName, billB.totalClaimedAmount);
      };
    }
  } catch (err) {
    body.innerHTML = '<div class="text-danger" style="padding:1.5rem; text-align:center;">Error comparing bills: ' + escapeHtml(err.message || '') + '</div>';
  }
}

function closeDuplicateCompareModal() {
  const modal = document.getElementById('modal-admin-duplicate-compare');
  if (modal) modal.classList.add('hidden');
}

async function handleRejectBillAsDuplicate(billId, matchedNum, branch, amount) {
  if (!billId) return;
  const defaultReason = `Duplicate bill submission matching ${matchedNum || 'existing bill'}${branch ? ` (Branch: ${branch})` : ''}${amount ? ` (Amount: Rs. ${Number(amount).toLocaleString()})` : ''}`;
  const customReason = prompt('Confirm rejection as duplicate. You may customize the reason below:', defaultReason);
  if (customReason === null) return;
  if (!customReason.trim()) {
    showToast('Rejection reason cannot be empty', 'error');
    return;
  }

  try {
    const res = await API.rejectDuplicateBill(billId, {
      matchedBillNumber: matchedNum,
      branch,
      amount,
      reason: customReason.trim()
    });

    if (res && res.success) {
      showToast('Bill successfully rejected as duplicate', 'info');
      await openAdminBillModal(billId, currentActiveAdminBillIsReadOnly);
      await loadAdminBills();
    } else {
      showToast((res && res.error) || 'Rejection failed', 'error');
    }
  } catch (err) {
    showToast('Error rejecting duplicate bill: ' + (err.message || ''), 'error');
  }
}

async function handleOverrideBillDuplicate(billId) {
  if (!billId) return;
  const note = prompt('Enter a note confirming why this bill is legitimate and not a duplicate:', 'Verified legitimate and authentic site expense.');
  if (note === null) return;

  try {
    const res = await API.overrideDuplicateBill(billId, {
      note: (note || '').trim()
    });

    if (res && res.success) {
      showToast('Bill verified as legitimate (duplicate alert cleared)', 'success');
      await openAdminBillModal(billId, currentActiveAdminBillIsReadOnly);
      await loadAdminBills();
    } else {
      showToast((res && res.error) || 'Override failed', 'error');
    }
  } catch (err) {
    showToast('Error overriding duplicate: ' + (err.message || ''), 'error');
  }
}

async function openAdminBillModal(billId, isReadOnly = false) {
  currentActiveAdminBillId = billId;
  currentActiveAdminBillIsReadOnly = !!isReadOnly;
  const modal = document.getElementById('modal-admin-bill-details');
  if (!modal) return;

  try {
    let bill = null;
    try {
      const res = await API.getBillById(billId);
      bill = res && res.bill;
    } catch (fetchErr) {
      console.warn('Direct bill fetch failed, checking local memory bills:', fetchErr);
    }

    if (!bill && Array.isArray(currentAdminBills)) {
      bill = currentAdminBills.find(b => b.id === billId || b.billNumber === billId);
    }

    if (!bill) {
      showToast('Bill record not found', 'error');
      return;
    }
    currentActiveAdminBillData = bill;

    document.getElementById('admin-bill-modal-num').innerText = bill.billNumber;
    const badge = document.getElementById('admin-bill-modal-status-badge');
    if (badge) badge.innerHTML = getBillStatusBadgeHtml(bill.status);

    document.getElementById('admin-bill-modal-emp').innerText = bill.employeeName || '—';
    document.getElementById('admin-bill-modal-empid').innerText = bill.employeeId || '—';
    document.getElementById('admin-bill-modal-site').innerText = bill.siteName || '—';
    const modalTicketEl = document.getElementById('admin-bill-modal-ticket');
    if (modalTicketEl) {
      modalTicketEl.innerText = bill.ticketSelectionMode === 'LINKED' && bill.externalTicketSerialNo
        ? `TKT #${bill.externalTicketSerialNo} (LINKED)`
        : 'Unlinked';
    }
    const modalClientWorkEl = document.getElementById('admin-bill-modal-client-work');
    if (modalClientWorkEl) {
      modalClientWorkEl.innerText = (bill.clientName || bill.workNature)
        ? `${bill.clientName || '—'} • ${bill.workNature || '—'}`
        : '—';
    }
    const modalSyncEl = document.getElementById('admin-bill-modal-sync-status');
    const modalSyncActions = document.getElementById('admin-bill-modal-sync-actions');
    const modalSyncMeta = document.getElementById('admin-bill-modal-sync-meta');
    const modalSyncErr = document.getElementById('admin-bill-modal-sync-error');
    const modalRetryBtn = document.getElementById('btn-admin-modal-retry-sync');
    const linkPanel = document.getElementById('admin-bill-link-ticket-panel');
    const linkResults = document.getElementById('admin-modal-ticket-results');
    const linkStatus = document.getElementById('admin-modal-ticket-search-status');
    const linkSearchInput = document.getElementById('admin-modal-ticket-search-input');

    const isLinked = bill.ticketSelectionMode === 'LINKED';
    const syncSt = bill.integrationSyncStatus || (isLinked ? 'PENDING_SYNC' : 'UNLINKED_LOCAL');
    if (modalSyncEl) modalSyncEl.innerText = syncSt;
    if (modalSyncActions) {
      if (isLinked && !currentActiveAdminBillIsReadOnly) {
        modalSyncActions.classList.remove('hidden');
        if (modalSyncMeta) {
          modalSyncMeta.innerText = `Sync State: ${syncSt}${bill.externalExpenseId ? ` (Accounts Expense #${bill.externalExpenseId})` : ''}${bill.integrationSyncedAt ? ` · Last Synced: ${new Date(bill.integrationSyncedAt).toLocaleString()}` : ''}`;
        }
        if (modalSyncErr) {
          if (bill.integrationSyncError) {
            modalSyncErr.innerText = 'Error: ' + bill.integrationSyncError;
            modalSyncErr.classList.remove('hidden');
          } else {
            modalSyncErr.classList.add('hidden');
          }
        }
        if (modalRetryBtn) {
          modalRetryBtn.style.display = syncSt === 'SYNCED' ? 'none' : 'inline-flex';
        }
      } else {
        modalSyncActions.classList.add('hidden');
      }
    }

    if (linkPanel) {
      if (!isLinked && !currentActiveAdminBillIsReadOnly) {
        linkPanel.classList.remove('hidden');
        if (linkSearchInput) linkSearchInput.value = bill.siteName && bill.siteName !== 'General Site' ? bill.siteName : '';
        if (linkResults) { linkResults.classList.add('hidden'); linkResults.innerHTML = ''; }
        if (linkStatus) { linkStatus.classList.add('hidden'); linkStatus.innerText = ''; }
      } else {
        linkPanel.classList.add('hidden');
      }
    }

    document.getElementById('admin-bill-modal-date').innerText = bill.billDate || bill.date || '—';
    document.getElementById('admin-bill-modal-time').innerText = bill.createdAt ? new Date(bill.createdAt).toLocaleString() : '—';

    renderBillCategoriesTable(bill, currentActiveAdminBillIsReadOnly);
    renderBillDuplicateVerification(bill);
    closeCategoryActionBox();

    const descEl = document.getElementById('admin-bill-modal-desc');
    if (descEl) descEl.innerText = bill.description || 'No description provided.';

    const attachGrid = document.getElementById('admin-bill-modal-attachments-grid');
    const attachCount = document.getElementById('admin-bill-modal-attach-count');
    const attachments = bill.attachments || [];
    if (attachCount) attachCount.innerText = attachments.length;
    if (attachGrid) {
      attachGrid.innerHTML = '';
      if (!attachments.length) {
        attachGrid.innerHTML = '<p class="text-muted" style="grid-column:1/-1; font-style:italic;">No attachments found.</p>';
      } else {
        attachments.forEach((att, attIdx) => {
          const item = document.createElement('div');
          item.className = 'bill-attachment-thumb';
          item.style.position = 'relative';
          const isPdf = att.type === 'application/pdf' || (att.name && att.name.toLowerCase().endsWith('.pdf'));
          if (isPdf) {
            item.innerHTML = `
              <div class="pdf-preview">
                <svg xmlns="http://www.w3.org/2000/svg" style="width:36px;height:36px;" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                </svg>
                <span title="${escapeHtml(att.name)}">${escapeHtml(att.name)}</span>
              </div>
              <button type="button" onclick="event.stopPropagation(); downloadAdminBillAttachment('${bill.id}', ${attIdx})" style="position:absolute; bottom:4px; right:4px; padding:2px 7px; font-size:0.7rem; font-weight:700; border-radius:5px; background:rgba(15,23,42,0.9); border:1px solid #34d399; color:#6ee7b7; cursor:pointer;">⬇ Save</button>
            `;
            item.addEventListener('click', () => {
              const w = window.open();
              if (w) {
                w.document.write('<iframe src="' + att.dataUrl + '" frameborder="0" style="border:0; top:0; left:0; bottom:0; right:0; width:100%; height:100%;" allowfullscreen></iframe>');
              }
            });
          } else {
            item.innerHTML = `
              <img src="${att.dataUrl}" alt="${escapeHtml(att.name || 'bill attachment')}" />
              <button type="button" onclick="event.stopPropagation(); downloadAdminBillAttachment('${bill.id}', ${attIdx})" style="position:absolute; bottom:4px; right:4px; padding:2px 7px; font-size:0.7rem; font-weight:700; border-radius:5px; background:rgba(15,23,42,0.9); border:1px solid #34d399; color:#6ee7b7; cursor:pointer;">⬇ Save</button>
            `;
            item.addEventListener('click', () => {
              openPhotoModal(att.dataUrl);
            });
          }
          attachGrid.appendChild(item);
        });
      }
    }

    const overallSec = document.getElementById('admin-bill-overall-actions');
    const rejectWholeBtn = document.getElementById('btn-admin-reject-bill-submit');
    if (overallSec) {
      overallSec.style.display = 'flex';
    }
    if (rejectWholeBtn) {
      if (currentActiveAdminBillIsReadOnly || bill.status === 'APPROVED' || bill.status === 'REJECTED') {
        rejectWholeBtn.style.display = 'none';
      } else {
        rejectWholeBtn.style.display = '';
      }
    }

    const auditList = document.getElementById('admin-bill-audit-list');
    if (auditList) {
      auditList.innerHTML = '';
      const logs = bill.auditLog || [];
      if (!logs.length) {
        auditList.innerHTML = '<li>Created at ' + (bill.createdAt ? new Date(bill.createdAt).toLocaleString() : '—') + '</li>';
      } else {
        logs.forEach(l => {
          const li = document.createElement('li');
          const rawTs = l.timestamp || l.at;
          const time = rawTs ? new Date(rawTs).toLocaleString() : '';
          const actor = l.performedBy || l.by || 'system';
          let summaryTxt = '';
          if (typeof l.details === 'string') {
            summaryTxt = l.details;
          } else if (l.details && typeof l.details === 'object') {
            const parts = [];
            if (l.details.billNumber) parts.push(String(l.details.billNumber));
            if (l.details.verifiedAmount !== undefined && l.details.verifiedAmount !== null) parts.push(`Verified: Rs. ${Number(l.details.verifiedAmount).toLocaleString()}`);
            if (l.details.approvedAmount !== undefined && l.details.approvedAmount !== null) parts.push(`Approved: Rs. ${Number(l.details.approvedAmount).toLocaleString()}`);
            if (l.details.comment) parts.push(`Note: ${l.details.comment}`);
            if (l.details.reason) parts.push(`Reason: ${l.details.reason}`);
            if (l.details.billStatus) parts.push(`Status: ${l.details.billStatus}`);
            summaryTxt = parts.join(' • ');
          }
          const catPrefix = l.category ? `[${l.category}] ` : '';
          li.innerHTML = `<strong>${escapeHtml(l.action || 'UPDATED')}:</strong> ${escapeHtml(catPrefix + summaryTxt)} <span style="font-size:0.75rem; color:#64748b;">(${escapeHtml(actor)}${time ? ' — ' + escapeHtml(time) : ''})</span>`;
          auditList.appendChild(li);
        });
      }
    }

    modal.classList.remove('hidden');
  } catch (err) {
    showToast('Failed to open bill details: ' + (err.message || ''), 'error');
  }
}

function closeAdminBillDetailsModal() {
  const modal = document.getElementById('modal-admin-bill-details');
  if (modal) modal.classList.add('hidden');
  closeCategoryActionBox();
  currentActiveAdminBillId = null;
  currentActiveAdminBillData = null;
  currentActiveAdminBillIsReadOnly = false;
}

function initBillEventListeners() {
  const btnNoBill = document.getElementById('btn-clockout-no-bill');
  if (btnNoBill) {
    btnNoBill.addEventListener('click', closeClockOutBillPrompt);
  }
  const btnAddBill = document.getElementById('btn-clockout-add-bill');
  if (btnAddBill) {
    btnAddBill.addEventListener('click', () => {
      closeClockOutBillPrompt();
      openBillSubmissionScreen();
    });
  }

  const btnBillBack = document.getElementById('btn-bill-back-to-attendance');
  if (btnBillBack) {
    btnBillBack.addEventListener('click', closeBillSubmissionScreen);
  }

  const btnSuccBack = document.getElementById('btn-bill-success-back');
  if (btnSuccBack) {
    btnSuccBack.addEventListener('click', closeBillSubmissionScreen);
  }
  const btnSuccMyBills = document.getElementById('btn-bill-success-my-bills');
  if (btnSuccMyBills) {
    btnSuccMyBills.addEventListener('click', () => {
      closeBillSubmissionScreen();
      switchEmployeeTab('emp-pane-my-bills');
    });
  }

  const btnAddPic = document.getElementById('btn-bill-add-pictures');
  const fileInput = document.getElementById('bill-file-input');
  if (btnAddPic && fileInput) {
    btnAddPic.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', handleBillFileInput);
  }

  document.querySelectorAll('.bill-amount-input').forEach(input => {
    input.addEventListener('input', updateBillReviewSummary);
  });
  const siteInput = document.getElementById('bill-site-name');
  if (siteInput) {
    siteInput.addEventListener('input', updateBillReviewSummary);
  }
  const ticketSearchInput = document.getElementById('bill-ticket-search-input');
  if (ticketSearchInput) {
    ticketSearchInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        searchAccountsTicketsForBill();
      }
    });
  }

  const btnSubmitBill = document.getElementById('btn-submit-bill-final');
  if (btnSubmitBill) {
    btnSubmitBill.addEventListener('click', submitBillForm);
  }
  const billDateInput = document.getElementById('bill-date-display');
  if (billDateInput) {
    billDateInput.addEventListener('change', updateBillReviewSummary);
    billDateInput.addEventListener('input', updateBillReviewSummary);
  }

  const btnRefreshEmpBills = document.getElementById('btn-refresh-emp-bills');
  if (btnRefreshEmpBills) {
    btnRefreshEmpBills.addEventListener('click', loadEmployeeBills);
  }

  const btnRefreshAdminBills = document.getElementById('btn-refresh-admin-bills');
  if (btnRefreshAdminBills) {
    btnRefreshAdminBills.addEventListener('click', loadAdminBills);
  }

  const empSelect = document.getElementById('admin-bill-employee-select');
  if (empSelect) {
    empSelect.addEventListener('change', () => {
      renderAdminBillsTable();
    });
  }

  const adminSiteSelect = document.getElementById('admin-bill-site-select');
  if (adminSiteSelect) {
    adminSiteSelect.addEventListener('change', () => {
      renderAdminBillsTable();
    });
  }

  const tenurePreset = document.getElementById('admin-bill-tenure-preset');
  const adminBillMonth = document.getElementById('admin-bill-month');
  const dateFrom = document.getElementById('admin-bill-date-from');
  const dateTo = document.getElementById('admin-bill-date-to');

  if (tenurePreset) {
    tenurePreset.addEventListener('change', () => {
      applyBillTenurePreset(tenurePreset.value);
      renderAdminBillsTable();
    });
  }

  if (adminBillMonth) {
    adminBillMonth.addEventListener('change', () => {
      const mv = adminBillMonth.value;
      if (!mv) {
        if (tenurePreset) tenurePreset.value = 'ALL';
        if (dateFrom) dateFrom.value = '';
        if (dateTo) dateTo.value = '';
      } else {
        const parts = mv.split('-').map(Number);
        if (parts[0] && parts[1]) {
          const lastD = new Date(parts[0], parts[1], 0).getDate();
          if (tenurePreset) tenurePreset.value = 'MONTH';
          if (dateFrom) dateFrom.value = `${mv}-01`;
          if (dateTo) dateTo.value = `${mv}-${String(lastD).padStart(2, '0')}`;
        }
      }
      renderAdminBillsTable();
    });
  }

  if (dateFrom) {
    dateFrom.addEventListener('change', () => {
      if (adminBillMonth) adminBillMonth.value = '';
      if (tenurePreset) tenurePreset.value = 'CUSTOM';
      renderAdminBillsTable();
    });
  }
  if (dateTo) {
    dateTo.addEventListener('change', () => {
      if (adminBillMonth) adminBillMonth.value = '';
      if (tenurePreset) tenurePreset.value = 'CUSTOM';
      renderAdminBillsTable();
    });
  }

  const btnResetFilters = document.getElementById('btn-reset-bill-filters');
  if (btnResetFilters) {
    btnResetFilters.addEventListener('click', () => {
      if (empSelect) empSelect.value = '';
      if (adminSiteSelect) adminSiteSelect.value = '';
      if (adminBillMonth) adminBillMonth.value = '';
      if (tenurePreset) tenurePreset.value = 'ALL';
      if (dateFrom) dateFrom.value = '';
      if (dateTo) dateTo.value = '';
      const adminSearch = document.getElementById('admin-bill-search');
      if (adminSearch) adminSearch.value = '';
      document.querySelectorAll('.bill-filter-btn').forEach(b => {
        b.classList.remove('active', 'btn-primary');
        b.classList.add('btn-secondary');
      });
      const allBtn = document.querySelector('.bill-filter-btn[data-filter="ALL"]');
      if (allBtn) {
        allBtn.classList.add('active', 'btn-primary');
        allBtn.classList.remove('btn-secondary');
      }
      currentAdminBillFilter = 'ALL';
      renderAdminBillsTable();
    });
  }

  document.querySelectorAll('.bill-filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.bill-filter-btn').forEach(b => {
        b.classList.remove('active', 'btn-primary');
        b.classList.add('btn-secondary');
      });
      btn.classList.add('active', 'btn-primary');
      btn.classList.remove('btn-secondary');
      currentAdminBillFilter = btn.getAttribute('data-filter') || 'ALL';
      renderAdminBillsTable();
    });
  });

  const adminSearch = document.getElementById('admin-bill-search');
  if (adminSearch) {
    adminSearch.addEventListener('input', renderAdminBillsTable);
  }

  const btnViewPending = document.getElementById('btn-view-all-pending-bills');
  if (btnViewPending) {
    btnViewPending.addEventListener('click', () => {
      switchAdminTab('tab-bills');
    });
  }

  const btnCloseAdminModal = document.getElementById('btn-close-admin-bill-modal');
  if (btnCloseAdminModal) {
    btnCloseAdminModal.addEventListener('click', closeAdminBillDetailsModal);
  }

  const btnCatVerify = document.getElementById('btn-submit-cat-verification');
  if (btnCatVerify) {
    btnCatVerify.addEventListener('click', submitCategoryVerification);
  }

  const btnCatApprove = document.getElementById('btn-submit-cat-approval');
  if (btnCatApprove) {
    btnCatApprove.addEventListener('click', submitCategoryApproval);
  }

  const btnCatReject = document.getElementById('btn-submit-cat-rejection');
  if (btnCatReject) {
    btnCatReject.addEventListener('click', submitCategoryRejection);
  }

  const btnRejectWhole = document.getElementById('btn-admin-reject-bill-submit');
  if (btnRejectWhole) {
    btnRejectWhole.addEventListener('click', () => handleAdminRejectBill('whole'));
  }

  window.addEventListener('popstate', (e) => {
    if (window.location.hash === '#/employee/bills/new') {
      openBillSubmissionScreen();
    } else {
      const billSec = document.getElementById('bill-submission-view');
      if (billSec && billSec.classList.contains('active')) {
        closeBillSubmissionScreen();
      }
    }
  });

  const cardStatDuplicates = document.getElementById('card-bill-stat-duplicates');
  if (cardStatDuplicates) {
    cardStatDuplicates.addEventListener('click', () => {
      document.querySelectorAll('.bill-filter-btn').forEach(b => {
        if (b.getAttribute('data-filter') === 'DUPLICATE') {
          b.classList.add('active', 'btn-primary');
          b.classList.remove('btn-secondary');
        } else {
          b.classList.remove('active', 'btn-primary');
          b.classList.add('btn-secondary');
        }
      });
      currentAdminBillFilter = 'DUPLICATE';
      renderAdminBillsTable();
    });
  }

  // Keep Attendance App bill views synchronized when returning from Accounts App tab
  const refreshActiveBillViewsOnFocus = () => {
    if (document.visibilityState === 'hidden') return;
    if (currentView === 'admin' && currentAdminTab === 'tab-bills' && getAdminPasscode()) {
      loadAdminBills().catch(() => {});
      const modalEl = document.getElementById('modal-admin-bill-details');
      const actionBoxEl = document.getElementById('admin-bill-cat-action-box');
      if (modalEl && !modalEl.classList.contains('hidden') && currentActiveAdminBillId && (!actionBoxEl || actionBoxEl.classList.contains('hidden'))) {
        openAdminBillModal(currentActiveAdminBillId, currentActiveAdminBillIsReadOnly).catch(() => {});
      }
    } else if (selectedEmployee) {
      const empBillsPane = document.getElementById('emp-pane-my-bills');
      if (empBillsPane && empBillsPane.classList.contains('active')) {
        loadEmployeeBills().catch(() => {});
      }
    }
  };
  document.addEventListener('visibilitychange', refreshActiveBillViewsOnFocus);
  window.addEventListener('focus', refreshActiveBillViewsOnFocus);

  // Global window bindings for inline HTML handlers
  window.searchAccountsTicketsForBill = searchAccountsTicketsForBill;
  window.selectAccountsTicketForBill = selectAccountsTicketForBill;
  window.changeSelectedBillTicket = changeSelectedBillTicket;
  window.clearSelectedBillTicket = clearSelectedBillTicket;
  window.continueAsUnlinkedBill = continueAsUnlinkedBill;
  window.loadAdminIntegrationHealth = loadAdminIntegrationHealth;
  window.retrySingleBillSync = retrySingleBillSync;
  window.retryModalBillSync = retryModalBillSync;
  window.retryAllFailedSyncsUI = retryAllFailedSyncsUI;
  window.searchAccountsTicketsForAdminModal = searchAccountsTicketsForAdminModal;
  window.confirmAdminLinkTicket = confirmAdminLinkTicket;
  window.openBillSubmissionScreen = openBillSubmissionScreen;
  window.closeBillSubmissionScreen = closeBillSubmissionScreen;
  window.initBillSubmissionForm = initBillSubmissionForm;
  window.submitBillForm = submitBillForm;
  window.handleBillFileInput = handleBillFileInput;
  window.removeBillAttachment = removeBillAttachment;
  window.loadEmployeeBills = loadEmployeeBills;
  window.loadAdminBills = loadAdminBills;
  window.openAdminBillModal = openAdminBillModal;
  window.closeAdminBillDetailsModal = closeAdminBillDetailsModal;
  window.submitCategoryVerification = submitCategoryVerification;
  window.submitCategoryApproval = submitCategoryApproval;
  window.submitCategoryRejection = submitCategoryRejection;
  window.openDuplicateCompareModal = openDuplicateCompareModal;
  window.closeDuplicateCompareModal = closeDuplicateCompareModal;
  window.handleRejectBillAsDuplicate = handleRejectBillAsDuplicate;
  window.handleOverrideBillDuplicate = handleOverrideBillDuplicate;
}

// ==========================================================================
// ==========================================================================
// SALARY SHEET SYSTEM & ACCOUNTS PDF VERIFICATION
// ==========================================================================
let currentSalaryMonth = '';
let currentAccountsPdf = null;
let currentSalaryEmployees = [];
let isReplacingAccountsPdf = false;

function initSalaryTab() {
  // Set default month to current month
  const picker = document.getElementById('salary-month-picker');
  if (picker) {
    const now = new Date();
    picker.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    picker.addEventListener('change', () => {
      unsavedSalaryEdits.clear();
      loadSalarySheet(picker.value, true);
    });
  }

  const btnLoad = document.getElementById('btn-load-salary-sheet');
  if (btnLoad) {
    btnLoad.addEventListener('click', () => {
      unsavedSalaryEdits.clear();
      loadSalarySheet(null, true);
    });
  }

  const btnGenerateAll = document.getElementById('btn-generate-all-salaries');
  if (btnGenerateAll) btnGenerateAll.addEventListener('click', handleGenerateAllSalaries);

  const btnPrint = document.getElementById('btn-print-salary-sheet');
  if (btnPrint) btnPrint.addEventListener('click', printSalarySheet);

  const btnExportCsv = document.getElementById('btn-export-salary-csv');
  if (btnExportCsv) btnExportCsv.addEventListener('click', () => exportSalarySheetCSV());

  // Accounts PDF Handlers
  const btnTriggerUpload = document.getElementById('btn-upload-accounts-pdf');
  const fileInput = document.getElementById('accounts-pdf-file-input');
  const uploadZone = document.getElementById('accounts-pdf-upload-zone');

  if (btnTriggerUpload && fileInput) {
    btnTriggerUpload.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!adminPasscode) {
        showToast('You do not have permission to upload Accounts PDFs. Please unlock Admin mode first.', 'warning');
        openAdminAuthModal();
        return;
      }
      isReplacingAccountsPdf = false;
      fileInput.value = '';
      fileInput.click();
    });
  }

  if (uploadZone && fileInput) {
    uploadZone.addEventListener('click', (e) => {
      if (e.target !== btnTriggerUpload && !e.target.closest('#btn-upload-accounts-pdf')) {
        if (!adminPasscode) {
          showToast('You do not have permission to upload Accounts PDFs. Please unlock Admin mode first.', 'warning');
          openAdminAuthModal();
          return;
        }
        isReplacingAccountsPdf = false;
        fileInput.value = '';
        fileInput.click();
      }
    });

    uploadZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      uploadZone.style.borderColor = 'var(--color-indigo)';
      uploadZone.style.background = 'rgba(99,102,241,0.12)';
    });
    uploadZone.addEventListener('dragleave', () => {
      uploadZone.style.borderColor = 'rgba(99,102,241,0.4)';
      uploadZone.style.background = 'rgba(99,102,241,0.04)';
    });
    uploadZone.addEventListener('drop', async (e) => {
      e.preventDefault();
      uploadZone.style.borderColor = 'rgba(99,102,241,0.4)';
      uploadZone.style.background = 'rgba(99,102,241,0.04)';
      const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      if (files.length > 0) {
        const chkAppend = document.getElementById('chk-append-pdf');
        const shouldAppend = chkAppend ? chkAppend.checked : false;
        for (let i = 0; i < files.length; i++) {
          const isFirst = (i === 0);
          const replace = isFirst ? !shouldAppend : false;
          await handleAccountsPdfUpload(files[i], replace);
        }
      }
    });
  }

  if (fileInput) {
    fileInput.addEventListener('change', async (e) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      if (files.length > 0) {
        const chkAppend = document.getElementById('chk-append-pdf');
        const shouldAppend = chkAppend ? chkAppend.checked : false;
        for (let i = 0; i < files.length; i++) {
          const isFirst = (i === 0);
          const replace = isFirst ? (isReplacingAccountsPdf ? true : !shouldAppend) : false;
          await handleAccountsPdfUpload(files[i], replace);
        }
      }
    });
  }

  // View PDF
  const btnViewPdf = document.getElementById('btn-view-accounts-pdf');
  if (btnViewPdf) {
    btnViewPdf.addEventListener('click', () => openAccountsPdfViewer(currentSalaryMonth));
  }

  // Replace PDF
  const btnReplacePdf = document.getElementById('btn-replace-accounts-pdf');
  const modalReplaceConfirm = document.getElementById('modal-replace-pdf-confirm');
  const btnCancelReplace = document.getElementById('btn-cancel-replace-pdf');
  const btnProceedReplace = document.getElementById('btn-proceed-replace-pdf');

  if (btnReplacePdf && modalReplaceConfirm) {
    btnReplacePdf.addEventListener('click', () => {
      const replaceText = document.getElementById('replace-pdf-confirm-text');
      if (replaceText) {
        replaceText.textContent = `Replace the existing Accounts PDF for ${currentSalaryMonth}? Uploading a new PDF will re-verify all expenses for this month.`;
      }
      modalReplaceConfirm.classList.remove('hidden');
    });
  }
  if (btnCancelReplace && modalReplaceConfirm) {
    btnCancelReplace.addEventListener('click', () => modalReplaceConfirm.classList.add('hidden'));
  }
  if (btnProceedReplace && modalReplaceConfirm && fileInput) {
    btnProceedReplace.addEventListener('click', () => {
      modalReplaceConfirm.classList.add('hidden');
      isReplacingAccountsPdf = true;
      fileInput.click();
    });
  }

  // Re-verify
  const btnReverify = document.getElementById('btn-reverify-accounts-pdf');
  if (btnReverify) {
    btnReverify.addEventListener('click', handleReverifyAccountsPdf);
  }

  // Remove PDF
  const btnRemove = document.getElementById('btn-remove-accounts-pdf');
  if (btnRemove) {
    btnRemove.addEventListener('click', handleDeleteAccountsPdf);
  }

  // Discrepancy Detail Modal close
  const btnCloseDisc = document.getElementById('btn-close-disc-modal');
  const modalDisc = document.getElementById('modal-discrepancy-detail');
  if (btnCloseDisc && modalDisc) {
    btnCloseDisc.addEventListener('click', () => modalDisc.classList.add('hidden'));
    modalDisc.addEventListener('click', (e) => {
      if (e.target === modalDisc) modalDisc.classList.add('hidden');
    });
  }

  // PDF Viewer Modal close
  const btnCloseViewer = document.getElementById('btn-close-pdf-viewer-modal');
  const modalViewer = document.getElementById('modal-accounts-pdf-viewer');
  if (btnCloseViewer && modalViewer) {
    btnCloseViewer.addEventListener('click', () => {
      modalViewer.classList.add('hidden');
      const iframe = document.getElementById('accounts-pdf-iframe');
      if (iframe) iframe.src = '';
    });
    modalViewer.addEventListener('click', (e) => {
      if (e.target === modalViewer) {
        modalViewer.classList.add('hidden');
        const iframe = document.getElementById('accounts-pdf-iframe');
        if (iframe) iframe.src = '';
      }
    });
  }

  // Manual Mapping button in Discrepancy modal
  const btnSaveMap = document.getElementById('btn-save-manual-map');
  if (btnSaveMap) {
    btnSaveMap.addEventListener('click', handleSaveManualMapping);
  }

  // Salary Approval Modal close & actions
  const btnCloseAppr = document.getElementById('btn-close-sal-appr-modal');
  const btnCancelAppr = document.getElementById('btn-cancel-sal-appr');
  const btnRevokeAppr = document.getElementById('btn-sal-appr-revoke');
  const modalAppr = document.getElementById('modal-salary-approval');

  if (btnCloseAppr && modalAppr) {
    btnCloseAppr.addEventListener('click', () => modalAppr.classList.add('hidden'));
  }
  if (btnCancelAppr && modalAppr) {
    btnCancelAppr.addEventListener('click', () => modalAppr.classList.add('hidden'));
  }
  if (btnRevokeAppr) {
    btnRevokeAppr.addEventListener('click', handleRevokeSalaryApproval);
  }
  if (modalAppr) {
    modalAppr.addEventListener('click', (e) => {
      if (e.target === modalAppr) modalAppr.classList.add('hidden');
    });
  }
}

// Local state tracking for unsaved salary sheet edits
// Key: `${empId}_${field}` -> { empId, field, value, updatedAt }
const unsavedSalaryEdits = new Map();

function markSalaryFieldDirty(empId, field, value) {
  unsavedSalaryEdits.set(`${empId}_${field}`, { empId, field, value, updatedAt: Date.now() });
}

function clearSalaryFieldDirty(empId, field) {
  unsavedSalaryEdits.delete(`${empId}_${field}`);
}

function clearEmployeeSalaryDirty(empId) {
  for (const key of unsavedSalaryEdits.keys()) {
    if (key.startsWith(`${empId}_`)) {
      unsavedSalaryEdits.delete(key);
    }
  }
}

function hasUnsavedSalaryEdits() {
  return unsavedSalaryEdits.size > 0;
}

window.hasUnsavedSalaryEdits = hasUnsavedSalaryEdits;

// ==========================================================================
// SALARY LOCK / UNLOCK CONTROLS
// ==========================================================================
function getSalaryLockKey(empId, month) {
  return `salary_locked_${month || currentSalaryMonth || getCurrentMonthString()}_${empId}`;
}

function isSalaryLocked(empId, month, basicSalary) {
  if (!empId) return false;
  const key = getSalaryLockKey(empId, month);
  const stored = localStorage.getItem(key);
  if (stored !== null) {
    return stored === 'true';
  }
  // Default: if a basic salary is already set and > 0, lock it to prevent accidental edits
  const val = typeof basicSalary === 'number' ? basicSalary : (parseFloat(basicSalary) || 0);
  return val > 0;
}

function setSalaryLockState(empId, month, locked) {
  if (!empId) return;
  const key = getSalaryLockKey(empId, month);
  localStorage.setItem(key, locked ? 'true' : 'false');
}

function updateSalaryLockUI(tr, isLocked) {
  if (!tr) return;
  const input = tr.querySelector('.salary-basic-input');
  const saveBtn = tr.querySelector('.btn-save-basic');
  const lockBtn = tr.querySelector('.btn-toggle-salary-lock');

  if (input) {
    if (isLocked) {
      input.setAttribute('readonly', 'true');
      input.setAttribute('disabled', 'true');
      input.classList.add('salary-locked-input');
      input.style.background = 'rgba(15,23,42,0.6)';
      input.style.color = '#4ade80';
      input.style.border = '1px solid rgba(74,222,128,0.35)';
      input.style.fontWeight = '700';
      input.style.cursor = 'not-allowed';
    } else {
      input.removeAttribute('readonly');
      input.removeAttribute('disabled');
      input.classList.remove('salary-locked-input');
      input.style.background = '';
      input.style.color = '';
      input.style.border = '';
      input.style.fontWeight = '';
      input.style.cursor = '';
    }
  }

  if (saveBtn) {
    if (isLocked) {
      saveBtn.classList.add('hidden');
    } else {
      saveBtn.classList.remove('hidden');
    }
  }

  if (lockBtn) {
    lockBtn.setAttribute('title', isLocked ? 'Salary Locked (Click to Unlock & Edit)' : 'Salary Unlocked (Click to Lock)');
    lockBtn.style.background = isLocked ? 'rgba(16,185,129,0.18)' : 'rgba(245,158,11,0.18)';
    lockBtn.style.color = isLocked ? '#34d399' : '#fbbf24';
    lockBtn.style.border = `1px solid ${isLocked ? 'rgba(16,185,129,0.4)' : 'rgba(245,158,11,0.4)'}`;
    lockBtn.innerHTML = isLocked ? '🔒 Locked' : '🔓';
  }
}

function toggleSalaryLock(btn) {
  const empId = btn.dataset.empid;
  const month = btn.dataset.month || currentSalaryMonth || getCurrentMonthString();
  const tr = document.getElementById(`sal-row-${empId}`) || btn.closest('tr');
  if (!empId || !tr) return;

  const input = tr.querySelector('.salary-basic-input');
  const currentVal = parseFloat(input ? input.value : 0) || 0;
  const currentlyLocked = isSalaryLocked(empId, month, currentVal);
  const newLockedState = !currentlyLocked;

  setSalaryLockState(empId, month, newLockedState);
  updateSalaryLockUI(tr, newLockedState);

  if (newLockedState) {
    showToast('🔒 Basic salary locked for this employee.', 'info');
  } else {
    showToast('🔓 Basic salary unlocked. You can now edit.', 'info');
    if (input) {
      setTimeout(() => {
        input.focus();
        input.select();
      }, 50);
    }
  }
}

function toggleAllSalaryLocks() {
  const tbody = document.getElementById('salary-table-body');
  if (!tbody) return;
  const rows = tbody.querySelectorAll('tr[id^="sal-row-"]');
  if (!rows.length) return;

  const month = currentSalaryMonth || getCurrentMonthString();
  const toolbarBtn = document.getElementById('btn-toggle-all-salary-locks');

  // Check if at least one row is unlocked
  let hasUnlocked = false;
  rows.forEach(tr => {
    const input = tr.querySelector('.salary-basic-input');
    const empId = input ? input.dataset.empid : null;
    const val = parseFloat(input ? input.value : 0) || 0;
    if (empId && !isSalaryLocked(empId, month, val)) {
      hasUnlocked = true;
    }
  });

  // If there is any unlocked row, lock all; otherwise unlock all.
  const targetLockedState = hasUnlocked;

  rows.forEach(tr => {
    const input = tr.querySelector('.salary-basic-input');
    const empId = input ? input.dataset.empid : null;
    if (empId) {
      setSalaryLockState(empId, month, targetLockedState);
      updateSalaryLockUI(tr, targetLockedState);
    }
  });

  if (toolbarBtn) {
    toolbarBtn.innerHTML = targetLockedState ? '🔓 Unlock All' : '🔒 Lock All';
    toolbarBtn.title = targetLockedState ? 'Unlock all basic salary inputs' : 'Lock all basic salary inputs';
  }

  showToast(targetLockedState ? '🔒 All basic salaries locked.' : '🔓 All basic salaries unlocked for editing.', 'info');
}

window.isSalaryLocked = isSalaryLocked;
window.setSalaryLockState = setSalaryLockState;
window.updateSalaryLockUI = updateSalaryLockUI;
window.toggleSalaryLock = toggleSalaryLock;
window.toggleAllSalaryLocks = toggleAllSalaryLocks;

// Prevent accidental page unload while editing salary sheet
window.addEventListener('beforeunload', (e) => {
  if (hasUnsavedSalaryEdits()) {
    e.preventDefault();
    e.returnValue = 'You have unsaved changes in the Salary Sheet. Are you sure you want to leave?';
    return e.returnValue;
  }
});

// Real-time summary cards accumulator across current rows in DOM
function updateSalarySummaryCards() {
  const tbody = document.getElementById('salary-table-body');
  if (!tbody) return;
  const rows = tbody.querySelectorAll('tr[id^="sal-row-"]');
  let totalEmployees = rows.length;
  let totalNet = 0;
  let totalExp = 0;

  rows.forEach(tr => {
    const netCell = tr.querySelector('.cell-net');
    if (netCell) {
      const numStr = netCell.textContent.replace(/[^0-9.-]/g, '');
      const val = parseFloat(numStr);
      if (!isNaN(val)) totalNet += val;
    }
    const expCell = tr.querySelector('.cell-expenses');
    if (expCell) {
      const claimedStrong = expCell.querySelector('strong');
      const text = claimedStrong ? claimedStrong.textContent : expCell.textContent;
      const m = text.match(/PKR\s*([\d,]+(?:\.\d+)?)/);
      if (m) {
        const val = parseFloat(m[1].replace(/,/g, ''));
        if (!isNaN(val)) totalExp += val;
      }
    }
  });

  const salTotalEl = document.getElementById('sal-stat-total');
  const salPayEl = document.getElementById('sal-stat-payable');
  const salExpEl = document.getElementById('sal-stat-expenses');
  totalNet = Math.round(totalNet * 100) / 100;
  totalExp = Math.round(totalExp * 100) / 100;
  if (salTotalEl) salTotalEl.textContent = totalEmployees;
  if (salPayEl) salPayEl.textContent = 'PKR ' + (totalNet % 1 !== 0 ? totalNet.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : totalNet.toLocaleString());
  if (salExpEl) salExpEl.textContent = 'PKR ' + (totalExp % 1 !== 0 ? totalExp.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : totalExp.toLocaleString());
}

window.updateSalarySummaryCards = updateSalarySummaryCards;

async function loadSalarySheet(monthOverride, force = false) {
  const picker = document.getElementById('salary-month-picker');
  const month = monthOverride || (picker ? picker.value : '') || getCurrentMonthString();
  if (!month) { showToast('Please select a month first.', 'warning'); return; }

  // Prevent automatic reload while admin is actively editing values
  if (!force && hasUnsavedSalaryEdits()) {
    console.warn('loadSalarySheet reload blocked: admin has unsaved edits in salary sheet.');
    return;
  }
  unsavedSalaryEdits.clear();
  currentSalaryMonth = month;

  const tbody = document.getElementById('salary-table-body');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="17" class="table-empty">Loading salary and verification data...</td></tr>';

  // Update header info
  const orgNameEl = document.getElementById('salary-sheet-org-name');
  if (orgNameEl) orgNameEl.textContent = (settings && settings.officeName) || 'Company Name';
  const periodEl = document.getElementById('salary-sheet-period');
  if (periodEl) {
    const [yr, mo] = month.split('-');
    const monthName = new Date(parseInt(yr), parseInt(mo) - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
    periodEl.textContent = `SALARY SHEET — ${monthName.toUpperCase()}`;
  }
  const dateEl = document.getElementById('salary-sheet-date');
  if (dateEl) dateEl.textContent = `Generated: ${new Date().toLocaleDateString('en-US', { weekday:'long', year:'numeric', month:'long', day:'numeric' })}`;
  const statMonth = document.getElementById('sal-stat-month');
  if (statMonth) statMonth.textContent = month;

  try {
    // Fetch finalized report, employees, Accounts PDF, salary approvals, and expense verifications in parallel
    const [finalizedRes, empRes, salRes, accPdfRes, apprRes, expVerRes] = await Promise.all([
      API.getFinalizedSalaryReport(month).catch(() => null),
      API.getEmployees(),
      API.getSalaries(month),
      API.getAccountsPdf(month).catch(() => ({ success: false, accountsPdf: null })),
      API.getSalaryApprovals(month).catch(() => ({ success: false, approvals: [] })),
      API.getExpenseVerifications(month).catch(() => ({ success: false, verifications: [] }))
    ]);

    const report = finalizedRes && finalizedRes.report;
    window.currentFinalizedSalaryReport = report;

    const employees = (report && report.employees) ? report.employees : (empRes.employees || empRes || []);
    currentSalaryEmployees = employees;
    const salaries = (salRes && salRes.salaries) ? salRes.salaries : [];
    currentAccountsPdf = (accPdfRes && accPdfRes.accountsPdf) ? accPdfRes.accountsPdf : null;
    const approvalsList = (apprRes && apprRes.approvals) ? apprRes.approvals : [];
    const approvalsMap = {};
    approvalsList.forEach(a => { approvalsMap[a.employeeId] = a; });

    const expVerList = (expVerRes && expVerRes.verifications) ? expVerRes.verifications : [];
    const expVerMap = {};
    expVerList.forEach(v => { expVerMap[v.employeeId] = v; });
    currentExpenseVerifications = expVerMap;

    // Render the Accounts PDF Verification Panel
    renderAccountsPdfPanel(currentAccountsPdf);

    // Build salary map & verification map
    const salMap = {};
    salaries.forEach(s => { salMap[s.employeeId] = s; });

    const verifMap = {};
    if (currentAccountsPdf && currentAccountsPdf.verificationResults) {
      currentAccountsPdf.verificationResults.forEach(v => {
        verifMap[v.employeeId] = v;
      });
    }

    if (!employees.length) {
      tbody.innerHTML = '<tr><td colspan="17" class="table-empty">No employees found in roster.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    let totalPayable = 0;
    let totalExpenses = 0;

    employees.forEach((emp, idx) => {
      const sal = salMap[emp.id] || {};
      const basicSalary = emp.basicSalary !== undefined ? emp.basicSalary : (sal.basicSalary || 0);
      const isLocked = isSalaryLocked(emp.id, month, basicSalary);
      const regularDays = emp.regularPresentDays !== undefined ? emp.regularPresentDays : (sal.regularPresentDays !== undefined ? sal.regularPresentDays : (sal.presentDays || 0));
      const sundayDays = emp.sundayPresentDays !== undefined ? emp.sundayPresentDays : (sal.sundayPresentDays !== undefined ? sal.sundayPresentDays : 0);
      const isManual = Boolean(emp.isManualPresentDays);
      const autoDays = emp.autoPresentDays !== undefined ? emp.autoPresentDays : (regularDays + sundayDays);
      const currentPresentDays = emp.presentDays !== undefined ? emp.presentDays : autoDays;
      const editedBy = emp.editedBy || 'Admin';
      const editedAt = emp.editedAt || '';
      const totalPresentDays = currentPresentDays;

      // REQUIRED PAYROLL FORMULA:
      // Per day = Math.round((basic / 30) * 100) / 100
      const perDay = emp.perDaySalary !== undefined ? emp.perDaySalary : (basicSalary > 0 ? Math.round((basicSalary / 30) * 100) / 100 : 0);
      
      let regularEarned = 0;
      let extraDaysBonus = emp.extraDaysBonus || 0;
      if (emp.regularEarned !== undefined) {
        regularEarned = emp.regularEarned;
      } else if (totalPresentDays >= 26) {
        regularEarned = basicSalary;
        if (totalPresentDays > 26) {
          extraDaysBonus = Math.round((totalPresentDays - 26) * perDay * 100) / 100;
        }
      } else {
        regularEarned = Math.round(totalPresentDays * perDay * 100) / 100;
      }

      const isManualSunday = Boolean(emp.isManualSundayBonus);
      const autoSundayBonus = emp.autoSundayBonus !== undefined ? emp.autoSundayBonus : Math.round(sundayDays * perDay * 100) / 100;
      const currentSundayBonus = emp.sundayBonus !== undefined ? emp.sundayBonus : autoSundayBonus;
      const sundayEditedBy = emp.sundayBonusEditedBy || (emp.sundayBonusAudit && emp.sundayBonusAudit.editedBy) || 'Admin';
      const sundayEditedAt = emp.sundayBonusEditedAt || (emp.sundayBonusAudit && emp.sundayBonusAudit.editedAt) || '';
      const sundayBonus = currentSundayBonus;
      const aug14Bonus = emp.aug14Bonus || 0;
      const earnedSalary = emp.earnedSalary !== undefined ? emp.earnedSalary : Math.round((regularEarned + extraDaysBonus + sundayBonus + aug14Bonus) * 100) / 100;
      const expenses = emp.totalExpenses !== undefined ? emp.totalExpenses : (sal.totalExpenses !== undefined ? sal.totalExpenses : 0);
      const itemizedExpenses = emp.itemizedExpenses || [];

      // Expense Verification & Senior Admin Approval integration
      const expVer = expVerMap[emp.id];
      const isExpRejected = emp.isExpRejected !== undefined ? emp.isExpRejected : Boolean(expVer && expVer.verificationStatus === 'REJECTED');
      const isExpVerified = Boolean(!isExpRejected && (emp.isExpVerified !== undefined ? emp.isExpVerified : Boolean(expVer && (expVer.verificationStatus === 'VERIFIED' || (expVer.verifiedAmount !== null && expVer.verifiedAmount !== undefined)))));
      const isExpApproved = Boolean(!isExpRejected && (emp.isExpApproved !== undefined ? emp.isExpApproved : Boolean(expVer && (expVer.approvalStatus === 'APPROVED' || (expVer.approvedAmount !== null && expVer.approvedAmount !== undefined)))));

      let effectiveExpense = expenses;
      if (emp.effectiveExpense !== undefined) {
        effectiveExpense = emp.effectiveExpense;
      } else if (isExpRejected) {
        effectiveExpense = 0;
      } else if (isExpApproved && expVer && typeof expVer.approvedAmount === 'number') {
        effectiveExpense = expVer.approvedAmount;
      } else if (isExpVerified && expVer && typeof expVer.verifiedAmount === 'number') {
        effectiveExpense = expVer.verifiedAmount;
      }

      const netSalary = emp.netSalary !== undefined ? emp.netSalary : Math.round((earnedSalary - effectiveExpense) * 100) / 100;

      if (typeof netSalary === 'number') totalPayable += netSalary;
      if (typeof effectiveExpense === 'number') totalExpenses += effectiveExpense;

      const netClass = typeof netSalary === 'number' ? (netSalary >= 0 ? 'net-salary-positive' : 'net-salary-negative') : '';
      const fmtNum = (v) => typeof v === 'number' ? (v % 1 !== 0 ? v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString()) : (v !== null && v !== undefined ? v : '—');

      // Accounts PDF Verification & Admin Approval columns
      const verif = verifMap[emp.id];
      const approval = (verif && verif.approval) || approvalsMap[emp.id];
      const isApproved = emp.salaryApprovalStatus === 'APPROVED' || Boolean(approval && approval.approvalStatus === 'APPROVED');

      let pdfExpHtml = '<span class="verif-none">—</span>';
      let diffHtml = '<span class="verif-none">—</span>';
      let statusHtml = '<span class="verif-none">—</span>';
      let approvalHtml = '<span class="verif-none">—</span>';

      let bankCreditsNum = '';
      if (emp.bankCredits !== undefined && emp.bankStatus) {
        bankCreditsNum = emp.bankCredits;
        pdfExpHtml = `<span style="font-family:monospace; color:#6ee7b7; font-weight:600;">PKR ${fmtNum(emp.bankCredits)}</span>`;
        const diffVal = emp.bankDifference !== undefined ? emp.bankDifference : Math.abs(emp.bankCredits - netSalary);
        const diffColor = Math.abs(diffVal) < 1.0 ? '#4ade80' : '#fbbf24';
        diffHtml = `<span style="font-family:monospace; color:${diffColor}; font-weight:700;">PKR ${fmtNum(diffVal)}</span>`;

        if (emp.bankStatus === 'MATCHED' || emp.bankStatus === 'MATCHED_ZERO') {
          statusHtml = `<span class="verif-badge verif-matched clickable" onclick="openDiscrepancyModal('${emp.id}')" title="Click to view full breakdown">✓ MATCHED</span>`;
        } else if (emp.bankStatus === 'MISMATCH') {
          statusHtml = `<span class="verif-badge verif-discrepancy clickable" onclick="openDiscrepancyModal('${emp.id}')" title="Click to view discrepancy details">⚠ MISMATCH</span>`;
        } else if (emp.bankStatus === 'NOT_IN_PDF') {
          statusHtml = `<span class="verif-badge verif-notfound clickable" onclick="openDiscrepancyModal('${emp.id}')" title="No qualifying transactions in PDF">? NOT IN PDF</span>`;
        } else {
          statusHtml = '<span class="verif-none">—</span>';
        }
      } else if (currentAccountsPdf) {
        if (verif && (verif.isFoundInPdf || verif.includedTransactionsCount > 0)) {
          const bankCredits = verif.bankCreditTotal !== undefined ? verif.bankCreditTotal : (verif.pdfExpense || 0);
          bankCreditsNum = bankCredits;
          pdfExpHtml = `<span style="font-family:monospace; color:#6ee7b7; font-weight:600;">PKR ${fmtNum(bankCredits)}</span>`;
          const diffVal = verif.difference !== undefined ? verif.difference : Math.abs(bankCredits - netSalary);
          const diffColor = Math.abs(diffVal) < 1.0 ? '#4ade80' : '#fbbf24';
          const diffDir = verif.differenceDirection || (bankCredits > netSalary ? 'Bank > Application' : (netSalary > bankCredits ? 'Application > Bank' : 'Equal'));
          const diffPrefix = diffDir === 'Bank > Application' ? '+B ' : (diffDir === 'Application > Bank' ? '+A ' : '');
          diffHtml = `<span style="font-family:monospace; color:${diffColor}; font-weight:700;" title="${diffDir}">${diffPrefix}PKR ${fmtNum(diffVal)}</span>`;

          if (verif.verificationStatus === 'VERIFIED / MATCHED' || verif.status === 'MATCHED' || verif.status === 'MATCHED_ZERO') {
            statusHtml = `<span class="verif-badge verif-matched clickable" onclick="openDiscrepancyModal('${emp.id}')" title="Click to view full breakdown">✓ MATCHED</span>`;
          } else if (verif.verificationStatus === 'MISMATCH' || verif.status === 'DISCREPANCY') {
            statusHtml = `<span class="verif-badge verif-discrepancy clickable" onclick="openDiscrepancyModal('${emp.id}')" title="Click to view discrepancy details">⚠ MISMATCH</span>`;
          } else {
            statusHtml = `<span class="verif-badge verif-notfound clickable" onclick="openDiscrepancyModal('${emp.id}')" title="View details">? ${escapeHtml(verif.verificationStatus || 'REVIEW')}</span>`;
          }
        } else {
          pdfExpHtml = '<span style="font-family:monospace; color:var(--text-muted);">PKR 0</span>';
          if (netSalary > 0) {
            diffHtml = `<span style="font-family:monospace; color:#f87171; font-weight:700;">+A PKR ${fmtNum(netSalary)}</span>`;
            statusHtml = `<span class="verif-badge verif-notfound clickable" onclick="openDiscrepancyModal('${emp.id}')" title="No qualifying transactions in PDF">? NOT IN PDF</span>`;
          } else {
            diffHtml = '<span style="font-family:monospace; color:#4ade80;">PKR 0</span>';
            statusHtml = `<span class="verif-badge verif-matched clickable" onclick="openDiscrepancyModal('${emp.id}')" title="Zero net salary">✓ MATCHED (0)</span>`;
          }
        }
      }

      const displayApprAmt = (emp.approvedAmount !== null && emp.approvedAmount !== undefined) ? emp.approvedAmount : ((approval && approval.approvedAmount !== undefined) ? approval.approvedAmount : netSalary);
      if (isApproved) {
        approvalHtml = `
          <button type="button" class="btn btn-sm" style="background:rgba(34,197,94,0.18); color:#4ade80; border:1px solid rgba(34,197,94,0.4); font-size:0.75rem; font-weight:700; padding:0.25rem 0.55rem; border-radius:4px; cursor:pointer;"
            onclick="openSalaryApprovalModal('${emp.id}')" title="Approved PKR ${fmtNum(displayApprAmt)}">
            ✅ PKR ${fmtNum(displayApprAmt)}
          </button>
        `;
      } else {
        approvalHtml = `
          <button type="button" class="btn btn-sm" style="background:#10b981; color:#fff; font-size:0.75rem; font-weight:600; padding:0.25rem 0.55rem; border-radius:4px; border:none; cursor:pointer;"
            onclick="openSalaryApprovalModal('${emp.id}')" title="Review & Approve Salary for ${escapeHtml(emp.name)}">
            🛡️ Approve
          </button>
        `;
      }

      // Expense Section Action Buttons
      let verifyBtnHtml = '';
      const verifiedDisplayAmt = emp.verifiedAmount !== null && emp.verifiedAmount !== undefined ? emp.verifiedAmount : (expVer && expVer.verifiedAmount);
      if (isExpRejected) {
        verifyBtnHtml = `
          <button type="button" class="btn btn-sm" style="background:rgba(239,68,68,0.18); color:#f87171; border:1px solid rgba(239,68,68,0.5); font-size:0.72rem; font-weight:700; padding:0.22rem 0.45rem; border-radius:4px; cursor:pointer; white-space:nowrap;"
            onclick="openExpenseVerifyModal('${emp.id}')" title="Rejected by ${escapeHtml((expVer && expVer.verifiedBy) || emp.verifiedBy || 'Admin 1')}: PKR 0">
            ✖ Rej: PKR 0
          </button>
        `;
      } else if (isExpVerified) {
        verifyBtnHtml = `
          <button type="button" class="btn btn-sm" style="background:rgba(59,130,246,0.18); color:#60a5fa; border:1px solid rgba(59,130,246,0.5); font-size:0.72rem; font-weight:700; padding:0.22rem 0.45rem; border-radius:4px; cursor:pointer; white-space:nowrap;"
            onclick="openExpenseVerifyModal('${emp.id}')" title="Verified by ${escapeHtml((expVer && expVer.verifiedBy) || emp.verifiedBy || 'Admin 1')}: PKR ${fmtNum(verifiedDisplayAmt)}">
            ✓ Ver: ${fmtNum(verifiedDisplayAmt)}
          </button>
        `;
      } else {
        verifyBtnHtml = `
          <button type="button" class="btn btn-sm" style="background:#3b82f6; color:#fff; font-size:0.72rem; font-weight:600; padding:0.22rem 0.45rem; border-radius:4px; border:none; cursor:pointer; white-space:nowrap;"
            onclick="openExpenseVerifyModal('${emp.id}')" title="Admin 1: Verify Claimed Expense">
            🔍 Verify
          </button>
        `;
      }

      let approveBtnHtml = '';
      const approvedDisplayAmt = emp.approvedAmount !== null && emp.approvedAmount !== undefined ? emp.approvedAmount : (expVer && expVer.approvedAmount);
      if (isExpApproved) {
        approveBtnHtml = `
          <button type="button" class="btn btn-sm" style="background:rgba(16,185,129,0.18); color:#34d399; border:1px solid rgba(16,185,129,0.5); font-size:0.72rem; font-weight:700; padding:0.22rem 0.45rem; border-radius:4px; cursor:pointer; white-space:nowrap;"
            onclick="openExpenseApproveModal('${emp.id}')" title="Approved by ${escapeHtml((expVer && expVer.approvedBy) || emp.approvedBy || 'Senior Admin')}: PKR ${fmtNum(approvedDisplayAmt)}">
            ✅ Appr: ${fmtNum(approvedDisplayAmt)}
          </button>
        `;
      } else {
        approveBtnHtml = `
          <button type="button" class="btn btn-sm" style="background:#10b981; color:#fff; font-size:0.72rem; font-weight:600; padding:0.22rem 0.45rem; border-radius:4px; border:none; cursor:pointer; white-space:nowrap;"
            onclick="openExpenseApproveModal('${emp.id}')" title="Senior Admin: Approve Expense">
            🛡️ Approve
          </button>
        `;
      }

      const expenseCellHtml = `
        <td class="cell-expenses" style="min-width:180px; padding:6px 8px; vertical-align:middle;">
          <div style="display:flex; flex-direction:column; gap:4px;">
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:0.82rem;">
              <span style="color:var(--text-muted); font-size:0.74rem;">Claimed:</span>
              ${expenses > 0 ? `
                <strong class="clickable" onclick="openExpenseVerifyModal('${emp.id}')" title="Click to view itemized entries (${itemizedExpenses.length} items)" style="font-family:monospace; color:#f87171; cursor:pointer; text-decoration:underline dotted;">
                  PKR ${fmtNum(expenses)} <span style="font-size:0.72rem; color:var(--text-muted);">(${itemizedExpenses.length})</span>
                </strong>
              ` : `
                <span style="font-family:monospace; color:#94a3b8; font-weight:600;">PKR 0 (Nil)</span>
              `}
            </div>
            <div style="display:flex; gap:4px; align-items:center;">
              ${verifyBtnHtml}
              ${approveBtnHtml}
            </div>
          </div>
        </td>
      `;

      const lateCount = emp.lateCount || 0;
      const lateDeductionAmount = emp.lateDeductionAmount || 0;
      const lateDaysDeducted = emp.lateDaysDeducted || 0;
      const lateCellHtml = `
        <td class="cell-lates" style="text-align:center; min-width:130px; padding:6px 6px; vertical-align:middle;">
          <div style="display:flex; flex-direction:column; align-items:center; gap:2px;">
            <span style="font-weight:700; font-size:0.85rem; color:${lateCount > 0 ? '#f87171' : '#94a3b8'};">
              ${lateCount} late${lateCount !== 1 ? 's' : ''}
            </span>
            ${lateDaysDeducted > 0 ? `
              <span style="background:rgba(239,68,68,0.2); color:#fca5a5; font-size:0.72rem; padding:1px 5px; border-radius:4px; font-weight:700;" title="4 lates = 1 day salary deducted">
                -${lateDaysDeducted} day${lateDaysDeducted !== 1 ? 's' : ''} (-PKR ${fmtNum(lateDeductionAmount)})
              </span>
            ` : `
              <span style="font-size:0.7rem; color:var(--text-muted);">${lateCount > 0 ? `${lateCount % 4}/4 towards penalty` : 'Punctual'}</span>
            `}
          </div>
        </td>
      `;

      const bankCreditsCellHtml = `
        <td style="text-align:right; background:rgba(99,102,241,0.04); min-width:130px; padding:6px 8px;">
          <div style="display:flex; flex-direction:column; align-items:flex-end; gap:2px;">
            ${pdfExpHtml}
            <button type="button" onclick="openCreditHistoryModal('${emp.id}')"
              style="background:none; border:none; color:#a5b4fc; font-size:0.72rem; text-decoration:underline; cursor:pointer; padding:0;"
              title="View all-time credits across all months (June, July, August, etc.)">
              📜 All Credits
            </button>
          </div>
        </td>
      `;

      const tr = document.createElement('tr');
      tr.id = `sal-row-${emp.id}`;
      tr.dataset.empid = emp.id;
      tr.innerHTML = `
        <td style="text-align:center; color:var(--text-muted);">${idx + 1}</td>
        <td style="font-weight:600; white-space:nowrap;">
          <div style="display:flex; align-items:center; gap:8px;">
            <span>${escapeHtml(emp.name)}</span>
            <button type="button" class="btn-delete-emp-sal"
              data-empid="${emp.id}" data-empname="${escapeHtml(emp.name)}"
              onclick="handleDeleteSalaryRow(this)"
              title="Delete ${escapeHtml(emp.name)}"
              style="background:rgba(239,68,68,0.18); color:#f87171; border:1px solid rgba(239,68,68,0.4); border-radius:4px; padding:2px 7px; font-size:0.75rem; font-weight:600; cursor:pointer; flex-shrink:0;">
              🗑️ Delete
            </button>
          </div>
        </td>
        <td style="color:var(--text-secondary); font-size:0.85rem;">${escapeHtml(emp.role || 'Staff')}</td>
        <td>
          <div style="display:flex; gap:0.35rem; align-items:center;">
            <input type="number" class="salary-basic-input ${isLocked ? 'salary-locked-input' : ''}" data-empid="${emp.id}" data-month="${month}"
              data-regular="${regularDays}" data-sunday="${sundayDays}" data-expenses="${effectiveExpense}" data-present="${currentPresentDays}"
              value="${basicSalary > 0 ? basicSalary : ''}" placeholder="Enter Basic" min="0"
              ${isLocked ? 'readonly disabled' : ''}
              style="${isLocked ? 'background:rgba(15,23,42,0.6); color:#4ade80; border:1px solid rgba(74,222,128,0.35); font-weight:700; cursor:not-allowed;' : ''}" />
            <button type="button" class="salary-save-btn btn-save-basic ${isLocked ? 'hidden' : ''}" data-empid="${emp.id}" data-month="${month}"
              onclick="handleSetBasicSalary(this)">Save</button>
            <button type="button" class="btn-toggle-salary-lock" data-empid="${emp.id}" data-month="${month}"
              onclick="toggleSalaryLock(this)"
              title="${isLocked ? 'Salary Locked (Click to Unlock & Edit)' : 'Salary Unlocked (Click to Lock)'}"
              style="background:${isLocked ? 'rgba(16,185,129,0.18)' : 'rgba(245,158,11,0.18)'}; color:${isLocked ? '#34d399' : '#fbbf24'}; border:1px solid ${isLocked ? 'rgba(16,185,129,0.4)' : 'rgba(245,158,11,0.4)'}; border-radius:4px; padding:3px 7px; font-size:0.75rem; font-weight:600; cursor:pointer; flex-shrink:0;">
              ${isLocked ? '🔒 Locked' : '🔓'}
            </button>
          </div>
        </td>
        <td style="text-align:center;">30</td>
        <td class="cell-present-days" style="text-align:center; min-width:140px; padding:6px 4px; vertical-align:middle;">
          <div style="display:flex; flex-direction:column; align-items:center; gap:3px;">
            <div style="display:flex; align-items:center; gap:4px;">
              <input type="number" class="salary-present-input" 
                data-empid="${emp.id}" data-month="${month}" data-auto="${autoDays}" data-sunday="${sundayDays}"
                value="${currentPresentDays}" min="0" max="31" step="1"
                style="width:52px; text-align:center; font-weight:700; font-size:0.9rem; padding:2px 4px; border-radius:5px; background:rgba(0,0,0,0.5); color:#22c55e; border:1px solid rgba(34,197,94,0.4);" />
              <button type="button" class="salary-save-btn btn-save-present" 
                data-empid="${emp.id}" data-month="${month}"
                onclick="handleSavePresentDays('${emp.id}', '${month}', this)"
                style="padding:3px 7px; font-size:0.75rem; font-weight:600; border-radius:4px; background:#10b981; color:#fff; border:none; cursor:pointer;"
                title="Save manual Present Days">💾 Save</button>
            </div>
            <div class="present-badge-container" style="display:flex; align-items:center; gap:4px; font-size:0.72rem;">
              ${isManual ? `
                <span class="badge-manual" style="background:rgba(245,158,11,0.18); color:#f59e0b; border:1px solid rgba(245,158,11,0.35); border-radius:4px; padding:1px 5px; font-weight:600;" title="Edited by ${escapeHtml(editedBy)} ${editedAt ? 'on ' + new Date(editedAt).toLocaleDateString() : ''}">✏️ Manual</span>
                <button type="button" class="btn-reset-present" 
                  onclick="handleResetPresentDays('${emp.id}', '${month}', this)"
                  style="background:none; border:none; color:#a5b4fc; font-size:0.72rem; cursor:pointer; text-decoration:underline; padding:0;"
                  title="Reset to auto-calculated attendance (${autoDays} days)">↺ Reset</button>
              ` : `
                <span class="badge-auto" style="background:rgba(148,163,184,0.12); color:#94a3b8; border:1px solid rgba(148,163,184,0.25); border-radius:4px; padding:1px 5px; font-weight:500;">🤖 Auto</span>
              `}
            </div>
          </div>
        </td>
        <td class="cell-perday" style="text-align:right; font-family:monospace;">${fmtNum(perDay)}</td>
        <td class="cell-regular-earned" style="text-align:right; font-family:monospace; color:#a5b4fc;">${fmtNum(regularEarned)}</td>
        <td class="cell-extra-bonus" style="text-align:right; font-family:monospace; color:#38bdf8;">${extraDaysBonus > 0 ? fmtNum(extraDaysBonus) : '—'}</td>
        <td class="cell-sunday-bonus" style="text-align:center; min-width:145px; padding:6px 4px; vertical-align:middle;">
          <div style="display:flex; flex-direction:column; align-items:center; gap:3px;">
            <div style="display:flex; align-items:center; gap:4px;">
              <input type="number" class="salary-sunday-input" 
                data-empid="${emp.id}" data-month="${month}" data-auto="${autoSundayBonus}"
                value="${currentSundayBonus !== undefined && currentSundayBonus !== null ? currentSundayBonus : 0}" min="0" step="100"
                style="width:64px; text-align:center; font-weight:700; font-size:0.85rem; padding:2px 4px; border-radius:5px; background:rgba(0,0,0,0.5); color:#fbbf24; border:1px solid rgba(251,191,36,0.4);" />
              <button type="button" class="salary-save-btn btn-save-sunday" 
                data-empid="${emp.id}" data-month="${month}"
                onclick="handleSaveSundayBonus('${emp.id}', '${month}', this)"
                style="padding:3px 7px; font-size:0.75rem; font-weight:600; border-radius:4px; background:#f59e0b; color:#fff; border:none; cursor:pointer;"
                title="Save manual Sunday Bonus">💾 Save</button>
            </div>
            <div class="sunday-badge-container" style="display:flex; align-items:center; gap:4px; font-size:0.72rem;">
              ${isManualSunday ? `
                <span class="badge-manual" style="background:rgba(245,158,11,0.18); color:#f59e0b; border:1px solid rgba(245,158,11,0.35); border-radius:4px; padding:1px 5px; font-weight:600;" title="Edited by ${escapeHtml(sundayEditedBy)} ${sundayEditedAt ? 'on ' + new Date(sundayEditedAt).toLocaleDateString() : ''}">✏️ Manual</span>
                <button type="button" class="btn-reset-sunday" 
                  onclick="handleResetSundayBonus('${emp.id}', '${month}', this)"
                  style="background:none; border:none; color:#a5b4fc; font-size:0.72rem; cursor:pointer; text-decoration:underline; padding:0;"
                  title="Reset to auto-calculated Sunday bonus (${autoSundayBonus})">↺ Reset</button>
              ` : `
                <span class="badge-auto" style="background:rgba(148,163,184,0.12); color:#94a3b8; border:1px solid rgba(148,163,184,0.25); border-radius:4px; padding:1px 5px; font-weight:500;">🤖 Auto</span>
              `}
            </div>
          </div>
        </td>
        <td class="cell-aug14-bonus" style="text-align:right; font-family:monospace; color:#4ade80;">${aug14Bonus > 0 ? fmtNum(aug14Bonus) : '—'}</td>
        <td class="cell-earned" style="text-align:right; font-family:monospace; color:#c4b5fd; font-weight:600;">${fmtNum(earnedSalary)}</td>
        ${expenseCellHtml}
        ${lateCellHtml}
        <td class="cell-net ${netClass}" style="text-align:right; font-family:monospace;">${fmtNum(netSalary)}</td>
        <!-- Verification & Approval Columns -->
        ${bankCreditsCellHtml}
        <td class="cell-bank-diff" data-bankcredits="${typeof bankCreditsNum === 'number' ? bankCreditsNum : ''}" style="text-align:right; background:rgba(99,102,241,0.04);">${diffHtml}</td>
        <td class="cell-bank-status" style="text-align:center; background:rgba(99,102,241,0.04);">${statusHtml}</td>
        <td class="cell-sal-approval" style="text-align:center; background:rgba(16,185,129,0.04);">${approvalHtml}</td>
        <td class="no-print" style="white-space:nowrap; text-align:center;">
          <div style="display:flex; gap:4px; justify-content:center; align-items:center;">
            <button type="button" class="salary-generate-btn" onclick="handleGenerateSingleSalary('${emp.id}', '${month}')"
              title="Recalculate from attendance">⚡ Recalc</button>
            <button type="button" class="btn btn-sm btn-delete-emp-action"
              data-empid="${emp.id}" data-empname="${escapeHtml(emp.name)}"
              style="background:rgba(239,68,68,0.18); color:#f87171; border:1px solid rgba(239,68,68,0.4); font-size:0.75rem; font-weight:600; padding:0.25rem 0.55rem; border-radius:4px; cursor:pointer;"
              onclick="handleDeleteSalaryRow(this)"
              title="Delete ${escapeHtml(emp.name)}">🗑️ Delete</button>
          </div>
        </td>
      `;
      tbody.appendChild(tr);

      // Real-time live input listener for basic salary typing (NO auto-save or table reload on change/blur)
      const basicInput = tr.querySelector('.salary-basic-input');
      const basicSaveBtn = tr.querySelector('.btn-save-basic');
      if (basicInput) {
        basicInput.addEventListener('input', (e) => {
          markSalaryFieldDirty(emp.id, 'basic', e.target.value);
          updateRowSalaryLive(tr, e.target.value);
        });
        basicInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (basicSaveBtn) basicSaveBtn.click();
          }
        });
      }

      // Real-time live input listener for present days typing
      const presentInput = tr.querySelector('.salary-present-input');
      const presentSaveBtn = tr.querySelector('.btn-save-present');
      if (presentInput) {
        presentInput.addEventListener('input', (e) => {
          markSalaryFieldDirty(emp.id, 'present', e.target.value);
          updateRowSalaryLive(tr);
        });
        presentInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (presentSaveBtn) presentSaveBtn.click();
          }
        });
      }

      // Real-time live input listener for sunday bonus typing
      const sundayInput = tr.querySelector('.salary-sunday-input');
      const sundaySaveBtn = tr.querySelector('.btn-save-sunday');
      if (sundayInput) {
        sundayInput.addEventListener('input', (e) => {
          markSalaryFieldDirty(emp.id, 'sunday', e.target.value);
          updateRowSalaryLive(tr);
        });
        sundayInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (sundaySaveBtn) sundaySaveBtn.click();
          }
        });
      }
    });

    // Update stat cards
    const salTotalEl = document.getElementById('sal-stat-total');
    const salPayEl = document.getElementById('sal-stat-payable');
    const salExpEl = document.getElementById('sal-stat-expenses');
    if (report && report.summary) {
      if (salTotalEl) salTotalEl.textContent = report.summary.totalEmployees;
      if (salPayEl) salPayEl.textContent = 'PKR ' + (report.summary.totalNetSalary || 0).toLocaleString();
      if (salExpEl) salExpEl.textContent = 'PKR ' + (report.summary.totalEffectiveExpenses || 0).toLocaleString();
    } else {
      if (salTotalEl) salTotalEl.textContent = employees.length;
      if (salPayEl) salPayEl.textContent = 'PKR ' + totalPayable.toLocaleString();
      if (salExpEl) salExpEl.textContent = 'PKR ' + totalExpenses.toLocaleString();
    }

    const allLockBtn = document.getElementById('btn-toggle-all-salary-locks');
    if (allLockBtn) {
      const inputs = tbody.querySelectorAll('.salary-basic-input');
      const allLocked = inputs.length > 0 && Array.from(inputs).every(inp => inp.disabled || inp.readOnly);
      allLockBtn.innerHTML = allLocked ? '🔓 Unlock All' : '🔒 Lock All';
      allLockBtn.title = allLocked ? 'Unlock all basic salary inputs' : 'Lock all basic salary inputs';
    }

  } catch (err) {
    tbody.innerHTML = '<tr><td colspan="16" class="table-empty" style="color:var(--color-danger);">Failed to load salary data.</td></tr>';
    console.error('loadSalarySheet error:', err);
  }
}

// Render Accounts PDF Panel & Summary Cards
function renderAccountsPdfPanel(pdf) {
  const uploadZone = document.getElementById('accounts-pdf-upload-zone');
  const idleContent = document.getElementById('accounts-pdf-idle-content');
  const progressBox = document.getElementById('accounts-pdf-upload-progress');
  const activeView = document.getElementById('accounts-pdf-active-view');
  const badgeContainer = document.getElementById('accounts-pdf-status-badge');
  const pdfListContainer = document.getElementById('accounts-pdf-files-list');

  if (!pdf || (!pdf.pdfData && (!pdf.pdfs || pdf.pdfs.length === 0))) {
    if (uploadZone) uploadZone.style.display = 'block';
    if (idleContent) idleContent.style.display = 'block';
    if (progressBox) progressBox.style.display = 'none';
    if (activeView) activeView.style.display = 'none';
    if (badgeContainer) {
      badgeContainer.innerHTML = '<span class="status-indicator" style="background:rgba(148,163,184,0.15); color:#94a3b8; border:1px solid rgba(148,163,184,0.3); font-size:0.78rem;">No PDF Uploaded</span>';
    }
    return;
  }

  // Keep upload area visible so admin can attach more PDFs for the same month!
  if (uploadZone) uploadZone.style.display = 'block';
  if (idleContent) idleContent.style.display = 'block';
  if (progressBox) progressBox.style.display = 'none';
  if (activeView) activeView.style.display = 'block';

  // Render Attached PDFs list
  const pdfFiles = Array.isArray(pdf.pdfs) && pdf.pdfs.length > 0 ? pdf.pdfs : [{
    id: pdf.id || 'pdf_legacy',
    fileName: pdf.fileName || 'Bank_Statement.pdf',
    fileSize: pdf.fileSize || 0,
    uploadedAt: pdf.uploadedAt,
    uploadedBy: pdf.uploadedBy || 'Admin',
    bankName: pdf.bankName || 'Bank Statement',
    transactionCount: (pdf.extractedData || []).length
  }];

  if (pdfListContainer) {
    let listHtml = '<div style="display:flex; flex-direction:column; gap:0.6rem; margin-bottom:1rem;">';
    pdfFiles.forEach(fileItem => {
      const sizeMb = fileItem.fileSize ? (fileItem.fileSize / (1024 * 1024)).toFixed(2) + ' MB' : '';
      const txCnt = fileItem.transactionCount || (fileItem.extractedEntries ? fileItem.extractedEntries.length : 0);
      const fileDate = fileItem.uploadedAt ? new Date(fileItem.uploadedAt).toLocaleDateString('en-US', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '—';
      listHtml += `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:0.5rem; padding:0.65rem 0.85rem; background:rgba(0,0,0,0.3); border:1px solid var(--border-color); border-radius:8px;">
          <div style="display:flex; align-items:center; gap:0.6rem;">
            <span style="font-size:1.2rem;">📑</span>
            <div>
              <div style="font-weight:600; font-size:0.88rem; color:#fff;">${escapeHtml(fileItem.fileName)} <span style="font-size:0.72rem; padding:0.1rem 0.4rem; background:rgba(99,102,241,0.2); color:#a5b4fc; border-radius:4px; margin-left:0.4rem;">${escapeHtml(fileItem.bankName || 'Bank Statement')}</span></div>
              <div style="font-size:0.75rem; color:var(--text-muted);">${sizeMb ? sizeMb + ' • ' : ''}${txCnt} transactions parsed • Uploaded: ${fileDate}</div>
            </div>
          </div>
          <div style="display:flex; gap:0.4rem;">
            <button type="button" onclick="viewAccountsPdfViewerModal()" class="btn btn-secondary" style="padding:0.25rem 0.65rem; font-size:0.78rem;">👁️ View PDF</button>
            <button type="button" onclick="removeAccountsPdfFile('${fileItem.id}')" class="btn btn-danger" style="padding:0.25rem 0.65rem; font-size:0.78rem;">🗑️ Delete File</button>
          </div>
        </div>
      `;
    });
    listHtml += '</div>';
    pdfListContainer.innerHTML = listHtml;
  }

  // Summary Metrics
  const summary = pdf.summary || {};
  const matchedEl = document.getElementById('acc-stat-matched');
  if (matchedEl) matchedEl.textContent = summary.totalMatched || 0;

  const discEl = document.getElementById('acc-stat-discrepancies');
  if (discEl) discEl.textContent = summary.totalDiscrepancies || 0;

  const notFoundEl = document.getElementById('acc-stat-notfound');
  if (notFoundEl) notFoundEl.textContent = summary.totalNotFound || 0;

  const appTotalEl = document.getElementById('acc-stat-app-total');
  if (appTotalEl) appTotalEl.textContent = 'PKR ' + (summary.totalAppSalaries || summary.totalAppExpenses || 0).toLocaleString();

  const pdfTotalEl = document.getElementById('acc-stat-pdf-total');
  if (pdfTotalEl) pdfTotalEl.textContent = 'PKR ' + (summary.totalBankCredits || summary.totalPdfExpenses || 0).toLocaleString();

  const diffTotalEl = document.getElementById('acc-stat-diff-total');
  if (diffTotalEl) diffTotalEl.textContent = 'PKR ' + (summary.totalDifference || 0).toLocaleString();

  // Badge Status
  if (badgeContainer) {
    if (summary.totalDiscrepancies > 0) {
      badgeContainer.innerHTML = `<span class="status-indicator" style="background:rgba(245,158,11,0.18); color:#fbbf24; border:1px solid rgba(245,158,11,0.4); font-size:0.78rem; font-weight:600;">⚠ ${summary.totalDiscrepancies} Discrepanc${summary.totalDiscrepancies > 1 ? 'ies' : 'y'} (${pdfFiles.length} PDF${pdfFiles.length > 1 ? 's' : ''})</span>`;
    } else {
      badgeContainer.innerHTML = `<span class="status-indicator" style="background:rgba(34,197,94,0.18); color:#4ade80; border:1px solid rgba(34,197,94,0.4); font-size:0.78rem; font-weight:600;">✓ Verified (${pdfFiles.length} PDF${pdfFiles.length > 1 ? 's' : ''} Attached)</span>`;
    }
  }
}

// Browser-side PDF Text Extraction via PDF.js for 100x Faster & Lightweight Uploads
async function extractPdfTextInBrowser(file) {
  if (!window.pdfjsLib) return null;
  try {
    const extractionPromise = (async () => {
      const arrayBuffer = await file.arrayBuffer();
      const loadingTask = window.pdfjsLib.getDocument({
        data: arrayBuffer,
        useWorkerFetch: false,
        isEvalSupported: false,
        useSystemFonts: true
      });
      const pdfDoc = await loadingTask.promise;
      const numPages = Math.min(pdfDoc.numPages || 1, 40);
      const pages = [];

      for (let i = 1; i <= numPages; i++) {
        const page = await pdfDoc.getPage(i);
        const textContent = await page.getTextContent({ disableCombineTextItems: false });
        
        const lineMap = new Map();
        textContent.items.forEach(item => {
          if (!item.str || !item.str.trim()) return;
          const y = Math.round((item.transform[5] || 0) * 100) / 100;
          const x = Math.round((item.transform[4] || 0) * 100) / 100;
          let foundY = null;
          for (const existingY of lineMap.keys()) {
            if (Math.abs(existingY - y) <= 3.0) {
              foundY = existingY;
              break;
            }
          }
          const targetY = foundY !== null ? foundY : y;
          if (!lineMap.has(targetY)) lineMap.set(targetY, []);
          lineMap.get(targetY).push({ str: item.str, x, y: targetY });
        });

        const sortedY = Array.from(lineMap.keys()).sort((a, b) => b - a);
        const lines = sortedY.map(yVal => {
          const items = lineMap.get(yVal).sort((a, b) => a.x - b.x);
          const lineText = items.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
          return { y: yVal, text: lineText, items };
        }).filter(l => l.text.length > 0);

        pages.push({ pageNumber: i, lines });
      }

      const rawText = pages.flatMap(p => p.lines.map(l => l.text)).join('\n');
      return { numPages, pages, rawText, fileSize: file.size };
    })();

    // 3.5s timeout: if browser worker is slow or stalls, fall back cleanly to server parsing
    const timeoutPromise = new Promise(resolve => setTimeout(() => resolve(null), 3500));
    return await Promise.race([extractionPromise, timeoutPromise]);
  } catch (e) {
    console.warn('Browser PDF text extraction skipped, using direct upload:', e);
    return null;
  }
}

// Upload Accounts PDF
async function handleAccountsPdfUpload(file, replace = false) {
  if (!file) return;

  if (!adminPasscode) {
    adminPasscode = getAdminPasscode();
  }

  if (!currentSalaryMonth) {
    showToast('Please select a salary month first.', 'warning');
    return;
  }

  // 1. File Type Validation: accept only PDFs
  const isPdf = (file.type === 'application/pdf') || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) {
    showToast('Please select a PDF file.', 'warning');
    return;
  }

  // 2. File Size Validation (35MB max)
  const MAX_FILE_SIZE_MB = 35;
  if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
    showToast(`File is too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum allowed PDF size is ${MAX_FILE_SIZE_MB}MB.`, 'error');
    return;
  }

  // 3. UI State: Show uploading state in drop zone
  const idleContent = document.getElementById('accounts-pdf-idle-content');
  const progressBox = document.getElementById('accounts-pdf-upload-progress');
  const filenameEl = document.getElementById('accounts-pdf-upload-filename');
  const statusEl = document.getElementById('accounts-pdf-upload-status');
  const iconEl = document.getElementById('accounts-pdf-upload-icon');

  if (idleContent) idleContent.style.display = 'none';
  if (progressBox) progressBox.style.display = 'block';
  if (filenameEl) filenameEl.textContent = file.name;
  if (iconEl) iconEl.textContent = '⚡';
  if (statusEl) {
    statusEl.innerHTML = `
      <span class="spinner" style="display:inline-block; width:13px; height:13px; border:2px solid rgba(129,140,248,0.3); border-top-color:#818cf8; border-radius:50%; animation:spin 0.8s linear infinite; vertical-align:middle; margin-right:5px;"></span>
      Processing Bank Statement Quickly...
    `;
  }

  showToast(`⚡ Reading ${file.name}...`, 'info');

  try {
    const extractedText = await extractPdfTextInBrowser(file);
    const payload = {
      month: currentSalaryMonth,
      fileName: file.name,
      replace
    };

    if (extractedText) {
      payload.extractedText = extractedText;
    } else {
      const base64Data = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      payload.pdfBase64 = base64Data;
    }

    if (statusEl) {
      statusEl.innerHTML = `
        <span style="color:#34d399; font-weight:600;">✓ Extracted</span> • 
        <span style="color:#818cf8;">Matching employee bank credits...</span>
      `;
    }
    if (iconEl) iconEl.textContent = '🔍';

    const res = await API.uploadAccountsPdf(payload);

    if (res && res.success) {
      if (statusEl) {
        statusEl.innerHTML = `<span style="color:#34d399; font-weight:700;">✓ Bank Statement Verified!</span>`;
      }
      if (iconEl) iconEl.textContent = '✅';
      showToast('✅ Bank Statement uploaded & expenses verified!', 'success');

      // Instantly render the returned accountsPdf into the UI panel!
      if (res.accountsPdf) {
        currentAccountsPdf = res.accountsPdf;
        renderAccountsPdfPanel(res.accountsPdf);
      }

      // Refresh full salary sheet
      await loadSalarySheet(currentSalaryMonth);
    } else {
      const errMsg = (res && res.error) || 'Failed to process Accounts PDF';
      showToast(errMsg, 'error');
      if (idleContent) idleContent.style.display = 'block';
    }
  } catch (err) {
    if (err.message && err.message.includes('Unauthorized')) {
      showToast('Please verify admin passcode.', 'warning');
      openAdminAuthModal();
    } else {
      showToast('Upload note: ' + err.message, 'error');
    }
    if (idleContent) idleContent.style.display = 'block';
    if (progressBox) progressBox.style.display = 'none';
  }
}

// Re-verify Accounts PDF
async function handleReverifyAccountsPdf() {
  if (!adminPasscode) {
    showToast('Please authenticate as Admin first.', 'warning');
    openAdminAuthModal();
    return;
  }
  if (!currentSalaryMonth) return;
  showToast('Re-verifying against latest attendance records...', 'info');
  try {
    const res = await API.reverifyAccountsPdf(currentSalaryMonth);
    if (res && res.success) {
      showToast('✅ Verification updated!', 'success');
      await loadSalarySheet(currentSalaryMonth);
    } else {
      showToast((res && res.error) || 'Failed to reverify', 'error');
    }
  } catch (err) {
    if (err.message && err.message.includes('Unauthorized')) {
      showToast('Admin session expired. Please unlock Admin mode again.', 'error');
      openAdminAuthModal();
    } else {
      showToast('Error reverifying: ' + err.message, 'error');
    }
  }
}

// Delete Accounts PDF
async function handleDeleteAccountsPdf() {
  if (!adminPasscode) {
    showToast('Please authenticate as Admin first.', 'warning');
    openAdminAuthModal();
    return;
  }
  if (!currentSalaryMonth) return;
  if (!confirm(`Are you sure you want to remove the Accounts PDF for ${currentSalaryMonth}?\n\nThis will clear the verification columns for this month. (Your employee attendance and salaries will NOT be affected).`)) {
    return;
  }

  showToast('Removing Accounts PDF...', 'info');
  try {
    const res = await API.deleteAccountsPdf(currentSalaryMonth);
    if (res && res.success) {
      showToast('Accounts PDF removed.', 'success');
      await loadSalarySheet(currentSalaryMonth);
    } else {
      showToast((res && res.error) || 'Failed to remove', 'error');
    }
  } catch (err) {
    if (err.message && err.message.includes('Unauthorized')) {
      showToast('Admin session expired. Please unlock Admin mode again.', 'error');
      openAdminAuthModal();
    } else {
      showToast('Error removing: ' + err.message, 'error');
    }
  }
}

// Remove single accounts PDF file
async function removeAccountsPdfFile(pdfId) {
  if (!adminPasscode) {
    showToast('Please authenticate as Admin first.', 'warning');
    openAdminAuthModal();
    return;
  }
  if (!currentSalaryMonth || !pdfId) return;
  if (!confirm(`Are you sure you want to remove this attached PDF file?`)) {
    return;
  }

  showToast('Removing attached PDF file...', 'info');
  try {
    const res = await API.deleteAccountsPdfFile(currentSalaryMonth, pdfId);
    if (res && res.success) {
      showToast('Attached PDF file removed.', 'success');
      await loadSalarySheet(currentSalaryMonth);
    } else {
      showToast((res && res.error) || 'Failed to remove file', 'error');
    }
  } catch (err) {
    if (err.message && err.message.includes('Unauthorized')) {
      showToast('Admin session expired. Please unlock Admin mode again.', 'error');
      openAdminAuthModal();
    } else {
      showToast('Error removing file: ' + err.message, 'error');
    }
  }
}

// Table Scroll Helpers for Laptop/Desktop layout navigation
function scrollTableLeft(containerId) {
  const el = document.getElementById(containerId);
  if (el) {
    el.scrollBy({ left: -450, behavior: 'smooth' });
  }
}

function scrollTableRight(containerId) {
  const el = document.getElementById(containerId);
  if (el) {
    el.scrollBy({ left: 450, behavior: 'smooth' });
  }
}

// Global Horizontal Wheel Scroll Listener for Laptop Touchpad & Mouse Users
document.addEventListener('wheel', (e) => {
  const scrollTarget = e.target.closest('#salary-table-wrapper, #monthly-grid-sheet-container, .table-container, .work-record-table-wrap');
  if (scrollTarget) {
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      scrollTarget.scrollLeft += e.deltaX;
    } else if (e.shiftKey && e.deltaY !== 0) {
      scrollTarget.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }
}, { passive: false });

window.removeAccountsPdfFile = removeAccountsPdfFile;
window.scrollTableLeft = scrollTableLeft;
window.scrollTableRight = scrollTableRight;

// Open In-Browser PDF Viewer Modal for a specific file or default PDF
function viewAccountsPdfViewerModal(pdfId = null) {
  if (!currentAccountsPdf) {
    showToast('No PDF data available to preview.', 'warning');
    return;
  }

  const modal = document.getElementById('modal-accounts-pdf-viewer');
  const iframe = document.getElementById('accounts-pdf-iframe');
  const titleEl = document.getElementById('pdf-viewer-title');
  const subtitleEl = document.getElementById('pdf-viewer-subtitle');
  const downloadBtn = document.getElementById('btn-download-accounts-pdf');

  let targetPdf = null;
  if (pdfId && currentAccountsPdf.pdfs && Array.isArray(currentAccountsPdf.pdfs)) {
    targetPdf = currentAccountsPdf.pdfs.find(p => p.id === pdfId);
  }
  if (!targetPdf) {
    if (currentAccountsPdf.pdfs && currentAccountsPdf.pdfs.length > 0) {
      targetPdf = currentAccountsPdf.pdfs[0];
    } else {
      targetPdf = currentAccountsPdf;
    }
  }

  const fileName = (targetPdf && targetPdf.fileName) || currentAccountsPdf.fileName || 'Bank_Statement.pdf';
  const pdfBase64 = (targetPdf && targetPdf.pdfData) || currentAccountsPdf.pdfData || '';

  if (titleEl) titleEl.textContent = `Bank Statement: ${fileName}`;
  if (subtitleEl) subtitleEl.textContent = `Month: ${currentSalaryMonth} • Bank: ${(targetPdf && targetPdf.bankName) || 'Bank Statement'} • Uploaded By: ${(targetPdf && targetPdf.uploadedBy) || currentAccountsPdf.uploadedBy || 'Admin'}`;

  if (pdfBase64) {
    const pdfDataUrl = 'data:application/pdf;base64,' + pdfBase64;
    if (iframe) iframe.src = pdfDataUrl;
    if (downloadBtn) {
      downloadBtn.href = pdfDataUrl;
      downloadBtn.download = fileName;
      downloadBtn.style.display = 'inline-flex';
    }
  } else if (targetPdf && targetPdf.id) {
    if (iframe) iframe.src = `/api/salary/accounts-pdf/view?month=${encodeURIComponent(currentSalaryMonth)}&pdfId=${encodeURIComponent(targetPdf.id)}`;
    if (downloadBtn) {
      downloadBtn.href = `/api/salary/accounts-pdf/file-data?month=${encodeURIComponent(currentSalaryMonth)}&pdfId=${encodeURIComponent(targetPdf.id)}`;
      downloadBtn.download = fileName;
      downloadBtn.style.display = 'inline-flex';
    }
  } else {
    showToast('PDF base64 data not cached. Uploaded text extracted cleanly.', 'info');
  }

  if (modal) modal.classList.remove('hidden');
}

function openAccountsPdfViewer(month) {
  viewAccountsPdfViewerModal();
}

window.viewAccountsPdfViewerModal = viewAccountsPdfViewerModal;
window.openAccountsPdfViewer = openAccountsPdfViewer;

// Open Discrepancy & Verification Detail Modal
let currentSelectedEmployeeIdForMapping = null;

async function openDiscrepancyModal(employeeId) {
  const emp = (currentSalaryEmployees || []).find(e => e.id === employeeId);
  if (!emp) return;

  const verifResults = (currentAccountsPdf && currentAccountsPdf.verificationResults) || [];
  const verif = verifResults.find(v => v.employeeId === employeeId) || {
    appExpense: 0,
    pdfExpense: 0,
    bankCreditTotal: 0,
    applicationTotal: 0,
    difference: 0,
    differenceDirection: 'Equal',
    status: 'NOT_FOUND',
    verificationStatus: 'NOT VERIFIED',
    pdfEntries: [],
    appEntries: [],
    bankTransactions: [],
    includedTransactionsCount: 0
  };

  currentSelectedEmployeeIdForMapping = employeeId;

  const modal = document.getElementById('modal-discrepancy-detail');
  const empInfoEl = document.getElementById('disc-modal-emp-info');
  const appTotalEl = document.getElementById('disc-modal-app-total');
  const pdfTotalEl = document.getElementById('disc-modal-pdf-total');
  const diffEl = document.getElementById('disc-modal-diff');
  const statusBadgeEl = document.getElementById('disc-modal-status-badge');
  const appListEl = document.getElementById('disc-modal-app-list');
  const pdfListEl = document.getElementById('disc-modal-pdf-list');
  const appCountEl = document.getElementById('disc-modal-app-count');
  const pdfCountEl = document.getElementById('disc-modal-pdf-count');
  const unmatchedSelect = document.getElementById('disc-modal-unmatched-select');

  if (empInfoEl) {
    empInfoEl.textContent = `Employee: ${emp.name} (${emp.role || 'Staff'}) • Month: ${currentSalaryMonth}`;
  }

  const appTotal = verif.applicationTotal !== undefined ? verif.applicationTotal : (verif.appExpense || 0);
  const bankTotal = verif.bankCreditTotal !== undefined ? verif.bankCreditTotal : (verif.pdfExpense || 0);
  const diff = verif.difference !== undefined ? verif.difference : Math.abs(bankTotal - appTotal);

  if (appTotalEl) appTotalEl.textContent = 'PKR ' + appTotal.toLocaleString();
  if (pdfTotalEl) pdfTotalEl.textContent = 'PKR ' + bankTotal.toLocaleString();
  if (diffEl) {
    const diffDir = verif.differenceDirection || (bankTotal > appTotal ? 'Bank > Application' : (appTotal > bankTotal ? 'Application > Bank' : 'Equal'));
    const prefix = diffDir === 'Bank > Application' ? '+B ' : (diffDir === 'Application > Bank' ? '+A ' : '');
    diffEl.textContent = prefix + 'PKR ' + diff.toLocaleString();
    diffEl.style.color = Math.abs(diff) < 1.0 ? '#4ade80' : '#fbbf24';
  }

  if (statusBadgeEl) {
    if (verif.verificationStatus === 'VERIFIED / MATCHED' || verif.status === 'MATCHED' || verif.status === 'MATCHED_ZERO') {
      statusBadgeEl.innerHTML = '<span class="verif-badge verif-matched">✓ MATCHED (PKR 0 Diff)</span>';
    } else if (verif.verificationStatus === 'MISMATCH' || verif.status === 'DISCREPANCY') {
      statusBadgeEl.innerHTML = `<span class="verif-badge verif-discrepancy">⚠ MISMATCH (${verif.differenceDirection || 'Diff'})</span>`;
    } else {
      statusBadgeEl.innerHTML = `<span class="verif-badge verif-notfound">? ${escapeHtml(verif.verificationStatus || 'NOT IN ACCOUNTS PDF')}</span>`;
    }
  }

  // Populate Bank PDF Transactions Audit Table
  const bankTxTbody = document.getElementById('disc-modal-bank-tx-tbody');
  const bankTxBadge = document.getElementById('disc-modal-bank-tx-badge');
  const bankTransactions = verif.bankTransactions || [];

  if (bankTxBadge) {
    const incCount = bankTransactions.filter(t => t.status === 'INCLUDED').length;
    bankTxBadge.textContent = `${bankTransactions.length} tx (${incCount} qualifying credits in ${currentSalaryMonth})`;
  }

  if (bankTxTbody) {
    if (bankTransactions.length === 0) {
      bankTxTbody.innerHTML = '<tr><td colspan="7" class="text-muted" style="text-align:center; padding:0.6rem;">No bank transactions found for this employee in the PDF.</td></tr>';
    } else {
      bankTxTbody.innerHTML = bankTransactions.map(bt => {
        let badge = '<span style="color:var(--text-muted);">—</span>';
        if (bt.status === 'INCLUDED') {
          badge = '<span style="background:rgba(34,197,94,0.2); color:#4ade80; padding:2px 6px; border-radius:4px; font-weight:700; font-size:0.72rem;">✓ INCLUDED</span>';
        } else if (bt.status === 'EXCLUDED_MONTH') {
          badge = '<span style="background:rgba(148,163,184,0.15); color:#94a3b8; padding:2px 6px; border-radius:4px; font-size:0.72rem;">⏳ EXCLUDED (MONTH)</span>';
        } else if (bt.status === 'EXCLUDED_DUPLICATE') {
          badge = '<span style="background:rgba(245,158,11,0.2); color:#fbbf24; padding:2px 6px; border-radius:4px; font-size:0.72rem;">⚠️ DUPLICATE</span>';
        } else if (bt.status === 'EXCLUDED_DEBIT') {
          badge = '<span style="background:rgba(99,102,241,0.2); color:#a5b4fc; padding:2px 6px; border-radius:4px; font-size:0.72rem;">ℹ️ DEBIT</span>';
        }

        return `
          <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
            <td style="padding:0.35rem 0.5rem; font-weight:600; color:#e2e8f0; white-space:nowrap;">${escapeHtml(bt.date || bt.rawDate || '—')}</td>
            <td style="padding:0.35rem 0.5rem;">
              <div style="font-weight:600; color:#fff;">${escapeHtml(bt.description || 'Transaction')}</div>
              <div style="font-size:0.7rem; color:var(--text-muted);">Ref: ${escapeHtml(bt.refNo || '—')}</div>
            </td>
            <td style="padding:0.35rem 0.5rem; text-align:right; font-family:monospace; color:${bt.credit > 0 ? '#4ade80' : 'var(--text-muted)'}; font-weight:600;">
              ${bt.credit > 0 ? 'PKR ' + bt.credit.toLocaleString() : '—'}
            </td>
            <td style="padding:0.35rem 0.5rem; text-align:right; font-family:monospace; color:${bt.debit > 0 ? '#f87171' : 'var(--text-muted)'};">
              ${bt.debit > 0 ? 'PKR ' + bt.debit.toLocaleString() : '—'}
            </td>
            <td style="padding:0.35rem 0.5rem; text-align:right; font-family:monospace; color:#cbd5e1;">
              ${bt.balance ? 'PKR ' + bt.balance.toLocaleString() : '—'}
            </td>
            <td style="padding:0.35rem 0.5rem; text-align:center; white-space:nowrap;">
              ${badge}
            </td>
            <td style="padding:0.35rem 0.5rem; font-size:0.72rem; color:var(--text-secondary);">
              ${escapeHtml(bt.reason || '')}
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  // Populate Application Salary Breakdown
  if (appListEl) {
    const brk = verif.applicationBreakdown;
    let brkSummary = '';
    if (brk) {
      brkSummary = `
        <div style="padding:0.5rem 0.75rem; background:rgba(255,255,255,0.04); border-radius:6px; margin-bottom:0.5rem; font-size:0.8rem;">
          <div style="display:flex; justify-content:space-between; margin-bottom:0.25rem;">
            <span style="color:var(--text-muted);">Basic Salary:</span>
            <strong style="color:#fff;">PKR ${(brk.basicSalary || 0).toLocaleString()}</strong>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:0.25rem;">
            <span style="color:var(--text-muted);">Present Days:</span>
            <strong style="color:#22c55e;">${brk.regularDays || 0} days (Earned: PKR ${(brk.regularEarned || 0).toLocaleString()})</strong>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:0.25rem;">
            <span style="color:var(--text-muted);">☀️ Sunday Bonus:</span>
            <strong style="color:#fbbf24;">${brk.sundayDays || 0} Sundays (PKR ${(brk.sundayBonus || 0).toLocaleString()})</strong>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:0.25rem;">
            <span style="color:var(--text-muted);">Expenses Deductions:</span>
            <strong style="color:#f87171;">− PKR ${(brk.expenses || 0).toLocaleString()}</strong>
          </div>
          <div style="display:flex; justify-content:space-between; border-top:1px solid rgba(255,255,255,0.08); padding-top:0.35rem; margin-top:0.35rem;">
            <span style="font-weight:700; color:#a5b4fc;">Net Application Total:</span>
            <strong style="font-size:0.92rem; color:#a5b4fc; font-family:monospace;">PKR ${(brk.netSalary !== undefined ? brk.netSalary : appTotal).toLocaleString()}</strong>
          </div>
        </div>
      `;
    }

    try {
      const detailRes = await API.getEmployeeExpensesDetail(employeeId, currentSalaryMonth);
      const entries = (detailRes && detailRes.details && detailRes.details.entries) || [];
      if (appCountEl) appCountEl.textContent = `(${entries.length} expenses)`;

      let entriesHtml = '';
      if (entries.length === 0) {
        entriesHtml = '<p class="text-muted" style="font-size:0.78rem; margin:0.35rem 0;">No individual clock-out expense deductions.</p>';
      } else {
        entriesHtml = entries.map(e => `
          <div style="padding:0.4rem 0.55rem; background:rgba(255,255,255,0.03); border-radius:5px; margin-bottom:0.35rem; display:flex; justify-content:space-between; align-items:center;">
            <div>
              <div style="font-weight:600; color:#fff; font-size:0.8rem;">${escapeHtml(e.date)}</div>
              <div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(e.description || 'Expense')}</div>
            </div>
            <div style="font-family:monospace; font-weight:700; color:#f87171; font-size:0.8rem;">PKR ${(e.amount || 0).toLocaleString()}</div>
          </div>
        `).join('');
      }
      appListEl.innerHTML = brkSummary + entriesHtml;
    } catch (e) {
      appListEl.innerHTML = brkSummary || '<p style="color:#f87171; font-size:0.8rem;">Failed to load entries.</p>';
    }
  }

  // Populate PDF Lines
  if (pdfListEl) {
    const pdfEntries = verif.pdfEntries || [];
    if (pdfCountEl) pdfCountEl.textContent = `(${pdfEntries.length} lines)`;

    if (pdfEntries.length === 0) {
      pdfListEl.innerHTML = '<p class="text-muted" style="font-size:0.8rem; margin:0.5rem 0;">No matching entries found in Accounts PDF for this name.</p>';
    } else {
      pdfListEl.innerHTML = pdfEntries.map(pe => `
        <div style="padding:0.45rem 0.6rem; background:rgba(255,255,255,0.04); border-radius:6px; margin-bottom:0.4rem; display:flex; justify-content:space-between; align-items:center;">
          <div>
            <div style="font-weight:600; color:#fff;">${escapeHtml(pe.extractedName || emp.name)}</div>
            <div style="font-size:0.72rem; color:var(--text-muted); word-break:break-all;">${escapeHtml(pe.rawLine || pe.details || '')}</div>
          </div>
          <div style="font-family:monospace; font-weight:700; color:#6ee7b7; white-space:nowrap; margin-left:0.5rem;">
            PKR ${(pe.amount || 0).toLocaleString()}
          </div>
        </div>
      `).join('');
    }
  }

  // Populate Date-by-Date Cross-Check Comparison Table
  const reconTbody = document.getElementById('disc-modal-recon-tbody');
  const reconBadge = document.getElementById('disc-modal-recon-badge');
  const dateRecon = verif.dateReconciliation || [];

  if (reconBadge) {
    const exactMatches = dateRecon.filter(d => d.status === 'EXACT_MATCH' || d.status === 'INCLUDED').length;
    reconBadge.textContent = `${dateRecon.length} dates checked • ${exactMatches} matched`;
  }

  if (reconTbody) {
    if (dateRecon.length === 0) {
      reconTbody.innerHTML = '<tr><td colspan="5" class="text-muted" style="text-align:center; padding:0.6rem;">No date records available.</td></tr>';
    } else {
      reconTbody.innerHTML = dateRecon.map(d => {
        let statusBadge = '<span style="color:var(--text-muted);">—</span>';
        let diffColor = '#94a3b8';
        let diffSign = d.difference > 0 ? '+' : '';

        if (d.status === 'EXACT_MATCH' || d.status === 'INCLUDED') {
          statusBadge = '<span style="background:rgba(34,197,94,0.18); color:#4ade80; padding:2px 6px; border-radius:4px; font-weight:600; font-size:0.75rem;">✓ Matched</span>';
          diffColor = '#4ade80';
        } else if (d.status === 'AMOUNT_DIFF' || d.status === 'MISMATCH') {
          statusBadge = '<span style="background:rgba(245,158,11,0.18); color:#fbbf24; padding:2px 6px; border-radius:4px; font-weight:600; font-size:0.75rem;">⚠ Amount Diff</span>';
          diffColor = '#fbbf24';
        } else if (d.status === 'APP_ONLY') {
          statusBadge = '<span style="background:rgba(148,163,184,0.15); color:#94a3b8; padding:2px 6px; border-radius:4px; font-size:0.75rem;">📱 App Only</span>';
          diffColor = '#f87171';
        } else {
          statusBadge = '<span style="background:rgba(129,140,248,0.18); color:#a5b4fc; padding:2px 6px; border-radius:4px; font-size:0.75rem;">📄 Bank PDF</span>';
          diffColor = '#60a5fa';
        }

        return `
          <tr style="border-bottom:1px solid rgba(255,255,255,0.04);">
            <td style="padding:0.4rem 0.5rem; font-weight:600; color:#e2e8f0; white-space:nowrap;">
              ${escapeHtml(d.date || '—')}
            </td>
            <td style="padding:0.4rem 0.5rem; text-align:right; font-family:monospace; color:${d.appAmount > 0 ? '#f87171' : 'var(--text-muted)'};">
              ${d.appAmount > 0 ? 'PKR ' + d.appAmount.toLocaleString() : '—'}
              <div style="font-size:0.7rem; color:var(--text-muted); font-family:var(--font-sans);">${escapeHtml(d.appNotes || '')}</div>
            </td>
            <td style="padding:0.4rem 0.5rem; text-align:right; font-family:monospace; color:${d.pdfAmount > 0 ? '#6ee7b7' : 'var(--text-muted)'};">
              ${d.pdfAmount > 0 ? 'PKR ' + d.pdfAmount.toLocaleString() : '—'}
              <div style="font-size:0.7rem; color:var(--text-muted); font-family:var(--font-sans);">${escapeHtml(d.pdfDetails || '')}</div>
            </td>
            <td style="padding:0.4rem 0.5rem; text-align:right; font-family:monospace; font-weight:700; color:${diffColor};">
              ${d.difference !== 0 ? diffSign + 'PKR ' + Math.abs(d.difference).toLocaleString() : 'PKR 0'}
            </td>
            <td style="padding:0.4rem 0.5rem; text-align:center; white-space:nowrap;">
              ${statusBadge}
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  // Populate Unmatched PDF names dropdown
  if (unmatchedSelect) {
    const unmatched = (currentAccountsPdf && currentAccountsPdf.unmatchedPdfEntries) || [];
    unmatchedSelect.innerHTML = '<option value="">-- Select an unmatched name from PDF to link --</option>';
    unmatched.forEach(u => {
      const opt = document.createElement('option');
      opt.value = u.extractedName;
      opt.textContent = `${u.extractedName} (PKR ${(u.totalAmount || 0).toLocaleString()})`;
      unmatchedSelect.appendChild(opt);
    });
  }

  if (modal) modal.classList.remove('hidden');
}

// Manual Mapping Save
async function handleSaveManualMapping() {
  if (!adminPasscode) {
    showToast('Please authenticate as Admin first.', 'warning');
    openAdminAuthModal();
    return;
  }
  if (!currentSelectedEmployeeIdForMapping || !currentSalaryMonth) return;
  const select = document.getElementById('disc-modal-unmatched-select');
  const extractedName = select ? select.value : '';
  if (!extractedName) {
    showToast('Please select a name from the dropdown to link.', 'warning');
    return;
  }

  showToast(`Linking "${extractedName}" to employee...`, 'info');
  try {
    const res = await API.mapAccountsPdfEmployee(currentSalaryMonth, extractedName, currentSelectedEmployeeIdForMapping);
    if (res && res.success) {
      showToast('✅ Mapped & re-verified successfully!', 'success');
      const modal = document.getElementById('modal-discrepancy-detail');
      if (modal) modal.classList.add('hidden');
      await loadSalarySheet(currentSalaryMonth);
    } else {
      showToast((res && res.error) || 'Failed to map', 'error');
    }
  } catch (err) {
    if (err.message && err.message.includes('Unauthorized')) {
      showToast('Admin session expired. Please unlock Admin mode again.', 'error');
      openAdminAuthModal();
    } else {
      showToast('Error mapping employee: ' + err.message, 'error');
    }
  }
}

// Salary Approval Modal & Confirmation Handlers
let currentApprovingEmployeeId = null;

async function openSalaryApprovalModal(employeeId) {
  if (!adminPasscode) {
    showToast('Admin authentication required to approve salaries.', 'warning');
    openAdminAuthModal();
    return;
  }

  const emp = (currentSalaryEmployees || []).find(e => e.id === employeeId);
  if (!emp) return;

  currentApprovingEmployeeId = employeeId;

  const verifResults = (currentAccountsPdf && currentAccountsPdf.verificationResults) || [];
  const verif = verifResults.find(v => v.employeeId === employeeId) || {
    bankCreditTotal: 0,
    applicationTotal: 0,
    difference: 0,
    differenceDirection: 'Equal',
    verificationStatus: 'NOT VERIFIED',
    includedTransactionsCount: 0
  };

  const modal = document.getElementById('modal-salary-approval');
  const empInfoEl = document.getElementById('sal-appr-emp-info');
  const bankTotalEl = document.getElementById('sal-appr-bank-total');
  const bankTxCountEl = document.getElementById('sal-appr-bank-tx-count');
  const appTotalEl = document.getElementById('sal-appr-app-total');
  const appBreakdownEl = document.getElementById('sal-appr-app-breakdown');
  const diffAmtEl = document.getElementById('sal-appr-diff-amount');
  const diffDirEl = document.getElementById('sal-appr-diff-dir');
  const statusBadgeEl = document.getElementById('sal-appr-status-badge');
  const amountInput = document.getElementById('sal-appr-amount-input');
  const notesInput = document.getElementById('sal-appr-notes-input');
  const existingBanner = document.getElementById('sal-appr-existing-banner');
  const existingAmtEl = document.getElementById('sal-appr-existing-amt');
  const existingMetaEl = document.getElementById('sal-appr-existing-meta');

  if (empInfoEl) {
    empInfoEl.textContent = `Employee: ${emp.name} (${emp.role || 'Staff'}) • Month: ${currentSalaryMonth}`;
  }

  const bankTotal = verif.bankCreditTotal !== undefined ? verif.bankCreditTotal : (verif.pdfExpense || 0);
  const appTotal = verif.applicationTotal !== undefined ? verif.applicationTotal : (verif.appExpense || 0);
  const diffVal = verif.difference !== undefined ? verif.difference : Math.abs(bankTotal - appTotal);

  if (bankTotalEl) bankTotalEl.textContent = 'PKR ' + bankTotal.toLocaleString();
  if (bankTxCountEl) bankTxCountEl.textContent = `${verif.includedTransactionsCount || 0} qualifying credit(s) in ${currentSalaryMonth}`;
  if (appTotalEl) appTotalEl.textContent = 'PKR ' + appTotal.toLocaleString();
  if (appBreakdownEl) {
    const brk = verif.applicationBreakdown || {};
    appBreakdownEl.textContent = `Earned: PKR ${(brk.totalEarned || appTotal).toLocaleString()} − Exp: PKR ${(brk.expenses || 0).toLocaleString()}`;
  }
  if (diffAmtEl) {
    diffAmtEl.textContent = 'PKR ' + diffVal.toLocaleString();
    diffAmtEl.style.color = Math.abs(diffVal) < 1.0 ? '#4ade80' : '#fbbf24';
  }
  if (diffDirEl) {
    diffDirEl.textContent = verif.differenceDirection || (diffVal < 1.0 ? 'Equal' : 'Difference');
  }

  if (statusBadgeEl) {
    if (verif.verificationStatus === 'VERIFIED / MATCHED' || verif.status === 'MATCHED' || verif.status === 'MATCHED_ZERO') {
      statusBadgeEl.innerHTML = '<span class="verif-badge verif-matched">✓ VERIFIED / MATCHED</span>';
    } else if (verif.verificationStatus === 'MISMATCH' || verif.status === 'DISCREPANCY') {
      statusBadgeEl.innerHTML = `<span class="verif-badge verif-discrepancy">⚠ MISMATCH (${verif.differenceDirection || 'Amount Diff'})</span>`;
    } else {
      statusBadgeEl.innerHTML = `<span class="verif-badge verif-notfound">? ${verif.verificationStatus || 'NOT VERIFIED'}</span>`;
    }
  }

  // Check if already approved
  const approval = verif.approval;
  if (approval && approval.approvalStatus === 'APPROVED') {
    if (existingBanner) existingBanner.classList.remove('hidden');
    if (existingAmtEl) existingAmtEl.textContent = 'PKR ' + (approval.approvedAmount || 0).toLocaleString();
    if (existingMetaEl) {
      const d = approval.approvedAt ? new Date(approval.approvedAt).toLocaleString() : '—';
      existingMetaEl.textContent = `Approved by ${approval.approvedBy || 'Admin'} on ${d}${approval.notes ? ' • Notes: ' + approval.notes : ''}`;
    }
    if (amountInput) amountInput.value = approval.approvedAmount;
    if (notesInput) notesInput.value = approval.notes || '';
  } else {
    if (existingBanner) existingBanner.classList.add('hidden');
    if (amountInput) {
      amountInput.value = (bankTotal > 0) ? bankTotal : (appTotal > 0 ? appTotal : '');
    }
    if (notesInput) notesInput.value = '';
  }

  // Quick-fill buttons
  const btnUseBank = document.getElementById('btn-use-bank-total');
  if (btnUseBank) {
    btnUseBank.onclick = () => { if (amountInput) amountInput.value = bankTotal; };
  }
  const btnUseApp = document.getElementById('btn-use-app-total');
  if (btnUseApp) {
    btnUseApp.onclick = () => { if (amountInput) amountInput.value = appTotal; };
  }

  if (modal) modal.classList.remove('hidden');
}

async function handleConfirmSalaryApproval() {
  if (!adminPasscode) {
    showToast('Admin authentication required.', 'warning');
    openAdminAuthModal();
    return;
  }

  if (!currentApprovingEmployeeId || !currentSalaryMonth) {
    showToast('Missing employee or month.', 'error');
    return;
  }

  const emp = (currentSalaryEmployees || []).find(e => e.id === currentApprovingEmployeeId);
  const verifResults = (currentAccountsPdf && currentAccountsPdf.verificationResults) || [];
  const verif = verifResults.find(v => v.employeeId === currentApprovingEmployeeId) || {};

  const amountInput = document.getElementById('sal-appr-amount-input');
  const notesInput = document.getElementById('sal-appr-notes-input');

  const amt = parseFloat(amountInput ? amountInput.value : 0);
  if (isNaN(amt) || amt < 0) {
    showToast('Please enter a valid positive approval amount.', 'warning');
    if (amountInput) amountInput.focus();
    return;
  }

  const notes = notesInput ? notesInput.value.trim() : '';

  try {
    showToast('Saving approval...', 'info');
    const res = await API.approveSalary({
      employeeId: currentApprovingEmployeeId,
      employeeName: emp ? emp.name : '',
      salaryMonth: currentSalaryMonth,
      bankTotal: verif.bankCreditTotal || 0,
      applicationTotal: verif.applicationTotal || 0,
      difference: verif.difference || 0,
      approvedAmount: amt,
      notes,
      verificationRecordId: currentAccountsPdf ? currentAccountsPdf.id : null,
      adminUser: 'Admin'
    });

    if (res && res.success) {
      showToast(`✅ Salary approved for ${emp ? emp.name : 'employee'}: PKR ${amt.toLocaleString()}`, 'success');
      const modal = document.getElementById('modal-salary-approval');
      if (modal) modal.classList.add('hidden');
      window.currentFinalizedSalaryReport = null;
      const tr = document.getElementById(`sal-row-${currentApprovingEmployeeId}`);
      if (tr) {
        const apprTd = tr.querySelector('.cell-sal-approval');
        if (apprTd) {
          apprTd.innerHTML = `
            <button type="button" class="btn btn-sm" style="background:rgba(34,197,94,0.18); color:#4ade80; border:1px solid rgba(34,197,94,0.4); font-size:0.75rem; font-weight:700; padding:0.25rem 0.55rem; border-radius:4px; cursor:pointer;"
              onclick="openSalaryApprovalModal('${currentApprovingEmployeeId}')" title="Approved PKR ${amt.toLocaleString()}">
              ✅ PKR ${amt.toLocaleString()}
            </button>
          `;
        }
      } else {
        await loadSalarySheet(currentSalaryMonth, true);
      }
    } else {
      showToast((res && res.error) || 'Failed to approve salary', 'error');
    }
  } catch (err) {
    showToast('Error approving salary: ' + err.message, 'error');
  }
}

async function handleRevokeSalaryApproval() {
  if (!adminPasscode) {
    showToast('Admin authentication required.', 'warning');
    openAdminAuthModal();
    return;
  }

  if (!currentApprovingEmployeeId || !currentSalaryMonth) return;

  const emp = (currentSalaryEmployees || []).find(e => e.id === currentApprovingEmployeeId);
  const empName = emp ? emp.name : 'this employee';

  if (!confirm(`Are you sure you want to revoke the salary approval for ${empName} for ${currentSalaryMonth}?`)) {
    return;
  }

  try {
    showToast('Revoking approval...', 'info');
    const res = await API.revokeSalaryApproval(currentApprovingEmployeeId, currentSalaryMonth, 'Revoked by admin');
    if (res && res.success) {
      showToast(`Approval revoked for ${empName}.`, 'info');
      const modal = document.getElementById('modal-salary-approval');
      if (modal) modal.classList.add('hidden');
      window.currentFinalizedSalaryReport = null;
      const tr = document.getElementById(`sal-row-${currentApprovingEmployeeId}`);
      if (tr) {
        const apprTd = tr.querySelector('.cell-sal-approval');
        if (apprTd) {
          apprTd.innerHTML = `
            <button type="button" class="btn btn-sm" style="background:#10b981; color:#fff; font-size:0.75rem; font-weight:600; padding:0.25rem 0.55rem; border-radius:4px; border:none; cursor:pointer;"
              onclick="openSalaryApprovalModal('${currentApprovingEmployeeId}')" title="Review & Approve Salary for ${escapeHtml(empName)}">
              🛡️ Approve
            </button>
          `;
        }
      } else {
        await loadSalarySheet(currentSalaryMonth, true);
      }
    } else {
      showToast((res && res.error) || 'Failed to revoke approval', 'error');
    }
  } catch (err) {
    showToast('Error revoking approval: ' + err.message, 'error');
  }
}

// Live recalculation as admin types basic salary, present days, or Sunday bonus
function updateRowSalaryLive(tr, basicVal) {
  if (!tr) return;
  const basicInput = tr.querySelector('.salary-basic-input');
  if (!basicInput) return;
  const basic = (basicVal !== undefined ? parseFloat(basicVal) : parseFloat(basicInput.value)) || 0;
  const presentInput = tr.querySelector('.salary-present-input');
  const totalPresentDays = presentInput ? (parseFloat(presentInput.value) || 0) : (parseFloat(basicInput.dataset.present) || 0);
  const sundayDays = parseFloat(basicInput.dataset.sunday) || 0;
  const expenses = parseFloat(basicInput.dataset.expenses) || 0;

  // REQUIRED PAYROLL FORMULA:
  // PerDaySalary = MonthlySalary / 30
  const perDay = basic > 0 ? Math.round((basic / 30) * 100) / 100 : 0;

  // RegularSalary = PerDaySalary × PresentDays
  const regularEarned = Math.round(totalPresentDays * perDay * 100) / 100;

  // SundayBonus = PerDaySalary × SundayWorked
  const sundayInput = tr.querySelector('.salary-sunday-input');
  let sundayBonus = 0;
  if (sundayInput) {
    const inputVal = parseFloat(sundayInput.value);
    sundayBonus = !isNaN(inputVal) && inputVal >= 0 ? inputVal : Math.round(sundayDays * perDay * 100) / 100;
  } else {
    sundayBonus = Math.round(sundayDays * perDay * 100) / 100;
  }

  // GrossEarnedSalary = RegularSalary + SundayBonus
  const earnedSalary = Math.round((regularEarned + sundayBonus) * 100) / 100;

  // NetSalary = GrossEarnedSalary - Expenses - Deductions + Allowances
  const netSalary = Math.round((earnedSalary - expenses) * 100) / 100;

  const fmt = (v) => typeof v === 'number' ? (v % 1 !== 0 ? v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString()) : '0';

  const cellPerDay = tr.querySelector('.cell-perday');
  const cellRegularEarned = tr.querySelector('.cell-regular-earned');
  const cellEarned = tr.querySelector('.cell-earned');
  const cellNet = tr.querySelector('.cell-net');

  if (cellPerDay) cellPerDay.textContent = fmt(perDay);
  if (cellRegularEarned) cellRegularEarned.textContent = fmt(regularEarned);
  if (cellEarned) cellEarned.textContent = fmt(earnedSalary);
  if (cellNet) {
    cellNet.textContent = fmt(netSalary);
    cellNet.className = 'cell-net ' + (netSalary >= 0 ? 'net-salary-positive' : 'net-salary-negative');
  }

  // Update bank difference cell if present
  const cellBankDiff = tr.querySelector('.cell-bank-diff');
  if (cellBankDiff && cellBankDiff.dataset.bankcredits !== undefined && cellBankDiff.dataset.bankcredits !== '') {
    const bankCredits = parseFloat(cellBankDiff.dataset.bankcredits) || 0;
    const diffVal = Math.round(Math.abs(bankCredits - netSalary) * 100) / 100;
    const diffColor = diffVal < 1.0 ? '#4ade80' : '#fbbf24';
    const diffDir = bankCredits > netSalary ? '+B ' : (netSalary > bankCredits ? '+A ' : '');
    cellBankDiff.innerHTML = `<span style="font-family:monospace; color:${diffColor}; font-weight:700;">${diffDir}PKR ${fmt(diffVal)}</span>`;
  }

  // Update summary cards live
  updateSalarySummaryCards();
}

async function handleSaveSundayBonus(empId, month, btn) {
  const tr = document.getElementById(`sal-row-${empId}`);
  const input = tr ? tr.querySelector('.salary-sunday-input') : document.querySelector(`.salary-sunday-input[data-empid="${empId}"]`);
  if (!input) return;
  const val = parseFloat(input.value);
  if (isNaN(val) || val < 0) {
    showToast('Please enter a valid Sunday bonus amount (>= 0).', 'warning');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = '...';
  }

  try {
    const res = await API.setManualSundayBonus(empId, month, val);
    if (res && res.success) {
      showToast(`✅ Sunday bonus saved (PKR ${val.toLocaleString()})! Salary recalculated.`, 'success');
      clearSalaryFieldDirty(empId, 'sunday');
      window.currentFinalizedSalaryReport = null;

      if (tr) {
        const badgeContainer = tr.querySelector('.sunday-badge-container');
        if (badgeContainer) {
          badgeContainer.innerHTML = `
            <span class="badge-manual" style="background:rgba(245,158,11,0.18); color:#f59e0b; border:1px solid rgba(245,158,11,0.35); border-radius:4px; padding:1px 5px; font-weight:600;" title="Edited by Admin">✏️ Manual</span>
            <button type="button" class="btn-reset-sunday" 
              onclick="handleResetSundayBonus('${empId}', '${month}', this)"
              style="background:none; border:none; color:#a5b4fc; font-size:0.72rem; cursor:pointer; text-decoration:underline; padding:0;"
              title="Reset to auto-calculated Sunday bonus">↺ Reset</button>
          `;
        }
        input.value = val;
        updateRowSalaryLive(tr);
      }
    } else {
      showToast((res && res.error) || 'Failed to save Sunday bonus', 'error');
    }
  } catch (err) {
    showToast('Failed to save Sunday bonus: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '💾 Save';
    }
  }
}

async function handleResetSundayBonus(empId, month, btn) {
  if (!confirm('Reset Sunday Bonus to auto-calculated value? This will remove the manual override.')) return;
  const tr = document.getElementById(`sal-row-${empId}`);
  const input = tr ? tr.querySelector('.salary-sunday-input') : document.querySelector(`.salary-sunday-input[data-empid="${empId}"]`);
  if (!input) return;

  if (btn) {
    btn.disabled = true;
    btn.textContent = '...';
  }
  try {
    const res = await API.resetManualSundayBonus(empId, month);
    if (res && res.success) {
      showToast('↺ Reset to auto-calculated Sunday bonus!', 'success');
      clearSalaryFieldDirty(empId, 'sunday');
      window.currentFinalizedSalaryReport = null;

      const autoVal = parseFloat(input.dataset.auto) || 0;
      input.value = autoVal;
      if (tr) {
        const badgeContainer = tr.querySelector('.sunday-badge-container');
        if (badgeContainer) {
          badgeContainer.innerHTML = `
            <span class="badge-auto" style="background:rgba(148,163,184,0.12); color:#94a3b8; border:1px solid rgba(148,163,184,0.25); border-radius:4px; padding:1px 5px; font-weight:500;">🤖 Auto</span>
          `;
        }
        updateRowSalaryLive(tr);
      }
    } else {
      showToast((res && res.error) || 'Failed to reset Sunday bonus', 'error');
    }
  } catch (err) {
    showToast('Failed to reset: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '↺ Reset';
    }
  }
}

async function handleSavePresentDays(empId, month, btn) {
  const tr = document.getElementById(`sal-row-${empId}`);
  const input = tr ? tr.querySelector('.salary-present-input') : document.querySelector(`.salary-present-input[data-empid="${empId}"]`);
  if (!input) return;
  const val = parseFloat(input.value);
  if (isNaN(val) || val < 0 || val > 31) {
    showToast('Please enter a valid number of present days between 0 and 31.', 'warning');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = '...';
  }

  try {
    const res = await API.setManualPresentDays(empId, month, val);
    if (res && res.success) {
      showToast(`✅ Present days saved (${val} days)! Salary recalculated.`, 'success');
      clearSalaryFieldDirty(empId, 'present');
      window.currentFinalizedSalaryReport = null;

      if (tr) {
        const badgeContainer = tr.querySelector('.present-badge-container');
        if (badgeContainer) {
          badgeContainer.innerHTML = `
            <span class="badge-manual" style="background:rgba(245,158,11,0.18); color:#f59e0b; border:1px solid rgba(245,158,11,0.35); border-radius:4px; padding:1px 5px; font-weight:600;" title="Edited by Admin">✏️ Manual</span>
            <button type="button" class="btn-reset-present" 
              onclick="handleResetPresentDays('${empId}', '${month}', this)"
              style="background:none; border:none; color:#a5b4fc; font-size:0.72rem; cursor:pointer; text-decoration:underline; padding:0;"
              title="Reset to auto-calculated attendance">↺ Reset</button>
          `;
        }
        input.value = val;
        updateRowSalaryLive(tr);
      }
    } else {
      showToast((res && res.error) || 'Failed to save present days', 'error');
    }
  } catch (err) {
    showToast('Failed to save present days: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '💾 Save';
    }
  }
}

async function handleResetPresentDays(empId, month, btn) {
  if (!confirm('Reset Present Days to auto-calculated attendance? This will remove the manual override.')) return;
  const tr = document.getElementById(`sal-row-${empId}`);
  const input = tr ? tr.querySelector('.salary-present-input') : document.querySelector(`.salary-present-input[data-empid="${empId}"]`);
  if (!input) return;

  if (btn) {
    btn.disabled = true;
    btn.textContent = '...';
  }
  try {
    const res = await API.resetManualPresentDays(empId, month);
    if (res && res.success) {
      showToast('↺ Reset to auto-calculated attendance!', 'success');
      clearSalaryFieldDirty(empId, 'present');
      window.currentFinalizedSalaryReport = null;

      const autoDays = parseFloat(input.dataset.auto) || 0;
      input.value = autoDays;
      if (tr) {
        const badgeContainer = tr.querySelector('.present-badge-container');
        if (badgeContainer) {
          badgeContainer.innerHTML = `
            <span class="badge-auto" style="background:rgba(148,163,184,0.12); color:#94a3b8; border:1px solid rgba(148,163,184,0.25); border-radius:4px; padding:1px 5px; font-weight:500;">🤖 Auto</span>
          `;
        }
        updateRowSalaryLive(tr);
      }
    } else {
      showToast((res && res.error) || 'Failed to reset present days', 'error');
    }
  } catch (err) {
    showToast('Failed to reset: ' + err.message, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '↺ Reset';
    }
  }
}

function handleDeleteSalaryRow(btn) {
  if (!btn) return;
  const empId = btn.dataset.empid;
  const empName = btn.dataset.empname || 'Employee';
  handleDeleteEmployee(empId, empName);
}

async function handleArchiveSalaryEmployee(empId, empName, month) {
  const confirmMsg = `Are you sure you want to remove "${empName}" from the Salary Sheet?\n\n` +
    `• They will be archived and hidden from the active Salary Sheet, PDF, and CSV.\n` +
    `• ALL historical attendance records and past salary data will be SAFELY PRESERVED.\n\n` +
    `Click OK to proceed.`;
  if (!confirm(confirmMsg)) return;

  try {
    const res = await API.archiveSalaryEmployee(empId);
    if (res && res.success) {
      showToast(`🗑 Employee "${empName}" removed from Salary Sheet.`, 'success');
      await loadSalarySheet(month, true);
    } else {
      showToast((res && res.error) || 'Failed to archive employee', 'error');
    }
  } catch (err) {
    showToast('Failed to archive employee: ' + err.message, 'error');
  }
}

async function handleSetBasicSalary(btn) {
  const empId = btn.dataset.empid;
  const month = btn.dataset.month;
  const tr = document.getElementById(`sal-row-${empId}`) || btn.closest('tr');
  const input = tr ? tr.querySelector('.salary-basic-input') : btn.parentElement.querySelector('.salary-basic-input');
  const value = parseFloat(input ? input.value : 0) || 0;
  if (!empId || !month) return;

  btn.disabled = true;
  btn.textContent = '...';
  try {
    const res = await API.setSalaryBasic(empId, month, value);
    if (res && res.success !== false) {
      showToast(`✅ Basic salary saved & locked (PKR ${value.toLocaleString()})!`, 'success');
      clearSalaryFieldDirty(empId, 'basic');
      window.currentFinalizedSalaryReport = null;
      if (tr) {
        updateRowSalaryLive(tr, value);
        // Automatically lock after writing/saving
        setSalaryLockState(empId, month, true);
        updateSalaryLockUI(tr, true);
      }
    } else {
      showToast((res && res.error) || 'Failed to save basic salary', 'error');
    }
  } catch (err) {
    showToast('Failed to save basic salary: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save';
  }
}

async function handleGenerateSingleSalary(empId, month) {
  const tr = document.getElementById(`sal-row-${empId}`);
  try {
    showToast('Recalculating employee salary...', 'info');
    const res = await API.generateSalary(empId, month);
    if (res && res.success && res.salary) {
      const sal = res.salary;
      if (tr) {
        const basicInput = tr.querySelector('.salary-basic-input');
        if (basicInput) {
          basicInput.value = sal.basicSalary || '';
          basicInput.dataset.regular = sal.regularPresentDays !== undefined ? sal.regularPresentDays : (sal.presentDays || 0);
          basicInput.dataset.sunday = sal.sundayPresentDays !== undefined ? sal.sundayPresentDays : 0;
          basicInput.dataset.expenses = sal.totalExpenses || 0;
        }
        const presentInput = tr.querySelector('.salary-present-input');
        if (presentInput) {
          const autoDays = sal.autoPresentDays !== undefined ? sal.autoPresentDays : (sal.presentDays || 0);
          presentInput.dataset.auto = autoDays;
          presentInput.value = sal.presentDays !== undefined ? sal.presentDays : autoDays;
          const presentBadge = tr.querySelector('.present-badge-container');
          if (presentBadge) {
            if (sal.isManualPresentDays) {
              presentBadge.innerHTML = `
                <span class="badge-manual" style="background:rgba(245,158,11,0.18); color:#f59e0b; border:1px solid rgba(245,158,11,0.35); border-radius:4px; padding:1px 5px; font-weight:600;">✏️ Manual</span>
                <button type="button" class="btn-reset-present" 
                  onclick="handleResetPresentDays('${empId}', '${month}', this)"
                  style="background:none; border:none; color:#a5b4fc; font-size:0.72rem; cursor:pointer; text-decoration:underline; padding:0;"
                  title="Reset to auto-calculated attendance">↺ Reset</button>
              `;
            } else {
              presentBadge.innerHTML = `<span class="badge-auto" style="background:rgba(148,163,184,0.12); color:#94a3b8; border:1px solid rgba(148,163,184,0.25); border-radius:4px; padding:1px 5px; font-weight:500;">🤖 Auto</span>`;
            }
          }
        }
        const sundayInput = tr.querySelector('.salary-sunday-input');
        if (sundayInput) {
          const autoBonus = sal.autoSundayBonus !== undefined ? sal.autoSundayBonus : 0;
          sundayInput.dataset.auto = autoBonus;
          sundayInput.value = sal.sundayBonus !== undefined ? sal.sundayBonus : autoBonus;
          const sundayBadge = tr.querySelector('.sunday-badge-container');
          if (sundayBadge) {
            if (sal.isManualSundayBonus) {
              sundayBadge.innerHTML = `
                <span class="badge-manual" style="background:rgba(245,158,11,0.18); color:#f59e0b; border:1px solid rgba(245,158,11,0.35); border-radius:4px; padding:1px 5px; font-weight:600;">✏️ Manual</span>
                <button type="button" class="btn-reset-sunday" 
                  onclick="handleResetSundayBonus('${empId}', '${month}', this)"
                  style="background:none; border:none; color:#a5b4fc; font-size:0.72rem; cursor:pointer; text-decoration:underline; padding:0;"
                  title="Reset to auto-calculated Sunday bonus">↺ Reset</button>
              `;
            } else {
              sundayBadge.innerHTML = `<span class="badge-auto" style="background:rgba(148,163,184,0.12); color:#94a3b8; border:1px solid rgba(148,163,184,0.25); border-radius:4px; padding:1px 5px; font-weight:500;">🤖 Auto</span>`;
            }
          }
        }
        clearEmployeeSalaryDirty(empId);
        window.currentFinalizedSalaryReport = null;
        updateRowSalaryLive(tr);
      }
      showToast('⚡ Salary recalculated!', 'success');
    } else {
      await loadSalarySheet(month, true);
    }
  } catch (err) {
    showToast('Failed to recalculate salary: ' + err.message, 'error');
  }
}

async function handleGenerateAllSalaries() {
  const picker = document.getElementById('salary-month-picker');
  const month = (picker ? picker.value : '') || getCurrentMonthString();
  if (!month) { showToast('Please select a month first.', 'warning'); return; }

  const btn = document.getElementById('btn-generate-all-salaries');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Generating...'; }

  try {
    showToast('Generating salaries for all employees...', 'info');
    const res = await API.generateAllSalaries(month);
    const count = res.salaries ? res.salaries.length : 0;
    showToast(`✅ Generated salaries for ${count} employee(s)!`, 'success');
    await loadSalarySheet(month);
  } catch (err) {
    showToast('Failed to generate salaries: ' + err.message, 'error');
    console.error('handleGenerateAllSalaries error:', err);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '⚡ Generate All Salaries'; }
  }
}

// Native printable popup window fallback
function openNativePrintSalarySheet(htmlContent, title) {
  const printWin = window.open('', '_blank', 'width=1150,height=800');
  if (!printWin) {
    window.print();
    return;
  }
  printWin.document.open();
  printWin.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <title>${escapeHtml(title)}</title>
      <style>
        @page { size: A4 landscape; margin: 6mm; }
        * { box-sizing: border-box; }
        body { margin: 0; padding: 12px; font-family: Arial, -apple-system, sans-serif; color: #111827; background: #ffffff; }
        @media print {
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .no-print { display: none !important; }
        }
      </style>
    </head>
    <body>
      ${htmlContent}
      <script>
        window.onload = function() {
          setTimeout(function() {
            window.print();
          }, 350);
        };
      </script>
    </body>
    </html>
  `);
  printWin.document.close();
}

// Extract live salary data directly from DOM or fallback structures
function extractSalaryDataForExport(month) {
  const tbody = document.getElementById('salary-table-body');
  const rows = tbody ? tbody.querySelectorAll('tr[id^="sal-row-"]') : [];
  const employees = [];

  if (rows && rows.length > 0) {
    rows.forEach((tr, idx) => {
      const empId = tr.id.replace('sal-row-', '');
      // Name (strip any button text like Delete)
      const nameEl = tr.querySelector('td:nth-child(2) span') || (tr.cells[1] ? tr.cells[1].querySelector('span') : null);
      let name = nameEl ? nameEl.textContent.trim() : '';
      if (!name && tr.cells[1]) {
        name = tr.cells[1].textContent.replace('🗑️ Delete', '').replace('Delete', '').trim();
      }
      if (!name) name = `Employee #${idx + 1}`;

      // Designation / Role
      const roleCell = tr.cells[2];
      const designation = roleCell ? roleCell.textContent.trim() : 'Staff';

      // Basic Salary
      const basicInput = tr.querySelector('.salary-basic-input');
      const basicSalary = parseFloat(basicInput ? basicInput.value : 0) || 0;

      // Month Days (Standard 30 Days)
      const monthDays = 30;

      // Present Days
      const presentInput = tr.querySelector('.salary-present-input');
      const presentDays = parseFloat(presentInput ? presentInput.value : 0) || 0;

      // Per Day
      const perDay = basicSalary > 0 ? Math.round((basicSalary / 30) * 100) / 100 : 0;

      // Regular Earned
      const regEarnedEl = tr.querySelector('.cell-regular-earned');
      const regularEarned = regEarnedEl ? (parseFloat(regEarnedEl.textContent.replace(/[^0-9.-]/g, '')) || 0) : Math.round(presentDays * perDay);

      // Sunday Bonus
      const sundayInput = tr.querySelector('.salary-sunday-input');
      const sundayBonus = parseFloat(sundayInput ? sundayInput.value : 0) || 0;

      // Extra Days
      const extraEl = tr.querySelector('.cell-extra-bonus');
      const extraDaysBonus = extraEl ? (parseFloat(extraEl.textContent.replace(/[^0-9.-]/g, '')) || 0) : 0;

      // Aug 14 Bonus
      const aug14El = tr.querySelector('.cell-aug14-bonus');
      const aug14Bonus = aug14El ? (parseFloat(aug14El.textContent.replace(/[^0-9.-]/g, '')) || 0) : 0;

      // Earned Total
      const earnedEl = tr.querySelector('.cell-earned');
      let earnedSalary = earnedEl ? (parseFloat(earnedEl.textContent.replace(/[^0-9.-]/g, '')) || 0) : 0;
      if (!earnedSalary) {
        earnedSalary = regularEarned + sundayBonus + extraDaysBonus + aug14Bonus;
      }

      // Expenses
      const expEl = tr.querySelector('.cell-expense');
      let expenses = 0;
      if (expEl) {
        expenses = parseFloat(expEl.textContent.replace(/[^0-9.-]/g, '')) || 0;
      }

      // Late arrival details
      let lateCount = 0;
      let lateDaysDeducted = 0;
      let lateDeductionAmount = 0;
      if (window.currentFinalizedSalaryReport && Array.isArray(window.currentFinalizedSalaryReport.employees)) {
        const found = window.currentFinalizedSalaryReport.employees.find(x => x.id === empId);
        if (found) {
          lateCount = found.lateCount || 0;
          lateDaysDeducted = found.lateDaysDeducted || 0;
          lateDeductionAmount = found.lateDeductionAmount || 0;
        }
      }

      // Net Salary
      const netEl = tr.querySelector('.cell-net');
      let netSalary = netEl ? (parseFloat(netEl.textContent.replace(/[^0-9.-]/g, '')) || 0) : (earnedSalary - expenses - lateDeductionAmount);

      employees.push({
        id: empId,
        name,
        designation,
        basicSalary,
        monthDays,
        presentDays,
        perDay,
        regularEarned,
        sundayBonus,
        earnedSalary,
        expenses,
        lateCount,
        lateDaysDeducted,
        lateDeductionAmount,
        netSalary
      });
    });
  }

  // Fallback to window.currentFinalizedSalaryReport if DOM was empty
  if (employees.length === 0 && window.currentFinalizedSalaryReport && Array.isArray(window.currentFinalizedSalaryReport.employees) && window.currentFinalizedSalaryReport.employees.length > 0) {
    window.currentFinalizedSalaryReport.employees.forEach(e => {
      employees.push({
        id: e.id || e.employeeId,
        name: e.name || 'Employee',
        designation: e.role || e.designation || 'Staff',
        basicSalary: e.basicSalary || 0,
        monthDays: 30,
        presentDays: e.presentDays !== undefined ? e.presentDays : 0,
        perDay: e.perDaySalary || (e.basicSalary > 0 ? Math.round((e.basicSalary / 30) * 100) / 100 : 0),
        regularEarned: e.regularEarned || 0,
        sundayBonus: e.sundayBonus || 0,
        earnedSalary: e.earnedSalary || 0,
        expenses: e.totalExpenses !== undefined ? e.totalExpenses : (e.claimedExpenses || 0),
        lateCount: e.lateCount || 0,
        lateDaysDeducted: e.lateDaysDeducted || 0,
        lateDeductionAmount: e.lateDeductionAmount || 0,
        netSalary: e.netSalary || 0,
        itemizedExpenses: e.itemizedExpenses || []
      });
    });
  }

  // Fallback to currentSalaryEmployees if needed
  if (employees.length === 0 && Array.isArray(currentSalaryEmployees) && currentSalaryEmployees.length > 0) {
    currentSalaryEmployees.forEach(e => {
      const basic = e.basicSalary || 0;
      const pres = e.presentDays !== undefined ? e.presentDays : 0;
      const earned = e.earnedSalary || (basic > 0 ? Math.round((basic / 30) * pres) : 0);
      const exp = e.totalExpenses || 0;
      employees.push({
        id: e.id,
        name: e.name || 'Employee',
        designation: e.role || e.designation || 'Staff',
        basicSalary: basic,
        monthDays: 30,
        presentDays: pres,
        perDay: basic > 0 ? Math.round((basic / 30) * 100) / 100 : 0,
        regularEarned: earned,
        sundayBonus: 0,
        earnedSalary: earned,
        expenses: exp,
        netSalary: earned - exp
      });
    });
  }

  return employees;
}

async function printSalarySheet() {
  const month = currentSalaryMonth || (document.getElementById('salary-month-picker') ? document.getElementById('salary-month-picker').value : '') || getCurrentMonthString();
  if (!month) {
    showToast('Please select and load a salary sheet first.', 'warning');
    return;
  }

  showToast('Generating official Salary Sheet PDF...', 'info');

  let employees = extractSalaryDataForExport(month);

  // If still empty, attempt to load finalized report from API
  if (!employees || employees.length === 0) {
    try {
      const res = await API.getFinalizedSalaryReport(month);
      if (res && res.report) {
        window.currentFinalizedSalaryReport = res.report;
        employees = extractSalaryDataForExport(month);
      }
    } catch (e) {
      console.warn('Could not fetch report for print fallback:', e);
    }
  }

  if (!employees || employees.length === 0) {
    showToast('No salary data found to export. Please click "Load Sheet" first.', 'error');
    return;
  }

  const fmt = (v) => typeof v === 'number' ? Math.round(v).toLocaleString() : (v || '0');
  const orgName = (window.settings && window.settings.officeName) || (window.currentFinalizedSalaryReport && window.currentFinalizedSalaryReport.officeName) || 'Company Office';
  const monthTitle = (window.currentFinalizedSalaryReport && window.currentFinalizedSalaryReport.formattedMonth) || month;
  const nowStr = new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  const runId = `SAL-${month.replace('-', '')}-${Date.now().toString(36).slice(-4).toUpperCase()}`;

  // Totals calculation
  const totalEmployees = employees.length;
  const totalBasic = employees.reduce((s, e) => s + (e.basicSalary || 0), 0);
  const totalEarned = employees.reduce((s, e) => s + (e.earnedSalary || 0), 0);
  const totalExpenses = employees.reduce((s, e) => s + (e.expenses || 0), 0);
  const totalLateDeductions = employees.reduce((s, e) => s + (e.lateDeductionAmount || 0), 0);
  const totalNet = employees.reduce((s, e) => s + (e.netSalary || 0), 0);

  // Collect itemized expenses if available in report or DOM
  const itemizedList = (window.currentFinalizedSalaryReport && window.currentFinalizedSalaryReport.employees) ? window.currentFinalizedSalaryReport.employees.filter(e => e.itemizedExpenses && e.itemizedExpenses.length > 0) : [];

  // Build the clean, professional printable HTML
  // Pattern requested: SR # | EMPLOYEE NAME | DESIGNATION | BASIC SALARY | MONTH DAYS | PRESENT DAYS | EARNED SALARY | EXPENSES | NET SALARY | SIGNATURE
  const htmlContent = `
    <!-- HEADER -->
    <div style="border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-start;">
      <div>
        <h1 style="font-size: 22px; font-weight: 800; color: #0f172a; margin: 0 0 3px 0; text-transform: uppercase; letter-spacing: 0.5px;">${escapeHtml(orgName)}</h1>
        <h2 style="font-size: 13px; font-weight: 700; color: #2563eb; margin: 0; text-transform: uppercase; letter-spacing: 0.3px;">Official Monthly Salary Sheet & Expense Reconciliation</h2>
        <div style="font-size: 11px; color: #475569; margin-top: 4px;">
          Billing Month: <strong style="color: #0f172a;">${escapeHtml(monthTitle)}</strong> &nbsp;|&nbsp; 
          Month Divisor: <strong>30 Days Standard</strong> &nbsp;|&nbsp; 
          Disbursement Status: <span style="background: #dcfce7; color: #15803d; padding: 1px 6px; border-radius: 3px; font-weight: 700; font-size: 10px;">APPROVED</span>
        </div>
      </div>
      <div style="text-align: right; font-size: 10px; color: #475569;">
        <div>Reference ID: <strong style="font-family: monospace; color: #0f172a; font-size: 11px;">${runId}</strong></div>
        <div>Generated: <strong>${nowStr}</strong></div>
        <div style="margin-top: 3px; font-size: 9px; color: #64748b;">Currency: <strong>PKR (Pakistani Rupee)</strong></div>
      </div>
    </div>

    <!-- SUMMARY KPI CARDS -->
    <div style="display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-bottom: 16px;">
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; text-align: center;">
        <div style="font-size: 10px; color: #64748b; text-transform: uppercase; font-weight: 700;">Total Staff</div>
        <div style="font-size: 17px; font-weight: 800; color: #0f172a; margin-top: 2px;">${totalEmployees}</div>
      </div>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; text-align: center;">
        <div style="font-size: 10px; color: #64748b; text-transform: uppercase; font-weight: 700;">Total Basic Payroll</div>
        <div style="font-size: 14px; font-weight: 800; color: #2563eb; margin-top: 2px;">PKR ${fmt(totalBasic)}</div>
      </div>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; text-align: center;">
        <div style="font-size: 10px; color: #64748b; text-transform: uppercase; font-weight: 700;">Total Earned Salary</div>
        <div style="font-size: 14px; font-weight: 800; color: #4f46e5; margin-top: 2px;">PKR ${fmt(totalEarned)}</div>
      </div>
      <div style="background: #fef2f2; border: 1px solid #fecaca; border-radius: 6px; padding: 8px 10px; text-align: center;">
        <div style="font-size: 10px; color: #dc2626; text-transform: uppercase; font-weight: 700;">Total Expenses</div>
        <div style="font-size: 14px; font-weight: 800; color: #b91c1c; margin-top: 2px;">PKR ${fmt(totalExpenses)}</div>
      </div>
      <div style="background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; padding: 8px 10px; text-align: center;">
        <div style="font-size: 10px; color: #16a34a; text-transform: uppercase; font-weight: 700;">Total Net Payable</div>
        <div style="font-size: 16px; font-weight: 800; color: #15803d; margin-top: 2px;">PKR ${fmt(totalNet)}</div>
      </div>
    </div>

    <!-- MASTER SALARY TABLE (Requested pattern: SR # | EMPLOYEE NAME | DESIGNATION | BASIC SALARY | MONTH DAYS | PRESENT DAYS | EARNED SALARY | EXPENSES | NET SALARY | SIGNATURE) -->
    <div style="margin-bottom: 20px;">
      <table style="width: 100%; border-collapse: collapse; font-size: 10.5px;">
        <thead>
          <tr style="background: #0f172a; color: #ffffff; text-align: left; font-size: 10px; text-transform: uppercase;">
            <th style="padding: 7px 5px; width: 34px; text-align: center; border: 1px solid #1e293b;">SR #</th>
            <th style="padding: 7px 8px; width: 175px; border: 1px solid #1e293b;">EMPLOYEE NAME</th>
            <th style="padding: 7px 8px; width: 135px; border: 1px solid #1e293b;">DESIGNATION</th>
            <th style="padding: 7px 8px; width: 110px; text-align: right; border: 1px solid #1e293b;">BASIC SALARY</th>
            <th style="padding: 7px 4px; width: 50px; text-align: center; border: 1px solid #1e293b;">MONTH DAYS</th>
            <th style="padding: 7px 4px; width: 60px; text-align: center; border: 1px solid #1e293b;">PRESENT DAYS</th>
            <th style="padding: 7px 8px; width: 110px; text-align: right; border: 1px solid #1e293b;">EARNED SALARY</th>
            <th style="padding: 7px 8px; width: 100px; text-align: right; border: 1px solid #1e293b; color: #fca5a5;">EXPENSES</th>
            <th style="padding: 7px 8px; width: 95px; text-align: center; border: 1px solid #1e293b; color: #fca5a5;">LATES (−)</th>
            <th style="padding: 7px 8px; width: 115px; text-align: right; border: 1px solid #1e293b; color: #86efac;">NET SALARY</th>
            <th style="padding: 7px 8px; width: 120px; text-align: center; border: 1px solid #1e293b;">SIGNATURE</th>
          </tr>
        </thead>
        <tbody>
          ${employees.map((e, idx) => `
            <tr style="border-bottom: 1px solid #e2e8f0; ${idx % 2 === 1 ? 'background: #f8fafc;' : 'background: #ffffff;'}">
              <td style="padding: 6px 4px; text-align: center; color: #64748b; font-weight: 600; border: 1px solid #e2e8f0;">${idx + 1}</td>
              <td style="padding: 6px 8px; font-weight: 700; color: #0f172a; border: 1px solid #e2e8f0;">${escapeHtml(e.name)}</td>
              <td style="padding: 6px 8px; color: #334155; font-weight: 600; text-transform: capitalize; border: 1px solid #e2e8f0;">${escapeHtml(e.designation)}</td>
              <td style="padding: 6px 8px; text-align: right; font-family: monospace; font-weight: 600; color: #1e293b; border: 1px solid #e2e8f0;">PKR ${fmt(e.basicSalary)}</td>
              <td style="padding: 6px 4px; text-align: center; color: #64748b; border: 1px solid #e2e8f0;">30</td>
              <td style="padding: 6px 4px; text-align: center; font-weight: 700; color: #16a34a; border: 1px solid #e2e8f0;">${e.presentDays}</td>
              <td style="padding: 6px 8px; text-align: right; font-family: monospace; font-weight: 600; color: #1e293b; border: 1px solid #e2e8f0;">PKR ${fmt(e.earnedSalary)}</td>
              <td style="padding: 6px 8px; text-align: right; font-family: monospace; font-weight: 700; color: ${e.expenses > 0 ? '#dc2626' : '#64748b'}; border: 1px solid #e2e8f0;">
                ${e.expenses > 0 ? 'PKR ' + fmt(e.expenses) : '0'}
              </td>
              <td style="padding: 6px 6px; text-align: center; font-family: monospace; font-weight: 600; color: ${(e.lateDeductionAmount || 0) > 0 ? '#dc2626' : '#64748b'}; border: 1px solid #e2e8f0;">
                ${(e.lateDaysDeducted || 0) > 0 ? `${e.lateCount} (-${fmt(e.lateDeductionAmount)})` : (e.lateCount > 0 ? `${e.lateCount} lates` : '0')}
              </td>
              <td style="padding: 6px 8px; text-align: right; font-family: monospace; font-weight: 800; color: #15803d; background: #f0fdf4; border: 1px solid #e2e8f0; font-size: 11.5px;">
                PKR ${fmt(e.netSalary)}
              </td>
              <td style="padding: 6px 8px; text-align: center; vertical-align: middle; border: 1px solid #e2e8f0;">
                <div style="border-bottom: 1px dotted #94a3b8; height: 16px; margin: 4px auto 0 auto; width: 85%;"></div>
              </td>
            </tr>
          `).join('')}
        </tbody>
        <tfoot>
          <tr style="background: #1e293b; color: #ffffff; font-weight: 800; border-top: 2px solid #0f172a;">
            <td colspan="3" style="padding: 8px 10px; text-align: right; text-transform: uppercase; border: 1px solid #334155;">GRAND TOTALS:</td>
            <td style="padding: 8px; text-align: right; font-family: monospace; border: 1px solid #334155;">PKR ${fmt(totalBasic)}</td>
            <td colspan="2" style="border: 1px solid #334155; text-align: center; color: #94a3b8; font-size: 9.5px;">${totalEmployees} Staff</td>
            <td style="padding: 8px; text-align: right; font-family: monospace; border: 1px solid #334155;">PKR ${fmt(totalEarned)}</td>
            <td style="padding: 8px; text-align: right; font-family: monospace; color: #fca5a5; border: 1px solid #334155;">PKR ${fmt(totalExpenses)}</td>
            <td style="padding: 8px; text-align: center; font-family: monospace; color: #fca5a5; border: 1px solid #334155;">PKR ${fmt(totalLateDeductions)}</td>
            <td style="padding: 8px; text-align: right; font-family: monospace; color: #86efac; border: 1px solid #334155; font-size: 11.5px;">PKR ${fmt(totalNet)}</td>
            <td style="border: 1px solid #334155;"></td>
          </tr>
        </tfoot>
      </table>
    </div>

    ${itemizedList.length > 0 ? `
      <!-- ITEMIZED EXPENSES BREAKDOWN -->
      <div style="margin-bottom: 20px; page-break-inside: avoid;">
        <h3 style="font-size: 11px; font-weight: 700; color: #1e293b; text-transform: uppercase; margin: 0 0 6px 0; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px;">
          Itemized Monthly Expenses Breakdown (Reconciled from Daily Clock-Outs)
        </h3>
        <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px;">
          ${itemizedList.map(e => `
            <div style="border: 1px solid #e2e8f0; border-radius: 4px; padding: 6px 8px; background: #fafafa; font-size: 9px;">
              <div style="display: flex; justify-content: space-between; font-weight: 700; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; margin-bottom: 4px;">
                <span>${escapeHtml(e.name)} <span style="font-weight: 400; color: #64748b;">(${escapeHtml(e.role || 'Staff')})</span></span>
                <span style="color: #dc2626;">Total: PKR ${fmt(e.totalExpenses)}</span>
              </div>
              <table style="width: 100%; border-collapse: collapse; font-size: 8.5px;">
                ${(e.itemizedExpenses || []).map(item => `
                  <tr style="border-bottom: 1px dotted #e2e8f0;">
                    <td style="color: #64748b; width: 65px; padding: 2px 0;">${item.date}</td>
                    <td style="padding: 2px 4px; color: #334155;">${escapeHtml(item.description || 'Expense')}</td>
                    <td style="text-align: right; font-family: monospace; font-weight: 600; color: #dc2626; padding: 2px 0;">PKR ${fmt(item.amount)}</td>
                  </tr>
                `).join('')}
              </table>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}

    <!-- CERTIFICATION & OFFICIAL SIGN-OFF -->
    <div style="border-top: 2px solid #cbd5e1; padding-top: 14px; margin-top: 16px; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; page-break-inside: avoid;">
      <div style="border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px; background: #f8fafc;">
        <div style="font-size: 10px; font-weight: 700; color: #1e293b; text-transform: uppercase; margin-bottom: 22px;">1. Prepared By (Accountant / HR)</div>
        <div style="border-top: 1px dashed #94a3b8; padding-top: 5px; font-size: 9px; color: #475569; display: flex; justify-content: space-between;">
          <span>Name: ________________</span>
          <span>Signature: ________________</span>
        </div>
      </div>
      <div style="border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px; background: #f8fafc;">
        <div style="font-size: 10px; font-weight: 700; color: #1e293b; text-transform: uppercase; margin-bottom: 22px;">2. Verified By (Expense Reconciler)</div>
        <div style="border-top: 1px dashed #94a3b8; padding-top: 5px; font-size: 9px; color: #475569; display: flex; justify-content: space-between;">
          <span>Name: <strong>Admin 1</strong></span>
          <span>Signature: ________________</span>
        </div>
      </div>
      <div style="border: 1px solid #e2e8f0; border-radius: 4px; padding: 10px; background: #f8fafc;">
        <div style="font-size: 10px; font-weight: 700; color: #1e293b; text-transform: uppercase; margin-bottom: 22px;">3. Final Approval (Managing Director)</div>
        <div style="border-top: 1px dashed #94a3b8; padding-top: 5px; font-size: 9px; color: #475569; display: flex; justify-content: space-between;">
          <span>Name: <strong>Senior Admin</strong></span>
          <span>Signature: ________________</span>
        </div>
      </div>
    </div>
  `;

  // Sleek progress overlay to indicate document generation
  const overlay = document.createElement('div');
  overlay.id = 'salary-pdf-loading-overlay';
  overlay.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; background:rgba(15,23,42,0.85); z-index:999999; display:flex; flex-direction:column; align-items:center; justify-content:center; color:#ffffff; font-family:Arial, sans-serif; backdrop-filter:blur(4px);';
  overlay.innerHTML = `
    <div style="background:#1e293b; border:1px solid #334155; border-radius:12px; padding:24px 36px; text-align:center; box-shadow:0 20px 40px rgba(0,0,0,0.5);">
      <div style="font-size:2.2rem; margin-bottom:10px;">📄</div>
      <div style="font-size:1.15rem; font-weight:700; margin-bottom:6px;">Generating Salary Sheet PDF...</div>
      <div style="font-size:0.85rem; color:#94a3b8;">Capturing document layout, please wait...</div>
    </div>
  `;
  document.body.appendChild(overlay);

  // CRITICAL FIX FOR BLANK PDF:
  // DO NOT position with left: -9999px / top: -9999px. That places elements outside viewport coordinates,
  // causing html2canvas to render an empty white canvas.
  // Instead, position it fixed at top:0, left:0 right beneath the loading overlay!
  const printContainer = document.createElement('div');
  printContainer.id = 'salary-sheet-pdf-render-target';
  printContainer.className = 'pdf-export-container';
  printContainer.style.cssText = 'position:fixed; left:0; top:0; width:1120px; z-index:999990; background:#ffffff; color:#111827; box-sizing:border-box; padding:20px 24px; font-family:Arial, Helvetica, sans-serif; font-size:11px; line-height:1.4; overflow:visible;';
  printContainer.innerHTML = htmlContent;
  document.body.appendChild(printContainer);

  const opt = {
    margin: [6, 6, 6, 6],
    filename: `Salary_Sheet_${month}_${runId}.pdf`,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: {
      scale: 2,
      useCORS: true,
      logging: false,
      scrollX: 0,
      scrollY: 0,
      windowWidth: 1120
    },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' },
    pagebreak: { mode: ['avoid-all', 'css', 'legacy'] }
  };

  try {
    if (window.html2pdf) {
      await window.html2pdf().set(opt).from(printContainer).save();
      showToast(`✅ PDF ${opt.filename} downloaded successfully!`, 'success');
    } else {
      openNativePrintSalarySheet(htmlContent, `Salary Sheet - ${month}`);
    }
  } catch (err) {
    console.error('PDF export error:', err);
    showToast('html2pdf encountered an issue, opening print window...', 'info');
    openNativePrintSalarySheet(htmlContent, `Salary Sheet - ${month}`);
  } finally {
    if (document.body.contains(printContainer)) {
      document.body.removeChild(printContainer);
    }
    if (document.body.contains(overlay)) {
      document.body.removeChild(overlay);
    }
  }
}

async function exportSalarySheetCSV(monthOverride) {
  const picker = document.getElementById('salary-month-picker');
  const month = monthOverride || (picker ? picker.value : '') || currentSalaryMonth || getCurrentMonthString();
  if (!month) {
    showToast('Please select a month first.', 'warning');
    return;
  }

  showToast('Generating Salary Sheet CSV...', 'info');

  let report = window.currentFinalizedSalaryReport;
  if (!report || report.month !== month) {
    try {
      const res = await API.getFinalizedSalaryReport(month);
      report = res && res.report;
      window.currentFinalizedSalaryReport = report;
    } catch (e) {
      console.warn('Could not fetch finalized report for CSV:', e);
    }
  }

  if (!report || !report.employees || report.employees.length === 0) {
    showToast('No salary records found to export.', 'error');
    return;
  }

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const headers = [
    'Sr No',
    'Employee ID',
    'Employee Name',
    'Role',
    'Basic Salary (PKR)',
    'Divisor Days',
    'Present Days',
    'Calculation Type',
    'Per Day Rate (PKR)',
    'Regular Earned (PKR)',
    'Sunday Bonus (PKR)',
    'Sunday Bonus Type',
    'Earned Total (PKR)',
    'Claimed Expenses (PKR)',
    'Net Payable (PKR)',
    'Bank Credits (PKR)',
    'Bank Difference (PKR)',
    'Bank Match Status',
    'Salary Approval Status'
  ];

  const rows = [headers.map(escapeCsv).join(',')];

  report.employees.forEach((emp, idx) => {
    const row = [
      idx + 1,
      emp.id,
      emp.name,
      emp.role || 'Staff',
      emp.basicSalary || 0,
      30,
      emp.presentDays,
      emp.isManualPresentDays ? 'Manual' : 'Auto',
      emp.perDaySalary || 0,
      emp.regularEarned || 0,
      emp.sundayBonus || 0,
      emp.isManualSundayBonus ? 'Manual' : 'Auto',
      emp.earnedSalary || 0,
      emp.totalExpenses || 0,
      emp.netSalary || 0,
      emp.bankCredits || 0,
      emp.bankDifference || 0,
      emp.bankStatus || '—',
      emp.salaryApprovalStatus || 'PENDING'
    ];
    rows.push(row.map(escapeCsv).join(','));
  });

  // Summary row
  if (report.summary) {
    rows.push(['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''].map(escapeCsv).join(','));
    const summaryRow = [
      'TOTALS',
      '',
      `Total Staff: ${report.summary.totalEmployees}`,
      '',
      report.summary.totalBaseSalary || 0,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      report.summary.totalEarnedSalary || 0,
      report.summary.totalClaimedExpenses || 0,
      report.summary.totalNetSalary || 0,
      report.summary.totalBankCredits || 0,
      '',
      '',
      ''
    ];
    rows.push(summaryRow.map(escapeCsv).join(','));
  }

  const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + encodeURIComponent(rows.join('\r\n'));
  const link = document.createElement('a');
  link.setAttribute('href', csvContent);
  link.setAttribute('download', `Salary_Sheet_${month}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast(`✅ Salary Sheet CSV exported for ${month}!`, 'success');
}

// ─── Expense Verification & Senior Admin Approval UI Logic ───────────────────
let currentExpVerifyEmpId = null;
let currentExpApproveEmpId = null;

function previewExpenseAttachment(encodedDataUrl, name) {
  const dataUrl = decodeURIComponent(encodedDataUrl || '');
  if (!dataUrl) {
    showToast('No receipt file available.', 'warning');
    return;
  }
  const isPdf = dataUrl.startsWith('data:application/pdf') || (name && name.toLowerCase().endsWith('.pdf'));
  if (isPdf) {
    const w = window.open();
    if (w) {
      w.document.write('<iframe src="' + dataUrl + '" frameborder="0" style="border:0; top:0; left:0; bottom:0; right:0; width:100%; height:100%;" allowfullscreen></iframe>');
    }
  } else {
    openPhotoModal(dataUrl);
  }
}
window.previewExpenseAttachment = previewExpenseAttachment;

async function openExpenseVerifyModal(empId) {
  currentExpVerifyEmpId = empId;
  const emp = (currentSalaryEmployees || []).find(e => e.id === empId);
  const expVer = (currentExpenseVerifications && currentExpenseVerifications[empId]) || null;
  const salRow = document.getElementById(`sal-row-${empId}`);
  
  const modal = document.getElementById('modal-expense-verify');
  if (!modal) return;

  const subtitleEl = document.getElementById('exp-verify-subtitle');
  const claimedEl = document.getElementById('exp-verify-claimed');
  const periodEl = document.getElementById('exp-verify-period');
  const itemizedEl = document.getElementById('exp-verify-itemized-container');
  const itemCountEl = document.getElementById('exp-verify-item-count');
  const amtInput = document.getElementById('exp-verify-amount-input');
  const adminNameInput = document.getElementById('exp-verify-admin-name');
  const passcodeInput = document.getElementById('exp-verify-passcode');
  const notesInput = document.getElementById('exp-verify-notes');
  const auditBox = document.getElementById('exp-verify-audit-box');

  const empName = emp ? emp.name : 'Employee';
  if (subtitleEl) subtitleEl.textContent = `${empName} • ${currentSalaryMonth}`;
  if (periodEl) periodEl.textContent = currentSalaryMonth;

  let claimed = 0;
  if (emp && typeof emp.totalExpenses === 'number' && emp.totalExpenses > 0) {
    claimed = emp.totalExpenses;
  } else if (expVer && typeof expVer.claimedAmount === 'number' && expVer.claimedAmount > 0) {
    claimed = expVer.claimedAmount;
  } else if (salRow) {
    const input = salRow.querySelector('.salary-basic-input');
    claimed = input ? (parseFloat(input.dataset.expenses) || 0) : 0;
  }
  if (claimedEl) claimedEl.textContent = 'PKR ' + claimed.toLocaleString();

  // Itemized breakdown & bills from server
  if (itemizedEl) {
    itemizedEl.innerHTML = '<div style="color:var(--text-muted); text-align:center; padding:1rem 0;">Loading claims and attached receipts...</div>';
    try {
      const res = await API.getEmployeeExpensesDetail(empId, currentSalaryMonth);
      const entries = (res && res.details && res.details.entries) || [];
      const totalFromDetails = (res && res.details && res.details.totalExpense) || 0;
      if (totalFromDetails > 0) {
        claimed = totalFromDetails;
        if (claimedEl) claimedEl.textContent = 'PKR ' + claimed.toLocaleString();
        if (amtInput && (!amtInput.value || amtInput.value === '0')) {
          amtInput.value = claimed;
        }
      }
      if (itemCountEl) itemCountEl.textContent = `${entries.length} items`;

      if (entries.length === 0) {
        itemizedEl.innerHTML = '<div style="color:var(--text-muted); text-align:center; padding:1rem 0;">No individual expense entries or bills recorded for this month.</div>';
      } else {
        itemizedEl.innerHTML = `
          <div style="display:flex; flex-direction:column; gap:6px;">
            ${entries.map((e, idx) => {
              const isBill = Boolean(e.isBill || e.billId);
              const hasAtts = Array.isArray(e.attachments) && e.attachments.length > 0;
              const badgeColor = isBill ? '#3b82f6' : (e.source && e.source.includes('Clock-Out') ? '#10b981' : '#f59e0b');
              const badgeLabel = isBill ? `📄 Bill #${escapeHtml(e.billNumber || e.billId || (idx + 1))}` : (e.source || 'Expense');
              const statusBadge = isBill && e.status ? `
                <span style="font-size:0.68rem; padding:1px 5px; border-radius:3px; background:${e.status === 'VERIFIED' ? 'rgba(59,130,246,0.2)' : (e.status === 'REJECTED' ? 'rgba(239,68,68,0.2)' : 'rgba(245,158,11,0.2)')}; color:${e.status === 'VERIFIED' ? '#60a5fa' : (e.status === 'REJECTED' ? '#f87171' : '#fbbf24')}; border:1px solid currentColor; font-weight:700;">
                  ${escapeHtml(e.status)}
                </span>
              ` : '';
              
              let attsHtml = '';
              if (hasAtts) {
                attsHtml = `
                  <div style="display:flex; gap:6px; margin-top:5px; flex-wrap:wrap; align-items:center;">
                    <span style="font-size:0.7rem; color:var(--text-muted);">Receipts:</span>
                    ${e.attachments.map((att, aIdx) => `
                      <button type="button" class="btn btn-sm" onclick="previewExpenseAttachment('${encodeURIComponent(att.dataUrl || '')}', '${escapeHtml(att.name || 'Receipt')}')" style="background:rgba(59,130,246,0.18); color:#60a5fa; border:1px solid rgba(59,130,246,0.4); font-size:0.7rem; padding:2px 7px; border-radius:4px; cursor:pointer; display:inline-flex; align-items:center; gap:3px;" title="Click to view full receipt photo">
                        <span>📎</span> ${escapeHtml(att.name || `Receipt ${aIdx + 1}`)}
                      </button>
                    `).join('')}
                  </div>
                `;
              }

              return `
                <div style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.06); border-radius:6px; padding:0.55rem 0.75rem;">
                  <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.5rem;">
                    <div style="flex:1;">
                      <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                        <span style="font-size:0.7rem; font-weight:700; color:#fff; background:rgba(255,255,255,0.08); padding:1px 6px; border-radius:3px; border:1px solid ${badgeColor};">
                          ${badgeLabel}
                        </span>
                        ${statusBadge}
                        <span style="font-size:0.72rem; color:#94a3b8;">${escapeHtml(e.date || '')}</span>
                        ${e.category ? `<span style="font-size:0.68rem; color:#cbd5e1; background:rgba(255,255,255,0.05); padding:1px 5px; border-radius:3px;">${escapeHtml(e.category)}</span>` : ''}
                      </div>
                      <div style="font-size:0.78rem; color:#e2e8f0; margin-top:3px;">
                        ${escapeHtml(e.description || e.notes || 'No description provided')}
                      </div>
                      ${attsHtml}
                    </div>
                    <div style="text-align:right; font-family:monospace; font-weight:700; color:#f87171; font-size:0.85rem; white-space:nowrap;">
                      PKR ${(Number(e.amount)||0).toLocaleString()}
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `;
      }
    } catch (e) {
      itemizedEl.innerHTML = `<div style="color:#f87171; text-align:center; padding:1rem 0;">Error loading details: ${escapeHtml(e.message)}</div>`;
    }
  }

  // Pre-fill amount
  if (amtInput) {
    if (expVer && typeof expVer.verifiedAmount === 'number') {
      amtInput.value = expVer.verifiedAmount;
    } else {
      amtInput.value = claimed > 0 ? claimed : '';
    }
  }

  if (adminNameInput) {
    adminNameInput.value = (expVer && expVer.verifiedBy) || 'Admin 1';
  }
  if (passcodeInput) {
    passcodeInput.value = adminPasscode || getAdminPasscode() || '';
  }
  if (notesInput) {
    notesInput.value = (expVer && expVer.notes) || '';
  }

  // Audit history
  if (auditBox) {
    if (expVer && Array.isArray(expVer.auditLog) && expVer.auditLog.length > 0) {
      auditBox.classList.remove('hidden');
      const last = expVer.auditLog[expVer.auditLog.length - 1];
      const isRej = last.action === 'REJECTED' || expVer.verificationStatus === 'REJECTED';
      const actionColor = isRej ? '#f87171' : '#60a5fa';
      auditBox.innerHTML = `<strong>Last Activity:</strong> <span style="color:${actionColor}; font-weight:700;">${escapeHtml(last.action || 'VERIFIED')}</span> by ${escapeHtml(last.by || 'Admin')} on ${new Date(last.at).toLocaleString()}${last.notes || last.rejectionReason ? ` (Reason/Note: ${escapeHtml(last.notes || last.rejectionReason)})` : ''}`;
    } else {
      auditBox.classList.add('hidden');
    }
  }

  modal.classList.remove('hidden');
}

function closeExpenseVerifyModal() {
  const modal = document.getElementById('modal-expense-verify');
  if (modal) modal.classList.add('hidden');
  currentExpVerifyEmpId = null;
}

async function submitExpenseVerification() {
  if (!currentExpVerifyEmpId) return;

  const amtInput = document.getElementById('exp-verify-amount-input');
  const passcodeInput = document.getElementById('exp-verify-passcode');
  const adminNameInput = document.getElementById('exp-verify-admin-name');
  const notesInput = document.getElementById('exp-verify-notes');

  const amt = parseFloat(amtInput ? amtInput.value : '');
  if (isNaN(amt) || amt < 0) {
    showToast('Please enter a valid verified amount (0 or more).', 'warning');
    if (amtInput) amtInput.focus();
    return;
  }

  const passcode = (passcodeInput ? passcodeInput.value.trim() : '') || adminPasscode || getAdminPasscode() || '';
  if (!passcode) {
    showToast('Please enter the Admin passcode.', 'warning');
    if (passcodeInput) passcodeInput.focus();
    return;
  }

  const adminName = (adminNameInput && adminNameInput.value.trim()) || 'Admin 1';
  const notes = notesInput ? notesInput.value.trim() : '';
  const emp = (currentSalaryEmployees || []).find(e => e.id === currentExpVerifyEmpId);
  const expVer = (currentExpenseVerifications && currentExpenseVerifications[currentExpVerifyEmpId]) || null;
  const claimed = expVer ? expVer.claimedAmount : 0;

  const btn = document.getElementById('btn-submit-expense-verify');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

  try {
    const res = await API.verifyExpense({
      employeeId: currentExpVerifyEmpId,
      employeeName: emp ? emp.name : '',
      salaryMonth: currentSalaryMonth,
      claimedAmount: claimed,
      verifiedAmount: amt,
      verifiedBy: adminName,
      notes,
      passcode
    });

    if (res && res.success) {
      showToast(`✓ Expenses & bills verified by ${adminName}: PKR ${amt.toLocaleString()}`, 'success');
      const verifiedId = currentExpVerifyEmpId;
      closeExpenseVerifyModal();
      window.currentFinalizedSalaryReport = null;
      const tr = document.getElementById(`sal-row-${verifiedId}`);
      if (tr) {
        const basicInput = tr.querySelector('.salary-basic-input');
        if (basicInput) basicInput.dataset.expenses = amt;
        const verifyBtn = tr.querySelector('.cell-expenses button[onclick*="openExpenseVerifyModal"]');
        if (verifyBtn) {
          verifyBtn.style.background = 'rgba(59,130,246,0.18)';
          verifyBtn.style.color = '#60a5fa';
          verifyBtn.style.border = '1px solid rgba(59,130,246,0.5)';
          verifyBtn.style.fontWeight = '700';
          verifyBtn.textContent = `✓ Ver: ${amt.toLocaleString()}`;
        }
        updateRowSalaryLive(tr);
      } else {
        await loadSalarySheet(currentSalaryMonth, true);
      }
    } else {
      showToast((res && res.error) || 'Failed to verify expense', 'error');
    }
  } catch (err) {
    showToast('Verification failed: ' + err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<span>✓</span> Approve &amp; Verify'; }
  }
}

async function rejectExpenseFromSalaryModal() {
  if (!currentExpVerifyEmpId) return;

  const passcodeInput = document.getElementById('exp-verify-passcode');
  const adminNameInput = document.getElementById('exp-verify-admin-name');
  const notesInput = document.getElementById('exp-verify-notes');

  const passcode = (passcodeInput ? passcodeInput.value.trim() : '') || adminPasscode || getAdminPasscode() || '';
  if (!passcode) {
    showToast('Please enter the Admin passcode to reject.', 'warning');
    if (passcodeInput) passcodeInput.focus();
    return;
  }

  const adminName = (adminNameInput && adminNameInput.value.trim()) || 'Admin 1';
  const notes = notesInput ? notesInput.value.trim() : '';
  if (!notes) {
    showToast('Please enter a comment or reason for rejection in Admin Comments.', 'warning');
    if (notesInput) notesInput.focus();
    return;
  }

  const emp = (currentSalaryEmployees || []).find(e => e.id === currentExpVerifyEmpId);
  const empName = emp ? emp.name : 'Employee';

  if (!confirm(`Are you sure you want to REJECT all claimed expenses and bills for ${empName} for ${currentSalaryMonth}? This will reset verified expenses to PKR 0 and mark bills as REJECTED.`)) {
    return;
  }

  const btn = document.getElementById('btn-reject-expense-verify');
  if (btn) { btn.disabled = true; btn.textContent = 'Rejecting...'; }

  try {
    const res = await API.rejectExpense({
      employeeId: currentExpVerifyEmpId,
      employeeName: empName,
      salaryMonth: currentSalaryMonth,
      rejectionReason: notes,
      rejectedBy: adminName,
      notes,
      passcode
    });

    if (res && res.success) {
      showToast(`✖ Claimed expenses & bills rejected by ${adminName}`, 'success');
      const verifiedId = currentExpVerifyEmpId;
      closeExpenseVerifyModal();
      window.currentFinalizedSalaryReport = null;

      const tr = document.getElementById(`sal-row-${verifiedId}`);
      if (tr) {
        const basicInput = tr.querySelector('.salary-basic-input');
        if (basicInput) basicInput.dataset.expenses = 0;
        const verifyBtn = tr.querySelector('.cell-expenses button[onclick*="openExpenseVerifyModal"]');
        if (verifyBtn) {
          verifyBtn.style.background = 'rgba(239,68,68,0.18)';
          verifyBtn.style.color = '#f87171';
          verifyBtn.style.border = '1px solid rgba(239,68,68,0.5)';
          verifyBtn.style.fontWeight = '700';
          verifyBtn.textContent = '✖ Rej: PKR 0';
          verifyBtn.title = `Rejected by ${adminName}: ${notes}`;
        }
        updateRowSalaryLive(tr);
      } else {
        await loadSalarySheet(currentSalaryMonth, true);
      }
    } else {
      showToast((res && res.error) || 'Failed to reject expense', 'error');
    }
  } catch (err) {
    showToast('Rejection failed: ' + err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<span>✖</span> Reject Expense / Bills'; }
  }
}
window.rejectExpenseFromSalaryModal = rejectExpenseFromSalaryModal;

async function openExpenseApproveModal(empId) {
  currentExpApproveEmpId = empId;
  const emp = (currentSalaryEmployees || []).find(e => e.id === empId);
  const expVer = (currentExpenseVerifications && currentExpenseVerifications[empId]) || null;
  const salRow = document.getElementById(`sal-row-${empId}`);

  const modal = document.getElementById('modal-expense-approve');
  if (!modal) return;

  const subtitleEl = document.getElementById('exp-approve-subtitle');
  const claimedEl = document.getElementById('exp-approve-claimed');
  const verifiedEl = document.getElementById('exp-approve-verified');
  const verifiedByEl = document.getElementById('exp-approve-verified-by');
  const maxHintEl = document.getElementById('exp-approve-max-hint');
  const amtInput = document.getElementById('exp-approve-amount-input');
  const seniorNameInput = document.getElementById('exp-approve-senior-name');
  const passcodeInput = document.getElementById('exp-approve-passcode');
  const notesInput = document.getElementById('exp-approve-notes');
  const auditBox = document.getElementById('exp-approve-audit-box');

  const empName = emp ? emp.name : 'Employee';
  if (subtitleEl) subtitleEl.textContent = `${empName} • ${currentSalaryMonth}`;

  let claimed = 0;
  if (expVer && typeof expVer.claimedAmount === 'number') {
    claimed = expVer.claimedAmount;
  } else if (salRow) {
    const input = salRow.querySelector('.salary-basic-input');
    claimed = input ? (parseFloat(input.dataset.expenses) || 0) : 0;
  }
  if (claimedEl) claimedEl.textContent = 'PKR ' + claimed.toLocaleString();

  const verifiedAmt = (expVer && typeof expVer.verifiedAmount === 'number') ? expVer.verifiedAmount : claimed;
  if (verifiedEl) verifiedEl.textContent = 'PKR ' + verifiedAmt.toLocaleString();
  if (verifiedByEl) {
    if (expVer && expVer.verifiedBy) {
      verifiedByEl.textContent = `By ${expVer.verifiedBy} on ${new Date(expVer.verifiedAt || Date.now()).toLocaleDateString()}`;
    } else {
      verifiedByEl.textContent = 'Pending Admin 1 verification';
    }
  }
  if (maxHintEl) maxHintEl.textContent = 'PKR ' + verifiedAmt.toLocaleString();

  // Pre-fill approved amount
  if (amtInput) {
    if (expVer && typeof expVer.approvedAmount === 'number') {
      amtInput.value = expVer.approvedAmount;
    } else {
      amtInput.value = verifiedAmt;
    }
    amtInput.max = verifiedAmt;
  }

  if (seniorNameInput) {
    seniorNameInput.value = (expVer && expVer.approvedBy) || 'Senior Admin';
  }
  if (passcodeInput) {
    passcodeInput.value = '';
  }
  if (notesInput) {
    notesInput.value = (expVer && expVer.notes) || '';
  }

  if (auditBox) {
    if (expVer && Array.isArray(expVer.auditLog) && expVer.auditLog.length > 0) {
      auditBox.classList.remove('hidden');
      auditBox.innerHTML = `<strong>Approval History:</strong><ul style="margin:4px 0 0 16px; padding:0;">${
        expVer.auditLog.map(a => `<li>${escapeHtml(a.action)}: PKR ${(a.approvedAmount||a.verifiedAmount||0).toLocaleString()} by ${escapeHtml(a.by||'Admin')} (${new Date(a.at).toLocaleDateString()})</li>`).join('')
      }</ul>`;
    } else {
      auditBox.classList.add('hidden');
    }
  }

  modal.classList.remove('hidden');
}

function closeExpenseApproveModal() {
  const modal = document.getElementById('modal-expense-approve');
  if (modal) modal.classList.add('hidden');
  currentExpApproveEmpId = null;
}

async function submitExpenseApproval() {
  if (!currentExpApproveEmpId) return;

  const amtInput = document.getElementById('exp-approve-amount-input');
  const passcodeInput = document.getElementById('exp-approve-passcode');
  const seniorNameInput = document.getElementById('exp-approve-senior-name');
  const notesInput = document.getElementById('exp-approve-notes');

  const amt = parseFloat(amtInput ? amtInput.value : '');
  if (isNaN(amt) || amt < 0) {
    showToast('Please enter a valid approved amount (0 or more).', 'warning');
    if (amtInput) amtInput.focus();
    return;
  }

  const expVer = (currentExpenseVerifications && currentExpenseVerifications[currentExpApproveEmpId]) || null;
  const verifiedLimit = (expVer && typeof expVer.verifiedAmount === 'number') ? expVer.verifiedAmount : null;

  if (verifiedLimit !== null && amt > verifiedLimit) {
    showToast(`Approved amount (PKR ${amt.toLocaleString()}) cannot exceed verified amount (PKR ${verifiedLimit.toLocaleString()}).`, 'error');
    if (amtInput) amtInput.focus();
    return;
  }

  const passcode = (passcodeInput ? passcodeInput.value.trim() : '');
  if (!passcode) {
    showToast('Please enter the Senior Admin passcode.', 'warning');
    if (passcodeInput) passcodeInput.focus();
    return;
  }

  const seniorName = (seniorNameInput && seniorNameInput.value.trim()) || 'Senior Admin';
  const notes = notesInput ? notesInput.value.trim() : '';
  const emp = (currentSalaryEmployees || []).find(e => e.id === currentExpApproveEmpId);

  const btn = document.getElementById('btn-submit-expense-approve');
  if (btn) { btn.disabled = true; btn.textContent = 'Approving...'; }

  try {
    const res = await API.approveExpense({
      employeeId: currentExpApproveEmpId,
      employeeName: emp ? emp.name : '',
      salaryMonth: currentSalaryMonth,
      claimedAmount: expVer ? expVer.claimedAmount : amt,
      approvedAmount: amt,
      approvedBy: seniorName,
      notes,
      passcode
    });

    if (res && res.success) {
      showToast(`🛡️ Expense approved by ${seniorName}: PKR ${amt.toLocaleString()}`, 'success');
      const approvedId = currentExpApproveEmpId;
      closeExpenseApproveModal();
      window.currentFinalizedSalaryReport = null;
      const tr = document.getElementById(`sal-row-${approvedId}`);
      if (tr) {
        const basicInput = tr.querySelector('.salary-basic-input');
        if (basicInput) basicInput.dataset.expenses = amt;
        const approveBtn = tr.querySelector('.cell-expenses button[onclick*="openExpenseApproveModal"]');
        if (approveBtn) {
          approveBtn.style.background = 'rgba(16,185,129,0.18)';
          approveBtn.style.color = '#34d399';
          approveBtn.style.border = '1px solid rgba(16,185,129,0.5)';
          approveBtn.style.fontWeight = '700';
          approveBtn.textContent = `✅ Appr: ${amt.toLocaleString()}`;
        }
        updateRowSalaryLive(tr);
      } else {
        await loadSalarySheet(currentSalaryMonth, true);
      }
    } else {
      showToast((res && res.error) || 'Failed to approve expense', 'error');
    }
  } catch (err) {
    showToast('Approval failed: ' + err.message, 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🛡️ Confirm Approval'; }
  }
}

async function openCreditHistoryModal(employeeId) {
  const emp = (currentSalaryEmployees || []).find(e => e.id === employeeId);
  const empName = emp ? emp.name : 'Employee';

  const modal = document.getElementById('modal-credit-history');
  if (!modal) return;

  const subtitleEl = document.getElementById('credit-history-subtitle');
  if (subtitleEl) subtitleEl.textContent = `${empName} (${emp ? (emp.role || 'Staff') : ''}) • All-Time Bank Credit History`;

  const statAllCredits = document.getElementById('hist-stat-all-credits');
  const statMonthName = document.getElementById('hist-current-month-name');
  const statCurrentMonth = document.getElementById('hist-stat-current-month');
  const statTotalTx = document.getElementById('hist-stat-total-tx');
  const monthlyTbody = document.getElementById('hist-monthly-summary-tbody');
  const txTbody = document.getElementById('hist-transactions-tbody');

  if (statMonthName) statMonthName.textContent = currentSalaryMonth;
  if (monthlyTbody) monthlyTbody.innerHTML = '<tr><td colspan="6" style="padding:10px; text-align:center; color:var(--text-muted);">Loading monthly summary...</td></tr>';
  if (txTbody) txTbody.innerHTML = '<tr><td colspan="5" style="padding:10px; text-align:center; color:var(--text-muted);">Loading transactions...</td></tr>';

  modal.classList.remove('hidden');

  try {
    const res = await API.getEmployeeCreditHistory(employeeId);
    if (!res || !res.success || !res.history) {
      if (txTbody) txTbody.innerHTML = '<tr><td colspan="5" style="padding:10px; text-align:center; color:var(--text-muted);">No credit history found.</td></tr>';
      return;
    }

    const hist = res.history;
    if (statAllCredits) statAllCredits.textContent = 'PKR ' + (hist.totalCreditsAllTime || 0).toLocaleString();
    if (statCurrentMonth) statCurrentMonth.textContent = 'PKR ' + ((hist.creditsByMonth && hist.creditsByMonth[currentSalaryMonth]) || 0).toLocaleString();
    if (statTotalTx) statTotalTx.textContent = `${(hist.allCreditTransactions || []).length} TX`;

    // Monthly summary table
    if (monthlyTbody) {
      const summaries = hist.monthlySummary || [];
      if (summaries.length === 0) {
        monthlyTbody.innerHTML = '<tr><td colspan="6" style="padding:10px; text-align:center; color:var(--text-muted);">No monthly summary available.</td></tr>';
      } else {
        monthlyTbody.innerHTML = summaries.map(s => {
          const isSelectedMonth = s.month === currentSalaryMonth;
          const bg = isSelectedMonth ? 'background:rgba(99,102,241,0.12); font-weight:600;' : '';
          const statusColor = s.approvalStatus === 'APPROVED' ? '#34d399' : (s.verificationStatus === 'VERIFIED' ? '#60a5fa' : '#94a3b8');
          const statusText = s.approvalStatus === 'APPROVED' ? `✅ Approved` : (s.verificationStatus === 'VERIFIED' ? `✓ Verified` : `Pending`);

          return `
            <tr style="border-bottom:1px solid rgba(255,255,255,0.04); ${bg}">
              <td style="padding:6px 10px; color:#fff;">${escapeHtml(s.month)}${isSelectedMonth ? ' 👈' : ''}</td>
              <td style="padding:6px 10px; text-align:right; font-family:monospace; color:#6ee7b7;">PKR ${(s.bankCredits||0).toLocaleString()}</td>
              <td style="padding:6px 10px; text-align:right; font-family:monospace; color:#f87171;">${s.claimedAmount ? 'PKR ' + s.claimedAmount.toLocaleString() : '—'}</td>
              <td style="padding:6px 10px; text-align:right; font-family:monospace; color:#60a5fa;">${s.verifiedAmount !== null && s.verifiedAmount !== undefined ? 'PKR ' + s.verifiedAmount.toLocaleString() : '—'}</td>
              <td style="padding:6px 10px; text-align:right; font-family:monospace; color:#34d399; font-weight:700;">${s.approvedAmount !== null && s.approvedAmount !== undefined ? 'PKR ' + s.approvedAmount.toLocaleString() : '—'}</td>
              <td style="padding:6px 10px; text-align:center;"><span style="color:${statusColor}; font-size:0.75rem;">${statusText}</span></td>
            </tr>
          `;
        }).join('');
      }
    }

    // Individual transactions table
    if (txTbody) {
      const txs = hist.allCreditTransactions || [];
      if (txs.length === 0) {
        txTbody.innerHTML = '<tr><td colspan="5" style="padding:10px; text-align:center; color:var(--text-muted);">No credit transactions found in uploaded bank statements.</td></tr>';
      } else {
        txTbody.innerHTML = txs.map(t => `
          <tr style="border-bottom:1px solid rgba(255,255,255,0.03);">
            <td style="padding:6px 10px; color:#cbd5e1; font-family:monospace;">${escapeHtml(t.date || '—')}</td>
            <td style="padding:6px 10px; color:var(--text-secondary); max-width:240px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${escapeHtml(t.description)}">${escapeHtml(t.description || '—')}</td>
            <td style="padding:6px 10px; color:var(--text-muted); font-family:monospace;">${escapeHtml(t.refNo || '—')}</td>
            <td style="padding:6px 10px; text-align:right; font-family:monospace; color:#6ee7b7; font-weight:700;">PKR ${(t.amount||0).toLocaleString()}</td>
            <td style="padding:6px 10px; text-align:right; font-family:monospace; color:var(--text-muted);">${t.balance ? 'PKR ' + t.balance.toLocaleString() : '—'}</td>
          </tr>
        `).join('');
      }
    }

  } catch (err) {
    if (txTbody) txTbody.innerHTML = `<tr><td colspan="5" style="padding:10px; text-align:center; color:#f87171;">Error loading history: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function closeCreditHistoryModal() {
  const modal = document.getElementById('modal-credit-history');
  if (modal) modal.classList.add('hidden');
}

// ─── Emergency Salary Generator Controller ────────────────────────────────────
let currentEmergReport = null;
let currentEmergMonth = null;
let selectedEmergEmpIdForOverride = null;

function initEmergencySalaryGenerator() {
  const monthInput = document.getElementById('emerg-salary-month');
  if (monthInput && !monthInput.value) {
    monthInput.value = getCurrentMonthString();
  }
  currentEmergMonth = monthInput ? monthInput.value : getCurrentMonthString();

  if (monthInput) {
    monthInput.addEventListener('change', (e) => {
      currentEmergMonth = e.target.value;
      loadEmergencySalaryGenerator(currentEmergMonth);
    });
  }

  const triggerUploadBtn = document.getElementById('btn-emerg-trigger-pdf-upload');
  const fileInput = document.getElementById('emerg-pdf-file-input');
  if (triggerUploadBtn && fileInput) {
    triggerUploadBtn.onclick = () => fileInput.click();
  }

  if (fileInput) {
    fileInput.onchange = (e) => {
      if (e.target.files && e.target.files.length > 0) {
        processAndVerifyEmergPDFs(Array.from(e.target.files));
      }
    };
  }

  const processBtn = document.getElementById('btn-emerg-process');
  if (processBtn) {
    processBtn.onclick = () => {
      if (fileInput && fileInput.files && fileInput.files.length > 0) {
        processAndVerifyEmergPDFs(Array.from(fileInput.files));
      } else {
        showToast('Please select one or more bank statement PDFs first.', 'info');
        if (fileInput) fileInput.click();
      }
    };
  }

  const genPdfBtn = document.getElementById('btn-emerg-generate-pdf');
  if (genPdfBtn) {
    genPdfBtn.onclick = () => triggerEmergencySalaryPDFExport();
  }

  const indivPdfBtn = document.getElementById('btn-emerg-individual-pdf');
  if (indivPdfBtn) {
    indivPdfBtn.onclick = () => promptAndGenerateIndividualPDF();
  }

  // Review Modal close buttons
  const closeRevBtn = document.getElementById('btn-close-emerg-review-modal');
  const cancelRevBtn = document.getElementById('btn-cancel-emerg-review');
  if (closeRevBtn) closeRevBtn.onclick = closeEmergReviewModal;
  if (cancelRevBtn) cancelRevBtn.onclick = closeEmergReviewModal;

  const formOverride = document.getElementById('form-emerg-override');
  if (formOverride) {
    formOverride.onsubmit = (e) => {
      e.preventDefault();
      saveEmergencyOverrideSubmit();
    };
  }

  // Warning Modal close buttons
  const cancelWarnBtn = document.getElementById('btn-cancel-emerg-warning');
  const proceedWarnBtn = document.getElementById('btn-proceed-emerg-warning');
  if (cancelWarnBtn) cancelWarnBtn.onclick = closeEmergWarningModal;
  if (proceedWarnBtn) {
    proceedWarnBtn.onclick = () => {
      closeEmergWarningModal();
      executeProgrammaticSalaryPDFExport(true);
    };
  }
}

async function loadEmergencySalaryGenerator(month) {
  if (!month) month = getCurrentMonthString();
  currentEmergMonth = month;
  const tbody = document.getElementById('emerg-salary-tbody');
  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="12" class="table-empty" style="text-align:center; padding:1rem;"><span class="spinner" style="display:inline-block; width:16px; height:16px; border:2px solid #818cf8; border-top-color:transparent; border-radius:50%; animation:spin 0.8s linear infinite; vertical-align:middle; margin-right:8px;"></span>Loading real employee salary & credit data...</td></tr>';
  }

  try {
    const report = await API.getEmergencySalary(month);
    currentEmergReport = report;
    renderEmergencySalaryUI(report);
  } catch (err) {
    console.error('loadEmergencySalaryGenerator error:', err);
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="12" class="table-empty" style="color:var(--color-danger); text-align:center; padding:1rem;">Failed to load emergency salary data: ${escapeHtml(err.message)}</td></tr>`;
    }
  }
}

function renderEmergencySalaryUI(report) {
  if (!report) return;

  const summary = report.summary || {};
  const employees = report.employees || [];

  // Update stat cards
  const elEmp = document.getElementById('emerg-stat-employees');
  if (elEmp) elEmp.textContent = summary.totalEmployees || employees.length || 0;

  const elBase = document.getElementById('emerg-stat-base');
  if (elBase) elBase.textContent = 'PKR ' + (summary.totalBaseSalary || 0).toLocaleString();

  const elCred = document.getElementById('emerg-stat-verified-credits');
  if (elCred) elCred.textContent = 'PKR ' + (summary.totalVerifiedCredits || 0).toLocaleString();

  const elExp = document.getElementById('emerg-stat-expenses');
  if (elExp) elExp.textContent = 'PKR ' + (summary.totalExpenses || 0).toLocaleString();

  const elFinal = document.getElementById('emerg-stat-final-payable');
  if (elFinal) elFinal.textContent = 'PKR ' + (summary.totalFinalPayable || 0).toLocaleString();

  // Status Summary Badges
  const badgesContainer = document.getElementById('emerg-status-summary-badges');
  if (badgesContainer) {
    const totalDiscrepancies = summary.totalDiscrepancies || 0;
    const totalUnapproved = summary.unapprovedCount || 0;

    let badgesHtml = '';
    if (totalDiscrepancies > 0) {
      badgesHtml += `<span class="status-indicator" style="background:rgba(245,158,11,0.18); color:#fbbf24; border:1px solid rgba(245,158,11,0.4); font-size:0.78rem; font-weight:600;">⚠️ ${totalDiscrepancies} Mismatch / Discrepanc${totalDiscrepancies > 1 ? 'ies' : 'y'}</span>`;
    } else {
      badgesHtml += `<span class="status-indicator" style="background:rgba(34,197,94,0.18); color:#4ade80; border:1px solid rgba(34,197,94,0.4); font-size:0.78rem; font-weight:600;">✓ All Bank Credits Verified</span>`;
    }

    if (totalUnapproved > 0) {
      badgesHtml += `<span class="status-indicator" style="background:rgba(99,102,241,0.15); color:#a5b4fc; border:1px solid rgba(99,102,241,0.3); font-size:0.78rem; font-weight:600;">🛡️ ${totalUnapproved} Pending Senior Approval</span>`;
    } else {
      badgesHtml += `<span class="status-indicator" style="background:rgba(16,185,129,0.18); color:#34d399; border:1px solid rgba(16,185,129,0.4); font-size:0.78rem; font-weight:600;">🛡️ Senior Admin Approved</span>`;
    }
    badgesContainer.innerHTML = badgesHtml;
  }

  // Render Employee Salary Rows
  const tbody = document.getElementById('emerg-salary-tbody');
  if (tbody) {
    if (employees.length === 0) {
      tbody.innerHTML = '<tr><td colspan="12" class="table-empty" style="text-align:center; padding:1.5rem; color:var(--text-muted);">No active employee records found for this month.</td></tr>';
      return;
    }

    tbody.innerHTML = employees.map((emp, idx) => {
      let statusBadge = '';
      if (emp.verificationStatus === 'VERIFIED') {
        statusBadge = '<span class="status-badge" style="background:rgba(34,197,94,0.18); color:#4ade80; border:1px solid rgba(34,197,94,0.4); padding:2px 8px; border-radius:4px; font-size:0.75rem; font-weight:700;">✓ VERIFIED</span>';
      } else if (emp.verificationStatus === 'MISMATCH') {
        statusBadge = '<span class="status-badge" style="background:rgba(239,68,68,0.18); color:#f87171; border:1px solid rgba(239,68,68,0.4); padding:2px 8px; border-radius:4px; font-size:0.75rem; font-weight:700;">⚠️ MISMATCH</span>';
      } else if (emp.verificationStatus === 'NEEDS REVIEW') {
        statusBadge = '<span class="status-badge" style="background:rgba(245,158,11,0.18); color:#fbbf24; border:1px solid rgba(245,158,11,0.4); padding:2px 8px; border-radius:4px; font-size:0.75rem; font-weight:700;">🔍 NEEDS REVIEW</span>';
      } else {
        statusBadge = '<span class="status-badge" style="background:rgba(148,163,184,0.15); color:#94a3b8; border:1px solid rgba(148,163,184,0.3); padding:2px 8px; border-radius:4px; font-size:0.75rem;">? NO CREDIT FOUND</span>';
      }

      let approvalBadge = '';
      if (emp.approvalStatus === 'APPROVED') {
        approvalBadge = `<span style="background:rgba(16,185,129,0.18); color:#34d399; border:1px solid rgba(16,185,129,0.5); padding:2px 8px; border-radius:4px; font-size:0.75rem; font-weight:700;" title="Approved by ${escapeHtml(emp.approvedBy || 'Senior Admin')}">🛡️ APPROVED</span>`;
      } else {
        approvalBadge = `<button type="button" class="btn btn-sm" style="background:#10b981; color:#fff; font-size:0.72rem; padding:0.25rem 0.55rem; border-radius:4px; border:none; cursor:pointer;" onclick="openEmergApproveModal('${emp.id}')">🛡️ Approve</button>`;
      }

      const netSalary = emp.finalPayable || 0;
      const netClass = netSalary >= 0 ? 'color:#22c55e; font-weight:700;' : 'color:#ef4444; font-weight:700;';

      return `
        <tr id="emerg-emp-row-${emp.id}" style="border-bottom: 1px solid rgba(255,255,255,0.05);">
          <td style="text-align:center; color:var(--text-muted);">${idx + 1}</td>
          <td style="font-weight:600; color:#fff;">${escapeHtml(emp.name)}</td>
          <td style="color:var(--text-secondary); font-size:0.85rem;">${escapeHtml(emp.role || 'Staff')}</td>
          <td style="text-align:right; font-family:monospace; color:#a5b4fc; font-weight:600;">PKR ${fmtNum(emp.baseSalary)}</td>
          <td style="text-align:right; font-family:monospace; color:#818cf8;">PKR ${fmtNum(emp.appCredit)}</td>
          <td style="text-align:right; font-family:monospace; color:#6ee7b7; font-weight:600;">PKR ${fmtNum(emp.verifiedCredit)}</td>
          <td style="text-align:right; font-family:monospace; color:#f87171;">PKR ${fmtNum(emp.expenses)}</td>
          <td style="text-align:right; font-family:monospace; font-size:0.95rem; ${netClass}">PKR ${fmtNum(netSalary)}</td>
          <td style="text-align:center;">${statusBadge}</td>
          <td style="text-align:center;">${approvalBadge}</td>
          <td style="text-align:center;">
            <div style="display:flex; gap:0.35rem; justify-content:center;">
              <button type="button" class="btn btn-sm btn-secondary" style="padding:0.22rem 0.45rem; font-size:0.75rem;" onclick="openEmergReviewModal('${emp.id}')" title="Review Bank Transactions & Override">🔍 Review</button>
              <button type="button" class="btn btn-sm btn-primary" style="padding:0.22rem 0.45rem; font-size:0.75rem; background:#4f46e5; border:none;" onclick="generateIndividualEmployeePDF('${emp.id}')" title="Download Pay Slip PDF">📄 Slip</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  // Render Attached PDFs list inside emerg-pdf-file-list & container
  const pdfContainer = document.getElementById('emerg-pdf-tags-container');
  const pdfList = document.getElementById('emerg-pdf-file-list');
  const attachedPdfs = report.attachedPdfs || [];

  if (pdfContainer && pdfList) {
    if (attachedPdfs.length === 0) {
      pdfContainer.style.display = 'none';
    } else {
      pdfContainer.style.display = 'block';
      pdfList.innerHTML = attachedPdfs.map(p => `
        <div style="display:inline-flex; align-items:center; gap:0.5rem; background:rgba(99,102,241,0.15); border:1px solid rgba(99,102,241,0.4); padding:0.35rem 0.75rem; border-radius:20px; font-size:0.8rem; color:#a5b4fc;">
          <span>📑 <strong>${escapeHtml(p.fileName)}</strong> (${escapeHtml(p.bankName || 'Bank Statement')} • ${p.transactionCount || 0} tx)</span>
        </div>
      `).join('');
    }
  }
}

async function processAndVerifyEmergPDFs(files) {
  if (!files || files.length === 0) return;
  if (!currentEmergMonth) currentEmergMonth = getCurrentMonthString();

  showToast(`Extracting & parsing ${files.length} bank statement PDF(s)...`, 'info');

  try {
    const parsedFilesData = [];
    for (const file of files) {
      const extractedText = await extractPdfTextInBrowser(file);
      let payloadFile = {
        fileName: file.name,
        fileSize: file.size
      };
      if (extractedText) {
        payloadFile.extractedText = extractedText;
      } else {
        const base64Data = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = reject;
          r.readAsDataURL(file);
        });
        payloadFile.pdfBase64 = base64Data;
      }
      parsedFilesData.push(payloadFile);
    }

    showToast('Merging transactions & calculating salary credits...', 'info');

    const res = await API.uploadEmergencyBankPdf({
      month: currentEmergMonth,
      files: parsedFilesData
    });

    if (res && res.success) {
      showToast(`✅ Uploaded & merged ${files.length} bank statement(s)!`, 'success');
      await loadEmergencySalaryGenerator(currentEmergMonth);
    } else {
      showToast((res && res.error) || 'Failed to process bank statement PDFs', 'error');
    }
  } catch (err) {
    console.error('processAndVerifyEmergPDFs error:', err);
    showToast('Error processing PDFs: ' + err.message, 'error');
  }
}

// Modal Review & Override
function openEmergReviewModal(empId) {
  if (!currentEmergReport || !currentEmergReport.employees) return;
  const emp = currentEmergReport.employees.find(e => e.id === empId);
  if (!emp) return;

  selectedEmergEmpIdForOverride = empId;

  const modal = document.getElementById('modal-emerg-review');
  const titleEl = document.getElementById('emerg-review-title');
  const subtitleEl = document.getElementById('emerg-review-subtitle');
  const appCredEl = document.getElementById('emerg-rev-app-credit');
  const bankCredEl = document.getElementById('emerg-rev-bank-credit');
  const diffEl = document.getElementById('emerg-rev-diff');
  const badgeEl = document.getElementById('emerg-rev-status-badge');
  const txListEl = document.getElementById('emerg-rev-tx-list');
  const empIdInput = document.getElementById('emerg-rev-emp-id');
  const overrideAmtInput = document.getElementById('emerg-rev-override-amount');
  const overrideStatusSelect = document.getElementById('emerg-rev-override-status');
  const notesInput = document.getElementById('emerg-rev-override-notes');

  if (titleEl) titleEl.textContent = `Credit Review: ${emp.name}`;
  if (subtitleEl) subtitleEl.textContent = `Role: ${emp.role || 'Staff'} • Month: ${currentEmergMonth}`;
  if (empIdInput) empIdInput.value = emp.id;

  if (appCredEl) appCredEl.textContent = 'PKR ' + (emp.appCredit || 0).toLocaleString();
  if (bankCredEl) bankCredEl.textContent = 'PKR ' + (emp.verifiedCredit || 0).toLocaleString();
  if (diffEl) {
    const diff = (emp.verifiedCredit || 0) - (emp.appCredit || 0);
    diffEl.textContent = (diff >= 0 ? '+' : '') + 'PKR ' + diff.toLocaleString();
    diffEl.style.color = Math.abs(diff) < 1.0 ? '#4ade80' : '#fbbf24';
  }

  if (badgeEl) {
    badgeEl.innerHTML = `<span style="padding:2px 8px; border-radius:4px; font-weight:700; font-size:0.75rem; background:rgba(99,102,241,0.2); color:#a5b4fc;">${escapeHtml(emp.verificationStatus || 'NEEDS REVIEW')}</span>`;
  }

  // Render transaction history list for this employee
  if (txListEl) {
    const txs = emp.bankTransactions || [];
    if (txs.length === 0) {
      txListEl.innerHTML = '<div style="color:var(--text-muted); text-align:center; padding:0.5rem; font-size:0.8rem;">No matching bank transactions found in uploaded statements.</div>';
    } else {
      txListEl.innerHTML = `
        <table style="width:100%; border-collapse:collapse; font-size:0.75rem;">
          <thead>
            <tr style="color:var(--text-muted); border-bottom:1px solid rgba(255,255,255,0.1);">
              <th style="text-align:left; padding:4px;">Date</th>
              <th style="text-align:left; padding:4px;">Description</th>
              <th style="text-align:right; padding:4px;">Credit (PKR)</th>
              <th style="text-align:center; padding:4px;">Status</th>
            </tr>
          </thead>
          <tbody>
            ${txs.map(t => `
              <tr style="border-bottom:1px solid rgba(255,255,255,0.03);">
                <td style="padding:4px; color:#cbd5e1;">${escapeHtml(t.date || '—')}</td>
                <td style="padding:4px; color:#94a3b8;">${escapeHtml(t.description || '—')}</td>
                <td style="padding:4px; text-align:right; font-family:monospace; color:#6ee7b7; font-weight:700;">${(t.credit || 0).toLocaleString()}</td>
                <td style="text-align:center; padding:4px;">
                  <span style="font-size:0.7rem; color:${t.status === 'INCLUDED' ? '#4ade80' : '#94a3b8'};">${escapeHtml(t.status || 'PARSED')}</span>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    }
  }

  if (overrideAmtInput) overrideAmtInput.value = emp.verifiedCredit !== undefined ? emp.verifiedCredit : emp.appCredit;
  if (overrideStatusSelect) overrideStatusSelect.value = emp.verificationStatus || 'VERIFIED';
  if (notesInput) notesInput.value = emp.notes || '';

  if (modal) modal.classList.remove('hidden');
}

function closeEmergReviewModal() {
  const modal = document.getElementById('modal-emerg-review');
  if (modal) modal.classList.add('hidden');
  selectedEmergEmpIdForOverride = null;
}

async function saveEmergencyOverrideSubmit() {
  if (!selectedEmergEmpIdForOverride || !currentEmergMonth) return;

  const overrideAmtInput = document.getElementById('emerg-rev-override-amount');
  const overrideStatusSelect = document.getElementById('emerg-rev-override-status');
  const notesInput = document.getElementById('emerg-rev-override-notes');

  const verifiedCredit = parseFloat(overrideAmtInput ? overrideAmtInput.value : 0);
  const status = overrideStatusSelect ? overrideStatusSelect.value : 'VERIFIED';
  const notes = notesInput ? notesInput.value.trim() : '';

  try {
    showToast('Saving verification override...', 'info');
    const res = await API.verifyEmergencySalary({
      month: currentEmergMonth,
      employeeId: selectedEmergEmpIdForOverride,
      verifiedCredit,
      status,
      notes,
      verifiedBy: 'Admin 1'
    });

    if (res && res.success) {
      showToast('✅ Credit verification saved!', 'success');
      closeEmergReviewModal();
      await loadEmergencySalaryGenerator(currentEmergMonth);
    } else {
      showToast((res && res.error) || 'Failed to save verification', 'error');
    }
  } catch (err) {
    showToast('Error saving verification: ' + err.message, 'error');
  }
}

async function openEmergApproveModal(empId) {
  if (!currentEmergReport || !currentEmergReport.employees) return;
  const emp = currentEmergReport.employees.find(e => e.id === empId);
  if (!emp) return;

  const passcode = prompt(`Senior Admin Passcode required to approve salary for ${emp.name}:`);
  if (!passcode) return;

  try {
    showToast(`Approving salary for ${emp.name}...`, 'info');
    const res = await API.approveEmergencySalary({
      month: currentEmergMonth,
      employeeId: empId,
      passcode,
      approvedBy: 'Senior Admin',
      notes: 'Approved via Emergency Generator'
    });

    if (res && res.success) {
      showToast(`🛡️ Salary approved for ${emp.name}!`, 'success');
      await loadEmergencySalaryGenerator(currentEmergMonth);
    } else {
      showToast((res && res.error) || 'Failed to approve salary', 'error');
    }
  } catch (err) {
    showToast('Approval error: ' + err.message, 'error');
  }
}

// Warning Modal Handlers
function openEmergWarningModal(discrepancies) {
  const modal = document.getElementById('modal-emerg-warning');
  const textEl = document.getElementById('emerg-warning-text');

  if (textEl) {
    textEl.innerHTML = `
      There ${discrepancies.length === 1 ? 'is' : 'are'} <strong>${discrepancies.length} unresolved credit discrepancy/discrepancies</strong> in current month (${currentEmergMonth}):
      <ul style="margin:8px 0 0 18px; padding:0; text-align:left;">
        ${discrepancies.map(d => `<li><strong>${escapeHtml(d.name)}</strong>: App Credit (PKR ${(d.appCredit||0).toLocaleString()}) vs Bank Credit (PKR ${(d.verifiedCredit||0).toLocaleString()}) [${escapeHtml(d.verificationStatus)}]</li>`).join('')}
      </ul>
      <br/>
      Do you want to proceed with PDF export anyway?
    `;
  }

  if (modal) modal.classList.remove('hidden');
}

function closeEmergWarningModal() {
  const modal = document.getElementById('modal-emerg-warning');
  if (modal) modal.classList.add('hidden');
}

function triggerEmergencySalaryPDFExport() {
  if (!currentEmergReport || !currentEmergReport.employees) {
    showToast('No emergency salary data loaded.', 'warning');
    return;
  }

  const discrepancies = currentEmergReport.employees.filter(e => e.verificationStatus === 'MISMATCH' || e.verificationStatus === 'NEEDS REVIEW');
  if (discrepancies.length > 0) {
    openEmergWarningModal(discrepancies);
  } else {
    executeProgrammaticSalaryPDFExport(false);
  }
}

async function executeProgrammaticSalaryPDFExport(overrideWarning = false) {
  if (!currentEmergReport || !currentEmergReport.employees) return;

  const month = currentEmergMonth || getCurrentMonthString();
  const monthTitle = new Date(month + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const runId = `SAL-${month.replace('-', '')}-` + String(Math.floor(100 + Math.random() * 900));
  const generatedAt = new Date().toLocaleString();

  showToast(`Generating Programmatic Salary PDF (${runId})...`, 'info');

  const summary = currentEmergReport.summary || {};
  const employees = currentEmergReport.employees || [];

  // Construct Printable HTML Document
  const printContainer = document.createElement('div');
  printContainer.id = 'emerg-pdf-print-root';
  printContainer.style.position = 'absolute';
  printContainer.style.left = '-9999px';
  printContainer.style.top = '-9999px';
  printContainer.style.width = '800px';
  printContainer.style.padding = '24px';
  printContainer.style.background = '#ffffff';
  printContainer.style.color = '#1e293b';
  printContainer.style.fontFamily = "'Inter', Arial, sans-serif";

  printContainer.innerHTML = `
    <div style="border-bottom:2px solid #334155; padding-bottom:12px; margin-bottom:16px; display:flex; justify-content:space-between; align-items:flex-end;">
      <div>
        <h1 style="margin:0; font-size:20px; font-weight:800; color:#0f172a; text-transform:uppercase; letter-spacing:0.5px;">Office Attendance & Salary Management System</h1>
        <h2 style="margin:4px 0 0; font-size:14px; font-weight:600; color:#475569;">Emergency Salary Calculation & Disbursal Sheet</h2>
      </div>
      <div style="text-align:right; font-size:11px; color:#64748b;">
        <div><strong>Run ID:</strong> <span style="font-family:monospace; font-weight:700; color:#0f172a;">${runId}</span></div>
        <div><strong>Period:</strong> ${monthTitle}</div>
        <div><strong>Generated:</strong> ${generatedAt}</div>
      </div>
    </div>

    <!-- Summary Metrics Box -->
    <div style="display:grid; grid-template-columns:repeat(5, 1fr); gap:8px; margin-bottom:16px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:10px;">
      <div style="text-align:center;">
        <div style="font-size:10px; color:#64748b; font-weight:600; text-transform:uppercase;">Employees</div>
        <div style="font-size:14px; font-weight:700; color:#0f172a;">${summary.totalEmployees || employees.length}</div>
      </div>
      <div style="text-align:center;">
        <div style="font-size:10px; color:#64748b; font-weight:600; text-transform:uppercase;">Base Salary</div>
        <div style="font-size:13px; font-weight:700; color:#3b82f6;">PKR ${(summary.totalBaseSalary || 0).toLocaleString()}</div>
      </div>
      <div style="text-align:center;">
        <div style="font-size:10px; color:#64748b; font-weight:600; text-transform:uppercase;">Verified Credits</div>
        <div style="font-size:13px; font-weight:700; color:#10b981;">PKR ${(summary.totalVerifiedCredits || 0).toLocaleString()}</div>
      </div>
      <div style="text-align:center;">
        <div style="font-size:10px; color:#64748b; font-weight:600; text-transform:uppercase;">Month Expenses</div>
        <div style="font-size:13px; font-weight:700; color:#ef4444;">PKR ${(summary.totalExpenses || 0).toLocaleString()}</div>
      </div>
      <div style="text-align:center;">
        <div style="font-size:10px; color:#64748b; font-weight:600; text-transform:uppercase;">Net Payable</div>
        <div style="font-size:14px; font-weight:800; color:#15803d;">PKR ${(summary.totalFinalPayable || 0).toLocaleString()}</div>
      </div>
    </div>

    <!-- Main Salary Table -->
    <table style="width:100%; border-collapse:collapse; font-size:11px; margin-bottom:20px;">
      <thead>
        <tr style="background:#0f172a; color:#ffffff;">
          <th style="padding:6px 8px; text-align:center; border:1px solid #334155;">#</th>
          <th style="padding:6px 8px; text-align:left; border:1px solid #334155;">Employee Name</th>
          <th style="padding:6px 8px; text-align:left; border:1px solid #334155;">Role</th>
          <th style="padding:6px 8px; text-align:right; border:1px solid #334155;">Base Salary</th>
          <th style="padding:6px 8px; text-align:right; border:1px solid #334155;">Verified Credits</th>
          <th style="padding:6px 8px; text-align:right; border:1px solid #334155;">Month Expense</th>
          <th style="padding:6px 8px; text-align:right; border:1px solid #334155;">Final Payable</th>
          <th style="padding:6px 8px; text-align:center; border:1px solid #334155;">Status</th>
        </tr>
      </thead>
      <tbody>
        ${employees.map((emp, i) => `
          <tr style="background:${i % 2 === 0 ? '#ffffff' : '#f8fafc'};">
            <td style="padding:6px 8px; text-align:center; border:1px solid #cbd5e1; color:#64748b;">${i + 1}</td>
            <td style="padding:6px 8px; font-weight:600; border:1px solid #cbd5e1; color:#0f172a;">${escapeHtml(emp.name)}</td>
            <td style="padding:6px 8px; border:1px solid #cbd5e1; color:#475569;">${escapeHtml(emp.role || 'Staff')}</td>
            <td style="padding:6px 8px; text-align:right; border:1px solid #cbd5e1; font-family:monospace;">${fmtNum(emp.baseSalary)}</td>
            <td style="padding:6px 8px; text-align:right; border:1px solid #cbd5e1; font-family:monospace; color:#047857; font-weight:600;">${fmtNum(emp.verifiedCredit)}</td>
            <td style="padding:6px 8px; text-align:right; border:1px solid #cbd5e1; font-family:monospace; color:#b91c1c;">${fmtNum(emp.expenses)}</td>
            <td style="padding:6px 8px; text-align:right; border:1px solid #cbd5e1; font-family:monospace; font-weight:700; color:#15803d;">PKR ${fmtNum(emp.finalPayable)}</td>
            <td style="padding:6px 8px; text-align:center; border:1px solid #cbd5e1; font-size:10px; font-weight:700;">
              ${emp.approvalStatus === 'APPROVED' ? '<span style="color:#047857;">APPROVED</span>' : '<span style="color:#b45309;">VERIFIED</span>'}
            </td>
          </tr>
        `).join('')}
      </tbody>
      <tfoot>
        <tr style="background:#f1f5f9; font-weight:700;">
          <td colspan="3" style="padding:8px; border:1px solid #94a3b8; text-align:right; font-size:11px;">TOTALS:</td>
          <td style="padding:8px; border:1px solid #94a3b8; text-align:right; font-family:monospace;">PKR ${(summary.totalBaseSalary || 0).toLocaleString()}</td>
          <td style="padding:8px; border:1px solid #94a3b8; text-align:right; font-family:monospace; color:#047857;">PKR ${(summary.totalVerifiedCredits || 0).toLocaleString()}</td>
          <td style="padding:8px; border:1px solid #94a3b8; text-align:right; font-family:monospace; color:#b91c1c;">PKR ${(summary.totalExpenses || 0).toLocaleString()}</td>
          <td style="padding:8px; border:1px solid #94a3b8; text-align:right; font-family:monospace; color:#15803d; font-size:12px;">PKR ${(summary.totalFinalPayable || 0).toLocaleString()}</td>
          <td style="padding:8px; border:1px solid #94a3b8;"></td>
        </tr>
      </tfoot>
    </table>

    <!-- Signatures & Authorization Section -->
    <div style="margin-top:40px; display:grid; grid-template-columns:1fr 1fr; gap:40px;">
      <div style="border-top:1px solid #94a3b8; padding-top:8px; text-align:center;">
        <div style="font-weight:700; font-size:11px; color:#0f172a;">Prepared & Verified By (Admin 1)</div>
        <div style="font-size:10px; color:#64748b; margin-top:2px;">Signature & Date</div>
      </div>
      <div style="border-top:1px solid #94a3b8; padding-top:8px; text-align:center;">
        <div style="font-weight:700; font-size:11px; color:#0f172a;">Approved By (Senior Admin)</div>
        <div style="font-size:10px; color:#64748b; margin-top:2px;">Signature & Stamp</div>
      </div>
    </div>
  `;

  document.body.appendChild(printContainer);

  const opt = {
    margin: [10, 10, 10, 10],
    filename: `Salary_Sheet_${month}_${runId}.pdf`,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, logging: false },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  };

  try {
    if (window.html2pdf) {
      await window.html2pdf().set(opt).from(printContainer).save();
    } else {
      window.print();
    }

    showToast(`✅ PDF ${opt.filename} generated successfully!`, 'success');

    // Log run to database
    await API.logEmergencyPdfRun({
      month,
      runId,
      totalEmployees: summary.totalEmployees || employees.length,
      totalPayable: summary.totalFinalPayable || 0,
      generatedBy: 'Admin'
    });

  } catch (err) {
    console.error('PDF export error:', err);
    showToast('Failed to export PDF: ' + err.message, 'error');
  } finally {
    if (document.body.contains(printContainer)) {
      document.body.removeChild(printContainer);
    }
  }
}

async function generateIndividualEmployeePDF(empId) {
  if (!currentEmergReport || !currentEmergReport.employees) return;
  const emp = currentEmergReport.employees.find(e => e.id === empId);
  if (!emp) {
    showToast('Employee record not found', 'error');
    return;
  }

  const month = currentEmergMonth || getCurrentMonthString();
  const monthTitle = new Date(month + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const generatedAt = new Date().toLocaleString();

  showToast(`Generating Pay Slip PDF for ${emp.name}...`, 'info');

  const printContainer = document.createElement('div');
  printContainer.style.position = 'absolute';
  printContainer.style.left = '-9999px';
  printContainer.style.top = '-9999px';
  printContainer.style.width = '700px';
  printContainer.style.padding = '24px';
  printContainer.style.background = '#ffffff';
  printContainer.style.color = '#1e293b';
  printContainer.style.fontFamily = "'Inter', Arial, sans-serif";

  printContainer.innerHTML = `
    <div style="border:2px solid #0f172a; padding:20px; border-radius:8px;">
      <div style="border-bottom:2px solid #0f172a; padding-bottom:12px; margin-bottom:16px; text-align:center;">
        <h2 style="margin:0; font-size:18px; font-weight:800; color:#0f172a; text-transform:uppercase;">Office Attendance & Salary Management System</h2>
        <h3 style="margin:4px 0 0; font-size:14px; font-weight:600; color:#475569;">EMPLOYEE PAY SLIP — ${monthTitle.toUpperCase()}</h3>
      </div>

      <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-bottom:20px; font-size:12px; background:#f8fafc; padding:12px; border-radius:6px; border:1px solid #e2e8f0;">
        <div><strong>Employee Name:</strong> ${escapeHtml(emp.name)}</div>
        <div><strong>Designation / Role:</strong> ${escapeHtml(emp.role || 'Staff')}</div>
        <div><strong>Pay Month:</strong> ${monthTitle}</div>
        <div><strong>Issue Date:</strong> ${generatedAt}</div>
      </div>

      <table style="width:100%; border-collapse:collapse; font-size:12px; margin-bottom:20px;">
        <thead>
          <tr style="background:#0f172a; color:#ffffff;">
            <th style="padding:8px; text-align:left; border:1px solid #334155;">Description</th>
            <th style="padding:8px; text-align:right; border:1px solid #334155;">Amount (PKR)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding:8px; border:1px solid #cbd5e1;">Base Monthly Salary</td>
            <td style="padding:8px; text-align:right; border:1px solid #cbd5e1; font-family:monospace; font-weight:600;">${fmtNum(emp.baseSalary)}</td>
          </tr>
          <tr>
            <td style="padding:8px; border:1px solid #cbd5e1; color:#047857;">Less: Verified Bank Advances / Credits Received</td>
            <td style="padding:8px; text-align:right; border:1px solid #cbd5e1; font-family:monospace; color:#047857;">− ${fmtNum(emp.verifiedCredit)}</td>
          </tr>
          <tr>
            <td style="padding:8px; border:1px solid #cbd5e1; color:#b91c1c;">Less: Month Expense Deductions</td>
            <td style="padding:8px; text-align:right; border:1px solid #cbd5e1; font-family:monospace; color:#b91c1c;">− ${fmtNum(emp.expenses)}</td>
          </tr>
          <tr style="background:#f1f5f9; font-weight:800; font-size:13px;">
            <td style="padding:10px; border:2px solid #0f172a; color:#0f172a;">NET PAYABLE SALARY</td>
            <td style="padding:10px; text-align:right; border:2px solid #0f172a; font-family:monospace; color:#15803d;">PKR ${fmtNum(emp.finalPayable)}</td>
          </tr>
        </tbody>
      </table>

      <div style="font-size:10px; color:#64748b; margin-top:20px; border-top:1px solid #e2e8f0; padding-top:8px;">
        <div>Verification Status: <strong>${escapeHtml(emp.verificationStatus || 'VERIFIED')}</strong></div>
        <div>Approval Status: <strong>${escapeHtml(emp.approvalStatus || 'APPROVED')}</strong></div>
      </div>

      <div style="margin-top:36px; display:grid; grid-template-columns:1fr 1fr; gap:30px;">
        <div style="border-top:1px solid #94a3b8; padding-top:6px; text-align:center; font-size:11px;">
          Employer Signature
        </div>
        <div style="border-top:1px solid #94a3b8; padding-top:6px; text-align:center; font-size:11px;">
          Employee Acknowledgment Signature
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(printContainer);

  const opt = {
    margin: [10, 10, 10, 10],
    filename: `PaySlip_${emp.name.replace(/\s+/g, '_')}_${month}.pdf`,
    image: { type: 'jpeg', quality: 0.98 },
    html2canvas: { scale: 2, useCORS: true, logging: false },
    jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
  };

  try {
    if (window.html2pdf) {
      await window.html2pdf().set(opt).from(printContainer).save();
    } else {
      window.print();
    }
    showToast(`✅ Pay slip downloaded for ${emp.name}`, 'success');
  } catch (err) {
    showToast('Failed to export Pay Slip PDF: ' + err.message, 'error');
  } finally {
    if (document.body.contains(printContainer)) {
      document.body.removeChild(printContainer);
    }
  }
}

function promptAndGenerateIndividualPDF() {
  if (!currentEmergReport || !currentEmergReport.employees || currentEmergReport.employees.length === 0) {
    showToast('No employee data loaded.', 'warning');
    return;
  }
  const empList = currentEmergReport.employees.map((e, idx) => `${idx + 1}. ${e.name}`).join('\n');
  const sel = prompt(`Select employee number for Pay Slip PDF:\n\n${empList}`);
  if (!sel) return;
  const num = parseInt(sel, 10);
  if (isNaN(num) || num < 1 || num > currentEmergReport.employees.length) {
    showToast('Invalid selection.', 'warning');
    return;
  }
  const targetEmp = currentEmergReport.employees[num - 1];
  generateIndividualEmployeePDF(targetEmp.id);
}

window.initEmergencySalaryGenerator = initEmergencySalaryGenerator;
window.loadEmergencySalaryGenerator = loadEmergencySalaryGenerator;
window.processAndVerifyEmergPDFs = processAndVerifyEmergPDFs;
window.openEmergReviewModal = openEmergReviewModal;
window.closeEmergReviewModal = closeEmergReviewModal;
window.saveEmergencyOverrideSubmit = saveEmergencyOverrideSubmit;
window.openEmergApproveModal = openEmergApproveModal;
window.openEmergWarningModal = openEmergWarningModal;
window.closeEmergWarningModal = closeEmergWarningModal;
window.triggerEmergencySalaryPDFExport = triggerEmergencySalaryPDFExport;
window.executeProgrammaticSalaryPDFExport = executeProgrammaticSalaryPDFExport;
window.generateIndividualEmployeePDF = generateIndividualEmployeePDF;
window.promptAndGenerateIndividualPDF = promptAndGenerateIndividualPDF;
window.handleSavePresentDays = handleSavePresentDays;
window.handleResetPresentDays = handleResetPresentDays;
window.handleSaveSundayBonus = handleSaveSundayBonus;
window.handleResetSundayBonus = handleResetSundayBonus;
window.handleDeleteEmployee = handleDeleteEmployee;
window.handleDeleteSalaryRow = handleDeleteSalaryRow;
window.confirmDeleteEmployeeModal = confirmDeleteEmployeeModal;
window.handleArchiveSalaryEmployee = handleArchiveSalaryEmployee;
window.exportSalarySheetCSV = exportSalarySheetCSV;
window.printSalarySheet = printSalarySheet;
window.openNativePrintSalarySheet = openNativePrintSalarySheet;
window.updateRowSalaryLive = updateRowSalaryLive;
window.handleSetBasicSalary = handleSetBasicSalary;
window.updateSalarySummaryCards = updateSalarySummaryCards;
window.hasUnsavedSalaryEdits = hasUnsavedSalaryEdits;



// ==========================================================================
// MATERIAL MANAGEMENT — CONSUMABLE & FIXED MATERIAL SHEETS (EMPLOYEE & ADMIN)
// ==========================================================================

let activeEmpMaterialPortion = 'CONSUMABLE';
let empMaterialPoints = [
  { detail: '', quantity: '' },
  { detail: '', quantity: '' },
  { detail: '', quantity: '' }
];
let empMaterialSheetsCache = [];
let empMaterialListenersBound = false;

let adminMaterialSheetsAll = [];
let activeAdminMatType = 'ALL';
let adminMaterialListenersBound = false;
let currentPreviewMaterialSheet = null;

function safeMatEsc(val) {
  const s = String(val == null ? '' : val);
  if (typeof escapeHtml === 'function') return escapeHtml(s);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatFesDisplayDate(dateStr) {
  if (!dateStr) return '-';
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    if (!isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    }
  }
  const parsed = new Date(dateStr);
  return isNaN(parsed.getTime()) ? String(dateStr) : parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

// Shared official FES Material Sheet card builder (identical pattern for Employee & Admin)
function buildFesMaterialSheetCardHtml(sheet, { allowDelete = false } = {}) {
  const isFixed = String(sheet.materialType || '').toUpperCase() === 'FIXED';
  const badgeClass = isFixed ? 'fixed' : 'consumable';
  const badgeLabel = isFixed ? '🏗️ Fixed Material' : '🛠️ Material Consumable';
  const points = Array.isArray(sheet.points) ? sheet.points : [];

  const pointsHtml = points.length > 0
    ? points.map((pt, i) => {
        const num = pt.pointNo || (i + 1);
        const qtyBadge = pt.quantity
          ? `<span class="fes-pt-qty-pill">${safeMatEsc(pt.quantity)}</span>`
          : '';
        return `
          <li>
            <div style="display:flex; align-items:baseline; flex:1; min-width:0;">
              <span class="fes-pt-badge">${num}</span>
              <span style="word-break:break-word; font-weight:500;">${safeMatEsc(pt.detail)}</span>
            </div>
            ${qtyBadge}
          </li>
        `;
      }).join('')
    : `<li style="color:#64748b;">No points recorded.</li>`;

  const notesHtml = sheet.notes
    ? `<div style="padding: 0 1.15rem 0.85rem; font-size: 0.8rem; color: #475569;"><strong>Remarks:</strong> ${safeMatEsc(sheet.notes)}</div>`
    : '';

  const deleteBtnHtml = allowDelete
    ? `<button type="button" class="btn btn-sm" onclick="handleDeleteFesMaterialSheet('${safeMatEsc(sheet.id)}')" style="padding:0.28rem 0.65rem; font-size:0.74rem; background:#fee2e2; color:#b91c1c; border:1px solid #fecaca; border-radius:6px; font-weight:700; cursor:pointer;">🗑️ Delete</button>`
    : '';

  return `
    <div class="fes-sheet-record-card" data-sheet-id="${safeMatEsc(sheet.id)}">
      <div class="fes-sheet-record-header">
        <div style="display:flex; align-items:center; gap:0.7rem;">
          <img src="/fes-logo.png" alt="FES Logo" style="width:48px; height:48px; object-fit:contain; border-radius:50%; background:#fff; border:1.5px solid #cbd5e1; padding:2px;">
          <div>
            <div style="font-family:var(--font-title); font-weight:800; font-size:0.98rem; color:#0f172a; text-transform:uppercase; line-height:1.15;">
              Fast Engineering Solutions
            </div>
            <div style="font-size:0.72rem; font-weight:700; color:#dc2626;">
              ${safeMatEsc(sheet.sheetNumber || 'Official Material Sheet')}
            </div>
          </div>
        </div>
        <span class="fes-portion-badge ${badgeClass}" style="font-size:0.7rem; padding:0.3rem 0.7rem;">
          ${badgeLabel}
        </span>
      </div>

      <div class="fes-sheet-record-meta">
        <div class="fes-sheet-meta-item">
          <span class="fes-sheet-meta-label">👤 Employee Name</span>
          <span class="fes-sheet-meta-val">${safeMatEsc(sheet.employeeName)}</span>
        </div>
        <div class="fes-sheet-meta-item">
          <span class="fes-sheet-meta-label">📅 Date</span>
          <span class="fes-sheet-meta-val">${safeMatEsc(formatFesDisplayDate(sheet.date))}</span>
        </div>
        <div class="fes-sheet-meta-item">
          <span class="fes-sheet-meta-label">📍 Site / Side Name</span>
          <span class="fes-sheet-meta-val" style="color:#b91c1c;">${safeMatEsc(sheet.siteName)}</span>
        </div>
      </div>

      <div style="padding: 0.65rem 1.15rem 0; font-size: 0.74rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #475569;">
        📋 Material Details (${points.length} ${points.length === 1 ? 'Point' : 'Points'})
      </div>
      <ol class="fes-sheet-points-ol">
        ${pointsHtml}
      </ol>
      ${notesHtml}

      <div class="fes-sheet-record-footer">
        <span>Submitted: ${safeMatEsc(new Date(sheet.createdAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }))}</span>
        <div style="display:flex; gap:0.45rem; align-items:center;">
          <button type="button" class="btn btn-sm" onclick="openFesMaterialSheetPreview('${safeMatEsc(sheet.id)}')" style="padding:0.28rem 0.68rem; font-size:0.74rem; background:#0f172a; color:#fff; border:none; border-radius:6px; font-weight:700; cursor:pointer;">
            🖨️ Print / PDF
          </button>
          ${deleteBtnHtml}
        </div>
      </div>
    </div>
  `;
}

// ── EMPLOYEE SIDE LOGIC ─────────────────────────────────────────────────────

function syncEmpMaterialPointValuesFromDom() {
  const container = document.getElementById('emp-mat-points-container');
  if (!container) return;
  const rows = container.querySelectorAll('.fes-point-row');
  if (rows.length === 0) return;
  empMaterialPoints = Array.from(rows).map(row => ({
    detail: row.querySelector('.fes-point-detail-input')?.value || '',
    quantity: row.querySelector('.fes-point-qty-input')?.value || ''
  }));
}

function renderEmpMaterialPointInputs(focusIndex = null) {
  const container = document.getElementById('emp-mat-points-container');
  if (!container) return;

  if (!Array.isArray(empMaterialPoints) || empMaterialPoints.length === 0) {
    empMaterialPoints = [{ detail: '', quantity: '' }, { detail: '', quantity: '' }, { detail: '', quantity: '' }];
  }

  const isFixed = activeEmpMaterialPortion === 'FIXED';
  const placeholderExamples = isFixed
    ? ['Hammer Drill Machine', 'Aluminium Folding Ladder 8ft', 'Welding Plant / Grinder']
    : ['PVC Insulation Tape', '2.5mm Copper Wire Coil', 'Wall Plugs & Screws Box'];

  container.innerHTML = empMaterialPoints.map((pt, idx) => {
    const ex = placeholderExamples[idx % placeholderExamples.length];
    const removeBtn = empMaterialPoints.length > 1
      ? `<button type="button" class="fes-point-remove-btn" data-remove-idx="${idx}" title="Remove point ${idx + 1}">&times;</button>`
      : '';
    return `
      <div class="fes-point-row" data-pt-index="${idx}">
        <div class="fes-point-num">${idx + 1}.</div>
        <input type="text" class="fes-point-detail-input" data-idx="${idx}" value="${safeMatEsc(pt.detail)}" placeholder="Point ${idx + 1}: Material detail (e.g. ${ex})">
        <input type="text" class="fes-point-qty-input" data-idx="${idx}" value="${safeMatEsc(pt.quantity)}" placeholder="Qty / Unit (opt.)">
        ${removeBtn}
      </div>
    `;
  }).join('');

  // Bind Enter key to add next point & remove button
  container.querySelectorAll('.fes-point-detail-input, .fes-point-qty-input').forEach(inp => {
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        syncEmpMaterialPointValuesFromDom();
        const idx = Number(inp.getAttribute('data-idx'));
        if (idx === empMaterialPoints.length - 1) {
          empMaterialPoints.push({ detail: '', quantity: '' });
          renderEmpMaterialPointInputs(empMaterialPoints.length - 1);
        } else {
          const nextInput = container.querySelector(`.fes-point-detail-input[data-idx="${idx + 1}"]`);
          if (nextInput) nextInput.focus();
        }
      }
    });
  });

  container.querySelectorAll('.fes-point-remove-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      syncEmpMaterialPointValuesFromDom();
      const rmIdx = Number(btn.getAttribute('data-remove-idx'));
      if (empMaterialPoints.length > 1) {
        empMaterialPoints.splice(rmIdx, 1);
        renderEmpMaterialPointInputs();
      }
    });
  });

  if (focusIndex !== null) {
    const targetInput = container.querySelector(`.fes-point-detail-input[data-idx="${focusIndex}"]`);
    if (targetInput) targetInput.focus();
  }
}

function selectEmpMaterialPortion(portion) {
  syncEmpMaterialPointValuesFromDom();
  activeEmpMaterialPortion = portion === 'FIXED' ? 'FIXED' : 'CONSUMABLE';

  const isFixed = activeEmpMaterialPortion === 'FIXED';
  const portionInput = document.getElementById('emp-mat-portion-value');
  if (portionInput) portionInput.value = activeEmpMaterialPortion;

  document.querySelectorAll('.fes-portion-card[data-mat-portion]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-mat-portion') === activeEmpMaterialPortion);
  });

  const subtitle = document.getElementById('emp-mat-sheet-subtitle');
  if (subtitle) {
    subtitle.textContent = isFixed
      ? 'FES — Official Fixed Material Sheet'
      : 'FES — Official Material Consumable Sheet';
  }

  const badge = document.getElementById('emp-mat-active-badge');
  if (badge) {
    badge.className = `fes-portion-badge ${isFixed ? 'fixed' : 'consumable'}`;
    badge.textContent = isFixed ? '🏗️ Fixed Material' : '🛠️ Material Consumable';
  }

  const submitBtn = document.getElementById('btn-emp-submit-mat-sheet');
  if (submitBtn) {
    submitBtn.textContent = isFixed
      ? '✅ Submit Fixed Material Sheet'
      : '✅ Submit Material Consumable Sheet';
  }

  const historyHeading = document.getElementById('emp-mat-history-heading');
  if (historyHeading) {
    historyHeading.textContent = isFixed
      ? '📄 My Submitted Fixed Material Sheets'
      : '📄 My Submitted Material Consumable Sheets';
  }

  renderEmpMaterialPointInputs();
  renderEmployeeMaterialSheetsList();
}

async function loadEmployeeMaterialSheets() {
  if (!selectedEmployee) return;
  const listEl = document.getElementById('emp-mat-submitted-list');
  if (listEl) listEl.innerHTML = '<div class="text-muted" style="font-size:0.88rem;">Loading your material sheets...</div>';

  try {
    const res = await API.getMaterialSheets({ employeeId: selectedEmployee.id });
    empMaterialSheetsCache = Array.isArray(res.sheets) ? res.sheets : [];
    populateSiteAutocompleteSuggestions(empMaterialSheetsCache);
    renderEmployeeMaterialSheetsList();
  } catch (err) {
    console.error('Failed to load employee material sheets:', err);
    if (listEl) listEl.innerHTML = `<div class="text-danger" style="font-size:0.88rem;">Failed to load sheets: ${safeMatEsc(err.message)}</div>`;
  }
}

function renderEmployeeMaterialSheetsList() {
  const listEl = document.getElementById('emp-mat-submitted-list');
  if (!listEl) return;

  const filtered = empMaterialSheetsCache.filter(s => s.materialType === activeEmpMaterialPortion);
  if (filtered.length === 0) {
    const label = activeEmpMaterialPortion === 'FIXED' ? 'Fixed Material' : 'Material Consumable';
    listEl.innerHTML = `<div class="text-muted" style="font-size:0.88rem; padding:0.75rem 0;">No <strong>${label}</strong> sheets submitted yet. Fill out the sheet above to submit one.</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(s => buildFesMaterialSheetCardHtml(s, { allowDelete: false })).join('');
}

function populateSiteAutocompleteSuggestions(sheets) {
  const datalist = document.getElementById('fes-site-suggestions');
  if (!datalist) return;
  const sites = new Set();
  (sheets || []).forEach(s => {
    if (s.siteName && s.siteName.trim() && s.siteName !== '-') {
      sites.add(s.siteName.trim());
    }
  });
  datalist.innerHTML = Array.from(sites)
    .sort((a, b) => a.localeCompare(b))
    .map(site => `<option value="${safeMatEsc(site)}"></option>`)
    .join('');
}

function bindEmpMaterialListenersOnce() {
  if (empMaterialListenersBound) return;
  empMaterialListenersBound = true;

  document.getElementById('btn-emp-mat-consumable')?.addEventListener('click', () => {
    selectEmpMaterialPortion('CONSUMABLE');
  });

  document.getElementById('btn-emp-mat-fixed')?.addEventListener('click', () => {
    selectEmpMaterialPortion('FIXED');
  });

  document.getElementById('btn-emp-add-mat-point')?.addEventListener('click', () => {
    syncEmpMaterialPointValuesFromDom();
    empMaterialPoints.push({ detail: '', quantity: '' });
    renderEmpMaterialPointInputs(empMaterialPoints.length - 1);
  });

  document.getElementById('btn-emp-refresh-mat-sheets')?.addEventListener('click', () => {
    loadEmployeeMaterialSheets();
  });

  document.getElementById('form-emp-material-sheet')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedEmployee) {
      showToast('Please select an employee first.', 'error');
      return;
    }

    syncEmpMaterialPointValuesFromDom();
    const dateVal = document.getElementById('emp-mat-date')?.value || getLocalDateString();
    const siteVal = (document.getElementById('emp-mat-site')?.value || '').trim();
    const notesVal = (document.getElementById('emp-mat-notes')?.value || '').trim();

    if (!siteVal) {
      showToast('Please enter the Site / Side Name.', 'error');
      document.getElementById('emp-mat-site')?.focus();
      return;
    }

    const validPoints = empMaterialPoints
      .map(p => ({ detail: (p.detail || '').trim(), quantity: (p.quantity || '').trim() }))
      .filter(p => p.detail || p.quantity);

    if (validPoints.length === 0) {
      showToast('Please enter at least 1 material detail point.', 'error');
      return;
    }

    const submitBtn = document.getElementById('btn-emp-submit-mat-sheet');
    const origText = submitBtn ? submitBtn.textContent : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting Sheet...';
    }

    try {
      await API.createMaterialSheet({
        employeeId: selectedEmployee.id,
        employeeName: selectedEmployee.name,
        materialType: activeEmpMaterialPortion,
        date: dateVal,
        siteName: siteVal,
        points: validPoints,
        notes: notesVal
      });

      const portionLabel = activeEmpMaterialPortion === 'FIXED' ? 'Fixed Material' : 'Material Consumable';
      showToast(`${portionLabel} sheet submitted successfully!`, 'success');

      // Reset form points back to 1, 2, 3 cleanly while keeping today's date
      empMaterialPoints = [
        { detail: '', quantity: '' },
        { detail: '', quantity: '' },
        { detail: '', quantity: '' }
      ];
      const siteInput = document.getElementById('emp-mat-site');
      const notesInput = document.getElementById('emp-mat-notes');
      if (siteInput) siteInput.value = '';
      if (notesInput) notesInput.value = '';
      renderEmpMaterialPointInputs();

      await loadEmployeeMaterialSheets();
    } catch (err) {
      showToast(err.message || 'Failed to submit material sheet', 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
      }
    }
  });
}

function initAndLoadEmployeeMaterialPane() {
  bindEmpMaterialListenersOnce();
  const empNameEl = document.getElementById('emp-mat-emp-name-display');
  if (empNameEl && selectedEmployee) {
    empNameEl.textContent = selectedEmployee.name;
  }
  const dateInput = document.getElementById('emp-mat-date');
  if (dateInput && !dateInput.value) {
    dateInput.value = getLocalDateString();
  }
  selectEmpMaterialPortion(activeEmpMaterialPortion);
  loadEmployeeMaterialSheets();
}

// Keep backward-compatible alias
const loadEmployeeMaterialTransactions = initAndLoadEmployeeMaterialPane;

// ── ADMIN SIDE MATERIAL MANAGEMENT (NAME, TENUREWISE & SIDE-WISE SEARCH) ────

function applyAdminMatTenurePreset(preset) {
  const fromEl = document.getElementById('admin-mat-date-from');
  const toEl = document.getElementById('admin-mat-date-to');
  if (!fromEl || !toEl) return;

  const now = new Date();
  const fmt = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  if (preset === 'ALL') {
    fromEl.value = '';
    toEl.value = '';
  } else if (preset === 'TODAY') {
    const t = getLocalDateString();
    fromEl.value = t;
    toEl.value = t;
  } else if (preset === 'LAST_7_DAYS') {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    fromEl.value = fmt(start);
    toEl.value = fmt(now);
  } else if (preset === 'THIS_MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    fromEl.value = fmt(start);
    toEl.value = fmt(end);
  } else if (preset === 'LAST_MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    fromEl.value = fmt(start);
    toEl.value = fmt(end);
  } else if (preset === 'LAST_3_MONTHS') {
    const start = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    fromEl.value = fmt(start);
    toEl.value = fmt(end);
  } else if (preset === 'THIS_YEAR') {
    fromEl.value = `${now.getFullYear()}-01-01`;
    toEl.value = `${now.getFullYear()}-12-31`;
  }
}

function bindAdminMaterialListenersOnce() {
  if (adminMaterialListenersBound) return;
  adminMaterialListenersBound = true;

  document.querySelectorAll('.admin-mat-type-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      activeAdminMatType = btn.getAttribute('data-admin-mat-type') || 'ALL';
      document.querySelectorAll('.admin-mat-type-btn').forEach(b => {
        const isAct = b.getAttribute('data-admin-mat-type') === activeAdminMatType;
        b.classList.toggle('active', isAct);
        b.classList.toggle('btn-primary', isAct);
        b.classList.toggle('btn-secondary', !isAct);
      });
      renderFilteredAdminMaterialSheets();
    });
  });

  ['admin-mat-emp-select', 'admin-mat-site-select'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      renderFilteredAdminMaterialSheets();
    });
  });

  ['admin-mat-name-search', 'admin-mat-site-search'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => {
      renderFilteredAdminMaterialSheets();
    });
  });

  document.getElementById('admin-mat-tenure-preset')?.addEventListener('change', (e) => {
    applyAdminMatTenurePreset(e.target.value);
    renderFilteredAdminMaterialSheets();
  });

  ['admin-mat-date-from', 'admin-mat-date-to'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      const presetEl = document.getElementById('admin-mat-tenure-preset');
      if (presetEl) presetEl.value = 'CUSTOM';
      renderFilteredAdminMaterialSheets();
    });
  });

  document.getElementById('btn-admin-mat-reset')?.addEventListener('click', () => {
    activeAdminMatType = 'ALL';
    document.querySelectorAll('.admin-mat-type-btn').forEach(b => {
      const isAct = b.getAttribute('data-admin-mat-type') === 'ALL';
      b.classList.toggle('active', isAct);
      b.classList.toggle('btn-primary', isAct);
      b.classList.toggle('btn-secondary', !isAct);
    });
    const empSel = document.getElementById('admin-mat-emp-select');
    const nameInp = document.getElementById('admin-mat-name-search');
    const siteSel = document.getElementById('admin-mat-site-select');
    const siteInp = document.getElementById('admin-mat-site-search');
    const tenureSel = document.getElementById('admin-mat-tenure-preset');
    const fromInp = document.getElementById('admin-mat-date-from');
    const toInp = document.getElementById('admin-mat-date-to');
    if (empSel) empSel.value = '';
    if (nameInp) nameInp.value = '';
    if (siteSel) siteSel.value = '';
    if (siteInp) siteInp.value = '';
    if (tenureSel) tenureSel.value = 'ALL';
    if (fromInp) fromInp.value = '';
    if (toInp) toInp.value = '';
    renderFilteredAdminMaterialSheets();
  });
}

async function loadAdminMaterialSheets() {
  bindAdminMaterialListenersOnce();
  const container = document.getElementById('admin-mat-sheets-container');
  if (container) container.innerHTML = '<div class="text-muted">Loading material sheets...</div>';

  try {
    const [sheetsRes, employeesList] = await Promise.all([
      API.getMaterialSheets(),
      API.getEmployees().catch(() => [])
    ]);

    adminMaterialSheetsAll = Array.isArray(sheetsRes.sheets) ? sheetsRes.sheets : [];

    // Populate Employee Dropdown
    const empSel = document.getElementById('admin-mat-emp-select');
    if (empSel) {
      const prevEmp = empSel.value;
      const empMap = new Map();
      (employeesList || []).forEach(e => {
        if (e && e.id && e.name) empMap.set(e.id, e.name);
      });
      adminMaterialSheetsAll.forEach(s => {
        if (s.employeeId && s.employeeName && !empMap.has(s.employeeId)) {
          empMap.set(s.employeeId, s.employeeName);
        }
      });
      const sortedEmps = Array.from(empMap.entries()).sort((a, b) => a[1].localeCompare(b[1]));
      empSel.innerHTML = '<option value="">All Employees</option>' +
        sortedEmps.map(([id, name]) => `<option value="${safeMatEsc(id)}">${safeMatEsc(name)}</option>`).join('');
      if (prevEmp && empMap.has(prevEmp)) empSel.value = prevEmp;
    }

    // Populate Site / Side Dropdown
    const siteSel = document.getElementById('admin-mat-site-select');
    if (siteSel) {
      const prevSite = siteSel.value;
      const uniqueSites = Array.from(new Set(
        adminMaterialSheetsAll
          .map(s => String(s.siteName || '').trim())
          .filter(s => s && s !== '-')
      )).sort((a, b) => a.localeCompare(b));

      siteSel.innerHTML = '<option value="">All Sites / Sides</option>' +
        uniqueSites.map(site => `<option value="${safeMatEsc(site)}">${safeMatEsc(site)}</option>`).join('');
      if (prevSite && uniqueSites.includes(prevSite)) siteSel.value = prevSite;
    }

    populateSiteAutocompleteSuggestions(adminMaterialSheetsAll);
    renderFilteredAdminMaterialSheets();
  } catch (err) {
    console.error('Failed to load admin material sheets:', err);
    if (container) {
      container.innerHTML = `<div class="text-danger">Failed to load material sheets: ${safeMatEsc(err.message)}</div>`;
    }
  }
}

window.loadAdminMaterialSheets = loadAdminMaterialSheets;
const loadAdminMaterialTransactions = loadAdminMaterialSheets;

function getFilteredAdminMaterialSheets() {
  const empId = document.getElementById('admin-mat-emp-select')?.value || '';
  const nameQuery = (document.getElementById('admin-mat-name-search')?.value || '').trim().toLowerCase();
  const siteSelectVal = (document.getElementById('admin-mat-site-select')?.value || '').trim().toLowerCase();
  const siteSearchVal = (document.getElementById('admin-mat-site-search')?.value || '').trim().toLowerCase();
  const dateFrom = document.getElementById('admin-mat-date-from')?.value || '';
  const dateTo = document.getElementById('admin-mat-date-to')?.value || '';

  // First filter by search criteria (excluding portion tab so portion tab counters reflect active search!)
  const baseMatches = adminMaterialSheetsAll.filter(s => {
    if (empId && s.employeeId !== empId) return false;
    if (nameQuery && !String(s.employeeName || '').toLowerCase().includes(nameQuery)) return false;
    if (siteSelectVal && String(s.siteName || '').trim().toLowerCase() !== siteSelectVal) return false;
    if (siteSearchVal && !String(s.siteName || '').toLowerCase().includes(siteSearchVal)) return false;
    if (dateFrom && s.date < dateFrom) return false;
    if (dateTo && s.date > dateTo) return false;
    return true;
  });

  // Update portion counters
  const consCount = baseMatches.filter(s => s.materialType === 'CONSUMABLE').length;
  const fixedCount = baseMatches.filter(s => s.materialType === 'FIXED').length;
  const elAll = document.getElementById('admin-mat-count-all');
  const elCons = document.getElementById('admin-mat-count-consumable');
  const elFix = document.getElementById('admin-mat-count-fixed');
  if (elAll) elAll.textContent = baseMatches.length;
  if (elCons) elCons.textContent = consCount;
  if (elFix) elFix.textContent = fixedCount;

  if (activeAdminMatType === 'CONSUMABLE') {
    return baseMatches.filter(s => s.materialType === 'CONSUMABLE');
  }
  if (activeAdminMatType === 'FIXED') {
    return baseMatches.filter(s => s.materialType === 'FIXED');
  }
  return baseMatches;
}

function renderFilteredAdminMaterialSheets() {
  const container = document.getElementById('admin-mat-sheets-container');
  const summaryEl = document.getElementById('admin-mat-results-summary');
  if (!container) return;

  const filtered = getFilteredAdminMaterialSheets();
  const consCount = filtered.filter(s => s.materialType === 'CONSUMABLE').length;
  const fixedCount = filtered.filter(s => s.materialType === 'FIXED').length;
  const uniqueSites = new Set(filtered.map(s => String(s.siteName || '').trim()).filter(Boolean)).size;

  if (summaryEl) {
    summaryEl.innerHTML = `Showing <strong style="color:#fff;">${filtered.length}</strong> Material Sheet(s) &bull; 🛠️ Consumable: <strong style="color:#34d399;">${consCount}</strong> &bull; 🏗️ Fixed: <strong style="color:#60a5fa;">${fixedCount}</strong> &bull; 📍 Sites: <strong style="color:#fbbf24;">${uniqueSites}</strong>`;
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 2.5rem 1rem; background: rgba(15,23,42,0.45); border: 1px dashed rgba(255,255,255,0.15); border-radius: 12px; color: #94a3b8;">
        No material sheets match the current Name / Tenurewise / Site-wise filters.
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(s => buildFesMaterialSheetCardHtml(s, { allowDelete: true })).join('');
}

// ── SINGLE SHEET PREVIEW, PRINT/PDF, DELETE & BULK EXPORTS ──────────────────

function findMaterialSheetById(sheetId) {
  return adminMaterialSheetsAll.find(s => s.id === sheetId) ||
         empMaterialSheetsCache.find(s => s.id === sheetId) ||
         null;
}

function buildPrintableSheetInnerHtml(sheet) {
  const isFixed = String(sheet.materialType || '').toUpperCase() === 'FIXED';
  const portionTitle = isFixed ? 'FIXED MATERIAL SHEET' : 'MATERIAL CONSUMABLE SHEET';
  const badgeBg = isFixed ? '#dbeafe' : '#d1fae5';
  const badgeColor = isFixed ? '#1d4ed8' : '#047857';
  const points = Array.isArray(sheet.points) ? sheet.points : [];

  const rowsHtml = points.map((pt, idx) => `
    <tr>
      <td style="padding:8px 10px; border:1px solid #cbd5e1; width:55px; text-align:center; font-weight:700;">${pt.pointNo || (idx + 1)}</td>
      <td style="padding:8px 12px; border:1px solid #cbd5e1; font-weight:500;">${safeMatEsc(pt.detail)}</td>
      <td style="padding:8px 12px; border:1px solid #cbd5e1; width:140px; text-align:center; font-weight:600;">${safeMatEsc(pt.quantity || '-')}</td>
    </tr>
  `).join('');

  return `
    <div style="font-family:'Inter', Arial, sans-serif; color:#0f172a; background:#ffffff; border:2px solid #0f172a; border-top:6px solid #dc2626; border-radius:8px; padding:20px;">
      <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #e2e8f0; padding-bottom:14px; margin-bottom:16px; gap:12px; flex-wrap:wrap;">
        <div style="display:flex; align-items:center; gap:14px;">
          <img src="${window.location.origin}/fes-logo.png" alt="FES Logo" style="width:74px; height:74px; object-fit:contain; border-radius:50%; border:2px solid #e2e8f0; padding:2px;">
          <div>
            <div style="font-size:1.35rem; font-weight:800; color:#0f172a; text-transform:uppercase; letter-spacing:0.02em;">Fast Engineering Solutions</div>
            <div style="font-size:0.85rem; font-weight:700; color:#dc2626; margin-top:2px;">${portionTitle}</div>
            <div style="font-size:0.75rem; color:#64748b; margin-top:2px;">Ref: ${safeMatEsc(sheet.sheetNumber || sheet.id)}</div>
          </div>
        </div>
        <div style="background:${badgeBg}; color:${badgeColor}; padding:6px 14px; border-radius:999px; font-weight:800; font-size:0.8rem;">
          ${portionTitle}
        </div>
      </div>

      <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:12px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; padding:12px 14px; margin-bottom:16px;">
        <div>
          <div style="font-size:0.7rem; font-weight:700; color:#64748b; text-transform:uppercase;">Employee Name</div>
          <div style="font-size:0.95rem; font-weight:700; color:#0f172a; margin-top:2px;">${safeMatEsc(sheet.employeeName)}</div>
        </div>
        <div>
          <div style="font-size:0.7rem; font-weight:700; color:#64748b; text-transform:uppercase;">Date</div>
          <div style="font-size:0.95rem; font-weight:700; color:#0f172a; margin-top:2px;">${safeMatEsc(formatFesDisplayDate(sheet.date))}</div>
        </div>
        <div>
          <div style="font-size:0.7rem; font-weight:700; color:#64748b; text-transform:uppercase;">Site / Side Name</div>
          <div style="font-size:0.95rem; font-weight:800; color:#dc2626; margin-top:2px;">${safeMatEsc(sheet.siteName)}</div>
        </div>
      </div>

      <table style="width:100%; border-collapse:collapse; font-size:0.9rem; margin-bottom:14px;">
        <thead>
          <tr style="background:#0f172a; color:#ffffff;">
            <th style="padding:8px 10px; border:1px solid #0f172a; text-align:center;">Point #</th>
            <th style="padding:8px 12px; border:1px solid #0f172a; text-align:left;">Material Details</th>
            <th style="padding:8px 12px; border:1px solid #0f172a; text-align:center;">Qty / Unit</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      ${sheet.notes ? `<div style="font-size:0.85rem; padding:8px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px;"><strong>Remarks:</strong> ${safeMatEsc(sheet.notes)}</div>` : ''}
    </div>
  `;
}

window.openFesMaterialSheetPreview = function(sheetId) {
  const sheet = findMaterialSheetById(sheetId);
  if (!sheet) return;
  currentPreviewMaterialSheet = sheet;
  const bodyEl = document.getElementById('fes-sheet-preview-body');
  const modalEl = document.getElementById('modal-fes-sheet-preview');
  if (bodyEl && modalEl) {
    bodyEl.innerHTML = buildPrintableSheetInnerHtml(sheet);
    modalEl.classList.remove('hidden');
  }
};

window.printSingleFesMaterialSheet = function() {
  if (!currentPreviewMaterialSheet) return;
  const html = buildPrintableSheetInnerHtml(currentPreviewMaterialSheet);
  const win = window.open('', '_blank', 'width=850,height=900');
  if (!win) {
    showToast('Please allow pop-ups to print/save PDF.', 'warning');
    return;
  }
  win.document.write(`<!DOCTYPE html><html><head><title>${safeMatEsc(currentPreviewMaterialSheet.sheetNumber || 'FES Material Sheet')}</title></head><body style="margin:24px; background:#fff;">${html}<script>window.onload=function(){setTimeout(function(){window.print();},350);};<\/script></body></html>`);
  win.document.close();
};

window.handleDeleteFesMaterialSheet = async function(sheetId) {
  if (!confirm('Are you sure you want to delete this Material Sheet?')) return;
  try {
    await API.deleteMaterialSheet(sheetId);
    showToast('Material sheet deleted.', 'success');
    await loadAdminMaterialSheets();
  } catch (err) {
    showToast(err.message || 'Failed to delete material sheet', 'error');
  }
};

window.exportAdminMaterialSheetsPDF = function() {
  const filtered = getFilteredAdminMaterialSheets();
  if (filtered.length === 0) {
    showToast('No material sheets match current filters to export.', 'warning');
    return;
  }
  const pagesHtml = filtered.map(s => `<div style="margin-bottom:24px; page-break-inside:avoid;">${buildPrintableSheetInnerHtml(s)}</div>`).join('');
  const win = window.open('', '_blank', 'width=900,height=950');
  if (!win) {
    showToast('Please allow pop-ups to export PDF.', 'warning');
    return;
  }
  win.document.write(`<!DOCTYPE html><html><head><title>Fast Engineering Solutions — Material Sheets Report</title></head><body style="margin:24px; background:#fff;">${pagesHtml}<script>window.onload=function(){setTimeout(function(){window.print();},400);};<\/script></body></html>`);
  win.document.close();
};

window.exportAdminMaterialSheetsCSV = function() {
  const filtered = getFilteredAdminMaterialSheets();
  if (filtered.length === 0) {
    showToast('No material sheets match current filters to export.', 'warning');
    return;
  }

  const headers = ['S.No', 'Sheet Ref', 'Portion Type', 'Date', 'Employee Name', 'Site / Side Name', 'Material Points', 'Remarks'];
  const rows = [headers.join(',')];

  filtered.forEach((s, idx) => {
    const ptsText = (s.points || [])
      .map((p, i) => `${p.pointNo || (i + 1)}. ${p.detail}${p.quantity ? ' (' + p.quantity + ')' : ''}`)
      .join(' | ');
    rows.push([
      idx + 1,
      `"${String(s.sheetNumber || '').replace(/"/g, '""')}"`,
      `"${s.materialType === 'FIXED' ? 'Fixed Material' : 'Material Consumable'}"`,
      `"${String(s.date || '').replace(/"/g, '""')}"`,
      `"${String(s.employeeName || '').replace(/"/g, '""')}"`,
      `"${String(s.siteName || '').replace(/"/g, '""')}"`,
      `"${ptsText.replace(/"/g, '""')}"`,
      `"${String(s.notes || '').replace(/"/g, '""')}"`
    ].join(','));
  });

  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `FES_Material_Sheets_${getLocalDateString()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('Material sheets exported to CSV!', 'success');
};

// Also watch delegated clicks just in case
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-emp-tab="emp-pane-material"]')) {
    initAndLoadEmployeeMaterialPane();
  }
  if (e.target.closest('[data-tab="tab-material-management"]')) {
    loadAdminMaterialSheets();
  }
});

// ==========================================================================
// DAILY ATTENDANCE & BILLS WHATSAPP SUMMARY MODULE (9:00 PM AUTOMATION)
// ==========================================================================
let currentDailySummary = null;

async function openDailySummaryModal(targetDate = null) {
  const modal = document.getElementById('modal-daily-summary');
  if (!modal) return;

  const dateInput = document.getElementById('ds-date-input');
  const dateToLoad = targetDate || (dateInput && dateInput.value) || getLocalDateString();
  if (dateInput) {
    dateInput.value = dateToLoad;
  }

  modal.classList.remove('hidden');
  await loadDailySummary(dateToLoad);
}

function closeDailySummaryModal() {
  const modal = document.getElementById('modal-daily-summary');
  if (modal) modal.classList.add('hidden');
}

async function loadDailySummary(targetDateInput = null) {
  const dateInput = document.getElementById('ds-date-input');
  const targetDate = targetDateInput || (dateInput && dateInput.value) || getLocalDateString();
  if (dateInput) dateInput.value = targetDate;

  const previewEl = document.getElementById('daily-summary-text-preview');
  if (previewEl) {
    previewEl.innerText = `⏳ Generating Daily Summary for ${targetDate}...\nCompiling attendance records, absent list, leaves, and approved/rejected bills...`;
  }

  const alertEl = document.getElementById('daily-summary-status-alert');
  if (alertEl) {
    alertEl.className = 'hidden';
    alertEl.innerText = '';
  }

  try {
    const res = await API.getDailySummary(targetDate);
    if (!res || !res.summary) {
      throw new Error(res?.error || 'Failed to generate summary');
    }

    currentDailySummary = res.summary;
    const stats = currentDailySummary.stats || {};

    const elPresent = document.getElementById('ds-stat-present');
    const elAbsent = document.getElementById('ds-stat-absent');
    const elLeave = document.getElementById('ds-stat-leave');
    const elBillsApproved = document.getElementById('ds-stat-bills-approved');
    const elBillsApprovedAmt = document.getElementById('ds-stat-bills-approved-amount');
    const elBillsRejected = document.getElementById('ds-stat-bills-rejected');

    if (elPresent) elPresent.innerText = stats.presentCount ?? 0;
    if (elAbsent) elAbsent.innerText = stats.absentCount ?? 0;
    if (elLeave) elLeave.innerText = stats.leaveCount ?? 0;
    if (elBillsApproved) elBillsApproved.innerText = stats.approvedBillsCount ?? 0;
    if (elBillsApprovedAmt) elBillsApprovedAmt.innerText = `Rs. ${(stats.totalApprovedAmount || 0).toLocaleString()}`;
    if (elBillsRejected) elBillsRejected.innerText = stats.rejectedBillsCount ?? 0;

    if (previewEl) {
      previewEl.innerText = currentDailySummary.summaryText || 'No summary compiled.';
    }
  } catch (err) {
    console.error('Failed to load daily summary:', err);
    if (previewEl) {
      previewEl.innerText = `⚠️ Error loading summary for ${targetDate}: ${err.message}`;
    }
    showToast(`Error: ${err.message}`, 'error');
  }
}

async function copyDailySummaryToClipboard() {
  const text = (currentDailySummary && currentDailySummary.summaryText) ||
    document.getElementById('daily-summary-text-preview')?.innerText;

  if (!text || text.startsWith('⏳') || text.startsWith('⚠️')) {
    return showToast('Please load a valid summary first', 'warning');
  }

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    showToast('📋 Summary copied to clipboard! Paste directly into WhatsApp.', 'success');
  } catch (err) {
    showToast('Could not copy automatically. Please select and copy text.', 'error');
  }
}

function openDirectInWhatsApp() {
  const text = (currentDailySummary && currentDailySummary.summaryText) ||
    document.getElementById('daily-summary-text-preview')?.innerText;

  if (!text || text.startsWith('⏳') || text.startsWith('⚠️')) {
    return showToast('Please load a valid summary first', 'warning');
  }

  const encoded = encodeURIComponent(text);
  const waUrl = `https://api.whatsapp.com/send?text=${encoded}`;
  window.open(waUrl, '_blank');
  showToast('🟢 Opening WhatsApp with summary pre-filled!', 'success');
}

async function dispatchDailySummaryViaGateway() {
  const btn = document.getElementById('btn-dispatch-whatsapp-bot');
  const alertEl = document.getElementById('daily-summary-status-alert');

  const targetDate = (currentDailySummary && currentDailySummary.date) ||
    document.getElementById('ds-date-input')?.value || getLocalDateString();

  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Sending...';
  }

  try {
    const res = await API.sendDailySummary({ date: targetDate, isTest: false });
    if (alertEl) {
      alertEl.classList.remove('hidden');
      if (res.delivered) {
        alertEl.style.background = 'rgba(16, 185, 129, 0.15)';
        alertEl.style.border = '1px solid #10b981';
        alertEl.style.color = '#34d399';
        alertEl.innerText = `✅ WhatsApp Dispatched: ${res.message}`;
        showToast('✅ Daily summary dispatched to WhatsApp group!', 'success');
      } else {
        alertEl.style.background = 'rgba(239, 68, 68, 0.15)';
        alertEl.style.border = '1px solid #ef4444';
        alertEl.style.color = '#f87171';
        alertEl.innerText = `⚠️ Dispatch Status (${res.status}): ${res.message}. (Tip: Click "Open in WhatsApp" for instant 1-click sharing!)`;
        showToast(`Dispatch status: ${res.status}`, 'warning');
      }
    }
  } catch (err) {
    if (alertEl) {
      alertEl.classList.remove('hidden');
      alertEl.style.background = 'rgba(239, 68, 68, 0.15)';
      alertEl.style.border = '1px solid #ef4444';
      alertEl.style.color = '#f87171';
      alertEl.innerText = `❌ Error: ${err.message}`;
    }
    showToast(`Failed to dispatch: ${err.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>🚀</span> Send via Bot / Gateway';
    }
  }
}

function openWhatsAppSettingsPanel() {
  closeDailySummaryModal();
  const navBtn = document.querySelector('[data-tab="tab-settings"]');
  if (navBtn) navBtn.click();
  const settingsPanel = document.getElementById('form-whatsapp-settings');
  if (settingsPanel) {
    setTimeout(() => {
      settingsPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 200);
  }
}

async function loadWhatsAppSettings() {
  try {
    const res = await API.getWhatsAppSettings();
    const st = res.settings || {};

    const elEnabled = document.getElementById('wa-settings-enabled');
    const elProvider = document.getElementById('wa-settings-provider');
    const elTime = document.getElementById('wa-settings-time');
    const elDutyTiming = document.getElementById('wa-settings-duty-timing');
    const elGraceMins = document.getElementById('wa-settings-grace-mins');
    const elLateThreshold = document.getElementById('wa-settings-late-threshold');
    const elGroupId = document.getElementById('wa-settings-group-id');
    const elApiKey = document.getElementById('wa-settings-apikey');
    const elGatewayUrl = document.getElementById('wa-settings-gateway-url');

    if (elEnabled) elEnabled.checked = Boolean(st.enabled);
    if (elProvider) elProvider.value = st.provider || 'callmebot';
    if (elTime) elTime.value = st.scheduledTime || '21:00';
    if (elDutyTiming) elDutyTiming.value = st.dutyTiming || '09:00';
    if (elGraceMins) elGraceMins.value = st.dutyGraceMinutes !== undefined ? st.dutyGraceMinutes : 0;
    if (elLateThreshold) elLateThreshold.value = st.lateDeductionThreshold || 4;
    if (elGroupId) elGroupId.value = st.groupId || st.phoneNumber || '';
    if (elApiKey) elApiKey.value = st.apiKey || '';
    if (elGatewayUrl) elGatewayUrl.value = st.gatewayUrl || '';

    renderWhatsAppDispatchLogs(res.logs || []);
  } catch (err) {
    console.warn('Could not load WhatsApp settings:', err.message);
  }
}

function renderWhatsAppDispatchLogs(logs) {
  const container = document.getElementById('wa-dispatch-logs-container');
  if (!container) return;

  if (!logs || logs.length === 0) {
    container.innerHTML = '<div style="color: #64748b; padding: 0.25rem;">No dispatch history recorded yet.</div>';
    return;
  }

  let html = '<div style="display: flex; flex-direction: column; gap: 0.4rem;">';
  logs.forEach(l => {
    const badgeColor = l.delivered ? '#10b981' : (l.status === 'NOT_CONFIGURED' ? '#f59e0b' : '#ef4444');
    const dateFormatted = l.timestamp ? new Date(l.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : l.date;
    const typeTag = l.type === 'ABSENT_STAFF_ALERT' ? '🚨 Absent Alert' : (l.isAutomated ? '⏰ Auto (9 PM)' : (l.isTest ? '⚡ Test' : '👤 Manual'));

    html += `
      <div style="background: rgba(255,255,255,0.03); border-left: 3px solid ${badgeColor}; padding: 0.4rem 0.6rem; border-radius: 4px;">
        <div style="display: flex; justify-content: space-between; font-weight: 600; font-size: 0.78rem;">
          <span style="color: ${badgeColor};">${l.status} • ${typeTag}</span>
          <span style="color: #64748b;">${dateFormatted}</span>
        </div>
        <div style="font-size: 0.75rem; color: #cbd5e1; margin-top: 0.15rem;">${l.message || ''}</div>
      </div>
    `;
  });
  html += '</div>';
  container.innerHTML = html;
}

async function loadWhatsAppDispatchLogs() {
  try {
    const res = await API.getWhatsAppSettings();
    renderWhatsAppDispatchLogs(res.logs || []);
    showToast('Logs refreshed', 'info');
  } catch (err) {
    showToast('Failed to load logs', 'error');
  }
}

async function saveWhatsAppSettingsForm(event) {
  if (event) event.preventDefault();
  const feedback = document.getElementById('wa-settings-save-feedback');

  const enabled = document.getElementById('wa-settings-enabled')?.checked ?? true;
  const provider = document.getElementById('wa-settings-provider')?.value || 'callmebot';
  const scheduledTime = document.getElementById('wa-settings-time')?.value || '21:00';
  const dutyTiming = document.getElementById('wa-settings-duty-timing')?.value || '09:00';
  const dutyGraceMinutes = parseInt(document.getElementById('wa-settings-grace-mins')?.value || '0', 10);
  const lateDeductionThreshold = parseInt(document.getElementById('wa-settings-late-threshold')?.value || '4', 10);
  const groupId = (document.getElementById('wa-settings-group-id')?.value || '').trim();
  const apiKey = (document.getElementById('wa-settings-apikey')?.value || '').trim();
  const gatewayUrl = (document.getElementById('wa-settings-gateway-url')?.value || '').trim();

  try {
    const updated = await API.updateWhatsAppSettings({
      enabled,
      provider,
      scheduledTime,
      dutyTiming,
      dutyGraceMinutes,
      lateDeductionThreshold,
      groupId,
      phoneNumber: groupId,
      apiKey,
      gatewayUrl
    });

    if (feedback) {
      feedback.classList.remove('hidden');
      feedback.style.background = 'rgba(16, 185, 129, 0.15)';
      feedback.style.border = '1px solid #10b981';
      feedback.style.color = '#34d399';
      feedback.innerText = '💾 Settings saved! Duty timing is 9:00 AM (4 lates = 1 day salary deducted). Automated alerts active.';
      setTimeout(() => feedback.classList.add('hidden'), 4000);
    }
    showToast('WhatsApp & Duty settings saved!', 'success');
  } catch (err) {
    if (feedback) {
      feedback.classList.remove('hidden');
      feedback.style.background = 'rgba(239, 68, 68, 0.15)';
      feedback.style.border = '1px solid #ef4444';
      feedback.style.color = '#f87171';
      feedback.innerText = `Error: ${err.message}`;
    }
    showToast(`Error: ${err.message}`, 'error');
  }
}

async function triggerAbsentStaffAlertNow() {
  const btn = document.getElementById('btn-notify-absentees');
  if (btn) {
    btn.disabled = true;
    btn.innerText = 'Checking Absentees...';
  }
  showToast('Running absent staff check and notifying management...', 'info');
  try {
    const res = await API.notifyAbsentStaff({ isTest: false });
    if (res.success) {
      if (res.absentCount > 0) {
        showToast(`🚨 Management Alert: ${res.absentCount} staff absent. Notification sent!`, 'warning');
      } else {
        showToast('✅ 100% staff attendance recorded today! No absentees.', 'success');
      }
      await openDailySummaryModal(res.targetDate);
    } else {
      showToast(res.error || 'Failed to dispatch absent alert', 'error');
    }
  } catch (err) {
    showToast(`Error: ${err.message}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>🚨</span> Notify Management of Absentees';
    }
  }
}

function showLateArrivalModal(res) {
  const modal = document.getElementById('modal-late-notice');
  const textEl = document.getElementById('late-notice-modal-text');
  const warningMsg = res.lateWarning || res.message || 'Late arrival recorded.';
  if (textEl) {
    textEl.innerText = warningMsg;
  }
  if (modal) {
    modal.classList.remove('hidden');
  }
}

function closeLateNoticeModal() {
  const modal = document.getElementById('modal-late-notice');
  if (modal) modal.classList.add('hidden');
}

async function testWhatsAppDispatchNow() {
  showToast('Sending test WhatsApp dispatch...', 'info');
  try {
    const res = await API.sendDailySummary({ isTest: true });
    if (res.delivered) {
      showToast(`✅ Test dispatched successfully! (${res.provider})`, 'success');
    } else {
      showToast(`Test Result (${res.status}): ${res.message}`, 'warning');
    }
    await loadWhatsAppDispatchLogs();
  } catch (err) {
    showToast(`Test failed: ${err.message}`, 'error');
  }
}

