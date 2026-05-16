/**
 * DubX settings panel and onboarding controller.
 */

class SettingsManager {
  constructor() {
    this.container = document.getElementById('settings-container');
    this._init();
  }

  async _init() {
    this._renderSettingsPanel();
    await this._populateLanguages();
    await this._loadSettings();
    await this._loadCacheSize();
    this._checkOnboarding();
  }

  _renderSettingsPanel() {
    this.container.innerHTML = `
      <div class="form-group">
        <label class="form-label">NVIDIA NIM API Key</label>
        <div class="form-row">
          <input type="password" class="input" id="settings-api-key" placeholder="nvapi-xxxxx..." style="flex:1;">
          <button class="btn btn-sm" id="settings-test-key">Test</button>
          <button class="btn btn-sm btn-primary" id="settings-save-key">Save</button>
        </div>
        <p class="mt-2 text-sm" id="settings-key-status" style="min-height:18px;"></p>
      </div>

      <div class="form-group">
        <label class="form-label">Default Source Language</label>
        <select class="select" id="settings-source-lang">
          <option value="auto">Auto-detect</option>
        </select>
      </div>

      <div class="form-group">
        <label class="form-label">Default Target Language</label>
        <select class="select" id="settings-target-lang"></select>
      </div>

      <div class="form-group">
        <label class="form-label">Default Workflow</label>
        <select class="select" id="settings-workflow">
          <option value="full">Full Dub</option>
          <option value="preview">Preview</option>
          <option value="export">Export</option>
          <option value="subtitles">Subtitles</option>
        </select>
      </div>

      <div class="form-group">
        <label class="form-label">Speaker Mode</label>
        <select class="select" id="settings-speaker-mode">
          <option value="auto">Auto speaker mapping</option>
          <option value="single">Single narrator</option>
        </select>
      </div>

      <div class="form-group">
        <label class="form-label">Default Pacing</label>
        <select class="select" id="settings-pacing-profile">
          <option value="tight">Tight</option>
          <option value="balanced">Balanced</option>
          <option value="expressive">Expressive</option>
        </select>
      </div>

      <div class="form-group">
        <label class="form-label">Hugging Face Token (optional diarization)</label>
        <input type="password" class="input" id="settings-hf-token" placeholder="hf_...">
        <p class="mt-2 text-sm" style="color:var(--text-muted);">For multi-speaker detection via pyannote. See requirements-optional.txt</p>
      </motion.div>

      <div class="form-group">
        <label class="form-label">TTS concurrency (1–16)</label>
        <input type="number" class="input" id="settings-synth-concurrency" min="1" max="16" value="4">
      </motion.div>

      <div class="form-group">
        <label class="form-label">Default export folder</label>
        <input type="text" class="input" id="settings-export-folder" placeholder="Optional folder for exports">
      </motion.div>

      <div class="form-group">
        <label class="form-label">Cache</label>
        <div class="form-row">
          <span class="text-sm" id="settings-cache-size" style="color:var(--text-secondary);">0 items</span>
          <button class="btn btn-sm btn-danger" id="settings-clear-cache" style="margin-left:auto;">Clear Cache</button>
        </div>
      </div>

      <div class="settings-divider"></div>

      <div class="form-group">
        <label class="form-label">Appearance</label>
        <div class="mode-toggle" id="settings-theme-toggle">
          <button class="mode-btn" data-theme-val="dark">Dark</button>
          <button class="mode-btn" data-theme-val="light">Light</button>
        </div>
      </div>

      <div style="margin-top:var(--space-6);padding-top:var(--space-4);border-top:1px solid var(--border);">
        <p style="font-size:12px;color:var(--text-muted);text-align:center;">
          <strong style="color:var(--text-secondary);">DubX</strong> v2.0.0<br>
          NVIDIA workflow with preview reuse and speaker-aware dubbing
        </p>
      </div>
    `;

    this._bindSettingsEvents();
  }

  _bindSettingsEvents() {
    document.getElementById('settings-test-key')?.addEventListener('click', async () => {
      const key = document.getElementById('settings-api-key').value.trim();
      const statusEl = document.getElementById('settings-key-status');
      if (!key) {
        statusEl.innerHTML = '<span style="color:var(--warning)">Enter a key first</span>';
        return;
      }
      if (!key.startsWith('nvapi-')) {
        statusEl.innerHTML = '<span style="color:var(--warning)">Key should start with nvapi-</span>';
        return;
      }

      statusEl.innerHTML = '<span style="color:var(--text-muted)">Testing against NVIDIA servers...</span>';
      try {
        const result = await window.dubx.validateKey(key);
        if (result.valid) {
          statusEl.innerHTML = '<span style="color:var(--success)">API key is valid.</span>';
        } else {
          statusEl.innerHTML = `<span style="color:var(--error)">${result.message || 'Invalid key'}</span>`;
        }
      } catch (err) {
        statusEl.innerHTML = '<span style="color:var(--error)">Validation failed. Check your internet connection.</span>';
      }
    });

    document.getElementById('settings-save-key')?.addEventListener('click', async () => {
      const key = document.getElementById('settings-api-key').value.trim();
      const hfToken = document.getElementById('settings-hf-token')?.value.trim() || '';
      const synthConcurrency = Number(document.getElementById('settings-synth-concurrency')?.value || 4);
      const defaultExportFolder = document.getElementById('settings-export-folder')?.value.trim() || '';
      try {
        await window.dubx.saveSettings({
          apiKey: key,
          hfToken,
          synthConcurrency,
          defaultExportFolder,
        });
        await window.dubx.setSidecarConfig({
          synth_concurrency: synthConcurrency,
          hf_token: hfToken || undefined,
        });
        showToast('Settings saved', 'success');
        checkApiKey();
      } catch (err) {
        showToast('Failed to save settings', 'error');
      }
    });

    const settingMap = {
      'settings-source-lang': 'defaultSourceLang',
      'settings-target-lang': 'defaultTargetLang',
      'settings-workflow': 'defaultWorkflow',
      'settings-speaker-mode': 'defaultSpeakerMode',
      'settings-pacing-profile': 'defaultPacingProfile',
    };

    Object.keys(settingMap).forEach((id) => {
      document.getElementById(id)?.addEventListener('change', async (event) => {
        try {
          await window.dubx.saveSettings({ [settingMap[id]]: event.target.value });
        } catch (err) {
          console.warn('Failed to save setting:', id, err);
        }
      });
    });

    document.getElementById('settings-clear-cache')?.addEventListener('click', async () => {
      try {
        const result = await window.dubx.clearCache();
        if (result.error) {
          showToast('AI engine offline - could not clear cache.', 'warning');
        } else {
          showToast('Cache cleared', 'success');
          document.getElementById('settings-cache-size').textContent = '0 items';
        }
      } catch (err) {
        showToast('Failed to clear cache', 'error');
      }
    });

    const themeToggle = document.getElementById('settings-theme-toggle');
    if (themeToggle) {
      const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
      themeToggle.querySelectorAll('.mode-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.themeVal === currentTheme);
        btn.addEventListener('click', () => {
          themeToggle.querySelectorAll('.mode-btn').forEach((item) => item.classList.remove('active'));
          btn.classList.add('active');
          if (window.setTheme) window.setTheme(btn.dataset.themeVal);
        });
      });
    }
  }

  async _populateLanguages() {
    const fallback = [
      { code: 'en', name: 'English' }, { code: 'hi', name: 'Hindi' },
      { code: 'es', name: 'Spanish' }, { code: 'fr', name: 'French' },
      { code: 'de', name: 'German' }, { code: 'zh', name: 'Chinese' },
      { code: 'ja', name: 'Japanese' }, { code: 'ko', name: 'Korean' },
      { code: 'ar', name: 'Arabic' }, { code: 'pt', name: 'Portuguese' },
      { code: 'ru', name: 'Russian' }, { code: 'it', name: 'Italian' },
      { code: 'tr', name: 'Turkish' }, { code: 'nl', name: 'Dutch' },
      { code: 'pl', name: 'Polish' }, { code: 'bn', name: 'Bengali' },
      { code: 'ta', name: 'Tamil' }, { code: 'te', name: 'Telugu' },
      { code: 'mr', name: 'Marathi' }, { code: 'ur', name: 'Urdu' },
      { code: 'vi', name: 'Vietnamese' },
    ];

    let languages = fallback;
    try {
      const result = await window.dubx.getLanguages();
      if (Array.isArray(result) && result.length > 0) languages = result;
    } catch (err) {
      console.warn('Failed to load languages via IPC, using fallback:', err);
    }

    const srcSelect = document.getElementById('settings-source-lang');
    const tgtSelect = document.getElementById('settings-target-lang');
    languages.forEach((lang) => {
      srcSelect.appendChild(new Option(lang.name, lang.code));
      const label = lang.ttsSupported === false ? `${lang.name} (subtitles only)` : lang.name;
      tgtSelect.appendChild(new Option(label, lang.code));
    });
    tgtSelect.value = 'hi';
  }

  async _loadSettings() {
    try {
      const settings = await window.dubx.getSettings();
      if (settings.apiKey) document.getElementById('settings-api-key').value = settings.apiKey;
      if (settings.defaultSourceLang) document.getElementById('settings-source-lang').value = settings.defaultSourceLang;
      if (settings.defaultTargetLang) document.getElementById('settings-target-lang').value = settings.defaultTargetLang;
      const workflow = settings.defaultWorkflow || (settings.defaultMode === 'preprocess' ? 'full' : settings.defaultMode);
      if (workflow) document.getElementById('settings-workflow').value = workflow;
      if (settings.defaultSpeakerMode) document.getElementById('settings-speaker-mode').value = settings.defaultSpeakerMode;
      if (settings.defaultPacingProfile) document.getElementById('settings-pacing-profile').value = settings.defaultPacingProfile;
      if (settings.hfToken) document.getElementById('settings-hf-token').value = settings.hfToken;
      if (settings.synthConcurrency) document.getElementById('settings-synth-concurrency').value = settings.synthConcurrency;
      if (settings.defaultExportFolder) document.getElementById('settings-export-folder').value = settings.defaultExportFolder;
    } catch (err) {
      console.warn('Failed to load settings:', err);
    }
  }

  async _loadCacheSize() {
    try {
      const result = await window.dubx.getCache();
      const items = Array.isArray(result?.items) ? result.items : Array.isArray(result?.entries) ? result.entries : [];
      const count = items.length;
      document.getElementById('settings-cache-size').textContent = `${count} cached workflow${count === 1 ? '' : 's'}`;
    } catch (err) {
      const sizeEl = document.getElementById('settings-cache-size');
      if (sizeEl) sizeEl.textContent = 'Unavailable';
    }
  }

  async _checkOnboarding() {
    try {
      const settings = await window.dubx.getSettings();
      if (!settings.onboardingComplete) this._showOnboarding();
    } catch (err) {
      console.warn('Failed to check onboarding state:', err);
    }
  }

  _showOnboarding() {
    const overlay = document.getElementById('onboarding-overlay');
    overlay.classList.add('active');

    document.getElementById('onboard-next-1')?.addEventListener('click', () => {
      document.getElementById('onboard-step-1').classList.add('hidden');
      document.getElementById('onboard-step-2').classList.remove('hidden');
    });

    document.getElementById('onboard-validate-btn')?.addEventListener('click', async () => {
      const key = document.getElementById('onboard-api-key').value.trim();
      const statusEl = document.getElementById('onboard-key-status');
      if (!key) {
        statusEl.innerHTML = '<span style="color:var(--warning)">Enter a key first</span>';
        return;
      }
      if (!key.startsWith('nvapi-')) {
        statusEl.innerHTML = '<span style="color:var(--warning)">Key should start with nvapi-</span>';
        return;
      }

      statusEl.innerHTML = '<span style="color:var(--text-muted)">Validating with NVIDIA...</span>';
      try {
        const result = await window.dubx.validateKey(key);
        if (result.valid) {
          statusEl.innerHTML = '<span style="color:var(--success)">Key is valid.</span>';
          await window.dubx.saveSettings({ apiKey: key });
        } else {
          statusEl.innerHTML = `<span style="color:var(--error)">${result.message || 'Invalid key'}</span>`;
        }
      } catch (err) {
        statusEl.innerHTML = '<span style="color:var(--error)">Validation failed. Check your internet connection.</span>';
      }
    });

    const goToStep3 = () => {
      document.getElementById('onboard-step-2').classList.add('hidden');
      document.getElementById('onboard-step-3').classList.remove('hidden');
      this._checkDependencies();
    };

    document.getElementById('onboard-next-2')?.addEventListener('click', goToStep3);
    document.getElementById('onboard-skip-2')?.addEventListener('click', goToStep3);

    document.getElementById('onboard-finish')?.addEventListener('click', async () => {
      try {
        await window.dubx.saveSettings({ onboardingComplete: true });
      } catch (err) {
        console.warn('Failed to persist onboarding state:', err);
      }
      overlay.classList.remove('active');
      checkApiKey();
    });
  }

  async _checkDependencies() {
    const deps = document.querySelectorAll('#dep-list .dep-item');
    if (!deps || deps.length < 3) return;

    const setDep = (index, ok, message) => {
      const item = deps[index];
      if (!item) return;
      item.querySelector('.dep-icon').textContent = ok ? 'OK' : '!';
      item.querySelector('.dep-icon').style.color = ok ? 'var(--success)' : 'var(--error)';
      item.querySelector('.dep-status').textContent = message;
    };

    setDep(0, false, 'Checking FFmpeg…');
    setDep(1, false, 'Checking Python…');
    setDep(2, false, 'Checking packages…');

    try {
      const health = await window.dubx.getSidecarHealth();
      if (health?.error) {
        setDep(0, false, 'AI engine offline — start the app or run: npm run sidecar');
        setDep(1, false, health.message || 'Sidecar unavailable');
        setDep(2, false, 'Install: pip install -r python-sidecar/requirements.txt');
        return;
      }
      const checks = health.checks || {};
      const ffmpeg = checks.ffmpeg || {};
      setDep(0, Boolean(ffmpeg.ok), ffmpeg.message || 'Install FFmpeg from ffmpeg.org');
      const python = checks.python || {};
      setDep(1, Boolean(python.ok), python.message || 'Install Python 3.11+');
      const packages = checks.python_packages || {};
      setDep(2, Boolean(packages.ok), packages.message || 'pip install -r python-sidecar/requirements.txt');
      const pyannote = checks.pyannote || {};
      if (deps[3]) {
        setDep(3, Boolean(pyannote.ok), pyannote.message || 'Optional speaker diarization');
      }
    } catch (err) {
      setDep(0, false, 'Could not reach AI engine');
      setDep(1, false, err.message);
      setDep(2, false, 'See README for setup');
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const settingsManager = new SettingsManager();
  window.settingsManager = settingsManager;
});
