import base64
import io
import os
import threading
import time
from typing import List, Optional

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

app = FastAPI(title="GPU node FLUX.2-klein Worker", version="0.1.0")
_gpu_lock = threading.Lock()

# Configura qui i percorsi sul tuo GPU node Windows
FLUX_MODEL_PATH = os.environ.get("FLUX_MODEL_PATH", "black-forest-labs/FLUX.2-klein-base-4B")
LORA_DIR = os.environ.get("LORA_DIR", "C:/ai-toolkit/loras")
DEFAULT_LORA = os.environ.get("DEFAULT_LORA", "")

_pipeline = None


class GenerateRequest(BaseModel):
    prompt: str
    lora_name: Optional[str] = None
    reference_images: List[str] = []
    width: int = 1280
    height: int = 720
    steps: int = 18
    guidance_scale: float = 3.5


def get_pipeline():
    global _pipeline
    if _pipeline is not None:
        return _pipeline

    # Qui puoi collegare direttamente il loader di gen_v5.py / AI Toolkit (bf16 su CUDA).
    # Implementazione standard con diffusers come riferimento pronto all'uso:
    import torch
    from diffusers import FluxPipeline

    pipe = FluxPipeline.from_pretrained(FLUX_MODEL_PATH, torch_dtype=torch.bfloat16)
    pipe.to("cuda")
    lora_file = os.path.join(LORA_DIR, f"{DEFAULT_LORA}.safetensors")
    if os.path.exists(lora_file):
        pipe.load_lora_weights(lora_file)
    _pipeline = pipe
    return _pipeline


@app.get("/health")
def health():
    return {
        "ok": True,
        "busy": _gpu_lock.locked(),
        "model": FLUX_MODEL_PATH,
        "default_lora": DEFAULT_LORA,
    }


@app.post("/generate")
def generate(req: GenerateRequest):
    if not _gpu_lock.acquire(timeout=60):
        raise HTTPException(status_code=503, detail="GPU FLUX occupata")

    started = time.time()
    try:
        pipe = get_pipeline()
        if req.lora_name:
            lora_file = os.path.join(LORA_DIR, f"{req.lora_name}.safetensors")
            if os.path.exists(lora_file):
                pipe.load_lora_weights(lora_file)

        image = pipe(
            prompt=req.prompt,
            width=req.width,
            height=req.height,
            num_inference_steps=req.steps,
            guidance_scale=req.guidance_scale,
        ).images[0]

        buf = io.BytesIO()
        image.save(buf, format="PNG")
        encoded = base64.b64encode(buf.getvalue()).decode("ascii")
        return {
            "ok": True,
            "elapsed_sec": round(time.time() - started, 2),
            "image_base64": encoded,
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        _gpu_lock.release()


if __name__ == "__main__":
    import uvicorn

    # Ascolta sull'IP Tailscale (o 0.0.0.0 limitato dal firewall Tailscale) porta 11436
    uvicorn.run(app, host="0.0.0.0", port=11436)
