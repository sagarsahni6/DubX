const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let logStream = null;
let logDir = null;

function getLogDir() {
  if (logDir) return logDir;
  logDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  return logDir;
}

function getLogPath() {
  const stamp = new Date().toISOString().slice(0, 10);
  return path.join(getLogDir(), `dubx-${stamp}.log`);
}

function ensureStream() {
  if (logStream) return logStream;
  const filePath = getLogPath();
  logStream = fs.createWriteStream(filePath, { flags: 'a' });
  logStream.write(`\n--- DubX session ${new Date().toISOString()} ---\n`);
  return logStream;
}

function formatLine(level, message, meta) {
  const metaStr = meta ? ` ${JSON.stringify(meta)}` : '';
  return `[${new Date().toISOString()}] [${level}] ${message}${metaStr}\n`;
}

function log(level, message, meta) {
  const line = formatLine(level, message, meta);
  try {
    ensureStream().write(line);
  } catch (err) {
    console.error('[DubX Logger]', err.message);
  }
  const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  fn(`[DubX] ${message}`, meta || '');
}

module.exports = {
  info: (msg, meta) => log('info', msg, meta),
  warn: (msg, meta) => log('warn', msg, meta),
  error: (msg, meta) => log('error', msg, meta),
  getLogDir,
  getLogPath,
};
