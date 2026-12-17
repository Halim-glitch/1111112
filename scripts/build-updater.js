/**
 * Builds a clean, uploadable TATKAL PRO Windows NSIS updater `.exe` (e.g. 2.2.0)
 * inside `dist/updater/` and automatically removes previous updater files in
 * `dist/updater/` so old updater artifacts do not accumulate.
 *
 * Strictly scoped to `dist/updater/` and its temporary `dist/.updater-stage/`.
 * Never touches project source files, `package.json`, or user data.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const UPDATER_OUT_DIR = path.join(DIST_DIR, 'updater');
const STAGE_DIR = path.join(DIST_DIR, '.updater-stage');
const UPDATER_FILE_RE = /^(?:(?:TATKAL|SPEED|HUMERA)-PRO-Updater-.*\.(?:exe|zip|blockmap)|latest\.(?:json|yml))$/i;

function normalizeVersion(raw) {
  const cleaned = String(raw || '2.2.0').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:[-+]([0-9A-Za-z.-]+))?$/);
  if (!match) {
    throw new Error(`Invalid updater version "${raw}". Use format like 2.2 or 2.2.0.`);
  }
  const major = match[1];
  const minor = match[2];
  const patch = match[3] ?? '0';
  const suffix = match[4] ? `-${match[4]}` : '';
  return `${major}.${minor}.${patch}${suffix}`;
}

function parseCliArgs(argv) {
  let rawVersion = '';
  let notes = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--version' && argv[i + 1]) {
      rawVersion = argv[++i];
    } else if (arg === '--notes' && argv[i + 1]) {
      notes = argv[++i];
    } else if (!arg.startsWith('-') && !rawVersion) {
      rawVersion = arg;
    }
  }
  const version = normalizeVersion(rawVersion || '2.2.0');
  return {
    version,
    notes: notes || `TATKAL PRO v${version} desktop update release`,
  };
}

function ensureDiskSpace(minBytes = 650 * 1024 * 1024) {
  if (typeof fs.statfsSync !== 'function') return;
  const stats = fs.statfsSync(ROOT_DIR);
  const freeBytes = Number(stats.bavail) * Number(stats.bsize);
  const freeMb = Math.round(freeBytes / (1024 * 1024));
  console.log(`[build-updater] Free disk space: ${freeMb} MB`);
  if (freeBytes < minBytes) {
    throw new Error(
      `Insufficient disk space (${freeMb} MB free). Free at least ${Math.round(minBytes / (1024 * 1024))} MB before building.`,
    );
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let read = 0;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(read === buf.length ? buf : buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

function cleanOldUpdaterFiles(keepNames = new Set()) {
  if (!fs.existsSync(UPDATER_OUT_DIR)) return [];
  const removed = [];
  for (const entry of fs.readdirSync(UPDATER_OUT_DIR, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (keepNames.has(entry.name)) continue;
    if (!UPDATER_FILE_RE.test(entry.name)) continue;
    const target = path.join(UPDATER_OUT_DIR, entry.name);
    fs.unlinkSync(target);
    removed.push(entry.name);
  }
  return removed;
}

function main() {
  const { version, notes } = parseCliArgs(process.argv.slice(2));

  const builderBin = path.join(
    ROOT_DIR,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder',
  );
  if (!fs.existsSync(builderBin)) {
    throw new Error(`Missing electron-builder binary at ${builderBin}`);
  }

  fs.mkdirSync(UPDATER_OUT_DIR, { recursive: true });
  // Remove any previous updater files before staging so old artifacts never pile up or waste C: space
  const removed = cleanOldUpdaterFiles();
  for (const name of removed) {
    console.log(`[build-updater] Deleted previous updater file: ${name}`);
  }

  ensureDiskSpace();

  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STAGE_DIR, { recursive: true });

  console.log(`[build-updater] Building NSIS updater for v${version} in isolated staging folder...`);
  const args = [
    '--win',
    'nsis',
    '--x64',
    `-c.extraMetadata.version=${version}`,
    '-c.directories.output=dist/.updater-stage',
  ];

  const res =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', builderBin, ...args], {
          cwd: ROOT_DIR,
          stdio: 'inherit',
          env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
        })
      : spawnSync(builderBin, args, {
          cwd: ROOT_DIR,
          stdio: 'inherit',
          env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
        });

  if (res.status !== 0) {
    throw new Error(`electron-builder failed with exit code ${res.status}`);
  }

  const exeFiles = fs
    .readdirSync(STAGE_DIR)
    .filter((n) => n.toLowerCase().endsWith('.exe') && !n.includes('__uninstaller'));
  if (exeFiles.length === 0) {
    throw new Error(`No installer .exe found inside ${STAGE_DIR}`);
  }

  const builtExePath = path.join(STAGE_DIR, exeFiles[0]);
  const outFileName = `TATKAL-PRO-Updater-${version}.exe`;
  const outExePath = path.join(UPDATER_OUT_DIR, outFileName);
  const manifestPath = path.join(UPDATER_OUT_DIR, 'latest.json');

  fs.copyFileSync(builtExePath, outExePath);
  const fileSize = fs.statSync(outExePath).size;
  const sha256 = sha256File(outExePath);

  const manifest = {
    version,
    channel: 'stable',
    file: outFileName,
    file_name: outFileName,
    file_size: fileSize,
    sha256,
    min_supported_version: '1.1.0',
    is_mandatory: false,
    notes,
    published_at: new Date().toISOString(),
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log('[build-updater] Success:');
  console.log(`  Updater EXE : ${outExePath}`);
  console.log(`  Manifest    : ${manifestPath}`);
  console.log(`  Size (bytes): ${fileSize}`);
  console.log(`  SHA-256     : ${sha256}`);
}

try {
  main();
} finally {
  // Always clean staging dir so old unpacked intermediate builds do not consume disk space
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
}
