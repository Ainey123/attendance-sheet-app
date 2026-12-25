const assert = require('assert');
const {
  runStatementCrossCheck,
  parsePDFText,
  parseCSVText,
} = require('../statement-crosscheck');
const integration = require('../integration-client');

async function runTests() {
  console.log('1. Testing UBL multi-line + Alfalah 2-col + Reversed 3-col PDF parsing...');
  const ublText = [
    '01-Oct-2026 ** Opening Balance 0 0 100,000.00',
    '01-Oct-2026 RAAST P2P FT TO MUHAMMAD ASJAD',
    'JAZZCASH ACCT: PK93JCMA*********-739',
    '5,000 0 95,000.00',
    '02-Oct-2026 CLIENT PAYMENT UBL DHA BRANCH',
    '0 50,000 145,000.00',
  ].join('\n');
  const ublTxs = parsePDFText(ublText);
  assert.strictEqual(ublTxs.length, 2, 'Should parse 2 UBL transactions');
  assert.strictEqual(ublTxs[0].debit, 5000);
  assert.strictEqual(ublTxs[0].credit, 0);
  assert.strictEqual(ublTxs[1].debit, 0);
  assert.strictEqual(ublTxs[1].credit, 50000);

  // Reversed 3-column (Credit | Debit | Balance) auto-corrected via running balance
  const reversedText = [
    '01-Oct-2026 Opening Balance 0 0 100,000.00',
    '02-Oct-2026 Client Deposit UBL 25,000 0 125,000.00',
    '03-Oct-2026 Transfer to Ali 0 10,000 115,000.00',
  ].join('\n');
  const revTxs = parsePDFText(reversedText);
  assert.strictEqual(revTxs.length, 2);
  assert.strictEqual(revTxs[0].credit, 25000, 'Reversed col1 deposit must map to credit');
  assert.strictEqual(revTxs[0].debit, 0);
  assert.strictEqual(revTxs[1].debit, 10000, 'Reversed col2 withdrawal must map to debit');
  assert.strictEqual(revTxs[1].credit, 0);

  // Alfalah 2-column
  const alfalahText = [
    '01-10-2026 Opening Balance 100000',
    '02-10-2026 Ac Transfer Cr FundTransfer 25000 125000',
    '03-10-2026 IBFT From FAST ENGINEERING To MUHAMMAD ASIF 2000 123000',
  ].join('\n');
  const alfTxs = parsePDFText(alfalahText);
  assert.strictEqual(alfTxs.length, 2);
  assert.strictEqual(alfTxs[0].credit, 25000);
  assert.strictEqual(alfTxs[1].debit, 2000);

  console.log('2. Testing CSV with bank title rows & BOM...');
  const csvWithPreamble = [
    '\uFEFFFAST ENGINEERING SOLUTIONS — BANK STATEMENT',
    'Account Number: 00761007345220',
    'Date,Description,Debit,Credit,Balance',
    '2026-10-05,"IBFT To MUHAMMAD ASJAD — Site DHA",5000,0,95000',
    '2026-10-05,"Combined Transfer To HAMMAD AHMED",7500,0,87500',
    '2026-10-06,"Approved Pay To ZAHEER",4200,0,83300',
    '2026-10-06,"ATM Cash Unmatched",1500,0,81800',
    '2026-10-07,"FT From UBL DHA Branch TKT 1042",0,50000,131800',
    '2026-10-08,"IBFT Meezan Mall Road Net After WHT",0,92000,223800',
    '2026-10-09,"Unknown Deposit",0,12000,235800',
  ].join('\n');
  const parsedCsv = parseCSVText(csvWithPreamble);
  assert.strictEqual(parsedCsv.length, 7, 'Should skip preamble and parse 7 CSV rows');

  console.log('3. Testing Debit (Bill Mgmt) + Credit (Complaint App Payments) settlement engine...');
  const mockBills = [
    // Two bills of Rs 5,000 on same date — narration says MUHAMMAD ASJAD, so Asjad MUST win over Ali
    {
      id: 'b-ali',
      billNumber: 'BILL-000101',
      billDate: '2026-10-05',
      employeeId: 'EMP-1',
      employeeName: 'Ali Raza',
      siteName: 'Johar Town',
      billCategory: 'SITE',
      externalTicketSerialNo: '1001',
      totalClaimedAmount: 5000,
      status: 'APPROVED',
      description: 'Cable work',
    },
    {
      id: 'b-asjad',
      billNumber: 'BILL-000102',
      billDate: '2026-10-05',
      employeeId: 'EMP-2',
      employeeName: 'Muhammad Asjad',
      siteName: 'DHA Phase 8',
      billCategory: 'SITE',
      externalTicketSerialNo: '1042',
      totalClaimedAmount: 5000,
      status: 'APPROVED',
      description: 'Generator repair',
    },
    // 2 bills combining to Rs 7,500 for Hammad Ahmed
    {
      id: 'b-ham1',
      billNumber: 'BILL-000103',
      billDate: '2026-10-05',
      employeeId: 'EMP-3',
      employeeName: 'Hammad Ahmed',
      siteName: 'Model Town',
      billCategory: 'SITE',
      totalClaimedAmount: 4500,
      status: 'VERIFIED',
    },
    {
      id: 'b-ham2',
      billNumber: 'BILL-000104',
      billDate: '2026-10-05',
      employeeId: 'EMP-3',
      employeeName: 'Hammad Ahmed',
      siteName: 'Other Expenses — Office',
      billCategory: 'OTHER_EXPENSES',
      totalClaimedAmount: 3000,
      status: 'SUBMITTED',
    },
    // Approved amount fallback (claimed 4800, approved 4200 -> matches bank debit 4200)
    {
      id: 'b-zaheer',
      billNumber: 'BILL-000105',
      billDate: '2026-10-06',
      employeeId: 'EMP-4',
      employeeName: 'Zaheer Ahmed',
      siteName: 'Gulberg',
      billCategory: 'SITE',
      totalClaimedAmount: 4800,
      totalApprovedAmount: 4200,
      status: 'APPROVED',
    },
    // Rejected bill (1500) MUST NOT match ATM Cash Unmatched (1500)
    {
      id: 'b-rej',
      billNumber: 'BILL-000106',
      billDate: '2026-10-06',
      employeeId: 'EMP-5',
      employeeName: 'Rejected User',
      siteName: 'Test Site',
      totalClaimedAmount: 1500,
      status: 'REJECTED',
    },
  ];

  const mockComplaintPayments = [
    // Two payments of Rs 50,000 on same date — narration mentions UBL DHA TKT 1042, MUST match #202
    {
      id: 201,
      date: '2026-10-07',
      amount: 50000,
      taxDeducted: 0,
      clientName: 'HBL',
      branchName: 'Cantt Branch',
      workNature: 'ELECTRICAL',
      ticketSerialNo: '999',
      ticketSubject: 'UPS Servicing',
      loggedBy: 'Batch 1',
      notes: 'Cheque received',
    },
    {
      id: 202,
      date: '2026-10-07',
      amount: 50000,
      taxDeducted: 0,
      clientName: 'UBL Bank',
      branchName: 'DHA Branch',
      workNature: 'MAINTENANCE',
      ticketSerialNo: '1042',
      ticketSubject: 'ATS Panel Repair',
      loggedBy: 'Batch 2',
      notes: '[Date: 2026-10-07] Online transfer',
    },
    // Tax deducted payment: gross 100,000, tax 8,000 -> net 92,000 matches bank credit 92,000
    {
      id: 203,
      date: '2026-10-08',
      amount: 100000,
      taxDeducted: 8000,
      netAmount: 92000,
      clientName: 'Meezan Bank',
      branchName: 'Mall Road',
      workNature: 'PROJECT',
      ticketSerialNo: '1088',
      ticketSubject: 'DB Wiring Upgrade',
      loggedBy: 'Batch 3',
      notes: 'WHT 8% deducted',
    },
  ];

  const res = await runStatementCrossCheck({
    mode: 'STATEMENT',
    fileName: 'Oct_2026_Test.csv',
    csvText: csvWithPreamble,
    dateToleranceDays: 2,
    allBills: mockBills,
    complaintPaymentsOverride: mockComplaintPayments,
  });

  // Check Debit Summary
  assert.strictEqual(res.summary.debitCount, 4);
  assert.strictEqual(res.summary.totalDebitAmount, 18200);
  assert.strictEqual(res.summary.adjustedDebitCount, 3);
  assert.strictEqual(res.summary.adjustedDebitAmount, 16700);
  assert.strictEqual(res.summary.unadjustedDebitCount, 1);
  assert.strictEqual(res.summary.unadjustedDebitAmount, 1500);
  assert.strictEqual(res.summary.adjustedBillsCount, 4, '4 bills settled across 3 bank debits');
  assert.strictEqual(res.summary.unadjustedBillsInPeriodCount, 1, 'Ali Raza bill stays unsettled');

  // Verify name affinity picked Muhammad Asjad (BILL-000102), NOT Ali Raza
  const firstDebit = res.debitResults[0];
  assert.strictEqual(firstDebit.status, 'ADJUSTED');
  assert.strictEqual(firstDebit.matchedBills[0].billNumber, 'BILL-000102');
  assert.strictEqual(firstDebit.matchedBills[0].employeeName, 'Muhammad Asjad');

  // Verify combined 2-bill match
  const secondDebit = res.debitResults[1];
  assert.strictEqual(secondDebit.status, 'ADJUSTED');
  assert.strictEqual(secondDebit.matchedBills.length, 2);

  // Verify approvedAmount fallback match
  const thirdDebit = res.debitResults[2];
  assert.strictEqual(thirdDebit.status, 'ADJUSTED');
  assert.strictEqual(thirdDebit.matchedBills[0].billNumber, 'BILL-000105');
  assert.strictEqual(thirdDebit.matchedBills[0].matchedByField, 'approvedAmount');

  // Verify REJECTED bill did NOT match
  assert.strictEqual(res.debitResults[3].status, 'NOT_ADJUSTED');

  // Check Credit Summary
  assert.strictEqual(res.summary.creditCount, 3);
  assert.strictEqual(res.summary.totalCreditAmount, 154000);
  assert.strictEqual(res.summary.adjustedCreditCount, 2);
  assert.strictEqual(res.summary.adjustedCreditAmount, 142000);
  assert.strictEqual(res.summary.unadjustedCreditCount, 1);
  assert.strictEqual(res.summary.unadjustedCreditAmount, 12000);
  assert.strictEqual(res.summary.matchedComplaintPaymentsCount, 2);
  assert.strictEqual(res.summary.unmatchedComplaintPaymentsCount, 1);

  // Verify client/ticket affinity picked UBL DHA (#202), NOT HBL (#201)
  const firstCredit = res.creditResults[0];
  assert.strictEqual(firstCredit.status, 'ADJUSTED');
  assert.strictEqual(firstCredit.matchedPayments[0].id, 202);
  assert.strictEqual(firstCredit.matchedPayments[0].ticketSerialNo, '1042');
  assert.strictEqual(firstCredit.matchedPayments[0].clientName, 'UBL Bank');

  // Verify net-of-tax matching picked Meezan Mall Road (#203)
  const secondCredit = res.creditResults[1];
  assert.strictEqual(secondCredit.status, 'ADJUSTED');
  assert.strictEqual(secondCredit.matchedPayments[0].id, 203);
  assert.strictEqual(secondCredit.matchedPayments[0].matchedByField, 'netAmount');
  assert.strictEqual(secondCredit.matchedPayments[0].taxDeducted, 8000);

  // Verify Breakdowns populated cleanly
  assert.strictEqual(res.settledBillsBreakdown.length, 4);
  assert.strictEqual(res.settledPaymentsBreakdown.length, 2);
  assert.strictEqual(res.unadjustedBills.length, 1);
  assert.strictEqual(res.unadjustedBills[0].billNumber, 'BILL-000101');
  assert.strictEqual(res.unmatchedComplaintPayments.length, 1);
  assert.strictEqual(res.unmatchedComplaintPayments[0].id, 201);

  console.log('4. Testing HMAC signing compatibility for GET /api/integration/payments...');
  const headers = integration.createSignedHeaders({
    method: 'GET',
    path: '/api/integration/payments?startDate=2026-10-01&endDate=2026-10-31',
    body: '',
    apiKey: 'test-api-key',
    secret: 'test-secret-key',
  });
  const verified = integration.verifySignedRequest({
    method: 'GET',
    path: '/api/integration/payments?endDate=2026-10-31&startDate=2026-10-01',
    headers,
    rawBody: '',
    apiKey: 'test-api-key',
    secret: 'test-secret-key',
    recordIdempotency: false,
  });
  assert.strictEqual(verified.valid, true, 'Signed GET /api/integration/payments headers must verify cleanly');

  console.log('✅ ALL STATEMENT CROSS-CHECK & SEPARATE DEBIT/CREDIT TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
