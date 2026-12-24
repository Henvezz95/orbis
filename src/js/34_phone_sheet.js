// =========================================================================
// CHART SHEET — a panel under the globe, with one card per chart window
//     Drag the handle to any height in the range; pull it below the minimum to put
//     the charts away. While the sheet moves, the globe is only scaled with a CSS
//     transform; it is redrawn once, when the sheet settles.
// =========================================================================
const phSheet = byId("ph-sheet");
const phHandle = byId("ph-handle");
const phDots = byId("ph-dots");
const PEEK_HEIGHT = 40;     // what stays on screen when the charts are put away
const SHEET_MIN = 0.35;     // share of the screen height
const SHEET_MAX = 0.85;
const SHEET_MIN_PX = 215;
const FREE_FOR_MAP_PX = 104; // top row and year strip stay reachable at the maximum height
const SHEET_KEY = "orbis.sheet";
const HOLD_TIP_KEY = "orbis.hold-tip";

let sheetShare = 0.54; // chosen height, as a share of the screen
try {
  sheetShare = Math.max(SHEET_MIN, Math.min(SHEET_MAX, parseFloat(localStorage.getItem(SHEET_KEY)) || sheetShare));
} catch (_) {
  // Storage can be blocked; the default height is fine
}
let sheetHeight = 0;   // laid-out height; phone.visible is how much of it is on screen
let renderedHeight = 0; // height the charts were last drawn for
let sheetMotion = 0;   // id of the running animation

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const sheetCards = () => Array.from(popupsLayer.children).filter(el => el.style.display !== "none");
const windowOf = el => [...openWindows.values(), ...toolWindows.values()].find(st => st.el === el);

function sheetRange() {
  const { h } = stageSize();
  if (isSideways()) return { min: h, max: h };
  const max = Math.max(SHEET_MIN_PX, Math.min(h * SHEET_MAX, h - FREE_FOR_MAP_PX));
  return { min: Math.min(max, Math.max(SHEET_MIN_PX, h * SHEET_MIN)), max };
}

const restingHeight = () => (phone.sheet === "open" ? sheetHeight : phone.sheet === "peek" ? PEEK_HEIGHT : 0);

function setSheetHeight(px) {
  sheetHeight = Math.round(px);
  phSheet.style.height = `${sheetHeight}px`;
}

// Show `visible` px of the sheet, and scale the last drawn globe into the space above it
function placeSheet(visible) {
  phone.visible = visible;
  phSheet.style.transform = `translateY(${sheetHeight - visible}px)`;
  phStrip.style.transform = `translateY(${-visible}px)`;
  phHint.style.transform = `translate(-50%, ${-visible}px)`;
  const frame = phoneGlobeFrame(visible);
  const s = frame.scale / baseScale;
  const [x, y] = projection.translate();
  // Hardly any room left: let the map fade instead of squeezing it between the controls
  svg.style("opacity", Math.max(0, Math.min(1, (frame.free - 20) / 60)));
  stageEl.classList.toggle("map-hidden", frame.free < 70);
  svg.style("transform", `translate(${frame.cx - s * x}px, ${frame.cy - s * y}px) scale(${s})`);
}

function clearGlobePreview() {
  svg.style("transform", null);
  if (!phone.on) svg.style("opacity", null);
}

function startMoving() {
  phone.moving = true;
  sheetMotion++;
  stageEl.classList.add("sheet-moving");
}

function settleSheet() {
  phone.moving = false;
  stageEl.classList.remove("sheet-moving");
  phSheet.dataset.state = phone.sheet;
  clearGlobePreview();
  fitGlobe();
  redrawGlobe();
  if (renderedHeight !== sheetHeight) {
    renderedHeight = sheetHeight;
    [...openWindows.values(), ...toolWindows.values()].forEach(scheduleChartRerender);
  }
  const { min, max } = sheetRange();
  phHandle.setAttribute("aria-valuenow", String(Math.round((100 * phone.visible) / stageSize().h)));
  phHandle.setAttribute("aria-valuemin", String(Math.round((100 * min) / stageSize().h)));
  phHandle.setAttribute("aria-valuemax", String(Math.round((100 * max) / stageSize().h)));
  runPendingFocus();
}

function animateSheet(duration = 380) {
  startMoving();
  const motion = sheetMotion;
  const from = phone.visible;
  const to = restingHeight();
  phSheet.dataset.state = "moving";
  updateCarousel();
  if (reducedMotion.matches || Math.abs(to - from) < 1) duration = 0;
  let start = null;
  function step(now) {
    if (motion !== sheetMotion) return; // another movement took over
    start = start ?? now;
    const t = duration ? Math.min(1, (now - start) / duration) : 1;
    placeSheet(from + (to - from) * d3.easeCubicOut(t));
    if (t < 1) requestAnimationFrame(step);
    else settleSheet();
  }
  requestAnimationFrame(step);
}

function openSheet() {
  const { min, max } = sheetRange();
  if (phone.sheet !== "open") setSheetHeight(Math.max(min, Math.min(max, stageSize().h * sheetShare)));
  phone.sheet = "open";
  hintDone = true;
  renderPhoneHint();
  animateSheet();
}

function putSheetAway() {
  phone.sheet = "peek";
  animateSheet(300);
}

function layoutPhone() {
  sheetMotion++;
  phone.wide = stageSize().w >= WIDE_FROM && !isSideways();
  document.documentElement.classList.toggle("wide", phone.wide);
  stageEl.classList.toggle("sideways", isSideways());
  const { min, max } = sheetRange();
  setSheetHeight(Math.max(min, Math.min(max, stageSize().h * sheetShare)));
  placeSheet(restingHeight());
  settleSheet();
  updateCarousel();
  const active = activeCard();
  if (active) scrollToCard(active, false);
}

// Called whenever a chart window appears or disappears, and when the level changes
function windowsChanged() {
  if (!phone.on) updateDocks();
  if (!phone.on || lift) return;
  const count = sheetCards().length;
  updateCarousel();
  if (!count && phone.sheet !== "none") {
    phone.sheet = "none";
    animateSheet(300);
  } else if (count && phone.sheet === "none") {
    openSheet();
  }
  if (count > 1) showHoldTip();
}

// Once per device, with the second chart
function showHoldTip() {
  try {
    if (localStorage.getItem(HOLD_TIP_KEY)) return;
    localStorage.setItem(HOLD_TIP_KEY, "1");
  } catch (_) {
    return;
  }
  setTimeout(() => showToast("Tip: hold a chart to merge or move it"), 1200);
}

// ---- Dragging the sheet: by its handle, or vertically from a card's title area ----
function beginSheetDrag(event) {
  const { min, max } = sheetRange();
  const startY = event.clientY;
  const startVisible = phone.visible;
  let last = { y: event.clientY, t: event.timeStamp, speed: 0 };
  startMoving();
  phSheet.dataset.state = "moving";
  phHandle.classList.add("dragging");

  function onMove(e) {
    if (e.pointerId !== event.pointerId) return;
    const wanted = startVisible + startY - e.clientY;
    const dt = Math.max(1, e.timeStamp - last.t);
    last = { y: e.clientY, t: e.timeStamp, speed: 0.6 * ((e.clientY - last.y) / dt) + 0.4 * last.speed };
    if (wanted >= min) {
      const height = wanted <= max ? wanted : max + Math.min(18, (wanted - max) * 0.2);
      if (!isSideways()) setSheetHeight(height);
      placeSheet(Math.min(height, sheetHeight));
      const active = activeCard();
      if (active) (phone.wide ? sheetCards().filter(isCardInView) : [active]).forEach(el => scheduleChartRerender(windowOf(el)));
    } else {
      if (!isSideways()) setSheetHeight(min);
      placeSheet(Math.max(PEEK_HEIGHT, wanted));
    }
  }

  function onUp(e) {
    if (e.pointerId !== event.pointerId) return;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    phHandle.classList.remove("dragging");
    const flungDown = last.speed > 0.6 && phone.visible < min + 60;
    const low = phone.visible < min - (min - PEEK_HEIGHT) * 0.35;
    const flungUp = last.speed < -0.4;
    if (flungDown || (low && !flungUp)) {
      putSheetAway();
      return;
    }
    if (!isSideways()) {
      setSheetHeight(Math.max(min, Math.min(max, sheetHeight)));
      sheetShare = sheetHeight / stageSize().h;
      try {
        localStorage.setItem(SHEET_KEY, sheetShare.toFixed(3));
      } catch (_) {
        // Not remembered, and that is all
      }
    }
    phone.sheet = "open";
    animateSheet(180);
  }

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

phHandle.addEventListener("pointerdown", event => {
  if (event.target.closest("button")) return;
  let dragging = false;
  const startY = event.clientY;
  function onMove(e) {
    if (e.pointerId !== event.pointerId || Math.abs(e.clientY - startY) < 5) return;
    dragging = true;
    stop();
    beginSheetDrag(event);
  }
  function onUp(e) {
    if (e.pointerId !== event.pointerId) return;
    stop();
    if (!dragging && e.type === "pointerup") (phone.sheet === "open" ? putSheetAway : openSheet)();
  }
  function stop() {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
});

phHandle.addEventListener("keydown", event => {
  if (event.target !== phHandle || !["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Enter") {
    (phone.sheet === "open" ? putSheetAway : openSheet)();
    return;
  }
  const { min, max } = sheetRange();
  if (phone.sheet !== "open") openSheet();
  setSheetHeight(Math.max(min, Math.min(max, sheetHeight + (event.key === "ArrowUp" ? 40 : -40))));
  sheetShare = sheetHeight / stageSize().h;
  animateSheet(120);
});

// Older browsers without "overflow: clip" may scroll the stage to a focused element
stageEl.addEventListener("scroll", () => { stageEl.scrollTop = 0; });

// ---- The row of cards ----
// Scroll position that brings a card to the middle or, with two in view, to the left
const cardLeft = el => el.offsetLeft - (phone.wide ? 10 : (popupsLayer.clientWidth - el.offsetWidth) / 2);
const isCardInView = el => {
  const middle = el.offsetLeft + el.offsetWidth / 2 - popupsLayer.scrollLeft;
  return middle > 0 && middle < popupsLayer.clientWidth;
};

function activeCard() {
  let best = null;
  sheetCards().forEach(el => {
    const distance = Math.abs(cardLeft(el) - popupsLayer.scrollLeft);
    if (!best || distance < best.distance - 1) best = { el, distance };
  });
  return best && best.el;
}

function scrollToCard(el, smooth = true) {
  popupsLayer.scrollTo({ left: cardLeft(el), behavior: smooth && !reducedMotion.matches ? "smooth" : "instant" });
}

function revealCard(el) {
  if (lift) return;
  const wasOpen = phone.sheet === "open" && !phone.moving;
  if (phone.sheet !== "open") openSheet();
  scrollToCard(el, wasOpen);
  updateCarousel();
}

function showFirstCard() {
  const [first] = sheetCards();
  if (!first) return;
  scrollToCard(first, false);
  bringToFront(first);
}

function updateCarousel() {
  const cards = sheetCards();
  const active = activeCard();
  const isSolo = cards.length === 1;
  if (phSheet.classList.contains("solo") !== isSolo) {
    phSheet.classList.toggle("solo", isSolo);
    if (phone.on) allWindows().forEach(scheduleChartRerender); // the cards have another width
  }
  phStrip.classList.toggle("no-charts", !cards.length);
  const many = cards.length > 7;
  if (phone.sheet === "peek" || (many && cards.length)) {
    phDots.textContent = phone.sheet === "peek"
      ? `${cards.length} chart${cards.length === 1 ? "" : "s"}`
      : `${cards.indexOf(active) + 1}/${cards.length}`;
  } else {
    phDots.innerHTML = cards.length > (phone.wide ? 2 : 1)
      ? cards.map(el => `<i${(phone.wide ? isCardInView(el) : el === active) ? ' class="on"' : ""}></i>`).join("") : "";
  }
}

let carouselTimer = null;
popupsLayer.addEventListener("scroll", () => {
  if (!phone.on || lift) return;
  updateCarousel();
  scheduleArcs();
  clearTimeout(carouselTimer);
  carouselTimer = setTimeout(() => {
    const active = activeCard();
    if (active && !phone.wide) bringToFront(active); // "front window" means the card in view
  }, 120);
}, { passive: true });

// Keep the registries (and so the shared link) in the order of the cards
function syncCardOrder() {
  [openWindows, toolWindows].forEach(registry => {
    const states = sheetCards().map(windowOf).filter(st => st && registry.has(st.id));
    registry.clear();
    states.forEach(st => registry.set(st.id, st));
  });
}

// ---- Arcs end at the top edge of the sheet, above their country in the cards in view ----
function sheetArcJobs(stageRect) {
  if (phone.sheet !== "open" || phone.moving || isSideways() || stageSize().h - phone.visible < 210) return [];
  return (phone.wide ? sheetCards().filter(isCardInView) : [activeCard()]).flatMap(card => cardArcJobs(card, stageRect));
}

function cardArcJobs(card, stageRect) {
  const state = card && windowOf(card);
  const { h } = stageSize();
  if (!state || state.kind) return [];
  const cardRect = card.getBoundingClientRect();
  const y = h - phone.visible - 3;
  return state.countries.filter(iso3 => countryAnchor.has(iso3)).map((iso3, i) => {
    const chip = state.rowEls.get(iso3);
    const rect = chip ? chip.getBoundingClientRect() : { left: cardRect.left + 20, width: 40 };
    const x = Math.max(cardRect.left + 16, Math.min(cardRect.right - 16, rect.left + Math.min(rect.width / 2, 40)));
    return {
      key: `${state.id}:${iso3}`,
      ll: countryAnchor.get(iso3),
      color: seriesColor(state, iso3),
      anchor: [x - stageRect.left, y],
      edge: [0, -1],
      dim: !!state.highlight && state.highlight !== iso3,
      order: state.highlight === iso3 ? 100 : i
    };
  });
}

// ---- Bubble chart: the bubble nearest to the tap; a second tap opens its chart ----
popupsLayer.addEventListener("click", event => {
  const box = phone.on && !lift && event.target.closest(".tool-bubble .popup-chart-box");
  const st = box && windowOf(box.closest(".popup-win"));
  if (!st || !st.view) return;
  const v = st.view;
  const [x, y] = d3.pointer(event, v.bubblesG.node());
  let best = null;
  st.lastRows.forEach(d => {
    if (st.regionFocus !== null && st.regionFocus !== d.region) return;
    const distance = Math.hypot(v.xScale(d.x) - x, v.yScale(d.y) - y) - Math.max(2, v.rScale(d.pop));
    if (distance < 14 && (!best || distance < best.distance)) best = { d, distance };
  });
  if (best && st.tapped === best.d.iso3) {
    st.tapped = null;
    toolHover(st, null);
    openCountryWindow(best.d.iso3);
    focusCountry(best.d.iso3);
    return;
  }
  st.tapped = best && best.d.iso3;
  v.bubblesG.selectAll("circle").attr("stroke-width", d => (best && d.iso3 === best.d.iso3 ? 2.6 : 0.7));
  if (best) showBubbleInfo(st, best.d, ...d3.pointer(event, box), "tap again for its chart");
  else toolHover(st, null);
});
