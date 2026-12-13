'use strict';

const { run, get, all: dbAll } = require('../database/db');
const R = require('../utils/response');
const logger = require('../utils/logger');
const xlsx = require('xlsx');
const { logActivity } = require('../database/db');

exports.listSubjects = async (req, res, next) => {
  try {
    const subjects = await dbAll('SELECT * FROM subjects ORDER BY name ASC');
    return R.success(res, subjects);
  } catch(e) { next(e); }
};

exports.createSubject = async (req, res, next) => {
  try {
    const { name, code, description } = req.body;
    if(!name || !code) return R.error(res, 'Name and code are required', 400);
    
    const existing = await get('SELECT id FROM subjects WHERE name=? OR code=?', [name, code]);
    if(existing) return R.error(res, 'Subject with this name or code already exists', 409);
    
    const r = await run('INSERT INTO subjects (name, code, description) VALUES (?, ?, ?)', [name, code, description||'']);
    const newSubj = await get('SELECT * FROM subjects WHERE id=?', [r.lastID]);
    
    await logActivity({ userId: req.user.id, action: 'CREATE_SUBJECT', entityType: 'subject', entityId: r.lastID, description: `Created subject ${name}`, ipAddress: req.ip });
    return R.created(res, newSubj, 'Subject created');
  } catch(e) { next(e); }
};

exports.deleteSubject = async (req, res, next) => {
  try {
    const id = +req.params.id;
    const subj = await get('SELECT id FROM subjects WHERE id=?', [id]);
    if(!subj) return R.notFound(res, 'Subject not found');
    await run('DELETE FROM subjects WHERE id=?', [id]);
    return R.success(res, null, 'Subject deleted');
  } catch(e) { next(e); }
};

exports.listQuestionBank = async (req, res, next) => {
  try {
    const { subjectId } = req.params;
    const questions = await dbAll('SELECT * FROM question_bank WHERE subject_id = ? ORDER BY id DESC', [subjectId]);
    return R.success(res, questions);
  } catch(e) { next(e); }
};

exports.deleteBankQuestion = async (req, res, next) => {
  try {
    await run('DELETE FROM question_bank WHERE id=?', [+req.params.qid]);
    return R.success(res, null, 'Question deleted');
  } catch(e) { next(e); }
};

// ── Spreadsheet safety limits ────────────────────────────────────
const XLSX_MAX_FILE_SIZE   = 10 * 1024 * 1024; // 10 MB
const XLSX_MAX_ROWS        = 10000;
const XLSX_MAX_SHEETS      = 10;

// XLSX/XLS magic bytes: PK (ZIP/XLSX) or 0xD0CF (OLE2/XLS)
function isValidSpreadsheetSignature(buffer) {
  if (!buffer || buffer.length < 4) return false;
  // XLSX (ZIP): starts with PK\x03\x04
  if (buffer[0] === 0x50 && buffer[1] === 0x4B && buffer[2] === 0x03 && buffer[3] === 0x04) return true;
  // XLS (OLE2): starts with 0xD0CF11E0
  if (buffer[0] === 0xD0 && buffer[1] === 0xCF && buffer[2] === 0x11 && buffer[3] === 0xE0) return true;
  return false;
}

exports.importQuestions = async (req, res, next) => {
  try {
    const { subjectId } = req.params;
    if(!req.file) {
      return R.error(res, 'No file uploaded', 400);
    }

    // FIX: Validate file size
    if (req.file.buffer.length > XLSX_MAX_FILE_SIZE) {
      return R.error(res, `File too large. Maximum allowed size is ${XLSX_MAX_FILE_SIZE / 1024 / 1024} MB`, 400);
    }

    // FIX: Validate file signature (magic bytes)
    if (!isValidSpreadsheetSignature(req.file.buffer)) {
      return R.error(res, 'Invalid file format. Please upload a valid .xlsx or .xls spreadsheet', 400);
    }
    
    const subject = await get('SELECT id FROM subjects WHERE id=?', [subjectId]);
    if(!subject) return R.error(res, 'Subject not found', 404);
    
    let workbookMeta;
    try {
      workbookMeta = xlsx.read(req.file.buffer, { type: 'buffer', bookSheets: true });
    } catch (parseErr) {
      return R.error(res, 'Failed to parse spreadsheet file. The file may be corrupted or in an unsupported format', 400);
    }

    const sheetNames = Array.isArray(workbookMeta && workbookMeta.SheetNames)
      ? workbookMeta.SheetNames
      : [];

    // FIX: Limit number of worksheets before parsing worksheet contents
    if (sheetNames.length > XLSX_MAX_SHEETS) {
      return R.error(res, `Spreadsheet has too many worksheets (${sheetNames.length}). Maximum allowed: ${XLSX_MAX_SHEETS}`, 400);
    }

    let rows = [];
    if (sheetNames.length > 0) {
      let workbook;
      try {
        workbook = xlsx.read(req.file.buffer, {
          type: 'buffer',
          sheets: 0,
          sheetRows: XLSX_MAX_ROWS + 2,
        });
      } catch (parseErr) {
        return R.error(res, 'Failed to parse spreadsheet file. The file may be corrupted or in an unsupported format', 400);
      }

      const sheetName = (workbook.SheetNames && workbook.SheetNames[0]) || sheetNames[0];
      rows = xlsx.utils.sheet_to_json(workbook.Sheets ? workbook.Sheets[sheetName] : undefined);
    }

    // FIX: Limit number of rows
    if (rows.length > XLSX_MAX_ROWS) {
      return R.error(res, `Spreadsheet has too many rows (${rows.length}). Maximum allowed: ${XLSX_MAX_ROWS}`, 400);
    }
    
    let imported = 0, duplicate = 0, invalid = 0;
    const errors = [];
    
    await run('BEGIN TRANSACTION');
    try {
      const existingQs = await dbAll('SELECT question_text FROM question_bank WHERE subject_id=?', [subjectId]);
      const existingSet = new Set(existingQs.map(q => String(q.question_text).trim().toLowerCase()));
      
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const qText = String(row.question_text || row.Question || row.question || '').trim();
        const correct = String(row.correct_answer || row.Correct || row.Answer || '').trim();
        
        if (!qText || !correct) {
          invalid++;
          errors.push(`Row ${i+2}: Missing question text or correct answer`);
          continue;
        }
        
        const isDup = existingSet.has(qText.toLowerCase());
        
        if (isDup) {
          duplicate++;
          errors.push(`Row ${i+2}: Duplicate question text`);
          continue;
        }
        
        const qType = String(row.question_type || row.Type || 'mcq').trim().toLowerCase();
        const optA = String(row.option_a || row.A || '');
        const optB = String(row.option_b || row.B || '');
        const optC = String(row.option_c || row.C || '');
        const optD = String(row.option_d || row.D || '');
        const image = String(row.image_url || row.Image || '');
        const explanation = String(row.explanation || row.Explanation || '');
        const diff = String(row.difficulty || row.Difficulty || 'medium');
        
        await run(`
          INSERT INTO question_bank 
          (subject_id, question_text, question_type, option_a, option_b, option_c, option_d, correct_answer, image_url, explanation, difficulty)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [subjectId, qText, qType, optA, optB, optC, optD, correct, image, explanation, diff]);
        
        existingSet.add(qText.toLowerCase());
        imported++;
      }
      
      await run('COMMIT');
    } catch(err) {
      await run('ROLLBACK');
      logger.error(`[Subject] Import DB error: ${err.message}`, { stack: err.stack });
      return R.error(res, 'Database error during import. Transaction rolled back.', 500);
    }
    
    try {
      await logActivity({ userId: req.user.id, action: 'IMPORT_QUESTIONS', entityType: 'subject', entityId: subjectId, description: `Imported ${imported} questions`, ipAddress: req.ip });
    } catch(err) {
      logger.error(`[Subject] Post-import logActivity error: ${err.message}`);
      throw err;
    }
    
    const payload = {
      success: true,
      message: 'Import completed',
      data: {
        total_rows: rows.length,
        imported_rows: imported,
        skipped_rows: duplicate + invalid,
        duplicate_rows: duplicate,
        invalid_rows: invalid,
        error_messages: errors.slice(0, 50)
      }
    };
    
    return res.status(200).json(payload);
  } catch(e) {
    next(e);
  }
};

// -- ADD MANUAL QUESTION ------------------------------------------------------
exports.addBankQuestion = async (req, res, next) => {
  try {
    const subjectId = +req.params.subjectId;
    const { question_text, question_type = 'mcq', options, correct_answer } = req.body;
    
    if (!question_text || !options || !correct_answer) {
      return res.status(400).json({ success: false, message: 'Missing required fields' });
    }

    const { run } = require('../database/db');
    const result = await run(`
      INSERT INTO question_bank (subject_id, question_text, question_type, option_a, option_b, option_c, option_d, correct_answer)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [subjectId, question_text, question_type, options.A || '', options.B || '', options.C || '', options.D || '', correct_answer]);
    
    return res.status(201).json({ success: true, message: 'Question added', data: { id: result.lastID } });
  } catch (err) { next(err); }
};
