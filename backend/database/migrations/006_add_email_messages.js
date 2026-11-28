'use strict';
/**
 * Migration 006: Add Email Messages Table & Indexes for Webmail Workspace
 * FUD Portal – v1.1.6
 *
 * Persists user email messages, drafts, sent items, read/starred states,
 * attachments, and conversation threads.
 */

async function up(db) {
  return new Promise((resolve, reject) => {
    db.serialize(() => {
      // 1. Create email_messages table
      db.run(`
        CREATE TABLE IF NOT EXISTS email_messages (
          id              INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id         INTEGER NOT NULL,
          thread_id       TEXT,
          message_id      TEXT,
          from_address    TEXT NOT NULL,
          from_name       TEXT NOT NULL DEFAULT '',
          to_address      TEXT NOT NULL,
          cc              TEXT,
          bcc             TEXT,
          subject         TEXT NOT NULL DEFAULT '',
          html_body       TEXT NOT NULL DEFAULT '',
          text_body       TEXT NOT NULL DEFAULT '',
          folder          TEXT NOT NULL DEFAULT 'inbox'
                          CHECK(folder IN ('inbox', 'sent', 'drafts', 'trash', 'archive', 'scheduled', 'all')),
          status          TEXT NOT NULL DEFAULT 'received'
                          CHECK(status IN ('draft', 'queued', 'sending', 'sent', 'delivered', 'failed', 'received')),
          is_read         INTEGER NOT NULL DEFAULT 0,
          is_starred      INTEGER NOT NULL DEFAULT 0,
          is_archived     INTEGER NOT NULL DEFAULT 0,
          is_deleted      INTEGER NOT NULL DEFAULT 0,
          has_attachments INTEGER NOT NULL DEFAULT 0,
          attachments     TEXT DEFAULT '[]',
          reply_to_id     INTEGER,
          scheduled_at    TEXT,
          sent_at         TEXT,
          received_at     TEXT,
          created_at      TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (user_id)     REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (reply_to_id) REFERENCES email_messages(id) ON DELETE SET NULL
        )
      `, (err) => {
        if (err) return reject(err);
      });

      // 2. Create performance indexes
      const indexes = [
        `CREATE INDEX IF NOT EXISTS idx_email_msg_user_id     ON email_messages(user_id)`,
        `CREATE INDEX IF NOT EXISTS idx_email_msg_folder      ON email_messages(user_id, folder)`,
        `CREATE INDEX IF NOT EXISTS idx_email_msg_thread_id   ON email_messages(thread_id)`,
        `CREATE INDEX IF NOT EXISTS idx_email_msg_is_read     ON email_messages(user_id, is_read)`,
        `CREATE INDEX IF NOT EXISTS idx_email_msg_is_starred  ON email_messages(user_id, is_starred)`,
        `CREATE INDEX IF NOT EXISTS idx_email_msg_is_deleted  ON email_messages(user_id, is_deleted)`,
        `CREATE INDEX IF NOT EXISTS idx_email_msg_created_at  ON email_messages(created_at)`,
        `CREATE INDEX IF NOT EXISTS idx_email_msg_to_addr     ON email_messages(to_address)`,
        `CREATE INDEX IF NOT EXISTS idx_email_msg_from_addr   ON email_messages(from_address)`,
      ];

      let count = indexes.length;
      indexes.forEach((sql) => {
        db.run(sql, (err) => {
          if (err) return reject(err);
          count--;
          if (count === 0) resolve();
        });
      });
    });
  });
}

async function down(db) {
  return new Promise((resolve, reject) => {
    db.run(`DROP TABLE IF EXISTS email_messages`, (err) => {
      if (err) return reject(err);
      resolve();
    });
  });
}

module.exports = { up, down };
