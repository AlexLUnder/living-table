"""Worker HTTP FLUX.2-klein per Living Table (nodo GPU).

Variabili d'ambiente:
  FLUX_BIND           indirizzo di ascolto (predefinito 0.0.0.0; meglio l'IP della rete privata, es. Tailscale)
  FLUX_PORT           porta (predefinita 11436)
  FLUX_WORKER_TOKEN   token condiviso facoltativo: se impostato, ogni richiesta tranne GET /health deve avere
                      `Authorization: Bearer <token>`; imposta lo stesso valore nel .env del server Living Table.
                      Senza token, /health risponde solo {ok, busy} (niente percorsi né nomi di modello).
  FLUX_MODEL_PATH     modello (cartella locale o id Hugging Face)
  LORA_DIR            cartella dei LoRA; `lora_name` ammette solo [A-Za-z0-9_.-] e resta dentro questa cartella
  DEFAULT_LORA        LoRA caricato all'avvio (nome senza estensione)
  FLUX_REFERENCE_DIR  cartella da cui si possono leggere le immagini di riferimento indicate per percorso
                      (`reference_images`); vuota = percorsi rifiutati. Living Table invia i riferimenti come
                      byte (`reference_images_base64`) e non usa i percorsi.

Limiti: width e height multipli di 16 tra 256 e 1536, steps tra 1 e 50, una sola immagine per richiesta,
al massimo 4 immagini di riferimento. Richieste fuori limite -> 400. Gli errori restituiti sono generici:
i dettagli finiscono solo nel log del worker.
"""

import base64
import inspect
import io
import logging
import os
import threading
import time
from typing import List, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from PIL import Image
from pydantic import BaseModel

from validation import (
    ValidationError,
    resolve_lora_path,
    resolve_reference_path,
    token_matches,
    validate_batch,
    validate_guidance,
    validate_prompt,
    validate_reference_counts,
    validate_side,
    validate_steps,
)

logger = logging.getLogger("flux-worker")
logging.basicConfig(level=logging.INFO)

app = FastAPI(title="FLUX.2-klein Worker", version="0.1.0")
_gpu_lock = threading.Lock()

# Configura qui i percorsi sul tuo nodo GPU
FLUX_MODEL_PATH = os.environ.get("FLUX_MODEL_PATH", "black-forest-labs/FLUX.2-klein-base-4B")
LORA_DIR = os.environ.get("LORA_DIR", "./loras")
DEFAULT_LORA = os.environ.get("DEFAULT_LORA", "")
FLUX_REFERENCE_DIR = os.environ.get("FLUX_REFERENCE_DIR", "")
FLUX_WORKER_TOKEN = os.environ.get("FLUX_WORKER_TOKEN", "").strip()
FLUX_BIND = os.environ.get("FLUX_BIND", "0.0.0.0")
FLUX_PORT = int(os.environ.get("FLUX_PORT", "11436"))

_pipeline = None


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


@app.middleware("http")
async def require_token(request: Request, call_next):
    # Con FLUX_WORKER_TOKEN impostato: token obbligatorio su tutto tranne GET /health.
    if FLUX_WORKER_TOKEN and not (request.method == "GET" and request.url.path == "/health"):
        if not token_matches(request.headers.get("authorization"), FLUX_WORKER_TOKEN):
            return JSONResponse(status_code=401, content={"detail": "unauthorized"})
    return await call_next(request)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, _exc: RequestValidationError):
    return JSONResponse(status_code=400, content={"detail": "invalid request"})


def _validate_request(req: "GenerateRequest") -> None:
    validate_prompt(req.prompt)
    validate_side(req.width, "width")
    validate_side(req.height, "height")
    validate_steps(req.steps)
    validate_guidance(req.guidance_scale)
    validate_batch(req.batch_size)
    validate_batch(req.num_images_per_prompt)
    validate_reference_counts(req.reference_images_base64 or [], req.reference_images or [])
    if req.lora_name:
        resolve_lora_path(req.lora_name, LORA_DIR)
    for path_item in req.reference_images or []:
        resolve_reference_path(path_item, FLUX_REFERENCE_DIR)


def get_pipeline():
    global _pipeline
    if _pipeline is not None:
        return _pipeline

    # Qui puoi collegare direttamente il loader di gen_v5.py / AI Toolkit (bf16 su CUDA).
    # Supporta Flux2KleinPipeline (per conditioning da immagine di riferimento) con fallback a FluxPipeline.
    import torch

    if "klein" in FLUX_MODEL_PATH.lower():
        try:
            from diffusers import Flux2KleinPipeline as SelectedFluxPipeline
        except Exception:
            from diffusers import FluxPipeline as SelectedFluxPipeline
    else:
        from diffusers import FluxPipeline as SelectedFluxPipeline

    pipe = SelectedFluxPipeline.from_pretrained(FLUX_MODEL_PATH, torch_dtype=torch.bfloat16)
    pipe.to("cuda")
    if DEFAULT_LORA:
        lora_file = resolve_lora_path(DEFAULT_LORA, LORA_DIR)
        if os.path.exists(lora_file):
            pipe.load_lora_weights(lora_file)
    _pipeline = pipe
    return _pipeline


def _decode_reference_images(req: GenerateRequest) -> List[Image.Image]:
    pil_refs: List[Image.Image] = []
    for b64 in req.reference_images_base64 or []:
        if not b64:
            continue
        try:
            raw = base64.b64decode(b64)
            img = Image.open(io.BytesIO(raw)).convert("RGB")
            pil_refs.append(img)
        except Exception:
            continue
    for path_item in req.reference_images or []:
        # Solo dentro FLUX_REFERENCE_DIR (già verificato in _validate_request).
        resolved = resolve_reference_path(path_item, FLUX_REFERENCE_DIR)
        if not os.path.exists(resolved):
            continue
        try:
            pil_refs.append(Image.open(resolved).convert("RGB"))
        except Exception:
            continue
    return pil_refs


@app.get("/health")
def health(request: Request):
    status = {"ok": True, "busy": _gpu_lock.locked()}
    # Con un token configurato, modello e LoRA solo a chi presenta il token.
    if FLUX_WORKER_TOKEN and not token_matches(request.headers.get("authorization"), FLUX_WORKER_TOKEN):
        return status
    return {**status, "model": FLUX_MODEL_PATH, "default_lora": DEFAULT_LORA}


@app.post("/generate")
def generate(req: GenerateRequest):
    try:
        _validate_request(req)
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None

    if not _gpu_lock.acquire(timeout=60):
        raise HTTPException(status_code=503, detail="GPU FLUX occupata")

    started = time.time()
    try:
        pipe = get_pipeline()
        if req.lora_name:
            lora_file = resolve_lora_path(req.lora_name, LORA_DIR)
            if os.path.exists(lora_file):
                pipe.load_lora_weights(lora_file)

        call_kwargs = {
            "prompt": req.prompt,
            "width": req.width,
            "height": req.height,
            "num_inference_steps": req.steps,
            "guidance_scale": req.guidance_scale,
        }

        if req.seed is not None:
            import torch

            call_kwargs["generator"] = torch.Generator("cuda").manual_seed(int(req.seed))

        pil_refs = _decode_reference_images(req)
        try:
            sig_params = inspect.signature(pipe.__call__).parameters
            if pil_refs and "image" in sig_params:
                call_kwargs["image"] = pil_refs if len(pil_refs) > 1 else pil_refs[0]
        except Exception:
            pass

        image = pipe(**call_kwargs).images[0]

        buf = io.BytesIO()
        image.save(buf, format="PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")
        return {
            "ok": True,
            "elapsed_sec": round(time.time() - started, 2),
            "image_base64": encoded,
        }
    except Exception:
        # Dettagli solo nel log del worker, mai nella risposta.
        logger.exception("FLUX generation failed")
        raise HTTPException(status_code=500, detail="generation failed") from None
    finally:
        _gpu_lock.release()


if __name__ == "__main__":
    import uvicorn

    # FLUX_BIND: meglio l'IP della rete privata (es. Tailscale) che 0.0.0.0. Vedi l'intestazione del file.
    uvicorn.run(app, host=FLUX_BIND, port=FLUX_PORT)
