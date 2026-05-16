const path = require('path');
const fs = require('fs');

const VIDEO_EXTENSIONS = new Set([
  'mp4', 'mkv', 'avi', 'mov', 'webm', 'flv', 'wmv', 'mpg', 'mpeg', 'm4v', 'ts',
]);

/**
 * Normalize and validate a user-selected media path (must exist, be a file).
 */
function assertSafeMediaFile(filePath) {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('Invalid file path');
  }
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error('File does not exist');
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error('Path is not a file');
  }
  const ext = path.extname(resolved).slice(1).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported media type: .${ext || 'unknown'}`);
  }
  return resolved;
}

/**
 * Validate path for dubbed audio / export output (must exist if playing back).
 */
function assertReadableFile(filePath) {
  if (!filePath || typeof filePath !== 'string') {
    throw new Error('Invalid path');
  }
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error('File does not exist');
  }
  if (!fs.statSync(resolved).isFile()) {
    throw new Error('Path is not a file');
  }
  return resolved;
}

function listVideosInDirectory(dirPath) {
  const resolved = path.resolve(dirPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return [];
  }
  return fs.readdirSync(resolved)
    .map((name) => path.join(resolved, name))
    .filter((full) => {
      try {
        return fs.statSync(full).isFile() && VIDEO_EXTENSIONS.has(path.extname(full).slice(1).toLowerCase());
      } catch {
        return false;
      }
    });
}

module.exports = {
  VIDEO_EXTENSIONS,
  assertSafeMediaFile,
  assertReadableFile,
  listVideosInDirectory,
};
