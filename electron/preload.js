const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dubx', {
  minimize: () => ipcRenderer.invoke('window-minimize'),
  maximize: () => ipcRenderer.invoke('window-maximize'),
  close: () => ipcRenderer.invoke('window-close'),
  isMaximized: () => ipcRenderer.invoke('window-is-maximized'),

  openFile: () => ipcRenderer.invoke('open-file'),
  openFolder: () => ipcRenderer.invoke('open-folder'),
  saveFile: (defaultName) => ipcRenderer.invoke('save-file', defaultName),
  revealInExplorer: (filePath) => ipcRenderer.invoke('reveal-in-explorer', filePath),
  openSubtitleFile: () => ipcRenderer.invoke('open-subtitle-file'),
  listFolderVideos: () => ipcRenderer.invoke('list-folder-videos'),

  getLanguages: () => ipcRenderer.invoke('get-languages'),

  startDub: (params) => ipcRenderer.invoke('start-dub', params),
  getDubStatus: (jobId) => ipcRenderer.invoke('get-dub-status', jobId),
  cancelDub: (jobId) => ipcRenderer.invoke('cancel-dub', jobId),
  getCache: () => ipcRenderer.invoke('get-cache'),
  getSidecarHealth: () => ipcRenderer.invoke('get-sidecar-health'),
  getDubJobs: () => ipcRenderer.invoke('get-dub-jobs'),
  getDubArtifacts: (jobId) => ipcRenderer.invoke('get-dub-artifacts', jobId),
  getDubQueue: () => ipcRenderer.invoke('get-dub-queue'),
  getVoices: (targetLang) => ipcRenderer.invoke('get-voices', targetLang),
  clearCache: () => ipcRenderer.invoke('clear-cache'),
  generateSubtitles: (params) => ipcRenderer.invoke('generate-subtitles', params),
  setSidecarConfig: (config) => ipcRenderer.invoke('set-sidecar-config', config),

  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
  validateKey: (apiKey) => ipcRenderer.invoke('validate-key', apiKey),

  getRecentFiles: () => ipcRenderer.invoke('get-recent-files'),
  addRecentFile: (filePath) => ipcRenderer.invoke('add-recent-file', filePath),
  getPlaylist: () => ipcRenderer.invoke('get-playlist'),
  savePlaylist: (playlist) => ipcRenderer.invoke('save-playlist', playlist),

  onSidecarStatus: (callback) => {
    ipcRenderer.on('sidecar-status', (_, data) => callback(data));
  },
  onDubProgress: (callback) => {
    ipcRenderer.on('dub-progress', (_, data) => callback(data));
  },

  removeAllListeners: (channel) => {
    ipcRenderer.removeAllListeners(channel);
  },
});
