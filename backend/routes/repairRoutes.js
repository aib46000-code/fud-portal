'use strict';
/**
 * Repair Routes – FUD Portal
 *
 * POST /api/repairs/services     Admin creates a repair service
 * GET  /api/repairs/services     Authenticated users view available services
 * POST /api/repairs/book         Authenticated student creates a repair booking
 * GET  /api/repairs/my-bookings  Authenticated student sees their own bookings
 * GET  /api/repairs/admin/all    Admin sees all repair bookings
 * PUT  /api/repairs/:id/status   Admin changes repair status
 */
const router  = require('express').Router();
const ctrl    = require('../controllers/repairController');
const protect = require('../middleware/authMiddleware');
const role    = require('../middleware/roleMiddleware');
const { aiLimiter } = require('../middleware/rateLimiter');
const {
  validateCreateRepairService,
  validateBookRepair,
  validateAiTroubleshoot,
  validateUpdateRepairStatus,
} = require('../utils/validators');

// All repair routes require authentication
router.use(protect);

// ── AI Troubleshooter ───────────────────────────────────────────────────────
router.post('/ai-troubleshoot', aiLimiter, validateAiTroubleshoot, ctrl.aiTroubleshoot);

// ── Service Catalog ─────────────────────────────────────────────────────────
router.post('/services', role('admin', 'superadmin'), validateCreateRepairService, ctrl.createService);
router.get('/services', ctrl.listServices);

// ── Student Bookings ────────────────────────────────────────────────────────
router.post('/book', validateBookRepair, ctrl.bookRepair);
router.get('/my-bookings', ctrl.getMyBookings);

// ── Admin Management ────────────────────────────────────────────────────────
router.get('/admin/all', role('admin', 'superadmin'), ctrl.getAdminAllBookings);
router.put('/:id/status', role('admin', 'superadmin'), validateUpdateRepairStatus, ctrl.updateBookingStatus);

module.exports = router;
