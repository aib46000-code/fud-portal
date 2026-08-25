'use strict';
/**
 * Phone Repair Services & CBT Test Suite — FUD Portal for Ahmaditech v1.1.6
 */
const http = require('http');
const assert = require('assert');

const BASE_URL = 'http://localhost:5000';

function req(options, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(options.path, BASE_URL);
    const reqOptions = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: options.method || 'GET',
      headers: options.headers || {},
    };
    if (body) {
      const data = typeof body === 'string' ? body : JSON.stringify(body);
      reqOptions.headers['Content-Type'] = 'application/json';
      reqOptions.headers['Content-Length'] = Buffer.byteLength(data);
    }
    const r = http.request(reqOptions, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body: json || data });
      });
    });
    r.on('error', reject);
    if (body) {
      r.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    r.end();
  });
}

let passed = 0;
let failed = 0;

function testAssert(condition, message) {
  if (condition) {
    console.log(`  ✅ [PASS] ${message}`);
    passed++;
  } else {
    console.error(`  ❌ [FAIL] ${message}`);
    failed++;
  }
}

async function runTests() {
  console.log('============================================================');
  console.log('  PHONE REPAIR & CBT TEST SUITE — v1.1.6');
  console.log('============================================================\n');

  // 1. Health check
  const healthRes = await req({ path: '/api/health' });
  testAssert(healthRes.status === 200 && healthRes.body?.success, 'Server is running and healthy (v1.1.6)');

  // 2. Admin Login
  const adminLogin = await req({ path: '/api/auth/admin/login', method: 'POST' }, {
    email: 'admin@fudportal.edu.ng',
    password: process.env.ADMIN_PASSWORD || 'Admin@FUD2024',
  });
  const adminToken = adminLogin.body?.data?.tokens?.accessToken || adminLogin.body?.data?.accessToken;
  testAssert(!!adminToken, 'Admin logged in successfully');

  // 3. Register & Login Student 1
  const s1Email = `rep_s1_${Date.now()}@fud.edu.ng`;
  const reg1Res = await req({ path: '/api/auth/register/student', method: 'POST' }, {
    email: s1Email,
    password: 'Password@123',
    confirm_password: 'Password@123',
    full_name: 'Repair Student One',
    matric_no: `FUD/REP/${Date.now().toString().slice(-4)}1`,
    department: 'Computer Science',
    faculty: 'Computing',
    level: '300',
    phone: '08012345678',
  });
  testAssert(reg1Res.status === 201, 'Student 1 registered successfully (201)');
  const s1Login = await req({ path: '/api/auth/login', method: 'POST' }, { email: s1Email, password: 'Password@123' });
  const s1Token = s1Login.body?.data?.tokens?.accessToken || s1Login.body?.data?.accessToken;
  testAssert(!!s1Token, 'Student 1 logged in successfully');

  // 4. Register & Login Student 2
  const s2Email = `rep_s2_${Date.now()}@fud.edu.ng`;
  const reg2Res = await req({ path: '/api/auth/register/student', method: 'POST' }, {
    email: s2Email,
    password: 'Password@123',
    confirm_password: 'Password@123',
    full_name: 'Repair Student Two',
    matric_no: `FUD/REP/${Date.now().toString().slice(-4)}2`,
    department: 'Software Engineering',
    faculty: 'Computing',
    level: '200',
    phone: '08087654321',
  });
  testAssert(reg2Res.status === 201, 'Student 2 registered successfully (201)');
  const s2Login = await req({ path: '/api/auth/login', method: 'POST' }, { email: s2Email, password: 'Password@123' });
  const s2Token = s2Login.body?.data?.tokens?.accessToken || s2Login.body?.data?.accessToken;
  testAssert(!!s2Token, 'Student 2 logged in successfully');

  // --- SECTION A: SERVICES CATALOG ---
  console.log('\n--- SECTION A: Phone Repair Services Catalog ---');

  // A1. Admin creates repair service
  const createServiceRes = await req({
    path: '/api/repairs/services',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    name: 'iPhone 13 OLED Screen Replacement',
    category: 'Screen',
    price: 25000,
    description: 'High quality OLED display replacement with 90-day warranty.',
  });
  testAssert(createServiceRes.status === 201 && createServiceRes.body?.success, 'Admin creates repair service (201)');
  const service1Id = createServiceRes.body?.data?.id;

  // A2. Non-admin blocked from creating service
  const studentCreateServiceRes = await req({
    path: '/api/repairs/services',
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {
    name: 'Unauthorized Service',
    category: 'Hardware',
    price: 5000,
  });
  testAssert(studentCreateServiceRes.status === 403, 'Non-admin blocked from creating repair service (403)');

  // A3. Invalid service payload rejected
  const invalidServiceRes = await req({
    path: '/api/repairs/services',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    name: '',
    category: '',
    price: -50,
  });
  testAssert(invalidServiceRes.status === 422, 'Invalid service payload rejected with 422');

  // A4. Student lists services
  const listServicesRes = await req({
    path: '/api/repairs/services',
    method: 'GET',
    headers: { Authorization: `Bearer ${s1Token}` },
  });
  testAssert(listServicesRes.status === 200 && Array.isArray(listServicesRes.body?.data?.rows), 'Authenticated student can list repair services');
  const serviceFound = listServicesRes.body?.data?.rows.find(s => s.id === service1Id);
  testAssert(!!serviceFound && serviceFound.price === 25000, 'Created service is listed with correct price');

  // --- SECTION B: STUDENT BOOKINGS ---
  console.log('\n--- SECTION B: Student Booking Operations ---');

  // B1. Student 1 books repair
  const bookRes = await req({
    path: '/api/repairs/book',
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {
    serviceId: service1Id,
    phone_model: 'iPhone 13 Pro (Graphite)',
    imei: '356789012345678',
    notes: 'Cracked front screen after drop. Touch still responsive.',
  });
  testAssert(bookRes.status === 201 && bookRes.body?.success, 'Student 1 books repair (201)');
  const booking1Id = bookRes.body?.data?.id;
  testAssert(bookRes.body?.data?.amount === 25000, 'Booking amount matches service fee (₦25,000)');
  testAssert(bookRes.body?.data?.status === 'pending', 'Initial booking status is "pending"');

  // B2. Booking with invalid service ID rejected
  const invalidBookRes = await req({
    path: '/api/repairs/book',
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {
    serviceId: 999999,
    phone_model: 'Samsung S21',
  });
  testAssert(invalidBookRes.status === 404, 'Booking non-existent service ID rejected with 404');

  // B3. Student 1 views own bookings
  const myBookingsRes = await req({
    path: '/api/repairs/my-bookings',
    method: 'GET',
    headers: { Authorization: `Bearer ${s1Token}` },
  });
  testAssert(myBookingsRes.status === 200 && myBookingsRes.body?.data?.rows.some(b => b.id === booking1Id), 'Student 1 sees their own booking in my-bookings');

  // B4. Student 2 cannot see Student 1\'s booking in my-bookings
  const s2BookingsRes = await req({
    path: '/api/repairs/my-bookings',
    method: 'GET',
    headers: { Authorization: `Bearer ${s2Token}` },
  });
  testAssert(s2BookingsRes.status === 200 && !s2BookingsRes.body?.data?.rows.some(b => b.id === booking1Id), 'Student 2 does NOT see Student 1\'s booking (isolated access)');

  // --- SECTION C: ADMIN OPERATIONS & STATUS LIFECYCLE ---
  console.log('\n--- SECTION C: Admin Repair Management & Status Lifecycle ---');

  // C1. Admin views all bookings
  const adminBookingsRes = await req({
    path: '/api/repairs/admin/all',
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(adminBookingsRes.status === 200 && adminBookingsRes.body?.data?.rows.some(b => b.id === booking1Id), 'Admin views all bookings including student details');

  // C2. Student blocked from admin all-bookings route
  const studentAdminAllRes = await req({
    path: '/api/repairs/admin/all',
    method: 'GET',
    headers: { Authorization: `Bearer ${s1Token}` },
  });
  testAssert(studentAdminAllRes.status === 403, 'Student blocked from /api/repairs/admin/all (403)');

  // C3. Admin updates status to "in_progress"
  const inProgressRes = await req({
    path: `/api/repairs/${booking1Id}/status`,
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { status: 'in_progress' });
  testAssert(inProgressRes.status === 200 && inProgressRes.body?.data?.status === 'in_progress', 'Admin updates status to "in_progress" (200)');
  testAssert(inProgressRes.body?.data?.completedAt === null, 'completedAt is null while in_progress');

  // C4. Admin updates status to "completed"
  const completedRes = await req({
    path: `/api/repairs/${booking1Id}/status`,
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { status: 'completed' });
  testAssert(completedRes.status === 200 && completedRes.body?.data?.status === 'completed', 'Admin updates status to "completed" (200)');
  testAssert(!!completedRes.body?.data?.completedAt, 'Server automatically assigns completedAt timestamp on completion');

  // C5. Student blocked from updating status
  const studentStatusUpdate = await req({
    path: `/api/repairs/${booking1Id}/status`,
    method: 'PUT',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, { status: 'cancelled' });
  testAssert(studentStatusUpdate.status === 403, 'Student blocked from updating repair status (403)');

  // C6. Invalid status value rejected
  const invalidStatusRes = await req({
    path: `/api/repairs/${booking1Id}/status`,
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { status: 'random_invalid_status' });
  testAssert(invalidStatusRes.status === 422, 'Invalid status value rejected with 422');

  // --- SECTION D: CBT IMMEDIATE ACCESS VERIFICATION ---
  console.log('\n--- SECTION D: CBT Immediate Access Verification ---');

  // D1. Create CBT test with future starts_at
  const futureTestRes = await req({
    path: '/api/tests',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    title: 'v1.1.4 CBT Immediate Access Verification',
    subject: 'Computer Science',
    duration_mins: 30,
    pass_mark: 50,
    starts_at: new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString(), // 10 days in future
  });
  const cbtTestId = futureTestRes.body?.data?.id;

  // Add question
  await req({
    path: `/api/tests/${cbtTestId}/questions`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    question_text: 'What is 5 x 5?',
    question_type: 'mcq',
    option_a: '20', option_b: '25', option_c: '30', option_d: '35',
    correct_answer: 'B',
    marks: 10,
  });

  // Publish test
  await req({ path: `/api/tests/${cbtTestId}/publish`, method: 'PATCH', headers: { Authorization: `Bearer ${adminToken}` } });

  // Student starts test immediately despite future starts_at
  const cStartRes = await req({
    path: `/api/tests/${cbtTestId}/start`,
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {});
  testAssert(cStartRes.status === 200 && cStartRes.body?.success, 'Student starts published CBT immediately with future starts_at');
  testAssert(cStartRes.body?.data?.remaining_secs > 0, 'CBT duration timer (30 mins) correctly active');

  // Submit test
  const qId = cStartRes.body?.data?.questions?.[0]?.id;
  const cSubmitRes = await req({
    path: `/api/tests/${cbtTestId}/submit`,
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {
    session_id: cStartRes.body?.data?.session_id,
    answers: qId ? { [qId]: 'B' } : {},
    time_spent_secs: 20,
  });
  testAssert((cSubmitRes.status === 200 || cSubmitRes.status === 201) && cSubmitRes.body?.success, 'Student CBT submission completed successfully (201/200)');
  testAssert(cSubmitRes.body?.data?.score === 10, 'Student CBT score calculated accurately (10/10)');

  // D2. Unpublished test CANNOT be started
  const unpubTestRes = await req({
    path: '/api/tests',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    title: 'Unpublished CBT Test',
    subject: 'Computer Science',
    duration_mins: 30,
  });
  const unpubTestId = unpubTestRes.body?.data?.id;
  await req({
    path: `/api/tests/${unpubTestId}/questions`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    question_text: 'Is this draft?',
    question_type: 'mcq',
    option_a: 'Yes', option_b: 'No', option_c: 'Maybe', option_d: 'None',
    correct_answer: 'A',
    marks: 10,
  });
  const unpubStartRes = await req({
    path: `/api/tests/${unpubTestId}/start`,
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {});
  testAssert(unpubStartRes.status === 403, 'Unpublished exam CANNOT be started by student (403)');
  await req({ path: `/api/tests/${unpubTestId}`, method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });

  // D3. Inactive test CANNOT be started
  const inactTestRes = await req({
    path: '/api/tests',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    title: 'Inactive CBT Test',
    subject: 'Computer Science',
    duration_mins: 30,
  });
  const inactTestId = inactTestRes.body?.data?.id;
  await req({
    path: `/api/tests/${inactTestId}/questions`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    question_text: 'Is this inactive?',
    question_type: 'mcq',
    option_a: 'Yes', option_b: 'No', option_c: 'Maybe', option_d: 'None',
    correct_answer: 'A',
    marks: 10,
  });
  await req({ path: `/api/tests/${inactTestId}/publish`, method: 'PATCH', headers: { Authorization: `Bearer ${adminToken}` } });
  await req({ path: `/api/tests/${inactTestId}/unpublish`, method: 'PATCH', headers: { Authorization: `Bearer ${adminToken}` } });
  const inactStartRes = await req({
    path: `/api/tests/${inactTestId}/start`,
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {});
  testAssert(inactStartRes.status === 403, 'Inactive exam CANNOT be started by student (403)');
  await req({ path: `/api/tests/${inactTestId}`, method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });

  // D4. Test with past starts_at & past ends_at can still be started
  const pastTestRes = await req({
    path: '/api/tests',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    title: 'Past Dates CBT Test',
    subject: 'Computer Science',
    duration_mins: 20,
    starts_at: new Date(Date.now() - 20 * 24 * 3600 * 1000).toISOString(),
    ends_at: new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString(),
  });
  const pastTestId = pastTestRes.body?.data?.id;
  await req({
    path: `/api/tests/${pastTestId}/questions`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    question_text: 'Past date question?',
    question_type: 'mcq',
    option_a: 'A', option_b: 'B', option_c: 'C', option_d: 'D',
    correct_answer: 'A',
    marks: 10,
  });
  await req({ path: `/api/tests/${pastTestId}/publish`, method: 'PATCH', headers: { Authorization: `Bearer ${adminToken}` } });
  const pastStartRes = await req({
    path: `/api/tests/${pastTestId}/start`,
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {});
  testAssert(pastStartRes.status === 200 && pastStartRes.body?.success, 'Published CBT with past starts_at and ends_at starts immediately (no time gating)');
  await req({ path: `/api/tests/${pastTestId}`, method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });

  // D5. Test with early_access_mins and late_entry_mins does not block start
  const windowTestRes = await req({
    path: '/api/tests',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    title: 'Window CBT Test',
    subject: 'Computer Science',
    duration_mins: 25,
    early_access_mins: 15,
    late_entry_mins: 5,
  });
  const windowTestId = windowTestRes.body?.data?.id;
  await req({
    path: `/api/tests/${windowTestId}/questions`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    question_text: 'Window test question?',
    question_type: 'mcq',
    option_a: 'A', option_b: 'B', option_c: 'C', option_d: 'D',
    correct_answer: 'A',
    marks: 10,
  });
  await req({ path: `/api/tests/${windowTestId}/publish`, method: 'PATCH', headers: { Authorization: `Bearer ${adminToken}` } });
  const windowStartRes = await req({
    path: `/api/tests/${windowTestId}/start`,
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {});
  testAssert(windowStartRes.status === 200 && windowStartRes.body?.success, 'Published CBT with early_access_mins and late_entry_mins starts immediately');
  await req({ path: `/api/tests/${windowTestId}`, method: 'DELETE', headers: { Authorization: `Bearer ${adminToken}` } });

  // --- SECTION E: Frontend Navigation & Dashboard Visibility ---
  console.log('\n--- SECTION E: Frontend Navigation & Dashboard Visibility ---');
  const fs = require('fs');
  const path = require('path');
  const dashHtml = fs.readFileSync(path.join(__dirname, 'frontend', 'dashboard.html'), 'utf8');
  testAssert(dashHtml.includes('repair-services.html'), 'Dashboard contains link to repair-services.html');
  testAssert(dashHtml.includes('my-repairs.html'), 'Dashboard contains link to my-repairs.html');
  testAssert(dashHtml.includes('id="student-portal-grid"') && dashHtml.includes('id="admin-portal-grid"'), 'Dashboard contains both student and admin portal grids');

  const testsHtml = fs.readFileSync(path.join(__dirname, 'frontend', 'tests.html'), 'utf8');
  testAssert(!testsHtml.includes('id="t-starts"') && !testsHtml.includes('id="t-ends"') && !testsHtml.includes('id="t-early-access"') && !testsHtml.includes('id="t-late-entry"'), 'Create/Edit Test form in tests.html has NO starts_at, ends_at, early_access, or late_entry fields');

  const repairServHtml = fs.readFileSync(path.join(__dirname, 'frontend', 'repair-services.html'), 'utf8');
  testAssert(repairServHtml.includes('services-grid') && repairServHtml.includes('openBookingModal'), 'repair-services.html has service grid and booking modal');

  const myRepairsHtml = fs.readFileSync(path.join(__dirname, 'frontend', 'my-repairs.html'), 'utf8');
  testAssert(myRepairsHtml.includes('bookings-tbody') && myRepairsHtml.includes('openStatusModal'), 'my-repairs.html has repairs table and status modal');

  console.log('\n============================================================');
  console.log(`  PHONE REPAIR & CBT TEST SUITE: ${passed} PASSED, ${failed} FAILED`);
  console.log('============================================================\n');

  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error('Fatal error during test run:', err);
  process.exit(1);
});
