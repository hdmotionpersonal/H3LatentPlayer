# SPDX-License-Identifier: GPL-3.0-only
import asyncio
from concurrent.futures import ThreadPoolExecutor
import logging
import math
from pathlib import Path
import tempfile
from threading import Event
import uuid

from aiohttp import web
from PIL import Image
from safetensors import safe_open, SafetensorError
import torch

import comfy.utils
import folder_paths
from nodes import VAELoader
from .tiny_vae import TinyVAEDecoder
from server import PromptServer


class H3LatentPlayer:
    CATEGORY = "video"
    RETURN_TYPES = ()
    FUNCTION = "execute"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "preview_fps": ("FLOAT", {"default": 24, "min": 1, "max": 120}),
            "jpeg_quality": ("INT", {"default": 85, "min": 1, "max": 100}),
            "max_resolution": ("INT", {"default": 768, "min": 0, "max": 8192}),
        }}

    def execute(self, **kwargs):
        return ()


NODE_CLASS_MAPPINGS = {"H3LatentPlayer": H3LatentPlayer}
WEB_DIRECTORY = "./web"
routes = PromptServer.instance.routes
jobs = {}
worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="h3-preview")


def load_video(path):
    with safe_open(path, framework="pt", device="cpu") as file:
        keys = set(file.keys())
        if not {"format_version", "tensor_count", "latent_0"} <= keys:
            raise ValueError("Missing H3 latent header or video tensor.")
        if file.get_tensor("format_version").item() != 1:
            raise ValueError("Unsupported H3 latent format version.")
        count = file.get_tensor("tensor_count").item()
        if count not in (1, 2) or (count == 2 and "latent_1" not in keys):
            raise ValueError("Invalid H3 tensor count.")
        shape = file.get_slice("latent_0").get_shape()
        if len(shape) != 5 or shape[0] != 1 or not all(shape):
            raise ValueError("Expected one H3 video latent. Audio-only files cannot be played.")
        metadata = file.metadata() or {}
        try:
            fps = float(metadata.get("fps", metadata.get("frame_rate", "")))
        except ValueError:
            fps = 0
        fps_known = math.isfinite(fps) and fps > 0
        return file.get_tensor("latent_0"), fps if fps_known else 24, fps_known


class Preview:
    def __init__(self, quality, resolution):
        self.directory = tempfile.TemporaryDirectory(prefix="h3-latent-player-")
        self.path = Path(self.directory.name)
        self.cancel = Event()
        self.quality = quality
        self.resolution = resolution
        self.info = {"ready": 0, "state": "queued"}
        self.future = None

    def decode(self):
        source = self.path / "source.h3latent"
        try:
            if self.cancel.is_set():
                return
            self.info["state"] = "decoding"
            latent, fps, fps_known = load_video(source)
            path = (folder_paths.get_full_path("vae_approx", "taeh3.safetensors")
                    or folder_paths.get_full_path("vae", "taeh3.safetensors"))
            if path is None:
                raise ValueError("Place taeh3.safetensors in ComfyUI/models/vae_approx.")
            weights = comfy.utils.load_torch_file(path)
            with torch.inference_mode():
                if "1.weight" in weights or "taesd_decoder.1.weight" in weights:
                    decoder = TinyVAEDecoder(weights)
                    if latent.shape[1] != decoder.latent_channels:
                        raise ValueError("Video latent channels do not match TAEH3.")
                    total = latent.shape[2]
                    source_total = (total - 2) // 5 * 17 + 5 if total >= 2 and total % 5 == 2 else None
                    if total == 1:
                        source_total = 1
                    ratio = decoder.upscale_ratio
                    frames = (decoder.decode(latent[:, :, index])[0].movedim(0, -1)
                              for index in range(total))
                    self.encode(frames, total, latent.shape[3] * ratio, latent.shape[4] * ratio,
                                fps, fps_known, source_total)
                else:
                    vae, = VAELoader().load_vae("taeh3.safetensors")
                    if not getattr(vae.first_stage_model, "is_h3", False) or latent.shape[1] != vae.latent_channels:
                        raise ValueError("Video latent and weights must match TAEH3.")
                    frames = vae.decode(latent)
                    frames = frames.reshape(-1, *frames.shape[-3:])
                    total, height, width, _ = frames.shape
                    self.encode(frames, total, height, width, fps, fps_known, total)
        except (OSError, ValueError, SafetensorError, KeyError, FileNotFoundError) as error:
            self.info.update(state="error", error=str(error))
        except Exception:
            logging.exception("H3LatentPlayer preview failed")
            self.info.update(state="error", error="TAEH3 decoding failed. See the ComfyUI log.")
        finally:
            source.unlink(missing_ok=True)

    def encode(self, frames, total, height, width, fps, fps_known, source_total):
        self.info.update(state="encoding", total=total, width=width, height=height,
                         fps=fps, fpsKnown=fps_known, sourceTotal=source_total)
        for index, frame in enumerate(frames):
            if self.cancel.is_set():
                return
            image = Image.fromarray(frame.mul(255).clamp_(0, 255).byte().cpu().numpy())
            if self.resolution:
                image.thumbnail((self.resolution, self.resolution), Image.Resampling.LANCZOS)
            image.save(self.path / f"{index}.jpg", quality=self.quality)
            self.info.update(ready=index + 1, previewWidth=image.width, previewHeight=image.height)
        self.info["state"] = "done"


@routes.post("/h3latentplayer/{job}")
async def upload(request):
    job_id = request.match_info["job"]
    try:
        if uuid.UUID(hex=job_id).hex != job_id:
            raise ValueError
        quality = int(request.query.get("quality", 85))
        resolution = int(request.query.get("resolution", 768))
        if not 1 <= quality <= 100 or not 0 <= resolution <= 8192:
            raise ValueError
    except ValueError:
        raise web.HTTPBadRequest(text="Invalid preview settings.")
    if job_id in jobs:
        raise web.HTTPConflict()
    preview = Preview(quality, resolution)
    jobs[job_id] = preview
    try:
        with (preview.path / "source.h3latent").open("wb") as output:
            async for chunk in request.content.iter_chunked(1024 * 1024):
                if preview.cancel.is_set():
                    raise web.HTTPGone()
                output.write(chunk)
        preview.future = asyncio.get_running_loop().run_in_executor(worker, preview.decode)
    except BaseException:
        jobs.pop(job_id, None)
        preview.directory.cleanup()
        raise
    return web.json_response({"id": job_id})


@routes.get("/h3latentplayer/{job}")
async def status(request):
    preview = jobs.get(request.match_info["job"])
    if preview is None:
        raise web.HTTPNotFound()
    return web.json_response(preview.info.copy(), headers={"Cache-Control": "no-store"})


@routes.get(r"/h3latentplayer/{job}/{frame:\d+}.jpg")
async def frame(request):
    preview = jobs.get(request.match_info["job"])
    index = int(request.match_info["frame"])
    if preview is None or index >= preview.info["ready"]:
        raise web.HTTPNotFound()
    return web.FileResponse(preview.path / f"{index}.jpg")


@routes.delete("/h3latentplayer/{job}")
async def close(request):
    preview = jobs.pop(request.match_info["job"], None)
    if preview:
        preview.cancel.set()
        if preview.future is not None:
            preview.future.add_done_callback(lambda _: preview.directory.cleanup())
    return web.Response(status=204)
