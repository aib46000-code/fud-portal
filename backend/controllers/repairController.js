'use strict';
/**
 * Repair Controller – FUD Portal
 * Handles Phone Repair Service Catalog, Student Bookings, and Admin Status Updates.
 */
const { validationResult } = require('express-validator');
const RepairModel = require('../models/Repair');
const repairAiService = require('../services/repairAiService');
const { logActivity } = require('../database/db');
const R = require('../utils/response');
const logger = require('../utils/logger');

// ── POST /api/repairs/ai-troubleshoot (Authenticated user) ───────────────────
exports.aiTroubleshoot = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return R.validationError(res, errors.array());

    const { problem_type, phone_model, imei, description, incident } = req.body;

    const assessment = await repairAiService.analyzePhoneProblem({
      problem_type,
      phone_model,
      imei,
      description,
      incident,
    });

    await logActivity({
      userId: req.user.id,
      action: 'AI_TROUBLESHOOT_PHONE',
      entityType: 'ai_troubleshoot',
      description: `AI troubleshooter analyzed ${problem_type} for ${phone_model} (Urgency: ${assessment.urgency})`,
      metadata: { problem_type, phone_model, urgency: assessment.urgency },
      ipAddress: req.ip,
      userAgent: req.safeUserAgent,
    });

    return R.success(res, { assessment }, 'AI troubleshooting assessment generated successfully');
  } catch (err) {
    logger.error('[RepairAI Controller] Error in aiTroubleshoot:', err);
    return R.error(res, 'AI troubleshooting service temporarily unavailable. You can still proceed with booking.', 500);
  }
};

// ── POST /api/repairs/services (Admin only) ──────────────────────────────────
exports.createService = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return R.validationError(res, errors.array());

    const { name, category, price, description } = req.body;
    const serviceId = await RepairModel.createService({ name, category, price, description });
    const service = await RepairModel.findServiceById(serviceId);

    await logActivity({
      userId: req.user.id,
      action: 'CREATE_REPAIR_SERVICE',
      entityType: 'service',
      entityId: serviceId,
      description: `Created repair service "${name}" (₦${price})`,
      ipAddress: req.ip,
      userAgent: req.safeUserAgent,
    });

    return R.created(res, service, 'Repair service created successfully');
  } catch (err) {
    next(err);
  }
};

// ── GET /api/repairs/services (Authenticated users) ──────────────────────────
exports.listServices = async (req, res, next) => {
  try {
    const page     = parseInt(req.query.page, 10) || 1;
    const limit    = parseInt(req.query.limit, 10) || 50;
    const category = req.query.category || null;
    const search   = req.query.search || null;

    const result = await RepairModel.listServices({ page, limit, category, search });
    return R.paginated(res, result, 'Repair services retrieved successfully');
  } catch (err) {
    next(err);
  }
};

// ── POST /api/repairs/book (Authenticated students/users) ────────────────────
exports.bookRepair = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return R.validationError(res, errors.array());

    const {
      serviceId,
      phone_model,
      imei,
      notes,
      problem_type,
      incident,
      // SECURITY FIX: ai_assessment, ai_possible_causes, ai_recommended_action, ai_urgency
      // are intentionally NOT accepted from the browser. They are generated server-side below.
    } = req.body;

    const service = await RepairModel.findServiceById(serviceId);
    if (!service) {
      return R.notFound(res, 'Selected repair service not found');
    }

    // SECURITY FIX: Run AI assessment server-side so the client cannot fake urgency/results.
    // If problem_type and phone_model are present, generate assessment; otherwise leave null.
    let ai_assessment         = null;
    let ai_possible_causes    = null;
    let ai_recommended_action = null;
    let ai_urgency            = null;

    if (problem_type && phone_model) {
      try {
        const assessment = await repairAiService.analyzePhoneProblem({
          problem_type,
          phone_model,
          imei: imei || '',
          description: notes || '',
          incident: incident || '',
        });
        ai_assessment         = assessment.summary;
        ai_possible_causes    = Array.isArray(assessment.possible_causes)
          ? JSON.stringify(assessment.possible_causes)
          : assessment.possible_causes;
        ai_recommended_action = assessment.recommended_action;
        ai_urgency            = assessment.urgency; // already validated by repairAiService
      } catch (aiErr) {
        // AI failure is non-fatal — booking still proceeds without AI fields
        logger.warn(`[RepairController] AI assessment failed for booking: ${aiErr.message}`);
      }
    }

    const bookingId = await RepairModel.createBooking({
      userId:               req.user.id,
      serviceId,
      phone_model,
      imei:                 imei || null,
      notes:                notes || null,
      problem_type:         problem_type || null,
      incident:             incident || null,
      ai_assessment,
      ai_possible_causes,
      ai_recommended_action,
      ai_urgency,
      amount:               service.price,
      payment_status:       'pending',
    });

    const booking = await RepairModel.findBookingById(bookingId);

    await logActivity({
      userId:      req.user.id,
      action:      'BOOK_REPAIR',
      entityType:  'repair_booking',
      entityId:    bookingId,
      description: `Booked repair for ${phone_model} (${service.name})`,
      ipAddress:   req.ip,
      userAgent:   req.safeUserAgent,
    });

    return R.created(res, booking, 'Repair booking submitted successfully');
  } catch (err) {
    next(err);
  }
};


// ── GET /api/repairs/my-bookings (Authenticated student) ─────────────────────
exports.getMyBookings = async (req, res, next) => {
  try {
    const page   = parseInt(req.query.page, 10) || 1;
    const limit  = parseInt(req.query.limit, 10) || 50;
    const status = req.query.status || null;

    const result = await RepairModel.listBookingsByUser(req.user.id, { page, limit, status });
    return R.paginated(res, result, 'My repair bookings retrieved successfully');
  } catch (err) {
    next(err);
  }
};

// ── GET /api/repairs/admin/all (Admin only) ──────────────────────────────────
exports.getAdminAllBookings = async (req, res, next) => {
  try {
    const page   = parseInt(req.query.page, 10) || 1;
    const limit  = parseInt(req.query.limit, 10) || 50;
    const status = req.query.status || null;
    const search = req.query.search || null;

    const result = await RepairModel.listAllBookings({ page, limit, status, search });
    return R.paginated(res, result, 'All repair bookings retrieved successfully');
  } catch (err) {
    next(err);
  }
};

// ── PUT /api/repairs/:id/status (Admin only) ─────────────────────────────────
exports.updateBookingStatus = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return R.validationError(res, errors.array());

    const bookingId = parseInt(req.params.id, 10);
    const { status } = req.body;

    const booking = await RepairModel.findBookingById(bookingId);
    if (!booking) {
      return R.notFound(res, 'Repair booking not found');
    }

    const allowed = ['pending', 'in_progress', 'completed', 'cancelled'];
    if (!allowed.includes(status)) {
      return R.error(res, `Invalid status. Allowed values: ${allowed.join(', ')}`, 400);
    }

    // Server-side completedAt timestamp
    const completedAt = status === 'completed' ? new Date().toISOString() : null;
    await RepairModel.updateBookingStatus(bookingId, status, completedAt);

    const updatedBooking = await RepairModel.findBookingById(bookingId);

    await logActivity({
      userId: req.user.id,
      action: 'UPDATE_REPAIR_STATUS',
      entityType: 'repair_booking',
      entityId: bookingId,
      description: `Updated repair booking #${bookingId} status to "${status}"`,
      metadata: { old_status: booking.status, new_status: status },
      ipAddress: req.ip,
      userAgent: req.safeUserAgent,
    });

    return R.success(res, updatedBooking, `Repair booking status updated to ${status}`);
  } catch (err) {
    next(err);
  }
};
