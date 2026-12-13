'use strict';
/**
 * FUD Portal v1.1.8 — Secure ZIP Packaging & Exclusion Test Suite
 *
 * Executes the real `create_zip.js` packaging pipeline, validator, CLI entrypoint,
 * and publication safety logic using ONLY dummy synthetic fixtures inside `os.tmpdir()`.
 * Never accesses `.env`, real database files, or production user directories.
 */

const fs     = require('fs');
const os     = require('os');
const path   = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const archiver = require('archiver');

const {
  isExcludedRelativePath,
  collectProjectFiles,
  verifyZipArchive,
  publishZipSafely,
  createZip,
} = require('./create_zip');

let passed = 0;
let failed = 0;

function testAssert(condition, name, detail = '') {
  if (condition) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function writeFixtureFile(rootDir, relPath, content = 'dummy-content\n') {
  const full = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

function readZipFileContentWithProvenTool(zipPath, entryName) {
  if (process.platform === 'win32') {
    const ps = [
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$archive = [System.IO.Compression.ZipFile]::OpenRead($env:FUD_TEST_ZIP)',
      'try {',
      '  $target = $env:FUD_TEST_ENTRY',
      '  $entry = $archive.Entries | Where-Object { ($_.FullName -replace "\\\\", "/") -eq $target } | Select-Object -First 1',
      '  if ($null -eq $entry) { throw "Entry not found: $target" }',
      '  $stream = $entry.Open()',
      '  $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)',
      '  try {',
      '    $reader.ReadToEnd()',
      '  } finally {',
      '    if ($null -ne $reader) { $reader.Dispose() }',
      '    if ($null -ne $stream) { $stream.Dispose() }',
      '  }',
      '} finally {',
      '  if ($null -ne $archive) { $archive.Dispose() }',
      '}',
    ].join('; ');

    return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      env: { ...process.env, FUD_TEST_ZIP: zipPath, FUD_TEST_ENTRY: entryName },
      encoding: 'utf8',
    });
  }

  const py = [
    'import sys, zipfile',
    'with zipfile.ZipFile(sys.argv[1], "r") as zf:',
    '    sys.stdout.write(zf.read(sys.argv[2]).decode("utf-8"))',
  ].join('\n');
  for (const bin of ['python3', 'python']) {
    try {
      return execFileSync(bin, ['-c', py, zipPath, entryName], { encoding: 'utf8' });
    } catch (e) {
      if (e && e.code === 'ENOENT') continue;
      throw e;
    }
  }
  throw new Error('No supported ZIP entry reader available in test environment');
}

function createArbitraryZipForNegativeTest(filesMap, destZip) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(destZip);
    const arc = archiver('zip', { zlib: { level: 6 } });
    out.on('error', reject);
    out.on('close', resolve);
    arc.on('error', reject);
    arc.pipe(out);
    for (const [name, content] of Object.entries(filesMap)) {
      arc.append(content, { name });
    }
    arc.finalize().catch(reject);
  });
}

function createRawZipWithVerbatimEntriesForTest(entriesList, destZip) {
  if (fs.existsSync(destZip)) fs.rmSync(destZip, { force: true });
  if (process.platform === 'win32') {
    const ps = [
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName System.IO.Compression',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      '$items = $env:FUD_TEST_ENTRIES_JSON | ConvertFrom-Json',
      '$archive = [System.IO.Compression.ZipFile]::Open($env:FUD_TEST_ZIP, [System.IO.Compression.ZipArchiveMode]::Create)',
      'try {',
      '  foreach ($item in $items) {',
      '    $entry = $archive.CreateEntry([string]$item[0])',
      '    $stream = $entry.Open()',
      '    try {',
      '      $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$item[1])',
      '      $stream.Write($bytes, 0, $bytes.Length)',
      '    } finally {',
      '      if ($null -ne $stream) { $stream.Dispose() }',
      '    }',
      '  }',
      '} finally {',
      '  if ($null -ne $archive) { $archive.Dispose() }',
      '}',
    ].join('; ');

    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      env: {
        ...process.env,
        FUD_TEST_ZIP: destZip,
        FUD_TEST_ENTRIES_JSON: JSON.stringify(entriesList),
      },
      encoding: 'utf8',
    });
    return;
  }

  const py = [
    'import json, os, zipfile',
    'items = json.loads(os.environ["FUD_TEST_ENTRIES_JSON"])',
    'with zipfile.ZipFile(os.environ["FUD_TEST_ZIP"], "w", compression=zipfile.ZIP_DEFLATED) as zf:',
    '    for name, content in items:',
    '        zf.writestr(name, content)',
  ].join('\n');

  for (const bin of ['python3', 'python']) {
    try {
      execFileSync(bin, ['-c', py], {
        env: {
          ...process.env,
          FUD_TEST_ZIP: destZip,
          FUD_TEST_ENTRIES_JSON: JSON.stringify(entriesList),
        },
        encoding: 'utf8',
      });
      return;
    } catch (e) {
      if (e && e.code === 'ENOENT') continue;
      throw e;
    }
  }
  throw new Error('No verbatim ZIP builder available in test environment');
}

(async () => {
  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║  FUD Portal v1.1.8 — Deployment ZIP & .dockerignore Tests   ║');
  console.log('╚══════════════════════════════════════════════════════════════╝\n');

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fud-zip-test-'));

  try {
    // ── 1. Build dummy fixture project tree ─────────────────────────────────
    const fixtureRoot = path.join(workDir, 'fixture-project');
    const fixtureDist = path.join(fixtureRoot, 'dist');

    // Dummy forbidden files & directories
    const forbiddenPaths = [
      '.env',
      '.env.local',
      '.env.production',
      '.env.staging',
      '.env.development',
      '.env.test',
      '.env.production.local',
      'backend/.env',
      'sub/.env.example',
      '.git/HEAD',
      '.git/config',
      '.gitignore',
      'node_modules/fake-pkg/index.js',
      'uploads/2026-07-01/public-avatar.txt',
      'backend/uploads/2026-07-25/old-upload.txt',
      'private_email_uploads/2026-11-28/private-att.pdf',
      'backups/db-backup-1.sql',
      'backup_test/test.db',
      'backend/database/backup/snap.db',
      'test_restore_dir/restored.txt',
      'logs/error.log',
      'backend/logs/combined.log',
      'root-debug.log',
      'fud_portal.db',
      'fud_portal.db-shm',
      'fud_portal.db-wal',
      'backend/database/fud_portal.db',
      'backend/database/fud_portal.db-shm',
      'backend/database/fud_portal.db-wal',
      'data/nested.sqlite',
      'data/nested.sqlite3',
      'data/journal-shm',
      'data/journal-wal',
      'dump.sql.gz',
      'temp_backup.zip',
      'dist/stale-in-dist.zip',
      'evidence/screenshot-note.txt',
      'scratch/notes.txt',
      'create_zip.js',
      'test_create_zip.js',
      'full_audit_test.js',
      'e2e_tests.js',
      'security_audit.js',
      'test_v118_fixes.js',
      'test_email_status_sync.js',
      'cbt_test.ps1',
      'e2e_final.ps1',
      'backend/database/dump_db.js',
      'backend/database/diagnose-backups.js',
      'backend/database/inspect_tests.js',
    ];
    for (const rel of forbiddenPaths) {
      writeFixtureFile(fixtureRoot, rel, `DUMMY_FORBIDDEN:${rel}\n`);
    }

    // Dummy required production & deployment files
    const requiredPaths = [
      '.env.example',
      '.dockerignore',
      'Dockerfile',
      'docker-compose.yml',
      'railway.json',
      'nixpacks.toml',
      'ecosystem.config.js',
      'package.json',
      'package-lock.json',
      'backend/server.js',
      'backend/controllers/testController.js',
      'backend/models/Test.js',
      'backend/routes/testRoutes.js',
      'backend/database/db.js',
      'backend/database/migrate.js',
      'backend/database/migrations/006_add_email_messages.js',
      'frontend/index.html',
      'frontend/tests.html',
      'frontend/css/tests.css',
      'frontend/js/tests.js',
      'frontend/js/api.js',
      'frontend/libs/vendor/bundle.min.js.gz',
      'frontend/libs/vendor/theme.tar',
      'scripts/backup.sh',
      'scripts/deploy-ubuntu.sh',
      'scripts/deploy-helper.ps1',
      'nginx/nginx.conf',
    ];
    writeFixtureFile(fixtureRoot, '.env.example', 'NODE_ENV=production\nJWT_SECRET=DUMMY_EXAMPLE_ONLY\n');
    writeFixtureFile(fixtureRoot, 'package.json', JSON.stringify({ name: 'fud-portal', version: '1.1.8' }, null, 2));
    for (const rel of requiredPaths) {
      if (rel === '.env.example' || rel === 'package.json') continue;
      writeFixtureFile(fixtureRoot, rel, `DUMMY_REQUIRED:${rel}\n`);
    }

    // ── 2. Run actual CLI pipeline (`node create_zip.js`) on fixture ────────
    console.log('1. Full CLI Pipeline Execution on Synthetic Fixtures');
    const cliRun = spawnSync(
      process.execPath,
      [path.join(__dirname, 'create_zip.js'), `--root=${fixtureRoot}`, `--out=${fixtureDist}`, '--quiet'],
      { encoding: 'utf8' }
    );
    testAssert(cliRun.status === 0, 'create_zip.js CLI exits cleanly with status 0', cliRun.stderr);

    const expectedBaseName = `fud-portal-v1.1.8-${new Date().toISOString().slice(0, 10)}.zip`;
    const firstZipPath = path.join(fixtureDist, expectedBaseName);
    testAssert(fs.existsSync(firstZipPath), `Generated archive created at expected path (${expectedBaseName})`);

    const zipEntries = verifyZipArchive(firstZipPath);
    const entrySet   = new Set(zipEntries);

    for (const rel of forbiddenPaths) {
      testAssert(!entrySet.has(rel), `Excluded from ZIP: ${rel}`);
    }
    for (const rel of requiredPaths) {
      testAssert(entrySet.has(rel), `Preserved in ZIP: ${rel}`);
    }

    const packagedEnvEx = readZipFileContentWithProvenTool(firstZipPath, '.env.example');
    testAssert(
      packagedEnvEx.includes('JWT_SECRET=DUMMY_EXAMPLE_ONLY'),
      '.env.example inside ZIP preserves dummy template contents intact'
    );

    const leftTempDistFiles = fs.readdirSync(fixtureDist).filter(f => f.startsWith('.tmp-'));
    testAssert(leftTempDistFiles.length === 0, 'No temporary .tmp-* files left inside dist/');

    // ── 3. Non-overwriting publication check ────────────────────────────────
    console.log('\n2. Non-Overwriting Publication Guarantees');
    const sentinelArchive = path.join(fixtureDist, expectedBaseName);
    const sentinelBefore  = fs.readFileSync(sentinelArchive);

    const secondResult = await createZip({
      rootDir: fixtureRoot,
      outDir:  fixtureDist,
      quiet:   true,
    });
    const expectedSecondName = `fud-portal-v1.1.8-${new Date().toISOString().slice(0, 10)}-1.zip`;
    testAssert(
      path.basename(secondResult.zipPath) === expectedSecondName && fs.existsSync(secondResult.zipPath),
      `Second same-day run publishes collision-free archive (${expectedSecondName})`
    );
    const sentinelAfter = fs.readFileSync(sentinelArchive);
    testAssert(
      Buffer.compare(sentinelBefore, sentinelAfter) === 0,
      'Pre-existing archive in dist/ was NOT overwritten or modified'
    );

    // ── 4. Fail-closed validation, temp cleanup & non-zero CLI exit ─────────
    console.log('\n3. Fail-Closed Archive Validation, Temp Cleanup & Error Exits');
    const negDir       = path.join(workDir, 'negative');
    const corruptZip   = path.join(negDir, 'corrupt.zip');
    const forbiddenZip = path.join(negDir, 'has-env.zip');
    const missingReqZip = path.join(negDir, 'missing-req.zip');
    fs.mkdirSync(negDir, { recursive: true });

    fs.writeFileSync(corruptZip, 'NOT_A_VALID_ZIP_ARCHIVE');
    let threwCorrupt = false;
    try { verifyZipArchive(corruptZip); } catch (_) { threwCorrupt = true; }
    testAssert(threwCorrupt, 'Corrupted ZIP fails verifyZipArchive()');

    await createArbitraryZipForNegativeTest({
      'package.json': '{}',
      'backend/server.js': '// server',
      '.env': 'BAD_SECRET=1',
    }, forbiddenZip);
    let threwForbidden = false;
    try { verifyZipArchive(forbiddenZip); } catch (_) { threwForbidden = true; }
    testAssert(threwForbidden, 'ZIP containing .env fails verifyZipArchive()');

    await createArbitraryZipForNegativeTest({
      'frontend/index.html': '<h1>Hi</h1>',
    }, missingReqZip);
    let threwMissingReq = false;
    try { verifyZipArchive(missingReqZip); } catch (_) { threwMissingReq = true; }
    testAssert(threwMissingReq, 'ZIP missing required package.json/backend/server.js fails verifyZipArchive()');

    let threwNoValidator = false;
    try {
      verifyZipArchive(firstZipPath, { forceNoValidator: true });
    } catch (e) {
      threwNoValidator = /no supported ZIP validator/i.test(e.message);
    }
    testAssert(threwNoValidator, 'Unavailable ZIP validator fails closed cleanly');

    // Verify unsafe ZIP entry names (traversal, absolute, drive, UNC, backslash traversal, empty/invalid)
    const unsafeCases = [
      { label: 'parent-directory traversal (../outside.txt)', entry: '../outside.txt', pattern: /path traversal/i },
      { label: 'nested traversal (folder/../../outside.txt)', entry: 'folder/../../outside.txt', pattern: /path traversal/i },
      { label: 'absolute Unix path (/absolute/path.txt)', entry: '/absolute/path.txt', pattern: /absolute path/i },
      { label: 'Windows drive path (C:/outside.txt)', entry: 'C:/outside.txt', pattern: /Windows drive path/i },
      { label: 'Windows drive backslash path (C:\\outside.txt)', entry: 'C:\\outside.txt', pattern: /Windows drive path/i },
      { label: 'UNC backslash path (\\\\server\\share\\file.txt)', entry: '\\\\server\\share\\file.txt', pattern: /UNC path/i },
      { label: 'UNC forward-slash path (//server/share/file.txt)', entry: '//server/share/file.txt', pattern: /UNC path/i },
      { label: 'backslash traversal (..\\outside.txt)', entry: '..\\outside.txt', pattern: /path traversal/i },
      { label: 'nested backslash traversal (folder\\..\\..\\outside.txt)', entry: 'folder\\..\\..\\outside.txt', pattern: /path traversal/i },
      { label: 'mixed internal traversal (sub\\..\\safe.txt)', entry: 'sub\\..\\safe.txt', pattern: /path traversal/i },
      { label: 'dot-only entry (.)', entry: '.', pattern: /empty or invalid/i },
      { label: 'whitespace-only entry (   )', entry: '   ', pattern: /empty or invalid/i },
    ];
    for (let idx = 0; idx < unsafeCases.length; idx++) {
      const tc = unsafeCases[idx];
      const badZip = path.join(negDir, `unsafe-${idx}.zip`);
      createRawZipWithVerbatimEntriesForTest([
        ['package.json', '{}'],
        ['backend/server.js', '// ok'],
        [tc.entry, 'MALICIOUS'],
      ], badZip);
      let rejected = false;
      let msgMatch = false;
      try {
        verifyZipArchive(badZip);
      } catch (e) {
        rejected = true;
        msgMatch = tc.pattern.test(e.message);
      }
      testAssert(rejected && msgMatch, `verifyZipArchive() rejects ${tc.label}`);
    }

    for (const invalidRaw of ['', './', '.\\', 'bad\0name.txt']) {
      let rejectedInvalid = false;
      try {
        verifyZipArchive(firstZipPath, {
          customValidator: () => ['package.json', 'backend/server.js', invalidRaw],
        });
      } catch (e) {
        rejectedInvalid = /empty or invalid|control character/i.test(e.message);
      }
      testAssert(rejectedInvalid, `verifyZipArchive() rejects invalid entry name ${JSON.stringify(invalidRaw)}`);
    }

    // Verify duplicate & equivalent-path collision detection
    const dupCases = [
      {
        label: 'exact duplicate entry (package.json)',
        entries: [
          ['package.json', '{}'],
          ['package.json', '{"override":true}'],
          ['backend/server.js', '// ok'],
        ],
      },
      {
        label: 'equivalent duplicate differing by slash direction (backend/server.js vs backend\\server.js)',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['backend\\server.js', '// dup'],
        ],
      },
      {
        label: 'equivalent duplicate differing by leading ./ (package.json vs ./package.json)',
        entries: [
          ['package.json', '{}'],
          ['./package.json', '{"dup":true}'],
          ['backend/server.js', '// ok'],
        ],
      },
      {
        label: 'equivalent duplicate differing by internal /./ and backslash (frontend/js/api.js vs ./frontend\\js/./api.js)',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['frontend/js/api.js', '// 1'],
          ['./frontend\\js/./api.js', '// 2'],
        ],
      },
      {
        label: 'directory-vs-file path collision (backend/ vs backend)',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['backend/', ''],
          ['backend', 'conflict'],
        ],
      },
    ];
    for (let idx = 0; idx < dupCases.length; idx++) {
      const dc = dupCases[idx];
      const dupZip = path.join(negDir, `dup-${idx}.zip`);
      createRawZipWithVerbatimEntriesForTest(dc.entries, dupZip);
      let dupRejected = false;
      try {
        verifyZipArchive(dupZip);
      } catch (e) {
        dupRejected = /duplicate ZIP entry/i.test(e.message);
      }
      testAssert(dupRejected, `verifyZipArchive() rejects ${dc.label}`);
    }

    // Directory entry named like required file must not satisfy requiredEntries
    const dirSpoofZip = path.join(negDir, 'dir-spoof.zip');
    createRawZipWithVerbatimEntriesForTest([
      ['package.json/', ''],
      ['backend/server.js', '// ok'],
    ], dirSpoofZip);
    let spoofRejected = false;
    try {
      verifyZipArchive(dirSpoofZip);
    } catch (e) {
      spoofRejected = /missing required/i.test(e.message);
    }
    testAssert(spoofRejected, 'Directory entry "package.json/" does not satisfy required file "package.json"');

    // Verify file/directory prefix conflicts (both entry orderings)
    const prefixConflictCases = [
      {
        label: 'file "backend" before nested "backend/server.js"',
        entries: [
          ['package.json', '{}'],
          ['backend', 'file-conflict'],
          ['backend/server.js', '// ok'],
        ],
      },
      {
        label: 'nested "backend/server.js" before file "backend"',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['backend', 'file-conflict'],
        ],
      },
      {
        label: 'file "package.json" before nested "package.json/metadata.txt"',
        entries: [
          ['package.json', '{}'],
          ['package.json/metadata.txt', 'nested'],
          ['backend/server.js', '// ok'],
        ],
      },
      {
        label: 'nested "package.json/metadata.txt" before file "package.json"',
        entries: [
          ['package.json/metadata.txt', 'nested'],
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
        ],
      },
      {
        label: 'file "a/b" before nested "a/b/c.txt"',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['a/b', 'file-conflict'],
          ['a/b/c.txt', 'nested'],
        ],
      },
      {
        label: 'nested "a/b/c.txt" before file "a/b"',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['a/b/c.txt', 'nested'],
          ['a/b', 'file-conflict'],
        ],
      },
      {
        label: 'canonicalized backslash file "a\\b" before "a/b/c.txt"',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['a\\b', 'file-conflict'],
          ['a/b/c.txt', 'nested'],
        ],
      },
      {
        label: 'deep nested "x/y/z/file.txt" before ancestor file "x"',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['x/y/z/file.txt', 'deep'],
          ['x', 'ancestor-file-conflict'],
        ],
      },
      {
        label: 'file "foo/bar" before nested directory entry "foo/bar/sub/"',
        entries: [
          ['package.json', '{}'],
          ['backend/server.js', '// ok'],
          ['foo/bar', 'file-conflict'],
          ['foo/bar/sub/', ''],
        ],
      },
    ];
    for (let idx = 0; idx < prefixConflictCases.length; idx++) {
      const pc = prefixConflictCases[idx];
      const conflictZip = path.join(negDir, `prefix-conflict-${idx}.zip`);
      createRawZipWithVerbatimEntriesForTest(pc.entries, conflictZip);
      let conflictRejected = false;
      try {
        verifyZipArchive(conflictZip);
      } catch (e) {
        conflictRejected = /file\/directory conflict/i.test(e.message);
      }
      testAssert(conflictRejected, `verifyZipArchive() rejects prefix conflict: ${pc.label}`);
    }

    // Positive control: legitimate distinct paths, deep nested directories, shared-prefix names, and double-dot basename
    const distinctOkZip = path.join(negDir, 'distinct-ok.zip');
    createRawZipWithVerbatimEntriesForTest([
      ['package.json', '{}'],
      ['backend/', ''],
      ['backend/sub/', ''],
      ['backend/sub/helper.js', '// helper'],
      ['backend/server.js', '// ok'],
      ['a/b/c/d.txt', 'deep-d'],
      ['a/b/e.txt', 'sibling-e'],
      ['a/b/', ''],
      ['a/', ''],
      ['a/b.txt', 'not-a-dir-prefix-conflict'],
      ['frontend/a.js', '// a'],
      ['frontend/b.js', '// b'],
      ['docs/v1..v2-notes.txt', 'ok'],
    ], distinctOkZip);
    const verifiedDistinct = verifyZipArchive(distinctOkZip);
    testAssert(
      verifiedDistinct.length === 9 &&
      verifiedDistinct.includes('backend/sub/helper.js') &&
      verifiedDistinct.includes('a/b/c/d.txt') &&
      verifiedDistinct.includes('a/b/e.txt') &&
      verifiedDistinct.includes('a/b.txt') &&
      verifiedDistinct.includes('docs/v1..v2-notes.txt') &&
      !verifiedDistinct.includes('backend') &&
      !verifiedDistinct.includes('a/b'),
      'Legitimate nested directories, explicit dir entries in any order, shared-prefix siblings, and "v1..v2-notes.txt" pass verifyZipArchive()'
    );

    // Full pipeline rejects traversal-tainted ZIP before publication and cleans temp files
    const travDist = path.join(negDir, 'trav-dist');
    fs.mkdirSync(travDist, { recursive: true });
    const travExisting = path.join(travDist, 'existing-release.zip');
    fs.writeFileSync(travExisting, 'SAFE_ARCHIVE');
    let travPipelineRejected = false;
    try {
      await createZip({
        rootDir: fixtureRoot,
        outDir:  travDist,
        zipName: 'bad.zip',
        quiet:   true,
        _afterArchiveHook: async (tempZipPath) => {
          createRawZipWithVerbatimEntriesForTest([
            ['package.json', '{}'],
            ['backend/server.js', '// ok'],
            ['../outside.txt', 'escape'],
          ], tempZipPath);
        },
      });
    } catch (e) {
      travPipelineRejected = /path traversal/i.test(e.message);
    }
    testAssert(
      travPipelineRejected &&
      fs.readdirSync(travDist).length === 1 &&
      fs.readFileSync(travExisting, 'utf8') === 'SAFE_ARCHIVE',
      'Full createZip() rejects Zip-Slip archive before publishing and preserves dist/'
    );

    // Verify full pipeline failure leaves dist pre-existing archive untouched and cleans os.tmpdir()
    const failDist = path.join(negDir, 'dist');
    fs.mkdirSync(failDist, { recursive: true });
    const preExistingOut = path.join(failDist, 'preexisting-release.zip');
    fs.writeFileSync(preExistingOut, 'KEEP_ME_INTACT');

    const failScript = `
      const { createZip } = require(${JSON.stringify(path.join(__dirname, 'create_zip.js'))});
      const fs = require('fs');
      createZip({
        rootDir: ${JSON.stringify(fixtureRoot)},
        outDir:  ${JSON.stringify(failDist)},
        quiet:   true,
        _afterArchiveHook: async (tempZipPath) => {
          fs.writeFileSync(tempZipPath, 'CORRUPTED_BEFORE_VALIDATE');
        },
      }).catch((err) => {
        console.error(err.message);
        process.exit(1);
      });
    `;
    const beforeTmpPkgCount = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('fud-portal-pkg-')).length;
    const failProc = spawnSync(process.execPath, ['-e', failScript], { encoding: 'utf8' });
    const afterTmpPkgCount  = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('fud-portal-pkg-')).length;

    testAssert(failProc.status !== 0, `Failed archive validation returns non-zero exit status (${failProc.status})`);
    testAssert(
      fs.readdirSync(failDist).length === 1 && fs.readFileSync(preExistingOut, 'utf8') === 'KEEP_ME_INTACT',
      'Failed validation leaves pre-existing dist/ archive untouched and writes no invalid ZIP'
    );
    testAssert(
      afterTmpPkgCount <= beforeTmpPkgCount,
      'Temporary os.tmpdir() staging folder cleaned up after validation failure'
    );

    // Verify publication failure cleanup leaves only pre-existing files
    const badPubOut = path.join(negDir, 'pub-fail-out');
    fs.mkdirSync(badPubOut, { recursive: true });
    const keepInBadPub = path.join(badPubOut, 'existing.zip');
    fs.writeFileSync(keepInBadPub, 'DO_NOT_TOUCH');
    let pubErr = false;
    try {
      publishZipSafely(path.join(negDir, 'does-not-exist.zip'), badPubOut, 'out.zip');
    } catch (_) {
      pubErr = true;
    }
    testAssert(
      pubErr && fs.readdirSync(badPubOut).length === 1 && fs.readFileSync(keepInBadPub, 'utf8') === 'DO_NOT_TOUCH',
      'Publication failure preserves pre-existing archive and leaves zero .tmp-* files'
    );

    // Verify hard-link unsupported errors (EPERM and ENOTSUP) fail closed without
    // renameSync fallback, preserve pre-existing destination archives, and clean temp files.
    const origLinkSync   = fs.linkSync;
    const origRenameSync = fs.renameSync;
    for (const fsCode of ['EPERM', 'ENOTSUP']) {
      const errDist = path.join(negDir, `link-err-${fsCode}`);
      fs.mkdirSync(errDist, { recursive: true });
      const existingArchive = path.join(errDist, 'release.zip');
      fs.writeFileSync(existingArchive, `KEEP_${fsCode}`);

      let renameCalled = false;
      let caughtCode   = null;
      fs.linkSync = () => {
        const e = new Error(`Simulated ${fsCode}`);
        e.code = fsCode;
        throw e;
      };
      fs.renameSync = (...args) => {
        renameCalled = true;
        return origRenameSync(...args);
      };
      try {
        publishZipSafely(firstZipPath, errDist, 'release.zip');
      } catch (e) {
        caughtCode = e.code;
      } finally {
        fs.linkSync   = origLinkSync;
        fs.renameSync = origRenameSync;
      }

      testAssert(caughtCode === fsCode, `publishZipSafely fails closed on ${fsCode} when hard links unsupported`);
      testAssert(!renameCalled, `publishZipSafely does not fall back to renameSync on ${fsCode}`);
      testAssert(
        fs.readdirSync(errDist).length === 1 && fs.readFileSync(existingArchive, 'utf8') === `KEEP_${fsCode}`,
        `${fsCode} failure cleans up dist/.tmp-* and preserves existing destination archive`
      );
    }

    // Verify full createZip() fails closed with cleanup on ENOTSUP
    const e2eErrDist = path.join(negDir, 'createzip-enotsup-dist');
    fs.mkdirSync(e2eErrDist, { recursive: true });
    const e2eExisting = path.join(e2eErrDist, 'target.zip');
    fs.writeFileSync(e2eExisting, 'EXISTING_PIPELINE_ZIP');
    const tmpPkgCountBeforeLinkFail = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('fud-portal-pkg-')).length;
    let pipelineLinkErr = null;
    fs.linkSync = () => {
      const e = new Error('Simulated ENOTSUP during createZip');
      e.code = 'ENOTSUP';
      throw e;
    };
    try {
      await createZip({
        rootDir: fixtureRoot,
        outDir:  e2eErrDist,
        zipName: 'target.zip',
        quiet:   true,
      });
    } catch (e) {
      pipelineLinkErr = e;
    } finally {
      fs.linkSync = origLinkSync;
    }
    const tmpPkgCountAfterLinkFail = fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('fud-portal-pkg-')).length;
    testAssert(
      Boolean(pipelineLinkErr && pipelineLinkErr.code === 'ENOTSUP'),
      'Full createZip() propagates ENOTSUP fail-closed error'
    );
    testAssert(
      fs.readdirSync(e2eErrDist).length === 1 && fs.readFileSync(e2eExisting, 'utf8') === 'EXISTING_PIPELINE_ZIP',
      'Full createZip() ENOTSUP failure leaves existing dist/ archive intact and no .tmp-* leftovers'
    );
    testAssert(
      tmpPkgCountAfterLinkFail <= tmpPkgCountBeforeLinkFail,
      'Full createZip() ENOTSUP failure cleans up temporary os.tmpdir() staging files'
    );

    // Verify concurrent EEXIST race retries suffix atomically without overwriting racing file
    const raceDist = path.join(negDir, 'race-dist');
    fs.mkdirSync(raceDist, { recursive: true });
    const raceDest0 = path.join(raceDist, 'race.zip');
    let linkAttempt = 0;
    fs.linkSync = (src, dest) => {
      linkAttempt++;
      if (linkAttempt === 1 && dest === raceDest0) {
        // Simulate another process creating race.zip right before linkSync
        fs.writeFileSync(raceDest0, 'RACER_ARCHIVE');
        const e = new Error('Simulated EEXIST race');
        e.code = 'EEXIST';
        throw e;
      }
      return origLinkSync(src, dest);
    };
    let publishedRacePath = null;
    try {
      publishedRacePath = publishZipSafely(firstZipPath, raceDist, 'race.zip');
    } finally {
      fs.linkSync = origLinkSync;
    }
    testAssert(
      publishedRacePath === path.join(raceDist, 'race-1.zip') &&
      fs.readFileSync(raceDest0, 'utf8') === 'RACER_ARCHIVE' &&
      fs.readdirSync(raceDist).filter(f => f.startsWith('.tmp-')).length === 0,
      'EEXIST race allocates unique suffix (-1.zip), preserves racing destination, and cleans .tmp-*'
    );

    // ── 5. .dockerignore independent policy & real-repo path-only audit ────
    console.log('\n4. .dockerignore Policy Audit & Real-Repo Path-Only Dry Run');
    const dockerignoreLines = fs.readFileSync(path.join(__dirname, '.dockerignore'), 'utf8')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('#'));

    const envIdx     = dockerignoreLines.indexOf('.env');
    const envWildIdx = dockerignoreLines.indexOf('.env.*');
    const envDeepIdx = dockerignoreLines.indexOf('**/.env.*');
    const negExIdx   = dockerignoreLines.indexOf('!.env.example');
    testAssert(
      envIdx !== -1 && envWildIdx !== -1 && envDeepIdx !== -1 && negExIdx > envWildIdx && negExIdx > envDeepIdx,
      '.dockerignore places !.env.example after .env.* and **/.env.* for Docker negation'
    );

    for (const pat of [
      'node_modules/', '.git/', 'uploads/', '**/uploads/',
      'private_email_uploads/', '**/private_email_uploads/',
      'backups/', '**/backups/', 'backup_test/', '**/backup_test/',
      'backend/database/backup/', 'logs/', '**/logs/', '*.log',
      '*.db', '**/*.db', '*.sqlite', '**/*.sqlite', '*.sqlite3', '**/*.sqlite3',
      '*-shm', '**/*-shm', '*-wal', '**/*-wal', '*.zip', '**/*.zip', 'dist/',
    ]) {
      testAssert(dockerignoreLines.includes(pat), `.dockerignore includes pattern: ${pat}`);
    }

    // Ensure no broad wildcard test/.ps1/.gz/.tar patterns exist in .dockerignore
    for (const bannedWildcard of ['*.ps1', '*.gz', '*.tar', '*.tgz', 'test_*.js', '*_test.js', '*.test.js', '*.spec.js']) {
      testAssert(!dockerignoreLines.includes(bannedWildcard), `.dockerignore avoids broad wildcard: ${bannedWildcard}`);
    }

    // Real repo path-only dry scan (inspects paths only; never opens .env or personal files)
    const repoCollected    = collectProjectFiles(__dirname);
    const repoCollectedSet = new Set(repoCollected);
    for (const reqRel of [
      'package.json',
      'package-lock.json',
      '.env.example',
      'backend/server.js',
      'backend/controllers/testController.js',
      'backend/models/Test.js',
      'backend/routes/testRoutes.js',
      'frontend/tests.html',
      'frontend/css/tests.css',
      'frontend/js/tests.js',
      'scripts/backup.sh',
    ]) {
      testAssert(repoCollectedSet.has(reqRel), `Real repo collectProjectFiles keeps: ${reqRel}`);
    }

    for (const forbiddenPrefix of [
      '.env',
      '.git/',
      'node_modules/',
      'uploads/',
      'backend/uploads/',
      'private_email_uploads/',
      'logs/',
      'backend/logs/',
      'backups/',
      'backup_test/',
      'backend/database/backup/',
      'evidence/',
      'scratch/',
      'dist/',
      'fud_portal.db',
      'backend/database/fud_portal.db',
      'test_email_status_sync.js',
      'test_v118_fixes.js',
      'test_create_zip.js',
      'create_zip.js',
      'cbt_test.ps1',
    ]) {
      const hit = repoCollected.some((p) => {
        if (forbiddenPrefix === '.env') {
          return p === '.env' || (p.startsWith('.env.') && p !== '.env.example') || p.includes('/.env');
        }
        return forbiddenPrefix.endsWith('/') ? p.startsWith(forbiddenPrefix) : p === forbiddenPrefix;
      });
      testAssert(!hit, `Real repo collectProjectFiles excludes: ${forbiddenPrefix}`);
    }

    // Sanity check isExcludedRelativePath rejects arbitrary .env.* while keeping root .env.example
    testAssert(!isExcludedRelativePath('.env.example', false), 'Root .env.example allowlisted');
    testAssert(isExcludedRelativePath('nested/.env.example', false), 'Nested .env.example excluded');
    testAssert(isExcludedRelativePath('.env.railway', false), 'Custom .env.railway excluded');
    testAssert(!isExcludedRelativePath('scripts/ops.ps1', false), 'Non-test deployment .ps1 preserved');
    testAssert(!isExcludedRelativePath('frontend/assets/app.min.js.gz', false), 'Runtime .gz asset preserved');

  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
  }

  console.log('\n════════════════════════════════════════════════════════════════');
  console.log(`ZIP PACKAGING TEST RESULTS: ${passed} passed, ${failed} failed (total: ${passed + failed})`);
  console.log('════════════════════════════════════════════════════════════════');

  process.exit(failed > 0 ? 1 : 0);
})();
