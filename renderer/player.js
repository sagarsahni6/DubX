/**
 * DubX — Video Player Controller
 * Full playback using HTML5 <video> with dubbed audio sync.
 */

class VideoPlayer {
  constructor() {
    // DOM elements
    this.video = document.getElementById('video-element');
    this.dropZone = document.getElementById('drop-zone');
    this.videoContainer = document.getElementById('video-container');
    this.seekBarContainer = document.getElementById('seek-bar-container');
    this.seekProgress = document.getElementById('seek-progress');
    this.seekThumb = document.getElementById('seek-thumb');
    this.seekBuffered = document.getElementById('seek-buffered');
    this.btnPlay = document.getElementById('btn-play');
    this.playIcon = document.getElementById('play-icon');
    this.btnStop = document.getElementById('btn-stop');
    this.btnPrev = document.getElementById('btn-prev');
    this.btnNext = document.getElementById('btn-next');
    this.btnVolume = document.getElementById('btn-volume');
    this.volumeSlider = document.getElementById('volume-slider');
    this.volumeIcon = document.getElementById('volume-icon');
    this.timeDisplay = document.getElementById('time-display');
    this.durationDisplay = document.getElementById('duration-display');
    this.speedSelect = document.getElementById('speed-select');
    this.btnFullscreen = document.getElementById('btn-fullscreen');
    this.btnPip = document.getElementById('btn-pip');
    this.btnSubtitles = document.getElementById('btn-subtitles');
    this.btnAudioTrack = document.getElementById('btn-audio-track');
    this.titlebarFilename = document.getElementById('titlebar-filename');
    this.subtitleOverlay = document.getElementById('subtitle-overlay');
    this.subtitleText = document.getElementById('subtitle-text');

    // State
    this.currentFile = null;
    this.dubbedTrack = null;
    this.dubbedAudio = null; // <audio> element for dubbed track
    this.audioMode = 'original'; // 'original' | 'dubbed' | 'both'
    this.isPlaying = false;
    this.isSeeking = false;
    this.subtitles = []; // SRT parsed segments
    this.subtitlesEnabled = false;

    this._init();
  }

  _init() {
    this._bindVideoEvents();
    this._bindControlEvents();
    this._bindDragDrop();
    this._bindKeyboard();
  }

  // ─── Video Events ──────────────────────────────────────────────
  _bindVideoEvents() {
    this.video.addEventListener('timeupdate', () => this._onTimeUpdate());
    this.video.addEventListener('loadedmetadata', () => this._onMetadataLoaded());
    this.video.addEventListener('ended', () => this._onEnded());
    this.video.addEventListener('play', () => this._syncPlayState(true));
    this.video.addEventListener('pause', () => this._syncPlayState(false));
    this.video.addEventListener('progress', () => this._updateBuffered());
    this.video.addEventListener('error', (e) => this._onError(e));
    this.video.addEventListener('click', () => this.togglePlay());
    this.video.addEventListener('dblclick', () => this.toggleFullscreen());
  }

  // ─── Control Events ────────────────────────────────────────────
  _bindControlEvents() {
    // Play/Pause
    this.btnPlay.addEventListener('click', () => this.togglePlay());

    // Stop
    this.btnStop.addEventListener('click', () => this.stop());

    // Previous / Next (playlist or seek)
    this.btnPrev.addEventListener('click', () => {
      if (!window.playlist?.playPrevious()) this.seekRelative(-10);
    });
    this.btnNext.addEventListener('click', () => {
      if (!window.playlist?.playNext()) this.seekRelative(10);
    });

    // Volume
    this.btnVolume.addEventListener('click', () => this.toggleMute());
    this.volumeSlider.addEventListener('input', (e) => {
      this.setVolume(parseFloat(e.target.value));
    });

    // Speed
    this.speedSelect.addEventListener('change', (e) => {
      this.setSpeed(parseFloat(e.target.value));
    });

    // Seek bar
    this.seekBarContainer.addEventListener('mousedown', (e) => this._startSeek(e));
    this.seekBarContainer.addEventListener('click', (e) => this._seekToPosition(e));

    // Fullscreen
    this.btnFullscreen.addEventListener('click', () => this.toggleFullscreen());

    // PiP
    this.btnPip.addEventListener('click', () => this.togglePiP());

    // Subtitles
    this.btnSubtitles.addEventListener('click', () => this.toggleSubtitles());

    // Audio track
    this.btnAudioTrack.addEventListener('click', () => this.cycleAudioTrack());

    // Browse button in drop zone
    document.getElementById('browse-btn')?.addEventListener('click', async () => {
      const filePath = await window.dubx.openFile();
      if (filePath?.error) showToast(filePath.message, 'error');
      else if (filePath) this.loadFile(filePath);
    });

    document.getElementById('btn-load-srt')?.addEventListener('click', () => this.loadSubtitleFile());
  }

  // ─── Drag & Drop ───────────────────────────────────────────────
  _bindDragDrop() {
    const container = this.videoContainer;

    container.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dropZone.classList.add('drag-over');
    });

    container.addEventListener('dragleave', (e) => {
      e.preventDefault();
      this.dropZone.classList.remove('drag-over');
    });

    container.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.dropZone.classList.remove('drag-over');

      const files = e.dataTransfer.files;
      if (files.length > 0) {
        const file = files[0];
        this.loadFile(file.path || URL.createObjectURL(file));
      }
    });
  }

  // ─── Keyboard Shortcuts ────────────────────────────────────────
  _bindKeyboard() {
    document.addEventListener('keydown', (e) => {
      // Don't capture if user is typing in an input
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' ||
          e.target.tagName === 'TEXTAREA') return;

      switch (e.key) {
        case ' ':
          e.preventDefault();
          this.togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          this.seekRelative(-10);
          break;
        case 'ArrowRight':
          e.preventDefault();
          this.seekRelative(10);
          break;
        case 'ArrowUp':
          e.preventDefault();
          this.setVolume(Math.min(1, this.video.volume + 0.05));
          break;
        case 'ArrowDown':
          e.preventDefault();
          this.setVolume(Math.max(0, this.video.volume - 0.05));
          break;
        case 'f':
        case 'F':
          this.toggleFullscreen();
          break;
        case 'm':
        case 'M':
          this.toggleMute();
          break;
        case 'Escape':
          if (document.fullscreenElement) {
            document.exitFullscreen();
          }
          break;
      }
    });
  }

  // ─── File Loading ──────────────────────────────────────────────
  async loadFile(filePath) {
    this.currentFile = filePath;

    // Handle local file paths — use custom dubx-media:// protocol
    // This properly handles # ? % spaces and other special chars in filenames
    let src = filePath;
    if (filePath.includes(':\\') || filePath.includes(':/') || filePath.startsWith('/')) {
      // Normalize to forward slashes
      const normalized = filePath.replace(/\\/g, '/');
      // Encode each path segment individually (preserves drive letter and slashes)
      const encoded = normalized.split('/').map((seg, i) => {
        // Don't encode drive letter (e.g., "C:")
        if (i === 0 && /^[A-Za-z]:$/.test(seg)) return seg;
        return encodeURIComponent(seg);
      }).join('/');

      // Use custom protocol in Electron, file:// as fallback
      if (window.dubx) {
        src = 'dubx-media:///' + encoded;
      } else {
        src = 'file:///' + encoded;
      }
    }

    console.log('[Player] Loading video:', filePath, '→', src);
    this.video.src = src;
    this.video.style.display = 'block';
    this.video.load();

    // Update titlebar
    const filename = filePath.split(/[\\/]/).pop();
    this.titlebarFilename.textContent = filename;

    // Hide drop zone, show video
    this.dropZone.classList.add('hidden');

    // Add to recent files
    try {
      await window.dubx.addRecentFile(filePath);
      if (window.app?.loadRecentFiles) window.app.loadRecentFiles();
    } catch (e) { /* ignore */ }

    // Reset derived playback state
    this._clearDubbedAudio();
    this._clearSubtitles();

    // Auto-play
    try {
      await this.video.play();
    } catch (e) {
      // Autoplay might be blocked
    }
  }

  // ─── Playback Controls ─────────────────────────────────────────
  togglePlay() {
    if (!this.video.src) return;
    if (this.video.paused) {
      this.video.play();
      if (this.dubbedAudio && this.audioMode !== 'original') {
        this.dubbedAudio.currentTime = this.video.currentTime;
        this.dubbedAudio.play();
      }
    } else {
      this.video.pause();
      if (this.dubbedAudio) this.dubbedAudio.pause();
    }
  }

  play() { this.video.play(); }
  pause() { this.video.pause(); }

  stop() {
    this.video.pause();
    this.video.currentTime = 0;
    if (this.dubbedAudio) {
      this.dubbedAudio.pause();
      this.dubbedAudio.currentTime = 0;
    }
    this._syncPlayState(false);

    // Show drop zone again if no file loaded
    if (!this.currentFile) {
      this.video.removeAttribute('src');
      this.video.style.display = 'none';
      this.dropZone.classList.remove('hidden');
    }
  }

  seek(seconds) {
    this.video.currentTime = Math.max(0, Math.min(seconds, this.video.duration || 0));
    if (this.dubbedAudio) {
      this.dubbedAudio.currentTime = this.video.currentTime;
    }
  }

  seekRelative(delta) {
    this.seek(this.video.currentTime + delta);
  }

  setVolume(val) {
    const v = Math.max(0, Math.min(1, val));
    this.video.volume = v;
    this.volumeSlider.value = v;
    this._updateVolumeIcon(v);
  }

  setSpeed(rate) {
    this.video.playbackRate = rate;
    if (this.dubbedAudio) this.dubbedAudio.playbackRate = rate;
  }

  toggleMute() {
    this.video.muted = !this.video.muted;
    this._updateVolumeIcon(this.video.muted ? 0 : this.video.volume);
  }

  async toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await this.videoContainer.requestFullscreen();
    }
  }

  async togglePiP() {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await this.video.requestPictureInPicture();
      }
    } catch (e) {
      console.warn('PiP not supported:', e);
    }
  }

  // ─── Dubbed Audio ──────────────────────────────────────────────
  loadDubbedAudio(path) {
    this._clearDubbedAudio();

    this.dubbedTrack = path;
    this.dubbedAudio = new Audio();

    let src = path;
    if (path.includes(':\\') || path.includes(':/') || path.startsWith('/')) {
      const normalized = path.replace(/\\/g, '/');
      const encoded = normalized.split('/').map((seg, i) => {
        if (i === 0 && /^[A-Za-z]:$/.test(seg)) return seg;
        return encodeURIComponent(seg);
      }).join('/');
      src = window.dubx ? 'dubx-media:///' + encoded : 'file:///' + encoded;
    }
    this.dubbedAudio.src = src;
    this.dubbedAudio.volume = this.video.volume;

    // Switch to dubbed mode
    this.switchAudioTrack('dubbed');

    showToast('Dubbed audio loaded! Now playing dubbed version.', 'success');
  }

  switchAudioTrack(mode) {
    this.audioMode = mode;

    switch (mode) {
      case 'original':
        this.video.muted = false;
        if (this.dubbedAudio) {
          this.dubbedAudio.pause();
          this.dubbedAudio.muted = true;
        }
        this.btnAudioTrack.textContent = 'Original';
        this.btnAudioTrack.classList.remove('active');
        break;

      case 'dubbed':
        this.video.muted = true;
        if (this.dubbedAudio) {
          this.dubbedAudio.muted = false;
          this.dubbedAudio.currentTime = this.video.currentTime;
          if (!this.video.paused) this.dubbedAudio.play();
        }
        this.btnAudioTrack.textContent = 'Dubbed';
        this.btnAudioTrack.classList.add('active');
        break;

      case 'both':
        this.video.muted = false;
        this.video.volume = 0.3;
        if (this.dubbedAudio) {
          this.dubbedAudio.muted = false;
          this.dubbedAudio.volume = 0.8;
          this.dubbedAudio.currentTime = this.video.currentTime;
          if (!this.video.paused) this.dubbedAudio.play();
        }
        this.btnAudioTrack.textContent = 'Both';
        this.btnAudioTrack.classList.add('active');
        break;
    }
  }

  cycleAudioTrack() {
    if (!this.dubbedAudio) {
      showToast('No dubbed track loaded. Dub a video first!', 'info');
      return;
    }
    const modes = ['original', 'dubbed', 'both'];
    const idx = modes.indexOf(this.audioMode);
    const next = modes[(idx + 1) % modes.length];
    this.switchAudioTrack(next);
  }

  _clearDubbedAudio() {
    if (this.dubbedAudio) {
      this.dubbedAudio.pause();
      this.dubbedAudio.src = '';
      this.dubbedAudio = null;
    }
    this.dubbedTrack = null;
    this.audioMode = 'original';
    this.btnAudioTrack.textContent = 'Original';
    this.btnAudioTrack.classList.remove('active');
  }

  _clearSubtitles() {
    this.subtitles = [];
    this.subtitlesEnabled = false;
    this.subtitleOverlay.classList.add('hidden');
    this.btnSubtitles.classList.remove('active');
  }

  // ─── Subtitles ─────────────────────────────────────────────────
  async loadSubtitleFile() {
    try {
      const result = await window.dubx.openSubtitleFile();
      if (!result) return;
      if (result.error) {
        showToast(result.message, 'error');
        return;
      }
      const segments = this._parseSrt(result.content);
      if (!segments.length) {
        showToast('No subtitles found in file', 'warning');
        return;
      }
      this.loadSubtitles(segments);
      showToast(`Loaded ${segments.length} subtitle lines`, 'success');
    } catch (err) {
      showToast('Failed to load subtitles', 'error');
    }
  }

  _parseSrt(content) {
    const blocks = String(content || '').trim().split(/\n\s*\n/);
    const segments = [];
    for (const block of blocks) {
      const lines = block.split(/\r?\n/).filter(Boolean);
      if (lines.length < 2) continue;
      const timeLine = lines.find((l) => l.includes('-->'));
      if (!timeLine) continue;
      const [startRaw, endRaw] = timeLine.split('-->').map((s) => s.trim());
      const text = lines.slice(lines.indexOf(timeLine) + 1).join(' ').trim();
      if (!text) continue;
      segments.push({
        start: this._parseSrtTime(startRaw),
        end: this._parseSrtTime(endRaw),
        text,
      });
    }
    return segments;
  }

  _parseSrtTime(raw) {
    const match = String(raw).trim().match(/(?:(\d+):)?(\d{2}):(\d{2})[,.](\d{1,3})/);
    if (!match) return 0;
    const hours = Number(match[1] || 0);
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    const ms = Number(match[4].padEnd(3, '0'));
    return hours * 3600 + minutes * 60 + seconds + ms / 1000;
  }

  loadSubtitles(segments) {
    if (!Array.isArray(segments) || segments.length === 0) {
      this._clearSubtitles();
      return;
    }
    this.subtitles = segments.map((seg) => ({
      start: Number(seg.start ?? 0),
      end: Number(seg.end ?? seg.start ?? 0),
      text: seg.text || seg.translated_text || '',
    }));
    this.subtitlesEnabled = true;
    this.btnSubtitles.classList.add('active');
  }

  toggleSubtitles() {
    this.subtitlesEnabled = !this.subtitlesEnabled;
    this.btnSubtitles.classList.toggle('active', this.subtitlesEnabled);
    if (!this.subtitlesEnabled) {
      this.subtitleOverlay.classList.add('hidden');
    }
  }

  _updateSubtitles(currentTime) {
    if (!this.subtitlesEnabled || !this.subtitles.length) {
      this.subtitleOverlay.classList.add('hidden');
      return;
    }

    const active = this.subtitles.find(
      s => currentTime >= s.start && currentTime <= s.end
    );

    if (active) {
      this.subtitleText.textContent = active.text;
      this.subtitleOverlay.classList.remove('hidden');
    } else {
      this.subtitleOverlay.classList.add('hidden');
    }
  }

  // ─── Internal Event Handlers ───────────────────────────────────
  _onTimeUpdate() {
    if (this.isSeeking) return;

    const current = this.video.currentTime;
    const duration = this.video.duration || 0;
    const pct = duration > 0 ? (current / duration) * 100 : 0;

    this.seekProgress.style.width = `${pct}%`;
    this.seekThumb.style.left = `${pct}%`;

    // Time display
    const currentStr = this._formatTime(current);
    const durationStr = this._formatTime(duration);
    this.timeDisplay.querySelector('.current').textContent = currentStr;
    this.durationDisplay.textContent = durationStr;

    // Sync dubbed audio
    if (this.dubbedAudio && this.audioMode !== 'original') {
      const drift = Math.abs(this.dubbedAudio.currentTime - current);
      if (drift > 0.3) {
        this.dubbedAudio.currentTime = current;
      }
    }

    // Update subtitles
    this._updateSubtitles(current);
  }

  _onMetadataLoaded() {
    const durationStr = this._formatTime(this.video.duration);
    this.durationDisplay.textContent = durationStr;
  }

  _onEnded() {
    this._syncPlayState(false);
    if (this.dubbedAudio) this.dubbedAudio.pause();
    if (window.playlist?.playNext()) {
      showToast('Playing next in playlist', 'info', 2000);
    }
  }

  _onError(e) {
    // Only show error if a file was actually loaded (ignore empty src errors)
    if (this.currentFile) {
      const errCode = this.video.error?.code;
      const errMsg = this.video.error?.message || '';
      console.error('[Player] Video error:', {
        code: errCode,
        message: errMsg,
        src: this.video.src,
        file: this.currentFile,
      });
      // MediaError codes: 1=ABORTED, 2=NETWORK, 3=DECODE, 4=SRC_NOT_SUPPORTED
      const reasons = {
        1: 'Playback was aborted.',
        2: 'Network error while loading video.',
        3: 'Video decoding failed. File may be corrupt.',
        4: 'Failed to load video. Format may not be supported.',
      };
      showToast(reasons[errCode] || 'Failed to load video.', 'error');
    }
  }

  _syncPlayState(playing) {
    this.isPlaying = playing;
    if (playing) {
      this.playIcon.innerHTML = '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>';
    } else {
      this.playIcon.innerHTML = '<polygon points="6,3 20,12 6,21" fill="currentColor" stroke="none"/>';
    }
  }

  _updateBuffered() {
    const buf = this.video.buffered;
    const dur = this.video.duration;
    if (buf.length > 0 && dur > 0) {
      const end = buf.end(buf.length - 1);
      this.seekBuffered.style.width = `${(end / dur) * 100}%`;
    }
  }

  _updateVolumeIcon(vol) {
    if (vol === 0 || this.video.muted) {
      this.volumeIcon.innerHTML = '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19" fill="currentColor" stroke="none"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2"/>';
    } else if (vol < 0.5) {
      this.volumeIcon.innerHTML = '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19" fill="currentColor" stroke="none"/><path d="M15.54 8.46a5 5 0 010 7.07" fill="none" stroke="currentColor" stroke-width="2"/>';
    } else {
      this.volumeIcon.innerHTML = '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19" fill="currentColor" stroke="none"/><path d="M15.54 8.46a5 5 0 010 7.07" fill="none" stroke="currentColor" stroke-width="2"/><path d="M19.07 4.93a10 10 0 010 14.14" fill="none" stroke="currentColor" stroke-width="2"/>';
    }
  }

  // ─── Seek Bar ──────────────────────────────────────────────────
  _seekToPosition(e) {
    const rect = this.seekBarContainer.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    const time = pct * (this.video.duration || 0);
    this.seek(time);
  }

  _startSeek(e) {
    this.isSeeking = true;
    const onMove = (ev) => this._seekToPosition(ev);
    const onUp = () => {
      this.isSeeking = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    this._seekToPosition(e);
  }

  // ─── Utilities ─────────────────────────────────────────────────
  getCurrentTime() { return this.video.currentTime; }
  getDuration() { return this.video.duration; }

  _formatTime(seconds) {
    if (!seconds || !isFinite(seconds)) return '00:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
}

// ─── Toast Helper ──────────────────────────────────────────────────
function showToast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;

  const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
  toast.innerHTML = `<span>${icons[type] || ''}</span><span>${message}</span>`;

  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('removing');
    setTimeout(() => toast.remove(), 300);
  }, duration);
}

// ─── App Initialization ────────────────────────────────────────────
let player;

document.addEventListener('DOMContentLoaded', () => {
  player = new VideoPlayer();
  window.player = player;
  window.playlist = new PlaylistManager();

  // ─── Sidebar Tabs ──────────────────────────────────────────────
  const tabs = document.querySelectorAll('.sidebar-tab');
  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('.sidebar-panel').forEach(p => p.classList.remove('active'));
      document.getElementById(`panel-${tab.dataset.tab}`)?.classList.add('active');
    });
  });

  // ─── Window Controls ──────────────────────────────────────────
  document.getElementById('btn-minimize')?.addEventListener('click', () => window.dubx.minimize());
  document.getElementById('btn-maximize')?.addEventListener('click', () => window.dubx.maximize());
  document.getElementById('btn-close')?.addEventListener('click', () => window.dubx.close());

  // ─── Load Recent Files ─────────────────────────────────────────
  window.app = {
    async loadRecentFiles() {
      try {
        const files = await window.dubx.getRecentFiles();
        const list = document.getElementById('recent-list');
        const empty = document.getElementById('recent-empty');

        if (!files || files.length === 0) {
          list.innerHTML = '';
          empty?.classList.remove('hidden');
          return;
        }

        empty?.classList.add('hidden');
        list.innerHTML = files.map(f => `
          <li class="file-item" data-path="${f.path.replace(/"/g, '&quot;')}">
            <div class="file-thumb">▶</div>
            <div class="file-info">
              <div class="file-name">${f.name}</div>
              <div class="file-meta">${new Date(f.openedAt).toLocaleDateString()}</div>
            </div>
          </li>
        `).join('');

        list.querySelectorAll('.file-item').forEach(item => {
          item.addEventListener('click', () => {
            player.loadFile(item.dataset.path);
          });
        });
      } catch (e) {
        console.warn('Failed to load recent files:', e);
      }
    }
  };

  window.app.loadRecentFiles();

  // ─── API Banner ────────────────────────────────────────────────
  document.getElementById('api-banner-link')?.addEventListener('click', () => {
    document.querySelectorAll('.sidebar-tab').forEach(t => t.classList.remove('active'));
    document.querySelector('[data-tab="settings"]')?.classList.add('active');
    document.querySelectorAll('.sidebar-panel').forEach(p => p.classList.remove('active'));
    document.getElementById('panel-settings')?.classList.add('active');
  });

  // ─── Theme Toggle ─────────────────────────────────────────────
  function setTheme(theme) {
    // Add transition class for smooth color change
    document.documentElement.classList.add('theme-transitioning');
    document.documentElement.setAttribute('data-theme', theme);

    // Save preference
    try {
      if (window.dubx?.saveSettings) {
        window.dubx.saveSettings({ theme: theme });
      }
    } catch (e) { /* ignore */ }

    // Remove transition class after animation completes
    setTimeout(() => {
      document.documentElement.classList.remove('theme-transitioning');
    }, 500);
  }

  // Load saved theme
  (async () => {
    try {
      const settings = await window.dubx.getSettings();
      if (settings.theme) {
        document.documentElement.setAttribute('data-theme', settings.theme);
      }
    } catch (e) { /* default dark */ }
  })();

  // Toggle button
  document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    setTheme(current === 'dark' ? 'light' : 'dark');
  });

  // Expose for settings panel
  window.setTheme = setTheme;

  // Check API key
  checkApiKey();
});

async function checkApiKey() {
  try {
    const settings = await window.dubx.getSettings();
    const banner = document.getElementById('api-banner');
    if (!settings.apiKey) {
      banner?.classList.remove('hidden');
    } else {
      banner?.classList.add('hidden');
    }
  } catch (e) { /* ignore */ }
}
