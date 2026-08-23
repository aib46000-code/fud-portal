'use strict';
/**
 * Migration 004: Phone Repair Services Module
 * Creates services, repair_bookings, and repair_credits tables and indexes.
 */
const { exec } = require('../db');
const logger = require('../../utils/logger');

const MIGRATION_SQL = `
  -- ── services ─────────────────────────────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS services (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    category    TEXT    NOT NULL,
    price       REAL    NOT NULL DEFAULT 0,
    description TEXT,
    createdAt   TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- ── repair_bookings ──────────────────────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS repair_bookings (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    userId         INTEGER NOT NULL,
    serviceId      INTEGER NOT NULL,
    phone_model    TEXT    NOT NULL,
    imei           TEXT,
    status         TEXT    NOT NULL DEFAULT 'pending'
                           CHECK(status IN ('pending', 'in_progress', 'completed', 'cancelled')),
    notes          TEXT,
    amount         REAL    NOT NULL DEFAULT 0,
    payment_status TEXT    NOT NULL DEFAULT 'pending',
    createdAt      TEXT    NOT NULL DEFAULT (datetime('now')),
    completedAt    TEXT,
    FOREIGN KEY (userId)    REFERENCES users(id)    ON DELETE CASCADE ON UPDATE CASCADE,
    FOREIGN KEY (serviceId) REFERENCES services(id) ON DELETE CASCADE ON UPDATE CASCADE
  );

  -- ── repair_credits ───────────────────────────────────────────────────────────
  CREATE TABLE IF NOT EXISTS repair_credits (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    provider     TEXT    NOT NULL,
    credit_type  TEXT    NOT NULL,
    balance      REAL    NOT NULL DEFAULT 0,
    last_updated TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  -- ── Performance Indexes ──────────────────────────────────────────────────────
  CREATE INDEX IF NOT EXISTS idx_repair_bookings_userId    ON repair_bookings(userId);
  CREATE INDEX IF NOT EXISTS idx_repair_bookings_serviceId ON repair_bookings(serviceId);
  CREATE INDEX IF NOT EXISTS idx_repair_bookings_status    ON repair_bookings(status);
  CREATE INDEX IF NOT EXISTS idx_repair_bookings_createdAt ON repair_bookings(createdAt);
  CREATE INDEX IF NOT EXISTS idx_services_category         ON services(category);
`;

async function up() {
  logger.info('[Migration 004] Creating Phone Repair tables and indexes...');
  await exec(MIGRATION_SQL);
  logger.info('[Migration 004] Phone Repair tables created successfully');
}

module.exports = { up, MIGRATION_SQL };

if (require.main === module) {
  up()
    .then(() => {
      console.log('✅ Migration 004 completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('❌ Migration 004 failed:', err);
      process.exit(1);
    });
}
