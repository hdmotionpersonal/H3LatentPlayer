// SPDX-License-Identifier: GPL-3.0-only
// Playback clock adapted from KJNodes Model Preview Override (see README).
import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const route = id => "/h3latentplayer/" + id;

app.registerExtension({
    name: "H3LatentPlayer",
    nodeCreated(node) {
        if (node.comfyClass !== "H3LatentPlayer") return;

        const panel = document.createElement("div");
        panel.style.cssText = "display:grid;gap:6px;padding:6px;color:var(--input-text);font:12px sans-serif";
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
        button(panel, "Open .h3latent", () => file.click());
        const name = document.createElement("div");
        name.style.overflowWrap = "anywhere";
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 180;
        canvas.style.cssText = "width:100%;height:200px;object-fit:contain;background:#111";
        const context = canvas.getContext("2d");
        const controls = document.createElement("div");
        controls.style.cssText = "display:flex;gap:6px;align-items:center";
        const scrub = document.createElement("input");
        scrub.type = "range";
        scrub.min = "0";
        scrub.max = "0";
        scrub.value = "0";
        scrub.setAttribute("aria-label", "Seek to frame");
        const details = document.createElement("div");
        const status = document.createElement("div");
        status.setAttribute("role", "status");
        panel.append(name, canvas, controls, scrub, details, status);
        node.addDOMWidget("h3_preview", "h3_preview", panel, { serialize: false });

        const settings = key => node.widgets.find(widget => widget.name === key)?.value;
        let session;
        let selected;
        let index = 0;
        let playing = false;
        let lastTick = 0;
        let animation = 0;
        let disposed = false;
        const play = button(controls, "Play", () => {
            if (!session?.info.ready) return;
            setPlaying(!playing);
        });
        button(controls, "−1 frame", () => seek(index - 1));
        button(controls, "+1 frame", () => seek(index + 1));
        const loop = document.createElement("input");
        loop.type = "checkbox";
        loop.checked = true;
        const loopLabel = document.createElement("label");
        loopLabel.append(loop, " Loop");
        controls.append(loopLabel);
        scrub.oninput = () => seek(Number(scrub.value));

        function setPlaying(value) {
            playing = value;
            play.textContent = value ? "Pause" : "Play";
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
            scrub.max = String(Math.max(0, info.ready - 1));
            scrub.value = String(index);
            const wanted = new Set();
            for (let offset = -1; offset < 12; offset++) {
                let next = index + offset;
                if (loop.checked && info.state === "done") {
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
                details.textContent = source + preview + " · " + (index + 1) + " / " + info.total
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
                if (!loop.checked) {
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

        async function open(chosen) {
            close();
            const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
                byte => byte.toString(16).padStart(2, "0")).join("");
            const owner = { id, abort: new AbortController(), images: new Map(), info: {} };
            session = owner;
            index = 0;
            setPlaying(true);
            scrub.max = scrub.value = "0";
            details.textContent = "";
            name.textContent = chosen.name;
            context.clearRect(0, 0, canvas.width, canvas.height);
            status.textContent = "Uploading…";
            const signal = owner.abort.signal;
            const params = new URLSearchParams({
                quality: Math.round(settings("jpeg_quality")),
                resolution: Math.round(settings("max_resolution")),
            });
            try {
                const upload = await api.fetchApi(route(id) + "?" + params, { method: "POST", body: chosen, signal });
                if (!upload.ok) throw Error(await upload.text());
                while (session === owner) {
                    const response = await api.fetchApi(route(id), { signal });
                    if (!response.ok) throw Error(await response.text());
                    owner.info = await response.json();
                    if (session !== owner) return;
                    const { state, ready, total, error } = owner.info;
                    if (state === "error") throw Error(error);
                    status.textContent = state === "encoding" ? "Preparing frames " + ready + " / " + total
                        : { queued: "Waiting for TAEH3…", decoding: "Decoding with TAEH3…", done: "" }[state];
                    update();
                    if (state === "done") break;
                    await new Promise(resolve => setTimeout(resolve, 180));
                }
            } catch (error) {
                if (session !== owner) return;
                setPlaying(false);
                status.textContent = error.message;
                close();
            }
        }

        file.onchange = () => {
            selected = file.files[0];
            file.value = "";
            if (selected) open(selected);
        };
        for (const key of ["jpeg_quality", "max_resolution"]) {
            const widget = node.widgets.find(item => item.name === key);
            if (!widget) continue;
            const previous = widget.callback;
            widget.callback = function (...args) {
                previous?.apply(this, args);
                if (selected) open(selected);
            };
        }
        const previous = node.onRemoved;
        node.onRemoved = function (...args) {
            disposed = true;
            cancelAnimationFrame(animation);
            close();
            return previous?.apply(this, args);
        };
    },
});
