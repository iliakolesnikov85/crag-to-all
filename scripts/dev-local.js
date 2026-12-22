// `npm run dev-local:start`: builds the shared packages, then runs the Auth and
// Storage emulators, crag-api and crag-explorer (dev-local mode) in one terminal,
// each output line marked with its name. Run `npm run setup` once before.
//
// Each process starts with node itself, not through `npm run`: npm passes Ctrl-C on
// to its script, which has already had Ctrl-C from the terminal, and the emulator
// takes a second Ctrl-C as a forced stop that skips saving emulator-data. Keep the
// commands in step with each package's own dev-local script.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..');
const SHARED_PACKAGES = ['packages/shared-crag', 'packages/shared-firebase'];
const PROCESSES = [
  {
    name: 'emulator',
    color: 33,
    dir: 'packages/shared-firebase',
    entry: (dir) => path.join(dir, 'scripts', 'start-emulator.js'),
  },
  {
    name: 'api',
    color: 36,
    dir: 'crag-api',
    entry: (dir) => binEntry(dir, 'tsx'),
    args: ['watch', 'src/index.ts'],
  },
  {
    name: 'explorer',
    color: 35,
    dir: 'crag-explorer',
    entry: (dir) => binEntry(dir, 'vite'),
    env: { VITE_DEV_LOCAL: 'true' },
  },
];
// npm on macOS and Linux sends the runner its own copy of the terminal's Ctrl-C.
const SAME_CTRL_C_MS = 1000;

const useColor = Boolean(process.stdout.isTTY) && !('NO_COLOR' in process.env);
const labelWidth = Math.max(...PROCESSES.map((p) => p.name.length)) + 2;
const running = new Set();
let stopRequestedAt = 0;
let failed = false;

function log(message) {
  console.log(useColor ? `\x1b[1m${message}\x1b[0m` : message);
}

function binEntry(projectDir, pkg) {
  const pkgDir = path.join(projectDir, 'node_modules', pkg);
  const { bin } = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  return path.join(pkgDir, typeof bin === 'string' ? bin : bin[pkg]);
}

function missingInstalls() {
  const dirs = [...SHARED_PACKAGES, ...PROCESSES.map((p) => p.dir)];
  return [...new Set(dirs)].filter((dir) => !fs.existsSync(path.join(repoRoot, dir, 'node_modules')));
}

function buildSharedPackages() {
  for (const dir of SHARED_PACKAGES) {
    log(`Building ${dir}`);
    const result = spawnSync('npm run build', { cwd: path.join(repoRoot, dir), stdio: 'inherit', shell: true });
    if (result.status !== 0) return false;
  }
  return true;
}

function prefixLines(stream, label, out) {
  let pending = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    const lines = (pending + chunk).split(/\r?\n/);
    pending = lines.pop();
    for (const line of lines) out.write(`${label}${line}\n`);
  });
  stream.on('end', () => {
    if (pending) out.write(`${label}${pending}\n`);
  });
}

function start({ name, color, cwd, script, args = [], env = {} }) {
  const tag = `[${name}]`.padEnd(labelWidth);
  const label = useColor ? `\x1b[${color}m${tag}\x1b[0m ` : `${tag} `;
  const child = spawn(process.execPath, [script, ...args], {
    cwd,
    env: { ...process.env, ...(useColor ? { FORCE_COLOR: '1' } : {}), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.add(child);
  prefixLines(child.stdout, label, process.stdout);
  prefixLines(child.stderr, label, process.stderr);
  child.on('error', (error) => {
    console.error(`${label}could not start:`, error);
  });
  child.on('close', (code, signal) => {
    running.delete(child);
    if (!stopRequestedAt) {
      if (code !== 0) failed = true;
      const others = running.size > 0 ? ' Press Ctrl-C to stop the others.' : '';
      log(`${name} exited with ${signal ? `signal ${signal}` : `code ${code}`}.${others}`);
    }
    if (running.size === 0) process.exitCode = failed && !stopRequestedAt ? 1 : 0;
  });
}

function main() {
  const missing = missingInstalls();
  if (missing.length > 0) {
    console.error(`No node_modules in ${missing.join(', ')}. Run \`npm run setup\` first.`);
    process.exit(1);
  }
  if (!buildSharedPackages()) process.exit(1);
  // Resolved before any process starts, so a broken install starts none of them.
  const commands = PROCESSES.map((config) => {
    const cwd = path.join(repoRoot, config.dir);
    return { ...config, cwd, script: config.entry(cwd) };
  });

  // The terminal sends Ctrl-C to every process here, and each one stops by itself.
  process.on('SIGINT', () => {
    const now = Date.now();
    if (!stopRequestedAt) {
      stopRequestedAt = now;
      log('Stopping. The emulator saves emulator-data first; press Ctrl-C again to quit without waiting.');
    } else if (now - stopRequestedAt > SAME_CTRL_C_MS) {
      process.exit(130);
    }
  });
  process.on('SIGTERM', () => {
    stopRequestedAt ||= Date.now();
    for (const child of running) child.kill('SIGTERM');
  });

  for (const command of commands) start(command);
}

main();
