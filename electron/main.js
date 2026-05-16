const { app, BrowserWindow, ipcMain, dialog, globalShortcut, protocol, net, shell } = require('electron');
const path = require('path');
const url = require('url');
const fs = require('fs');
const Store = require('electron-store');
const sidecar = require('./sidecar');
const logger = require('./logger');
const pathUtils = require('./path-utils');
const progressRelay = require('./progress-relay');

// Register custom protocol as privileged BEFORE app is ready
// This enables: standard URL parsing, stream support (for video seeking),
// secure context (needed for some codecs), and fetch API access
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'dubx-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    }
  }
]);
// ─── Electron Store ───────────────────────────────────────────────
const store = new Store({
  defaults: {
    apiKey: '',
    defaultSourceLang: 'auto',
    defaultTargetLang: 'hi',
    defaultMode: 'full',
    defaultWorkflow: 'full',
    defaultSpeakerMode: 'auto',
    defaultVoiceProfile: '',
    defaultPacingProfile: 'balanced',
    theme: 'dark',
    onboardingComplete: false,
    recentFiles: [],
    playlist: [],
    volume: 1.0,
    speed: 1.0,
    hfToken: '',
    synthConcurrency: 4,
    defaultExportFolder: '',
  }
});

const TTS_LANGUAGE_CODES = new Set(['en', 'es', 'fr', 'de', 'zh', 'it', 'vi', 'hi', 'ja']);

// ─── Supported Languages ─────────────────────────────────────────
const SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'Hindi' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'zh', name: 'Chinese' },
  { code: 'ja', name: 'Japanese' },
  { code: 'ko', name: 'Korean' },
  { code: 'ar', name: 'Arabic' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'ru', name: 'Russian' },
  { code: 'it', name: 'Italian' },
  { code: 'tr', name: 'Turkish' },
  { code: 'nl', name: 'Dutch' },
  { code: 'pl', name: 'Polish' },
  { code: 'bn', name: 'Bengali' },
  { code: 'ta', name: 'Tamil' },
  { code: 'te', name: 'Telugu' },
  { code: 'mr', name: 'Marathi' },
  { code: 'ur', name: 'Urdu' },
  { code: 'vi', name: 'Vietnamese' },
].map((lang) => ({
  ...lang,
  ttsSupported: TTS_LANGUAGE_CODES.has(lang.code),
}));

const VIDEO_EXTENSIONS = Array.from(pathUtils.VIDEO_EXTENSIONS);

let mainWindow = null;
const SIDECAR_PORT = 7432;

// ─── Create Window ────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 720,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    backgroundColor: '#0A0A0C',
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
    },
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    show: false,
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Open DevTools in development
  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
}

// ─── IPC Handlers ─────────────────────────────────────────────────

// Window controls
ipcMain.handle('window-minimize', () => mainWindow?.minimize());
ipcMain.handle('window-maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
  return mainWindow?.isMaximized();
});
ipcMain.handle('window-close', () => app.quit());
ipcMain.handle('window-is-maximized', () => mainWindow?.isMaximized());

// File open dialog
ipcMain.handle('open-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Video File',
    filters: [
      { name: 'Video Files', extensions: VIDEO_EXTENSIONS },
      { name: 'All Files', extensions: ['*'] },
    ],
    properties: ['openFile'],
  });
  if (!result.canceled && result.filePaths.length > 0) {
    try {
      const filePath = pathUtils.assertSafeMediaFile(result.filePaths[0]);
      addToRecentFiles(filePath);
      return filePath;
    } catch (err) {
      logger.warn('Rejected open-file path', { error: err.message });
      return { error: true, message: err.message };
    }
  }
  return null;
});

// Open folder dialog
ipcMain.handle('open-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Folder',
    properties: ['openDirectory'],
  });
  if (!result.canceled && result.filePaths.length > 0) {
    return result.filePaths[0];
  }
  return null;
});

// Save dialog (export)
ipcMain.handle('save-file', async (_, defaultName) => {
  const exportFolder = store.get('defaultExportFolder', '');
  const defaultPath = exportFolder
    ? path.join(exportFolder, defaultName || 'dubbed.mp4')
    : defaultName;
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Dubbed Video',
    defaultPath,
    filters: [
      { name: 'MP4 Video', extensions: ['mp4'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });
  return result.canceled ? null : result.filePath;
});

// Languages
ipcMain.handle('get-languages', () => SUPPORTED_LANGUAGES);

// Settings
ipcMain.handle('get-settings', () => {
  const settings = { ...store.store };
  if (!settings.defaultWorkflow && settings.defaultMode) {
    settings.defaultWorkflow = settings.defaultMode === 'preprocess' ? 'full' : settings.defaultMode;
  }
  if (!settings.defaultPacingProfile) settings.defaultPacingProfile = 'balanced';
  if (!settings.defaultSpeakerMode) settings.defaultSpeakerMode = 'auto';
  if (typeof settings.defaultVoiceProfile !== 'string') settings.defaultVoiceProfile = '';
  return settings;
});
ipcMain.handle('save-settings', (_, settings) => {
  for (const [key, value] of Object.entries(settings)) {
    store.set(key, value);
  }
  return store.store;
});

// Recent files
function addToRecentFiles(filePath) {
  let recent = store.get('recentFiles', []);
  recent = recent.filter(f => f.path !== filePath);
  recent.unshift({
    path: filePath,
    name: path.basename(filePath),
    openedAt: new Date().toISOString(),
  });
  if (recent.length > 20) recent = recent.slice(0, 20);
  store.set('recentFiles', recent);
}
ipcMain.handle('get-recent-files', () => store.get('recentFiles', []));
ipcMain.handle('add-recent-file', (_, filePath) => {
  addToRecentFiles(filePath);
  return store.get('recentFiles', []);
});

// Playlist
ipcMain.handle('get-playlist', () => store.get('playlist', []));
ipcMain.handle('save-playlist', (_, playlist) => {
  store.set('playlist', playlist);
  return true;
});

// ─── Python Sidecar Communication ─────────────────────────────────
const SIDECAR_BASE = `http://localhost:${SIDECAR_PORT}`;

async function sidecarFetch(endpoint, options = {}) {
  // POST requests (start-dub) need longer timeout — they run FFprobe + cache lookup
  const isPost = (options.method || 'GET').toUpperCase() === 'POST';
  const timeoutMs = isPost ? 120000 : 15000;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const fetch = (await import('node-fetch')).default;
    const url = `${SIDECAR_BASE}${endpoint}`;
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    clearTimeout(timer);
    const data = await response.json();
    if (!response.ok && !data.job_id) {
      return { error: true, message: data.detail || data.message || `Sidecar error ${response.status}` };
    }
    return data;
  } catch (err) {
    clearTimeout(timer);
    const isAbort = err.name === 'AbortError';
    const msg = isAbort
      ? `Request to ${endpoint} timed out after ${timeoutMs / 1000}s`
      : `AI engine unavailable: ${err.message}`;
    console.error(`[DubX] Sidecar fetch failed (${endpoint}):`, msg);
    return { error: true, message: msg };
  }
}

// Dubbing IPC
ipcMain.handle('start-dub', async (_, params) => {
  const apiKey = store.get('apiKey', '');
  const hfToken = store.get('hfToken', '');
  const synthConcurrency = store.get('synthConcurrency', 4);
  if (params?.video_path) {
    try {
      params.video_path = pathUtils.assertSafeMediaFile(params.video_path);
    } catch (err) {
      return { error: true, message: err.message };
    }
  }
  await sidecarFetch('/config', {
    method: 'POST',
    body: JSON.stringify({
      synth_concurrency: synthConcurrency,
      hf_token: hfToken || undefined,
    }),
  });
  const endpoint = params?.workflow === 'preview' ? '/dub/preview' : '/dub';
  const result = await sidecarFetch(endpoint, {
    method: 'POST',
    body: JSON.stringify({ ...params, api_key: apiKey }),
  });
  if (result?.job_id && !result.cached && result.status !== 'done') {
    progressRelay.start(result.job_id);
  }
  return result;
});

ipcMain.handle('get-dub-status', async (_, jobId) => {
  return sidecarFetch(`/dub/status/${jobId}`);
});

ipcMain.handle('cancel-dub', async (_, jobId) => {
  progressRelay.stop();
  return sidecarFetch(`/dub/cancel/${jobId}`, { method: 'POST' });
});

ipcMain.handle('get-cache', async () => {
  return sidecarFetch('/dub/cache');
});

ipcMain.handle('get-sidecar-health', async () => {
  return sidecarFetch('/health');
});

ipcMain.handle('reveal-in-explorer', async (_, filePath) => {
  try {
    const resolved = pathUtils.assertReadableFile(filePath);
    shell.showItemInFolder(resolved);
    return { ok: true };
  } catch (err) {
    return { error: true, message: err.message };
  }
});

ipcMain.handle('open-subtitle-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Subtitles',
    filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt'] }],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const filePath = result.filePaths[0];
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    return { path: filePath, content };
  } catch (err) {
    return { error: true, message: err.message };
  }
});

ipcMain.handle('list-folder-videos', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Folder with Videos',
    properties: ['openDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return [];
  return pathUtils.listVideosInDirectory(result.filePaths[0]);
});

ipcMain.handle('set-sidecar-config', async (_, configPatch) => {
  return sidecarFetch('/config', {
    method: 'POST',
    body: JSON.stringify(configPatch || {}),
  });
});

ipcMain.handle('get-dub-queue', async () => sidecarFetch('/dub/queue'));

ipcMain.handle('get-dub-jobs', async () => {
  return sidecarFetch('/dub/jobs');
});

ipcMain.handle('get-dub-artifacts', async (_, jobId) => {
  return sidecarFetch(`/dub/artifacts/${jobId}`);
});

ipcMain.handle('get-voices', async (_, targetLang) => {
  return sidecarFetch(`/voices?target_lang=${encodeURIComponent(targetLang || '')}`);
});

ipcMain.handle('clear-cache', async () => {
  return sidecarFetch('/cache/clear', { method: 'DELETE' });
});

ipcMain.handle('validate-key', async (_, apiKey) => {
  // Validate directly against NVIDIA NIM API from Node.js (no sidecar needed)
  try {
    const fetch = (await import('node-fetch')).default;

    // Quick format check
    if (!apiKey || !apiKey.startsWith('nvapi-')) {
      return { valid: false, message: 'Key must start with nvapi-' };
    }

    // Test against NVIDIA NIM API
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const response = await fetch('https://integrate.api.nvidia.com/v1/models', {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Accept': 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (response.ok) {
      return { valid: true, message: 'API key is valid' };
    } else if (response.status === 401 || response.status === 403) {
      return { valid: false, message: 'Invalid or expired API key' };
    } else {
      // Any other response — key format is likely valid
      const text = await response.text().catch(() => '');
      return { valid: false, message: `API returned ${response.status}: ${text.slice(0, 100)}` };
    }
  } catch (err) {
    // Network error — can't reach NVIDIA servers
    if (err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED') {
      return { valid: false, message: 'Cannot reach NVIDIA servers. Check your internet connection.' };
    }
    if (err.type === 'request-timeout' || err.name === 'AbortError') {
      return { valid: false, message: 'Request timed out. Check your internet connection.' };
    }
    return { valid: false, message: `Connection error: ${err.message}` };
  }
});

ipcMain.handle('generate-subtitles', async (_, params) => {
  const apiKey = store.get('apiKey', '');
  return sidecarFetch('/subtitles/generate', {
    method: 'POST',
    body: JSON.stringify({ ...params, api_key: apiKey }),
  });
});

// ─── Global Hotkeys ───────────────────────────────────────────────
function registerHotkeys() {
  // Media keys are sent to renderer via IPC
  const hotkeyMap = {
    'Space': 'hotkey-playpause',
    'Left': 'hotkey-seek-back',
    'Right': 'hotkey-seek-forward',
    'Up': 'hotkey-volume-up',
    'Down': 'hotkey-volume-down',
    'F': 'hotkey-fullscreen',
    'M': 'hotkey-mute',
    'Escape': 'hotkey-escape',
  };

  // We don't register global shortcuts (they steal focus from other apps)
  // Instead, we handle them via keydown in the renderer
  // and send the actions back via IPC if needed
}

progressRelay.configure({
  sidecarFetch,
  sendToRenderer: (channel, data) => mainWindow?.webContents.send(channel, data),
});

// ─── App Lifecycle ────────────────────────────────────────────────
app.whenReady().then(async () => {
  // Register custom protocol for local media files
  // This avoids URL encoding issues with # ? % and special characters in filenames
  protocol.handle('dubx-media', async (request) => {
    const requestUrl = request.url;
    let filePath;

    try {
      // With standard:true, dubx-media:///C:/path/file.mp4 becomes:
      //   host = 'c', pathname = '/%3A/path/file.mp4' OR
      //   host = 'c', pathname = '/path/file.mp4' (colon stripped)
      // Without standard, it might stay as dubx-media:///C:/path/file.mp4
      const parsed = new URL(requestUrl);
      
      if (parsed.hostname) {
        // Standard URL parsing consumed the drive letter as hostname
        // Reconstruct: hostname='c', pathname='/Users/...' → 'C:/Users/...'
        const driveLetter = parsed.hostname.toUpperCase();
        const pathPart = decodeURIComponent(parsed.pathname);
        filePath = driveLetter + ':' + pathPart;
      } else {
        // Non-standard: pathname contains full path like /C:/Users/...
        filePath = decodeURIComponent(parsed.pathname);
        // On Windows, remove leading slash: /C:/path → C:/path
        if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(filePath)) {
          filePath = filePath.slice(1);
        }
      }
    } catch (e) {
      // Fallback: strip protocol and decode
      filePath = decodeURIComponent(
        requestUrl.replace('dubx-media:///', '').replace('dubx-media://', '')
      );
    }

    console.log('[DubX] dubx-media request:', requestUrl, '→', filePath);

    // Check file exists before attempting fetch
    if (!fs.existsSync(filePath)) {
      console.error('[DubX] File not found:', filePath);
      return new Response('File not found', { status: 404 });
    }

    try {
      const fileUrl = url.pathToFileURL(filePath).href;
      return await net.fetch(fileUrl);
    } catch (err) {
      console.error('[DubX] dubx-media fetch error:', filePath, err.message);
      return new Response('Failed to read file', { status: 500 });
    }
  });

  createWindow();

  // Start Python sidecar
  try {
    sidecar.start(SIDECAR_PORT);
    const health = await sidecar.waitForReady(SIDECAR_PORT);
    logger.info('Python sidecar is ready', { health: health?.status });
    const synthConcurrency = store.get('synthConcurrency', 4);
    const hfToken = store.get('hfToken', '');
    await sidecarFetch('/config', {
      method: 'POST',
      body: JSON.stringify({ synth_concurrency: synthConcurrency, hf_token: hfToken || undefined }),
    });
    mainWindow?.webContents.send('sidecar-status', { ready: true, health });
  } catch (err) {
    logger.error('Failed to start Python sidecar', { error: err.message });
    mainWindow?.webContents.send('sidecar-status', { ready: false, error: err.message });
  }

  registerHotkeys();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  progressRelay.stop();
  sidecar.stop();
  globalShortcut.unregisterAll();
});
