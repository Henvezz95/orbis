// =========================================================================
// SAVE WINDOW — a chart or the map as PNG, JPG or SVG, and charts that play through the years as MP4 or GIF
//     Shows a preview of the file for every choice, and remembers the choices for the next time.
//     Pictures come from 20_pictures.js, videos from 20_video.js. Nothing is uploaded.
// =========================================================================
const FORMATS = [
  { id: "png", label: "PNG", type: "image/png", title: "Sharp, for slides and documents" },
  { id: "jpg", label: "JPG", type: "image/jpeg", title: "For sites that do not take PNG" },
  { id: "svg", label: "SVG", type: "image/svg+xml", title: "Sharp at any size, editable in drawing programs" },
  { id: "mp4", label: "MP4", isVideo: true, title: "Video through the years" },
  { id: "gif", label: "GIF", isVideo: true, title: "Moving picture through the years" }
];
// Sizes of the drawing; the file has more pixels. Without a size: as it is on the page
const SHAPES = [
  { id: "shown", label: "As shown" },
  { id: "wide", label: "16:9", w: 800, h: 450 },
  { id: "classic", label: "4:3", w: 680, h: 510 },
  { id: "square", label: "1:1", w: 540, h: 540 },
  { id: "tall", label: "9:16", w: 405, h: 720 }
];
const PICTURE_SIZES = [720, 1080, 1440, 2160]; // pixels of the shorter side
const VIDEO_SIZE = 1080;
const VIDEO_LENGTHS = [10, 20, 30, 60].map(seconds => ({ id: seconds, label: `${seconds} s` }));
const STILL_START = 0.6; // seconds on the first and the last year
const STILL_END = 1.8;
const SAVE_STORE = "orbis.save";
const pictureWord = st => (st && st.kind ? "Image or video" : "Image");

const saveEl = makeEl("div", "help-overlay save-overlay");
saveEl.setAttribute("role", "dialog");
document.body.appendChild(saveEl);
let closeSaveWindow = () => {};

function storedChoices() {
  if (lesson) return {}; // the guide shows it as it is the first time
  try {
    return JSON.parse(localStorage.getItem(SAVE_STORE)) || {};
  } catch (_) {
    return {};
  }
}

// "st" is a chart window, or null for the map
async function openSaveWindow(st) {
  if (st && !st.chartBox.querySelector("svg")) {
    showToast("Nothing to save in this window");
    return;
  }
  if (!st && !currentMap()) {
    showToast("The map is not ready yet");
    return;
  }
  closePhonePanel();
  closeSaveWindow();
  stopPlay();
  // The first frame of a video, drawn before anything is chosen, says which years there are
  const makeScene = theme => ({ bubble: bubbleScene, rank: rankScene, dist: distScene }[st.kind](st, theme));
  const allYears = st && st.kind && st.view ? makeScene("light").years : [];
  const hasMp4 = allYears.length > 1 && !!await mp4Settings(1080, 1920);
  const formats = FORMATS.filter(f => !f.isVideo || (allYears.length > 1 && (f.id === "gif" || hasMp4)));

  const pick = (options, ...wanted) => wanted.find(id => options.some(o => o.id === id)) || options[0].id;
  const stored = storedChoices();
  const choice = {
    format: pick(formats, stored.format, stored.picture),
    picture: pick(FORMATS.filter(f => !f.isVideo), stored.picture), // the last one that was not a video
    pictureShape: pick(SHAPES, stored.pictureShape),
    videoShape: pick(SHAPES.slice(1), stored.videoShape, phone.on ? "tall" : "wide"),
    size: PICTURE_SIZES.includes(stored.size) ? stored.size : 1080,
    theme: stored.theme === "dark" ? "dark" : "light",
    transparent: !!stored.transparent,
    first: allYears[0],
    last: allYears[allYears.length - 1],
    length: allYears.length < 25 ? 10 : st.kind === "rank" ? 30 : 20 // bars need more time to be read
  };
  const store = () => {
    if (lesson) return;
    const { format, picture, pictureShape, videoShape, size, theme, transparent } = choice;
    try {
      localStorage.setItem(SAVE_STORE, JSON.stringify({ format, picture, pictureShape, videoShape, size, theme, transparent }));
    } catch (_) { /* not remembered */ }
  };

  let isOpen = true;
  let shown = null; // what the preview shows: { picture } or { scene, layout, scale }
  let job = null; // while a video is made
  let result = null; // the file, once made: { blob, name }
  let resultUrl = null;
  let previewStart = 0;
  let version = 0; // of the choices: an older preview that was still being prepared is not used

  const win = makeEl("div", "help-win save-win");
  const head = makeEl("div", "help-head", makeEl("span", "", st ? pictureWord(st) : "Image of the map"));
  saveEl.setAttribute("aria-label", head.textContent);
  const closeBtn = makeEl("button", "popup-close", "×");
  closeBtn.title = "Close";
  head.append(closeBtn);
  const [body, stage, options, actions] = ["body", "stage", "options", "actions"].map(name => makeEl("div", `save-${name}`));
  const linkButton = makeEl("button", "save-btn", canShareLinks() ? "Share link…" : "Copy link");
  linkButton.addEventListener("click", () => sharePart(st));
  const link = makeEl("div", "save-actions save-link", makeEl("span", "save-note", `Or a link that opens only this ${st ? "chart" : "map"} in the app`));
  link.append(linkButton);
  body.append(stage, options, actions, link);
  win.append(head, body);
  saveEl.replaceChildren(win);
  saveEl.classList.add("open");

  const forget = () => {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    [result, resultUrl] = [null, null];
  };
  closeSaveWindow = () => {
    isOpen = false;
    if (job) job.cancelled = true;
    forget();
    saveEl.classList.remove("open");
    saveEl.replaceChildren();
    closeSaveWindow = () => {};
  };
  closeBtn.addEventListener("click", () => closeSaveWindow());

  const format = () => FORMATS.find(f => f.id === choice.format);
  const shape = () => SHAPES.find(s => s.id === (format().isVideo ? choice.videoShape : choice.pictureShape));
  const isTransparent = () => choice.transparent && ["png", "svg"].includes(choice.format);

  // ---- Preview: the same picture or frames, in the size of the window ----
  const preview = document.createElement("canvas");
  // Share of the whole time -> position in the years, with a pause at both ends
  const positionAt = (share, scene) => {
    const moving = (share * choice.length - STILL_START) / (choice.length - STILL_START - STILL_END);
    return Math.max(0, Math.min(1, moving)) * (scene.years.length - 1);
  };
  const paintFrame = (canvas, { scene, layout, scale }, share) => {
    const ctx = canvas.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawFrame(ctx, scene, layout, positionAt(share, scene));
  };
  const sceneNow = () => {
    const scene = makeScene(choice.theme);
    scene.years = d3.range(choice.first, choice.last + 1);
    return scene;
  };

  async function refresh() {
    const mine = ++version;
    forget();
    let next;
    if (format().isVideo) next = { scene: sceneNow() };
    else {
      const wanted = { shape: shape(), theme: choice.theme, transparent: isTransparent() };
      next = { picture: st ? chartPicture(st, wanted) : mapPicture(wanted) };
    }
    const { width: w, height: h } = next.picture || { width: shape().w, height: shape().h };
    const size = Math.min((stage.clientWidth || 300) / w, window.innerHeight * 0.46 / h);
    const scale = size * Math.min(2, window.devicePixelRatio || 1);
    const canvas = document.createElement("canvas"); // the old preview stays until this one is ready
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    try {
      if (next.picture) await next.picture.paint(canvas.getContext("2d"), scale);
      else Object.assign(next, { scale, layout: await frameOf(next.scene, w, h, scale) });
    } catch (e) {
      console.warn("Preview:", e);
      if (mine === version && isOpen) showToast("This browser cannot make a picture of it");
      return;
    }
    if (mine !== version || !isOpen) return;
    shown = next;
    preview.width = canvas.width;
    preview.height = canvas.height;
    preview.style.width = `${Math.round(w * size)}px`;
    preview.classList.toggle("transparent", isTransparent());
    preview.classList.toggle("on-dark", isTransparent() && choice.theme === "dark");
    preview.getContext("2d").drawImage(canvas, 0, 0);
    previewStart = performance.now();
    if (!stage.contains(preview)) stage.replaceChildren(preview);
    stage.dataset.shows = [choice.format, shape().id, choice.theme].join(" "); // for the tests
    showSize();
    showActions();
  }
  (function loop() {
    if (!isOpen) return;
    if (shown && shown.scene && format().isVideo && !job && !result) paintFrame(preview, shown, (performance.now() - previewStart) / 1000 / choice.length % 1);
    requestAnimationFrame(loop);
  })();

  // ---- Choices ----
  const change = (name, value) => {
    choice[name] = value;
    if (!format().isVideo) choice.picture = choice.format;
    store();
    if (name === "format") showOptions();
    refresh();
    showActions();
  };
  const pixels = side => { // width and height of the file
    const { width, height } = (shown && shown.picture) || { width: shape().w, height: shape().h };
    const scale = side / Math.min(width, height);
    return [Math.round(width * scale), Math.round(height * scale)];
  };
  const sizeText = ([w, h]) => `${w} × ${h} px`;
  let sizeBox = null;
  function showSize() { // the size in pixels depends on the shape
    if (!sizeBox) return;
    if (choice.format === "svg") sizeBox.replaceChildren(makeEl("span", "", "sharp at any size"));
    else if (format().isVideo) {
      sizeBox.replaceChildren(makeEl("span", "", sizeText(choice.format === "mp4" ? pixels(VIDEO_SIZE) : [shape().w, shape().h])));
    } else {
      const select = makeEl("select", "tc-select");
      select.setAttribute("aria-label", "Size in pixels");
      PICTURE_SIZES.forEach(side => select.append(new Option(sizeText(pixels(side)), side, false, side === choice.size)));
      select.addEventListener("change", () => {
        choice.size = +select.value;
        forget();
        store();
      });
      sizeBox.replaceChildren(select);
    }
  }
  const shapeButtons = () => {
    const group = segmented(format().isVideo ? SHAPES.slice(1) : SHAPES, shape().id, id => change(format().isVideo ? "videoShape" : "pictureShape", id));
    group.classList.add("save-shapes");
    Array.from(group.children).reverse().forEach((button, i) => { // the last ones are the same for pictures and videos
      const { w, h } = SHAPES[SHAPES.length - 1 - i];
      const icon = makeEl("i", w ? "" : "as-shown");
      icon.style.width = `${w ? Math.round(14 * w / Math.max(w, h)) : 14}px`;
      icon.style.height = `${w ? Math.round(14 * h / Math.max(w, h)) : 10}px`;
      button.prepend(icon);
    });
    return group;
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
      options.querySelectorAll("[data-year]").forEach(box => { box.value = choice[box.dataset.year]; });
    });
    select.dataset.year = name;
    return select;
  };
  function showOptions() {
    sizeBox = makeEl("span", "save-size");
    const formatButtons = segmented(formats, choice.format, id => change("format", id));
    formats.forEach((f, i) => { formatButtons.children[i].title = f.title; });
    const colors = [segmented([{ id: "light", label: "Light" }, { id: "dark", label: "Dark" }], choice.theme, id => change("theme", id))];
    if (["png", "svg"].includes(choice.format)) {
      const see = toggleButton("Transparent", choice.transparent, on => change("transparent", on));
      see.title = "Without background, to put on a coloured slide";
      colors.push(see);
    }
    options.replaceChildren(
      optionLine("Format", formatButtons),
      optionLine("Shape", shapeButtons()),
      optionLine("Colours", ...colors),
      optionLine("Size", sizeBox)
    );
    if (format().isVideo) {
      options.append(
        optionLine("Years", yearSelect("first"), "–", yearSelect("last")),
        optionLine("Length", segmented(VIDEO_LENGTHS, choice.length, id => change("length", id)))
      );
    }
    showSize();
  }

  // ---- Making the file, then saving or sharing it ----
  const button = (label, isMain, run) => {
    const b = makeEl("button", `save-btn${isMain ? " main" : ""}`, label);
    b.addEventListener("click", run);
    return b;
  };
  const save = () => {
    downloadBlob(result.blob, result.name);
    showToast(`Saved ${result.name}`);
  };
  const share = async () => {
    try {
      await navigator.share({ files: [new File([result.blob], result.name, { type: result.blob.type })], title: result.title });
    } catch (e) { // some browsers forget the tap while the picture is made
      if (e.name === "NotAllowedError") showToast("Ready: tap Share again");
    }
  };
  const canShare = type => !!navigator.canShare && navigator.canShare({ files: [new File(["x"], "x", { type })] });

  function showActions() {
    options.inert = !!job;
    if (job) {
      const bar = makeEl("div", "save-progress", makeEl("i", ""));
      const text = makeEl("span", "save-note", "Starting…");
      job.progress = share => {
        bar.firstChild.style.width = `${(100 * share).toFixed(1)}%`;
        setText(text, `${Math.floor(100 * share)}%`);
      };
      actions.replaceChildren(bar, text, button("Cancel", false, () => { job.cancelled = true; }));
      return;
    }
    const isVideo = format().isVideo;
    if (isVideo && !result) {
      actions.replaceChildren(makeEl("span", "save-note", "Made on your device, nothing is uploaded"),
        button(`Create ${format().label}`, true, createVideo));
      return;
    }
    // A picture is made at the moment it is saved or shared
    const buttons = [button(isVideo ? "Save" : `Save ${format().label}`, true, () => (isVideo ? save() : withPicture(save)))];
    if (canShare(isVideo ? result.blob.type : format().type)) buttons.unshift(button("Share…", false, () => (isVideo ? share() : withPicture(share))));
    actions.replaceChildren(makeEl("span", "save-note", isVideo ? `${(result.blob.size / 1e6).toFixed(1)} MB` : "Made on your device, nothing is uploaded"), ...buttons);
  }

  async function withPicture(use) {
    if (!shown || !shown.picture) return;
    if (!result) {
      const mine = version;
      const { picture } = shown;
      const { id, type } = format();
      const blob = await pictureBlob(picture, id, type, choice.size, choice.theme).catch(e => console.warn("Picture:", e));
      if (mine !== version || !isOpen) return;
      if (!blob) {
        showToast("The file could not be made in this browser. Try a smaller size.");
        return;
      }
      result = { blob, name: `${picture.name}.${id}`, title: picture.title };
    }
    use();
  }

  async function createVideo() {
    const isMp4 = choice.format === "mp4";
    const { w, h } = shape();
    const scale = isMp4 ? VIDEO_SIZE / Math.min(w, h) : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext("2d", { willReadFrequently: !isMp4 });
    job = { cancelled: false, progress() {} };
    const mine = job;
    const scene = sceneNow();
    showActions();
    let blob = null;
    try {
      const large = { scene, scale, layout: await frameOf(scene, w, h, scale) };
      let drawn = 0;
      blob = await (isMp4 ? encodeMp4 : encodeGif)(canvas, choice.length, share => {
        paintFrame(canvas, large, share);
        if (drawn++ % 6) return; // the preview follows
        const ctx = preview.getContext("2d");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
      }, mine);
    } catch (e) {
      if (e.message !== "cancelled") {
        console.warn("Video export:", e);
        showToast(isMp4 ? "The video could not be made here. Try GIF." : "The file could not be made in this browser");
      }
    }
    if (!isOpen) return;
    job = null;
    if (blob) {
      result = { blob, name: `${slug(`${scene.title} ${choice.first}-${choice.last}`)}.${choice.format}`, title: scene.title };
      resultUrl = URL.createObjectURL(blob);
      const player = document.createElement(isMp4 ? "video" : "img");
      if (isMp4) Object.assign(player, { controls: true, autoplay: true, loop: true, muted: true, playsInline: true });
      player.src = resultUrl;
      player.style.width = preview.style.width;
      stage.replaceChildren(player);
    } else {
      refresh();
    }
    showActions();
  }

  showOptions();
  showActions();
  refresh();
}

// The file of a picture; "side" is the number of pixels of its shorter side
async function pictureBlob(picture, format, type, side, theme) {
  if (format === "svg") {
    const svg = picture.svg ? standaloneSvg(picture.svg, theme) : await mapSvg(picture);
    const text = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}\n`;
    return new Blob([text], { type });
  }
  const scale = side / Math.min(picture.width, picture.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  await picture.paint(canvas.getContext("2d"), scale);
  return new Promise(done => canvas.toBlob(done, type, 0.94));
}

saveEl.addEventListener("pointerdown", e => { if (e.target === saveEl) closeSaveWindow(); });
