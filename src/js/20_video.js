// =========================================================================
// VIDEO EXPORT — bubble chart and rankings through the years, as MP4 or GIF
//     Frames are drawn by 20_video_scenes.js and encoded in the browser: MP4 by the browser's own
//     encoder (WebCodecs), which is faster than playing the video. Nothing is uploaded.
//     The two small libraries that write the files are only downloaded when they are needed.
// =========================================================================
const MP4_LIBRARY = "https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.min.mjs";
const GIF_LIBRARY = "https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js";

// Size of the drawing, and how much larger an MP4 is
const VIDEO_SHAPES = [
  { id: "wide", label: "Wide", w: 800, h: 450, scale: 2.4 }, // 1920 x 1080
  { id: "square", label: "Square", w: 540, h: 540, scale: 2 }, // 1080 x 1080
  { id: "tall", label: "Tall", w: 405, h: 720, scale: 8 / 3 } // 1080 x 1920
];
const VIDEO_LENGTHS = [10, 20, 30, 60].map(seconds => ({ id: seconds, label: `${seconds} s` }));
const STILL_START = 0.6; // seconds on the first and the last year
const STILL_END = 1.8;
const MP4_FPS = 30;
const GIF_DELAY = 80; // milliseconds: 12.5 frames a second keeps the file small
// Baseline first: it plays everywhere, and never stores frames out of order, as Firefox does in the others
const H264_PROFILES = ["avc1.42e028", "avc1.4d0028", "avc1.640028"]; // baseline, main, high; all up to 1920 x 1080

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The browser's settings for an H.264 video of this size, or null if it cannot make one
async function mp4Settings(width, height) {
  if (!window.VideoEncoder) return null;
  for (const codec of H264_PROFILES) {
    const config = { codec, width, height, bitrate: 3.5e6, framerate: MP4_FPS, avc: { format: "avc" } };
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch (_) { /* the next one */ }
  }
  return null;
}

// Firefox (155) writes the first byte of both parameter sets twice in the header of the video, which
// strict players refuse. The byte after it is never the same in a correct header.
function repairedHeader(description) {
  const old = new Uint8Array(description.buffer || description, description.byteOffset || 0, description.byteLength);
  const out = Array.from(old.slice(0, 5));
  let at = 5;
  [0x1f, 0xff].forEach(mask => { // the sequence parameter sets, then the picture parameter sets
    const count = old[at] & mask;
    out.push(old[at++]);
    for (let i = 0; i < count; i++) {
      const length = old[at] * 256 + old[at + 1];
      let set = Array.from(old.slice(at + 2, at + 2 + length));
      if (set[0] === set[1]) set = set.slice(1);
      out.push(set.length >> 8, set.length & 255, ...set);
      at += 2 + length;
    }
  });
  return new Uint8Array([...out, ...old.slice(at)]);
}

// Both encoders call draw(share of the whole time) for every frame, and stop with "cancelled" if asked to
async function encodeMp4(canvas, seconds, draw, job) {
  const config = await mp4Settings(canvas.width, canvas.height);
  if (!config) throw new Error("no H.264 encoder");
  const { Muxer, ArrayBufferTarget } = await import(MP4_LIBRARY);
  const muxer = new Muxer({
    target: new ArrayBufferTarget(), fastStart: "in-memory",
    video: { codec: "avc", width: canvas.width, height: canvas.height, frameRate: MP4_FPS }
  });
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const header = meta && meta.decoderConfig && meta.decoderConfig.description;
      muxer.addVideoChunk(chunk, header ? { ...meta, decoderConfig: { ...meta.decoderConfig, description: repairedHeader(header) } } : meta);
    },
    error: e => { failure = e; }
  });
  encoder.configure(config);
  const count = Math.round(seconds * MP4_FPS);
  try {
    for (let i = 0; i < count; i++) {
      draw(i / (count - 1));
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / MP4_FPS), duration: Math.round(1e6 / MP4_FPS) });
      encoder.encode(frame, { keyFrame: i % (2 * MP4_FPS) === 0 });
      frame.close();
      if (i % 5 === 0) await wait(0); // lets the page react
      while (encoder.encodeQueueSize > 5 && !failure) await wait(5);
      if (failure) throw failure;
      if (job.cancelled) throw new Error("cancelled");
      job.progress((i + 1) / count);
    }
    await encoder.flush();
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  if (failure) throw failure;
  muxer.finalize();
  return new Blob([muxer.target.buffer], { type: "video/mp4" });
}

async function encodeGif(canvas, seconds, draw, job) {
  const { GIFEncoder, quantize, applyPalette } = await import(GIF_LIBRARY);
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  const pixels = () => ctx.getImageData(0, 0, width, height).data;
  const count = Math.round(seconds * 1000 / GIF_DELAY);

  // One palette for the whole GIF, from a few moments of it; its last place is for "as before"
  const moments = [0, 0.3, 0.6, 1];
  const samples = new Uint8Array(moments.length * width * height * 4);
  moments.forEach((moment, i) => {
    draw(moment);
    samples.set(pixels(), i * width * height * 4);
  });
  const palette = quantize(samples, 255, { format: "rgb565" });
  const unchanged = palette.length;
  palette.push([255, 0, 255]);

  const gif = GIFEncoder();
  let before = null;
  for (let i = 0; i < count; i++) {
    draw(i / (count - 1));
    const now = applyPalette(pixels(), palette.slice(0, unchanged), "rgb565");
    // Only the pixels that changed are written again: the file is several times smaller
    const frame = before ? now.map((color, p) => (color === before[p] ? unchanged : color)) : now;
    gif.writeFrame(frame, width, height, {
      palette: before ? undefined : palette, delay: GIF_DELAY, repeat: 0,
      transparent: !!before, transparentIndex: unchanged, dispose: 1
    });
    before = now;
    if (job.cancelled) throw new Error("cancelled");
    job.progress((i + 1) / count);
    await wait(0);
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: "image/gif" });
}

// ---- The window with the preview and the choices ----
const videoEl = makeEl("div", "help-overlay video-overlay");
videoEl.setAttribute("role", "dialog");
videoEl.setAttribute("aria-label", "Video of the chart");
document.body.appendChild(videoEl);
let closeVideo = () => {};

async function openVideo(st) {
  if (!st.view) return;
  closePhonePanel();
  closeVideo();
  stopPlay();
  const scene = { bubble: bubbleScene, rank: rankScene, dist: distScene }[st.kind](st);
  const allYears = scene.years;
  if (allYears.length < 2) {
    showToast("This indicator has data for one year only");
    return;
  }
  const hasMp4 = !!await mp4Settings(1080, 1920);
  const choice = {
    format: hasMp4 ? "mp4" : "gif",
    shape: phone.on ? "tall" : "wide",
    first: allYears[0],
    last: allYears[allYears.length - 1],
    length: allYears.length < 25 ? 10 : st.kind === "rank" ? 30 : 20 // bars need more time to be read
  };
  let isOpen = true;
  let job = null; // while a file is made
  let resultUrl = null;
  let previewStart = 0;
  let version = 0; // of the choices: an older frame that was still being prepared is not used

  const win = makeEl("div", "help-win video-win");
  const head = makeEl("div", "help-head", makeEl("span", "", "Video of the chart"));
  const closeBtn = makeEl("button", "popup-close", "×");
  closeBtn.title = "Close";
  head.append(closeBtn);
  const body = makeEl("div", "video-body");
  const stage = makeEl("div", "video-stage");
  const options = makeEl("div", "video-options");
  const actions = makeEl("div", "video-actions");
  body.append(stage, options, actions);
  win.append(head, body);
  videoEl.replaceChildren(win);
  videoEl.classList.add("open");

  closeVideo = () => {
    isOpen = false;
    if (job) job.cancelled = true;
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    videoEl.classList.remove("open");
    videoEl.replaceChildren();
    closeVideo = () => {};
  };
  closeBtn.addEventListener("click", () => closeVideo());

  // ---- Preview: the same frames, in the size of the window ----
  const preview = document.createElement("canvas");
  let frame = null;
  const shape = () => VIDEO_SHAPES.find(s => s.id === choice.shape);
  // Share of the whole time -> position in the years, with a pause at both ends
  const positionAt = share => {
    const moving = (share * choice.length - STILL_START) / (choice.length - STILL_START - STILL_END);
    return Math.max(0, Math.min(1, moving)) * (scene.years.length - 1);
  };
  const paint = (canvas, scale, layout, share) => {
    const ctx = canvas.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawFrame(ctx, scene, layout, positionAt(share));
  };

  async function refresh() {
    const mine = ++version;
    frame = null;
    scene.years = d3.range(choice.first, choice.last + 1);
    const { w, h } = shape();
    const shown = Math.min((stage.clientWidth || 300) / w, window.innerHeight * 0.5 / h);
    const scale = shown * Math.min(2, window.devicePixelRatio || 1);
    preview.width = Math.round(w * scale);
    preview.height = Math.round(h * scale);
    preview.style.width = `${Math.round(w * shown)}px`;
    const layout = await frameOf(scene, w, h, scale);
    if (mine !== version || !isOpen) return;
    frame = { layout, scale };
    previewStart = performance.now();
    if (!stage.contains(preview)) stage.replaceChildren(preview);
  }
  (function loop() {
    if (!isOpen) return;
    if (frame && !job && !resultUrl) paint(preview, frame.scale, frame.layout, (performance.now() - previewStart) / 1000 / choice.length % 1);
    requestAnimationFrame(loop);
  })();

  // ---- Choices ----
  const change = (name, value) => {
    choice[name] = value;
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = null;
    refresh();
    showActions();
  };
  const yearSelect = name => {
    const select = makeEl("select", "tc-select");
    select.setAttribute("aria-label", name === "first" ? "First year" : "Last year");
    const [from, to] = name === "first" ? [0, -1] : [1, undefined]; // at least one step between the two
    allYears.slice(from, to).forEach(year => select.append(new Option(year, year, false, year === choice[name])));
    select.addEventListener("change", () => {
      const year = +select.value;
      if (name === "first") choice.last = Math.max(choice.last, year + 1);
      else choice.first = Math.min(choice.first, year - 1);
      change(name, year);
      years.forEach((box, i) => { box.value = choice[i ? "last" : "first"]; });
    });
    return select;
  };
  const years = [yearSelect("first"), yearSelect("last")];
  const formats = [{ id: "mp4", label: "MP4" }, { id: "gif", label: "GIF" }];
  options.append(
    optionLine("Format", hasMp4 ? segmented(formats, choice.format, id => change("format", id)) : makeEl("span", "", "GIF (no MP4 in this browser)")),
    optionLine("Shape", segmented(VIDEO_SHAPES, choice.shape, id => change("shape", id))),
    optionLine("Years", years[0], "–", years[1]),
    optionLine("Length", segmented(VIDEO_LENGTHS, choice.length, id => change("length", id)))
  );

  // ---- Making the file, then saving or sharing it ----
  const button = (label, isMain, run) => {
    const b = makeEl("button", `video-btn${isMain ? " main" : ""}`, label);
    b.addEventListener("click", run);
    return b;
  };
  function showActions(blob = null) {
    options.inert = !!job;
    if (job) {
      const bar = makeEl("div", "video-progress", makeEl("i", ""));
      const text = makeEl("span", "video-note", "Starting…");
      job.progress = share => {
        bar.firstChild.style.width = `${(100 * share).toFixed(1)}%`;
        setText(text, `${Math.floor(100 * share)}%`);
      };
      actions.replaceChildren(bar, text, button("Cancel", false, () => { job.cancelled = true; }));
      return;
    }
    if (!blob) {
      actions.replaceChildren(makeEl("span", "video-note", "Made on your device, nothing is uploaded"),
        button(`Create ${choice.format.toUpperCase()}`, true, create));
      return;
    }
    const name = `${slug(`${scene.title} ${choice.first}-${choice.last}`)}.${choice.format}`;
    const file = new File([blob], name, { type: blob.type });
    const buttons = [button("Save", true, () => {
      downloadBlob(blob, name);
      showToast(`Saved ${name}`);
    })];
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      buttons.unshift(button("Share…", false, () => navigator.share({ files: [file], title: scene.title }).catch(() => {})));
    }
    actions.replaceChildren(makeEl("span", "video-note", `${(blob.size / 1e6).toFixed(1)} MB`), ...buttons);
  }

  async function create() {
    const { w, h, scale: large } = shape();
    const isMp4 = choice.format === "mp4";
    const scale = isMp4 ? large : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d", { willReadFrequently: !isMp4 });
    job = { cancelled: false, progress() {} };
    const mine = job;
    showActions();
    let blob = null;
    try {
      const layout = await frameOf(scene, w, h, scale);
      let drawn = 0;
      blob = await (isMp4 ? encodeMp4 : encodeGif)(canvas, choice.length, share => {
        paint(canvas, scale, layout, share);
        if (drawn++ % 6) return; // the preview follows
        const ctx = preview.getContext("2d");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
      }, mine);
    } catch (e) {
      if (e.message !== "cancelled") {
        console.warn("Video export:", e);
        showToast(isMp4 && hasMp4 ? "The video could not be made here. Try GIF." : "The file could not be made in this browser");
      }
    }
    if (!isOpen) return;
    job = null;
    if (blob) {
      resultUrl = URL.createObjectURL(blob);
      const result = document.createElement(isMp4 ? "video" : "img");
      if (isMp4) Object.assign(result, { controls: true, autoplay: true, loop: true, muted: true, playsInline: true });
      result.src = resultUrl;
      result.style.width = preview.style.width;
      stage.replaceChildren(result);
    } else {
      refresh();
    }
    showActions(blob);
  }

  showActions();
  refresh();
}
videoEl.addEventListener("pointerdown", e => { if (e.target === videoEl) closeVideo(); });
