// =========================================================================
// GUIDE — short lessons in the app itself: a drawn hand does what the caption says
//     The hand presses the real buttons and drags the real charts, so a lesson always looks like the
//     app does, in both layouts and themes. The charts of the user are put aside and come back.
//     A lesson has a view to start from and steps: { say, at, act }. "say" is the caption, "at" its place
//     ("top" or "bottom"), and act(hand, charts) what the hand does meanwhile.
// =========================================================================
const GUIDE_STORE = "orbis.guide"; // visits that have seen the hint, or "done"
const HINT_VISITS = 3;
const READING = { least: 1100, perLetter: 42 }; // ms a caption stays at least
const press = () => (phone.on || touchQuery.matches ? "Tap" : "Click");

const LESSONS = [
  {
    id: "compare", title: "Compare two charts", about: "Drop one on another",
    view: { metric: "gdppc", charts: [["ITA"], ["KOR"]] },
    steps: onPhone => [
      { say: onPhone ? "Hold a chart until it lifts…" : "Take a chart by its title bar…", act: async (hand, [italy]) => {
        await hand.down(find(italy.el, ".popup-title"));
        if (onPhone) await hand.rest(HOLD_MS + 500);
      } },
      { say: "…and drop it on another one.", act: async (hand, [, korea]) => {
        await hand.dragTo(korea.el, { time: onPhone ? 1100 : 1500 });
        await hand.rest(500);
        await hand.up();
      } },
      { say: "Now both countries share one chart.", act: hand => hand.leave() },
      { say: "The × beside a name takes it out again.", act: (hand, [, korea]) => hand.point(find(korea.el, ".cmp-row .rm")) }
    ]
  },
  {
    id: "groups", title: "Add the EU, ASEAN or another group", about: "Beside countries, in the same chart",
    view: { metric: "gdppc", charts: [["ITA"]] },
    steps: onPhone => {
      const box = chart => (onPhone ? phPanel : chart.el.querySelector(".add-bar"));
      const pick = (hand, chart, name) => hand.press(find(box(chart), onPhone ? ".li-chip, .li-row" : ".search-item", name));
      const above = onPhone ? "bottom" : undefined; // the search opens at the top
      return [
        { say: `${press()} + ${onPhone ? "Compare " : ""}on a chart…`, at: above, act: (hand, [italy]) => hand.press(find(italy.el, ".popup-add")) },
        { say: "…and choose a group, such as the European Union.", at: above, act: (hand, [italy]) => pick(hand, italy, "European Union") },
        { say: "Its members are outlined on the globe.", at: above, act: hand => hand.leave() },
        { say: "Or type a name: ASEAN, G7, BRICS, Africa…", at: above, act: async (hand, [italy]) => {
          await hand.press(find(italy.el, ".popup-add"));
          await hand.type(find(box(italy), "input"), "asean");
          await pick(hand, italy, "ASEAN");
        } },
        { say: "A group is a line like any country: compare it, or take it out.", act: hand => hand.leave() }
      ];
    }
  },
  {
    id: "charts", title: "Bubble chart, rankings, distribution", about: "Where to find the other charts",
    view: { metric: "gdppc", charts: [["ITA"]] },
    steps: onPhone => {
      const add = async (hand, name) => {
        await hand.press(onPhone ? find(document, "#ph-sheet .ph-add") : byId("btn-add"));
        await hand.press(find(onPhone ? phPanel : byId("add-menu"), onPhone ? ".ph-row" : ".menu-item", name));
        await hand.leave();
        await hand.rest(1500); // to look at the new chart
      };
      return [
        { say: `${press()} ${onPhone ? "+" : "“+ Chart”"} for a bubble chart: two indicators at once.`, act: hand => add(hand, "Bubble chart") },
        { say: "Rankings: the highest and lowest values.", act: hand => add(hand, "Rankings") },
        { say: "Distribution: all countries, region by region.", act: hand => add(hand, "Distribution") },
        onPhone
          ? { say: "Swipe a title to move between the charts.", act: async hand => {
            const cards = sheetCards();
            const title = find(cards[cards.length - 1], ".popup-title");
            await hand.point(title);
            scrollToCard(cards[cards.length - 2]);
            await hand.slide(130, 0);
            await hand.leave();
          } }
          : { say: "“Arrange the charts”, in the View menu, puts them side by side.", act: async hand => {
            await hand.press(byId("btn-view"));
            await hand.press(byId("menu-arrange"));
            closeMenus();
            await hand.leave();
          } }
      ];
    }
  }
];

// The element once it is there and visible; "text" is what its text starts with
const find = (root, selector, text = "") => () => Array.from(root.querySelectorAll(selector))
  .find(el => el.textContent.trim().startsWith(text) && el.getClientRects().length);

// ---- What lies over the page during a lesson ----
const guideEl = makeEl("div", "guide");
guideEl.innerHTML = `
  <i class="guide-ring"></i>
  <svg class="guide-hand" viewBox="0 0 36 44" aria-hidden="true"><path d="M12 25V5.500a3 3 0 0 1 6 0V18v-3a2.700 2.700 0 0 1 5.400 0v4-2a2.600 2.600 0 0 1 5.200 0v4-1a2.400 2.400 0 0 1 4.800 0v9c0 7.500-4.500 13-11.400 13h-1.500c-4.200 0-7-1.700-9.300-5.200L4 26.800c-1.700-2.700 1.500-5.600 4.200-3.500z"/></svg>
  <div class="guide-card" role="dialog" aria-label="Guide">
    <div class="guide-head"><span class="guide-title"></span><span class="guide-dots"></span><button class="popup-close" title="Stop (Esc)" aria-label="Stop">×</button></div>
    <div class="guide-text" aria-live="polite"></div>
    <div class="guide-buttons"></div>
  </div>`;
document.body.append(guideEl);
const [guideRing, handEl, guideCard] = [".guide-ring", ".guide-hand", ".guide-card"].map(name => guideEl.querySelector(name));
const [guideTitle, guideDots, guideText, guideButtons] = ["title", "dots", "text", "buttons"].map(name => guideEl.querySelector(`.guide-${name}`));
// The mouse or finger of the user must not take part in what the hand does
["pointerdown", "pointermove", "pointerup", "pointercancel", "click", "dblclick", "wheel", "touchmove", "contextmenu"].forEach(type => {
  guideEl.addEventListener(type, e => e.stopPropagation(), { passive: true });
});

let lesson = null; // the one on screen: { id, onPhone, width, isOver, charts, hand, kept }
class LessonStopped extends Error {}

const check = run => { // called between all movements
  if (run === lesson && !run.isOver && run.width === window.innerWidth) return; // or else the screen was turned
  throw new LessonStopped();
};
async function pause(run, ms) {
  const end = performance.now() + ms;
  for (let left = ms; left > 0; left = end - performance.now()) {
    await wait(Math.min(80, left));
    check(run);
  }
  check(run);
}

// ---- The hand ----
class Hand {
  constructor(run) {
    this.run = run;
    this.at = [window.innerWidth / 2, window.innerHeight * 0.6];
    this.place(...this.at);
  }

  place(x, y) {
    this.at = [x, y];
    handEl.style.transform = `translate(${x - 15 * 1.1}px, ${y - 3}px)`; // the tip of its finger
    if (this.held) this.send("pointermove");
  }

  // The same events as from a mouse or a finger
  send(type) {
    const [clientX, clientY] = this.at;
    const target = type === "pointerdown" ? this.held : document.body;
    target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 4242, isPrimary: true, pointerType: this.run.onPhone ? "touch" : "mouse",
      button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX, clientY
    }));
  }

  async glide(x, y, time) {
    const [x0, y0] = this.at;
    const start = performance.now();
    const duration = reducedMotion.matches ? 0 : time;
    for (let t = 0; t < 1;) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      check(this.run);
      t = duration ? Math.min(1, (performance.now() - start) / duration) : 1;
      const e = d3.easeCubicInOut(t);
      this.place(mix(x0, x, e), mix(y0, y, e));
    }
  }

  // Waits for the element, which may still be opening, and goes there
  async point(target, { time = 750, ring = true } = {}) {
    let el = null;
    let before = null;
    for (let tries = 0; tries < 60; tries++) {
      el = typeof target === "function" ? target() : target;
      const box = el && el.getBoundingClientRect();
      if (box && before && box.width && Math.hypot(box.x - before.x, box.y - before.y) < 1) break; // it has stopped moving
      before = box;
      await pause(this.run, 60);
    }
    if (!el) throw new Error("nothing to point at");
    handEl.classList.add("show");
    const { left, top, width, height } = el.getBoundingClientRect();
    if (ring) showRing(left, top, width, height);
    await this.glide(left + Math.min(width / 2, 120), top + height / 2, time);
    return el;
  }

  async press(target) {
    const el = await this.point(target);
    await pause(this.run, 200);
    handEl.classList.add("pressing");
    await pause(this.run, 160);
    handEl.classList.remove("pressing");
    guideRing.classList.remove("show");
    if ("inputMode" in el) el.inputMode = "none";
    el.click();
    // Phones would open their keyboard for the search box, which takes the focus a moment later
    this.run.charts.map(st => st.el).concat(phPanel).forEach(box => box.querySelectorAll("input").forEach(input => { input.inputMode = "none"; }));
    await pause(this.run, 350);
  }

  async down(target) {
    const el = await this.point(target);
    await pause(this.run, 150);
    handEl.classList.add("pressing");
    this.held = el;
    this.send("pointerdown");
    if (this.run.onPhone) setTimeout(() => guideRing.classList.remove("show"), HOLD_MS); // the chart leaves its place
  }

  async dragTo(target, { time }) {
    guideRing.classList.remove("show");
    const { left, top, width, height } = target.getBoundingClientRect();
    await this.glide(left + width / 2, top + height * 0.4, time);
  }

  async up(type = "pointerup") {
    if (!this.held) return;
    this.send(type);
    this.held = null;
    handEl.classList.remove("pressing");
  }

  async slide(dx, dy) {
    guideRing.classList.remove("show");
    handEl.classList.add("pressing");
    await this.glide(this.at[0] + dx, this.at[1] + dy, 500);
    handEl.classList.remove("pressing");
  }

  async type(target, text) {
    const input = await this.point(target);
    for (const letter of text) {
      input.value += letter;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await pause(this.run, 130);
    }
    await pause(this.run, 250);
  }

  async leave() {
    guideRing.classList.remove("show");
    handEl.classList.remove("show");
  }

  rest(ms) {
    return pause(this.run, ms);
  }
}

function showRing(left, top, width, height) {
  const gap = 4;
  Object.assign(guideRing.style, { left: `${left - gap}px`, top: `${top - gap}px`, width: `${width + 2 * gap}px`, height: `${height + 2 * gap}px` });
  guideRing.classList.add("show");
}

// ---- The view of the user, put aside during a lesson ----
function putViewAside() {
  const kept = {
    levelId: level.id, metric: activeMetric, year: viewYear, sheet: phone.sheet, isArranged: autoArrange,
    rotate: projection.rotate(), zoom: projection.scale() / baseScale, ...hideWindows()
  };
  autoArrange = false;
  return kept;
}

async function bringViewBack(kept) {
  closeAllWindows();
  if (level.id !== kept.levelId) await setLevel(kept.levelId, { restoring: true });
  hideWindows(); // those that this level had when it was left
  viewYear = kept.year;
  setMetric(kept.metric);
  showWindows(kept);
  autoArrange = kept.isArranged;
  if (phone.on && kept.sheet === "peek") phone.sheet = "peek";
  windowsChanged();
  if (phone.on) animateSheet();
  updateCountryFills();
  openWindows.forEach(st => renderPopup(st, false));
  redrawTools();
  flyTo(kept.rotate, kept.zoom);
}

async function openLessonView({ metric, charts }) {
  if (level.id !== "countries") {
    if (!(await setLevel("countries", { restoring: true }))) throw new Error("no countries");
    hideWindows();
  }
  viewYear = null;
  setMetric(METRIC_BY_KEY.get(metric));
  cascadeIndex = 0;
  const opened = charts.map((countries, i) => createWindow(countries, computePopupPosition(i ? "right" : "left")));
  if (phone.on) showFirstCard();
  resetCamera();
  return opened;
}

// ---- Playing a lesson ----
async function startLesson(id) {
  const before = lesson;
  if (before && before.isStopping) return;
  if (before) await endLesson(before); // the next lesson, or the same again: the view of the user stays aside
  const run = lesson = { id, onPhone: phone.on, width: window.innerWidth, isOver: false, charts: [], hand: null, kept: before ? before.kept : null };
  rememberGuide("done");
  hideGuideHint();
  closeHelp();
  closeSaveWindow();
  closeLists();
  closeMenus();
  closeDataNotes();
  layoutMenu.classList.remove("open");
  toastEl.classList.remove("show");
  stopPlay();
  const { title, view, steps: stepsFor } = LESSONS.find(l => l.id === id);
  if (before) closeAllWindows();
  else run.kept = putViewAside();
  guideTitle.textContent = title;
  guideButtons.replaceChildren();
  guideEl.classList.add("open");
  guideEl.dataset.state = "playing";
  try {
    run.charts = await openLessonView(view);
    run.hand = new Hand(run);
    const steps = stepsFor(run.onPhone);
    for (const [i, { say, at, act }] of steps.entries()) {
      showCaption(say, at, i, steps.length);
      const enough = performance.now() + READING.least + READING.perLetter * say.length;
      await pause(run, i ? 350 : 900);
      await act(run.hand, run.charts);
      await pause(run, enough - performance.now());
    }
    await pause(run, 600);
    offerWhatNext(run);
  } catch (e) {
    if (e instanceof LessonStopped) {
      if (run === lesson && !run.isOver) stopLesson(); // the screen was turned
      return;
    }
    console.warn("Guide:", e);
    showToast("This demo could not continue");
    stopLesson();
  }
}

function showCaption(text, at, step, count) {
  guideText.textContent = text;
  guideCard.classList.toggle("at-top", (at || (phone.on ? "top" : "bottom")) === "top");
  setHtml(guideDots, d3.range(count).map(i => `<i${i <= step ? ' class="on"' : ""}></i>`).join(""));
}

function offerWhatNext(run) {
  const next = LESSONS[LESSONS.findIndex(l => l.id === run.id) + 1];
  const button = (label, isMain, act) => {
    const b = makeEl("button", `save-btn${isMain ? " main" : ""}`, label);
    b.addEventListener("click", act);
    return b;
  };
  run.hand.leave();
  guideEl.dataset.state = "done";
  const hadCharts = run.kept.windows.length + run.kept.tools.length > 0;
  guideText.textContent = next ? `Next: ${next.title}` : "That was the last one. You find them all in Help.";
  guideButtons.replaceChildren(
    button("Again", false, () => startLesson(run.id)),
    button("Keep this view", false, () => stopLesson({ keep: true })),
    button(hadCharts ? "Back to my charts" : "Close", !next, () => stopLesson()),
    ...(next ? [button("Show me", true, () => startLesson(next.id))] : [])
  );
  if (!phone.on) guideButtons.lastElementChild.focus();
}

// Lets go of what the hand holds, and leaves nothing open
async function endLesson(run) {
  run.isOver = true;
  if (run.hand) {
    await run.hand.up("pointercancel");
    run.hand.leave();
  }
  handEl.classList.remove("pressing");
  pendingFocus = null;
  while (lift) await wait(40); // the held card of a phone glides back first
  closePhonePanel();
  closeMenus();
  toastEl.classList.remove("show");
}

async function stopLesson({ keep = false } = {}) {
  const run = lesson;
  if (!run || run.isStopping) return;
  run.isStopping = true;
  await endLesson(run);
  guideEl.classList.remove("open");
  guideEl.dataset.state = "";
  if (!keep) await bringViewBack(run.kept);
  lesson = null;
  if (keep && run.kept.windows.length + run.kept.tools.length) {
    showToast("Your earlier charts were closed", { label: "Bring them back", run: () => bringViewBack(run.kept) });
  }
}
guideCard.querySelector(".popup-close").addEventListener("click", () => stopLesson());
// The keys of the app would change what the lesson shows
window.addEventListener("keydown", e => {
  if (!lesson) return;
  if (e.key === "Escape") stopLesson();
  if (e.key === "Escape" || !guideCard.contains(e.target)) e.stopImmediatePropagation();
}, true);

// ---- The list in Help ----
byId("guide-list").append(...LESSONS.map(({ id, title, about }) => {
  const row = makeEl("button", "guide-row");
  row.dataset.lesson = id;
  const text = makeEl("span", "", makeEl("b", "", title));
  text.append(makeEl("small", "", about));
  row.append(makeEl("i", "guide-play", "▶"), text);
  row.addEventListener("click", () => startLesson(id));
  return row;
}));

// ---- A small hint for new visitors, until they close it or see a lesson ----
const guideHint = makeEl("div", "guide-hint");
function rememberGuide(value) {
  try {
    localStorage.setItem(GUIDE_STORE, value);
  } catch (_) { /* the hint comes back next time */ }
}
function hideGuideHint() {
  guideHint.classList.remove("show");
}
function offerGuide() {
  let visits = "done";
  try {
    visits = localStorage.getItem(GUIDE_STORE) || "0";
  } catch (_) { /* no storage: it would come back at every visit */ }
  if (visits === "done" || +visits >= HINT_VISITS || lesson || document.body.classList.contains("embed")) return;
  rememberGuide(String(+visits + 1));
  const start = makeEl("button", "save-btn main", "Show me");
  start.addEventListener("click", () => startLesson(LESSONS[0].id));
  const close = makeEl("button", "popup-close", "×");
  close.setAttribute("aria-label", "Close");
  close.addEventListener("click", () => {
    rememberGuide("done");
    hideGuideHint();
  });
  guideHint.replaceChildren(makeEl("span", "", "New here? See how to compare charts, in 15 seconds"), start, close);
  stageEl.append(guideHint);
  guideHint.getBoundingClientRect(); // start the transition from the hidden state
  guideHint.classList.add("show");
}
if (!navigator.webdriver) setTimeout(offerGuide, 2500);
