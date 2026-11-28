'use strict';
/**
 * Email Routes – FUD Portal
 *
 * GET    /api/email/stats               Queue stats (admin)
 * GET    /api/email/queue               List queue (admin)
 * GET    /api/email/queue/:id           Get single job (admin)
 * POST   /api/email/send               Send bulk email (admin)
 * POST   /api/email/send-one           Send single email (admin)
 * POST   /api/email/retry/:id          Retry failed job (admin)
 * POST   /api/email/retry-all          Retry all failed (admin)
 * POST   /api/email/process-queue      Manually flush queue (admin)
 * DELETE /api/email/purge              Purge old sent emails (superadmin)
 * GET    /api/email/preview/:type      Preview HTML template (admin)
 */
const router  = require('express').Router();
const ctrl    = require('../controllers/emailController');
const protect = require('../middleware/authMiddleware');
const role    = require('../middleware/roleMiddleware');
const { uploadEmailAttachment } = require('../middleware/uploadMiddleware');
const { uploadLimiter } = require('../middleware/rateLimiter');

// All email routes require authentication
router.use(protect);

// ════════════════════════════════════════════════════════════════════════════
// ── WEBMAIL WORKSPACE ROUTES (Inbox, Sent, Drafts, Starred, Trash, View) ───
// ════════════════════════════════════════════════════════════════════════════
router.get ('/workspace/stats',            role('admin','superadmin','staff'), ctrl.getWorkspaceStats);
router.get ('/messages',                   role('admin','superadmin','staff'), ctrl.listMessages);
router.get ('/messages/:id',               role('admin','superadmin','staff'), ctrl.getMessage);
router.get ('/messages/:id/thread',        role('admin','superadmin','staff'), ctrl.getMessageThread);
router.post('/send-composed',              role('admin','superadmin','staff'), ctrl.sendComposed);
router.post('/drafts',                     role('admin','superadmin','staff'), ctrl.saveDraft);
router.delete('/drafts/:id',               role('admin','superadmin','staff'), ctrl.deleteDraft);
router.post('/messages/:id/star',          role('admin','superadmin','staff'), ctrl.toggleStar);
router.post('/messages/:id/read',          role('admin','superadmin','staff'), ctrl.toggleRead);
router.post('/messages/:id/trash',         role('admin','superadmin','staff'), ctrl.trashMessage);
router.post('/messages/:id/restore',       role('admin','superadmin','staff'), ctrl.restoreMessage);
router.delete('/messages/:id/permanent',   role('admin','superadmin','staff'), ctrl.permanentDeleteMessage);
router.post('/messages/batch',             role('admin','superadmin','staff'), ctrl.batchAction);
router.post('/attachments',                role('admin','superadmin','staff'), uploadLimiter, uploadEmailAttachment.single('file'), ctrl.uploadAttachment);
router.get ('/attachments/:id/download',   role('admin','superadmin','staff'), ctrl.downloadAttachment);

// ════════════════════════════════════════════════════════════════════════════
// ── ADMIN QUEUE & DELIVERY OPERATIONS (Preserved) ──────────────────────────
// ════════════════════════════════════════════════════════════════════════════
router.get ('/stats',                      role('admin','superadmin','staff'), ctrl.stats);
router.get ('/queue',                      role('admin','superadmin','staff'), ctrl.listQueue);
router.get ('/queue/:id',                  role('admin','superadmin','staff'), ctrl.getJob);
router.get ('/preview/:type',              role('admin','superadmin','staff'), ctrl.previewTemplate);
router.post('/send',                       role('admin','superadmin','staff'), ctrl.sendBulk);
router.post('/send-one',                   role('admin','superadmin','staff'), ctrl.sendOne);
router.post('/send-test',                  role('admin','superadmin','staff'), ctrl.sendTest);
router.get ('/verify-smtp',                role('admin','superadmin'),         ctrl.verifySMTP);
router.post('/process-queue',              role('admin','superadmin','staff'), ctrl.processQueue);
router.post('/retry-all',                  role('admin','superadmin','staff'), ctrl.retryAll);
router.post('/retry/:id',                  role('admin','superadmin','staff'), ctrl.retryOne);
router.delete('/purge',                    role('superadmin'),                 ctrl.purgeSent);

module.exports = router;
