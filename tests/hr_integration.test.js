const assert = require('assert');
const integration = require('../integration-client');
const { handleHrIntegrationRoute } = require('../hr-integration');

process.env.FES_INTEGRATION_ENABLED = 'true';
process.env.FES_INTEGRATION_API_KEY = 'test-hr-api-key-123456';
process.env.FES_INTEGRATION_SECRET = 'test-hr-secret-abcdef123456';

async function run() {
  console.log('\n====================================================================');
  console.log('  FES ATTENDANCE APP — HR & CROSS-APP SYNC INTEGRATION TESTS');
  console.log('====================================================================\n');

  // Test 1: Rejects unsigned request
  const unauthRes = await handleHrIntegrationRoute({
    method: 'GET',
    path: 'integration/hr/overview',
    url: '/api/integration/hr/overview?month=2026-12&date=2026-12-03',
    query: { month: '2026-12', date: '2026-12-03' },
    headers: {},
    rawBody: ''
  });
  assert.strictEqual(unauthRes.status, 401, 'Unsigned HR request should return 401');
  console.log('  ✓ [PASS] Test 1: Unsigned HR integration request rejected with 401');

  // Test 2: Valid signed GET /api/integration/hr/overview succeeds
  const overviewPath = '/api/integration/hr/overview?month=2026-12&date=2026-12-03';
  const overviewHeaders = integration.createSignedHeaders({
    method: 'GET',
    path: overviewPath,
    body: ''
  });
  const okRes = await handleHrIntegrationRoute({
    method: 'GET',
    path: 'integration/hr/overview',
    url: overviewPath,
    query: { month: '2026-12', date: '2026-12-03' },
    headers: overviewHeaders,
    rawBody: ''
  });
  assert.strictEqual(okRes.status, 200, `Expected 200, got ${okRes.status}: ${JSON.stringify(okRes.body)}`);
  assert.strictEqual(okRes.body.success, true);
  assert.ok(Array.isArray(okRes.body.employees), 'employees array must exist');
  assert.ok(Array.isArray(okRes.body.attendance), 'attendance array must exist');
  console.log(`  ✓ [PASS] Test 2: Signed HR overview returned ${okRes.body.employees.length} employees cleanly`);

  // Test 3: Rejects missing employee name on POST /api/integration/hr/employees
  const empPath = '/api/integration/hr/employees';
  const empBody = JSON.stringify({ action: 'create', name: '' });
  const empHeaders = integration.createSignedHeaders({
    method: 'POST',
    path: empPath,
    body: empBody
  });
  const badEmpRes = await handleHrIntegrationRoute({
    method: 'POST',
    path: 'integration/hr/employees',
    url: empPath,
    query: {},
    headers: empHeaders,
    rawBody: empBody
  });
  assert.strictEqual(badEmpRes.status, 400);
  console.log('  ✓ [PASS] Test 3: Signed HR employee endpoint validates required name');

  // Test 4: Valid signed GET /api/integration/hr/monthly-bundle succeeds
  const bundlePath = '/api/integration/hr/monthly-bundle?month=2026-12';
  const bundleHeaders = integration.createSignedHeaders({
    method: 'GET',
    path: bundlePath,
    body: ''
  });
  const bundleRes = await handleHrIntegrationRoute({
    method: 'GET',
    path: 'integration/hr/monthly-bundle',
    url: bundlePath,
    query: { month: '2026-12' },
    headers: bundleHeaders,
    rawBody: ''
  });
  assert.strictEqual(bundleRes.status, 200, `Expected 200, got ${bundleRes.status}`);
  assert.strictEqual(bundleRes.body.success, true);
  assert.ok(Array.isArray(bundleRes.body.attendance), 'attendance array must exist');
  assert.ok(Array.isArray(bundleRes.body.bills), 'bills array must exist');
  assert.ok(Array.isArray(bundleRes.body.workRecords), 'workRecords array must exist');
  console.log(`  ✓ [PASS] Test 4: Signed HR monthly-bundle returned ${bundleRes.body.attendance.length} attendance & ${bundleRes.body.bills.length} bills cleanly`);

  console.log('\n====================================================================');
  console.log('  HR INTEGRATION TESTS: 4 / 4 PASSED');
  console.log('====================================================================\n');
}

run().catch((err) => {
  console.error('HR Integration Test Failed:', err);
  process.exit(1);
});
