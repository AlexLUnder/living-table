"""Controlli puri del worker FLUX (A12): solo libreria standard, niente torch.

Usati da server.py e dai test (python3 -m unittest discover -s flux-worker). Oltre alle richieste
contiene le regole del worker "warm" che si possono provare senza GPU: lettura delle variabili
d'ambiente, proprietario del lock GPU condiviso, scelta del LoRA, riconoscimento del runner di Ollama.
"""

import hmac
import ipaddress
import json
import math
import os
import re
import stat
import tempfile
from typing import Optional

MAX_SIDE = 1280
MIN_SIDE = 256
SIDE_MULTIPLE = 16
# Area massima di un'immagine generata (1280x768): oltre, la VRAM del nodo GPU non basta.
MAX_RENDER_PIXELS = 1280 * 768
MAX_STEPS = 32
MAX_SEED = 2**31 - 1
# Il worker passa i riferimenti ad ai-toolkit come ctrl_img_1..ctrl_img_3.
MAX_REFERENCE_IMAGES = 3
MAX_REFERENCE_IMAGE_B64_CHARS = 12 * 1024 * 1024
# Come il worker in produzione; il server Living Table accorcia i prompt a questo limite
# (FLUX_MAX_PROMPT_CHARS in server/ai/visualAdapter.ts).
MAX_PROMPT_CHARS = 12000
MAX_GUIDANCE = 8.0
# Immagini di riferimento decodificate con Pillow: oltre questo numero di pixel -> 400 (B4).
MAX_IMAGE_PIXELS = 40_000_000
DEFAULT_MAX_BODY_MB = 64

_LORA_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,128}$")


class ValidationError(ValueError):
    """Richiesta non valida: il messaggio è generico e si può restituire al client."""


def token_matches(authorization: Optional[str], expected: str) -> bool:
    """True se l'intestazione Authorization è `Bearer <expected>` (confronto a tempo costante)."""
    if not expected:
        return True
    if not authorization or not authorization.startswith("Bearer "):
        return False
    supplied = authorization[len("Bearer "):].strip()
    return hmac.compare_digest(supplied.encode("utf-8"), expected.encode("utf-8"))


def _inside(base_dir: str, candidate: str) -> bool:
    base = os.path.realpath(base_dir)
    target = os.path.realpath(candidate)
    return os.path.commonpath([base, target]) == base and target != base


def resolve_lora_path(lora_name: str, lora_dir: str) -> str:
    """Percorso del file LoRA dentro lora_dir; ValidationError se il nome non è ammesso o esce dalla cartella."""
    if not isinstance(lora_name, str) or not _LORA_NAME_RE.match(lora_name):
        raise ValidationError("invalid lora_name")
    candidate = os.path.join(lora_dir, f"{lora_name}.safetensors")
    if not _inside(lora_dir, candidate):
        raise ValidationError("invalid lora_name")
    return os.path.realpath(candidate)


def validate_side(value: int, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValidationError(f"invalid {name}")
    if value < MIN_SIDE or value > MAX_SIDE or value % SIDE_MULTIPLE != 0:
        raise ValidationError(f"invalid {name}")
    return value


def validate_resolution(width: int, height: int) -> None:
    """Lati già validati con validate_side: l'area non deve superare MAX_RENDER_PIXELS."""
    if width * height > MAX_RENDER_PIXELS:
        raise ValidationError("resolution too large")


def validate_seed(value: Optional[int]) -> Optional[int]:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= MAX_SEED:
        raise ValidationError("invalid seed")
    return value


def validate_steps(value: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 1 or value > MAX_STEPS:
        raise ValidationError("invalid steps")
    return value


def validate_batch(value: int) -> int:
    if isinstance(value, bool) or value != 1:
        raise ValidationError("invalid batch size")
    return value


def validate_guidance(value: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= MAX_GUIDANCE:
        raise ValidationError("invalid guidance_scale")
    return float(value)


def validate_prompt(value: str) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_PROMPT_CHARS:
        raise ValidationError("invalid prompt")
    return value


def validate_reference_counts(base64_items: list, path_items: list) -> None:
    """Riferimenti solo come base64 (al massimo MAX_REFERENCE_IMAGES): il worker non apre file indicati dal client."""
    if path_items:
        raise ValidationError("reference image paths are not supported")
    if len(base64_items) > MAX_REFERENCE_IMAGES:
        raise ValidationError("too many reference images")
    for item in base64_items:
        if not isinstance(item, str) or len(item) > MAX_REFERENCE_IMAGE_B64_CHARS:
            raise ValidationError("invalid reference image")


def parse_max_body_bytes(raw: Optional[str], default_mb: float = DEFAULT_MAX_BODY_MB) -> int:
    """FLUX_MAX_BODY_MB in byte; valori vuoti, non numerici o non positivi -> predefinito."""
    try:
        mb = float((raw or "").strip())
    except ValueError:
        mb = 0
    if not mb > 0 or mb != mb or mb == float("inf"):
        mb = default_mb
    return int(mb * 1024 * 1024)


def body_size_status(method: str, content_length: Optional[str], max_bytes: int) -> Optional[int]:
    """Controllo del corpo prima di leggerlo: None se va bene, altrimenti il codice HTTP di rifiuto.

    Metodi con corpo (POST, PUT, PATCH): Content-Length obbligatorio (411 se manca, anche con
    Transfer-Encoding chunked), 400 se non è un intero, 413 se supera max_bytes.
    """
    if method.upper() not in ("POST", "PUT", "PATCH"):
        return None
    if content_length is None or not content_length.strip():
        return 411
    value = content_length.strip()
    if not (value.isascii() and value.isdigit()):
        return 400
    if int(value) > max_bytes:
        return 413
    return None


def check_image_pixels(width: int, height: int, max_pixels: int = MAX_IMAGE_PIXELS) -> None:
    """ValidationError se l'immagine supera max_pixels (letto dall'intestazione, prima di decodificarla)."""
    if width <= 0 or height <= 0 or width * height > max_pixels:
        raise ValidationError("reference image too large")


def is_loopback_bind(address: str) -> bool:
    """True se l'indirizzo di ascolto accetta solo connessioni dalla stessa macchina."""
    value = (address or "").strip().strip("[]").lower()
    if value == "localhost":
        return True
    try:
        return ipaddress.ip_address(value).is_loopback
    except ValueError:
        return False


# ---------------- environment ----------------


def parse_positive_number(raw: Optional[str], default: float) -> float:
    """Durata o quantità da una variabile d'ambiente; vuota, non numerica o non positiva -> default."""
    try:
        value = float((raw or "").strip())
    except ValueError:
        return default
    if not value > 0 or value == float("inf"):
        return default
    return value


def parse_positive_int(raw: Optional[str], default: int) -> int:
    value = (raw or "").strip()
    if value.isascii() and value.isdigit() and int(value) > 0:
        return int(value)
    return default


def parse_port(raw: Optional[str], default: int) -> int:
    port = parse_positive_int(raw, default)
    return port if port <= 65535 else default


def parse_ollama_url(raw: Optional[str], default: str) -> str:
    """OLLAMA_URL: assente -> default; vuota -> "" (controllo di Ollama disattivato); solo http(s)."""
    if raw is None:
        raw = default
    value = raw.strip().rstrip("/")
    if not value:
        return ""
    if not (value.startswith("http://") or value.startswith("https://")):
        raise ValueError("OLLAMA_URL must start with http:// or https://")
    return value


def parse_non_negative_number(raw: Optional[str], default: float) -> float:
    """Come parse_positive_number, ma 0 è ammesso (per esempio per disattivare un limite)."""
    if (raw or "").strip() in ("0", "0.0"):
        return 0.0
    return parse_positive_number(raw, default)


# ---------------- shared GPU lock ----------------

LOCK_OWNER_PREFIX = "living-table"
# `living-table-<pid>-<nonce>-<inizio, secondi Unix>`; le versioni precedenti non avevano l'inizio.
_LOCK_OWNER_RE = re.compile(rf"^{LOCK_OWNER_PREFIX}-(\d+)-([0-9a-f]+)(?:-(\d+))?$")


def make_lock_owner(pid: int, nonce: str, started: float) -> str:
    """Contenuto del lock GPU scritto da questo worker: `living-table-<pid>-<nonce>-<inizio>`."""
    return f"{LOCK_OWNER_PREFIX}-{pid}-{nonce}-{int(started)}"


def lock_owned_by(content: Optional[str], pid: int) -> bool:
    """True se il lock è stato preso dal processo `pid` di questo worker (e non da un altro lavoro GPU)."""
    return isinstance(content, str) and content.startswith(f"{LOCK_OWNER_PREFIX}-{pid}-")


def parse_lock_owner(content: Optional[str]):
    """(pid, inizio o None) da un lock scritto da questo worker; None per i lock di altri programmi."""
    if not isinstance(content, str):
        return None
    match = _LOCK_OWNER_RE.match(content.strip())
    if not match:
        return None
    started = int(match.group(3)) if match.group(3) is not None else None
    return int(match.group(1)), started


def stale_lock_reason(content: Optional[str], now: float, max_age: float, is_alive) -> Optional[str]:
    """Perché il lock GPU è abbandonato (None se va rispettato).

    Si toccano solo i lock scritti da questo worker: quelli di altri programmi (addestramenti che
    durano ore) restano finché il loro proprietario non li cancella. Un lock nostro è abbandonato se il
    processo che l'ha preso non esiste più (`is_alive(pid)` falso) oppure se è più vecchio di max_age
    secondi (pid riutilizzato da un altro processo). Un lock con l'inizio nel futuro ha età 0.
    """
    owner = parse_lock_owner(content)
    if owner is None:
        return None
    pid, started = owner
    if not is_alive(pid):
        return "owner process %d is gone" % pid
    if started is not None and now - started > max_age:
        return "older than %d s" % max_age
    return None


def pid_alive(pid: int) -> bool:
    """True se il processo esiste su questa macchina; nel dubbio True (un lock non si toglie per errore)."""
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 0:
        return True
    if os.name == "nt":
        return _windows_pid_alive(pid)
    try:
        os.kill(pid, 0)  # segnale 0: controlla soltanto che il processo esista
    except ProcessLookupError:
        return False
    except OSError:  # PermissionError: esiste, ma è di un altro utente
        return True
    return True


def _windows_pid_alive(pid: int) -> bool:
    # Su Windows os.kill(pid, 0) termina il processo: si usa OpenProcess.
    try:
        import ctypes
        from ctypes import wintypes

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        kernel32.GetExitCodeProcess.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD))
        kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
        process_query_limited_information = 0x1000
        error_invalid_parameter = 87
        still_active = 259
        handle = kernel32.OpenProcess(process_query_limited_information, False, pid)
        if not handle:
            return ctypes.get_last_error() != error_invalid_parameter
        try:
            code = wintypes.DWORD()
            if not kernel32.GetExitCodeProcess(handle, ctypes.byref(code)):
                return True
            return code.value == still_active
        finally:
            kernel32.CloseHandle(handle)
    except Exception:
        return True


def ensure_private_dir(path: str) -> str:
    """Crea (se manca) una cartella usabile solo da questo utente e la restituisce.

    Su POSIX la cartella deve essere una vera cartella (non un symlink) di questo utente, con permessi
    0700: se un altro utente l'ha creata prima, ValueError (meglio fermarsi che usare un lock suo).
    """
    os.makedirs(path, mode=0o700, exist_ok=True)
    if os.name == "nt":
        return path
    info = os.lstat(path)
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise ValueError(f"{path} is not a directory owned by this user")
    if stat.S_IMODE(info.st_mode) & 0o077:
        os.chmod(path, 0o700)
    return path


# ---------------- parent/child result channel ----------------


def write_json_atomic(path: str, data: dict) -> None:
    """Scrive data come JSON in path in modo atomico: file temporaneo nella stessa cartella, poi rename."""
    directory = os.path.dirname(os.path.abspath(path))
    fd, temp = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle)
        os.replace(temp, path)
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise


def parse_result_message(text: Optional[str], expected_id: str) -> Optional[dict]:
    """Messaggio del processo figlio (result.json / ready.json) se appartiene al lavoro expected_id.

    None se il testo non è un oggetto JSON o se l'id non corrisponde (un risultato di un altro lavoro
    non vale mai per questo). Ritorna {"ok": bool, "error": str} più "ready" se presente.
    """
    if not isinstance(text, str) or not expected_id:
        return None
    try:
        message = json.loads(text)
    except ValueError:
        return None
    if not isinstance(message, dict) or message.get("id") != expected_id:
        return None
    result = {"ok": message.get("ok") is True, "error": str(message.get("error") or "")[:300]}
    if message.get("ready") is True:
        result["ready"] = True
    return result


# ---------------- LoRA switch rate ----------------


def lora_switch_wait(restart: bool, last_switch: Optional[float], now: float, min_interval: float) -> int:
    """Secondi da aspettare prima di poter cambiare LoRA (0 = si può servire subito).

    Serve solo quando il processo caldo va riavviato per un LoRA diverso (restart): stesso LoRA,
    nessun LoRA o processo freddo -> 0. Altrimenti, se l'ultimo cambio è di meno di min_interval
    secondi fa, il tempo che manca (arrotondato per eccesso, almeno 1), da usare in Retry-After.
    """
    if not restart or last_switch is None or min_interval <= 0:
        return 0
    remaining = min_interval - (now - last_switch)
    if remaining <= 0:
        return 0
    return max(1, math.ceil(remaining))


# ---------------- LoRA choice for the warm process ----------------


def select_lora(lora_sent: bool, lora_name: Optional[str], default_lora: str) -> Optional[str]:
    """LoRA richiesto: campo assente -> DEFAULT_LORA; null o "" -> nessun LoRA; altrimenti il nome indicato."""
    if not lora_sent:
        return default_lora or None
    return lora_name or None


def plan_lora(warm: bool, loaded: Optional[str], requested: Optional[str], default_lora: str):
    """Come servire una richiesta con il processo che tiene FLUX in VRAM.

    Ritorna (lora_da_caricare, riavvio_necessario, lora_attivo):
    - nessun LoRA richiesto: un processo già caldo resta com'è (moltiplicatore 0); a freddo si carica
      DEFAULT_LORA, così le richieste successive con il LoRA predefinito restano calde;
    - LoRA richiesto: se il processo caldo ha già quel LoRA si usa (moltiplicatore 1), altrimenti si
      riavvia il processo con il LoRA richiesto.
    """
    if requested is None:
        if warm:
            return loaded, False, False
        return default_lora or None, False, False
    if warm and loaded == requested:
        return loaded, False, True
    return requested, warm, True


# ---------------- GPU and Ollama probes ----------------

_OLLAMA_RUNNERS = ("llama-server", "ollama_llama_server")


def ollama_runner_listed(lines) -> bool:
    """True se l'elenco dei processi (tasklist filtrato o `ps -A -o args=`) contiene il runner di Ollama.

    Ollama avvia il runner prima che /api/ps elenchi il modello: serve per accorgersi in anticipo
    che sta caricando un modello.
    """
    for line in lines:
        tokens = line.strip().split()
        if not tokens:
            continue
        name = tokens[0].replace("\\", "/").rsplit("/", 1)[-1].lower()
        if name.endswith(".exe"):
            name = name[:-4]
        if name in _OLLAMA_RUNNERS:
            return True
        if name == "ollama" and len(tokens) > 1 and tokens[1].lower() == "runner":
            return True
    return False


def parse_gpu_usage(text: str):
    """Uscita di `nvidia-smi --query-gpu=memory.used,utilization.gpu --format=csv,noheader,nounits`.

    Ritorna (MiB usati, % di utilizzo), il massimo tra le GPU elencate; ValueError se illeggibile.
    """
    rows = [line.split(",") for line in text.strip().splitlines() if line.strip()]
    if not rows or any(len(row) != 2 for row in rows):
        raise ValueError("unexpected nvidia-smi output")
    memory = max(int(row[0].strip()) for row in rows)
    utilization = max(int(row[1].strip()) for row in rows)
    return memory, utilization
