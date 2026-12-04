"""Turn state machine with fake probes, commands and clock: python3 -m unittest discover -s flux-worker"""

import os
import tempfile
import unittest

import math
import stat
from types import SimpleNamespace

from turns import (
    COOLDOWN_SLOT_BUSY_S,
    COOLDOWN_STOP_FAILED_S,
    FLUX,
    IDLE,
    MARKER_LEAVE,
    MARKER_NONE,
    MARKER_START,
    RESTORING,
    RETRY_WHILE_PREPARING_S,
    WAIT_COOLDOWN,
    WAIT_PREPARING,
    TurnManager,
    TurnMarker,
    make_marker_owner,
    marker_dir_problem,
    turn_command_env,
    marker_action,
    parse_marker_pid,
    command_name,
    parse_command,
    parse_turn_url,
)


class FakeNode:
    """An LLM server and a GPU driven by the fake clock. Every event goes to `events`."""

    def __init__(self):
        self.now = 1000.0
        self.events = []
        self.llm_running = True
        self.busy_until = 0.0          # the slot is processing until this time
        self.stop_works = True         # the stop command really stops the server
        self.stop_frees_memory = True  # after stopping, the VRAM goes back below the threshold
        self.start_works = True
        self.start_delay = 20.0        # seconds the server needs to answer health ok after the start command
        self.starting_at = None
        self.flux_loaded = False
        self.memory_other = 0          # MiB used by something else

    # probes
    def llm_up(self):
        if not self.llm_running and self.starting_at is not None and self.now >= self.starting_at:
            self.llm_running = True
            self.starting_at = None
        return self.llm_running

    def slot_busy(self):
        return self.llm_running and self.now < self.busy_until

    def gpu_memory_mib(self):
        llm = 22_700 if (self.llm_running or not self.stop_frees_memory) else 0
        return llm + (9_000 if self.flux_loaded else 0) + self.memory_other

    # commands
    def run_stop(self):
        self.events.append("stop")
        if self.stop_works:
            self.llm_running = False
            self.starting_at = None
        return True

    def run_start(self):
        self.events.append("start")
        if self.start_works and not self.llm_running:
            self.starting_at = self.now + self.start_delay
        return True

    def unload_flux(self):
        if self.flux_loaded:
            self.events.append("unload-flux")
        self.flux_loaded = False

    def clock(self):
        return self.now

    def sleep(self, seconds):
        self.now += seconds


def make(node, **kwargs):
    options = dict(wait_idle_s=180, stop_timeout_s=60, start_timeout_s=300, idle_s=120, cold_mib=4096, poll_s=1.0,
                   min_llm_s=0, max_turn_s=0)
    options.update(kwargs)
    return TurnManager(
        llm_up=node.llm_up, slot_busy=node.slot_busy, gpu_memory_mib=node.gpu_memory_mib,
        run_stop=node.run_stop, run_start=node.run_start, unload_flux=node.unload_flux,
        clock=node.clock, sleep=node.sleep, spawn=lambda fn: fn(), **options)


def render(node, turns):
    """What /generate does: acquire, render (FLUX loaded and kept warm), release. Returns Retry-After or None."""
    retry = turns.acquire()
    if retry is not None:
        return retry
    assert not node.llm_running, "rendering while the LLM server runs"
    node.flux_loaded = True
    node.events.append("render")
    node.now += 12
    turns.release()
    return None


def idle_unload(node, turns, seconds):
    """FLUX stays warm for `seconds`, then the worker's watchdog unloads it (which ends the turn)."""
    node.now += seconds
    node.unload_flux()
    turns.end_turn("idle for %d s" % seconds)


class TurnTests(unittest.TestCase):
    def test_normal_turn(self):
        node = FakeNode()
        turns = make(node)
        self.assertEqual(turns.state, IDLE)
        self.assertIsNone(render(node, turns))
        self.assertEqual(turns.state, FLUX)
        self.assertTrue(turns.stopped_by_us)
        idle_unload(node, turns, 120)
        self.assertEqual(node.events, ["stop", "render", "unload-flux", "start"])
        self.assertTrue(node.llm_running)
        self.assertEqual(turns.state, IDLE)
        self.assertFalse(turns.stopped_by_us)

    def test_slot_busy_waits_then_stops(self):
        node = FakeNode()
        node.busy_until = node.now + 30
        turns = make(node)
        self.assertIsNone(render(node, turns))
        self.assertEqual(node.events[:2], ["stop", "render"])
        self.assertGreaterEqual(node.now, 1030)  # waited for the request in progress

    def test_slot_busy_too_long_gives_503_and_never_stops(self):
        node = FakeNode()
        node.busy_until = node.now + 10_000
        turns = make(node)
        started = node.now
        retry = render(node, turns)
        self.assertEqual(retry, COOLDOWN_SLOT_BUSY_S)
        self.assertGreaterEqual(node.now - started, 180)
        self.assertEqual(node.events, [])
        self.assertTrue(node.llm_running)
        self.assertEqual(turns.state, IDLE)
        self.assertFalse(turns.stopped_by_us)
        # Until the cool-down ends further requests get 503 without probing again.
        self.assertGreaterEqual(render(node, turns), 1)
        self.assertEqual(node.events, [])

    def test_stop_fails_restarts_llm_and_503(self):
        node = FakeNode()
        node.stop_works = False
        turns = make(node)
        retry = render(node, turns)
        self.assertEqual(retry, COOLDOWN_STOP_FAILED_S)
        self.assertEqual(node.events, ["stop", "start"])
        self.assertTrue(node.llm_running)
        self.assertEqual(turns.state, IDLE)

    def test_vram_not_freed_restarts_llm_and_503(self):
        node = FakeNode()
        node.stop_frees_memory = False
        turns = make(node)
        self.assertEqual(render(node, turns), COOLDOWN_STOP_FAILED_S)
        self.assertEqual(node.events, ["stop", "start"])
        self.assertEqual(turns.state, IDLE)
        node.now += 20
        self.assertTrue(node.llm_up())

    def test_batch_of_three_in_one_turn(self):
        node = FakeNode()
        turns = make(node)
        for _ in range(3):
            self.assertIsNone(render(node, turns))
            node.now += 5  # next request of the batch arrives while FLUX is warm
            turns.tick(flux_warm=node.flux_loaded)
        self.assertEqual(node.events, ["stop", "render", "render", "render"])
        idle_unload(node, turns, 120)
        self.assertEqual(node.events, ["stop", "render", "render", "render", "unload-flux", "start"])

    def test_restart_after_idle_when_flux_never_loaded(self):
        node = FakeNode()
        turns = make(node)
        # The turn is ready but the request never comes back (client gave up): end it after idle_s.
        self.assertEqual(turns.acquire(), None)
        turns.release()
        node.now += 60
        turns.tick(flux_warm=False)
        self.assertEqual(turns.state, FLUX)
        node.now += 61
        turns.tick(flux_warm=False)
        self.assertEqual(node.events, ["stop", "start"])
        self.assertEqual(turns.state, IDLE)
        self.assertTrue(node.llm_running)

    def test_warm_flux_is_not_ended_by_tick(self):
        node = FakeNode()
        turns = make(node)
        render(node, turns)
        node.now += 500
        turns.tick(flux_warm=True)
        self.assertEqual(turns.state, FLUX)

    def test_end_during_render_is_deferred(self):
        node = FakeNode()
        turns = make(node)
        self.assertIsNone(turns.acquire())
        turns.end_turn("generation error")  # e.g. the render failed and FLUX was unloaded
        self.assertEqual(turns.state, FLUX)
        self.assertNotIn("start", node.events)
        turns.release()
        self.assertEqual(node.events, ["stop", "start"])
        self.assertEqual(turns.state, IDLE)

    def test_requests_while_preparing_get_retry_after(self):
        node = FakeNode()
        spawned = []
        turns = TurnManager(
            llm_up=node.llm_up, slot_busy=node.slot_busy, gpu_memory_mib=node.gpu_memory_mib,
            run_stop=node.run_stop, run_start=node.run_start, unload_flux=node.unload_flux,
            clock=node.clock, sleep=node.sleep, spawn=spawned.append)
        self.assertEqual(turns.acquire(), RETRY_WHILE_PREPARING_S)
        self.assertEqual(turns.acquire(), RETRY_WHILE_PREPARING_S)
        self.assertEqual(len(spawned), 1)  # one preparation only
        spawned.pop()()
        self.assertEqual(turns.state, FLUX)
        self.assertIsNone(turns.acquire())

    def test_llm_already_down_is_not_started_after_the_turn(self):
        node = FakeNode()
        node.llm_running = False
        turns = make(node)
        self.assertIsNone(render(node, turns))
        idle_unload(node, turns, 120)
        self.assertEqual(node.events, ["render", "unload-flux"])
        self.assertFalse(node.llm_running)

    def test_start_never_healthy_retries_once(self):
        node = FakeNode()
        turns = make(node, start_timeout_s=50)
        render(node, turns)
        node.start_works = False
        idle_unload(node, turns, 120)
        self.assertEqual(node.events, ["stop", "render", "unload-flux", "start", "start"])
        self.assertTrue(turns.stopped_by_us)  # still ours: shutdown will try again
        self.assertEqual(turns.state, IDLE)

    def test_restart_on_shutdown(self):
        node = FakeNode()
        turns = make(node)
        render(node, turns)
        turns.shutdown()
        self.assertEqual(node.events, ["stop", "render", "unload-flux", "start"])
        self.assertFalse(turns.stopped_by_us)
        node.now += 30
        self.assertTrue(node.llm_up())

    def test_shutdown_without_a_turn_does_nothing(self):
        node = FakeNode()
        turns = make(node)
        turns.shutdown()
        self.assertEqual(node.events, [])


MIN_LLM_S = 600
MAX_TURN_S = 600
RENDER_S = 12
HOUR = 3600


class MeteredNode(FakeNode):
    """FakeNode that measures how long the LLM server is down and how long each turn lasts."""

    def __init__(self):
        super().__init__()
        self.down_since = None
        self.down_total = 0.0
        self.turn_lengths = []   # from the stop command to FLUX being unloaded for the restart
        self.stopped_at = None

    def llm_up(self):
        was_running = self.llm_running
        up = super().llm_up()
        if up and not was_running and self.down_since is not None:
            self.down_total += self.now - self.down_since
            self.down_since = None
        return up

    def run_stop(self):
        result = super().run_stop()
        if not self.llm_running and self.down_since is None:
            self.down_since = self.now
            self.stopped_at = self.now
        return result

    def unload_flux(self):
        if self.stopped_at is not None:
            self.turn_lengths.append(self.now - self.stopped_at)
            self.stopped_at = None
        super().unload_flux()

    def down_until(self, end):
        return self.down_total + (end - self.down_since if self.down_since is not None else 0.0)


def simulate(every_s, duration_s=HOUR, **kwargs):
    """A caller asks for one image every `every_s` seconds for `duration_s`, with the worker's watchdog
    (tick once a second, FLUX unloaded after idle_s without renders). A 503 drops that image.
    Returns (node, turns, retries) where retries lists the (Retry-After, reason) of each 503."""
    node = MeteredNode()
    options = dict(min_llm_s=MIN_LLM_S, max_turn_s=MAX_TURN_S)
    options.update(kwargs)
    turns = make(node, **options)
    start = node.now
    end = start + duration_s
    next_request = start
    last_render = None
    retries = []
    while node.now < end:
        if node.now >= next_request:
            next_request += every_s
            retry, reason = turns.acquire_reason()
            if retry is None:
                assert not node.llm_running, "rendering while the LLM server runs"
                node.flux_loaded = True
                node.events.append("render")
                node.now += RENDER_S
                last_render = node.now
                turns.release()
            else:
                retries.append((retry, reason))
        # watchdog
        turns.tick(flux_warm=node.flux_loaded)
        if node.flux_loaded and last_render is not None and node.now - last_render >= turns.idle_s:
            node.unload_flux()
            turns.end_turn("idle")
        node.now += 1
    return node, turns, retries, end


class FairShareTests(unittest.TestCase):
    """FLUX_TURN_MIN_LLM_S and FLUX_TURN_MAX_S: a stream of images can no longer keep the LLM server down."""

    def check_share(self, every_s, duration_s=HOUR):
        node, turns, retries, end = simulate(every_s, duration_s)
        down = node.down_until(end)
        up = 1 - down / duration_s
        cycles = node.events.count("stop")
        self.assertGreaterEqual(cycles, 2)
        # Each cycle is at least a turn's worth of images plus MIN_LLM_S of LLM time.
        self.assertLessEqual(cycles, math.ceil(duration_s / (MIN_LLM_S + RENDER_S)))
        # Each cycle keeps the LLM server down for at most a turn (+ the render in progress) and its restart.
        self.assertLessEqual(down, cycles * (MAX_TURN_S + RENDER_S + node.start_delay + 2))
        for length in node.turn_lengths:
            # Never longer than FLUX_TURN_MAX_S, plus the image being rendered when the limit is reached.
            self.assertLessEqual(length, MAX_TURN_S + RENDER_S + 1)
        self.assertTrue(any(reason == WAIT_COOLDOWN for _, reason in retries))
        return up, cycles, node

    def test_image_every_130_s_for_an_hour(self):
        # Before the limits: 22 turns and the LLM server down 71% of the hour (render 12 s + 118 s of
        # idle keeps FLUX warm, so every turn now runs into FLUX_TURN_MAX_S).
        up, cycles, node = self.check_share(130)
        self.assertLessEqual(cycles, math.ceil(HOUR / (MIN_LLM_S + MAX_TURN_S)))
        # The LLM server's own restart (20 s here) is down time too, and the hour starts with a turn.
        self.assertGreaterEqual(up, MIN_LLM_S / (MIN_LLM_S + MAX_TURN_S + node.start_delay + 1) - 0.01)
        self.assertGreater(up, 0.45)

    def test_long_run_share(self):
        for every_s in (130, 60, RENDER_S):
            up, _, node = self.check_share(every_s, duration_s=10 * HOUR)
            self.assertGreaterEqual(
                up, MIN_LLM_S / (MIN_LLM_S + MAX_TURN_S + RENDER_S + node.start_delay + 2), every_s)

    def test_image_every_60_s_ends_at_max_turn(self):
        # Under the idle timeout: without FLUX_TURN_MAX_S the LLM server would never come back.
        _, _, node = self.check_share(60)
        self.assertTrue(any(length >= MAX_TURN_S for length in node.turn_lengths))

    def test_images_back_to_back(self):
        self.check_share(RENDER_S)

    def test_without_limits_the_llm_never_comes_back(self):
        # The problem the limits solve (FLUX_TURN_MIN_LLM_S=0 and FLUX_TURN_MAX_S=0).
        node, _, _, end = simulate(60, min_llm_s=0, max_turn_s=0)
        self.assertEqual(node.events.count("stop"), 1)
        self.assertGreater(node.down_until(end), HOUR - 5)

    def test_cooldown_answers_503_with_the_seconds_left(self):
        node = FakeNode()
        turns = make(node, min_llm_s=MIN_LLM_S, max_turn_s=MAX_TURN_S)
        self.assertIsNone(render(node, turns))
        idle_unload(node, turns, 120)
        self.assertEqual(turns.state, IDLE)
        self.assertTrue(node.llm_up())
        back = node.now
        self.assertEqual(turns.acquire_reason(), (MIN_LLM_S, WAIT_COOLDOWN))
        node.now = back + 250.5
        self.assertEqual(turns.acquire_reason(), (math.ceil(MIN_LLM_S - 250.5), WAIT_COOLDOWN))
        self.assertEqual(node.events.count("stop"), 1)
        node.now = back + MIN_LLM_S
        self.assertIsNone(render(node, turns))
        self.assertEqual(node.events.count("stop"), 2)

    def test_requests_after_max_turn_wait_for_the_cooldown(self):
        node = FakeNode()
        turns = make(node, min_llm_s=MIN_LLM_S, max_turn_s=MAX_TURN_S)
        self.assertIsNone(render(node, turns))
        node.now = turns.turn_started + MAX_TURN_S
        retry, reason = turns.acquire_reason()  # ends the turn (the LLM server starts again)
        self.assertEqual(reason, WAIT_COOLDOWN)
        self.assertGreaterEqual(retry, 1)
        self.assertEqual(turns.state, IDLE)
        self.assertEqual(node.events[-1], "start")
        self.assertTrue(node.llm_up())
        self.assertEqual(retry, MIN_LLM_S)  # the LLM server is back: the full window is left

    def test_max_turn_waits_for_the_render_in_progress(self):
        node = FakeNode()
        turns = make(node, min_llm_s=MIN_LLM_S, max_turn_s=MAX_TURN_S)
        self.assertIsNone(turns.acquire())
        node.now += MAX_TURN_S
        turns.tick(flux_warm=True)
        self.assertEqual(turns.state, FLUX)  # never interrupts a render
        retry, reason = turns.acquire_reason()
        self.assertEqual((retry, reason), (MIN_LLM_S, WAIT_COOLDOWN))
        turns.release()
        self.assertEqual(turns.state, IDLE)
        self.assertEqual(node.events, ["stop", "start"])

    def test_restoring_after_a_turn_announces_the_cooldown(self):
        node = FakeNode()
        spawned = []
        turns = TurnManager(
            llm_up=node.llm_up, slot_busy=node.slot_busy, gpu_memory_mib=node.gpu_memory_mib,
            run_stop=node.run_stop, run_start=node.run_start, unload_flux=node.unload_flux,
            clock=node.clock, sleep=node.sleep, spawn=spawned.append)
        self.assertEqual(turns.acquire_reason(), (RETRY_WHILE_PREPARING_S, WAIT_PREPARING))
        spawned.pop()()
        self.assertIsNone(turns.acquire())
        turns.release()
        turns.end_turn("idle")
        self.assertEqual(turns.state, RESTORING)
        self.assertEqual(turns.acquire_reason(), (600, WAIT_COOLDOWN))  # defaults: 600 s each
        spawned.pop()()
        self.assertEqual(turns.acquire_reason()[1], WAIT_COOLDOWN)

    def test_no_cooldown_when_the_restart_fails(self):
        node = FakeNode()
        turns = make(node, min_llm_s=MIN_LLM_S, max_turn_s=MAX_TURN_S, start_timeout_s=50)
        render(node, turns)
        node.start_works = False
        idle_unload(node, turns, 120)
        self.assertNotEqual(turns.acquire_reason()[1], WAIT_COOLDOWN)

    def test_limits_off_with_zero(self):
        node = FakeNode()
        turns = make(node, min_llm_s=0, max_turn_s=0)
        render(node, turns)
        node.now += 10_000
        turns.tick(flux_warm=True)
        self.assertEqual(turns.state, FLUX)
        idle_unload(node, turns, 120)
        self.assertIsNone(render(node, turns))


class TurnCommandEnvTests(unittest.TestCase):
    def test_only_the_minimal_keys(self):
        environ = {"PATH": "/usr/bin", "SYSTEMROOT": r"C:\Windows", "WINDIR": r"C:\Windows",
                   "COMSPEC": r"C:\Windows\system32\cmd.exe", "TEMP": "/tmp/a", "TMP": "/tmp/b",
                   "FLUX_WORKER_TOKEN": "secret", "HEAVY_LLM_API_KEY": "k", "HOME": "/home/x",
                   "LD_PRELOAD": "/evil.so", "PYTHONPATH": "/x"}
        self.assertEqual(turn_command_env(environ), {
            "PATH": "/usr/bin", "SYSTEMROOT": r"C:\Windows", "WINDIR": r"C:\Windows",
            "COMSPEC": r"C:\Windows\system32\cmd.exe", "TEMP": "/tmp/a", "TMP": "/tmp/b"})

    def test_missing_keys_are_skipped(self):
        self.assertEqual(turn_command_env({"PATH": "/bin", "FLUX_WORKER_TOKEN": "t"}), {"PATH": "/bin"})
        self.assertEqual(turn_command_env({}), {})


def fake_stat(entries):
    def stat_fn(path):
        if path not in entries:
            raise FileNotFoundError(path)
        mode, uid = entries[path]
        return SimpleNamespace(st_mode=mode, st_uid=uid)
    return stat_fn


class MarkerDirTests(unittest.TestCase):
    """B2: a folder others can write lets them plant a marker that turns off the recovery."""
    UID = 1000
    DIR = "/srv/flux"
    PATH = "/srv/flux/turn.marker"

    def problem(self, entries):
        return marker_dir_problem(self.PATH, uid=self.UID, stat_fn=fake_stat(entries))

    def test_private_folder_is_accepted(self):
        self.assertIsNone(self.problem({self.DIR: (stat.S_IFDIR | 0o700, self.UID)}))
        self.assertIsNone(self.problem({self.DIR: (stat.S_IFDIR | 0o755, self.UID)}))
        self.assertIsNone(self.problem({self.DIR: (stat.S_IFDIR | 0o755, 0),
                                        self.PATH: (stat.S_IFREG | 0o644, self.UID)}))

    def test_folder_writable_by_group_or_others_is_refused(self):
        self.assertIn("group or others", self.problem({self.DIR: (stat.S_IFDIR | 0o770, self.UID)}))
        self.assertIn("group or others", self.problem({self.DIR: (stat.S_IFDIR | 0o757, self.UID)}))
        # A shared /tmp (sticky bit) is refused too.
        self.assertIn("group or others", self.problem({self.DIR: (stat.S_IFDIR | 0o1777, 0)}))

    def test_marker_writable_by_others_or_owned_by_another_user_is_refused(self):
        folder = {self.DIR: (stat.S_IFDIR | 0o700, self.UID)}
        self.assertIn("group or others",
                      self.problem(dict(folder, **{self.PATH: (stat.S_IFREG | 0o666, self.UID)})))
        self.assertIn("another user", self.problem(dict(folder, **{self.PATH: (stat.S_IFREG | 0o600, 1001)})))

    def test_folder_of_another_user_or_missing_is_refused(self):
        self.assertIn("another user", self.problem({self.DIR: (stat.S_IFDIR | 0o755, 1001)}))
        self.assertIn("cannot read", self.problem({}))
        self.assertIn("not a folder", self.problem({self.DIR: (stat.S_IFREG | 0o600, self.UID)}))

    def test_real_folder(self):
        directory = tempfile.mkdtemp(prefix="living-table-marker-dir-")
        try:
            path = os.path.join(directory, "turn.marker")
            os.chmod(directory, 0o700)
            self.assertIsNone(marker_dir_problem(path))
            os.chmod(directory, 0o777)
            self.assertIsNotNone(marker_dir_problem(path))
        finally:
            os.chmod(directory, 0o700)
            os.rmdir(directory)


OWN_PID = 4242
DEAD_PID = 1111
LIVE_PID = 2222


def is_alive(pid):
    return pid in (OWN_PID, LIVE_PID)


class MarkerTests(unittest.TestCase):
    """FLUX_TURN_MARKER_FILE: written after a successful stop, deleted after a successful start, and used at
    startup to start an LLM server a dead worker left stopped."""

    def setUp(self):
        self.dir = tempfile.mkdtemp(prefix="living-table-turn-marker-")
        self.path = os.path.join(self.dir, "turn.marker")
        self.node = FakeNode()

    def tearDown(self):
        for name in os.listdir(self.dir):
            os.unlink(os.path.join(self.dir, name))
        os.rmdir(self.dir)

    def marker(self):
        return TurnMarker(self.path, OWN_PID, is_alive, self.node.clock)

    def leave_marker(self, pid):
        content = make_marker_owner(pid, 1_700_000_000)
        with open(self.path, "w", encoding="utf-8") as handle:
            handle.write(content)
        return content

    def read(self):
        with open(self.path, encoding="utf-8") as handle:
            return handle.read()

    def test_marker_action_is_a_pure_decision(self):
        self.assertEqual(marker_action(None, OWN_PID, is_alive), MARKER_NONE)
        self.assertEqual(marker_action(make_marker_owner(DEAD_PID, 1), OWN_PID, is_alive), MARKER_START)
        self.assertEqual(marker_action(make_marker_owner(LIVE_PID, 1), OWN_PID, is_alive), MARKER_LEAVE)
        # Our own PID at startup: a previous worker whose PID was reused (PID 1 in a container).
        self.assertEqual(marker_action(make_marker_owner(OWN_PID, 1), OWN_PID, is_alive), MARKER_START)
        self.assertEqual(marker_action("something else", OWN_PID, is_alive), MARKER_LEAVE)
        self.assertEqual(parse_marker_pid(make_marker_owner(77, 1_700_000_000.9)), 77)
        self.assertEqual(make_marker_owner(77, 1_700_000_000.9), "living-table-turn-77-1700000000")

    def test_written_after_stop_and_deleted_after_restart(self):
        turns = make(self.node, marker=self.marker())
        render(self.node, turns)
        content = self.read()
        self.assertEqual(parse_marker_pid(content), OWN_PID)
        self.assertEqual([n for n in os.listdir(self.dir)], ["turn.marker"])  # no temp file left behind
        idle_unload(self.node, turns, 120)
        self.assertFalse(os.path.exists(self.path))

    def test_not_written_when_stop_fails_or_llm_already_down(self):
        node = self.node
        node.llm_running = False
        turns = make(node, marker=self.marker())
        render(node, turns)
        self.assertFalse(os.path.exists(self.path))

    def test_kept_when_restart_never_healthy(self):
        turns = make(self.node, start_timeout_s=50, marker=self.marker())
        render(self.node, turns)
        self.node.start_works = False
        idle_unload(self.node, turns, 120)
        self.assertTrue(os.path.exists(self.path))

    def test_deleted_after_restart_on_shutdown(self):
        turns = make(self.node, marker=self.marker())
        render(self.node, turns)
        turns.shutdown()
        self.assertFalse(os.path.exists(self.path))

    def test_startup_marker_from_dead_process_starts_the_llm(self):
        self.leave_marker(DEAD_PID)
        self.node.llm_running = False
        turns = make(self.node, marker=self.marker())
        self.assertEqual(turns.recover_abandoned_turn(OWN_PID, is_alive, lambda: True), MARKER_START)
        self.assertEqual(self.node.events, ["start"])
        self.assertTrue(self.node.llm_up())
        self.assertFalse(os.path.exists(self.path))
        self.assertEqual(turns.state, IDLE)

    def test_startup_marker_from_live_other_process_is_left_alone(self):
        content = self.leave_marker(LIVE_PID)
        self.node.llm_running = False
        turns = make(self.node, marker=self.marker())
        self.assertEqual(turns.recover_abandoned_turn(OWN_PID, is_alive, lambda: True), MARKER_LEAVE)
        self.assertEqual(self.node.events, [])
        self.assertEqual(self.read(), content)
        self.assertEqual(turns.state, IDLE)

    def test_startup_without_marker_does_nothing(self):
        turns = make(self.node, marker=self.marker())
        self.assertEqual(turns.recover_abandoned_turn(OWN_PID, is_alive, lambda: True), MARKER_NONE)
        self.assertEqual(self.node.events, [])
        self.assertEqual(make(self.node).recover_abandoned_turn(OWN_PID, is_alive, lambda: True), MARKER_NONE)

    def test_startup_waits_for_the_gpu_lock_before_starting(self):
        self.leave_marker(DEAD_PID)
        self.node.llm_running = False
        lock_free_at = self.node.now + 30
        turns = make(self.node, marker=self.marker())
        turns.recover_abandoned_turn(OWN_PID, is_alive, lambda: self.node.now >= lock_free_at)
        self.assertEqual(self.node.events, ["start"])
        self.assertFalse(os.path.exists(self.path))

    def test_startup_restoring_blocks_generate(self):
        self.leave_marker(DEAD_PID)
        spawned = []
        node = self.node
        turns = TurnManager(
            llm_up=node.llm_up, slot_busy=node.slot_busy, gpu_memory_mib=node.gpu_memory_mib,
            run_stop=node.run_stop, run_start=node.run_start, unload_flux=node.unload_flux,
            clock=node.clock, sleep=node.sleep, spawn=spawned.append, marker=self.marker())
        turns.recover_abandoned_turn(OWN_PID, is_alive, lambda: True)
        self.assertEqual(turns.state, RESTORING)
        self.assertEqual(turns.acquire(), RETRY_WHILE_PREPARING_S)
        spawned.pop()()
        self.assertEqual(turns.state, IDLE)

    def test_startup_start_failure_keeps_the_marker(self):
        content = self.leave_marker(DEAD_PID)
        self.node.llm_running = False
        self.node.start_works = False
        turns = make(self.node, start_timeout_s=50, marker=self.marker())
        turns.recover_abandoned_turn(OWN_PID, is_alive, lambda: True)
        self.assertEqual(self.read(), content)
        self.assertEqual(turns.state, IDLE)

    def test_write_never_replaces_a_live_process_marker(self):
        content = self.leave_marker(LIVE_PID)
        marker = self.marker()
        self.assertFalse(marker.write())
        marker.clear()
        self.assertEqual(self.read(), content)
        self.assertFalse(marker.remove_if(make_marker_owner(LIVE_PID, 1)))
        self.assertEqual(self.read(), content)


class TurnConfigTests(unittest.TestCase):
    def test_parse_command_posix(self):
        self.assertEqual(parse_command('systemctl --user stop "llm server"', windows=False),
                         ["systemctl", "--user", "stop", "llm server"])
        self.assertEqual(parse_command("  ", windows=False), [])
        self.assertEqual(parse_command(None, windows=False), [])
        with self.assertRaises(ValueError):
            parse_command('stop "unbalanced', windows=False)

    def test_parse_command_windows_keeps_backslashes(self):
        self.assertEqual(parse_command('schtasks /run /tn "LLM server stop"', windows=True),
                         ["schtasks", "/run", "/tn", "LLM server stop"])
        self.assertEqual(parse_command(r'C:\Tools\stop-llm.exe --now', windows=True),
                         [r"C:\Tools\stop-llm.exe", "--now"])

    def test_command_name_hides_arguments(self):
        self.assertEqual(command_name([r"C:\Windows\System32\schtasks.exe", "/run", "/tn", "x"]), "schtasks.exe")
        self.assertEqual(command_name(["/usr/bin/systemctl", "stop", "x"]), "systemctl")
        self.assertEqual(command_name([]), "-")

    def test_parse_turn_url(self):
        self.assertEqual(parse_turn_url(None, "X"), "")
        self.assertEqual(parse_turn_url(" http://127.0.0.1:11450/health ", "X"), "http://127.0.0.1:11450/health")
        with self.assertRaises(ValueError):
            parse_turn_url("ftp://host/health", "X")


if __name__ == "__main__":
    unittest.main()
