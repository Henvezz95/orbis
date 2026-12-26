// =========================================================================
// DOWNLOADS — the files beside the page and the answers of the data services, and how much
//     of each has arrived. No service says how large its answer will be: the World Bank gives
//     the number of its rows, and the other sizes are known when the page is built (they are
//     sizes after unpacking, because that is what a page gets to see).
// =========================================================================
const arrived = new Map(); // key of an indicator or a list of places -> share, from 0 to 1; nothing while waiting
const percentText = key => (arrived.has(key) ? `${Math.round(arrived.get(key) * 100)}%` : "");

// ---- Reading an answer piece by piece. A meter turns the pieces into the share that is here. ----
const sizeMeter = size => {
  let read = 0;
  return (_, bytes) => (read += bytes) / size;
};
const worldBankMeter = () => {
  let total = 0;
  let rows = 0;
  return text => {
    total = total || Number((/"total":(\d+)/.exec(text) || [])[1]);
    rows += text.split('"countryiso3code"').length - 1;
    return rows / total;
  };
};

async function readText(resp, meter, key) {
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  for (let piece = await reader.read(); !piece.done; piece = await reader.read()) {
    parts.push(decoder.decode(piece.value, { stream: true }));
    const share = meter(parts[parts.length - 1], piece.value.length);
    // A size can be slightly out of date: only the end of the answer makes it complete
    if (Number.isFinite(share)) reportProgress(key, Math.min(0.99, share));
  }
  reportProgress(key, 1);
  return parts.join("");
}

// key: whose progress it is; without one, nobody is waiting for it
async function download(url, sourceName, { key = null, meter = () => NaN, seconds = 30 } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), seconds * 1000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) throw new Error(`${sourceName} answered HTTP ${resp.status}`);
    return await readText(resp, meter, key);
  } catch (err) {
    if (err.name === "AbortError") throw new Error("the request timed out");
    if (err instanceof TypeError) throw new Error(`${sourceName} could not be reached (offline or blocked)`);
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

// The files sit beside the page; a copy opened from disk uses the public ones
async function fetchBesidePage(name, key = null) {
  const site = document.querySelector('meta[property="og:url"]').content;
  const [size, version] = BUNDLE.files[name];
  const file = `${name}?v=${version}`; // changes with the content, so a saved copy is never an old one
  for (const url of [file, `${site}${file}`]) {
    try {
      const resp = await fetch(url);
      if (resp.ok) return JSON.parse(await readText(resp, sizeMeter(size), key));
    } catch (_) {
      // Try the next address
    }
  }
  throw new Error("the data could not be downloaded");
}

// ---- What the user sees ----
const PROGRESS_BAR = '<div class="progress waiting" role="progressbar" aria-label="Download" aria-valuemin="0" aria-valuemax="100"><i></i></div>';
let bannerKey = null; // whose progress the message over the globe shows

function reportProgress(key, share) {
  if (key === null) return;
  arrived.set(key, share);
  if (key === bannerKey) showProgress();
  if (key === activeMetric.dataKey) updateStatus(); // newer values for it, in the background
}

function showProgress() {
  const share = arrived.get(bannerKey);
  const bar = initBanner.querySelector(".progress");
  bar.classList.toggle("waiting", share === undefined);
  bar.style.setProperty("--share", share || 0);
  if (share === undefined) bar.removeAttribute("aria-valuenow"); // not known yet
  else bar.setAttribute("aria-valuenow", Math.round(share * 100));
  initBanner.querySelector(".progress-note").textContent = share === undefined ? "Waiting for the answer…" : share < 1 ? percentText(bannerKey) : "Reading the values…";
}

// In the middle of the globe, which moves when a sheet or a docked window opens
function placeBanner({ cx, cy }) {
  Object.assign(initBanner.style, { left: `${cx}px`, top: `${Math.max(cy, 130)}px` });
}

// A message over the globe while work() downloads something and reports it under this key
async function withBanner(key, text, work) {
  bannerKey = key;
  initBanner.innerHTML = `<div class="progress-text"></div>${PROGRESS_BAR}<div class="progress-note"></div>`;
  initBanner.querySelector(".progress-text").textContent = text;
  showProgress();
  placeBanner(globeFrame());
  initBanner.style.display = "block";
  try {
    return await work();
  } finally {
    arrived.delete(key);
    if (bannerKey === key) {
      bannerKey = null;
      initBanner.style.display = "none";
    }
  }
}

// Before long work, so that the message is on screen meanwhile
const untilShown = () => new Promise(resolve => { setTimeout(resolve, 40); });
