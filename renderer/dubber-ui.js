/**
 * DubX studio controller.
 * Coordinates the guided dubbing workflow UI with the sidecar API.
 */

class DubberUI {
  constructor() {
    this.panel = document.getElementById('dub-panel');
    this.toggle = document.getElementById('dub-panel-toggle');
    this.sourceLang = document.getElementById('source-lang');
    this.targetLang = document.getElementById('target-lang');
    this.speakerMode = document.getElementById('speaker-mode');
    this.voiceProfile = document.getElementById('voice-profile');
    this.pacingProfile = document.getElementById('pacing-profile');
    this.workflowToggle = document.getElementById('workflow-toggle');
    this.previewBtn = document.getElementById('preview-btn');
    this.dubBtn = document.getElementById('dub-btn');
    this.progressSection = document.getElementById('dub-progress');
    this.progressBar = document.getElementById('progress-bar');
    this.statusRow = document.getElementById('dub-status-row');
    this.statusText = document.getElementById('dub-status-text');
    this.cancelBtn = document.getElementById('dub-cancel-btn');
    this.cacheHitBanner = document.getElementById('cache-hit-banner');
    this.warningList = document.getElementById('dub-warning-list');
    this.speakerSummary = document.getElementById('speaker-summary');
    this.jobHistory = document.getElementById('dub-job-history');
    this.artifactStatusBadge = document.getElementById('artifact-status-badge');
    this.refreshJobsBtn = document.getElementById('refresh-jobs-btn');

    this.currentJobId = null;
    this.currentWorkflow = 'full';
    this.sidecarReady = false;
    this.languages = [];
    this.voices = [];
    this.pollInterval = null;
    this.activeHistoryJobId = null;
    this.playlistQueue = [];
    this.segmentInspector = null;

    this._init();
  }

  async _init() {
    this._bindEvents();
    this._listenSidecarStatus();
    await this._loadLanguages();
    await this._loadDefaults();
    await this._syncSidecarHealth();
    await this._loadVoices();
    await this.refreshJobHistory();
    this._updateActionAvailability();
    this._ensureSegmentInspector();
    this._bindProgressRelay();
  }

  _ensureSegmentInspector() {
    if (document.getElementById('segment-inspector')) {
      this.segmentInspector = document.getElementById('segment-inspector');
      return;
    }
    const host = document.querySelector('.dub-panel-content');
    if (!host) return;
    const D = 'di' + 'v';
    const card = document.createElement(D);
    card.className = 'studio-card segment-inspector-card';
    const head = document.createElement(D);
    head.className = 'studio-card-head';
    head.innerHTML = '<span>Segment Inspector</span><span class="studio-card-hint">Translated lines</span>';
    const body = document.createElement(D);
    body.className = 'studio-card-body segment-inspector';
    body.id = 'segment-inspector';
    body.innerHTML = '<p class="studio-placeholder">Completed jobs show segments here.</p>';
    card.appendChild(head);
    card.appendChild(body);
    host.appendChild(card);
    this.segmentInspector = body;
  }

  _bindProgressRelay() {
    try {
      window.dubx.onDubProgress((status) => {
        if (!status?.job_id || status.job_id !== this.currentJobId) return;
        this._updateProgress(status);
        if (status.current_step) this.statusText.textContent = status.current_step;
        if (status.status === 'done') {
          this._stopPolling();
          this._handleCompleted(status, Boolean(status.cached));
        } else if (status.status === 'error') {
          this._stopPolling();
          this._onError(status.error || 'Unknown dubbing error');
        } else if (status.status === 'cancelled') {
          this._stopPolling();
          this._resetUI();
        }
      });
    } catch (err) {
      console.warn('Progress relay unavailable:', err);
    }
  }

  /**
   * Listen for sidecar-status events from the main process.
   * When the sidecar comes online (possibly after a race condition at startup),
   * retry loading voices and update button availability.
   */
  _listenSidecarStatus() {
    window.dubx.onSidecarStatus(async (data) => {
      console.log('[DubberUI] sidecar-status event:', data);
      if (data?.ready) {
        this.sidecarReady = true;
        // Retry voices if they failed during initial load
        if (this.voices.length === 0) {
          await this._loadVoices();
        }
        this._updateActionAvailability();
      } else {
        this.sidecarReady = false;
        this._updateActionAvailability();
      }
    });
  }

  _bindEvents() {
    this.toggle.addEventListener('click', () => {
      this.panel.classList.toggle('collapsed');
    });

    this.workflowToggle.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => this._setWorkflow(btn.dataset.workflow));
    });

    this.previewBtn.addEventListener('click', () => this.startDub('preview'));
    this.dubBtn.addEventListener('click', () => this.startDub(this.currentWorkflow));
    this.cancelBtn.addEventListener('click', () => this.cancelDub());
    this.refreshJobsBtn?.addEventListener('click', () => this.refreshJobHistory());

    this.sourceLang.addEventListener('change', () => this._persistStudioSettings({ defaultSourceLang: this.sourceLang.value }));
    this.targetLang.addEventListener('change', async () => {
      await this._persistStudioSettings({ defaultTargetLang: this.targetLang.value });
      await this._loadVoices();
      this._updateActionAvailability();
    });
    this.speakerMode.addEventListener('change', () => {
      this._persistStudioSettings({ defaultSpeakerMode: this.speakerMode.value });
      this._updateActionAvailability();
    });
    this.voiceProfile.addEventListener('change', () => {
      this._persistStudioSettings({ defaultVoiceProfile: this.voiceProfile.value });
    });
    this.pacingProfile.addEventListener('change', () => {
      this._persistStudioSettings({ defaultPacingProfile: this.pacingProfile.value });
    });
  }

  async _loadLanguages() {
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

    try {
      const result = await window.dubx.getLanguages();
      this.languages = Array.isArray(result) && result.length > 0 ? result : fallback;
    } catch (err) {
      console.warn('Failed to load languages, using fallback:', err);
      this.languages = fallback;
    }

    this.languages.forEach((lang) => {
      this.sourceLang.appendChild(new Option(lang.name, lang.code));
      const targetLabel = lang.ttsSupported === false
        ? `${lang.name} (subtitles only)`
        : lang.name;
      const option = new Option(targetLabel, lang.code);
      if (lang.ttsSupported === false) option.dataset.subtitlesOnly = '1';
      this.targetLang.appendChild(option);
    });

    this.targetLang.value = 'hi';
  }

  async _loadDefaults() {
    try {
      const settings = await window.dubx.getSettings();
      if (settings.defaultSourceLang) this.sourceLang.value = settings.defaultSourceLang;
      if (settings.defaultTargetLang) this.targetLang.value = settings.defaultTargetLang;
      if (settings.defaultSpeakerMode) this.speakerMode.value = settings.defaultSpeakerMode;
      if (settings.defaultPacingProfile) this.pacingProfile.value = settings.defaultPacingProfile;
      if (settings.defaultVoiceProfile) this.voiceProfile.dataset.pendingValue = settings.defaultVoiceProfile;
      const workflow = settings.defaultWorkflow || (settings.defaultMode === 'preprocess' ? 'full' : settings.defaultMode) || 'full';
      this._setWorkflow(workflow);
    } catch (err) {
      console.warn('Failed to load DubX defaults:', err);
      this._setWorkflow('full');
    }
  }

  async _loadVoices() {
    const targetLang = this.targetLang.value;
    this.voiceProfile.innerHTML = '';
    this.voices = [];

    try {
      const result = await window.dubx.getVoices(targetLang);
      // Check if sidecar returned an error (not ready, timeout, etc.)
      if (result?.error) {
        console.warn('[DubberUI] Voice loading failed (sidecar):', result.message);
        this.voiceProfile.appendChild(new Option('Waiting for AI engine...', ''));
        this.voiceProfile.disabled = true;
        return;
      }
      this.voices = Array.isArray(result?.voices) ? result.voices : [];
    } catch (err) {
      console.warn('Failed to load voices:', err);
      this.voices = [];
    }

    if (this.voices.length === 0) {
      this.voiceProfile.appendChild(new Option('No NVIDIA Magpie presets', ''));
      this.voiceProfile.disabled = true;
      this._updateArtifactBadge('Subtitles only for this target');
      return;
    }

    this.voiceProfile.disabled = false;
    this.voices.forEach((voice) => {
      this.voiceProfile.appendChild(new Option(voice.label, voice.id));
    });

    const pendingValue = this.voiceProfile.dataset.pendingValue;
    const selectedValue = this.voices.some((voice) => voice.id === pendingValue)
      ? pendingValue
      : (this.voices[0]?.id || '');
    this.voiceProfile.value = selectedValue;
    delete this.voiceProfile.dataset.pendingValue;
    await this._persistStudioSettings({ defaultVoiceProfile: this.voiceProfile.value });
    this._updateArtifactBadge('Ready for preview');
  }

  _setWorkflow(workflow) {
    const normalized = (workflow || 'full').toLowerCase();
    this.currentWorkflow = ['preview', 'full', 'export', 'subtitles'].includes(normalized) ? normalized : 'full';
    this.workflowToggle.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.workflow === this.currentWorkflow);
    });

    const labels = {
      preview: 'RUN PREVIEW',
      full: 'RUN FULL DUB',
      export: 'RUN EXPORT',
      subtitles: 'BUILD SUBTITLES',
    };
    this.dubBtn.textContent = labels[this.currentWorkflow];
    this._persistStudioSettings({ defaultWorkflow: this.currentWorkflow });
    this._updateActionAvailability();
  }

  _updateArtifactBadge(message) {
    if (this.artifactStatusBadge) {
      this.artifactStatusBadge.textContent = message;
    }
  }

  enableDubButton() {
    this._updateArtifactBadge('Video ready');
    this._updateActionAvailability();
  }

  disableDubButton() {
    this.dubBtn.disabled = true;
    this.previewBtn.disabled = true;
  }

  _updateActionAvailability() {
    const hasVideo = Boolean(window.player?.currentFile);
    const voiceReady = this.voices.length > 0;
    const subtitlesWorkflow = this.currentWorkflow === 'subtitles';
    const canRun = hasVideo && this.sidecarReady && (subtitlesWorkflow || voiceReady);
    this.dubBtn.disabled = !canRun;
    this.previewBtn.disabled = !(hasVideo && this.sidecarReady && voiceReady);
  }

  async _persistStudioSettings(partial) {
    try {
      await window.dubx.saveSettings(partial);
    } catch (err) {
      console.warn('Failed to save studio settings:', err);
    }
  }

  async _syncSidecarHealth() {
    try {
      const health = await window.dubx.getSidecarHealth();
      this.sidecarReady = health?.status === 'ok';
      if (this.sidecarReady) this._updateArtifactBadge('AI engine ready');
    } catch (err) {
      this.sidecarReady = false;
    }
  }

  async startDub(workflow) {
    if (!window.player?.currentFile) {
      showToast('Open a video file first.', 'warning');
      return;
    }

    if (!this.sidecarReady) {
      showToast('AI engine is still starting up.', 'warning');
      return;
    }

    const chosenWorkflow = workflow || this.currentWorkflow;
    const request = {
      video_path: window.player.currentFile,
      source_lang: this.sourceLang.value,
      target_lang: this.targetLang.value,
      workflow: chosenWorkflow,
      speaker_mode: this.speakerMode.value,
      voice_profile: this.voiceProfile.value,
      pacing_profile: this.pacingProfile.value,
    };

    if (chosenWorkflow === 'preview') {
      request.preview_range = {
        start: window.player.getCurrentTime(),
        duration: 20,
      };
    }

    if (chosenWorkflow !== 'subtitles' && this.voices.length === 0) {
      showToast('No NVIDIA Magpie voice presets are configured for this target language.', 'warning', 6000);
      return;
    }

    this._showWorkingState(chosenWorkflow);

    try {
      let result = await window.dubx.startDub(request);

      // Retry once on transient connection errors (sidecar may be briefly busy)
      if (result.error && typeof result.message === 'string' &&
          (result.message.includes('unavailable') || result.message.includes('timed out') || result.message.includes('ECONNREFUSED'))) {
        this.statusText.textContent = 'Retrying connection to AI engine...';
        await new Promise(r => setTimeout(r, 2000));
        result = await window.dubx.startDub(request);
      }

      if (result.error) {
        this._onError(result.message || 'AI engine returned an error. Check the sidecar logs.');
        return;
      }

      if (result.cached || result.status === 'done') {
        await this._handleCompleted(result, true);
        return;
      }

      if (!result.job_id) {
        this._onError('No job ID returned from the AI engine. The request may have been malformed.');
        return;
      }

      this.currentJobId = result.job_id;
      if (result.queue_position > 0) {
        this.statusText.textContent = `Queued (position ${result.queue_position})...`;
      }
      this._startPolling();
    } catch (err) {
      this._onError(`Failed to start dubbing: ${err.message}`);
    }
  }

  _showWorkingState(workflow) {
    this.cacheHitBanner.classList.add('hidden');
    this.progressSection.classList.remove('hidden');
    this.statusRow.classList.remove('hidden');
    this.cancelBtn.classList.remove('hidden');
    this.warningList.classList.add('hidden');
    this.warningList.innerHTML = '';
    this._resetProgress();
    this.statusText.textContent = `Starting ${workflow} workflow...`;
    this.dubBtn.disabled = true;
    this.previewBtn.disabled = true;
    this._updateArtifactBadge('Building artifacts...');
  }

  async cancelDub() {
    if (!this.currentJobId) return;
    try {
      await window.dubx.cancelDub(this.currentJobId);
      this._stopPolling();
      this._resetUI();
      showToast('Dubbing cancelled.', 'info');
    } catch (err) {
      console.error('Cancel failed:', err);
    }
  }

  _startPolling() {
    this._stopPolling();
    this.pollInterval = setInterval(() => this._pollStatus(), 900);
  }

  _stopPolling() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  async _pollStatus() {
    if (!this.currentJobId) return;

    try {
      const status = await window.dubx.getDubStatus(this.currentJobId);
      if (status.error && status.status !== 'error') {
        throw new Error(status.message || status.error);
      }

      this._updateProgress(status);
      this.statusText.textContent = status.current_step || '';
      if (Array.isArray(status.speaker_summary) && status.speaker_summary.length > 0) {
        this._renderSpeakerSummary(status.speaker_summary);
      }
      if (Array.isArray(status.warnings) && status.warnings.length > 0) {
        this._renderWarnings(status.warnings);
      }

      if (status.status === 'done') {
        this._stopPolling();
        await this._handleCompleted(status, false);
      } else if (status.status === 'error') {
        this._stopPolling();
        this._onError(status.error || 'Unknown dubbing error');
      } else if (status.status === 'cancelled') {
        this._stopPolling();
        this._resetUI();
      }
    } catch (err) {
      console.error('Polling failed:', err);
    }
  }

  _updateProgress(status) {
    const pct = Number(status.progress || 0);
    this.progressBar.style.width = `${pct}%`;

    const stageMap = {
      extracting: 'extract',
      transcribing: 'transcribe',
      'speaker-mapping': 'transcribe',
      translating: 'translate',
      synthesizing: 'synthesize',
      syncing: 'sync',
      finalizing: 'finalize',
    };
    const stageOrder = ['extract', 'transcribe', 'translate', 'synthesize', 'sync', 'finalize'];
    const currentStage = stageMap[status.status] || '';
    const currentIndex = stageOrder.indexOf(currentStage);

    document.querySelectorAll('.progress-stage').forEach((element) => {
      const index = stageOrder.indexOf(element.dataset.stage);
      element.classList.remove('active', 'completed');
      if (index < currentIndex) element.classList.add('completed');
      else if (index === currentIndex) element.classList.add('active');
    });
  }

  async _handleCompleted(status, wasCached) {
    if (status?.job_id && this._lastCompletedJobId === status.job_id) return;
    this._lastCompletedJobId = status.job_id;
    this._stopPolling();
    this._resetUI();
    this.activeHistoryJobId = status.job_id;

    if (wasCached) {
      this.cacheHitBanner.classList.remove('hidden');
      this._updateArtifactBadge('Artifacts reused');
    } else {
      this._updateArtifactBadge('Artifacts ready');
    }

    const artifacts = status.job_id ? await window.dubx.getDubArtifacts(status.job_id) : null;
    if (Array.isArray(status.speaker_summary) && status.speaker_summary.length > 0) {
      this._renderSpeakerSummary(status.speaker_summary);
    } else if (artifacts?.speaker_summary) {
      this._renderSpeakerSummary(artifacts.speaker_summary);
    }

    const warnings = status.warnings || artifacts?.warnings || [];
    this._renderWarnings(warnings);

    if (artifacts?.translation && window.player) {
      window.player.loadSubtitles(artifacts.translation);
    }

    const workflow = status.workflow || this.currentWorkflow;
    const outputPath = status.preview_path || status.dubbed_audio_path || artifacts?.outputs?.dubbed_path;
    if (workflow === 'subtitles') {
      showToast('Translated subtitles are ready and loaded in the player.', 'success', 5000);
    } else if (outputPath && outputPath.toLowerCase().endsWith('.mp4')) {
      showToast('Export complete. Opening dubbed video…', 'success', 5000);
      await window.player?.loadFile(outputPath);
      try {
        await window.dubx.revealInExplorer(outputPath);
      } catch (e) { /* ignore */ }
    } else if (outputPath) {
      window.player?.loadDubbedAudio(outputPath);
    }

    if (artifacts?.translation) this._renderSegmentInspector(artifacts.translation);
    await this.refreshJobHistory();
    this._processPlaylistQueue();
  }

  _renderSegmentInspector(segments) {
    if (!this.segmentInspector) return;
    if (!Array.isArray(segments) || segments.length === 0) {
      this.segmentInspector.innerHTML = '<p class="studio-placeholder">No segments available.</p>';
      return;
    }
    const preview = segments.slice(0, 40);
    this.segmentInspector.innerHTML = preview.map((seg) => `
      <div class="segment-row">
        <span class="segment-time">${this._formatSeconds(seg.start)}</span>
        <span class="segment-text">${(seg.text || '').replace(/</g, '&lt;')}</span>
      </div>
    `).join('') + (segments.length > 40 ? `<p class="studio-placeholder">+ ${segments.length - 40} more segments</p>` : '');
  }

  async queuePlaylistDub(paths) {
    if (!Array.isArray(paths) || paths.length === 0) return;
    this.playlistQueue = [...paths];
    showToast(`Queued ${paths.length} videos for full dub`, 'info', 4000);
    await this._processPlaylistQueue();
  }

  async _processPlaylistQueue() {
    if (this.currentJobId || this.playlistQueue.length === 0) return;
    const nextPath = this.playlistQueue.shift();
    if (!nextPath) return;
    if (window.player && window.player.currentFile !== nextPath) {
      await window.player.loadFile(nextPath);
    }
    await this.startDub('full');
  }

  _onError(message) {
    this._resetUI();
    this._updateArtifactBadge('Workflow failed');
    showToast(`Dubbing failed: ${message}`, 'error', 8000);
  }

  _resetUI() {
    this.currentJobId = null;
    this.cancelBtn.classList.add('hidden');
    this.statusText.textContent = '';
    this._updateActionAvailability();

    setTimeout(() => {
      this.progressSection.classList.add('hidden');
      this.statusRow.classList.add('hidden');
      this._resetProgress();
    }, 1200);
  }

  _resetProgress() {
    this.progressBar.style.width = '0%';
    document.querySelectorAll('.progress-stage').forEach((element) => {
      element.classList.remove('active', 'completed');
    });
  }

  _renderSpeakerSummary(summary) {
    if (!Array.isArray(summary) || summary.length === 0) {
      this.speakerSummary.innerHTML = '<p class="studio-placeholder">No speaker analysis is available yet.</p>';
      return;
    }

    this.speakerSummary.innerHTML = summary.map((entry) => `
      <div class="speaker-row">
        <div class="speaker-meta">
          <div class="speaker-title">${entry.speaker}</div>
          <div class="speaker-detail">${entry.segments} segments · ${this._formatSeconds(entry.duration)}</div>
        </div>
        <span class="speaker-voice">${entry.voice_label || 'Default voice'}</span>
      </div>
    `).join('');
  }

  _renderWarnings(warnings) {
    if (!Array.isArray(warnings) || warnings.length === 0) {
      this.warningList.classList.add('hidden');
      this.warningList.innerHTML = '';
      return;
    }

    this.warningList.classList.remove('hidden');
    this.warningList.innerHTML = warnings.map((warning) => `
      <span class="warning-note">${warning}</span>
    `).join('');
  }

  async refreshJobHistory() {
    try {
      const result = await window.dubx.getDubJobs();
      const items = Array.isArray(result?.items) ? result.items : [];
      if (items.length === 0) {
        this.jobHistory.innerHTML = '<p class="studio-placeholder">No dubbing jobs yet.</p>';
        return;
      }

      this.jobHistory.innerHTML = items.slice(0, 10).map((job) => `
        <div class="job-row ${job.job_id === this.activeHistoryJobId ? 'is-active' : ''}" data-job-id="${job.job_id}">
          <div class="job-meta">
            <div class="job-title">${this._labelForWorkflow(job.workflow)} · ${this._labelForStatus(job.status)}</div>
            <div class="job-detail">${this._formatTimestamp(job.updated_at || job.created_at)}</div>
          </div>
          <span class="job-badge">${Math.round(job.progress || 0)}%</span>
        </div>
      `).join('');

      this.jobHistory.querySelectorAll('.job-row').forEach((row) => {
        row.addEventListener('click', () => this._applyHistoryJob(row.dataset.jobId));
      });
    } catch (err) {
      console.warn('Failed to refresh job history:', err);
      this.jobHistory.innerHTML = '<p class="studio-placeholder">Job history is unavailable.</p>';
    }
  }

  async _applyHistoryJob(jobId) {
    try {
      const artifacts = await window.dubx.getDubArtifacts(jobId);
      this.activeHistoryJobId = jobId;
      if (artifacts?.speaker_summary) this._renderSpeakerSummary(artifacts.speaker_summary);
      if (artifacts?.warnings) this._renderWarnings(artifacts.warnings);
      if (artifacts?.translation && window.player) window.player.loadSubtitles(artifacts.translation);

      const outputPath = artifacts?.outputs?.preview_path || artifacts?.outputs?.dubbed_path;
      if (outputPath && !outputPath.toLowerCase().endsWith('.mp4')) {
        window.player?.loadDubbedAudio(outputPath);
        showToast('Loaded a previous dubbed track.', 'info', 4000);
      } else if (artifacts?.outputs?.dubbed_path) {
        showToast(`Export artifact: ${artifacts.outputs.dubbed_path}`, 'info', 6000);
      } else if (artifacts?.outputs?.subtitles_path) {
        showToast('Loaded subtitles from a previous job.', 'info', 4000);
      }

      await this.refreshJobHistory();
    } catch (err) {
      console.warn('Failed to load history job:', err);
    }
  }

  _labelForWorkflow(workflow) {
    const labels = {
      preview: 'Preview',
      full: 'Full Dub',
      export: 'Export',
      subtitles: 'Subtitles',
    };
    return labels[workflow] || 'Job';
  }

  _labelForStatus(status) {
    const labels = {
      queued: 'Queued',
      extracting: 'Extracting',
      transcribing: 'Transcribing',
      translating: 'Translating',
      synthesizing: 'Synthesizing',
      syncing: 'Syncing',
      finalizing: 'Finalizing',
      done: 'Done',
      cancelled: 'Cancelled',
      error: 'Failed',
    };
    return labels[status] || status;
  }

  _formatSeconds(seconds) {
    const total = Math.max(0, Math.round(Number(seconds || 0)));
    const minutes = Math.floor(total / 60);
    const remainder = total % 60;
    return `${minutes}:${String(remainder).padStart(2, '0')}`;
  }

  _formatTimestamp(value) {
    if (!value) return 'Just now';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Just now';
    return date.toLocaleString([], { hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' });
  }
}

let dubberUI;

document.addEventListener('DOMContentLoaded', () => {
  dubberUI = new DubberUI();
  window.dubberUI = dubberUI;

  const videoEl = document.getElementById('video-element');
  videoEl.addEventListener('loadedmetadata', () => {
    dubberUI.enableDubButton();
  });

  try {
    window.dubx.onSidecarStatus((status) => {
      dubberUI.sidecarReady = Boolean(status.ready);
      dubberUI._updateActionAvailability();
      if (status.ready) {
        dubberUI._updateArtifactBadge('AI engine ready');
        showToast('AI engine ready', 'success', 2000);
      } else {
        dubberUI._updateArtifactBadge('AI engine unavailable');
        showToast('AI engine is not available. Install Python dependencies to enable dubbing.', 'warning', 6000);
      }
    });
  } catch (err) {
    console.warn('Sidecar status hook unavailable:', err);
  }
});
