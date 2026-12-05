// SPDX-License-Identifier: GPL-3.0-only
// Playback clock adapted from KJNodes Model Preview Override (see README).
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const route = id => "/h3latentplayer/" + id;

const icons = {
    open: "M3 18V6a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2 M3 18l3-8h15l-3 8z",
    play: "M8 4l12 8-12 8z",
    pause: "M7 5h3v14H7z M14 5h3v14h-3z",
    stop: "M6 6h12v12H6z",
    previous: "M4 5v14 M13 5l-8 7 8 7z M21 5l-8 7 8 7z",
    next: "M20 5v14 M3 5l8 7-8 7z M11 5l8 7-8 7z",
    loop: "M4 10V8a3 3 0 0 1 3-3h12l-3-3 M19 5l-3 3 M20 14v2a3 3 0 0 1-3 3H5l3 3 M5 19l3-3",
};

function paintIcon(button, glyph, label) {
    button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="' + icons[glyph] + '"/></svg>';
    button.title = label;
    button.setAttribute("aria-label", label);
}

app.registerExtension({
    name: "H3LatentPlayer",
    nodeCreated(node) {
        if (node.comfyClass !== "H3LatentPlayer") return;
        const emptyAudio = node.widgets.find(widget => widget.name === "add_empty_audio_to_latent");
        if (emptyAudio) emptyAudio.label = "Add empty audio to latent";
        function setEmptyAudioDisabled(disabled) {
            if (!emptyAudio) return;
            emptyAudio.disabled = disabled;
            emptyAudio.options ??= {};
            emptyAudio.options.disabled = disabled;
            node.setDirtyCanvas(true, true);
        }

        const panel = document.createElement("div");
        panel.style.cssText = "display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:6px;box-sizing:border-box;color:var(--input-text);font:12px sans-serif";
        const button = (parent, label, action) => {
            const element = document.createElement("button");
            element.type = "button";
            element.textContent = label;
            element.onclick = action;
            parent.append(element);
            return element;
        };
        const file = document.createElement("input");
        file.type = "file";
        file.accept = ".h3latent";
        const openButton = button(panel, "", () => file.click());
        openButton.style.cssText = "display:flex;align-items:center;justify-content:center;gap:7px;min-height:28px;padding:3px 8px;border:1px solid #666;border-radius:4px;background:#292929;color:inherit;font:inherit;cursor:pointer";
        paintIcon(openButton, "open", "Open .h3latent");
        openButton.append("Open .h3latent");
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 180;
        canvas.style.cssText = "display:block;width:100%;height:auto;aspect-ratio:16 / 9;background:#111";
        const context = canvas.getContext("2d");
        const controls = document.createElement("div");
        controls.style.cssText = "display:flex;gap:4px;align-items:center;justify-content:center";
        const scrub = document.createElement("input");
        scrub.type = "range";
        scrub.min = "0";
        scrub.max = "0";
        scrub.value = "0";
        scrub.setAttribute("aria-label", "Seek to frame");
        const details = document.createElement("div");
        details.style.overflowWrap = "anywhere";
        const status = document.createElement("div");
        status.setAttribute("role", "status");
        panel.append(canvas, controls, scrub, details, status);
        const host = document.createElement("div");
        host.append(panel);
        node.addDOMWidget("h3_preview", "h3_preview", host, {
            serialize: false,
            getMinHeight: () => panel.offsetHeight || 210,
        });

        let layoutFrame = 0;
        function fitNode() {
            cancelAnimationFrame(layoutFrame);
            layoutFrame = requestAnimationFrame(() => {
                const width = Math.max(230, node.size[0]);
                const height = Math.ceil(node.computeSize()[1]);
                if (node.size[0] !== width || Math.abs(node.size[1] - height) > 1) {
                    node.setSize([width, height]);
                    node.setDirtyCanvas(true, true);
                }
            });
        }
        const observer = new ResizeObserver(fitNode);
        observer.observe(panel);
        fitNode();

        const settings = key => node.widgets.find(widget => widget.name === key)?.value;
        let session;
        let index = 0;
        let playing = false;
        let lastTick = 0;
        let animation = 0;
        let disposed = false;
        const transport = (glyph, label, action) => {
            const control = button(controls, "", action);
            control.style.cssText = "display:grid;place-items:center;width:29px;height:26px;padding:0;border:1px solid #666;border-radius:4px;background:#292929;color:inherit;cursor:pointer";
            paintIcon(control, glyph, label);
            return control;
        };
        const previousFrame = transport("previous", "Previous frame", () => seek(index - 1));
        const play = transport("play", "Play", () => {
            if (!session?.info.ready) return;
            if (!playing && index === session.info.total - 1) seek(0);
            setPlaying(!playing);
        });
        const stop = transport("stop", "Stop", () => seek(0));
        const nextFrame = transport("next", "Next frame", () => seek(index + 1));
        let looping = true;
        const loop = transport("loop", "Loop", () => {
            looping = !looping;
            updateLoop();
            update();
        });
        function updateLoop() {
            loop.setAttribute("aria-pressed", String(looping));
            loop.style.background = looping ? "#35576e" : "#292929";
        }
        function setTransportEnabled(enabled) {
            for (const control of [previousFrame, play, stop, nextFrame, loop, scrub]) {
                control.disabled = !enabled;
                control.style.opacity = enabled ? "1" : "0.45";
            }
        }
        updateLoop();
        setTransportEnabled(false);
        scrub.oninput = () => seek(Number(scrub.value));

        function setPlaying(value) {
            playing = value;
            paintIcon(play, value ? "pause" : "play", value ? "Pause" : "Play");
            lastTick = 0;
        }

        function paint() {
            const image = session?.images.get(index);
            if (!image?.complete || !image.naturalWidth) return;
            if (canvas.width !== image.width || canvas.height !== image.height) {
                canvas.width = image.width;
                canvas.height = image.height;
            }
            context.drawImage(image, 0, 0);
        }

        function update() {
            if (!session) return;
            const { info, images } = session;
            setTransportEnabled(Boolean(info.ready));
            if (info.width && info.height) canvas.style.aspectRatio = info.width + " / " + info.height;
            scrub.max = String(Math.max(0, info.ready - 1));
            scrub.value = String(index);
            const wanted = new Set();
            for (let offset = -1; offset < 12; offset++) {
                let next = index + offset;
                if (looping && info.state === "done") {
                    next = (next + info.ready) % info.ready;
                }
                if (next < 0 || next >= info.ready) continue;
                wanted.add(next);
                if (images.has(next)) continue;
                const image = new Image();
                const owner = session;
                image.onload = () => {
                    if (session === owner && index === next) paint();
                };
                image.onerror = () => {
                    if (owner.images.get(next) === image) owner.images.delete(next);
                };
                images.set(next, image);
                image.src = api.apiURL(route(owner.id) + "/" + next + ".jpg");
            }
            for (const key of images.keys()) {
                if (!wanted.has(key)) images.delete(key);
            }
            paint();
            if (info.total) {
                const source = info.width + " × " + info.height;
                const preview = info.previewWidth && (info.previewWidth !== info.width || info.previewHeight !== info.height)
                    ? " · preview " + info.previewWidth + " × " + info.previewHeight : "";
                const fps = info.fps + (info.fpsKnown ? " fps" : " fps assumed");
                details.textContent = session.name + " · " + source + preview + " · " + (index + 1) + " / " + info.total
                    + " preview frames" + (info.sourceTotal
                        ? " · " + info.sourceTotal + " source frames · " + (info.sourceTotal / info.fps).toFixed(2) + " s · " + fps
                        : " · source duration unavailable");
            }
        }

        function seek(target) {
            if (!session?.info.ready) return;
            setPlaying(false);
            index = Math.max(0, Math.min(session.info.ready - 1, target));
            update();
        }

        function tick(now) {
            if (disposed) return;
            animation = requestAnimationFrame(tick);
            if (!playing || !session?.info.ready) return;
            // Read the FPS widget live, as in Model Preview Override.
            const { total, sourceTotal } = session.info;
            const cadence = total / (sourceTotal || total);
            const frameDurMs = 1000 / (cadence * Math.max(1, Number(settings("preview_fps")) || 24));
            if (!lastTick) lastTick = now;
            if (now - lastTick < frameDurMs) return;
            let next = index + 1;
            if (next >= session.info.ready) {
                if (session.info.state !== "done") return;
                if (!looping) {
                    setPlaying(false);
                    return;
                }
                next = 0;
            }
            if (!session.images.get(next)?.naturalWidth) return;
            lastTick = now - ((now - lastTick) % frameDurMs);
            index = next;
            update();
        }
        animation = requestAnimationFrame(tick);

        function close() {
            const old = session;
            session = undefined;
            if (old) {
                old.abort.abort();
                api.fetchApi(route(old.id), { method: "DELETE", keepalive: true }).catch(() => {});
            }
        }

        async function open(chosen, source = "") {
            close();
            const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
                byte => byte.toString(16).padStart(2, "0")).join("");
            const pathWidget = node.widgets.find(widget => widget.name === "latent_file");
            if (chosen) pathWidget.value = "";
            setEmptyAudioDisabled(true);
            const owner = { id, name: chosen?.name ?? source.split("/").at(-1), abort: new AbortController(), images: new Map(), info: {} };
            session = owner;
            index = 0;
            setPlaying(true);
            scrub.max = scrub.value = "0";
            details.textContent = owner.name;
            canvas.style.aspectRatio = "16 / 9";
            setTransportEnabled(false);
            context.clearRect(0, 0, canvas.width, canvas.height);
            status.textContent = chosen ? "Uploading…" : "Preparing preview…";
            const signal = owner.abort.signal;
            const params = new URLSearchParams({
                quality: Math.round(settings("jpeg_quality")),
                resolution: Math.round(settings("max_resolution")),
            });
            try {
                params.set(chosen ? "filename" : "source", chosen?.name ?? source);
                const upload = await api.fetchApi(route(id) + "?" + params, { method: "POST", body: chosen, signal });
                if (!upload.ok) throw Error(await upload.text());
                const saved = await upload.json();
                if (session !== owner) return;
                pathWidget.value = saved.source;
                setEmptyAudioDisabled(saved.hasAudio);
                while (session === owner) {
                    const response = await api.fetchApi(route(id), { signal });
                    if (!response.ok) throw Error(await response.text());
                    owner.info = await response.json();
                    if (session !== owner) return;
                    const { state, ready, total, error } = owner.info;
                    if (state === "error") throw Error(error);
                    status.textContent = state === "encoding" ? "Preparing frames " + ready + " / " + total
                        : { queued: "Waiting for TAEH3…", decoding: "Decoding with TAEH3…", done: "", audio: "Audio-only latent" }[state];
                    update();
                    if (state === "done" || state === "audio") break;
                    await new Promise(resolve => setTimeout(resolve, 180));
                }
            } catch (error) {
                if (session !== owner) return;
                setPlaying(false);
                status.textContent = error.message;
                if (!pathWidget.value) setEmptyAudioDisabled(false);
                setTransportEnabled(false);
                close();
            }
        }

        file.onchange = () => {
            const selected = file.files[0];
            file.value = "";
            if (selected) open(selected);
        };
        for (const key of ["jpeg_quality", "max_resolution"]) {
            const widget = node.widgets.find(item => item.name === key);
            if (!widget) continue;
            const previous = widget.callback;
            widget.callback = function (...args) {
                previous?.apply(this, args);
                const source = settings("latent_file");
                if (source) open(null, source);
            };
        }
        const configure = node.onConfigure;
        node.onConfigure = function (...args) {
            const result = configure?.apply(this, args);
            queueMicrotask(() => {
                const source = settings("latent_file");
                if (!disposed && !session && source) open(null, source);
            });
            return result;
        };
        const previous = node.onRemoved;
        node.onRemoved = function (...args) {
            disposed = true;
            observer.disconnect();
            cancelAnimationFrame(layoutFrame);
            cancelAnimationFrame(animation);
            close();
            return previous?.apply(this, args);
        };
    },
});
