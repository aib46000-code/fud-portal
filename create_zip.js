/**
 * create_zip.js – FUD Portal Production ZIP Generator
 * Cross-platform deployment ZIP packager using archiver with external staging,
 * path-aware + audited-list exclusions, fail-closed archive validation, and
 * non-overwriting publication into dist/.
 *
 * Run: node create_zip.js
 */
'use strict';

const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const archiver = require('archiver');

// ── Exclusion policy ──────────────────────────────────────────────────────────

// Root template explicitly allowlisted even though `.env.*` variants are excluded.
const ALLOWLISTED_RELATIVE_PATHS = new Set([
  '.env.example',
]);

// Directories excluded at any depth in the tree.
const EXCLUDED_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  'uploads',
  'private_email_uploads',
  'logs',
  'backups',
  'backup_test',
  'test_restore_dir',
  'evidence',
  'scratch',
  'dist',
  'build',
  '.vscode',
  '.idea',
  '.pm2',
]);

// Nested directory paths excluded by exact relative prefix.
const EXCLUDED_DIR_PATHS = new Set([
  'backend/database/backup',
]);

// Metadata/editor filenames excluded anywhere in the tree.
const EXCLUDED_FILENAMES_ANYWHERE = new Set([
  '.gitignore',
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
]);

// Explicit, audited list of development-only, test-only, diagnostic, and scratch
// file paths. Intentionally avoids broad filename wildcards like `test_*.js`,
// `*_test.js`, `*.test.js`, `*.spec.js`, `*.ps1`, `*.gz`, or `*.tar`.
const EXCLUDED_RELATIVE_PATHS = new Set([
  // Development & QA test scripts / harnesses
  'full_audit_test.js',
  'e2e_tests.js',
  'security_audit.js',
  'test_create_zip.js',
  'test_email_status_sync.js',
  'test_v118_fixes.js',
  'test_email_workspace.js',
  'test_phone_repair.js',
  'email_system_test.js',
  'media_upload_test.js',
  'load_test.js',
  'puppeteer_test.js',
  'test_db.js',
  'test_email.js',
  'test_health.js',
  'test_require.js',
  'test_sqlite.js',
  'test-sqlite.js',
  'test-queue.js',
  'test_winston.js',
  'test.txt',
  'cbt_test.ps1',
  'check_pages.ps1',
  'e2e_final.ps1',
  'media_test.ps1',

  // Build utility (kept in repository, excluded from runtime deployment archive)
  'create_zip.js',

  // Audit, one-off patch/migration, and local scratch files
  'audit.js',
  'audit_report.json',
  'auth_old.js',
  'backup_schema.txt',
  'check-schema.js',
  'check_assets.js',
  'check_hash.js',
  'check_imports.js',
  'fix.js',
  'fix_questions.js',
  'fix_syntax.js',
  'live_email.html',
  'live_media.html',
  'live_tests.html',
  'migrate_cbt.js',
  'migrate_fix_fk.js',
  'optimize_html.js',
  'output.txt',
  'query2.js',
  'rc1_report.json',
  'rc1_test.txt',
  'rc2_questions.csv',
  'rc2_report.json',
  'rc2_upload.txt',
  'run_005.js',
  'run_006.js',
  'run_007.js',
  'sssssaaaaazzxxxxs',
  'submit_fix.js',
  'temp_api.txt',
  'temp_inline.js',
  'temp_script.js',
  'update_cbt_html.js',
  'update_cbt_js.js',
  'update_pdf_btn.js',
  'update_tests_html.js',
  'update_tests_js.js',
  'verify_hash.js',
  'verify_live.js',
  'website_check.js',
  'backend/database/diagnose-backups.js',
  'backend/database/dump_db.js',
  'backend/database/inspect_tests.js',
]);

function normalizeRelPath(relPath) {
  return String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
}

/**
 * Validate a raw ZIP entry name BEFORE canonicalizing, rejecting traversal,
 * absolute/drive/UNC paths, backslash traversal, control chars, or empty names.
 * Canonicalizes safe relative entries for duplicate and policy checks.
 */
function canonicalizeAndValidateZipEntry(rawEntry) {
  if (typeof rawEntry !== 'string' || rawEntry.length === 0 || rawEntry.trim().length === 0) {
    throw new Error(`Archive validation failed: empty or invalid ZIP entry name (${JSON.stringify(rawEntry)})`);
  }

  if (/[\x00-\x1f\x7f]/.test(rawEntry)) {
    throw new Error(`Archive validation failed: invalid control character in ZIP entry "${rawEntry}"`);
  }

  if (rawEntry.startsWith('\\\\') || rawEntry.startsWith('//')) {
    throw new Error(`Archive validation failed: unsafe UNC path in ZIP entry "${rawEntry}"`);
  }

  if (rawEntry.startsWith('/') || rawEntry.startsWith('\\')) {
    throw new Error(`Archive validation failed: unsafe absolute path in ZIP entry "${rawEntry}"`);
  }

  if (/^[A-Za-z]:/.test(rawEntry)) {
    throw new Error(`Archive validation failed: unsafe Windows drive path in ZIP entry "${rawEntry}"`);
  }

  const isDir = rawEntry.endsWith('/') || rawEntry.endsWith('\\');
  const slashNormalized = rawEntry.replace(/\\/g, '/');
  const rawSegments = slashNormalized.split('/');

  for (const seg of rawSegments) {
    if (seg === '..') {
      throw new Error(`Archive validation failed: unsafe path traversal in ZIP entry "${rawEntry}"`);
    }
  }

  const cleanSegments = [];
  for (const seg of rawSegments) {
    if (seg === '' || seg === '.') continue;
    cleanSegments.push(seg);
  }

  if (cleanSegments.length === 0) {
    throw new Error(`Archive validation failed: empty or invalid ZIP entry name (${JSON.stringify(rawEntry)})`);
  }

  return {
    canonical: cleanSegments.join('/'),
    isDir,
  };
}

/**
 * Determine whether a relative path (directory or file) must be excluded.
 */
function isExcludedRelativePath(relPath, isDirectory = false) {
  const norm = normalizeRelPath(relPath);
  if (!norm) return false;

  const segments = norm.split('/');
  const baseName = segments[segments.length - 1];

  // Explicit allowlist check first (root `.env.example` only).
  if (!isDirectory && ALLOWLISTED_RELATIVE_PATHS.has(norm)) {
    return false;
  }

  // Check directory components along the path.
  const dirSegments = isDirectory ? segments : segments.slice(0, -1);
  for (const seg of dirSegments) {
    if (EXCLUDED_DIR_NAMES.has(seg)) return true;
  }

  for (const dirPath of EXCLUDED_DIR_PATHS) {
    if (norm === dirPath || norm.startsWith(dirPath + '/')) {
      return true;
    }
  }

  if (isDirectory) {
    return false;
  }

  // Block `.env` and all `.env.*` variants at any depth (root `.env.example` already allowed above).
  if (baseName === '.env' || baseName.startsWith('.env.')) {
    return true;
  }

  // Editor/VCS/OS junk files.
  if (EXCLUDED_FILENAMES_ANYWHERE.has(baseName)) return true;
  if (/\.(swp|swo)$/i.test(baseName)) return true;

  // Database files (root & nested) and compressed DB backups.
  if (/\.(db|sqlite|sqlite3|db-shm|db-wal|sqlite-shm|sqlite-wal)$/i.test(baseName)) return true;
  if (/-(shm|wal)$/i.test(baseName)) return true;
  if (/\.(sql|db|sqlite|sqlite3|bak)\.gz$/i.test(baseName)) return true;

  // Log files and existing ZIP archives.
  if (/\.log(\..*)?$/i.test(baseName)) return true;
  if (/^(npm-debug|yarn-debug|yarn-error)\.log/i.test(baseName)) return true;
  if (/\.zip$/i.test(baseName)) return true;

  // Explicit audited dev/test/scratch file paths.
  if (EXCLUDED_RELATIVE_PATHS.has(norm)) return true;

  return false;
}

/**
 * Collect eligible project file paths (POSIX relative strings) under `rootDir`.
 */
function collectProjectFiles(rootDir) {
  const collected = [];

  function walk(absDir, relDir) {
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;

      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const absPath = path.join(absDir, entry.name);
      const isDir = entry.isDirectory();

      if (isExcludedRelativePath(relPath, isDir)) {
        continue;
      }

      if (isDir) {
        walk(absPath, relPath);
      } else if (entry.isFile()) {
        collected.push(relPath);
      }
    }
  }

  walk(rootDir, '');
  return collected;
}

function getPackageVersion(rootDir) {
  try {
    const pkgPath = path.join(rootDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
        return pkg.version.trim();
      }
    }
  } catch (_) { /* fall back */ }
  return '1.1.8';
}

function stageProjectFiles(rootDir, relFiles, stageDir) {
  fs.mkdirSync(stageDir, { recursive: true });
  for (const rel of relFiles) {
    const src  = path.join(rootDir, rel);
    const dest = path.join(stageDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

/**
 * Single cross-platform ZIP creation pipeline using existing `archiver`.
 */
function buildZipWithArchiver(stageDir, relFiles, destZipPath) {
  return new Promise((resolve, reject) => {
    const output  = fs.createWriteStream(destZipPath, { flags: 'wx' });
    const archive = archiver('zip', { zlib: { level: 9 } });
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { output.destroy(); } catch (_) {}
      reject(err);
    };

    output.on('error', fail);
    output.on('close', () => {
      if (settled) return;
      settled = true;
      resolve({ bytes: archive.pointer() });
    });

    archive.on('error', fail);
    archive.on('warning', (warn) => {
      fail(warn);
    });

    archive.pipe(output);

    for (const rel of relFiles) {
      archive.file(path.join(stageDir, rel), { name: rel });
    }

    archive.finalize().catch(fail);
  });
}

/**
 * Validate ZIP integrity (full entry stream decompression/CRC) using proven
 * system/standard-library tools — no custom binary parser. Fails closed if no
 * supported validator succeeds.
 */
function inspectAndValidateZipWithProvenTool(zipPath, options = {}) {
  if (options.forceNoValidator) {
    throw new Error('Archive validation failed: no supported ZIP validator is available');
  }
  if (typeof options.customValidator === 'function') {
    return options.customValidator(zipPath);
  }

  if (process.platform === 'win32') {
    const psScript = [
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$zipPath = $env:FUD_VERIFY_ZIP_PATH',
      '$archive = [System.IO.Compression.ZipFile]::OpenRead($zipPath)',
      'try {',
      '  $names = New-Object System.Collections.Generic.List[string]',
      '  foreach ($entry in $archive.Entries) {',
      '    $names.Add($entry.FullName)',
      '    if ($entry.FullName -notmatch "[/\\\\]$") {',
      '      $stream = $entry.Open()',
      '      try {',
      '        $stream.CopyTo([System.IO.Stream]::Null)',
      '      } finally {',
      '        if ($null -ne $stream) { $stream.Dispose() }',
      '      }',
      '    }',
      '  }',
      '  ConvertTo-Json -InputObject @($names) -Compress',
      '} finally {',
      '  if ($null -ne $archive) { $archive.Dispose() }',
      '}',
    ].join('; ');

    const stdout = execFileSync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        env: { ...process.env, FUD_VERIFY_ZIP_PATH: zipPath },
        encoding: 'utf8',
        maxBuffer: 20 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    const trimmed = String(stdout || '').trim();
    const parsed  = trimmed ? JSON.parse(trimmed) : [];
    const rawList = Array.isArray(parsed) ? parsed : [parsed];
    return rawList.map((entry) => (typeof entry === 'string' ? entry : String(entry ?? '')));
  }

  // Non-Windows: prefer Python standard-library `zipfile.testzip()` (validates CRC of every member),
  // then fall back to `unzip -t` / `7z t`. Fail closed if none exist or validation fails.
  const pyCode = [
    'import json, sys, zipfile',
    'p = sys.argv[1]',
    'with zipfile.ZipFile(p, "r") as zf:',
    '    bad = zf.testzip()',
    '    if bad is not None:',
    '        raise RuntimeError(f"CRC check failed for entry: {bad}")',
    '    print(json.dumps(zf.namelist()))',
  ].join('\n');

  for (const pyBin of ['python3', 'python']) {
    try {
      const out = execFileSync(pyBin, ['-c', pyCode, zipPath], {
        encoding: 'utf8',
        maxBuffer: 20 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return JSON.parse(String(out || '[]').trim());
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }
  }

  try {
    execFileSync('unzip', ['-t', zipPath], { stdio: 'pipe' });
    const listOut = execFileSync('unzip', ['-Z1', zipPath], {
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const rawLines = String(listOut || '').split(/\r?\n/);
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop();
    return rawLines;
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  try {
    execFileSync('7z', ['t', zipPath], { stdio: 'pipe' });
    const out = execFileSync('7z', ['l', '-ba', '-slt', zipPath], {
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const entries = [];
    for (const line of String(out || '').split(/\r?\n/)) {
      if (line.startsWith('Path = ')) {
        const rawPath = line.slice(7).replace(/\r$/, '');
        if (rawPath !== zipPath) entries.push(rawPath);
      }
    }
    return entries;
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }

  throw new Error('Archive validation failed: no supported ZIP validator is available');
}

function verifyZipArchive(zipPath, options = {}) {
  const requiredEntries = options.requiredEntries || ['package.json', 'backend/server.js'];

  if (!fs.existsSync(zipPath)) {
    throw new Error(`Archive validation failed: file does not exist (${zipPath})`);
  }
  const stat = fs.statSync(zipPath);
  if (!stat.isFile() || stat.size <= 0) {
    throw new Error(`Archive validation failed: archive is empty (${zipPath})`);
  }

  const rawEntries = inspectAndValidateZipWithProvenTool(zipPath, options);
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
    throw new Error('Archive validation failed: archive contains zero entries');
  }

  const seenCanonicalPaths = new Set();
  const seenFilePaths = new Set();
  const requiredDirPaths = new Set();
  const fileEntries = [];
  const forbiddenFound = [];

  for (const rawEntry of rawEntries) {
    const { canonical, isDir } = canonicalizeAndValidateZipEntry(rawEntry);

    if (seenCanonicalPaths.has(canonical)) {
      throw new Error(`Archive validation failed: duplicate ZIP entry detected ("${canonical}")`);
    }

    const parts = canonical.split('/');
    const parentPrefixes = [];
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      if (seenFilePaths.has(parent)) {
        throw new Error(
          `Archive validation failed: file/directory conflict ("${parent}" is a file and cannot be used as parent directory of "${canonical}")`
        );
      }
      parentPrefixes.push(parent);
    }

    if (!isDir && requiredDirPaths.has(canonical)) {
      throw new Error(
        `Archive validation failed: file/directory conflict ("${canonical}" is already required to be a directory)`
      );
    }

    seenCanonicalPaths.add(canonical);
    for (const parent of parentPrefixes) {
      requiredDirPaths.add(parent);
    }
    if (isDir) {
      requiredDirPaths.add(canonical);
    } else {
      seenFilePaths.add(canonical);
      fileEntries.push(canonical);
    }

    if (isExcludedRelativePath(canonical, isDir)) {
      forbiddenFound.push(canonical);
    }
  }

  if (fileEntries.length === 0) {
    throw new Error('Archive validation failed: archive contains zero file entries');
  }

  if (forbiddenFound.length > 0) {
    throw new Error(`Archive validation failed: excluded path(s) found inside archive: ${forbiddenFound.slice(0, 10).join(', ')}`);
  }

  const missingRequired = requiredEntries.filter((reqEntry) => {
    const { canonical } = canonicalizeAndValidateZipEntry(reqEntry);
    return !seenFilePaths.has(canonical);
  });
  if (missingRequired.length > 0) {
    throw new Error(`Archive validation failed: missing required entry(ies): ${missingRequired.join(', ')}`);
  }

  return fileEntries;
}

/**
 * Safely publish validated archive into `outDir` without overwriting any existing archive:
 * 1. Exclusive copy (`COPYFILE_EXCL`) into a unique temp file inside `outDir`.
 * 2. Atomic collision-free publication inside `outDir` via `fs.linkSync` (retries suffix
 *    only on EEXIST). Fails closed on EPERM/ENOTSUP or any other error (never falls back
 *    to check-then-rename, which could overwrite an existing destination).
 * 3. Cleans up ONLY the temp file created in `outDir` by this run on failure.
 */
function publishZipSafely(tempZipPath, outDir, baseZipName) {
  fs.mkdirSync(outDir, { recursive: true });
  const parsed = path.parse(baseZipName);
  let distTempPath = path.join(
    outDir,
    `.tmp-${process.pid}-${Date.now()}-${crypto.randomUUID()}${parsed.ext || '.zip'}`
  );

  try {
    fs.copyFileSync(tempZipPath, distTempPath, fs.constants.COPYFILE_EXCL);

    for (let attempt = 0; attempt < 1000; attempt++) {
      const candidateName = attempt === 0
        ? `${parsed.name}${parsed.ext}`
        : `${parsed.name}-${attempt}${parsed.ext}`;
      const candidatePath = path.join(outDir, candidateName);

      try {
        fs.linkSync(distTempPath, candidatePath);
        fs.unlinkSync(distTempPath);
        distTempPath = null;
        return candidatePath;
      } catch (err) {
        if (err && err.code === 'EEXIST') continue;
        if (err && (err.code === 'EPERM' || err.code === 'ENOTSUP')) {
          const wrapped = new Error(
            `Atomic exclusive publication failed (${err.code}): filesystem does not support safe hard-link publication in ${outDir}`
          );
          wrapped.code = err.code;
          throw wrapped;
        }
        throw err;
      }
    }

    throw new Error(`Unable to allocate a unique archive filename in ${outDir}`);
  } finally {
    if (distTempPath) {
      try { fs.rmSync(distTempPath, { force: true }); } catch (_) {}
    }
  }
}

/**
 * Execute complete secure packaging workflow.
 */
async function createZip(options = {}) {
  const rootDir  = path.resolve(options.rootDir || __dirname);
  const outDir   = path.resolve(options.outDir  || path.join(rootDir, 'dist'));
  const version  = getPackageVersion(rootDir);
  const baseName = options.zipName || `fud-portal-v${version}-${new Date().toISOString().slice(0, 10)}.zip`;
  const quiet    = Boolean(options.quiet);

  const tempRunDir  = fs.mkdtempSync(path.join(os.tmpdir(), 'fud-portal-pkg-'));
  const stageDir    = path.join(tempRunDir, 'stage');
  const tempZipPath = path.join(tempRunDir, 'archive.zip');

  try {
    if (!quiet) console.log('Creating FUD Portal production ZIP...\n');

    const files = collectProjectFiles(rootDir);
    if (!quiet) console.log(`  Collected ${files.length} eligible files`);

    stageProjectFiles(rootDir, files, stageDir);

    await buildZipWithArchiver(stageDir, files, tempZipPath);

    if (typeof options._afterArchiveHook === 'function') {
      await options._afterArchiveHook(tempZipPath, stageDir);
    }

    const entries = verifyZipArchive(tempZipPath, options);

    const finalZipPath = publishZipSafely(tempZipPath, outDir, baseName);
    const size = fs.statSync(finalZipPath).size;

    if (!quiet) {
      console.log('\nZIP created and verified successfully!');
      console.log(`  Path:    ${finalZipPath}`);
      console.log(`  Size:    ${(size / 1024 / 1024).toFixed(2)} MB`);
      console.log(`  Entries: ${entries.length} verified\n`);
      console.log('Deployment checklist:');
      console.log('  1. Copy ZIP to server and extract');
      console.log('  2. Copy .env.example to .env and fill credentials');
      console.log('  3. Run: npm ci --omit=dev');
      console.log('  4. Run: npm start  (or pm2 start ecosystem.config.js --env production)');
    }

    return {
      zipPath: finalZipPath,
      size,
      fileCount: files.length,
      entries,
    };
  } finally {
    try { fs.rmSync(tempRunDir, { recursive: true, force: true }); } catch (_) {}
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opts = {};
  for (const arg of args) {
    if (arg.startsWith('--root=')) opts.rootDir = arg.slice(7);
    else if (arg.startsWith('--out=')) opts.outDir = arg.slice(6);
    else if (arg.startsWith('--name=')) opts.zipName = arg.slice(7);
    else if (arg === '--quiet') opts.quiet = true;
  }

  createZip(opts).catch((err) => {
    console.error('ZIP creation failed:', err.message);
    process.exit(1);
  });
}

module.exports = {
  ALLOWLISTED_RELATIVE_PATHS,
  EXCLUDED_DIR_NAMES,
  EXCLUDED_DIR_PATHS,
  EXCLUDED_FILENAMES_ANYWHERE,
  EXCLUDED_RELATIVE_PATHS,
  normalizeRelPath,
  canonicalizeAndValidateZipEntry,
  isExcludedRelativePath,
  collectProjectFiles,
  verifyZipArchive,
  publishZipSafely,
  createZip,
};
