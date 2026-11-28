'use strict';
/**
 * Email Workspace & Brevo Integration Automated Test Suite
 * FUD Portal – v1.1.6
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
  console.log('  EMAIL WORKSPACE & DELIVERY SUITE — FUD PORTAL');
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
  testAssert(!!adminToken, 'Admin authenticated successfully');

  // 3. Register a Student recipient
  const studentEmail = `mail_test_${Date.now()}@fud.edu.ng`;
  const regRes = await req({ path: '/api/auth/register/student', method: 'POST' }, {
    email: studentEmail,
    password: 'Password@123',
    confirm_password: 'Password@123',
    full_name: 'Email Test Student',
    matric_no: `FUD/MAIL/${Date.now().toString().slice(-4)}`,
    department: 'Computer Science',
    faculty: 'Computing',
    level: '300',
    phone: '08012345678',
  });
  testAssert(regRes.status === 201, 'Student recipient registered (201)');

  const sLogin = await req({ path: '/api/auth/login', method: 'POST' }, { email: studentEmail, password: 'Password@123' });
  const sToken = sLogin.body?.data?.tokens?.accessToken || sLogin.body?.data?.accessToken;

  // --- SECTION 1: WORKSPACE STATS & FOLDER COUNTS ---
  console.log('\n--- SECTION 1: Workspace Stats & Folder Counts ---');
  const wsStats = await req({
    path: '/api/email/workspace/stats',
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(wsStats.status === 200 && wsStats.body?.data?.counts, 'Workspace stats returns folder counts');
  testAssert(wsStats.body?.data?.provider_status?.inbound_supported === false, 'Outbound-only architecture correctly reported with inbound notice');

  // --- SECTION 2: DRAFTS LIFECYCLE ---
  console.log('\n--- SECTION 2: Drafts Lifecycle ---');
  const draftCreate = await req({
    path: '/api/email/drafts',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    to: studentEmail,
    subject: 'Draft Email Test',
    html_body: '<p>This is an auto-saved draft body.</p>',
  });
  testAssert(draftCreate.status === 200 && draftCreate.body?.data?.draftId, 'Admin saves a new draft (200)');
  const draftId = draftCreate.body?.data?.draftId;

  // Update draft
  const draftUpdate = await req({
    path: '/api/email/drafts',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    id: draftId,
    to: studentEmail,
    subject: 'Updated Draft Subject',
    html_body: '<p>Updated content...</p>',
  });
  testAssert(draftUpdate.status === 200, 'Admin updates existing draft');

  // List drafts
  const draftsList = await req({
    path: '/api/email/messages?folder=drafts',
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(draftsList.status === 200 && draftsList.body?.data?.rows.some(d => d.id === draftId), 'Draft is visible in Drafts folder');

  // --- SECTION 3: SENDING COMPOSED EMAIL ---
  console.log('\n--- SECTION 3: Sending Composed Email & Sent/Inbox Delivery ---');
  const sendRes = await req({
    path: '/api/email/send-composed',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {
    to: studentEmail,
    subject: 'Welcome to Semester Examination — Official Notice',
    html_body: '<h2>Examination Notification</h2><p>Dear student, your CBT exam timetable is now active.</p>',
    text_body: 'Examination Notification: Dear student, your CBT exam timetable is now active.',
    draft_id: draftId,
  });
  testAssert(sendRes.status === 201 && sendRes.body?.success, 'Send composed email succeeds (201)');
  const sentMsgId = sendRes.body?.data?.id;

  // Verify Sent folder in Admin workspace
  const sentList = await req({
    path: '/api/email/messages?folder=sent',
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(sentList.status === 200 && sentList.body?.data?.rows.some(m => m.id === sentMsgId), 'Sent email appears in Admin "Sent" folder');

  // Verify Draft was cleaned up
  const draftsAfterSend = await req({
    path: '/api/email/messages?folder=drafts',
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(!draftsAfterSend.body?.data?.rows.some(d => d.id === draftId), 'Draft removed from Drafts after being sent');

  // --- SECTION 4: STAR, READ/UNREAD, TRASH, RESTORE, DELETE ---
  console.log('\n--- SECTION 4: Message State Operations ---');

  // Star message
  const starRes = await req({
    path: `/api/email/messages/${sentMsgId}/star`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { is_starred: true });
  testAssert(starRes.status === 200 && starRes.body?.data?.is_starred === true, 'Message starred successfully');

  // Mark unread
  const unreadRes = await req({
    path: `/api/email/messages/${sentMsgId}/read`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { is_read: false });
  testAssert(unreadRes.status === 200 && unreadRes.body?.data?.is_read === false, 'Message marked as unread');

  // Move to Trash
  const trashRes = await req({
    path: `/api/email/messages/${sentMsgId}/trash`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {});
  testAssert(trashRes.status === 200, 'Message moved to Trash (Soft delete)');

  // Verify in Trash folder
  const trashList = await req({
    path: '/api/email/messages?folder=trash',
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(trashList.body?.data?.rows.some(m => m.id === sentMsgId), 'Message is present in Trash folder');

  // Restore from Trash
  const restoreRes = await req({
    path: `/api/email/messages/${sentMsgId}/restore`,
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, {});
  testAssert(restoreRes.status === 200, 'Message restored from Trash');

  // Permanent Delete
  const delRes = await req({
    path: `/api/email/messages/${sentMsgId}/permanent`,
    method: 'DELETE',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(delRes.status === 200, 'Message permanently deleted');

  // --- SECTION 5: PRESERVED ADMIN QUEUE & OPS ENDPOINTS ---
  console.log('\n--- SECTION 5: Preserved Admin Email Endpoints ---');

  // Queue stats
  const qStats = await req({ path: '/api/email/stats', method: 'GET', headers: { Authorization: `Bearer ${adminToken}` } });
  testAssert(qStats.status === 200 && qStats.body?.data?.total !== undefined, 'GET /api/email/stats preserved and functional');

  // Queue list
  const qList = await req({ path: '/api/email/queue', method: 'GET', headers: { Authorization: `Bearer ${adminToken}` } });
  testAssert(qList.status === 200 && Array.isArray(qList.body?.data?.rows), 'GET /api/email/queue preserved and functional');

  // Preview template
  const previewRes = await req({ path: '/api/email/preview/welcome', method: 'GET', headers: { Authorization: `Bearer ${adminToken}` } });
  testAssert(previewRes.status === 200 && previewRes.body.includes('FUD Portal'), 'GET /api/email/preview/:type preserved and functional');

  // Verify SMTP
  const verifyRes = await req({ path: '/api/email/verify-smtp', method: 'GET', headers: { Authorization: `Bearer ${adminToken}` } });
  testAssert(verifyRes.status === 200 || verifyRes.status === 502, 'GET /api/email/verify-smtp preserved and handles verification safely');

  // --- SECTION 6: v1.1.8 SECURITY & WORKSPACE REGRESSION TESTS ---
  console.log('\n--- SECTION 6: v1.1.8 Security & Workspace Regression Tests ---');

  // 1. Draft without recipient + CC/BCC preservation
  const noRecipDraft = await req({
    path: '/api/email/drafts',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { to: '', cc: 'cc_user@fud.edu.ng', bcc: 'bcc_user@fud.edu.ng', subject: 'No Recip Draft', html_body: '<p>Body</p>' });
  const noRecipId = noRecipDraft.body?.data?.draftId;
  testAssert(noRecipDraft.status === 200 && !!noRecipId, 'Draft without recipient saved successfully');

  const noRecipGet = await req({
    path: `/api/email/messages/${noRecipId}`,
    method: 'GET',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  testAssert(
    noRecipGet.status === 200 && noRecipGet.body?.data?.cc === 'cc_user@fud.edu.ng' && noRecipGet.body?.data?.bcc === 'bcc_user@fud.edu.ng',
    'Draft preserves CC and BCC fields'
  );

  // 2. Starred folder filtering
  await req({ path: `/api/email/messages/${noRecipId}/star`, method: 'POST', headers: { Authorization: `Bearer ${adminToken}` } }, { is_starred: true });
  const starredList = await req({ path: '/api/email/messages?folder=starred', method: 'GET', headers: { Authorization: `Bearer ${adminToken}` } });
  testAssert(starredList.status === 200 && starredList.body?.data?.rows.some(m => m.id === noRecipId), 'Starred folder filtering returns starred message');

  // 3. Batch strict ID validation (reject 12abc)
  const badBatch = await req({
    path: '/api/email/messages/batch',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { ids: ['12abc'], action: 'trash' });
  testAssert(badBatch.status === 400, 'Malformed batch ID ("12abc") rejected with 400');

  // 4. Batch trash and restore preserving original_folder ('drafts')
  const batchTrash = await req({
    path: '/api/email/messages/batch',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { ids: [noRecipId], action: 'trash' });
  testAssert(batchTrash.status === 200, 'Batch trash succeeded');

  const batchRestore = await req({
    path: '/api/email/messages/batch',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { ids: [noRecipId], action: 'restore' });
  const restoredDraft = await req({ path: `/api/email/messages/${noRecipId}`, method: 'GET', headers: { Authorization: `Bearer ${adminToken}` } });
  testAssert(batchRestore.status === 200 && restoredDraft.body?.data?.folder === 'drafts', 'Batch restore preserves original_folder (drafts)');

  // 5. Attachment upload, ownership, unauth/student rejection, arbitrary path rejection, and batch permanent delete cleanup
  const fd = new FormData();
  fd.append('file', new Blob(['regression-attachment-content'], { type: 'text/plain' }), 'reg_test.txt');
  const upResp = await fetch(`${BASE_URL}/api/email/attachments`, {
    method: 'POST', headers: { Authorization: `Bearer ${adminToken}` }, body: fd,
  });
  const upJson = await upResp.json();
  const attId = upJson?.data?.id;
  testAssert(upResp.status === 201 && !!attId && upJson.data.url === `/api/email/attachments/${attId}/download`, 'Private attachment uploaded with authenticated download URL');

  const unauthAtt = await fetch(`${BASE_URL}/api/email/attachments/${attId}/download`);
  testAssert(unauthAtt.status === 401, 'Unauthenticated attachment download blocked (401)');

  const studentAtt = await fetch(`${BASE_URL}/api/email/attachments/${attId}/download`, { headers: { Authorization: `Bearer ${sToken}` } });
  testAssert(studentAtt.status === 403, 'Unauthorized student attachment download blocked (403)');

  const badPathSend = await req({
    path: '/api/email/send-composed',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { to: studentEmail, subject: 'Bad Att', text_body: 'Hi', attachments: [{ path: '/etc/passwd', filename: 'passwd' }] });
  testAssert(badPathSend.status === 400 || badPathSend.status === 403, 'Arbitrary client attachment path rejected');

  // Attach to draft & batch permanent delete
  await req({
    path: '/api/email/drafts',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { id: noRecipId, to: '', subject: 'With Att', html_body: '<p>Att</p>', attachments: [{ id: attId }] });

  const batchPermDel = await req({
    path: '/api/email/messages/batch',
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  }, { ids: [noRecipId], action: 'permanent_delete' });
  testAssert(batchPermDel.status === 200, 'Batch permanent delete succeeded');

  const afterDelAtt = await fetch(`${BASE_URL}/api/email/attachments/${attId}/download`, { headers: { Authorization: `Bearer ${adminToken}` } });
  testAssert(afterDelAtt.status === 404, 'Batch permanent delete cleaned up unreferenced attachment (404)');

  console.log('\n============================================================');
  console.log(`  EMAIL WORKSPACE & DELIVERY SUITE: ${passed} PASSED, ${failed} FAILED`);
  console.log('============================================================\n');

  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error('Fatal error during test run:', err);
  process.exit(1);
});
