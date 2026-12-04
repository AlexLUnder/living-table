"""Living Table image worker for the GPU node: FLUX.2-klein kept "warm" in VRAM, loaded through ai-toolkit.

How it works
  The HTTP process (FastAPI) never imports torch. On the first /generate it starts a child process
  (`server.py --serve <control dir> <load id> [lora.safetensors]`) that loads FLUX and, if a LoRA is
  needed, applies it with ai-toolkit's LoRASpecialNetwork; the child then stays loaded ("warm") and
  renders one job at a time. The child answers only through files written atomically (ready.json,
  then result.json in each job folder) that carry the id chosen by the parent; its stdout is sent to
  stderr, so nothing a library prints can pass for a result.
  A watchdog unloads it (kills the child, freeing all its VRAM) when:
    - it has been idle for FLUX_IDLE_UNLOAD_S seconds;
    - another program takes the shared GPU lock (see below);
    - Ollama has a model in memory (/api/ps) or is starting one (its runner process is running).
  POST /unload unloads it on request (Living Table calls it before loading its large LLM).
  A request that needs a different LoRA from the one loaded restarts the child with that LoRA (at most
  once every FLUX_LORA_SWITCH_MIN_S seconds; sooner -> 503 with Retry-After); a request without a LoRA
  reuses a warm child with the LoRA multiplier at 0.

Requirements (on the GPU node)
  - Python 3.10+, PyTorch with CUDA and an NVIDIA GPU (`nvidia-smi` on PATH);
  - a checkout of ai-toolkit (https://github.com/ostris/ai-toolkit) with its own requirements installed
    in the same Python environment, at FLUX_TOOLKIT_DIR;
  - the packages in requirements.txt (FastAPI, uvicorn, Pydantic, Pillow);
  - the FLUX model in the Hugging Face cache (the child runs with HF_HUB_OFFLINE=1 unless you set
    HF_HUB_OFFLINE=0 yourself, e.g. for the first download).

Run it
  cd flux-worker && FLUX_TOOLKIT_DIR=/path/to/ai-toolkit python server.py
  As a service, run the same command with the variables below (systemd unit with `Environment=` lines
  and `Restart=on-failure`, or a Windows service wrapper / scheduled task at logon). Keep one instance
  per GPU: the warm child is a single process and the GPU lock is per machine.

Environment variables
  FLUX_TOOLKIT_DIR     path of the ai-toolkit checkout (required: model and LoRA are loaded through it;
                       without it /health and /generate answer 503).
  FLUX_MODEL           model id or local folder (default black-forest-labs/FLUX.2-klein-base-4B).
  FLUX_ARCH            ai-toolkit architecture name for FLUX_MODEL (default flux2_klein_4b).
  LORA_DIR             folder of the LoRA files `<name>.safetensors` (default ./loras). `lora_name` only
                       accepts [A-Za-z0-9_.-] and must resolve inside this folder.
  DEFAULT_LORA         LoRA used when a request does not send `lora_name` (default empty = no LoRA).
                       `lora_name: null` or "" always means no LoRA.
  FLUX_LORA_RANK       rank/alpha of the LoRA files (default 32 / same as the rank).
  FLUX_LORA_ALPHA
  FLUX_GPU_LOCK        shared GPU lock file (default `gpu.lock` in a folder of this user only, created with
                       mode 0700: `living-table-gpu-<uid>` in the system temp dir, `living-table-gpu` on
                       Windows). It must be the same path used by every other GPU job on this machine (see
                       the contract below): jobs run by other users need a path they can all write.
  FLUX_LOCK_STALE_S    age in seconds after which a lock written by this worker counts as abandoned
                       (default 900).
  FLUX_LORA_SWITCH_MIN_S  minimum seconds between two LoRA switches of the warm model (default 300;
                       0 = no limit).
  FLUX_IDLE_UNLOAD_S   idle seconds before the warm model is unloaded (default 120).
  FLUX_TIMEOUT_S       seconds allowed for one generation (default 220; then the child is killed, 504).
  FLUX_LOAD_TIMEOUT_S  seconds allowed for loading the model (default 180).
  OLLAMA_URL           Ollama on this machine (default http://127.0.0.1:11434). The worker refuses to
                       render (503) while Ollama has a model in memory and unloads when Ollama loads one.
                       Set it to an empty value on a machine without Ollama.
  FLUX_BIND            listen address (default 127.0.0.1). Use the private-network address of the GPU
                       node when Living Table runs elsewhere; never expose the port to the internet.
  FLUX_PORT            listen port (default 11436).
  FLUX_WORKER_TOKEN    optional shared token: when set, every request except GET /health needs
                       `Authorization: Bearer <token>` (same value in the Living Table .env), and /health
                       without the token only returns {ok, busy}. Without a token on a non-loopback
                       FLUX_BIND the worker prints a prominent warning at startup.
  FLUX_MAX_BODY_MB     largest request body in MB (default 64), checked on Content-Length before the body
                       is read: missing Content-Length -> 411, too large -> 413.

Turns with an LLM server on the same GPU (optional, off by default; see turns.py)
  FLUX_TURN_LLM_HEALTH_URL  health URL of the LLM server (e.g. http://127.0.0.1:11450/health, 200 when ready)
  FLUX_TURN_LLM_SLOTS_URL   slots URL (e.g. http://127.0.0.1:11450/slots, `[{"is_processing": bool}]`).
                       Turns are on only when BOTH are set; then the two commands below are required.
  FLUX_TURN_STOP_CMD   command that stops the LLM server, FLUX_TURN_START_CMD the one that starts it. They
  FLUX_TURN_START_CMD  run without a shell (split like a command line; on Windows typically
                       `schtasks /run /tn "<task>"` for two small dedicated scheduled tasks) and only the
                       program name is logged.
  FLUX_TURN_WAIT_IDLE_S     longest wait for the LLM slot to be free before stopping it (default 180); still
                       busy -> the turn is not started and /generate answers 503 with Retry-After.
  FLUX_TURN_STOP_TIMEOUT_S  after the stop command, longest wait for the health URL to stop answering ok and
                       for the GPU memory in use to drop below 4096 MiB (default 60); else the start
                       command runs again and /generate answers 503.
  FLUX_TURN_START_TIMEOUT_S after a turn, longest wait for the health URL to answer ok again (default 300); if
                       it never does, an ERROR is logged and the start command runs once more.
  FLUX_TURN_MARKER_FILE     optional marker file (absolute path in an existing folder; empty = off). The worker
                       writes it atomically after the stop command succeeds and deletes it once the LLM
                       server is healthy again. If a worker dies without its exit handler (killed, power
                       loss), the next worker finds it at startup: if the process that wrote it is gone, it
                       waits for the shared GPU lock to be free, runs the start command, waits up to
                       FLUX_TURN_START_TIMEOUT_S for the health URL and deletes it. A marker whose writer is
                       still running is left alone, so the folder must be writable only by the worker's user:
                       on POSIX the worker refuses to start (exit code 78) if the folder or the marker
                       belongs to another user or is writable by group or others; on Windows set the
                       folder's permissions by hand (only the worker's user and Administrators may write).
  FLUX_TURN_MIN_LLM_S  after a turn ends and the LLM server is healthy again, no new turn starts for this many
                       seconds (default 600; 0 = off): /generate answers 503 + Retry-After (seconds left) and
                       `X-Turn-Wait: cooldown`.
  FLUX_TURN_MAX_S      a turn ends at most this many seconds after it started, plus the image being rendered
                       then, even if images keep coming (default 600; 0 = no limit); later requests get 503 +
                       Retry-After until the FLUX_TURN_MIN_LLM_S window has passed. With a steady stream of
                       images the LLM server is up about MIN_LLM / (MIN_LLM + MAX + its start time) of the
                       time: longer turns mean fewer restarts but longer gaps for the other LLM users.
  How a turn goes: the first /generate on a cold worker answers 503 + Retry-After at once and prepares the
  turn in the background (wait for the slot, stop the LLM server, wait for the VRAM); retried requests
  then render as usual. FLUX stays warm for FLUX_IDLE_UNLOAD_S so a batch runs in one turn; when it is
  unloaded (idle, /unload, error, watchdog) the LLM server is started again. On exit the worker starts the
  LLM server if it stopped it. Requests to the LLM server from other programs fail or queue during a turn.
  The stop/start commands get only PATH, SYSTEMROOT, WINDIR, COMSPEC, TEMP and TMP from the worker's
  environment (never FLUX_WORKER_TOKEN).
  Other programs that stop the LLM server for their own GPU jobs must use the same stop/start commands
  and hold the shared GPU lock (below) for the whole job, so the worker never restarts the LLM server in
  the middle of their job.

Shared GPU lock contract
  Any program that uses this GPU should, before starting its job, create FLUX_GPU_LOCK atomically
  (exclusive create, e.g. open(path, "x") / O_CREAT|O_EXCL), write a line identifying itself, and delete
  the file when it is done, only if the content is still its own. If the file already exists, the GPU is
  busy: wait or give up. This worker writes `living-table-<pid>-<random>` and deletes only that content;
  /health reports `busy: true` while the file exists, /generate answers 503 if it cannot create it, and the
  watchdog unloads the warm model as soon as the file is held by someone else. A lock this worker left
  behind (`living-table-<pid>-<random>-<start time>`) is removed with a warning when that process no
  longer exists or the lock is older than FLUX_LOCK_STALE_S; a lock left by another program after a
  crash must be removed by hand.

HTTP API
  GET  /health    {ok, busy} (+ warm, lora, model, default_lora and, with turns on, turn = idle | preparing |
                  flux | restoring, with the token or when no token is set);
                  503 if ai-toolkit or DEFAULT_LORA is missing.
  POST /unload    {ok, unloaded}; 409 while a generation is running.
  POST /generate  {prompt, lora_name?, reference_images_base64? (max 3), seed?, width?, height?, steps?,
                  guidance_scale?} -> {ok, elapsed_sec, image_base64 (PNG)}.
                  Limits: width/height multiples of 16 between 256 and 1280, at most 1280x768 pixels,
                  steps 1-32, guidance 0-8, prompt up to 12000 characters, one image per request,
                  reference images as base64 only (up to 40 megapixels each; decompression bombs are
                  refused). Invalid request -> 400; unknown LoRA -> 422; GPU busy, Ollama active, LoRA
                  switched too recently, LLM-server turn being prepared or LLM share after a turn (with
                  Retry-After and X-Turn-Wait = preparing | restoring | cooldown) or output
                  not verifiable -> 503; timeout -> 504; other
                  failures -> 500. Error details go
                  to the worker log only, never to the caller.
"""

import atexit
import base64
import binascii
import io
import json
import logging
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import warnings
from contextlib import asynccontextmanager
from pathlib import Path
from typing import List, Optional
from urllib.error import HTTPError
from urllib.request import urlopen

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from PIL import Image
from pydantic import BaseModel

from validation import (
    MAX_IMAGE_PIXELS,
    ValidationError,
    body_size_status,
    check_image_pixels,
    is_loopback_bind,
    ensure_private_dir,
    lock_owned_by,
    lora_switch_wait,
    make_lock_owner,
    ollama_runner_listed,
    parse_gpu_usage,
    parse_max_body_bytes,
    parse_non_negative_number,
    parse_ollama_url,
    parse_port,
    parse_positive_int,
    parse_positive_number,
    parse_result_message,
    pid_alive,
    plan_lora,
    resolve_lora_path,
    select_lora,
    stale_lock_reason,
    token_matches,
    validate_batch,
    validate_guidance,
    validate_prompt,
    validate_reference_counts,
    validate_resolution,
    validate_seed,
    validate_side,
    validate_steps,
    write_json_atomic,
)
from turns import (
    TurnManager,
    TurnMarker,
    command_name,
    marker_dir_problem,
    parse_command,
    parse_turn_url,
    turn_command_env,
)

logger = logging.getLogger("flux-worker")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

# Pillow: past MAX_IMAGE_PIXELS it warns (DecompressionBombWarning), past twice that it refuses
# (DecompressionBombError); both become a 400 for reference images.
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS

_toolkit_dir = os.environ.get("FLUX_TOOLKIT_DIR", "").strip()
FLUX_TOOLKIT_DIR = os.path.abspath(_toolkit_dir) if _toolkit_dir else ""
FLUX_MODEL = os.environ.get("FLUX_MODEL", "").strip() or "black-forest-labs/FLUX.2-klein-base-4B"
FLUX_ARCH = os.environ.get("FLUX_ARCH", "").strip() or "flux2_klein_4b"
FLUX_LORA_RANK = parse_positive_int(os.environ.get("FLUX_LORA_RANK"), 32)
FLUX_LORA_ALPHA = parse_positive_int(os.environ.get("FLUX_LORA_ALPHA"), FLUX_LORA_RANK)
# Absolute: the child process changes directory to ai-toolkit.
LORA_DIR = os.path.abspath(os.environ.get("LORA_DIR", "").strip() or "./loras")
DEFAULT_LORA = os.environ.get("DEFAULT_LORA", "").strip()
_lock_env = os.environ.get("FLUX_GPU_LOCK", "").strip()
# Default: a folder of this user only (0700 on POSIX), created by main(); never a file in a shared /tmp
# that any local user could create first.
DEFAULT_LOCK_DIR = os.path.join(
    tempfile.gettempdir(), "living-table-gpu" + (f"-{os.getuid()}" if hasattr(os, "getuid") else ""))
FLUX_GPU_LOCK = Path(os.path.abspath(_lock_env or os.path.join(DEFAULT_LOCK_DIR, "gpu.lock")))
LOCK_STALE_SECONDS = parse_positive_number(os.environ.get("FLUX_LOCK_STALE_S"), 900)
LORA_SWITCH_MIN_SECONDS = parse_non_negative_number(os.environ.get("FLUX_LORA_SWITCH_MIN_S"), 300)
IDLE_UNLOAD_SECONDS = parse_positive_number(os.environ.get("FLUX_IDLE_UNLOAD_S"), 120)
TIMEOUT_SECONDS = parse_positive_number(os.environ.get("FLUX_TIMEOUT_S"), 220)
LOAD_TIMEOUT_SECONDS = parse_positive_number(os.environ.get("FLUX_LOAD_TIMEOUT_S"), 180)
OLLAMA_URL = parse_ollama_url(os.environ.get("OLLAMA_URL"), "http://127.0.0.1:11434")
FLUX_WORKER_TOKEN = os.environ.get("FLUX_WORKER_TOKEN", "").strip()
FLUX_BIND = os.environ.get("FLUX_BIND", "").strip() or "127.0.0.1"
FLUX_PORT = parse_port(os.environ.get("FLUX_PORT"), 11436)
FLUX_MAX_BODY_BYTES = parse_max_body_bytes(os.environ.get("FLUX_MAX_BODY_MB"))
# Turns with an LLM server on the same GPU: on only when both URLs are set (checked again in main()).
TURN_HEALTH_URL = parse_turn_url(os.environ.get("FLUX_TURN_LLM_HEALTH_URL"), "FLUX_TURN_LLM_HEALTH_URL")
TURN_SLOTS_URL = parse_turn_url(os.environ.get("FLUX_TURN_LLM_SLOTS_URL"), "FLUX_TURN_LLM_SLOTS_URL")
TURNS_ENABLED = bool(TURN_HEALTH_URL and TURN_SLOTS_URL)
TURN_STOP_CMD = parse_command(os.environ.get("FLUX_TURN_STOP_CMD"))
TURN_START_CMD = parse_command(os.environ.get("FLUX_TURN_START_CMD"))
TURN_WAIT_IDLE_SECONDS = parse_positive_number(os.environ.get("FLUX_TURN_WAIT_IDLE_S"), 180)
TURN_STOP_TIMEOUT_SECONDS = parse_positive_number(os.environ.get("FLUX_TURN_STOP_TIMEOUT_S"), 60)
TURN_START_TIMEOUT_SECONDS = parse_positive_number(os.environ.get("FLUX_TURN_START_TIMEOUT_S"), 300)
TURN_MIN_LLM_SECONDS = parse_non_negative_number(os.environ.get("FLUX_TURN_MIN_LLM_S"), 600)
TURN_MAX_SECONDS = parse_non_negative_number(os.environ.get("FLUX_TURN_MAX_S"), 600)
TURN_COMMAND_TIMEOUT_SECONDS = 60
_turn_marker_env = os.environ.get("FLUX_TURN_MARKER_FILE", "").strip()
TURN_MARKER_FILE = os.path.abspath(_turn_marker_env) if _turn_marker_env else ""

# Before rendering on a cold GPU: refuse if something else is already using it.
GPU_BUSY_MEMORY_MIB = 4096
GPU_BUSY_UTILIZATION = 50

# Child -> parent messages: files written atomically (temp file + rename), never stdout. ready.json in the
# child's private control folder once the model is loaded, result.json in each job's folder; both carry
# the id the parent chose, and a message with another id is ignored.
READY_FILE = "ready.json"
RESULT_FILE = "result.json"
RESULT_POLL_SECONDS = 0.2


class GenerateRequest(BaseModel):
    prompt: str
    lora_name: Optional[str] = None
    reference_images: List[str] = []
    reference_images_base64: List[str] = []
    seed: Optional[int] = None
    width: int = 1280
    height: int = 720
    steps: int = 18
    guidance_scale: float = 3.5
    batch_size: int = 1
    num_images_per_prompt: int = 1


# ---------------- probes ----------------


def ollama_models():
    with urlopen(f"{OLLAMA_URL}/api/ps", timeout=3) as response:
        return json.load(response)["models"]


def ollama_idle():
    """True if Ollama has no model in memory (always True when OLLAMA_URL is empty). Raises if unreachable."""
    if not OLLAMA_URL:
        return True
    return ollama_models() == []


def ollama_runner_present():
    # Ollama starts its runner before /api/ps lists the model: watch the process too.
    if not OLLAMA_URL:
        return False
    try:
        if os.name == "nt":
            command = ["tasklist", "/FI", "IMAGENAME eq llama-server.exe", "/NH"]
        else:
            command = ["ps", "-A", "-o", "args="]
        out = subprocess.check_output(command, text=True, timeout=5)
        return ollama_runner_listed(out.splitlines())
    except (OSError, subprocess.SubprocessError):
        return False


def gpu_usage():
    return parse_gpu_usage(subprocess.check_output(
        ["nvidia-smi", "--query-gpu=memory.used,utilization.gpu", "--format=csv,noheader,nounits"],
        text=True, timeout=5,
    ))


def llm_server_up():
    """True if the LLM server health URL answers 200 (and status "ok" when it sends one)."""
    try:
        with urlopen(TURN_HEALTH_URL, timeout=3) as response:
            try:
                body = json.load(response)
            except ValueError:
                return True
            status = body.get("status") if isinstance(body, dict) else None
            return not isinstance(status, str) or status.lower() == "ok"
    except (OSError, HTTPError, ValueError):
        return False


def llm_slot_busy():
    """True if a slot of the LLM server is processing a request; unreadable -> True (never stop it blind)."""
    try:
        with urlopen(TURN_SLOTS_URL, timeout=3) as response:
            slots = json.load(response)
        return not isinstance(slots, list) or any(
            isinstance(slot, dict) and slot.get("is_processing") is True for slot in slots)
    except (OSError, HTTPError, ValueError):
        logger.warning("[turn] could not read the LLM server slots: treating it as busy")
        return True


def run_turn_command(argv):
    """Runs an operator command (no shell, no request data, minimal environment without the token); True if
    it exits with 0. Logs only its name."""
    name = command_name(argv)
    try:
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, timeout=TURN_COMMAND_TIMEOUT_SECONDS, check=False,
                                env=turn_command_env(os.environ))
    except (OSError, subprocess.SubprocessError) as exc:
        logger.error("[turn] could not run %s: %s", name, type(exc).__name__)
        return False
    if result.returncode != 0:
        logger.error("[turn] %s exited with code %d", name, result.returncode)
        return False
    logger.info("[turn] ran %s", name)
    return True


# ---------------- child process: keeps the model in VRAM ----------------


def load_model(lora_path):
    model_ref = os.path.abspath(FLUX_MODEL) if os.path.exists(FLUX_MODEL) else FLUX_MODEL
    sys.path.insert(0, FLUX_TOOLKIT_DIR)
    os.chdir(FLUX_TOOLKIT_DIR)
    import torch

    from toolkit.config_modules import ModelConfig, NetworkConfig
    from toolkit.lora_special import LoRASpecialNetwork
    from toolkit.util.get_model import get_model_class

    config = ModelConfig(name_or_path=model_ref, arch=FLUX_ARCH,
                         quantize=False, quantize_te=False, low_vram=True, dtype="bf16")
    model_class = get_model_class(config)
    model = model_class(device="cuda", model_config=config, dtype="bf16",
                        noise_scheduler=model_class.get_train_scheduler())
    model.load_model()
    if not lora_path:
        return model
    lora_config = NetworkConfig(type="lora", linear=FLUX_LORA_RANK, linear_alpha=FLUX_LORA_ALPHA)
    kwargs = {}
    if hasattr(model, "target_lora_modules"):
        kwargs["target_lin_modules"] = model.target_lora_modules
    transformer = model.get_model_to_train()
    network = LoRASpecialNetwork(
        text_encoder=model.text_encoder, unet=transformer,
        lora_dim=FLUX_LORA_RANK, multiplier=1.0, alpha=FLUX_LORA_ALPHA, train_unet=True, train_text_encoder=False,
        is_flux=config.is_flux, network_config=lora_config, network_type="lora",
        transformer_only=lora_config.transformer_only, is_transformer=model.is_transformer,
        base_model=model, **kwargs,
    )
    network.force_to(model.device_torch, dtype=torch.float32)
    model.network = network
    network._update_torch_multiplier()
    network.apply_to(model.text_encoder, transformer, False, True)
    network.can_merge_in = False
    network.eval()
    network.load_weights(lora_path)
    return model


def serve_child(control_dir, load_id, lora_path):
    # Results never travel on stdout: whatever torch or ai-toolkit print goes to stderr (the parent
    # also gives the child its stderr as stdout). Done before importing torch.
    try:
        sys.stdout.flush()
        os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    except (AttributeError, OSError, ValueError):
        pass
    sys.stdout = sys.stderr
    import torch

    with torch.no_grad():
        model = load_model(lora_path)
        from toolkit.config_modules import GenerateImageConfig
        write_json_atomic(os.path.join(control_dir, READY_FILE), {"id": load_id, "ready": True, "ok": True})
        for line in sys.stdin:
            try:
                request = json.loads(line)
                job_id, directory = request["id"], Path(request["dir"])
            except (ValueError, KeyError, TypeError):
                logger.error("unreadable job request from the parent")
                continue
            try:
                job = json.loads((directory / "job.json").read_text(encoding="utf-8"))
                refs = {f"ctrl_img_{index}": str(directory / name)
                        for index, name in enumerate(job["references"], start=1)}
                config = GenerateImageConfig(
                    prompt=job["prompt"], width=job["width"], height=job["height"],
                    num_inference_steps=job["steps"], guidance_scale=job["guidance_scale"],
                    seed=job["seed"], network_multiplier=1.0 if job["use_lora"] else 0.0,
                    output_path=str(directory / "output.png"), **refs,
                )
                model.generate_images([config], sampler="flowmatch")
                result = {"id": job_id, "ok": True}
            except Exception as exc:  # report and keep serving
                logger.exception("render failed")
                result = {"id": job_id, "ok": False, "error": str(exc)[:300]}
            try:
                write_json_atomic(str(directory / RESULT_FILE), result)
            except OSError:
                logger.exception("could not write the result of a job")


# ---------------- parent: HTTP API, lock, warm-model lifecycle ----------------


def _child_stdout():
    try:
        return sys.stderr.fileno()
    except (AttributeError, OSError, ValueError):  # no console (e.g. a Windows service)
        return subprocess.DEVNULL


class WarmRenderer:
    def __init__(self):
        self.child = None
        self.control_dir = None
        self.loaded_lora = None
        self.last_lora_switch = None
        self.guard = threading.RLock()
        self.rendering = False
        self.last_used = 0.0
        self.unload_reason = None

    def warm(self):
        return self.child is not None and self.child.poll() is None

    def _wait_message(self, path, expected_id, on_tick):
        """Waits for the child's message for expected_id in `path` (written atomically by the child).

        Polls the file; once a second calls on_tick() (timeouts, Ollama), which may raise. A file
        with another id is ignored; RuntimeError if the child exits without answering.
        """
        last_tick = time.monotonic()
        while True:
            try:
                message = parse_result_message(path.read_text(encoding="utf-8"), expected_id)
            except FileNotFoundError:
                message = None
            if message is not None:
                return message
            if self.child is None or self.child.poll() is not None:
                raise RuntimeError("FLUX process exited")
            time.sleep(RESULT_POLL_SECONDS)
            if time.monotonic() - last_tick >= 1:
                last_tick = time.monotonic()
                on_tick()

    def _start(self, lora_name):
        lora_path = resolve_lora_path(lora_name, LORA_DIR) if lora_name else None
        env = dict(os.environ, PYTHONIOENCODING="utf-8")
        env.setdefault("HF_HUB_OFFLINE", "1")
        env.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
        env.pop("FLUX_WORKER_TOKEN", None)
        # Private folder (0700) where this child reports that the model is loaded.
        self.control_dir = tempfile.mkdtemp(prefix="flux-worker-child-")
        load_id = secrets.token_hex(8)
        command = [sys.executable, "-u", str(Path(__file__).resolve()), "--serve", self.control_dir, load_id]
        if lora_path:
            command.append(lora_path)
        # The child's stdout goes to our stderr: it is only a log, never a result channel.
        self.child = subprocess.Popen(
            command, env=env, stdin=subprocess.PIPE, stdout=_child_stdout(), stderr=None,
            text=True, encoding="utf-8",
        )
        started = time.monotonic()

        def check():
            if time.monotonic() - started > LOAD_TIMEOUT_SECONDS:
                raise RuntimeError("FLUX load timed out")
            if not ollama_idle():
                raise HTTPException(status_code=503, detail="Ollama has a model loaded")

        try:
            message = self._wait_message(Path(self.control_dir) / READY_FILE, load_id, check)
            if not message.get("ready"):
                raise RuntimeError("FLUX process failed while loading: %s" % message.get("error"))
            self.loaded_lora = lora_name
            logger.info("FLUX loaded in %.1f s (LoRA: %s)", time.monotonic() - started, lora_name or "none")
        except BaseException:
            self.unload("load failed or Ollama became active")
            raise

    def unload(self, reason, end_turn=True):
        """Kills the warm child. With turns on, also ends the turn (the LLM server starts again) unless
        end_turn is False (LoRA switch: FLUX is reloaded at once)."""
        with self.guard:
            child, self.child = self.child, None
            control_dir, self.control_dir = self.control_dir, None
            self.loaded_lora = None
            unloaded = False
            if child is not None and child.poll() is None:
                child.kill()
                child.wait()
                self.unload_reason = reason
                logger.info("FLUX unloaded from VRAM: %s", reason)
                unloaded = True
            if control_dir:
                shutil.rmtree(control_dir, ignore_errors=True)
        if end_turn and turns is not None:
            turns.end_turn(reason)
        return unloaded

    def render(self, directory, job, requested_lora, deadline):
        with self.guard:
            self.rendering = True
            try:
                lora_to_load, restart, use_lora = plan_lora(
                    self.warm(), self.loaded_lora, requested_lora, DEFAULT_LORA)
                if restart:
                    wait = lora_switch_wait(True, self.last_lora_switch, time.monotonic(), LORA_SWITCH_MIN_SECONDS)
                    if wait:
                        # Alternating LoRAs would reload the model on every image: serve the loaded one for a while.
                        raise HTTPException(status_code=503, detail="image model busy, retry later",
                                            headers={"Retry-After": str(wait)})
                    self.last_lora_switch = time.monotonic()
                    self.unload("a different LoRA was requested", end_turn=False)
                if not self.warm():
                    self._start(lora_to_load)
                job_id = secrets.token_hex(8)
                (directory / "job.json").write_text(
                    json.dumps(dict(job, use_lora=use_lora, job_id=job_id)), encoding="utf-8")

                def check():
                    if time.monotonic() >= deadline:
                        self.unload("timeout")
                        raise HTTPException(status_code=504, detail="generation timed out")
                    if not ollama_idle():
                        self.unload("Ollama loaded a model during generation")
                        raise HTTPException(status_code=503, detail="Ollama loaded a model")

                try:
                    self.child.stdin.write(json.dumps({"id": job_id, "dir": str(directory)}) + "\n")
                    self.child.stdin.flush()
                    message = self._wait_message(directory / RESULT_FILE, job_id, check)
                except HTTPException:
                    raise
                except BaseException:
                    # The child may still be rendering: never leave it running with a result nobody reads.
                    self.unload("generation interrupted")
                    raise
                if not message.get("ok"):
                    self.unload("generation error")
                    raise RuntimeError(message.get("error", "FLUX generation failed"))
            finally:
                self.rendering = False
                self.last_used = time.monotonic()

    def unload_reason_now(self):
        if time.monotonic() - self.last_used > IDLE_UNLOAD_SECONDS:
            return "idle for %d s" % IDLE_UNLOAD_SECONDS
        if FLUX_GPU_LOCK.exists() and not lock_is_ours():
            return "the GPU lock was taken by another job"
        try:
            if not ollama_idle():
                return "Ollama loaded a model"
        except (OSError, ValueError, KeyError):
            pass
        if ollama_runner_present():
            return "Ollama is loading a model"
        return None

    def watchdog(self):
        while True:
            time.sleep(1)
            if turns is not None:
                turns.tick(self.warm() or self.rendering)
            if not self.warm() or self.rendering:
                continue
            reason = self.unload_reason_now()
            if reason and self.guard.acquire(blocking=False):
                try:
                    if not self.rendering:
                        self.unload(reason)
                finally:
                    self.guard.release()


def read_lock():
    try:
        return FLUX_GPU_LOCK.read_text(encoding="utf-8")
    except OSError:
        return None


def lock_is_ours():
    return lock_owned_by(read_lock(), os.getpid())


def release_lock(owner):
    try:
        if FLUX_GPU_LOCK.is_file() and read_lock() == owner:
            FLUX_GPU_LOCK.unlink()
    except OSError:
        logger.exception("could not remove the GPU lock %s", FLUX_GPU_LOCK)


# Serializes "remove an abandoned lock, then create ours" between the requests of this process, so one
# request can never delete the lock another one has just created.
_lock_take_guard = threading.Lock()


def remove_stale_lock():
    """Removes the GPU lock if this worker wrote it and its owner is gone or it is too old; True if removed."""
    content = read_lock()
    reason = stale_lock_reason(content, time.time(), LOCK_STALE_SECONDS, pid_alive)
    if reason is None:
        return False
    try:
        if read_lock() != content:  # changed meanwhile: it belongs to someone else now
            return False
        FLUX_GPU_LOCK.unlink()
    except OSError:
        logger.exception("could not remove the abandoned GPU lock %s", FLUX_GPU_LOCK)
        return False
    logger.warning("removed an abandoned GPU lock %s (%s): %r", FLUX_GPU_LOCK, reason, content)
    return True


def take_lock(owner):
    """Creates the GPU lock (exclusive create) with `owner`; if an abandoned one is in the way, removes it
    and tries once more. False if the GPU is busy or the lock cannot be created."""
    with _lock_take_guard:
        for attempt in range(2):
            try:
                with FLUX_GPU_LOCK.open("x", encoding="utf-8") as lock:
                    lock.write(owner)
                return True
            except FileExistsError:
                if attempt or not remove_stale_lock():
                    return False
            except OSError:
                logger.exception("could not create the GPU lock %s", FLUX_GPU_LOCK)
                return False
        return False


renderer = WarmRenderer()


def _gpu_memory_mib():
    return gpu_usage()[0]


def _gpu_lock_free():
    """True if nobody holds the shared GPU lock (an abandoned lock of this worker is removed first)."""
    with _lock_take_guard:
        return read_lock() is None or (remove_stale_lock() and read_lock() is None)


turns = TurnManager(
    llm_up=llm_server_up, slot_busy=llm_slot_busy, gpu_memory_mib=_gpu_memory_mib,
    run_stop=lambda: run_turn_command(TURN_STOP_CMD), run_start=lambda: run_turn_command(TURN_START_CMD),
    unload_flux=lambda: renderer.unload("the LLM server takes the GPU back", end_turn=False),
    clock=time.monotonic, sleep=time.sleep, log=logger,
    wait_idle_s=TURN_WAIT_IDLE_SECONDS, stop_timeout_s=TURN_STOP_TIMEOUT_SECONDS,
    start_timeout_s=TURN_START_TIMEOUT_SECONDS, idle_s=IDLE_UNLOAD_SECONDS, cold_mib=GPU_BUSY_MEMORY_MIB,
    marker=TurnMarker(TURN_MARKER_FILE, os.getpid(), pid_alive, time.time, log=logger) if TURN_MARKER_FILE else None,
    min_llm_s=TURN_MIN_LLM_SECONDS, max_turn_s=TURN_MAX_SECONDS,
) if TURNS_ENABLED else None


@asynccontextmanager
async def lifespan(_app):
    threading.Thread(target=renderer.watchdog, daemon=True).start()
    if turns is not None:
        # A marker left by a worker that died during a turn: the LLM server may still be stopped.
        turns.recover_abandoned_turn(os.getpid(), pid_alive, _gpu_lock_free)
    try:
        yield
    finally:
        # Never leave the LLM server stopped when the worker exits.
        if turns is not None:
            turns.shutdown()


app = FastAPI(title="FLUX.2-klein worker (warm)", docs_url=None, redoc_url=None, openapi_url=None,
              lifespan=lifespan)


@app.middleware("http")
async def limit_body_size(request: Request, call_next):
    # Before the body is read: Content-Length required and within FLUX_MAX_BODY_MB.
    # /unload never reads a body, so a bare `curl -X POST .../unload` works.
    if request.url.path != "/unload":
        status = body_size_status(request.method, request.headers.get("content-length"), FLUX_MAX_BODY_BYTES)
        if status is not None:
            detail = {411: "length required", 413: "request too large"}.get(status, "invalid request")
            return JSONResponse(status_code=status, content={"detail": detail})
    return await call_next(request)


@app.middleware("http")
async def require_token(request: Request, call_next):
    # With FLUX_WORKER_TOKEN set: token required on everything except GET /health.
    if FLUX_WORKER_TOKEN and not (request.method == "GET" and request.url.path == "/health"):
        if not token_matches(request.headers.get("authorization"), FLUX_WORKER_TOKEN):
            return JSONResponse(status_code=401, content={"detail": "unauthorized"})
    return await call_next(request)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, _exc: RequestValidationError):
    return JSONResponse(status_code=400, content={"detail": "invalid request"})


def toolkit_ready():
    return bool(FLUX_TOOLKIT_DIR) and (Path(FLUX_TOOLKIT_DIR) / "toolkit" / "config_modules.py").is_file()


def assets_ready():
    if not toolkit_ready():
        return False
    if not DEFAULT_LORA:
        return True
    try:
        return os.path.isfile(resolve_lora_path(DEFAULT_LORA, LORA_DIR))
    except ValidationError:
        return False


def _validate_request(req: GenerateRequest) -> None:
    validate_prompt(req.prompt)
    validate_side(req.width, "width")
    validate_side(req.height, "height")
    validate_resolution(req.width, req.height)
    validate_steps(req.steps)
    validate_guidance(req.guidance_scale)
    validate_seed(req.seed)
    validate_batch(req.batch_size)
    validate_batch(req.num_images_per_prompt)
    validate_reference_counts(req.reference_images_base64 or [], req.reference_images or [])


def _decode_reference(encoded: str) -> Image.Image:
    """Decode one base64 reference image; ValidationError if invalid or too large (including bombs)."""
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise ValidationError("invalid reference image") from None
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as img:
                check_image_pixels(img.width, img.height)
                img.load()
                return img.convert("RGB")
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ValidationError("reference image too large") from None
    except ValidationError:
        raise
    except Exception:
        raise ValidationError("invalid reference image") from None


@app.get("/health")
def health(request: Request):
    if not assets_ready():
        raise HTTPException(status_code=503, detail="worker not ready")
    status = {"ok": True, "busy": FLUX_GPU_LOCK.exists()}
    # With a token configured, the rest only for callers that present it.
    if not token_matches(request.headers.get("authorization"), FLUX_WORKER_TOKEN):
        return status
    details = {**status, "warm": renderer.warm(), "lora": renderer.loaded_lora,
               "model": FLUX_MODEL, "default_lora": DEFAULT_LORA}
    if turns is not None:
        details["turn"] = turns.state
    return details


@app.post("/unload")
def unload():
    if renderer.rendering:
        raise HTTPException(status_code=409, detail="generation in progress")
    if not renderer.guard.acquire(timeout=2):
        raise HTTPException(status_code=409, detail="generation in progress")
    try:
        return {"ok": True, "unloaded": renderer.unload("/unload request")}
    finally:
        renderer.guard.release()


@app.post("/generate")
def generate(req: GenerateRequest):
    try:
        _validate_request(req)
        requested_lora = select_lora("lora_name" in req.model_fields_set, req.lora_name, DEFAULT_LORA)
        lora_path = resolve_lora_path(requested_lora, LORA_DIR) if requested_lora else None
        # Decoded before taking the GPU: an oversized image is a 400, not a 500.
        references = [_decode_reference(item) for item in req.reference_images_base64 or []]
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    if lora_path and not os.path.isfile(lora_path):
        raise HTTPException(status_code=422, detail="LoRA not available")
    if not assets_ready():
        raise HTTPException(status_code=503, detail="worker not ready")

    # Turns: while the LLM server is being stopped (or restarted), or has its guaranteed share after a
    # turn, answer 503 + Retry-After at once; the turn is prepared in the background and the retried
    # request renders.
    if turns is not None:
        retry_after, wait_reason = turns.acquire_reason()
        if retry_after is not None:
            raise HTTPException(status_code=503, detail="LLM server turn in progress, retry later",
                                headers={"Retry-After": str(retry_after), "X-Turn-Wait": wait_reason})

    owner = make_lock_owner(os.getpid(), secrets.token_hex(8), time.time())
    if not take_lock(owner):
        if turns is not None:
            turns.release()
        raise HTTPException(status_code=503, detail="GPU busy")

    try:
        if not ollama_idle():
            raise HTTPException(status_code=503, detail="Ollama has a model loaded")
        if not renderer.warm():
            memory, utilization = gpu_usage()
            if memory >= GPU_BUSY_MEMORY_MIB or utilization > GPU_BUSY_UTILIZATION:
                raise HTTPException(status_code=503, detail="GPU busy")

        started = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="flux-worker-") as temp:
            directory = Path(temp)
            names = []
            for index, reference in enumerate(references, start=1):
                name = f"reference_{index}.png"
                reference.save(directory / name, format="PNG")
                names.append(name)
            job = {
                "prompt": req.prompt, "width": req.width, "height": req.height, "steps": req.steps,
                "guidance_scale": req.guidance_scale,
                "seed": req.seed if req.seed is not None else secrets.randbelow(2**31),
                "references": names,
            }
            renderer.render(directory, job, requested_lora, started + TIMEOUT_SECONDS)

            image_path = directory / "output.png"
            with Image.open(image_path) as image:
                if image.format != "PNG" or image.size != (req.width, req.height):
                    raise RuntimeError("FLUX output is not the requested PNG")
                image.verify()
            return {
                "ok": True,
                "elapsed_sec": round(time.monotonic() - started, 2),
                "image_base64": base64.b64encode(image_path.read_bytes()).decode("ascii"),
            }
    except HTTPException:
        raise
    except (OSError, KeyError, ValueError, subprocess.SubprocessError):
        logger.exception("FLUX preflight or output check failed")
        raise HTTPException(status_code=503, detail="GPU or output could not be verified") from None
    except Exception:
        logger.exception("FLUX generation failed")
        raise HTTPException(status_code=500, detail="generation failed") from None
    finally:
        release_lock(owner)
        if turns is not None:
            turns.release()


def main():
    if len(sys.argv) >= 4 and sys.argv[1] == "--serve":
        serve_child(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else None)
        return

    import uvicorn

    if not _lock_env:
        try:
            ensure_private_dir(DEFAULT_LOCK_DIR)
        except (OSError, ValueError) as exc:  # e.g. another user created the folder first
            raise SystemExit("cannot use the default GPU lock folder (%s): set FLUX_GPU_LOCK" % exc) from None
    if DEFAULT_LORA:
        resolve_lora_path(DEFAULT_LORA, LORA_DIR)  # invalid name: stop at startup, not on the first request
    if not toolkit_ready():
        logger.error("FLUX_TOOLKIT_DIR is not set or is not an ai-toolkit checkout: /health and /generate answer 503")
    if bool(TURN_HEALTH_URL) != bool(TURN_SLOTS_URL):
        logger.warning("turns are off: set both FLUX_TURN_LLM_HEALTH_URL and FLUX_TURN_LLM_SLOTS_URL to enable them")
    if TURNS_ENABLED:
        if not TURN_STOP_CMD or not TURN_START_CMD:
            raise SystemExit("turns are on: set FLUX_TURN_STOP_CMD and FLUX_TURN_START_CMD")
        logger.info("turns with the LLM server on: health %s, stop with %s, start with %s, "
                    "turns of at most %s s, then at least %s s for the LLM server",
                    TURN_HEALTH_URL, command_name(TURN_STOP_CMD), command_name(TURN_START_CMD),
                    "%g" % TURN_MAX_SECONDS if TURN_MAX_SECONDS else "unlimited", "%g" % TURN_MIN_LLM_SECONDS)
        atexit.register(turns.shutdown)  # also when uvicorn stops without running the lifespan end
        if TURN_MARKER_FILE:
            if not os.path.isdir(os.path.dirname(TURN_MARKER_FILE)):
                raise SystemExit("FLUX_TURN_MARKER_FILE: the folder %s does not exist" % os.path.dirname(TURN_MARKER_FILE))
            if os.name == "nt":
                logger.warning("FLUX_TURN_MARKER_FILE: make sure only this worker's user and Administrators can "
                               "write the folder %s (permissions are not checked on Windows)",
                               os.path.dirname(TURN_MARKER_FILE))
            else:
                problem = marker_dir_problem(TURN_MARKER_FILE)
                if problem:
                    logger.error("FLUX_TURN_MARKER_FILE: %s. Use a folder only this user can write (e.g. chmod "
                                 "700), never a shared folder such as /tmp", problem)
                    raise SystemExit(78)  # EX_CONFIG
            logger.info("turn marker file %s", TURN_MARKER_FILE)
    logger.info("model %s (%s), LoRA dir %s, default LoRA %s, GPU lock %s, Ollama check %s",
                FLUX_MODEL, FLUX_ARCH, LORA_DIR, DEFAULT_LORA or "none", FLUX_GPU_LOCK, OLLAMA_URL or "off")
    if not FLUX_WORKER_TOKEN and not is_loopback_bind(FLUX_BIND):
        banner = "!" * 78
        logger.warning(
            "\n%s\n!! WARNING: FLUX_WORKER_TOKEN is not set and the worker listens on %s.\n"
            "!! Anyone who can reach port %d can use this GPU. Set FLUX_WORKER_TOKEN (same value in\n"
            "!! the Living Table .env) and bind FLUX_BIND to your private network address.\n%s",
            banner,
            FLUX_BIND,
            FLUX_PORT,
            banner,
        )
    uvicorn.run(app, host=FLUX_BIND, port=FLUX_PORT)


if __name__ == "__main__":
    main()
