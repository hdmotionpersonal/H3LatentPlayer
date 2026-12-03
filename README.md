# H3LatentPlayer

A standalone ComfyUI node for previewing video from MiniMax H3 latents. Open a `.h3latent` file with the system file picker and watch TAEH3-decoded JPEG frames directly on the ComfyUI canvas. No KJNodes installation or workflow execution is required.

![H3LatentPlayer in ComfyUI with a demo latent loaded](docs/h3latentplayer.png)

## Installation

1. Clone this repository into `ComfyUI/custom_nodes/H3LatentPlayer`.
2. Place `taeh3.safetensors` in `ComfyUI/models/vae_approx`.
3. Restart ComfyUI and add **H3LatentPlayer** from the **video** category.

## Usage

Click **Open .h3latent** and choose a file. The ComfyUI server decodes the latent, and the player starts as JPEG frames become available. The preview starts at 16:9 and switches to the video's aspect ratio once its dimensions are known. The node resizes vertically to fit the preview, controls, and file details.

Use the buttons below the preview to step backward or forward, play, pause, stop, or toggle looping. Pausing keeps the current frame. Stopping returns to the first frame. Stepping pauses playback. The loop button is highlighted when looping is enabled. Drag the seek bar to jump to any available frame.

- `preview_fps` adjusts playback speed on the source timeline without decoding again.
- `jpeg_quality` controls JPEG compression quality.
- `max_resolution` limits the longer edge of the preview in pixels. Set it to 0 for full resolution.
- The details line shows the filename, resolution, preview frame count, estimated source frame count, and duration. If the file has no frame-rate metadata, the player assumes 24 fps.

Framewise TAEH3 weights produce one preview frame per latent timestep. For latents on the standard H3 temporal grid, the player estimates source duration using the 17k+5 frame pattern and spreads the preview frames across that duration. For files containing both video and audio latents, playback uses the video track.

## Credits and license

The framewise decoder is adapted from ComfyUI-KJNodes. It builds the decoder from the checkpoint and writes each decoded frame to JPEG. The preview panel and settings draw on Model Preview Override. [KJNodes decoder](https://github.com/kijai/ComfyUI-KJNodes/blob/ab72eda7ffad6280422d71ab7d54d3fb87c0ba18/nodes/tiny_vae.py) · [Model Preview Override](https://github.com/kijai/ComfyUI-KJNodes/blob/ab72eda7ffad6280422d71ab7d54d3fb87c0ba18/web/js/preview_override/preview_override.js)

H3LatentPlayer is licensed under [GPL v3](LICENSE).

[Product requirements and acceptance criteria (Russian)](PRD.md)
