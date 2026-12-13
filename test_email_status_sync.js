'use strict';
/**
 * FUD Portal v1.1.8 — Isolated Email Message Status Synchronization Integration Tests
 *
 * Uses an isolated temporary SQLite database in os.tmpdir() via process.env.DB_PATH
 * and mocks provider.send in memory. Does NOT touch backend/database/fud_portal.db
 * or send real external emails.
 */

const fs      = require('fs');
const os      = require('os');
const path    = require('path');
const sqlite3 = require('sqlite3').verbose();

const tempDir    = fs.mkdtempSync(path.join(os.tmpdir(), 'fud-email-sync-test-'));
const tempDbPath = path.join(tempDir, 'isolated_email_sync.db');
const freshDbPath = path.join(tempDir, 'fresh_email_sync.db');

// Configure isolated DB_PATH BEFORE loading backend/database/db.js
process.env.DB_PATH = tempDbPath;

let passed = 0;
let failed = 0;

function testAssert(cond, name, detail = '') {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function seedLegacySchemaWithoutQueueId(dbFilePath) {
  return new Promise((resolve, reject) => {
    const raw = new sqlite3.Database(dbFilePath, (openErr) => {
      if (openErr) return reject(openErr);
      raw.serialize(() => {
        raw.run(`
          CREATE TABLE users (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT    NOT NULL,
            role          TEXT    NOT NULL DEFAULT 'student',
            is_active     INTEGER NOT NULL DEFAULT 1,
            is_verified   INTEGER NOT NULL DEFAULT 0,
            last_login    TEXT,
            login_count   INTEGER NOT NULL DEFAULT 0,
            created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
            updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
          )
        `);
        raw.run(`
          CREATE TABLE email_queue (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            to_address    TEXT    NOT NULL,
            subject       TEXT    NOT NULL,
            html_body     TEXT    NOT NULL DEFAULT '',
            text_body     TEXT    NOT NULL DEFAULT '',
            type          TEXT    NOT NULL DEFAULT 'general',
            priority      INTEGER NOT NULL DEFAULT 5,
            status        TEXT    NOT NULL DEFAULT 'pending'
                                  CHECK(status IN ('pending','sending','sent','failed')),
            retry_count   INTEGER NOT NULL DEFAULT 0,
            max_retries   INTEGER NOT NULL DEFAULT 3,
            last_error    TEXT,
            message_id    TEXT,
            meta          TEXT,
            scheduled_at  TEXT    NOT NULL DEFAULT (datetime('now')),
            next_retry_at TEXT,
            sent_at       TEXT,
            created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
            updated_at    TEXT    NOT NULL DEFAULT (datetime('now'))
          )
        `);
        raw.run(`
          CREATE TABLE email_messages (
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
            folder          TEXT NOT NULL DEFAULT 'inbox',
            status          TEXT NOT NULL DEFAULT 'received',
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
            updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
          )
        `);
        raw.run(
          `INSERT INTO users (id, email, password_hash, role, is_active, is_verified)
           VALUES (1, 'sender@fudportal.edu.ng', 'hash', 'admin', 1, 1)`
        );
        raw.run(
          `INSERT INTO email_messages
             (id, user_id, from_address, from_name, to_address, subject, html_body, text_body, folder, status, is_read)
           VALUES
             (9001, 1, 'sender@fudportal.edu.ng', 'Sender', 'same@example.com', 'Same Subject', '<p>Legacy</p>', 'Legacy', 'sent', 'queued', 1)`,
          (err) => {
            if (err) return reject(err);
            raw.close((closeErr) => (closeErr ? reject(closeErr) : resolve()));
          }
        );
      });
    });
  });
}

function invokeSendComposed(emailController, { userId, to, subject, textBody }) {
  return new Promise((resolve, reject) => {
    const req = {
      user: { id: userId },
      ip: '127.0.0.1',
      body: { to, subject, text_body: textBody },
    };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(payload) { resolve({ status: this.statusCode, body: payload }); return this; },
    };
    emailController.sendComposed(req, res, reject).catch(reject);
  });
}

(async () => {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║  FUD Portal — Isolated Email Status Sync Integration Tests   ║');
  console.log('╚══════════════════════════════════════════════════════════════╝');
  console.log(`  Isolated test DB: ${tempDbPath}\n`);

  let dbMod = null;

  try {
    // ── 1. Migration on existing pre-queue_id DB + idempotent re-run ─────────
    console.log('1. Database Migration & Idempotency Tests');
    await seedLegacySchemaWithoutQueueId(tempDbPath);

    dbMod = require('./backend/database/db');
    await dbMod.initialize();

    // Confirm re-running runMigration() does not error even when column + index exist
    let rerunError = null;
    try {
      await dbMod.runMigration();
      await dbMod.runMigration();
    } catch (e) {
      rerunError = e;
    }
    testAssert(!rerunError, 'Re-running runMigration() multiple times succeeds without error', rerunError?.message);

    const cols = await dbMod.all('PRAGMA table_info(email_messages)');
    const queueCol = cols.find(c => c.name === 'queue_id');
    testAssert(Boolean(queueCol) && queueCol.notnull === 0, 'email_messages has nullable queue_id column');

    const idxList = await dbMod.all('PRAGMA index_list(email_messages)');
    const queueIdx = idxList.find(i => i.name === 'idx_email_msg_queue_id');
    testAssert(Boolean(queueIdx) && queueIdx.unique === 1, 'idx_email_msg_queue_id partial unique index exists');

    // Verify legacy record without queue_id was preserved intact
    const legacyBefore = await dbMod.get('SELECT * FROM email_messages WHERE id = 9001');
    testAssert(
      legacyBefore && legacyBefore.queue_id === null && legacyBefore.status === 'queued',
      'Pre-existing message without queue_id preserved intact (queue_id=NULL, status=queued)'
    );

    // Also verify fresh DB creation via child script against freshDbPath
    const { execFileSync } = require('child_process');
    const freshCheckScript = `
      process.env.DB_PATH = ${JSON.stringify(freshDbPath)};
      const db = require('./backend/database/db');
      (async () => {
        await db.initialize();
        await db.runMigration();
        const cols = await db.all('PRAGMA table_info(email_messages)');
        const idxList = await db.all('PRAGMA index_list(email_messages)');
        const hasCol = cols.some(c => c.name === 'queue_id' && c.notnull === 0);
        const hasIdx = idxList.some(i => i.name === 'idx_email_msg_queue_id' && i.unique === 1);
        console.log(JSON.stringify({ hasCol, hasIdx }));
        process.exit(hasCol && hasIdx ? 0 : 1);
      })();
    `;
    const freshOut = execFileSync(process.execPath, ['-e', freshCheckScript], {
      cwd: __dirname,
      encoding: 'utf8',
    });
    const freshParsed = JSON.parse(freshOut.trim().split('\n').pop());
    testAssert(
      freshParsed.hasCol && freshParsed.hasIdx,
      'Fresh database creation + re-run creates queue_id column and idx_email_msg_queue_id idempotently'
    );

    // ── 2. Load real controller, models, service, and mock provider ──────────
    const emailProviders  = require('./backend/services/emailProviders');
    const emailController = require('./backend/controllers/emailController');
    const emailService    = require('./backend/services/emailService');
    const EmailQueue      = require('./backend/models/EmailQueue');

    const provider = emailProviders.getProvider();
    let providerImpl = async () => ({ messageId: 'mock-ok', previewUrl: null });
    provider.send = async (opts) => providerImpl(opts);

    // ── 3. Identical recipients & subjects store exact queue_id ──────────────
    console.log('\n2. Identical Recipient & Subject Queueing via sendComposed()');
    providerImpl = async () => { throw new Error('Simulated provider outage during send'); };

    const resA = await invokeSendComposed(emailController, {
      userId: 1,
      to: 'same@example.com',
      subject: 'Same Subject',
      textBody: 'Message body A',
    });
    const resB = await invokeSendComposed(emailController, {
      userId: 1,
      to: 'same@example.com',
      subject: 'Same Subject',
      textBody: 'Message body B',
    });

    const msgAId   = resA.body?.data?.id;
    const queueIdA = resA.body?.data?.queueId;
    const msgBId   = resB.body?.data?.id;
    const queueIdB = resB.body?.data?.queueId;

    testAssert(resA.status === 201 && resB.status === 201, 'Both fallback sends queued cleanly (201)');
    testAssert(
      Number.isInteger(queueIdA) && Number.isInteger(queueIdB) && queueIdA !== queueIdB,
      'Distinct queue IDs generated for identical recipient/subject emails'
    );

    const dbMsgA = await dbMod.get('SELECT * FROM email_messages WHERE id = ?', [msgAId]);
    const dbMsgB = await dbMod.get('SELECT * FROM email_messages WHERE id = ?', [msgBId]);
    testAssert(dbMsgA && dbMsgA.queue_id === queueIdA, 'email_messages record A stores exact queueIdA');
    testAssert(dbMsgB && dbMsgB.queue_id === queueIdB, 'email_messages record B stores exact queueIdB');

    // Verify UNIQUE partial index rejects duplicate non-null queue_id
    let dupErr = null;
    try {
      await dbMod.run(
        `INSERT INTO email_messages
           (user_id, from_address, to_address, subject, folder, status, queue_id)
         VALUES (1, 'sender@fudportal.edu.ng', 'dup@example.com', 'Dup', 'sent', 'queued', ?)`,
        [queueIdA]
      );
    } catch (e) {
      dupErr = e;
    }
    testAssert(
      Boolean(dupErr && /UNIQUE/i.test(dupErr.message)),
      'Partial unique index rejects duplicate non-null queue_id'
    );

    // ── 4. Success delivery updates ONLY matching message ────────────────────
    console.log('\n3. Successful Delivery Sync');
    // Delay jobB so processQueue() only delivers jobA right now
    await dbMod.run(
      `UPDATE email_queue SET scheduled_at = datetime('now', '+1 hour') WHERE id = ?`,
      [queueIdB]
    );

    providerImpl = async () => ({ messageId: 'delivered-msg-a', previewUrl: null });
    await emailService.processQueue();

    const jobAAfter    = await EmailQueue.findById(queueIdA);
    const msgAAfter    = await dbMod.get('SELECT status FROM email_messages WHERE id = ?', [msgAId]);
    const msgBAfterA   = await dbMod.get('SELECT status FROM email_messages WHERE id = ?', [msgBId]);
    const legacyAfterA = await dbMod.get('SELECT status FROM email_messages WHERE id = 9001');

    testAssert(jobAAfter && jobAAfter.status === 'sent', 'email_queue job A marked sent');
    testAssert(msgAAfter && msgAAfter.status === 'sent', 'Matching email_messages A updated to sent');
    testAssert(
      msgBAfterA && msgBAfterA.status === 'queued',
      'Non-matching email_messages B with identical recipient/subject remained queued'
    );
    testAssert(
      legacyAfterA && legacyAfterA.status === 'queued',
      'Existing message without queue_id remained intact (queued)'
    );

    // ── 5. Transient retry vs permanent failure updates ONLY matching message ─
    console.log('\n4. Retry Preservation & Permanent Failure Sync');
    providerImpl = async () => { throw new Error('Simulated transient/permanent delivery error'); };
    const resD = await invokeSendComposed(emailController, {
      userId: 1,
      to: 'same@example.com',
      subject: 'Same Subject',
      textBody: 'Message body D (scheduled later)',
    });
    const msgDId   = resD.body?.data?.id;
    const queueIdD = resD.body?.data?.queueId;

    // Schedule jobD into the future; make jobB due now
    await dbMod.run(
      `UPDATE email_queue SET scheduled_at = datetime('now', '+1 hour') WHERE id = ?`,
      [queueIdD]
    );
    await dbMod.run(
      `UPDATE email_queue SET scheduled_at = datetime('now', '-1 minute') WHERE id = ?`,
      [queueIdB]
    );

    // Attempt 1 (transient failure: retry_count goes 0 -> 1 < max_retries)
    await emailService.processQueue();
    const jobBT1 = await EmailQueue.findById(queueIdB);
    const msgBT1 = await dbMod.get('SELECT status FROM email_messages WHERE id = ?', [msgBId]);
    testAssert(
      jobBT1.status === 'pending' && jobBT1.retry_count === 1 && Boolean(jobBT1.next_retry_at),
      'Transient failure preserves pending status, increments retry_count, and sets backoff next_retry_at'
    );
    testAssert(
      msgBT1.status === 'queued',
      'Message B remains queued while retries remain'
    );

    // Confirm future scheduled jobD was NOT sent or failed
    const jobDAfterT1 = await EmailQueue.findById(queueIdD);
    testAssert(jobDAfterT1.status === 'pending' && jobDAfterT1.retry_count === 0, 'Future scheduled job D untouched');

    // Final attempt (exhaust retries: retry_count = max_retries - 1, next_retry_at = now)
    await dbMod.run(
      `UPDATE email_queue SET retry_count = max_retries - 1, next_retry_at = datetime('now', '-1 minute') WHERE id = ?`,
      [queueIdB]
    );
    await emailService.processQueue();

    const jobBFinal    = await EmailQueue.findById(queueIdB);
    const msgBFinal    = await dbMod.get('SELECT status FROM email_messages WHERE id = ?', [msgBId]);
    const msgDFinal    = await dbMod.get('SELECT status FROM email_messages WHERE id = ?', [msgDId]);
    const legacyFinal  = await dbMod.get('SELECT status FROM email_messages WHERE id = 9001');

    testAssert(jobBFinal.status === 'failed', 'email_queue job B marked failed after max retries');
    testAssert(msgBFinal.status === 'failed', 'Matching email_messages B updated to failed on permanent failure');
    testAssert(
      msgDFinal.status === 'queued',
      'Other queued message D with identical recipient/subject remained queued'
    );
    testAssert(
      legacyFinal.status === 'queued',
      'Existing message without queue_id remained intact after permanent failure'
    );

    // ── 6. Status-sync DB error after delivery cannot trigger another send ───
    console.log('\n5. Status-Sync DB Error Safety (No Duplicate Send)');
    const resC = await invokeSendComposed(emailController, {
      userId: 1,
      to: 'syncerr@example.com',
      subject: 'Sync Error Safety Subject',
      textBody: 'Message body C',
    });
    const msgCId   = resC.body?.data?.id;
    const queueIdC = resC.body?.data?.queueId;

    // Trigger simulates a DB failure specifically when updating email_messages for queueIdC
    await dbMod.run(`
      CREATE TRIGGER trg_fail_msg_sync_c
      BEFORE UPDATE ON email_messages
      WHEN NEW.queue_id = ${Number(queueIdC)}
      BEGIN
        SELECT RAISE(ABORT, 'Simulated email_messages sync DB failure');
      END
    `);

    let sendCallsC = 0;
    providerImpl = async (opts) => {
      if (opts.to === 'syncerr@example.com') sendCallsC++;
      return { messageId: 'delivered-msg-c', previewUrl: null };
    };

    let workerThrew = false;
    try {
      await emailService.processQueue();
    } catch (_) {
      workerThrew = true;
    }

    const jobCAfter1 = await EmailQueue.findById(queueIdC);
    const msgCAfter1 = await dbMod.get('SELECT status FROM email_messages WHERE id = ?', [msgCId]);

    testAssert(!workerThrew, 'Worker handles status-sync DB failure gracefully without throwing');
    testAssert(sendCallsC === 1, 'Job C delivered once on initial worker pass');
    testAssert(jobCAfter1.status === 'sent' && jobCAfter1.retry_count === 0, 'Job C remains sent with retry_count=0 despite sync error');
    testAssert(msgCAfter1.status === 'queued', 'Trigger confirmed sync DB failure occurred on email_messages C');

    // Run worker a second time — must NOT send Job C again
    await emailService.processQueue();
    testAssert(sendCallsC === 1, 'Subsequent processQueue() does NOT trigger another email send for Job C');

    await dbMod.run('DROP TRIGGER IF EXISTS trg_fail_msg_sync_c');

  } finally {
    // Allow any pending SQLite operations to settle and remove temp files cleanly
    if (dbMod && dbMod.db) {
      process.removeAllListeners('exit');
      await new Promise((res) => dbMod.db.close(() => res()));
    }
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }

  console.log('\n════════════════════════════════════════════════════════════════');
  console.log(`ISOLATED SYNC TEST RESULTS: ${passed} passed, ${failed} failed (total: ${passed + failed})`);
  console.log('════════════════════════════════════════════════════════════════');

  process.exit(failed > 0 ? 1 : 0);
})();
