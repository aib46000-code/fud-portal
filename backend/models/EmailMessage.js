'use strict';
/**
 * Email Message Model – FUD Portal
 * Persisted webmail workspace: messages, drafts, threads, folders.
 *
 * SECURITY FIXES (v1.1.8):
 *  - Strip base64 content and server paths from API responses (list/findById/getThread)
 *  - isStarred: false now filters unstarred messages correctly (was always =1)
 *  - Folder names validated against allowlist before use in queries
 *  - Pagination capped at max 100 items per page
 *  - restoreFromTrash preserves original folder (not just sent/inbox heuristic)
 *  - batchUpdate validates all IDs as positive integers
 *  - batchUpdate validates action against strict allowlist
 *  - getCounts mirrors list() WHERE logic exactly for consistent badge counts
 *  - Attachment JSON parsed safely (never throws)
 *  - saveDraft works when recipient, subject, or body is empty (all optional)
 *  - permanentDelete safely cleans up attachment files within UPLOAD_DIR only
 */
const { run, get, all } = require('../database/db');
const { v4: uuidv4 } = require('uuid');

const VALID_FOLDERS = ['inbox', 'starred', 'sent', 'drafts', 'trash', 'archive', 'scheduled', 'all'];

// ─── Attachment Helpers ───────────────────────────────────────────────────────

/** Parse attachment JSON without throwing. */
function parseAttachments(raw) {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (_) { return []; }
}

/**
 * Strip base64 content and raw server filesystem paths from attachment metadata.
 * Returns only the fields safe to expose to API consumers.
 */
function sanitizeAttachmentMeta(attachments) {
  if (!Array.isArray(attachments)) return [];
  return attachments.map(a => ({
    id:           a.id           || null,
    filename:     a.filename     || a.name     || null,
    originalname: a.originalname || a.filename || a.name || null,
    size:         typeof a.size === 'number' ? a.size : 0,
    mimetype:     a.mimetype     || a.mime     || null,
    url:          a.url          || null,
    // content (base64) and _storedPath intentionally excluded
  }));
}

/**
 * Prepare attachments for DB storage.
 * Keeps _storedPath for server-side use (download, file cleanup);
 * strips content (base64) to avoid inflating DB storage.
 */
function prepareAttachmentsForStorage(attachments) {
  const arr = Array.isArray(attachments)
    ? attachments
    : parseAttachments(typeof attachments === 'string' ? attachments : '[]');

  return arr.map(a => ({
    id:           a.id           || null,
    filename:    a.filename     || a.name     || null,
    originalname: a.originalname || a.filename || a.name || null,
    size:        typeof a.size === 'number' ? a.size : 0,
    mimetype:    a.mimetype     || a.mime     || null,
    url:         a.url          || null,
  }));
}

// ─── Model ───────────────────────────────────────────────────────────────────

const EmailMessage = {

  /** Create a new email message record. */
  async create({
    userId,
    threadId     = null,
    messageId    = null,
    fromAddress,
    fromName     = '',
    toAddress,
    cc           = null,
    bcc          = null,
    subject      = '',
    htmlBody     = '',
    textBody     = '',
    folder       = 'inbox',
    status       = 'received',
    isRead       = 0,
    isStarred    = 0,
    isArchived   = 0,
    isDeleted    = 0,
    hasAttachments = 0,
    attachments  = [],
    replyToId    = null,
    queueId      = null,
    scheduledAt  = null,
    sentAt       = null,
    receivedAt   = null,
  }) {
    const isDraft = folder === 'drafts' || status === 'draft';
    if (!userId || !fromAddress || (!isDraft && !toAddress)) {
      throw new Error('EmailMessage: userId, fromAddress, toAddress are required');
    }

    const tId        = threadId || `th_${Date.now()}_${uuidv4().slice(0, 8)}`;
    const stored     = prepareAttachmentsForStorage(attachments);
    const attachJson = JSON.stringify(stored);

    const res = await run(`
      INSERT INTO email_messages (
        user_id, thread_id, message_id, from_address, from_name,
        to_address, cc, bcc, subject, html_body, text_body,
        folder, status, is_read, is_starred, is_archived, is_deleted,
        has_attachments, attachments, reply_to_id, queue_id, scheduled_at,
        sent_at, received_at, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, datetime('now'), datetime('now')
      )
    `, [
      userId, tId, messageId, fromAddress, fromName,
      toAddress, cc, bcc, subject, htmlBody, textBody,
      folder, status,
      isRead ? 1 : 0, isStarred ? 1 : 0, isArchived ? 1 : 0, isDeleted ? 1 : 0,
      hasAttachments ? 1 : 0, attachJson, replyToId, queueId, scheduledAt,
      sentAt,
      receivedAt || (folder === 'inbox' ? new Date().toISOString() : null),
    ]);

    return res.lastID;
  },

  /**
   * List paginated messages with folder and search filtering.
   *
   * BUGS FIXED:
   *  #1  isStarred:false was ignored — always filtered is_starred=1. Now uses parameterized =?.
   *  #2  Folder names not validated — now validated against VALID_FOLDERS allowlist.
   *  #3  No max pagination limit — now capped at 100.
   *  #4  Returned full attachment JSON (may contain base64) — now returns metadata only.
   */
  async list({
    userId,
    folder    = 'inbox',
    isStarred = null,
    isRead    = null,
    search    = '',
    page      = 1,
    limit     = 50,
  }) {
    // FIX #3 – safe pagination bounds
    const safePage  = Math.max(1, parseInt(page,  10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset    = (safePage - 1) * safeLimit;

    // FIX #2 – validate folder
    const safeFolder = VALID_FOLDERS.includes(folder) ? folder : 'inbox';

    const conditions = ['user_id = ?'];
    const params     = [userId];

    // FIX #1 – correct isStarred filter
    if (isStarred !== null && isStarred !== undefined) {
      conditions.push('is_starred = ?');
      params.push(isStarred ? 1 : 0);
      conditions.push('is_deleted = 0');
    } else if (safeFolder === 'starred') {
      conditions.push('is_starred = 1');
      conditions.push('is_deleted = 0');
    } else if (safeFolder === 'trash') {
      conditions.push('(folder = "trash" OR is_deleted = 1)');
    } else if (safeFolder === 'all') {
      conditions.push('is_deleted = 0');
    } else {
      conditions.push('folder = ?');
      params.push(safeFolder);
      conditions.push('is_deleted = 0');
    }

    if (isRead !== null && isRead !== undefined) {
      conditions.push('is_read = ?');
      params.push(isRead ? 1 : 0);
    }

    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      conditions.push(
        '(subject LIKE ? OR from_address LIKE ? OR from_name LIKE ? OR to_address LIKE ? OR text_body LIKE ?)'
      );
      params.push(q, q, q, q, q);
    }

    const where = conditions.join(' AND ');
    const countRow = await get(`SELECT COUNT(*) as total FROM email_messages WHERE ${where}`, params);
    const total    = countRow ? countRow.total : 0;

    // FIX #4 – no html_body, no raw attachments in list view
    const rows = await all(`
      SELECT
        id, user_id, thread_id, message_id, from_address, from_name,
        to_address, cc, bcc, subject,
        substr(replace(replace(text_body, char(10), ' '), char(13), ' '), 1, 160) AS snippet,
        folder, status, is_read, is_starred, is_archived, is_deleted,
        has_attachments, attachments,
        reply_to_id, scheduled_at, sent_at, received_at,
        created_at, updated_at
      FROM email_messages
      WHERE ${where}
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?
    `, [...params, safeLimit, offset]);

    return {
      rows: rows.map(r => {
        const meta = sanitizeAttachmentMeta(parseAttachments(r.attachments));
        return {
          ...r,
          attachments:     meta,
          is_read:         Boolean(r.is_read),
          is_starred:      Boolean(r.is_starred),
          is_archived:     Boolean(r.is_archived),
          is_deleted:      Boolean(r.is_deleted),
          has_attachments: Boolean(r.has_attachments || meta.length > 0),
          // html_body intentionally excluded from list responses
        };
      }),
      pagination: {
        page:       safePage,
        limit:      safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit) || 1,
      },
    };
  },

  /** Find single message by ID scoped to user (full html_body for reading pane). */
  async findById(id, userId) {
    const row = await get(
      `SELECT * FROM email_messages WHERE id = ? AND user_id = ?`,
      [id, userId]
    );
    if (!row) return null;

    const meta = sanitizeAttachmentMeta(parseAttachments(row.attachments));
    return {
      ...row,
      attachments:     meta,
      is_read:         Boolean(row.is_read),
      is_starred:      Boolean(row.is_starred),
      is_archived:     Boolean(row.is_archived),
      is_deleted:      Boolean(row.is_deleted),
      has_attachments: Boolean(row.has_attachments || meta.length > 0),
    };
  },

  /** Get all messages in a conversation thread (scoped to user). */
  async getThread(threadId, userId) {
    if (!threadId) return [];
    const rows = await all(`
      SELECT * FROM email_messages
      WHERE thread_id = ? AND user_id = ? AND is_deleted = 0
      ORDER BY created_at ASC, id ASC
    `, [threadId, userId]);

    return rows.map(r => {
      const meta = sanitizeAttachmentMeta(parseAttachments(r.attachments));
      return {
        ...r,
        attachments:     meta,
        is_read:         Boolean(r.is_read),
        is_starred:      Boolean(r.is_starred),
        is_archived:     Boolean(r.is_archived),
        is_deleted:      Boolean(r.is_deleted),
        has_attachments: Boolean(r.has_attachments || meta.length > 0),
      };
    });
  },

  /**
   * Get counts for all folders (badge statistics).
   * FIX #8 – Now mirrors list() WHERE logic exactly for consistent counts.
   */
  async getCounts(userId) {
    const counts = {
      inbox:     { total: 0, unread: 0 },
      starred:   { total: 0, unread: 0 },
      sent:      { total: 0, unread: 0 },
      drafts:    { total: 0, unread: 0 },
      scheduled: { total: 0, unread: 0 },
      trash:     { total: 0, unread: 0 },
      archive:   { total: 0, unread: 0 },
      all:       { total: 0, unread: 0 },
    };

    // Per-folder counts (non-deleted, non-trash)
    const folderRows = await all(`
      SELECT folder, is_read, COUNT(*) AS count
      FROM   email_messages
      WHERE  user_id = ? AND is_deleted = 0 AND folder != 'trash'
      GROUP  BY folder, is_read
    `, [userId]);

    for (const r of folderRows) {
      const f = r.folder;
      if (counts[f]) {
        counts[f].total += r.count;
        if (!r.is_read) counts[f].unread += r.count;
      }
      counts.all.total += r.count;
      if (!r.is_read) counts.all.unread += r.count;
    }

    // Trash: matches list() WHERE (folder='trash' OR is_deleted=1)
    const trashRows = await all(`
      SELECT is_read, COUNT(*) AS count
      FROM   email_messages
      WHERE  user_id = ? AND (folder = 'trash' OR is_deleted = 1)
      GROUP  BY is_read
    `, [userId]);
    for (const r of trashRows) {
      counts.trash.total += r.count;
      if (!r.is_read) counts.trash.unread += r.count;
    }

    // Starred: matches list() WHERE is_starred=1 AND is_deleted=0
    const starRows = await all(`
      SELECT is_read, COUNT(*) AS count
      FROM   email_messages
      WHERE  user_id = ? AND is_starred = 1 AND is_deleted = 0
      GROUP  BY is_read
    `, [userId]);
    for (const r of starRows) {
      counts.starred.total += r.count;
      if (!r.is_read) counts.starred.unread += r.count;
    }

    return counts;
  },

  /** Mark read / unread. */
  async markRead(id, userId, isRead = true) {
    return run(
      `UPDATE email_messages SET is_read = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
      [isRead ? 1 : 0, id, userId]
    );
  },

  /** Toggle star. */
  async markStarred(id, userId, isStarred = true) {
    return run(
      `UPDATE email_messages SET is_starred = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
      [isStarred ? 1 : 0, id, userId]
    );
  },

  /**
   * Move to Trash (soft delete).
   * Saves the original folder in the dedicated `original_folder` column so
   * restoreFromTrash can return the message to its exact original location.
   * Does NOT touch `scheduled_at` (reserved for scheduled-email functionality).
   */
  async moveToTrash(id, userId) {
    return run(`
      UPDATE email_messages
      SET  folder          = 'trash',
           is_deleted      = 1,
           original_folder = CASE
             WHEN folder NOT IN ('trash')
               AND (original_folder IS NULL OR original_folder = '')
             THEN folder
             ELSE original_folder
           END,
           updated_at      = datetime('now')
      WHERE id = ? AND user_id = ?
    `, [id, userId]);
  },

  /**
   * Restore from Trash — returns message to its original folder.
   * Uses the dedicated `original_folder` column (set by moveToTrash) with
   * status-based fallback. Does NOT touch `scheduled_at`.
   */
  async restoreFromTrash(id, userId) {
    const validFolders    = VALID_FOLDERS.filter(f => f !== 'trash' && f !== 'all');
    const validFoldersSql = validFolders.map(f => `'${f}'`).join(', ');

    return run(`
      UPDATE email_messages
      SET  folder = CASE
             WHEN original_folder IN (${validFoldersSql}) THEN original_folder
             WHEN status IN ('sent', 'delivered', 'queued', 'sending') THEN 'sent'
             WHEN status = 'draft' THEN 'drafts'
             ELSE 'inbox'
           END,
           is_deleted      = 0,
           original_folder = NULL,
           updated_at      = datetime('now')
      WHERE id = ? AND user_id = ?
    `, [id, userId]);
  },

  /** Move to Archive. */
  async moveToArchive(id, userId) {
    return run(
      `UPDATE email_messages SET folder = 'archive', is_archived = 1, updated_at = datetime('now') WHERE id = ? AND user_id = ?`,
      [id, userId]
    );
  },

  /**
   * Permanently delete — cleans up associated attachment files safely.
   * Checks whether any other email_messages row still references an attachment
   * before deleting from EMAIL_UPLOAD_DIR and email_attachments.
   */
  async permanentDelete(id, userId) {
    const msg = await get(
      `SELECT attachments FROM email_messages WHERE id = ? AND user_id = ?`,
      [id, userId]
    );
    if (!msg) return { changes: 0 };

    const result = await run(
      `DELETE FROM email_messages WHERE id = ? AND user_id = ?`,
      [id, userId]
    );

    // Best-effort file cleanup — never fail the delete if cleanup errors
    try {
      const attachArr = parseAttachments(msg.attachments);
      if (attachArr.length) {
        const fs   = require('fs');
        const path = require('path');
        const { EMAIL_UPLOAD_DIR } = require('../middleware/uploadMiddleware');
        const emailRoot = fs.existsSync(EMAIL_UPLOAD_DIR)
          ? fs.realpathSync(EMAIL_UPLOAD_DIR)
          : path.resolve(EMAIL_UPLOAD_DIR);

        // Load remaining messages with attachments to avoid deleting shared files
        const remainingMsgs = await all(
          `SELECT attachments FROM email_messages WHERE has_attachments = 1 AND attachments IS NOT NULL AND attachments != '[]'`
        );
        const referencedIds = new Set();
        const referencedFilenames = new Set();
        for (const rm of remainingMsgs) {
          for (const ra of parseAttachments(rm.attachments)) {
            if (ra.id) referencedIds.add(ra.id);
            if (ra.filename) referencedFilenames.add(ra.filename);
          }
        }

        for (const a of attachArr) {
          if (a.id && referencedIds.has(a.id)) continue;
          if (!a.id && a.filename && referencedFilenames.has(a.filename)) continue;

          if (a.id) {
            const attRec = await get(
              `SELECT id, rel_path, user_id FROM email_attachments WHERE id = ? AND user_id = ?`,
              [a.id, userId]
            );
            if (attRec) {
              const candidate = path.resolve(emailRoot, attRec.rel_path);
              if (candidate.startsWith(emailRoot + path.sep) && fs.existsSync(candidate)) {
                const realTarget = fs.realpathSync(candidate);
                if (realTarget.startsWith(emailRoot + path.sep)) {
                  try { fs.unlinkSync(realTarget); } catch (_) {}
                }
              }
              await run(`DELETE FROM email_attachments WHERE id = ? AND user_id = ?`, [attRec.id, userId]);
            }
          }
        }
      }
    } catch (_) {}

    return result;
  },

  /**
   * Save or update draft.
   * FIX #1: Works when to, subject, or body are empty — all fields optional for drafts.
   */
  async saveDraft({
    id         = null,
    userId,
    threadId   = null,
    toAddress  = '',
    cc         = '',
    bcc        = '',
    subject    = '',
    htmlBody   = '',
    textBody   = '',
    attachments = [],
  }) {
    const stored     = prepareAttachmentsForStorage(attachments);
    const attachJson = JSON.stringify(stored);

    if (id) {
      const existing = await get(
        `SELECT id FROM email_messages WHERE id = ? AND user_id = ? AND folder = 'drafts'`,
        [id, userId]
      );
      if (existing) {
        await run(`
          UPDATE email_messages
          SET  to_address     = ?,
               cc             = ?,
               bcc            = ?,
               subject        = ?,
               html_body      = ?,
               text_body      = ?,
               attachments    = ?,
               has_attachments = ?,
               updated_at     = datetime('now')
          WHERE id = ? AND user_id = ?
        `, [
          toAddress || '', cc || '', bcc || '', subject || '',
          htmlBody  || '', textBody || '', attachJson,
          stored.length > 0 ? 1 : 0,
          id, userId,
        ]);
        return id;
      }
    }

    const user = await get(`
      SELECT u.email, COALESCE(s.full_name, a.full_name, u.email) AS full_name
      FROM   users u
      LEFT JOIN students s ON s.user_id = u.id
      LEFT JOIN admins   a ON a.user_id = u.id
      WHERE  u.id = ?
    `, [userId]);

    const fromAddress = user?.email     || 'admin@fudportal.edu.ng';
    const fromName    = user?.full_name || 'Portal User';

    return this.create({
      userId,
      threadId,
      fromAddress,
      fromName,
      toAddress:      toAddress || '',
      cc,
      bcc,
      subject:        subject || '(No Subject)',
      htmlBody:       htmlBody || '',
      textBody:       textBody || '',
      folder:         'drafts',
      status:         'draft',
      isRead:         1,
      attachments:    stored,
      hasAttachments: stored.length > 0 ? 1 : 0,
    });
  },

  /**
   * Batch update messages.
   * Strictly validates integer-only IDs (rejects e.g. "12abc"), enforces max batch size 100,
   * preserves original_folder on trash/restore, and delegates permanent_delete to permanentDelete().
   */
  async batchUpdate(ids, userId, action) {
    if (!Array.isArray(ids) || !ids.length) return { updated: 0 };
    if (ids.length > 100) {
      throw Object.assign(new Error('Batch size cannot exceed 100 messages'), { statusCode: 400 });
    }

    const safeIds = [];
    for (const rawId of ids) {
      const str = String(rawId).trim();
      if (!/^\d+$/.test(str)) {
        throw Object.assign(new Error(`Invalid message ID in batch: ${rawId}`), { statusCode: 400 });
      }
      const num = Number(str);
      if (!Number.isSafeInteger(num) || num <= 0) {
        throw Object.assign(new Error(`Invalid message ID in batch: ${rawId}`), { statusCode: 400 });
      }
      safeIds.push(num);
    }

    const ALLOWED = new Set([
      'mark_read', 'mark_unread', 'star', 'unstar',
      'trash', 'restore', 'archive', 'permanent_delete',
    ]);
    if (!ALLOWED.has(action)) {
      throw Object.assign(new Error(`Unknown batch action: ${action}`), { statusCode: 400 });
    }

    if (action === 'permanent_delete') {
      let updated = 0;
      for (const id of safeIds) {
        const res = await this.permanentDelete(id, userId);
        updated += res?.changes || 0;
      }
      return { updated };
    }

    const validFolders    = VALID_FOLDERS.filter(f => f !== 'trash' && f !== 'all' && f !== 'starred');
    const validFoldersSql = validFolders.map(f => `'${f}'`).join(', ');
    const ph     = safeIds.map(() => '?').join(',');
    const params = [...safeIds, userId];
    let   sql    = '';

    switch (action) {
      case 'mark_read':
        sql = `UPDATE email_messages SET is_read = 1, updated_at = datetime('now') WHERE id IN (${ph}) AND user_id = ?`;
        break;
      case 'mark_unread':
        sql = `UPDATE email_messages SET is_read = 0, updated_at = datetime('now') WHERE id IN (${ph}) AND user_id = ?`;
        break;
      case 'star':
        sql = `UPDATE email_messages SET is_starred = 1, updated_at = datetime('now') WHERE id IN (${ph}) AND user_id = ?`;
        break;
      case 'unstar':
        sql = `UPDATE email_messages SET is_starred = 0, updated_at = datetime('now') WHERE id IN (${ph}) AND user_id = ?`;
        break;
      case 'trash':
        sql = `UPDATE email_messages SET folder = 'trash', is_deleted = 1, original_folder = CASE WHEN folder NOT IN ('trash') AND (original_folder IS NULL OR original_folder = '') THEN folder ELSE original_folder END, updated_at = datetime('now') WHERE id IN (${ph}) AND user_id = ?`;
        break;
      case 'restore':
        sql = `UPDATE email_messages SET folder = CASE WHEN original_folder IN (${validFoldersSql}) THEN original_folder WHEN status IN ('sent','delivered','queued','sending') THEN 'sent' WHEN status = 'draft' THEN 'drafts' ELSE 'inbox' END, is_deleted = 0, original_folder = NULL, updated_at = datetime('now') WHERE id IN (${ph}) AND user_id = ?`;
        break;
      case 'archive':
        sql = `UPDATE email_messages SET folder = 'archive', is_archived = 1, updated_at = datetime('now') WHERE id IN (${ph}) AND user_id = ?`;
        break;
    }

    const res = await run(sql, params);
    return { updated: res.changes };
  },
};

module.exports = EmailMessage;
