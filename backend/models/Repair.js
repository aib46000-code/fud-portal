'use strict';
/**
 * Repair Model – FUD Portal
 * Async sqlite3 (promise-wrapped) for Phone Repair Services & Bookings.
 */
const { run, get, all } = require('../database/db');

const RepairModel = {
  // ── Services ──────────────────────────────────────────────────────────────
  async createService({ name, category, price = 0, description = null }) {
    const r = await run(`
      INSERT INTO services (name, category, price, description)
      VALUES (?, ?, ?, ?)`,
      [name.trim(), category.trim(), Number(price) || 0, description ? description.trim() : null]
    );
    return r.lastID;
  },

  async findServiceById(id) {
    return get('SELECT * FROM services WHERE id = ?', [id]);
  },

  async listServices({ category = null, search = null, page = 1, limit = 50 } = {}) {
    const offset = (page - 1) * limit;
    let where = 'WHERE 1=1';
    const params = [];

    if (category) {
      where += ' AND category = ?';
      params.push(category);
    }
    if (search) {
      where += ' AND (name LIKE ? OR description LIKE ? OR category LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }

    const rows = await all(`
      SELECT * FROM services
      ${where}
      ORDER BY id DESC
      LIMIT ? OFFSET ?`, [...params, limit, offset]);

    const cnt = await get(`SELECT COUNT(*) as c FROM services ${where}`, params);
    return { rows, total: cnt?.c || 0, page, limit };
  },

  async updateService(id, { name, category, price, description }) {
    return run(`
      UPDATE services
      SET name = COALESCE(?, name),
          category = COALESCE(?, category),
          price = COALESCE(?, price),
          description = COALESCE(?, description)
      WHERE id = ?`,
      [name, category, price, description, id]
    );
  },

  async deleteService(id) {
    return run('DELETE FROM services WHERE id = ?', [id]);
  },

  // ── Bookings ──────────────────────────────────────────────────────────────
  async createBooking({
    userId,
    serviceId,
    phone_model,
    imei = null,
    problem_type = null,
    incident = null,
    ai_assessment = null,
    ai_possible_causes = null,
    ai_recommended_action = null,
    ai_urgency = null,
    notes = null,
    amount = 0,
    payment_status = 'pending'
  }) {
    const causesStr = Array.isArray(ai_possible_causes)
      ? JSON.stringify(ai_possible_causes)
      : (ai_possible_causes || null);

    const r = await run(`
      INSERT INTO repair_bookings (
        userId, serviceId, phone_model, imei,
        problem_type, incident, ai_assessment, ai_possible_causes, ai_recommended_action, ai_urgency,
        status, notes, amount, payment_status
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      [
        userId,
        serviceId,
        phone_model.trim(),
        imei ? imei.trim() : null,
        problem_type ? problem_type.trim() : null,
        incident ? incident.trim() : null,
        ai_assessment ? ai_assessment.trim() : null,
        causesStr,
        ai_recommended_action ? ai_recommended_action.trim() : null,
        ai_urgency ? ai_urgency.trim() : null,
        notes ? notes.trim() : null,
        Number(amount) || 0,
        payment_status || 'pending',
      ]
    );
    return r.lastID;
  },

  async findBookingById(id) {
    return get(`
      SELECT rb.*,
             s.name AS service_name, s.category AS service_category, s.price AS service_price,
             u.email AS user_email, u.role AS user_role,
             st.full_name AS student_name, st.matric_no AS student_matric, st.department AS student_dept
      FROM   repair_bookings rb
      JOIN   services s ON s.id = rb.serviceId
      JOIN   users u ON u.id = rb.userId
      LEFT   JOIN students st ON st.user_id = u.id
      WHERE  rb.id = ?`, [id]);
  },

  async listBookingsByUser(userId, { page = 1, limit = 50, status = null } = {}) {
    const offset = (page - 1) * limit;
    let where = 'WHERE rb.userId = ?';
    const params = [userId];

    if (status) {
      where += ' AND rb.status = ?';
      params.push(status);
    }

    const rows = await all(`
      SELECT rb.*,
             s.name AS service_name, s.category AS service_category, s.price AS service_price,
             u.email AS user_email,
             st.full_name AS student_name, st.matric_no AS student_matric
      FROM   repair_bookings rb
      JOIN   services s ON s.id = rb.serviceId
      JOIN   users u ON u.id = rb.userId
      LEFT   JOIN students st ON st.user_id = u.id
      ${where}
      ORDER  BY rb.createdAt DESC, rb.id DESC
      LIMIT  ? OFFSET ?`, [...params, limit, offset]);

    const cnt = await get(`SELECT COUNT(*) as c FROM repair_bookings rb ${where}`, params);
    return { rows, total: cnt?.c || 0, page, limit };
  },

  async listAllBookings({ page = 1, limit = 50, status = null, search = null } = {}) {
    const offset = (page - 1) * limit;
    let where = 'WHERE 1=1';
    const params = [];

    if (status) {
      where += ' AND rb.status = ?';
      params.push(status);
    }
    if (search) {
      where += ' AND (rb.phone_model LIKE ? OR rb.imei LIKE ? OR s.name LIKE ? OR u.email LIKE ? OR st.full_name LIKE ? OR st.matric_no LIKE ?)';
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }

    const rows = await all(`
      SELECT rb.*,
             s.name AS service_name, s.category AS service_category, s.price AS service_price,
             u.email AS user_email, u.role AS user_role,
             st.full_name AS student_name, st.matric_no AS student_matric, st.department AS student_dept
      FROM   repair_bookings rb
      JOIN   services s ON s.id = rb.serviceId
      JOIN   users u ON u.id = rb.userId
      LEFT   JOIN students st ON st.user_id = u.id
      ${where}
      ORDER  BY rb.createdAt DESC, rb.id DESC
      LIMIT  ? OFFSET ?`, [...params, limit, offset]);

    const cnt = await get(`
      SELECT COUNT(*) as c
      FROM   repair_bookings rb
      JOIN   services s ON s.id = rb.serviceId
      JOIN   users u ON u.id = rb.userId
      LEFT   JOIN students st ON st.user_id = u.id
      ${where}`, params);

    return { rows, total: cnt?.c || 0, page, limit };
  },

  async updateBookingStatus(id, status, completedAt = null) {
    if (status === 'completed') {
      const ts = completedAt || new Date().toISOString();
      return run(
        'UPDATE repair_bookings SET status = ?, completedAt = ? WHERE id = ?',
        [status, ts, id]
      );
    } else {
      return run(
        'UPDATE repair_bookings SET status = ?, completedAt = NULL WHERE id = ?',
        [status, id]
      );
    }
  },

  // ── Credits ───────────────────────────────────────────────────────────────
  async getCredits(provider) {
    return get('SELECT * FROM repair_credits WHERE provider = ?', [provider]);
  },

  async updateCredits(provider, credit_type, balance) {
    const existing = await this.getCredits(provider);
    if (existing) {
      return run(`
        UPDATE repair_credits
        SET credit_type = ?, balance = ?, last_updated = datetime('now')
        WHERE provider = ?`,
        [credit_type, balance, provider]
      );
    } else {
      return run(`
        INSERT INTO repair_credits (provider, credit_type, balance, last_updated)
        VALUES (?, ?, ?, datetime('now'))`,
        [provider, credit_type, balance]
      );
    }
  },
};

module.exports = RepairModel;
