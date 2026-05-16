const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

let pythonProcess = null;

/**
 * Check if running in dev mode (not packaged).
 * We check if the local python-sidecar directory exists alongside the electron/ dir.
 */
function isDev() {
  const localSidecar = path.join(__dirname, '..', 'python-sidecar');
  return fs.existsSync(localSidecar);
}

/**
 * Resolve the Python executable path.
 * Searches common install locations on Windows.
 */
function resolvePythonDev() {
  if (process.platform !== 'win32') {
    return 'python3';
  }

  const userHome = process.env.USERPROFILE || process.env.HOME || '';
  const candidates = [
    // Python installed via winget / python.org installer
    path.join(userHome, 'AppData', 'Local', 'Programs', 'Python', 'Python312', 'python.exe'),
    path.join(userHome, 'AppData', 'Local', 'Programs', 'Python', 'Python311', 'python.exe'),
    path.join(userHome, 'AppData', 'Local', 'Programs', 'Python', 'Python313', 'python.exe'),
    path.join(userHome, 'AppData', 'Local', 'Programs', 'Python', 'Python310', 'python.exe'),
    // System-wide installs
    'C:\\Python312\\python.exe',
    'C:\\Python311\\python.exe',
    'C:\\Python313\\python.exe',
    // Anaconda / Miniconda
    path.join(userHome, 'miniconda3', 'python.exe'),
    path.join(userHome, 'anaconda3', 'python.exe'),
  ];

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      console.log(`[Sidecar] Found Python at: ${p}`);
      return p;
    }
  }

  // Last resort: try 'python' from PATH (may be the broken Windows Store alias)
  console.warn('[Sidecar] Python not found in known locations, falling back to PATH');
  return 'python';
}

function resolvePython() {
  if (!isDev()) {
    const bundledCandidates = [
      path.join(process.resourcesPath, 'python-sidecar', 'python', 'python.exe'),
      path.join(process.resourcesPath, 'python-sidecar', 'python', 'python3.exe'),
      path.join(process.resourcesPath, 'python', 'python.exe'),
    ];
    for (const candidate of bundledCandidates) {
      if (fs.existsSync(candidate)) {
        console.log(`[Sidecar] Using bundled Python: ${candidate}`);
        return candidate;
      }
    }
    console.warn('[Sidecar] Bundled Python not found; falling back to system Python');
  }
  return resolvePythonDev();
}

/**
 * Resolve the sidecar directory path.
 */
function resolveSidecarDir() {
  if (isDev()) {
    return path.join(__dirname, '..', 'python-sidecar');
  }
  return path.join(process.resourcesPath, 'python-sidecar');
}

/**
 * Find FFmpeg bin directory on the system.
 */
function resolveFFmpegDir() {
  const bundled = path.join(process.resourcesPath, 'ffmpeg', 'bin');
  if (!isDev() && fs.existsSync(path.join(bundled, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))) {
    return bundled;
  }

  if (process.platform !== 'win32') {
    return shutilWhichFfmpeg();
  }

  const userHome = process.env.USERPROFILE || '';
  const wingetBase = path.join(userHome, 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages');

  // Search winget packages for FFmpeg
  if (fs.existsSync(wingetBase)) {
    try {
      const entries = fs.readdirSync(wingetBase);
      for (const entry of entries) {
        if (entry.toLowerCase().includes('ffmpeg')) {
          // Find the bin directory recursively
          const pkgDir = path.join(wingetBase, entry);
          const binCandidates = [];
          const findBin = (dir, depth = 0) => {
            if (depth > 3) return;
            try {
              const items = fs.readdirSync(dir);
              if (items.includes('ffmpeg.exe')) {
                binCandidates.push(dir);
                return;
              }
              for (const item of items) {
                const full = path.join(dir, item);
                if (fs.statSync(full).isDirectory()) {
                  findBin(full, depth + 1);
                }
              }
            } catch { /* ignore permission errors */ }
          };
          findBin(pkgDir);
          if (binCandidates.length > 0) return binCandidates[0];
        }
      }
    } catch { /* ignore */ }
  }

  // Check common system locations
  const systemCandidates = [
    'C:\\ffmpeg\\bin',
    'C:\\tools\\ffmpeg\\bin',
    path.join(userHome, 'ffmpeg', 'bin'),
  ];
  for (const p of systemCandidates) {
    if (fs.existsSync(path.join(p, 'ffmpeg.exe'))) return p;
  }

  return shutilWhichFfmpeg();
}

function shutilWhichFfmpeg() {
  const names = process.platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg'];
  const pathEnv = (process.env.PATH || '').split(path.delimiter);
  for (const dir of pathEnv) {
    for (const name of names) {
      const full = path.join(dir, name);
      if (fs.existsSync(full)) return path.dirname(full);
    }
  }
  return null;
}

/**
 * Start the Python FastAPI sidecar server.
 */
function start(port = 7432) {
  if (pythonProcess) {
    console.log('[Sidecar] Already running');
    return;
  }

  const pythonExe = resolvePython();
  const sidecarDir = resolveSidecarDir();
  const mainScript = path.join(sidecarDir, 'main.py');

  console.log(`[Sidecar] Starting: ${pythonExe} ${mainScript} --port ${port}`);
  console.log(`[Sidecar] CWD: ${sidecarDir}`);

  // Build environment with FFmpeg in PATH
  const env = { ...process.env };
  const ffmpegDir = resolveFFmpegDir();
  if (ffmpegDir) {
    console.log(`[Sidecar] Found FFmpeg at: ${ffmpegDir}`);
    env.PATH = ffmpegDir + ';' + (env.PATH || '');
  } else {
    console.warn('[Sidecar] FFmpeg not found — audio extraction will fail');
  }

  pythonProcess = spawn(pythonExe, [mainScript, '--port', String(port)], {
    cwd: sidecarDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });

  pythonProcess.stdout.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg) console.log(`[Sidecar stdout] ${msg}`);
  });

  pythonProcess.stderr.on('data', (data) => {
    const msg = data.toString().trim();
    if (msg) console.log(`[Sidecar stderr] ${msg}`);
  });

  pythonProcess.on('error', (err) => {
    console.error(`[Sidecar] Failed to start: ${err.message}`);
    pythonProcess = null;
  });

  pythonProcess.on('exit', (code, signal) => {
    console.log(`[Sidecar] Exited with code ${code}, signal ${signal}`);
    pythonProcess = null;
  });
}

/**
 * Stop the Python sidecar.
 */
function stop() {
  if (pythonProcess) {
    console.log('[Sidecar] Stopping...');
    if (process.platform === 'win32') {
      // On Windows, spawn taskkill to kill the process tree
      spawn('taskkill', ['/pid', String(pythonProcess.pid), '/f', '/t'], { stdio: 'ignore' });
    } else {
      pythonProcess.kill('SIGTERM');
    }
    pythonProcess = null;
  }
}

/**
 * Wait for the sidecar to be ready by polling /health.
 * @param {number} port
 * @param {number} intervalMs - Poll interval in ms (default 500)
 * @param {number} timeoutMs - Max wait time in ms (default 30000)
 * @returns {Promise<void>}
 */
async function waitForReady(port = 7432, intervalMs = 500, timeoutMs = 30000) {
  const fetch = (await import('node-fetch')).default;
  const url = `http://localhost:${port}/health`;
  const startTime = Date.now();

  return new Promise((resolve, reject) => {
    const poll = async () => {
      if (Date.now() - startTime > timeoutMs) {
        reject(new Error(`Sidecar not ready after ${timeoutMs / 1000}s`));
        return;
      }

      try {
        const response = await fetch(url, { timeout: 2000 });
        if (response.ok) {
          const data = await response.json();
          if (data.status === 'ok' || data.status === 'degraded') {
            resolve(data);
            return;
          }
        }
      } catch {
        // Not ready yet, keep polling
      }

      setTimeout(poll, intervalMs);
    };

    poll();
  });
}

module.exports = { start, stop, waitForReady };
