# H3LatentPlayer

A standalone ComfyUI node for previewing video from MiniMax H3 latents. Open a `.h3latent` file with the system file picker and watch TAEH3-decoded JPEG frames directly on the ComfyUI canvas. Preview works without KJNodes or running the graph. The same node can also load latents for downstream nodes.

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

## Use as a latent loader

Choose a file with **Open .h3latent**, connect any of the three `LATENT` outputs, then queue the workflow.

| Output | Value |
| --- | --- |
| **Latent** | Both tracks as a ComfyUI nested latent, or the single track present in the file |
| **Video Only** | The original video latent |
| **Audio Only** | The original audio latent |

The graph receives the stored tensors directly. TAEH3 is used for visual preview. An audio-only file can be used in the graph and shows **Audio-only latent** in the player. A downstream node connected to a missing track receives a descriptive execution error. Enable **Add empty audio to latent** to fill a missing audio track in a video file with duration-matched zero H3 latents. For video lengths outside the H3 temporal grid, this option repeats the last latent step until the length reaches the next 5k+2 value. **Latent** and **Video Only** use the padded video, and **Audio Only** returns matching zero latents. The toggle is disabled when the loaded file already contains audio.

Uploads are stored under `ComfyUI/input/h3latentplayer`. The workflow stores the relative path in `latent_file`. Keep the file at that path when reopening the workflow or moving it to another ComfyUI installation.

## Credits and license

The framewise decoder is adapted from ComfyUI-KJNodes. It builds the decoder from the checkpoint and writes each decoded frame to JPEG. The preview panel and settings draw on Model Preview Override. [KJNodes decoder](https://github.com/kijai/ComfyUI-KJNodes/blob/ab72eda7ffad6280422d71ab7d54d3fb87c0ba18/nodes/tiny_vae.py) · [Model Preview Override](https://github.com/kijai/ComfyUI-KJNodes/blob/ab72eda7ffad6280422d71ab7d54d3fb87c0ba18/web/js/preview_override/preview_override.js)

H3LatentPlayer is licensed under [GPL v3](LICENSE).

[Product requirements and acceptance criteria (Russian)](PRD.md)
