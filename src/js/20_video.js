// =========================================================================
// VIDEO FILES — bubble chart, rankings and distribution through the years, as MP4 or GIF
//     The save window (20_save_window.js) asks for them, 20_video_scenes.js draws the frames, and the
//     browser encodes them: MP4 with its own encoder (WebCodecs), which is faster than playing the video.
//     Nothing is uploaded.
//     The two small libraries that write the files are only downloaded when they are needed.
// =========================================================================
const MP4_LIBRARY = "https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.min.mjs";
const GIF_LIBRARY = "https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js";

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
