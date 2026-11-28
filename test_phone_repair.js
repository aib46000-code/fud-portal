'use strict';
/**
 * Phone Repair + AI Troubleshooter & CBT Test Suite — FUD Portal for Ahmaditech
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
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
  console.log('  PHONE REPAIR + AI TROUBLESHOOTER & CBT TEST SUITE');
  console.log('============================================================\n');

  // 1. Health check
  const healthRes = await req({ path: '/api/health' });
  testAssert(healthRes.status === 200 && healthRes.body?.success, 'Server is running and healthy');

  // 2. Admin Login
  const adminLogin = await req({ path: '/api/auth/admin/login', method: 'POST' }, {
    email: 'admin@fudportal.edu.ng',
    password: process.env.ADMIN_PASSWORD || 'Admin@FUD2024',
  });
  const adminToken = adminLogin.body?.data?.tokens?.accessToken || adminLogin.body?.data?.accessToken;
  testAssert(!!adminToken, 'Admin logged in successfully');

  // 3. Register & Login Student 1
  const s1Email = `rep_ai_s1_${Date.now()}@fud.edu.ng`;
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
  const s2Email = `rep_ai_s2_${Date.now()}@fud.edu.ng`;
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

  // --- SECTION A: SERVICES CATALOG & DEFAULT SEEDING ---
  console.log('\n--- SECTION A: Phone Repair Services Catalog & Seeding ---');

  // A1. Default services present in catalog
  const listServicesRes = await req({
    path: '/api/repairs/services',
    method: 'GET',
    headers: { Authorization: `Bearer ${s1Token}` },
  });
  testAssert(listServicesRes.status === 200 && Array.isArray(listServicesRes.body?.data?.rows), 'Authenticated student can list repair services');
  testAssert((listServicesRes.body?.data?.rows?.length || 0) >= 9, 'Default seeded services catalog contains >= 9 services');

  const hasScreenServ = listServicesRes.body?.data?.rows.some(s => s.category === 'Screen' || s.name.includes('Screen'));
  const hasBatteryServ = listServicesRes.body?.data?.rows.some(s => s.category === 'Battery' || s.name.includes('Battery'));
  const hasDiagServ = listServicesRes.body?.data?.rows.some(s => s.category === 'Diagnostics' || s.name.includes('Diagnosis'));
  testAssert(hasScreenServ && hasBatteryServ && hasDiagServ, 'Catalog contains essential categories: Screen, Battery, and Diagnostics');

  // A2. Admin creates custom repair service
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

  // A3. Non-admin blocked from creating service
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

  // A4. Invalid service payload rejected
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

  // --- SECTION B: AI TROUBLESHOOTER ENDPOINT & DIAGNOSTICS ---
  console.log('\n--- SECTION B: AI Troubleshooter & Safety Rules ---');

  // B1. Unauthenticated request rejected
  const unauthAiRes = await req({
    path: '/api/repairs/ai-troubleshoot',
    method: 'POST',
  }, {
    problem_type: 'Screen',
    phone_model: 'iPhone 13',
    description: 'Screen is cracked',
  });
  testAssert(unauthAiRes.status === 401, 'Unauthenticated AI troubleshoot request rejected with 401');

  // B2. Missing required fields rejected
  const invalidAiRes = await req({
    path: '/api/repairs/ai-troubleshoot',
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {
    problem_type: '',
    phone_model: '',
    description: '',
  });
  testAssert(invalidAiRes.status === 422, 'Missing required AI fields rejected with 422');

  // B3. Screen troubleshoot analysis
  const screenAiRes = await req({
    path: '/api/repairs/ai-troubleshoot',
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {
    problem_type: 'Screen',
    phone_model: 'Samsung Galaxy S22',
    imei: '356789012345678',
    description: 'Screen has flickering green lines after being dropped on tiled floor.',
    incident: 'Dropped / Physical impact',
  });
  testAssert(screenAiRes.status === 200 && screenAiRes.body?.success, 'AI Troubleshooter returns 200 for screen diagnosis');
  const screenAssessment = screenAiRes.body?.data?.assessment;
  testAssert(typeof screenAssessment?.summary === 'string' && screenAssessment.summary.length > 0, 'Assessment contains summary string');
  testAssert(Array.isArray(screenAssessment?.possible_causes) && screenAssessment.possible_causes.length > 0, 'Assessment contains possible_causes array');
  testAssert(Array.isArray(screenAssessment?.safe_checks) && screenAssessment.safe_checks.length > 0, 'Assessment contains safe_checks array');
  testAssert(typeof screenAssessment?.recommended_action === 'string', 'Assessment contains recommended_action');
  testAssert(['low', 'normal', 'high', 'safety_warning'].includes(screenAssessment?.urgency), 'Assessment urgency is a valid urgency level');

  // B4. Safety Hazard Detection (Swollen Battery & Smoking)
  const hazardAiRes = await req({
    path: '/api/repairs/ai-troubleshoot',
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {
    problem_type: 'Battery',
    phone_model: 'Redmi Note 10',
    description: 'Back cover is bulging and pushing open, device is extremely hot with light smoke and chemical smell.',
    incident: 'Overheating / Battery issue',
  });
  testAssert(hazardAiRes.status === 200, 'Hazardous symptom analysis returns 200');
  const hazardAssessment = hazardAiRes.body?.data?.assessment;
  testAssert(hazardAssessment?.urgency === 'safety_warning', 'Severe hazard triggers "safety_warning" urgency');
  testAssert(hazardAssessment?.safe_checks?.some(c => c.toLowerCase().includes('disconnect') || c.toLowerCase().includes('power off')), 'Safety checks advise immediate disconnection / power off');

  // --- SECTION C: STUDENT BOOKINGS (WITH & WITHOUT AI) ---
  console.log('\n--- SECTION C: Student Bookings with AI Integration ---');

  // C1. Student 1 books repair WITH AI assessment attached
  const bookWithAiRes = await req({
    path: '/api/repairs/book',
    method: 'POST',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, {
    serviceId: service1Id,
    phone_model: 'Samsung Galaxy S22',
    imei: '356789012345678',
    notes: 'Screen has flickering green lines after being dropped on tiled floor.',
    problem_type: 'Screen',
    incident: 'Dropped / Physical impact',
    ai_assessment: screenAssessment.summary,
    ai_possible_causes: screenAssessment.possible_causes,
    ai_recommended_action: screenAssessment.recommended_action,
    ai_urgency: screenAssessment.urgency,
  });
  testAssert(bookWithAiRes.status === 201 && bookWithAiRes.body?.success, 'Student 1 books repair with AI assessment attached (201)');
  const booking1Id = bookWithAiRes.body?.data?.id;
  testAssert(bookWithAiRes.body?.data?.amount === 25000, 'Booking amount matches service fee (₦25,000)');
  testAssert(bookWithAiRes.body?.data?.ai_assessment === screenAssessment.summary, 'AI assessment text preserved in booking');
  testAssert(bookWithAiRes.body?.data?.ai_urgency === screenAssessment.urgency, 'AI urgency preserved in booking');
  testAssert(bookWithAiRes.body?.data?.status === 'pending', 'Initial booking status is "pending"');

  // C2. Student 2 books repair WITHOUT AI assessment (Direct standard booking)
  const bookWithoutAiRes = await req({
    path: '/api/repairs/book',
    method: 'POST',
    headers: { Authorization: `Bearer ${s2Token}` },
  }, {
    serviceId: service1Id,
    phone_model: 'iPhone 11',
    imei: '123456789012345',
    notes: 'Simple battery replacement request without running AI troubleshooter.',
  });
  testAssert(bookWithoutAiRes.status === 201 && bookWithoutAiRes.body?.success, 'Student 2 books direct repair without AI assessment (201)');
  const booking2Id = bookWithoutAiRes.body?.data?.id;

  // C3. Student 1 views own bookings and verifies AI data
  const myBookingsRes = await req({
    path: '/api/repairs/my-bookings',
    method: 'GET',
    headers: { Authorization: `Bearer ${s1Token}` },
  });
  testAssert(myBookingsRes.status === 200, 'Student 1 retrieves my-bookings (200)');
  const foundBooking1 = myBookingsRes.body?.data?.rows.find(b => b.id === booking1Id);
  testAssert(!!foundBooking1 && foundBooking1.phone_model === 'Samsung Galaxy S22', 'Student 1 sees their AI-backed booking');
  testAssert(foundBooking1?.ai_assessment === screenAssessment.summary, 'AI assessment details returned in my-bookings');

  // C4. Student 2 cannot see Student 1's booking (isolated access)
  const s2BookingsRes = await req({
    path: '/api/repairs/my-bookings',
    method: 'GET',
    headers: { Authorization: `Bearer ${s2Token}` },
  });
  testAssert(s2BookingsRes.status === 200 && !s2BookingsRes.body?.data?.rows.some(b => b.id === booking1Id), 'Student 2 does NOT see Student 1\'s booking (isolated access)');

  // --- SECTION D: ADMIN OPERATIONS & STATUS LIFECYCLE ---
  console.log('\n--- SECTION D: Admin Repair Management & Status Lifecycle ---');

  // D1. Admin views all bookings including AI assessment and customer details
  const adminBookingsRes = await req({
    path: '/api/repairs/admin/all',
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(adminBookingsRes.status === 200 && adminBookingsRes.body?.data?.rows.some(b => b.id === booking1Id), 'Admin views all bookings including student & AI details');
  const adminFoundBooking1 = adminBookingsRes.body?.data?.rows.find(b => b.id === booking1Id);
  testAssert(!!adminFoundBooking1?.student_name && !!adminFoundBooking1?.ai_assessment, 'Admin booking record contains customer matric/name and AI assessment');

  // D2. Student blocked from admin all-bookings route
  const studentAdminAllRes = await req({
    path: '/api/repairs/admin/all',
    method: 'GET',
    headers: { Authorization: `Bearer ${s1Token}` },
  });
  testAssert(studentAdminAllRes.status === 403, 'Student blocked from /api/repairs/admin/all (403)');

  // D3. Admin updates status to "in_progress"
  const inProgressRes = await req({
    path: `/api/repairs/${booking1Id}/status`,
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { status: 'in_progress' });
  testAssert(inProgressRes.status === 200 && inProgressRes.body?.data?.status === 'in_progress', 'Admin updates status to "in_progress" (200)');
  testAssert(inProgressRes.body?.data?.completedAt === null, 'completedAt is null while in_progress');

  // D4. Admin updates status to "completed"
  const completedRes = await req({
    path: `/api/repairs/${booking1Id}/status`,
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { status: 'completed' });
  testAssert(completedRes.status === 200 && completedRes.body?.data?.status === 'completed', 'Admin updates status to "completed" (200)');
  testAssert(!!completedRes.body?.data?.completedAt, 'Server automatically assigns completedAt timestamp on completion');

  // D5. Student blocked from updating status
  const studentStatusUpdate = await req({
    path: `/api/repairs/${booking1Id}/status`,
    method: 'PUT',
    headers: { Authorization: `Bearer ${s1Token}` },
  }, { status: 'cancelled' });
  testAssert(studentStatusUpdate.status === 403, 'Student blocked from updating repair status (403)');

  // D6. Invalid status value rejected
  const invalidStatusRes = await req({
    path: `/api/repairs/${booking1Id}/status`,
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { status: 'random_invalid_status' });
  testAssert(invalidStatusRes.status === 422, 'Invalid status value rejected with 422');

  // --- SECTION E: CBT IMMEDIATE ACCESS VERIFICATION ---
  console.log('\n--- SECTION E: CBT Immediate Access Verification ---');

  // E1. Create CBT test with future starts_at
  const futureTestRes = await req({
    path: '/api/tests',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    title: 'v1.1.7 CBT Immediate Access Verification',
    subject: 'Computer Science',
    duration_mins: 30,
    pass_mark: 50,
    starts_at: new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString(),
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

  // E2. Unpublished test CANNOT be started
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

  // E3. Inactive test CANNOT be started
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

  // --- SECTION F: Frontend Navigation & Security Checks ---
  console.log('\n--- SECTION F: Frontend Architecture & Security Verification ---');
  const dashHtml = fs.readFileSync(path.join(__dirname, 'frontend', 'dashboard.html'), 'utf8');
  testAssert(dashHtml.includes('repair-services.html'), 'Dashboard contains link to repair-services.html');
  testAssert(dashHtml.includes('my-repairs.html'), 'Dashboard contains link to my-repairs.html');

  const testsHtml = fs.readFileSync(path.join(__dirname, 'frontend', 'tests.html'), 'utf8');
  testAssert(!testsHtml.includes('id="t-starts"') && !testsHtml.includes('id="t-ends"'), 'tests.html has NO scheduling input fields');

  const repairServHtml = fs.readFileSync(path.join(__dirname, 'frontend', 'repair-services.html'), 'utf8');
  testAssert(repairServHtml.includes('btn-ai-analyze') && repairServHtml.includes('aiTroubleshootRepair'), 'repair-services.html includes AI Troubleshooter controls');
  testAssert(!repairServHtml.includes('AI_API_KEY') && !repairServHtml.includes('process.env'), 'repair-services.html does not expose backend environment variables or API keys');

  const myRepairsHtml = fs.readFileSync(path.join(__dirname, 'frontend', 'my-repairs.html'), 'utf8');
  testAssert(myRepairsHtml.includes('modal-details') && myRepairsHtml.includes('AI Preliminary Assessment'), 'my-repairs.html includes booking details modal with AI assessment display');
  testAssert(!myRepairsHtml.includes('AI_API_KEY'), 'my-repairs.html does not expose API keys');

  const apiJs = fs.readFileSync(path.join(__dirname, 'frontend', 'js', 'api.js'), 'utf8');
  testAssert(apiJs.includes('aiTroubleshootRepair'), 'api.js exports aiTroubleshootRepair method');
  testAssert(!apiJs.includes('AI_API_KEY'), 'api.js does not expose AI_API_KEY');

  console.log('\n============================================================');
  console.log(`  PHONE REPAIR & CBT TEST SUITE: ${passed} PASSED, ${failed} FAILED`);
  console.log('============================================================\n');

  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error('Fatal error during test run:', err);
  process.exit(1);
});
