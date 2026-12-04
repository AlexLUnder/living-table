"""Turns between FLUX and an LLM server that shares the same GPU (pure logic, standard library only).

When the GPU cannot hold FLUX and an always-on LLM server (for example llama-server) at the same time,
the worker takes "turns": before the first image it waits for the LLM server to finish its current
request, stops it with an operator-provided command, renders while FLUX stays warm, and when FLUX is
unloaded (idle timeout, /unload, error, watchdog) starts the LLM server again with another command.

States (reported as `turn` by GET /health):
  idle       the LLM server owns the GPU (or turns are not needed yet);
  preparing  waiting for the LLM slot to be free, stopping the server and waiting for the VRAM;
  flux       the LLM server is stopped: images can be rendered;
  restoring  FLUX is being unloaded and the LLM server is starting again.

/generate never blocks while a turn is prepared: it answers 503 with Retry-After and the preparation
continues in the background, so every request stays within the usual HTTP timeouts.

Everything that touches the outside world (probes, commands, clock, sleep, background threads, FLUX
unload) is injected, so the state machine is unit-tested without a GPU (test_turns.py).
"""

import math
import os
import shlex
import threading
from typing import Callable, List, Optional

IDLE = "idle"
PREPARING = "preparing"
FLUX = "flux"
RESTORING = "restoring"

# Retry-After (seconds) for requests that arrive while a turn is prepared or the LLM is restarting.
RETRY_WHILE_PREPARING_S = 15
# After a failed preparation, wait this long before trying to stop the LLM server again.
COOLDOWN_SLOT_BUSY_S = 30
COOLDOWN_STOP_FAILED_S = 120


def parse_command(raw: Optional[str], windows: bool = os.name == "nt") -> List[str]:
    """Operator command (FLUX_TURN_STOP_CMD / FLUX_TURN_START_CMD) as an argv list, never run through a shell.

    POSIX quoting on Linux/macOS; on Windows backslashes are kept (paths) and surrounding double quotes
    are removed, so `schtasks /run /tn "LLM stop"` becomes ['schtasks', '/run', '/tn', 'LLM stop'].
    Empty -> [] (ValueError on unbalanced quotes).
    """
    text = (raw or "").strip()
    if not text:
        return []
    if not windows:
        return shlex.split(text, posix=True)
    parts = shlex.split(text, posix=False)
    return [p[1:-1] if len(p) >= 2 and p[0] == p[-1] == '"' else p for p in parts]


def parse_turn_url(raw: Optional[str], name: str) -> str:
    """FLUX_TURN_LLM_HEALTH_URL / FLUX_TURN_LLM_SLOTS_URL: empty -> "" (turns off); only http(s)."""
    value = (raw or "").strip()
    if not value:
        return ""
    if not (value.startswith("http://") or value.startswith("https://")):
        raise ValueError("%s must start with http:// or https://" % name)
    return value


def command_name(argv: List[str]) -> str:
    """Only the program name, for the log (never the arguments)."""
    if not argv:
        return "-"
    return argv[0].replace("\\", "/").rsplit("/", 1)[-1]


class TurnManager:
    """State machine of the LLM-server turns. Thread-safe; all side effects are injected.

    llm_up()          True if the LLM server health is ok (False if not ok or unreachable).
    slot_busy()       True if the LLM server is processing a request (errors -> True: never stop it blind).
    gpu_memory_mib()  GPU memory in use (MiB); may raise if it cannot be read.
    run_stop()        runs the stop command; True on success.
    run_start()       runs the start command; True on success.
    unload_flux()     unloads FLUX (no-op if it is not loaded); called before the LLM server starts.
    clock()/sleep(s)  monotonic clock and sleep.
    spawn(fn)         runs fn in the background (a thread in production, immediately in tests).
    """

    def __init__(self, *, llm_up: Callable[[], bool], slot_busy: Callable[[], bool],
                 gpu_memory_mib: Callable[[], int], run_stop: Callable[[], bool],
                 run_start: Callable[[], bool], unload_flux: Callable[[], None],
                 clock: Callable[[], float], sleep: Callable[[float], None],
                 spawn: Optional[Callable[[Callable[[], None]], None]] = None, log=None,
                 wait_idle_s: float = 180, stop_timeout_s: float = 60, start_timeout_s: float = 300,
                 idle_s: float = 120, cold_mib: int = 4096, poll_s: float = 1.0):
        self._llm_up = llm_up
        self._slot_busy = slot_busy
        self._gpu_memory_mib = gpu_memory_mib
        self._run_stop = run_stop
        self._run_start = run_start
        self._unload_flux = unload_flux
        self._clock = clock
        self._sleep = sleep
        self._spawn = spawn or (lambda fn: threading.Thread(target=fn, daemon=True).start())
        self._log = log
        self.wait_idle_s = wait_idle_s
        self.stop_timeout_s = stop_timeout_s
        self.start_timeout_s = start_timeout_s
        self.idle_s = idle_s
        self.cold_mib = cold_mib
        self.poll_s = poll_s
        self._lock = threading.Lock()
        self.state = IDLE
        # True while the LLM server is down because this worker stopped it (it must be started again).
        self.stopped_by_us = False
        self.active = 0
        self.last_activity = clock()
        self.cooldown_until = 0.0
        self._end_pending: Optional[str] = None

    # ---------------- logging ----------------

    def _info(self, msg, *args):
        if self._log:
            self._log.info("[turn] " + msg, *args)

    def _warning(self, msg, *args):
        if self._log:
            self._log.warning("[turn] " + msg, *args)

    def _error(self, msg, *args):
        if self._log:
            self._log.error("[turn] " + msg, *args)

    # ---------------- requests ----------------

    def acquire(self) -> Optional[int]:
        """Called by /generate before rendering. None = render now (call release() afterwards);
        otherwise the Retry-After seconds for a 503 (a turn is being prepared or the LLM is restarting)."""
        with self._lock:
            if self.state == FLUX:
                self.active += 1
                self.last_activity = self._clock()
                return None
            if self.state in (PREPARING, RESTORING):
                return RETRY_WHILE_PREPARING_S
            now = self._clock()
            if now < self.cooldown_until:
                return max(1, math.ceil(self.cooldown_until - now))
            self.state = PREPARING
            self._end_pending = None
        self._info("an image was requested: preparing a turn")
        self._spawn(self._prepare)
        with self._lock:
            # With a synchronous spawn (tests) the turn may be ready already.
            if self.state == FLUX:
                self.active += 1
                self.last_activity = self._clock()
                return None
            if self.state == IDLE and self._clock() < self.cooldown_until:
                return max(1, math.ceil(self.cooldown_until - self._clock()))
        return RETRY_WHILE_PREPARING_S

    def release(self) -> None:
        """End of a render (successful or not) that acquire() allowed."""
        with self._lock:
            self.active = max(0, self.active - 1)
            self.last_activity = self._clock()
            pending = self._end_pending if self.active == 0 else None
            if pending:
                self._end_pending = None
        if pending:
            self.end_turn(pending)

    def end_turn(self, reason: str) -> None:
        """FLUX was (or must be) unloaded: give the GPU back to the LLM server. Deferred while a render runs."""
        with self._lock:
            if self.state != FLUX:
                return
            if self.active > 0:
                self._end_pending = reason
                return
            self.state = RESTORING
        self._info("turn ends (%s)", reason)
        self._spawn(self._restore)

    def tick(self, flux_warm: bool) -> None:
        """Called about once a second: ends a turn nobody uses (FLUX not loaded, no request for idle_s)."""
        with self._lock:
            idle = (self.state == FLUX and self.active == 0 and not flux_warm
                    and self._clock() - self.last_activity >= self.idle_s)
        if idle:
            self.end_turn("no image requested for %d s" % self.idle_s)

    def shutdown(self) -> None:
        """Worker exit: never leave the LLM server stopped. FLUX is unloaded first."""
        with self._lock:
            needs_start = self.stopped_by_us
            self.state = RESTORING if needs_start else self.state
        if not needs_start:
            return
        self._info("worker shutting down: starting the LLM server again")
        try:
            self._unload_flux()
        except Exception:  # the start command must run anyway
            self._error("could not unload FLUX before starting the LLM server")
        if self._run_start():
            self.stopped_by_us = False
        else:
            self._error("the start command failed during shutdown: start the LLM server by hand")
        with self._lock:
            self.state = IDLE

    # ---------------- background steps ----------------

    def _prepare(self) -> None:
        ok, cooldown = self._stop_llm()
        with self._lock:
            if ok:
                self.state = FLUX
                self.last_activity = self._clock()
                return
        if self.stopped_by_us:
            # The stop command ran but the server or its VRAM did not go away: start it again.
            with self._lock:
                self.state = RESTORING
            self._restore()
        with self._lock:
            self.state = IDLE
            self.cooldown_until = self._clock() + cooldown

    def _stop_llm(self):
        """(True, 0) if the LLM server is down and the VRAM is free; else (False, cooldown seconds)."""
        if self._llm_up():
            deadline = self._clock() + self.wait_idle_s
            waited = False
            while self._slot_busy():
                if self._clock() >= deadline:
                    self._warning("the LLM server is still busy after %d s: not stopping it (503)", self.wait_idle_s)
                    return False, COOLDOWN_SLOT_BUSY_S
                if not waited:
                    self._info("waiting for the LLM server to finish its current request")
                    waited = True
                self._sleep(self.poll_s)
            self._info("stopping the LLM server")
            stopped = self._run_stop()
            self.stopped_by_us = True
            if not stopped:
                self._error("the stop command failed")
                return False, COOLDOWN_STOP_FAILED_S
        deadline = self._clock() + self.stop_timeout_s
        while True:
            memory = self._memory_or_none()
            if not self._llm_up() and memory is not None and memory < self.cold_mib:
                self._info("LLM server stopped, GPU memory in use %d MiB: rendering", memory)
                return True, 0
            if self._clock() >= deadline:
                self._error("the LLM server did not stop or free the GPU within %d s (memory %s MiB)",
                            self.stop_timeout_s, "?" if memory is None else memory)
                return False, COOLDOWN_STOP_FAILED_S
            self._sleep(self.poll_s)

    def _memory_or_none(self):
        try:
            return int(self._gpu_memory_mib())
        except Exception:
            return None

    def _restore(self) -> None:
        try:
            self._unload_flux()
        except Exception:
            self._error("could not unload FLUX before starting the LLM server")
        if self.stopped_by_us:
            for attempt in (1, 2):
                started = self._clock()
                if self._run_start() and self._wait_healthy():
                    self._info("LLM server is back after %.0f s", self._clock() - started)
                    self.stopped_by_us = False
                    break
                if attempt == 1:
                    self._error("the LLM server did not come back within %d s: running the start command once more",
                                self.start_timeout_s)
                else:
                    self._error("the LLM server is still not healthy: check it by hand")
        else:
            self._info("the LLM server was not stopped by this worker: not starting it")
        with self._lock:
            self.state = IDLE

    def _wait_healthy(self) -> bool:
        deadline = self._clock() + self.start_timeout_s
        while True:
            if self._llm_up():
                return True
            if self._clock() >= deadline:
                return False
            self._sleep(self.poll_s)
