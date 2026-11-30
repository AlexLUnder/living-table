"""Controlli puri delle richieste al worker FLUX (A12): solo libreria standard, niente torch.

Usati da server.py e dai test (python3 -m unittest discover -s flux-worker).
"""

import hmac
import os
import re
from typing import Optional

MAX_SIDE = 1536
MIN_SIDE = 256
SIDE_MULTIPLE = 16
MAX_STEPS = 50
MAX_REFERENCE_IMAGES = 4
MAX_REFERENCE_IMAGE_B64_CHARS = 12 * 1024 * 1024
MAX_PROMPT_CHARS = 4000
MAX_GUIDANCE = 20.0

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


def resolve_reference_path(path_item: str, reference_dir: str) -> str:
    """Immagine di riferimento per percorso: ammessa solo dentro reference_dir (FLUX_REFERENCE_DIR)."""
    if not reference_dir:
        raise ValidationError("reference image paths are disabled")
    if not isinstance(path_item, str) or not path_item or "\x00" in path_item:
        raise ValidationError("invalid reference image")
    candidate = path_item if os.path.isabs(path_item) else os.path.join(reference_dir, path_item)
    if not _inside(reference_dir, candidate):
        raise ValidationError("invalid reference image")
    return os.path.realpath(candidate)


def validate_side(value: int, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValidationError(f"invalid {name}")
    if value < MIN_SIDE or value > MAX_SIDE or value % SIDE_MULTIPLE != 0:
        raise ValidationError(f"invalid {name}")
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
    if len(base64_items) + len(path_items) > MAX_REFERENCE_IMAGES:
        raise ValidationError("too many reference images")
    for item in base64_items:
        if not isinstance(item, str) or len(item) > MAX_REFERENCE_IMAGE_B64_CHARS:
            raise ValidationError("invalid reference image")
