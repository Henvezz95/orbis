// =========================================================================
// HOLD A CHART TO MERGE OR MOVE IT (phones)
//     The held card floats above the finger, half transparent; the others shrink into
//     a row. Dropping on a chart merges the two, between charts moves it, elsewhere
//     cancels. Everything is done with transforms, so the page is laid out only at the end.
// =========================================================================
const HOLD_MS = 450;
const HOLD_SLOP = 8;       // px a finger may wander while holding
const THUMB_GAP = 14;
const phDropHint = byId("ph-drop-hint");
let lift = null;           // the gesture in progress, or null
let hold = null;           // finger down, not yet long enough

popupsLayer.addEventListener("pointerdown", event => {
  if (!phone.on || lift || hold || phone.sheet !== "open" || event.button > 0) return;
  const card = event.target.closest(".popup-win");
  if (!card || event.target.closest("button, input, select")) return;
  const onPlot = !!event.target.closest(".popup-chart-box");
  hold = { id: event.pointerId, card, x: event.clientX, y: event.clientY, onPlot };
  hold.timer = setTimeout(() => {
    const { x, y } = hold;
    endHold();
    beginLift(card, event.pointerId, x, y);
  }, HOLD_MS);
  window.addEventListener("pointermove", onHoldMove);
  window.addEventListener("pointerup", endHold);
  window.addEventListener("pointercancel", endHold);
});

function onHoldMove(event) {
  if (!hold || event.pointerId !== hold.id) return;
  const dx = event.clientX - hold.x;
  const dy = event.clientY - hold.y;
  if (Math.hypot(dx, dy) < HOLD_SLOP) return;
  const pullSheet = !hold.onPlot && Math.abs(dy) > Math.abs(dx); // the title area also moves the sheet
  endHold();
  if (pullSheet) beginSheetDrag(event);
}

function endHold() {
  if (!hold) return;
  clearTimeout(hold.timer);
  hold = null;
  window.removeEventListener("pointermove", onHoldMove);
  window.removeEventListener("pointerup", endHold);
  window.removeEventListener("pointercancel", endHold);
}
popupsLayer.addEventListener("scroll", endHold, { passive: true });

// While a chart is held the browser must neither scroll nor open its own menu
popupsLayer.addEventListener("touchmove", event => {
  if (lift && event.cancelable) event.preventDefault();
}, { passive: false });
popupsLayer.addEventListener("contextmenu", event => {
  if (phone.on && !event.target.closest("input")) event.preventDefault();
});

// Place a card at (x, y) of the row, whatever its position in the layout
function poseCard(el, x, y, scale) {
  const home = lift.homes.get(el);
  el.style.transform = `translate(${x - home.x}px, ${y - home.y}px) scale(${scale})`;
}

function measureHomes(cards) {
  lift.homes = new Map(cards.map(el => [el, { x: el.offsetLeft, y: el.offsetTop }]));
  lift.w = cards[0].offsetWidth;
  lift.h = cards[0].offsetHeight;
}

function beginLift(card, pointerId, x, y) {
  const cards = sheetCards();
  if (cards.length < 2) {
    showToast("Open another chart first: then hold one to merge or move it");
    return;
  }
  if (navigator.vibrate) navigator.vibrate(12);
  const scrolled = popupsLayer.scrollLeft;
  const rect = popupsLayer.getBoundingClientRect();
  lift = { card, pointerId, rect, startX: x, startY: y, x, y, moved: false, slide: 0, target: null };
  lift.source = windowOf(card);
  lift.others = cards.filter(el => el !== card);
  stageEl.classList.add("lifting");
  popupsLayer.scrollLeft = 0;
  measureHomes(cards);

  // Start from what is on screen, then let the transitions run
  cards.forEach(el => poseCard(el, lift.homes.get(el).x - scrolled, lift.homes.get(el).y, 1));
  popupsLayer.getBoundingClientRect(); // apply before the transitions are switched on
  popupsLayer.classList.add("gliding");
  card.classList.add("lifted");
  const home = lift.homes.get(card);
  poseCard(card, home.x - scrolled - lift.w * 0.025, home.y - lift.h * 0.025, 1.05);

  lift.thumb = Math.min(0.42, (rect.height * 0.46) / lift.h);
  lift.ghost = Math.max(lift.thumb * 1.25, Math.min(0.58, (stageSize().h * 0.36) / lift.h));
  lift.thumbW = lift.w * lift.thumb;
  lift.thumbY = rect.height - lift.h * lift.thumb - 16;
  lift.rowW = lift.others.length * (lift.thumbW + THUMB_GAP) - THUMB_GAP;
  lift.rowX = lift.rowW < rect.width - 28 ? (rect.width - lift.rowW) / 2 : 16;
  lift.others.forEach(el => el.classList.toggle("cannot-merge", !canMerge(lift.source, windowOf(el))));
  layThumbs();
  setTimeout(() => lift && followFinger(), 140);
  setTimeout(() => lift && card.classList.add("following"), 330); // from now on it sticks to the finger

  window.addEventListener("pointermove", onLiftMove);
  window.addEventListener("pointerup", onLiftEnd);
  window.addEventListener("pointercancel", onLiftEnd);
  lift.edgeTimer = setInterval(slideAtEdges, 16);
  describeTarget();
}

const canMerge = (a, b) => !a.kind && !b.kind && b.countries.length < MAX_COMPARE;
const thumbX = i => lift.rowX - lift.slide + i * (lift.thumbW + THUMB_GAP);

function layThumbs() {
  const gapAt = lift.target && lift.target.type === "move" ? lift.target.index : null;
  lift.others.forEach((el, i) => {
    const nudge = gapAt === null ? 0 : i >= gapAt ? 12 : -12;
    poseCard(el, thumbX(i) + nudge, lift.thumbY, lift.thumb);
    el.classList.toggle("drop-target", !!lift.target && lift.target.type === "merge" && lift.target.el === el);
  });
  const gap = byId("ph-gap");
  gap.classList.toggle("show", gapAt !== null);
  if (gapAt === null) return;
  gap.style.left = `${Math.max(3, thumbX(gapAt) - THUMB_GAP / 2 - 2)}px`;
  gap.style.top = `${popupsLayer.offsetTop + lift.thumbY}px`;
  gap.style.height = `${lift.h * lift.thumb}px`;
}

function followFinger() {
  const { rect, w, h, ghost } = lift;
  const { w: stageW } = stageSize();
  const x = Math.max(-w * ghost * 0.3, Math.min(stageW - w * ghost * 0.7, lift.x - rect.left - (w * ghost) / 2));
  const y = Math.max(8 - rect.top, lift.y - rect.top - 30 - h * ghost);
  poseCard(lift.card, x, y, ghost);
}

// The finger decides, not the floating card: middle of a chart = merge, its sides or a gap = move
function findTarget() {
  if (!lift.moved) return null;
  const x = lift.x - lift.rect.left;
  const y = lift.y - lift.rect.top;
  if (y < lift.thumbY - 40) return null;
  for (let i = 0; i < lift.others.length; i++) {
    const share = (x - thumbX(i)) / lift.thumbW;
    const el = lift.others[i];
    if (share < 0) return { type: "move", index: i };
    if (share > 1) continue;
    if (share > 0.2 && share < 0.8 && canMerge(lift.source, windowOf(el))) return { type: "merge", el };
    return { type: "move", index: share < 0.5 ? i : i + 1 };
  }
  return { type: "move", index: lift.others.length };
}

function updateTarget() {
  const next = findTarget();
  const now = lift.target;
  const same = (!next && !now) || (next && now && next.type === now.type && next.el === now.el && next.index === now.index);
  if (same) return;
  lift.target = next;
  if (next && navigator.vibrate) navigator.vibrate(6);
  layThumbs();
  describeTarget();
}

function describeTarget() {
  const t = lift.target;
  phDropHint.textContent = !t
    ? (lift.source.kind ? "Drop between two charts to move it" : "Drop on a chart to compare, between two to move")
    : t.type === "move" ? "Release to move it here"
      : `Release to compare with ${windowOf(t.el).countries.map(placeName).join(", ")}`;
  phDropHint.classList.toggle("ready", !!t);
}

function onLiftMove(event) {
  if (!lift || event.pointerId !== lift.pointerId) return;
  lift.x = event.clientX;
  lift.y = event.clientY;
  if (Math.hypot(lift.x - lift.startX, lift.y - lift.startY) > 14) lift.moved = true;
  if (!lift.moved) return;
  followFinger();
  updateTarget();
}

// More charts than fit: hold near a side to slide the row
function slideAtEdges() {
  const spare = lift.rowW + 32 - lift.rect.width;
  if (spare <= 0 || !lift.moved || lift.y - lift.rect.top < lift.thumbY - 40) return;
  const x = lift.x - lift.rect.left;
  const step = x < 40 ? -5 : x > lift.rect.width - 40 ? 5 : 0;
  const slide = Math.max(0, Math.min(spare, lift.slide + step));
  if (slide === lift.slide) return;
  lift.slide = slide;
  layThumbs();
  updateTarget();
}

function onLiftEnd(event) {
  if (!lift || event.pointerId !== lift.pointerId) return;
  window.removeEventListener("pointermove", onLiftMove);
  window.removeEventListener("pointerup", onLiftEnd);
  window.removeEventListener("pointercancel", onLiftEnd);
  clearInterval(lift.edgeTimer);
  const target = event.type === "pointerup" ? lift.target : null;
  lift.card.classList.remove("following");
  if (target && target.type === "merge") {
    const i = lift.others.indexOf(target.el);
    poseCard(lift.card, thumbX(i) + lift.thumbW * 0.2, lift.thumbY + 20, lift.thumb * 0.6);
    lift.card.style.opacity = "0";
    setTimeout(() => finishLift(target.el, () => mergeCards(lift.source, windowOf(target.el))), 150);
  } else if (target) {
    const next = lift.others[target.index] || null;
    finishLift(lift.card, () => {
      popupsLayer.insertBefore(lift.card, next);
      syncCardOrder();
    });
  } else {
    finishLift(lift.card, () => {});
  }
}

// Apply the change, then glide every card from where it is to its new place in the row
function finishLift(showEl, change) {
  const seen = new Map(sheetCards().map(el => [el, el.getBoundingClientRect()]));
  popupsLayer.classList.remove("gliding");
  byId("ph-gap").classList.remove("show");
  change();
  const cards = sheetCards();
  phSheet.classList.toggle("solo", cards.length === 1);
  cards.forEach(el => { el.style.transform = ""; });
  measureHomes(cards);
  cards.forEach(el => {
    const r = seen.get(el);
    poseCard(el, r.left - lift.rect.left, r.top - lift.rect.top, r.width / lift.w);
    el.classList.remove("drop-target", "cannot-merge");
  });
  popupsLayer.getBoundingClientRect();
  popupsLayer.classList.add("gliding");
  const lastHome = lift.homes.get(cards[cards.length - 1]); // scrollWidth would count the moved cards
  const scroll = Math.max(0, Math.min(lastHome.x + lift.w + 10 - popupsLayer.clientWidth, cardLeft(showEl)));
  cards.forEach(el => poseCard(el, lift.homes.get(el).x - scroll, lift.homes.get(el).y, 1));
  setTimeout(() => {
    popupsLayer.classList.remove("gliding");
    stageEl.classList.remove("lifting");
    cards.forEach(el => {
      el.style.transform = "";
      el.classList.remove("lifted", "following");
    });
    lift = null;
    popupsLayer.scrollLeft = scroll;
    bringToFront(showEl);
    windowsChanged();
    updateArcs();
  }, reducedMotion.matches ? 0 : 260);
}

function mergeCards(source, target) {
  const copy = st => ({ countries: [...st.countries], colorOf: new Map(st.colorOf), modes: { ...st.modes } });
  const before = { source: copy(source), target: copy(target), index: sheetCards().indexOf(source.el) };
  mergeWindows(source, target);
  showToast(`Merged into ${target.countries.length} ${level.many}`, { label: "Undo", run: () => undoMerge(target, before) });
}

function undoMerge(target, before) {
  if (openWindows.has(target.id)) {
    Object.assign(target, before.target);
    renderPopup(target, false);
  }
  const restored = createWindow(before.source.countries, { x: 8, y: 8 });
  restored.colorOf = before.source.colorOf;
  restored.modes = before.source.modes;
  popupsLayer.insertBefore(restored.el, sheetCards().filter(el => el !== restored.el)[before.index] || null);
  syncCardOrder();
  updateCountryFills();
  scrollToCard(restored.el, false);
  updateCarousel();
}
