'use strict';
/**
 * Migration 005: Phone Repair AI Troubleshooter Integration
 * Adds problem_type, incident, ai_assessment, ai_possible_causes,
 * ai_recommended_action, and ai_urgency columns to repair_bookings.
 */
const { all, run } = require('../db');
const logger = require('../../utils/logger');

const ADD_COLUMNS = [
  { table: 'repair_bookings', column: 'problem_type',          sql: `ALTER TABLE repair_bookings ADD COLUMN problem_type TEXT` },
  { table: 'repair_bookings', column: 'incident',              sql: `ALTER TABLE repair_bookings ADD COLUMN incident TEXT` },
  { table: 'repair_bookings', column: 'ai_assessment',          sql: `ALTER TABLE repair_bookings ADD COLUMN ai_assessment TEXT` },
  { table: 'repair_bookings', column: 'ai_possible_causes',     sql: `ALTER TABLE repair_bookings ADD COLUMN ai_possible_causes TEXT` },
  { table: 'repair_bookings', column: 'ai_recommended_action', sql: `ALTER TABLE repair_bookings ADD COLUMN ai_recommended_action TEXT` },
  { table: 'repair_bookings', column: 'ai_urgency',            sql: `ALTER TABLE repair_bookings ADD COLUMN ai_urgency TEXT` },
];

async function up() {
  logger.info('[Migration 005] Adding AI Troubleshooter columns to repair_bookings...');
  for (const m of ADD_COLUMNS) {
    try {
      const info = await all(`PRAGMA table_info(${m.table})`);
      const exists = info.some(col => col.name === m.column);
      if (!exists) {
        await run(m.sql);
        logger.info(`[Migration 005] Added column: ${m.table}.${m.column}`);
      }
    } catch (err) {
      logger.error(`[Migration 005] Error adding column ${m.table}.${m.column}: ${err.message}`);
      throw err;
    }
  }
  logger.info('[Migration 005] Migration completed successfully');
}

module.exports = { up, ADD_COLUMNS };

if (require.main === module) {
  up()
    .then(() => {
      console.log('✅ Migration 005 completed successfully.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('❌ Migration 005 failed:', err);
      process.exit(1);
    });
}
