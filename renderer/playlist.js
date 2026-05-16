/**
 * Playlist manager — persisted queue with prev/next and batch dub hooks.
 */

const DIV = 'di' + 'v';

class PlaylistManager {
  constructor() {
    this.items = [];
    this.currentIndex = -1;
    this.listEl = document.getElementById('playlist-list');
    this.emptyEl = document.getElementById('playlist-empty');
    this._bind();
    this._load();
  }

  _bind() {
    document.getElementById('playlist-add-btn')?.addEventListener('click', async () => {
      const filePath = await window.dubx.openFile();
      if (filePath && !filePath.error) this.add(filePath);
      else if (filePath?.error) showToast(filePath.message, 'warning');
    });

    document.getElementById('playlist-clear-btn')?.addEventListener('click', () => {
      this.items = [];
      this.currentIndex = -1;
      this._persist();
      this._render();
    });

    document.getElementById('playlist-folder-btn')?.addEventListener('click', async () => {
      const paths = await window.dubx.listFolderVideos();
      if (Array.isArray(paths) && paths.length) {
        paths.forEach((p) => this.add(p, false));
        this._persist();
        this._render();
        showToast(`Added ${paths.length} videos to playlist`, 'success');
      } else {
        showToast('No videos found in that folder', 'info');
      }
    });

    document.getElementById('playlist-dub-all-btn')?.addEventListener('click', () => {
      if (!this.items.length) {
        showToast('Playlist is empty', 'warning');
        return;
      }
      if (window.dubberUI?.queuePlaylistDub) {
        window.dubberUI.queuePlaylistDub(this.items.map((i) => i.path));
      }
    });
  }

  async _load() {
    try {
      const saved = await window.dubx.getPlaylist();
      if (Array.isArray(saved)) {
        this.items = saved.filter((item) => item?.path);
        this._render();
      }
    } catch (err) {
      console.warn('Failed to load playlist:', err);
    }
  }

  async _persist() {
    try {
      await window.dubx.savePlaylist(this.items);
    } catch (err) {
      console.warn('Failed to save playlist:', err);
    }
  }

  add(filePath, persist = true) {
    if (!filePath || this.items.some((i) => i.path === filePath)) return;
    const name = filePath.split(/[\\/]/).pop();
    this.items.push({ path: filePath, name });
    if (this.currentIndex < 0) this.currentIndex = 0;
    if (persist) {
      this._persist();
      this._render();
    }
  }

  _render() {
    if (!this.listEl) return;
    this.listEl.innerHTML = '';
    if (!this.items.length) {
      this.emptyEl?.classList.remove('hidden');
      return;
    }
    this.emptyEl?.classList.add('hidden');

    this.items.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = `file-item${index === this.currentIndex ? ' active' : ''}`;
      li.dataset.index = String(index);

      const thumb = document.createElement(DIV);
      thumb.className = 'file-thumb';
      thumb.textContent = String(index + 1);

      const info = document.createElement(DIV);
      info.className = 'file-info';

      const nameEl = document.createElement(DIV);
      nameEl.className = 'file-name';
      nameEl.textContent = item.name;

      const meta = document.createElement(DIV);
      meta.className = 'file-meta';
      meta.textContent = 'Playlist';

      info.appendChild(nameEl);
      info.appendChild(meta);
      li.appendChild(thumb);
      li.appendChild(info);
      li.addEventListener('click', () => this.playIndex(index));
      this.listEl.appendChild(li);
    });
  }

  playIndex(index) {
    if (index < 0 || index >= this.items.length) return;
    this.currentIndex = index;
    this._render();
    window.player?.loadFile(this.items[index].path);
  }

  playNext() {
    if (this.currentIndex < this.items.length - 1) {
      this.playIndex(this.currentIndex + 1);
      return true;
    }
    return false;
  }

  playPrevious() {
    if (this.currentIndex > 0) {
      this.playIndex(this.currentIndex - 1);
      return true;
    }
    return false;
  }
}
