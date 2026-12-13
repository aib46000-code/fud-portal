'use strict';
/**
 * Email Controller – FUD Portal
 * Bulk send, queue management, retry, preview templates,
 * and Email Workspace (inbox/sent/drafts/trash/attachments).
 *
 * SECURITY FIXES (v1.1.8):
 *  - sendComposed: Never reads files from client-supplied paths.
 *                  Attachments accepted only as server-managed upload IDs (url field).
 *  - uploadAttachment: Does NOT return server filesystem path or base64 to frontend.
 *                      Returns only safe metadata (filename, size, mimetype, url, uploadId).
 *  - batchAction: Validates action against allowlist before passing to model.
 *  - All existing legacy queue / bulk endpoints preserved unchanged.
 */
const EmailQueue   = require('../models/EmailQueue');
const EmailMessage = require('../models/EmailMessage');
const emailService = require('../services/emailService');
const { all: dbAll, run: dbRun, get: dbGet } = require('../database/db');
const { logActivity } = require('../database/db');
const R    = require('../utils/response');
const path = require('path');
const fs   = require('fs');
const { v4: uuidv4 } = require('uuid');
const { EMAIL_UPLOAD_DIR, enforceSizeLimit, checkMagicBytes } = require('../middleware/uploadMiddleware');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Validate & normalize comma-separated email addresses. Returns { ok, value, invalid }. */
function normalizeEmailList(raw) {
  if (!raw || !String(raw).trim()) return { ok: true, value: null };
  const parts = String(raw).split(',').map(s => s.trim()).filter(Boolean);
  for (const addr of parts) {
    if (!EMAIL_RE.test(addr)) return { ok: false, invalid: addr };
  }
  return { ok: true, value: parts.join(', ') };
}

/** Resolve a relative attachment path strictly inside EMAIL_UPLOAD_DIR (rejects traversal & symlinks). */
function resolveSafeEmailAttachmentPath(relPath) {
  if (!relPath || typeof relPath !== 'string') return null;
  const rootReal = fs.existsSync(EMAIL_UPLOAD_DIR) ? fs.realpathSync(EMAIL_UPLOAD_DIR) : path.resolve(EMAIL_UPLOAD_DIR);
  const candidate = path.resolve(rootReal, relPath);
  if (!candidate.startsWith(rootReal + path.sep)) return null;
  if (fs.existsSync(candidate)) {
    const realTarget = fs.realpathSync(candidate);
    if (!realTarget.startsWith(rootReal + path.sep)) return null;
    return realTarget;
  }
  return candidate;
}

// ── GET /api/email/verify-smtp ────────────────────────────────────────────────
exports.verifySMTP = async (req, res, next) => {
  try {
    const result = await emailService.verifyTransporter();
    if (result.ok) return R.success(res, result, 'Email connection verified successfully');
    return R.error(res, `Email provider verification failed: ${result.error}`, 502);
  } catch (err) { next(err); }
};

// ── POST /api/email/send-test ─────────────────────────────────────────────────
exports.sendTest = async (req, res, next) => {
  try {
    const { to } = req.body;
    if (!to) return R.error(res, '"to" email address is required', 400);

    const templates = require('../services/emailTemplates');
    const html = templates.announcementEmail({
      recipient_name: to.split('@')[0],
      subject_line:   'Test Email — FUD Portal',
      message_html:   '<p>This is a <strong>test email</strong> from FUD Portal to verify your email configuration is working correctly.</p><p>If you received this, your email system is <strong style="color:#22c55e">working correctly</strong>! ✅</p>',
      cta_text:       'Go to Admin Panel',
      cta_url:        (process.env.FRONTEND_URL || '') + '/admin.html',
      category:       'info',
    });

    let result;
    try {
      result = await emailService.sendMail({
        to,
        subject: '[TEST] FUD Portal Email Delivery Test',
        html,
        text: 'This is a test email from FUD Portal.',
      });
    } catch (sendErr) {
      return R.error(res, `Test email delivery failed: ${sendErr.message}`, 502);
    }

    await logActivity({
      userId: req.user.id, action: 'SEND_TEST_EMAIL', entityType: 'email',
      description: `Test email sent to ${to}`, ipAddress: req.ip,
    });

    return R.success(res, { to, messageId: result.messageId, previewUrl: result.previewUrl || null },
      `Test email sent successfully to ${to}`);
  } catch (err) { next(err); }
};

// ── GET /api/email/stats ──────────────────────────────────────────────────────
exports.stats = async (req, res, next) => {
  try {
    const stats    = await EmailQueue.stats();
    const provider = String(process.env.EMAIL_PROVIDER || 'smtp').toLowerCase().trim();

    if (provider === 'brevo') {
      stats.smtp_live     = !!process.env.BREVO_API_KEY;
      stats.smtp_provider = 'brevo';
      stats.smtp_user     = stats.smtp_live ? 'Brevo API' : null;
    } else if (provider === 'resend') {
      stats.smtp_live     = !!process.env.RESEND_API_KEY;
      stats.smtp_provider = 'resend';
      stats.smtp_user     = stats.smtp_live ? 'Resend API' : null;
    } else if (provider === 'mailgun') {
      stats.smtp_live     = !!(process.env.MAILGUN_API_KEY && process.env.MAILGUN_DOMAIN);
      stats.smtp_provider = 'mailgun';
      stats.smtp_user     = stats.smtp_live ? `Mailgun (${process.env.MAILGUN_DOMAIN})` : null;
    } else {
      stats.smtp_live     = !!(process.env.EMAIL_USER && process.env.EMAIL_PASS);
      stats.smtp_provider = 'smtp';
      stats.smtp_user     = stats.smtp_live ? process.env.EMAIL_USER : null;
    }

    return R.success(res, stats, 'Email queue stats');
  } catch (err) { next(err); }
};

// ── GET /api/email/queue ──────────────────────────────────────────────────────
exports.listQueue = async (req, res, next) => {
  try {
    const { page = 1, limit = 50, status, type, search } = req.query;
    const result = await EmailQueue.list({ page: +page, limit: +limit, status, type, search });
    return R.paginated(res, result, 'Email queue');
  } catch (err) { next(err); }
};

// ── GET /api/email/queue/:id ──────────────────────────────────────────────────
exports.getJob = async (req, res, next) => {
  try {
    const job = await EmailQueue.findById(+req.params.id);
    if (!job) return R.notFound(res, 'Email job not found');
    return R.success(res, job);
  } catch (err) { next(err); }
};

// ── POST /api/email/send ──────────────────────────────────────────────────────
exports.sendBulk = async (req, res, next) => {
  try {
    const { subject, message_html, cta_text, cta_url, category = 'announcement',
            target = 'all', user_ids = [], schedule_at = null } = req.body;

    if (!subject || !message_html)
      return R.error(res, 'subject and message_html are required', 400);

    let recipients = [];
    if (target === 'all') {
      const rows = await dbAll(`
        SELECT u.email AS email_to, COALESCE(s.full_name, a.full_name, u.email) AS full_name
        FROM   users u
        LEFT JOIN students s ON s.user_id = u.id
        LEFT JOIN admins   a ON a.user_id = u.id
        WHERE  u.is_active = 1`, []);
      recipients = rows.map(r => ({ to: r.email_to, full_name: r.full_name }));
    } else if (target === 'students') {
      const rows = await dbAll(`
        SELECT u.email AS email_to, s.full_name
        FROM   users u JOIN students s ON s.user_id = u.id
        WHERE  u.is_active = 1 AND u.role = 'student'`, []);
      recipients = rows.map(r => ({ to: r.email_to, full_name: r.full_name }));
    } else if (target === 'admins') {
      const rows = await dbAll(`
        SELECT u.email AS email_to, a.full_name
        FROM   users u JOIN admins a ON a.user_id = u.id
        WHERE  u.is_active = 1`, []);
      recipients = rows.map(r => ({ to: r.email_to, full_name: r.full_name }));
    } else if (target === 'custom') {
      if (req.body.custom_emails && req.body.custom_emails.length) {
        recipients = req.body.custom_emails.map(e => ({ to: e, full_name: e.split('@')[0] }));
      } else if (user_ids && user_ids.length) {
        const ph   = user_ids.map(() => '?').join(',');
        const rows = await dbAll(`
          SELECT u.email AS email_to, COALESCE(s.full_name, a.full_name, u.email) AS full_name
          FROM   users u
          LEFT JOIN students s ON s.user_id = u.id
          LEFT JOIN admins   a ON a.user_id = u.id
          WHERE  u.id IN (${ph}) AND u.is_active = 1`, user_ids);
        recipients = rows.map(r => ({ to: r.email_to, full_name: r.full_name }));
      }
    }

    if (!recipients.length)
      return R.error(res, 'No active recipients found for the selected target', 400);

    const ids = await emailService.sendBulkEmail({ recipients, subject, message_html, cta_text, cta_url, category });

    await logActivity({
      userId: req.user.id, action: 'SEND_BULK_EMAIL', entityType: 'email',
      description: `Bulk email to ${ids.length} recipients: "${subject}"`, ipAddress: req.ip,
    });

    return R.created(res, { queued: ids.length, subject, target }, `${ids.length} email(s) queued for delivery`);
  } catch (err) { next(err); }
};

// ── POST /api/email/send-one ──────────────────────────────────────────────────
exports.sendOne = async (req, res, next) => {
  try {
    const { to, subject, message_html, cta_text, cta_url } = req.body;
    if (!to || !subject || !message_html)
      return R.error(res, 'to, subject and message_html are required', 400);

    const id = await emailService.sendBulkEmail({
      recipients:   [{ to, full_name: to.split('@')[0] }],
      subject, message_html, cta_text, cta_url, category: 'general',
    });

    return R.created(res, { id: id[0], to, subject }, 'Email queued');
  } catch (err) { next(err); }
};

// ── POST /api/email/retry/:id ─────────────────────────────────────────────────
exports.retryOne = async (req, res, next) => {
  try {
    const job = await EmailQueue.findById(+req.params.id);
    if (!job) return R.notFound(res, 'Email job not found');
    await EmailQueue.retryOne(+req.params.id);
    return R.success(res, {}, 'Email re-queued for delivery');
  } catch (err) { next(err); }
};

// ── POST /api/email/retry-all ─────────────────────────────────────────────────
exports.retryAll = async (req, res, next) => {
  try {
    const count = await EmailQueue.retryAllFailed();
    await logActivity({
      userId: req.user.id, action: 'RETRY_ALL_EMAILS', entityType: 'email',
      description: `Retrying ${count} failed emails`, ipAddress: req.ip,
    });
    return R.success(res, { retried: count }, `${count} email(s) re-queued`);
  } catch (err) { next(err); }
};

// ── DELETE /api/email/purge ───────────────────────────────────────────────────
exports.purgeSent = async (req, res, next) => {
  try {
    const days   = parseInt(req.query.days || '30', 10);
    const purged = await EmailQueue.purgeSent(days);
    return R.success(res, { purged }, `${purged} old email record(s) removed`);
  } catch (err) { next(err); }
};

// ── GET /api/email/preview/:type ─────────────────────────────────────────────
exports.previewTemplate = async (req, res, next) => {
  try {
    const templates = require('../services/emailTemplates');
    const now = new Date().toISOString();

    const previews = {
      welcome: templates.welcomeEmail({
        full_name: 'Ahmad Musa', email: 'ahmad@fud.edu.ng',
        matric_no: 'FUD/CS/2023/001', role: 'student',
        loginUrl: 'http://localhost:5000/index.html',
      }),
      password_reset: templates.passwordResetEmail({
        full_name: 'Ahmad Musa',
        resetUrl: 'http://localhost:5000/reset-password?token=abc123',
        expiresInMinutes: 60,
      }),
      exam: templates.examNotificationEmail({
        full_name: 'Ahmad Musa', test_title: 'Data Structures Mid-Semester',
        subject: 'CSC', course_code: 'CSC 302', duration_mins: 90,
        pass_mark: 50, total_marks: 100, starts_at: now,
        ends_at: new Date(Date.now() + 3 * 24 * 3600000).toISOString(),
        instructions: 'Read all questions carefully.',
        portalUrl: 'http://localhost:5000/tests.html',
      }),
      result: templates.resultEmail({
        full_name: 'Ahmad Musa', test_title: 'Data Structures Mid-Semester',
        subject: 'CSC', score: 78, total_marks: 100, percentage: 78,
        grade: 'B', passed: true, pass_mark: 50,
        time_spent_secs: 3240, attempt_number: 1,
        reviewUrl: 'http://localhost:5000/tests.html?view=my-results',
      }),
      announcement: templates.announcementEmail({
        recipient_name: 'Ahmad Musa',
        subject_line: 'Semester Exam Schedule Released',
        message_html: '<p>The <strong>2024/2025</strong> CBT examination timetable has been published.</p>',
        cta_text: 'View Schedule', cta_url: 'http://localhost:5000/tests.html', category: 'announcement',
      }),
      password_changed: templates.passwordChangedEmail({
        full_name: 'Ahmad Musa', changed_at: now, ip_address: '197.210.0.1',
      }),
      result_fail: templates.resultFailEmail({
        full_name: 'Ahmad Musa', test_title: 'Data Structures Mid-Semester',
        subject: 'CSC', score: 32, total_marks: 100, percentage: 32,
        grade: 'F', pass_mark: 50,
        time_spent_secs: 1800, attempt_number: 1,
        reviewUrl: 'http://localhost:5000/tests.html?view=my-results',
      }),
    };

    const type = req.params.type;
    if (!previews[type])
      return res.status(404).json({ success: false, message: `Template "${type}" not found. Available: ${Object.keys(previews).join(', ')}` });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(previews[type]);
  } catch (err) { next(err); }
};

// ── POST /api/email/process-queue ────────────────────────────────────────────
exports.processQueue = async (req, res, next) => {
  try {
    await emailService.processQueue();
    const stats = await EmailQueue.stats();
    return R.success(res, stats, 'Queue processing triggered');
  } catch (err) { next(err); }
};

// ════════════════════════════════════════════════════════════════════════════════
// ── EMAIL WORKSPACE (Gmail / Outlook style) ──────────────────────────────────
// ════════════════════════════════════════════════════════════════════════════════

// ── GET /api/email/workspace/stats ───────────────────────────────────────────
exports.getWorkspaceStats = async (req, res, next) => {
  try {
    const userId     = req.user.id;
    const counts     = await EmailMessage.getCounts(userId);
    const queueStats = await EmailQueue.stats();
    const provider   = String(process.env.EMAIL_PROVIDER || 'smtp').toLowerCase().trim();

    let smtp_live = false, smtp_user = null;
    if      (provider === 'brevo')   { smtp_live = !!process.env.BREVO_API_KEY; smtp_user = smtp_live ? 'Brevo API' : null; }
    else if (provider === 'resend')  { smtp_live = !!process.env.RESEND_API_KEY; smtp_user = smtp_live ? 'Resend API' : null; }
    else if (provider === 'mailgun') { smtp_live = !!(process.env.MAILGUN_API_KEY && process.env.MAILGUN_DOMAIN); smtp_user = smtp_live ? `Mailgun (${process.env.MAILGUN_DOMAIN})` : null; }
    else                             { smtp_live = !!(process.env.EMAIL_USER && process.env.EMAIL_PASS); smtp_user = smtp_live ? process.env.EMAIL_USER : null; }

    return R.success(res, {
      counts,
      queue: queueStats,
      provider_status: {
        provider,
        is_live:           smtp_live,
        account:           smtp_user,
        inbound_supported: false,
        inbound_notice:    'Inbound emails via external IMAP / Webhook are not connected. Internal portal messages and sent emails are stored in your workspace.',
      },
    }, 'Email workspace stats retrieved');
  } catch (err) { next(err); }
};

// ── GET /api/email/messages ───────────────────────────────────────────────────
exports.listMessages = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { folder = 'inbox', is_starred, is_read, search = '', page = 1, limit = 50 } = req.query;

    const result = await EmailMessage.list({
      userId,
      folder,
      isStarred: is_starred !== undefined ? (is_starred === 'true' || is_starred === '1') : null,
      isRead:    is_read    !== undefined ? (is_read    === 'true' || is_read    === '1') : null,
      search,
      page,
      limit,
    });

    return R.paginated(res, result, 'Messages retrieved');
  } catch (err) { next(err); }
};

// ── GET /api/email/messages/:id ───────────────────────────────────────────────
exports.getMessage = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const msg = await EmailMessage.findById(+req.params.id, userId);
    if (!msg) return R.notFound(res, 'Email message not found');

    if (req.query.auto_read === 'true' && !msg.is_read) {
      await EmailMessage.markRead(msg.id, userId, true);
      msg.is_read = true;
    }

    return R.success(res, msg, 'Message details');
  } catch (err) { next(err); }
};

// ── GET /api/email/messages/:id/thread ───────────────────────────────────────
exports.getMessageThread = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const msg = await EmailMessage.findById(+req.params.id, userId);
    if (!msg) return R.notFound(res, 'Email message not found');

    const thread = await EmailMessage.getThread(msg.thread_id, userId);
    return R.success(res, { threadId: msg.thread_id, messages: thread }, 'Conversation thread');
  } catch (err) { next(err); }
};

// ── POST /api/email/send-composed ────────────────────────────────────────────
// SECURITY FIX: Attachments are accepted ONLY as server-managed upload references
// (via the url field from /api/email/attachments). The endpoint never trusts or reads
// client-supplied filesystem paths or raw base64 content from the request body.
exports.sendComposed = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const {
      to, cc, bcc, subject, html_body, text_body,
      attachments = [], draft_id = null, thread_id = null, reply_to_id = null,
    } = req.body;

    if (!to || !to.trim())     return R.error(res, 'Recipient "To" address is required', 400);
    if (!subject || !subject.trim()) return R.error(res, 'Email subject is required', 400);
    if (!html_body && !text_body)    return R.error(res, 'Email message body is required', 400);

    const toNorm  = normalizeEmailList(to);
    const ccNorm  = normalizeEmailList(cc);
    const bccNorm = normalizeEmailList(bcc);
    if (!toNorm.ok)  return R.error(res, `Invalid "To" email address: ${toNorm.invalid}`, 400);
    if (!ccNorm.ok)  return R.error(res, `Invalid "CC" email address: ${ccNorm.invalid}`, 400);
    if (!bccNorm.ok) return R.error(res, `Invalid "BCC" email address: ${bccNorm.invalid}`, 400);

    // SECURITY FIX: Resolve attachments exclusively from server-side email_attachments
    // owned by the authenticated user. Never trust client-supplied paths or URLs.
    const sanitizedAttachments = [];
    const providerAttachments  = [];
    for (const a of (Array.isArray(attachments) ? attachments : [])) {
      const attId = a && (a.id || (typeof a.url === 'string' && (a.url.match(/\/api\/email\/attachments\/([^/]+)\/download/) || [])[1]) || a.filename);
      if (!attId || typeof attId !== 'string' || /[\/\\]|\.\./.test(attId)) {
        return R.error(res, 'Invalid attachment reference', 400);
      }
      const record = await dbGet(
        `SELECT * FROM email_attachments WHERE (id = ? OR filename = ?) AND user_id = ?`,
        [attId, attId, userId]
      );
      if (!record) {
        return R.error(res, `Attachment not found or access denied: ${attId}`, 403);
      }
      const safePath = resolveSafeEmailAttachmentPath(record.rel_path);
      if (!safePath || !fs.existsSync(safePath)) {
        return R.error(res, `Attachment file missing on server: ${record.originalname}`, 404);
      }
      const downloadUrl = `/api/email/attachments/${record.id}/download`;
      sanitizedAttachments.push({
        id:           record.id,
        filename:     record.filename,
        originalname: record.originalname,
        size:         record.size,
        mimetype:     record.mimetype,
        url:          downloadUrl,
      });
      providerAttachments.push({
        id:       record.id,
        name:     record.originalname,
        mimetype: record.mimetype,
        path:     safePath,
      });
    }

    const user = await dbGet(
      `SELECT u.email, u.role, COALESCE(s.full_name, a.full_name, u.email) AS full_name
       FROM users u
       LEFT JOIN students s ON s.user_id = u.id
       LEFT JOIN admins   a ON a.user_id = u.id
       WHERE u.id = ?`,
      [userId]
    );

    const fromAddress = process.env.EMAIL_FROM      || user?.email     || 'admin@fudportal.edu.ng';
    const fromName    = process.env.EMAIL_FROM_NAME || user?.full_name || 'FUD Portal';
    // SECURITY FIX: Escape HTML special characters in plain-text body before converting to HTML
    // to prevent XSS via crafted text_body values (e.g. <script>alert(1)</script>).
    function escHtmlForBody(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
    const htmlContent = html_body || `<p>${escHtmlForBody(text_body || '').replace(/\n/g, '<br>')}</p>`;
    const textContent = text_body || (html_body ? html_body.replace(/<[^>]+>/g, '') : '');

    // 1. Send via email provider (Brevo / SMTP / Resend / Mailgun)
    let sendResult;
    try {
      sendResult = await emailService.sendMail({
        to:          toNorm.value,
        cc:          ccNorm.value,
        bcc:         bccNorm.value,
        subject:     subject.trim(),
        html:        htmlContent,
        text:        textContent,
        attachments: providerAttachments,
      });
    } catch (sendErr) {
      // Queue for retry if live send fails — preserve attachments + CC/BCC
      const queueId = await EmailQueue.enqueue({
        to: toNorm.value, subject: subject.trim(),
        html: htmlContent, text: textContent,
        type: 'composed', priority: 2,
        meta: JSON.stringify({ attachments: providerAttachments, cc: ccNorm.value, bcc: bccNorm.value }),
      });

      const msgId = await EmailMessage.create({
        userId, threadId: thread_id, fromAddress, fromName,
        toAddress: toNorm.value, cc: ccNorm.value, bcc: bccNorm.value,
        subject: subject.trim(), htmlBody: htmlContent, textBody: textContent,
        folder: 'sent', status: 'queued', isRead: 1,
        hasAttachments: sanitizedAttachments.length > 0 ? 1 : 0,
        attachments: sanitizedAttachments,
        replyToId: reply_to_id, queueId, sentAt: new Date().toISOString(),
      });

      if (draft_id) await EmailMessage.permanentDelete(+draft_id, userId);

      return R.created(res, {
        id: msgId, messageId: msgId, queueId, status: 'queued',
        warning: 'Email queued for background delivery',
      }, 'Email queued for delivery');
    }

    // 2. Persist in sender's Sent folder
    const messageRecordId = await EmailMessage.create({
      userId, threadId: thread_id, messageId: sendResult.messageId,
      fromAddress, fromName,
      toAddress: to.trim(), cc: cc || null, bcc: bcc || null,
      subject: subject.trim(), htmlBody: htmlContent, textBody: textContent,
      folder: 'sent', status: 'sent', isRead: 1,
      hasAttachments: sanitizedAttachments.length > 0 ? 1 : 0,
      attachments: sanitizedAttachments,
      replyToId: reply_to_id, sentAt: new Date().toISOString(),
    });

    // 3. Deliver inbox copy to internal recipient (if portal user)
    const recipientUser = await dbGet(
      `SELECT id FROM users WHERE email = ? AND is_active = 1`,
      [to.trim()]
    );
    if (recipientUser && recipientUser.id !== userId) {
      await EmailMessage.create({
        userId: recipientUser.id, threadId: thread_id,
        messageId: sendResult.messageId, fromAddress, fromName,
        toAddress: to.trim(), cc: cc || null, bcc: bcc || null,
        subject: subject.trim(), htmlBody: htmlContent, textBody: textContent,
        folder: 'inbox', status: 'delivered', isRead: 0,
        hasAttachments: sanitizedAttachments.length > 0 ? 1 : 0,
        attachments: sanitizedAttachments,
        replyToId: reply_to_id, receivedAt: new Date().toISOString(),
      });
    }

    // 4. Clean up draft if converted from draft
    if (draft_id) await EmailMessage.permanentDelete(+draft_id, userId);

    await logActivity({
      userId, action: 'SEND_COMPOSED_EMAIL', entityType: 'email',
      description: `Sent email to ${to}: "${subject}"`, ipAddress: req.ip,
    });

    return R.created(res, {
      id: messageRecordId, messageId: sendResult.messageId,
      to, subject, previewUrl: sendResult.previewUrl || null,
    }, 'Email sent successfully');
  } catch (err) { next(err); }
};

// ── POST /api/email/drafts ────────────────────────────────────────────────────
exports.saveDraft = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { id, to, cc, bcc, subject, html_body, text_body, attachments, thread_id } = req.body;

    // Verify attachment ownership before saving draft
    const safeAttachments = [];
    for (const a of (Array.isArray(attachments) ? attachments : [])) {
      const attId = a && (a.id || (typeof a.url === 'string' && (a.url.match(/\/api\/email\/attachments\/([^/]+)\/download/) || [])[1]) || a.filename);
      if (!attId || typeof attId !== 'string' || /[\/\\]|\.\./.test(attId)) {
        return R.error(res, 'Invalid attachment reference in draft', 400);
      }
      const record = await dbGet(
        `SELECT id, filename, originalname, size, mimetype FROM email_attachments WHERE (id = ? OR filename = ?) AND user_id = ?`,
        [attId, attId, userId]
      );
      if (!record) {
        return R.error(res, `Attachment not found or access denied: ${attId}`, 403);
      }
      safeAttachments.push({
        id:           record.id,
        filename:     record.filename,
        originalname: record.originalname,
        size:         record.size,
        mimetype:     record.mimetype,
        url:          `/api/email/attachments/${record.id}/download`,
      });
    }

    // SECURITY FIX: Strictly validate draft id — reject non-integer, negative, zero, or non-numeric strings
    if (id !== undefined && id !== null && id !== '') {
      const idNum = Number(id);
      if (!Number.isInteger(idNum) || idNum <= 0 || String(id).trim() !== String(idNum)) {
        return R.error(res, 'Invalid draft ID', 400);
      }
    }

    const draftId = await EmailMessage.saveDraft({
      id:         id ? +id : null,
      userId,
      threadId:   thread_id,
      toAddress:  to || '',
      cc:         cc || '',
      bcc:        bcc || '',
      subject:    subject || '',
      htmlBody:   html_body || '',
      textBody:   text_body || '',
      attachments: safeAttachments,
    });

    return R.success(res, { draftId, savedAt: new Date().toISOString() }, 'Draft saved successfully');
  } catch (err) { next(err); }
};

// ── DELETE /api/email/drafts/:id ──────────────────────────────────────────────
exports.deleteDraft = async (req, res, next) => {
  try {
    const userId = req.user.id;
    await EmailMessage.permanentDelete(+req.params.id, userId);
    return R.success(res, {}, 'Draft discarded');
  } catch (err) { next(err); }
};

// ── POST /api/email/messages/:id/star ────────────────────────────────────────
exports.toggleStar = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const msg = await EmailMessage.findById(+req.params.id, userId);
    if (!msg) return R.notFound(res, 'Email message not found');

    const newStarred = req.body.is_starred !== undefined ? Boolean(req.body.is_starred) : !msg.is_starred;
    await EmailMessage.markStarred(msg.id, userId, newStarred);
    return R.success(res, { id: msg.id, is_starred: newStarred }, `Message ${newStarred ? 'starred' : 'unstarred'}`);
  } catch (err) { next(err); }
};

// ── POST /api/email/messages/:id/read ────────────────────────────────────────
exports.toggleRead = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const msg = await EmailMessage.findById(+req.params.id, userId);
    if (!msg) return R.notFound(res, 'Email message not found');

    const newRead = req.body.is_read !== undefined ? Boolean(req.body.is_read) : !msg.is_read;
    await EmailMessage.markRead(msg.id, userId, newRead);
    return R.success(res, { id: msg.id, is_read: newRead }, `Message marked as ${newRead ? 'read' : 'unread'}`);
  } catch (err) { next(err); }
};

// ── POST /api/email/messages/:id/trash ───────────────────────────────────────
exports.trashMessage = async (req, res, next) => {
  try {
    await EmailMessage.moveToTrash(+req.params.id, req.user.id);
    return R.success(res, { id: +req.params.id }, 'Message moved to Trash');
  } catch (err) { next(err); }
};

// ── POST /api/email/messages/:id/restore ─────────────────────────────────────
exports.restoreMessage = async (req, res, next) => {
  try {
    await EmailMessage.restoreFromTrash(+req.params.id, req.user.id);
    return R.success(res, { id: +req.params.id }, 'Message restored from Trash');
  } catch (err) { next(err); }
};

// ── DELETE /api/email/messages/:id/permanent ─────────────────────────────────
exports.permanentDeleteMessage = async (req, res, next) => {
  try {
    await EmailMessage.permanentDelete(+req.params.id, req.user.id);
    return R.success(res, { id: +req.params.id }, 'Message permanently deleted');
  } catch (err) { next(err); }
};

// ── POST /api/email/messages/batch ───────────────────────────────────────────
exports.batchAction = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const { ids, action } = req.body;

    if (!ids || !Array.isArray(ids) || !ids.length)
      return R.error(res, 'Array of message "ids" is required', 400);
    if (ids.length > 100)
      return R.error(res, 'Batch size cannot exceed 100 messages', 400);
    for (const rawId of ids) {
      if (!/^\d+$/.test(String(rawId).trim()) || Number(rawId) <= 0) {
        return R.error(res, `Invalid message ID in batch: ${rawId}`, 400);
      }
    }

    // Validate action early before hitting the model (defence-in-depth)
    const ALLOWED = new Set(['mark_read','mark_unread','star','unstar','trash','restore','archive','permanent_delete']);
    if (!action || !ALLOWED.has(action))
      return R.error(res, `Invalid action. Allowed: ${[...ALLOWED].join(', ')}`, 400);

    const result = await EmailMessage.batchUpdate(ids, userId, action);
    return R.success(res, result, `Batch action "${action}" completed for ${result.updated} message(s)`);
  } catch (err) { next(err); }
};

// ── POST /api/email/attachments ───────────────────────────────────────────────
// SECURITY FIX: Stores in private EMAIL_UPLOAD_DIR, tracks ownership in email_attachments,
// and returns ONLY safe metadata + authenticated download endpoint URL.
exports.uploadAttachment = async (req, res, next) => {
  try {
    if (!req.file) return R.error(res, 'No file uploaded', 400);

    const file = req.file;
    const sizeErr = enforceSizeLimit(file);
    if (sizeErr) return R.error(res, sizeErr.message, 400);

    // SECURITY: Magic-byte validation — confirm file content matches declared MIME type
    const magicErr = await checkMagicBytes(file.path, file.mimetype);
    if (magicErr) {
      try { if (fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch (_) {}
      return R.error(res, magicErr.message, 400);
    }

    const id      = uuidv4();
    const dateDir = path.basename(path.dirname(file.path));
    const relPath = `${dateDir}/${file.filename}`;

    try {
      await dbRun(
        `INSERT INTO email_attachments (id, user_id, filename, originalname, mimetype, size, rel_path)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, req.user.id, file.filename, file.originalname, file.mimetype, file.size, relPath]
      );
    } catch (dbErr) {
      // Clean up orphan file if DB insert fails
      try { if (fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch (_) {}
      throw dbErr;
    }

    return R.created(res, {
      id,
      filename:     file.filename,
      originalname: file.originalname,
      size:         file.size,
      mimetype:     file.mimetype,
      url:          `/api/email/attachments/${id}/download`,
    }, 'Attachment uploaded successfully');
  } catch (err) { next(err); }
};

// ── GET /api/email/attachments/:id/download ──────────────────────────────────
exports.downloadAttachment = async (req, res, next) => {
  try {
    const attId = req.params.id;
    if (!attId || /[\/\\]|\.\./.test(attId)) {
      return R.error(res, 'Invalid attachment ID', 400);
    }

    const record = await dbGet(
      `SELECT * FROM email_attachments WHERE id = ? OR filename = ?`,
      [attId, attId]
    );
    if (!record) return R.notFound(res, 'Attachment not found');

    // Ownership verification: uploader OR recipient/owner of an email_messages row
    // referencing this exact attachment ID (parsed JSON — no imprecise SQL LIKE)
    let authorized = record.user_id === req.user.id;
    if (!authorized) {
      const candidateMsgs = await dbAll(
        `SELECT attachments FROM email_messages WHERE user_id = ? AND has_attachments = 1 AND attachments IS NOT NULL AND attachments != '[]'`,
        [req.user.id]
      );
      for (const m of candidateMsgs) {
        try {
          const arr = JSON.parse(m.attachments);
          if (Array.isArray(arr) && arr.some(a => a && (a.id === record.id || a.filename === record.filename))) {
            authorized = true;
            break;
          }
        } catch (_) {}
      }
    }
    if (!authorized) {
      return R.error(res, 'You do not have permission to access this attachment', 403);
    }

    const safePath = resolveSafeEmailAttachmentPath(record.rel_path);
    if (!safePath || !fs.existsSync(safePath)) {
      return R.notFound(res, 'Attachment file not found');
    }

    const safeName = String(record.originalname || record.filename || 'attachment').replace(/["\r\n]/g, '_');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    if (record.mimetype) res.setHeader('Content-Type', record.mimetype);

    return res.sendFile(safePath);
  } catch (err) { next(err); }
};
