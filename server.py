#!/usr/bin/env python3
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf
import torch
from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parent


def _resolve_audiosep() -> Path:
    configured = os.environ.get("AUDIOSEPS_DIR")
    candidates = [Path(configured).expanduser()] if configured else [
        ROOT / "AudioSep",
        ROOT.parent.parent / "work/audiosep_deploy/AudioSep",
    ]
    for candidate in candidates:
        if candidate.exists():
            return candidate
    joined = ", ".join(str(candidate) for candidate in candidates)
    raise RuntimeError(
        f"AudioSep checkout not found. Set AUDIOSEPS_DIR to its directory. Checked: {joined}"
    )


def _resolve_ffmpeg() -> Path:
    configured = os.environ.get("FFMPEG_BIN")
    if configured:
        return Path(configured).expanduser()
    discovered = shutil.which("ffmpeg")
    if discovered:
        return Path(discovered)
    return (
        Path.home()
        / "Documents/Codex/2026-11-02/visual-style-review/.venv-label-studio"
        / "lib/python3.12/site-packages/static_ffmpeg/bin/darwin_arm64/ffmpeg"
    )


AUDIOSEPS = _resolve_audiosep()
FFMPEG = _resolve_ffmpeg()
GENERATED = ROOT / "generated"
GENERATED.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(AUDIOSEPS))
os.chdir(AUDIOSEPS)

from pipeline import build_audiosep

app = FastAPI(title="Pet Audio Visual Lab")
app.mount("/generated", StaticFiles(directory=GENERATED), name="generated")
app.mount("/static", StaticFiles(directory=ROOT), name="static")

_model = None


def model():
    global _model
    if _model is None:
        _model = build_audiosep(
            config_yaml=str(AUDIOSEPS / "config/audiosep_base.yaml"),
            checkpoint_path=str(AUDIOSEPS / "checkpoint/audiosep_base_4M_steps.ckpt"),
            device=torch.device("cpu"),
        )
    return _model


def separate_with_headroom(model_obj, audio_path: Path, query: str, output_path: Path) -> float:
    """Run AudioSep without int16 wraparound when the raw prediction exceeds full scale."""
    device = torch.device("cpu")
    mixture, sample_rate = librosa.load(str(audio_path), sr=32000, mono=True)
    with torch.no_grad():
        conditions = model_obj.query_encoder.get_query_embed(
            modality="text",
            text=[query],
            device=device,
        )
        inputs = {
            "mixture": torch.Tensor(mixture)[None, None, :].to(device),
            "condition": conditions,
        }
        separated = model_obj.ss_model(inputs)["waveform"]
        separated = separated.squeeze(0).squeeze(0).detach().cpu().numpy().astype(np.float32)

    separated -= float(np.mean(separated))
    raw_peak = float(np.max(np.abs(separated))) if separated.size else 0.0
    # Leave ~2 dB headroom: browser resampling can otherwise overshoot 0 dBFS
    # even when the PCM file itself peaks below full scale.
    headroom_peak = 0.80
    if raw_peak > headroom_peak:
        separated *= headroom_peak / raw_peak

    fade_frames = min(int(sample_rate * 0.01), len(separated) // 2)
    if fade_frames > 0:
        separated[:fade_frames] *= np.linspace(0.0, 1.0, fade_frames, dtype=np.float32)
        separated[-fade_frames:] *= np.linspace(1.0, 0.0, fade_frames, dtype=np.float32)

    sf.write(output_path, separated, sample_rate, subtype="PCM_16")
    return raw_peak


@app.get("/")
def index():
    return FileResponse(ROOT / "index.html")


@app.get("/styles.css")
def styles():
    return FileResponse(ROOT / "styles.css")


@app.get("/app.js")
def script():
    return FileResponse(ROOT / "app.js")


@app.post("/api/separate")
async def separate(
    file: UploadFile = File(...),
    query: str = Form("dog barking"),
):
    suffix = Path(file.filename or "input.wav").suffix or ".wav"
    job = uuid.uuid4().hex
    source = GENERATED / f"{job}_input{suffix}"
    source.write_bytes(await file.read())
    mixture_source = GENERATED / f"{job}_mixture.wav"
    subprocess.run(
        [
            str(FFMPEG),
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(source),
            "-vn",
            "-ac",
            "1",
            "-ar",
            "32000",
            str(mixture_source),
        ],
        check=True,
    )
    target = GENERATED / f"{job}_separated.wav"
    raw_peak = separate_with_headroom(model(), mixture_source, query, target)
    if raw_peak > 0.80:
        print(
            f"AudioSep headroom scaling applied: raw_peak={raw_peak:.3f}; "
            "output scaled to 0.80 to avoid int16 wraparound and resampling overshoot"
        )

    mixture, sr = librosa.load(mixture_source, sr=32000, mono=True)
    separated, target_sr = sf.read(target, always_2d=False)
    if target_sr != sr:
        separated = librosa.resample(separated, orig_sr=target_sr, target_sr=sr)
    count = min(len(mixture), len(separated))
    residual = np.clip(mixture[:count] - separated[:count], -0.98, 0.98)
    residual_path = GENERATED / f"{job}_residual.wav"
    sf.write(residual_path, residual, sr, subtype="PCM_16")

    return {
        "mixture_url": f"/generated/{mixture_source.name}",
        "target_url": f"/generated/{target.name}",
        "residual_url": f"/generated/{residual_path.name}",
        "query": query,
        "raw_peak": round(raw_peak, 4),
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8768)
