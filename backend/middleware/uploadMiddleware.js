'use strict';
/**
 * Upload Middleware – FUD Portal
 * Multer: Images, Videos, Audio, PDF, ZIP, Documents
 * Per-type size limits + strict MIME validation + magic-byte validation
 */
const path   = require('path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Dedicated protected directory for private email attachments (outside public UPLOAD_DIR)
const EMAIL_UPLOAD_DIR = process.env.EMAIL_UPLOAD_DIR || path.join(path.dirname(UPLOAD_DIR), 'private_email_uploads');
if (!fs.existsSync(EMAIL_UPLOAD_DIR)) fs.mkdirSync(EMAIL_UPLOAD_DIR, { recursive: true });

// SECURITY: Assert EMAIL_UPLOAD_DIR is never inside the public UPLOAD_DIR
const _resolvedUploadDir = path.resolve(UPLOAD_DIR);
const _resolvedEmailDir  = path.resolve(EMAIL_UPLOAD_DIR);
if (_resolvedEmailDir.startsWith(_resolvedUploadDir + path.sep) || _resolvedEmailDir === _resolvedUploadDir) {
  throw new Error(
    `SECURITY ERROR: EMAIL_UPLOAD_DIR (${_resolvedEmailDir}) must NOT be inside UPLOAD_DIR (${_resolvedUploadDir}). ` +
    `Set EMAIL_UPLOAD_DIR to a directory outside the public uploads folder.`
  );
}

// ── Magic bytes for MIME signature validation ────────────────────────
// Maps MIME type → one or more valid magic-byte prefixes (Buffer comparison)
const MAGIC_BYTES = {
  'image/jpeg':  [Buffer.from([0xFF, 0xD8, 0xFF])],
  'image/png':   [Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])],
  'image/gif':   [Buffer.from('GIF87a'), Buffer.from('GIF89a')],
  'image/webp':  [Buffer.from('RIFF')],                 // bytes 0-3; bytes 8-11 should be 'WEBP' (checked separately)
  'image/bmp':   [Buffer.from([0x42, 0x4D])],
  'image/tiff':  [Buffer.from([0x49, 0x49, 0x2A, 0x00]), Buffer.from([0x4D, 0x4D, 0x00, 0x2A])],
  'application/pdf': [Buffer.from('%PDF')],
  'application/zip':              [Buffer.from([0x50, 0x4B, 0x03, 0x04])],
  'application/x-zip-compressed': [Buffer.from([0x50, 0x4B, 0x03, 0x04])],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':   [Buffer.from([0x50, 0x4B, 0x03, 0x04])],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':         [Buffer.from([0x50, 0x4B, 0x03, 0x04])],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': [Buffer.from([0x50, 0x4B, 0x03, 0x04])],
  'application/msword':       [Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])],
  'application/vnd.ms-excel': [Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])],
  'application/vnd.ms-powerpoint': [Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])],
  'audio/mpeg': [Buffer.from([0xFF, 0xFB]), Buffer.from([0xFF, 0xF3]), Buffer.from([0xFF, 0xF2]), Buffer.from([0x49, 0x44, 0x33])],
  'audio/wav':  [Buffer.from('RIFF')],
  'audio/x-wav':[Buffer.from('RIFF')],
  'video/mp4':  [Buffer.from([0x00, 0x00, 0x00])],  // ftyp box — partial check
  // text/plain, text/csv, audio/ogg, video/webm, video/ogg: skip (no reliable single magic)
};

/**
 * Validate file magic bytes against the declared MIME type.
 * Returns null on success, or an Error on mismatch.
 */
async function checkMagicBytes(filePath, mimetype) {
  const magic = MAGIC_BYTES[mimetype];
  if (!magic) return null; // No magic defined for this MIME — skip check

  let header;
  try {
    const fd = await fs.promises.open(filePath, 'r');
    header = Buffer.alloc(16);
    await fd.read(header, 0, 16, 0);
    await fd.close();
  } catch (e) {
    return new Error(`Could not read file for signature validation: ${e.message}`);
  }

  for (const sig of magic) {
    if (header.slice(0, sig.length).equals(sig)) return null; // ✓ Match
  }

  // Special check: WEBP — bytes 8-11 must be 'WEBP'
  if (mimetype === 'image/webp') {
    if (header.slice(0, 4).equals(Buffer.from('RIFF')) &&
        header.slice(8, 12).equals(Buffer.from('WEBP'))) return null;
  }

  return new Error(`File signature does not match declared MIME type "${mimetype}". Upload rejected.`);
}

module.exports.checkMagicBytes = checkMagicBytes;

// ── Allowed MIME types & size limits per category ──────────────────
const TYPES = {
  image: {
    // SECURITY: SVG removed — can contain embedded XSS/JavaScript payloads
    mimes: ['image/jpeg','image/png','image/webp','image/gif','image/bmp','image/tiff'],
    maxBytes: 15 * 1024 * 1024,   // 15 MB
    exts: ['.jpg','.jpeg','.png','.webp','.gif','.bmp','.tiff','.tif'],
  },
  video: {
    mimes: ['video/mp4','video/webm','video/ogg','video/quicktime','video/x-msvideo','video/x-ms-wmv','video/mpeg'],
    maxBytes: 200 * 1024 * 1024,  // 200 MB
    exts: ['.mp4','.webm','.ogv','.mov','.avi','.wmv','.mpeg','.mpg'],
  },
  audio: {
    mimes: ['audio/mpeg','audio/ogg','audio/wav','audio/mp4','audio/aac','audio/flac','audio/x-wav','audio/webm'],
    maxBytes: 50 * 1024 * 1024,   // 50 MB
    exts: ['.mp3','.ogg','.wav','.m4a','.aac','.flac','.weba'],
  },
  document: {
    mimes: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain','text/csv',
    ],
    maxBytes: 50 * 1024 * 1024,   // 50 MB
    exts: ['.pdf','.doc','.docx','.xls','.xlsx','.ppt','.pptx','.txt','.csv'],
  },
  archive: {
    mimes: [
      'application/zip',
      'application/x-zip-compressed',
      'application/x-tar',
      'application/gzip',
      // SECURITY: RAR/7z removed — less common, harder to validate safely
    ],
    maxBytes: 50 * 1024 * 1024,   // 50 MB (reduced from 100MB)
    exts: ['.zip','.tar','.gz'],
  },
};

// Build flat lookup maps
const MIME_TO_CATEGORY = {};
const ALL_ALLOWED_MIMES = new Set();
const MAX_SINGLE_FILE   = 200 * 1024 * 1024; // hard cap 200 MB

for (const [cat, cfg] of Object.entries(TYPES)) {
  for (const m of cfg.mimes) {
    MIME_TO_CATEGORY[m] = cat;
    ALL_ALLOWED_MIMES.add(m);
  }
}

// ── Disk storage: date-subfolder + UUID filename ───────────────────
const storage = multer.diskStorage({
  destination(req, file, cb) {
    const today = new Date().toISOString().slice(0, 10);
    const dir   = path.join(UPLOAD_DIR, today);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename(req, file, cb) {
    const ext  = path.extname(file.originalname).toLowerCase();
    cb(null, `${uuidv4()}${ext}`);
  },
});

// ── File filter: MIME type + extension double-check ────────────────
const fileFilter = (req, file, cb) => {
  const mime = file.mimetype.toLowerCase();
  const ext  = path.extname(file.originalname).toLowerCase();

  if (!ALL_ALLOWED_MIMES.has(mime)) {
    return cb(Object.assign(
      new Error(`File type "${mime}" is not allowed. Allowed: images, videos, audio, PDF, documents, ZIP.`),
      { code: 'INVALID_TYPE' }
    ), false);
  }

  // Ensure extension matches the declared category
  const cat = MIME_TO_CATEGORY[mime];
  if (cat && !TYPES[cat].exts.includes(ext)) {
    return cb(Object.assign(
      new Error(`File extension "${ext}" does not match type "${mime}"`),
      { code: 'INVALID_EXT' }
    ), false);
  }

  cb(null, true);
};

// ── Main multer instance ──────────────────────────────────────────
const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_SINGLE_FILE,
    files:    1,    // SECURITY: max 1 file per request
    fields:   10,   // limit non-file fields too
  },
});

// ── Per-type size enforcement (called in controller after upload) ──
function enforceSizeLimit(file) {
  const cat  = MIME_TO_CATEGORY[file.mimetype.toLowerCase()];
  const maxB = TYPES[cat]?.maxBytes || (10 * 1024 * 1024);
  if (file.size > maxB) {
    // Delete the already-saved file
    if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
    const mb = (maxB / 1024 / 1024).toFixed(0);
    const err = new Error(`File too large. Maximum size for ${cat || 'this type'} is ${mb} MB.`);
    err.code = 'FILE_TOO_LARGE';
    return err;
  }
  return null;
}

// ── Image-only uploader (for avatars etc.) ────────────────────────
const uploadImage = multer({
  storage,
  limits: { fileSize: TYPES.image.maxBytes },
  fileFilter(req, file, cb) {
    if (TYPES.image.mimes.includes(file.mimetype.toLowerCase())) cb(null, true);
    else cb(new Error('Only image files are allowed'), false);
  },
});

// ── Dedicated private storage for email attachments ────────────────
const emailStorage = multer.diskStorage({
  destination(req, file, cb) {
    const today = new Date().toISOString().slice(0, 10);
    const dir   = path.join(EMAIL_UPLOAD_DIR, today);
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename(req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${uuidv4()}${ext}`);
  },
});

const uploadEmailAttachment = multer({
  storage: emailStorage,
  fileFilter,
  limits: {
    fileSize: MAX_SINGLE_FILE,
    files:    1,
    fields:   10,
  },
});

module.exports = { upload, uploadEmailAttachment, uploadImage, UPLOAD_DIR, EMAIL_UPLOAD_DIR, MIME_TO_CATEGORY, enforceSizeLimit, TYPES };
