"""Single-worker dubbing job queue for the DubX sidecar."""

from __future__ import annotations

import threading
from collections import deque
from dataclasses import dataclass
from typing import Any, Callable

_RUNNER: Callable[[str, dict[str, Any]], None] | None = None
_lock = threading.Lock()
_active_job_id: str | None = None
_queue: deque[tuple[str, dict[str, Any]]] = deque()
_listeners: list[Callable[[dict[str, Any]], None]] = []


@dataclass
class QueueSnapshot:
    active_job_id: str | None
    queued_job_ids: list[str]
    queue_length: int


def configure(runner: Callable[[str, dict[str, Any]], None]) -> None:
    global _RUNNER
    _RUNNER = runner


def on_queue_change(callback: Callable[[dict[str, Any]], None]) -> None:
    _listeners.append(callback)


def _notify() -> None:
    payload = snapshot().__dict__
    for listener in list(_listeners):
        try:
            listener(payload)
        except Exception:
            pass


def snapshot() -> QueueSnapshot:
    with _lock:
        return QueueSnapshot(
            active_job_id=_active_job_id,
            queued_job_ids=[job_id for job_id, _ in list(_queue)],
            queue_length=len(_queue),
        )


def enqueue(job_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    with _lock:
        if _active_job_id is None and not _queue:
            _active_job_id = job_id
            position = 0
        else:
            _queue.append((job_id, payload))
            position = len(_queue)
    _notify()
    if position == 0:
        _start(job_id, payload)
    return {"job_id": job_id, "queue_position": position, "status": "queued" if position else "running"}


def complete(job_id: str) -> None:
    global _active_job_id
    next_job: tuple[str, dict[str, Any]] | None = None
    with _lock:
        if _active_job_id == job_id:
            _active_job_id = None
        if _queue:
            next_job = _queue.popleft()
            _active_job_id = next_job[0]
    _notify()
    if next_job:
        _start(next_job[0], next_job[1])


def _start(job_id: str, payload: dict[str, Any]) -> None:
    if _RUNNER is None:
        raise RuntimeError("Job queue runner not configured")
    thread = threading.Thread(target=_RUNNER, args=(job_id, payload), daemon=True)
    thread.start()


def cancel_queued(job_id: str) -> bool:
    with _lock:
        for index, (queued_id, _) in enumerate(_queue):
            if queued_id == job_id:
                del _queue[index]
                _notify()
                return True
    return False
