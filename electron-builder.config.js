// electron-builder.config.js
module.exports = {
  appId: "com.dubx.app",
  productName: "DubX",
  directories: { output: "dist" },
  win: {
    target: [{ target: "nsis", arch: ["x64"] }],
    icon: "assets/icon.png",
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    installerIcon: "assets/icon.png",
    installerHeaderIcon: "assets/icon.png",
  },
  extraResources: [
    { from: "python-sidecar/", to: "python-sidecar/" },
    { from: "cache/", to: "cache/", filter: [".gitkeep"] },
  ],
  files: [
    "electron/**/*",
    "renderer/**/*",
    "assets/**/*",
    "package.json",
  ],
};
