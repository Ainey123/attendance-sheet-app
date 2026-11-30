const assert = require('assert');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const apiHandler = require('../api/index');

function createMockReqRes({ method = 'GET', url = '/api/health', headers = {}, query = {}, body = null }) {
  const listeners = {};
  const req = {
    method,
    url,
    headers: { 'content-type': 'application/json', ...headers },
    query,
    body,
    on(evt, fn) { listeners[evt] = fn; }
  };
  let statusCode = 200;
  let jsonBody = null;
  const res = {
    setHeader() {},
    status(c) { statusCode = c; return res; },
    json(obj) { jsonBody = obj; return res; },
    send(raw) { jsonBody = raw; return res; },
    end() { return res; }
  };
  return { req, res, getStatus: () => statusCode, getBody: () => jsonBody };
}

(async () => {
  console.log('\n=================================================================');
  console.log('  STARTING TEAM/SITE OVERVIEW SHEET (CLOCK-OUT & WORK) TEST SUITE');
  console.log('=================================================================\n');

  const createdWorkRecordIds = [];
  const createdEmpIds = [];
  const createdAttendanceIds = [];

  try {
    // 1. Static check: Verify exact Excel template structure in public/index.html & public/app.js
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

    const expectedColumns = [
      'Sr. No', 'Date', 'Employee Name', 'Site Name', 'Vendor Name',
      'Vendor Contact', 'Work Descriptions', 'Payment Received', 'Expenses',
      'Remaining Payment', 'Material Received', 'Material Consumed',
      'Material Remaining', 'Status'
    ];
    for (const col of expectedColumns) {
      assert.ok(html.includes(col), `public/index.html must include column "${col}"`);
      assert.ok(appJs.includes(`'${col}'`), `public/app.js TSO_SHEET_HEADERS must include "${col}"`);
    }
    assert.ok(html.includes('TEAM/SITE OVERVIEW SHEET'), 'Title TEAM/SITE OVERVIEW SHEET must exist in HTML');
    assert.ok(html.includes('exceljs'), 'ExcelJS library script must be included in HTML');
    assert.ok(html.includes('clockout-site-name'), 'Clock-out modal must have Site Name input');
    assert.ok(html.includes('clockout-vendor-name'), 'Clock-out modal must have Vendor Name input');
    assert.ok(html.includes('clockout-vendor-contact'), 'Clock-out modal must have Vendor Contact input');
    assert.ok(html.includes('clockout-material-received'), 'Clock-out modal must have Material Received input');
    assert.ok(html.includes('clockout-material-consumed'), 'Clock-out modal must have Material Consumed input');
    assert.ok(html.includes('clockout-material-remaining'), 'Clock-out modal must have Material Remaining input');
    assert.ok(html.includes('clockout-status'), 'Clock-out modal must have Status select');
    assert.ok(html.includes('btn-emp-export-work-excel'), 'Employee Work & Payment must have Download Excel button');
    assert.ok(html.includes('btn-export-work-pdf'), 'Employee Work & Payment must have Download PDF button');
    assert.ok(html.includes('emp-work-search-name'), 'Employee Work & Payment must have Search by Name');
    assert.ok(html.includes('emp-work-search-site'), 'Employee Work & Payment must have Search by Site Name');
    assert.ok(html.includes('emp-work-tenure-preset'), 'Employee Work & Payment must have Tenure-wise Search');
    assert.ok(appJs.includes('Prepared by: ______________'), 'Exports must include Prepared by signature');
    assert.ok(appJs.includes('Checked by: ______________'), 'Exports must include Checked by signature');
    assert.ok(appJs.includes('Approved by: ______________'), 'Exports must include Approved by signature');
    console.log('  ✓ [PASS] Test 1: Exact Excel sheet columns, Clock-Out fields, Search & Export controls verified');

    // Create two isolated temporary test employees
    const suffix = Date.now().toString().slice(-5);
    const emp1 = await db.addEmployee(`TSO_Test_Zain_${suffix}`, 'Site Engineer');
    const emp2 = await db.addEmployee(`TSO_Test_Bilal_${suffix}`, 'Technician');
    createdEmpIds.push(emp1.id, emp2.id);

    // 2. Clock In & Clock Out Emp 1 with FULL Team/Site Overview Excel details
    {
      const ciRes = await db.clockIn(emp1.id, { latitude: 31.5204, longitude: 74.3587, accuracy: 10 });
      if (ciRes && ciRes.record && ciRes.record.id) createdAttendanceIds.push(ciRes.record.id);

      const mock = createMockReqRes({
        method: 'POST',
        url: '/api/attendance/clock-out',
        body: {
          employeeId: emp1.id,
          location: { latitude: 31.5204, longitude: 74.3587, accuracy: 10 },
          date: '2026-11-10',
          siteName: `TSO_DHA_Phase6_${suffix}`,
          vendorName: 'Al-Rehman Traders',
          vendorContact: '0300-1122334',
          performanceNotes: 'Main DB wiring & UPS breaker installation',
          receivedAmount: 15000,
          expenseAmount: 6500,
          materialReceived: '10 Coils',
          materialConsumed: '6 Coils',
          materialRemaining: '4 Coils',
          status: 'Completed'
        }
      });
      await apiHandler(mock.req, mock.res);
      assert.strictEqual(mock.getStatus(), 200, JSON.stringify(mock.getBody()));
      const body = mock.getBody();
      assert.strictEqual(body.success, true);
      if (body.data && body.data.record && body.data.record.id && !createdAttendanceIds.includes(body.data.record.id)) {
        createdAttendanceIds.push(body.data.record.id);
      }
      const wr = body.data.workRecord;
      assert.ok(wr && wr.id, 'Clock-out must synchronously persist and return workRecord');
      createdWorkRecordIds.push({ id: wr.id, employeeId: emp1.id });
      assert.strictEqual(wr.siteName, `TSO_DHA_Phase6_${suffix}`);
      assert.strictEqual(wr.vendorName, 'Al-Rehman Traders');
      assert.strictEqual(wr.vendorContact, '0300-1122334');
      assert.strictEqual(wr.workDescriptions, 'Main DB wiring & UPS breaker installation');
      assert.strictEqual(wr.paymentReceived, 15000);
      assert.strictEqual(wr.expenses, 6500);
      assert.strictEqual(wr.materialReceived, '10 Coils');
      assert.strictEqual(wr.materialConsumed, '6 Coils');
      assert.strictEqual(wr.materialRemaining, '4 Coils');
      assert.strictEqual(wr.status, 'Completed');
      console.log('  ✓ [PASS] Test 2: Clock-Out prompt saves ALL Team/Site Overview fields directly into Work & Payment');
    }

    // 3. Add a 2nd day Work Record for Emp 1 & verify carry-over Remaining Payment
    let secondWrId = null;
    {
      const mock = createMockReqRes({
        method: 'POST',
        url: '/api/work-records',
        body: {
          employeeId: emp1.id,
          employeeName: emp1.name,
          date: '2026-11-18',
          siteName: `TSO_Bahria_Town_${suffix}`,
          vendorName: 'Khan Hardware',
          vendorContact: '0321-9988776',
          workDescriptions: 'CCTV conduit fitting & rack mounting',
          receivedAmount: 5000,
          expenseAmount: 3500,
          materialReceived: '20 Pipes',
          materialConsumed: '15 Pipes',
          materialRemaining: '5 Pipes',
          status: 'In Progress'
        }
      });
      await apiHandler(mock.req, mock.res);
      assert.strictEqual(mock.getStatus(), 201, JSON.stringify(mock.getBody()));
      const wr = mock.getBody().record;
      assert.ok(wr && wr.id);
      secondWrId = wr.id;
      createdWorkRecordIds.push({ id: wr.id, employeeId: emp1.id });

      // Fetch Emp 1's November work records to verify running Remaining Payment:
      // Day 1: 0 + 15000 - 6500 = 8500
      // Day 2: 8500 + 5000 - 3500 = 10000
      const listMock = createMockReqRes({
        method: 'GET',
        url: '/api/work-records',
        query: { employeeId: emp1.id, month: '2026-11' }
      });
      await apiHandler(listMock.req, listMock.res);
      assert.strictEqual(listMock.getStatus(), 200);
      const list = listMock.getBody();
      assert.strictEqual(list.length, 2);
      assert.strictEqual(list[0].remainingPayment, 8500);
      assert.strictEqual(list[1].carriedOverBalance, 8500);
      assert.strictEqual(list[1].remainingPayment, 10000);
      console.log('  ✓ [PASS] Test 3: Manual Work Record + running Remaining Payment carry-over verified (8500 -> 10000)');
    }

    // 4. Update Work Record (PUT /api/work-records/:id)
    {
      const mock = createMockReqRes({
        method: 'PUT',
        url: `/api/work-records/${secondWrId}`,
        body: {
          employeeId: emp1.id,
          vendorName: 'Khan Electrical & Hardware',
          materialConsumed: '18 Pipes',
          materialRemaining: '2 Pipes',
          status: 'Completed'
        }
      });
      await apiHandler(mock.req, mock.res);
      assert.strictEqual(mock.getStatus(), 200, JSON.stringify(mock.getBody()));
      const updated = mock.getBody().record;
      assert.strictEqual(updated.vendorName, 'Khan Electrical & Hardware');
      assert.strictEqual(updated.materialConsumed, '18 Pipes');
      assert.strictEqual(updated.materialRemaining, '2 Pipes');
      assert.strictEqual(updated.status, 'Completed');
      assert.strictEqual(updated.siteName, `TSO_Bahria_Town_${suffix}`, 'Unchanged fields must be preserved on PUT');
      console.log('  ✓ [PASS] Test 4: Updating Team/Site Overview entry preserves existing fields & updates cleanly');
    }

    // 5. Add Work Record for Emp 2 on a different date & site for cross-team search verification
    {
      const mock = createMockReqRes({
        method: 'POST',
        url: '/api/work-records',
        body: {
          employeeId: emp2.id,
          employeeName: emp2.name,
          date: '2026-11-25',
          siteName: `TSO_Gulberg_Branch_${suffix}`,
          vendorName: 'Metro Cables',
          vendorContact: '0333-4455667',
          workDescriptions: 'Network patch panel & testing',
          receivedAmount: 8000,
          expenseAmount: 2000,
          materialReceived: '4 Boxes',
          materialConsumed: '2 Boxes',
          materialRemaining: '2 Boxes',
          status: 'Pending'
        }
      });
      await apiHandler(mock.req, mock.res);
      assert.strictEqual(mock.getStatus(), 201);
      createdWorkRecordIds.push({ id: mock.getBody().record.id, employeeId: emp2.id });
    }

    // 6. Search by Employee Name
    {
      const mock = createMockReqRes({
        method: 'GET',
        url: '/api/work-records',
        query: { employeeName: `TSO_Test_Bilal_${suffix}` }
      });
      await apiHandler(mock.req, mock.res);
      assert.strictEqual(mock.getStatus(), 200);
      const rows = mock.getBody();
      assert.strictEqual(rows.length, 1);
      assert.strictEqual(rows[0].employeeId, emp2.id);
      console.log('  ✓ [PASS] Test 5: Search by Employee Name works accurately');
    }

    // 7. Search by Site Name
    {
      const mock = createMockReqRes({
        method: 'GET',
        url: '/api/work-records',
        query: { siteName: `TSO_DHA_Phase6_${suffix}` }
      });
      await apiHandler(mock.req, mock.res);
      assert.strictEqual(mock.getStatus(), 200);
      const rows = mock.getBody();
      assert.strictEqual(rows.length, 1);
      assert.strictEqual(rows[0].vendorName, 'Al-Rehman Traders');
      console.log('  ✓ [PASS] Test 6: Search by Site Name works accurately');
    }

    // 8. Tenure-wise Date Range Search (startDate .. endDate)
    {
      const mock = createMockReqRes({
        method: 'GET',
        url: '/api/work-records',
        query: { startDate: '2026-11-15', endDate: '2026-11-26', search: suffix }
      });
      await apiHandler(mock.req, mock.res);
      assert.strictEqual(mock.getStatus(), 200);
      const rows = mock.getBody();
      assert.strictEqual(rows.length, 2, `Expected 2 rows in tenure 2026-11-15..2026-11-26, got ${rows.length}`);
      assert.ok(rows.every(r => r.date >= '2026-11-15' && r.date <= '2026-11-26'));
      console.log('  ✓ [PASS] Test 7: Tenure-wise date-range search works accurately');
    }

    console.log('\n=================================================================');
    console.log('  TEAM/SITE OVERVIEW SHEET SUITE: ALL 7/7 TESTS PASSED! 🚀');
    console.log('=================================================================\n');
  } catch (err) {
    console.error('\n❌ TEST FAILED:', err);
    process.exitCode = 1;
  } finally {
    // Clean up all temporary test rows from Supabase/local DB
    for (const item of createdWorkRecordIds) {
      await db.deleteWorkRecord(item.id, item.employeeId).catch(() => {});
    }
    for (const attId of createdAttendanceIds) {
      await db.deleteAttendanceRecord?.(attId).catch(() => {});
    }
    for (const empId of createdEmpIds) {
      // Hard delete test attendance & test employee rows so live roster stays 100% clean
      try {
        require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
        require('dotenv').config({ path: path.join(__dirname, '..', '.env.vercel.prod') });
        if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
          const { createClient } = require('@supabase/supabase-js');
          const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
          await sb.from('attendance').delete().eq('employeeId', empId);
          await sb.from('work_records').delete().eq('employeeId', empId);
          await sb.from('employees').delete().eq('id', empId);
        }
      } catch (e) {}
    }
    process.exit(process.exitCode || 0);
  }
})();
