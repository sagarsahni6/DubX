/**
 * Polls sidecar job status and forwards dub-progress events to the renderer.
 */

let activeJobId = null;
let pollTimer = null;
let sidecarFetchFn = null;
let sendFn = null;

function configure({ sidecarFetch, sendToRenderer }) {
  sidecarFetchFn = sidecarFetch;
  sendFn = sendToRenderer;
}

function start(jobId) {
  if (!jobId || !sidecarFetchFn || !sendFn) return;
  stop();
  activeJobId = jobId;
  const tick = async () => {
    if (!activeJobId) return;
    try {
      const status = await sidecarFetchFn(`/dub/status/${activeJobId}`);
      sendFn('dub-progress', status);
      if (status?.status === 'done' || status?.status === 'error' || status?.status === 'cancelled') {
        stop();
      }
    } catch (err) {
      sendFn('dub-progress', { error: true, message: err.message, job_id: activeJobId });
    }
  };
  tick();
  pollTimer = setInterval(tick, 500);
}

function stop() {
  activeJobId = null;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

module.exports = { configure, start, stop };
