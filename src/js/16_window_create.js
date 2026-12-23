const OPTIONS_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 5h7M13 5h1M2 11h1M7 11h7"/><circle cx="11" cy="5" r="2"/><circle cx="5" cy="11" r="2"/></svg>`;

function createWindow(countries, pos) {
  const id = ++windowUid;
  const winEl = document.createElement("div");
  winEl.className = "popup-win";
  winEl.style.left = `${pos.x}px`;
  winEl.style.top = `${pos.y}px`;
  bringToFront(winEl);

  winEl.innerHTML = `
    <div class="popup-header">
      <div class="popup-title">
        <span class="popup-iso"></span>
        <span class="popup-name"></span>
        <span class="popup-metric"></span>
      </div>
      <div class="popup-actions">
        <button class="popup-dl" title="Download as PNG image or CSV data">&#10515;</button>
        <button class="popup-add" title="Add a ${level.one} to compare (or Shift+click it on the globe)">+</button>
        <button class="popup-opts" title="Chart options" aria-label="Chart options">${OPTIONS_ICON}</button>
        <button class="popup-close" title="Close">×</button>
      </div>
    </div>
    <div class="add-bar">
      <input class="add-input" type="text" placeholder="Add ${level.one} to compare..." autocomplete="off" />
      <div class="add-results search-results"></div>
    </div>
    <div class="stat-grid"></div>
    <div class="cmp-tabs"></div>
    <div class="cmp-list"></div>
    <div class="popup-toolbar">
      <div class="stat-headline">
        <span class="stat-big"></span>
        <span class="stat-sub"></span>
      </div>
      <div class="scale-group"></div>
    </div>
    <div class="measure-bar">
      <span class="measure-label">MEASURE</span>
      <div class="measure-group"></div>
    </div>
    <div class="custom-bar">
      <span class="measure-label">INDICATOR</span>
      <span class="cb-name"></span>
      <button class="custom-change" title="Choose another indicator">Change&hellip;</button>
    </div>
    <div class="popup-chart-box">
      <div class="chart-hover-tag"></div>
    </div>
    <div class="popup-footer">
      <span class="foot-left"></span>
      <span class="delta-pill"></span>
    </div>
    <div class="rz rz-nw" data-dir="nw"></div>
    <div class="rz rz-ne" data-dir="ne"></div>
    <div class="rz rz-sw" data-dir="sw"></div>
    <div class="rz rz-se" data-dir="se" title="Drag to resize · double-click to reset"></div>
  `;

  popupsLayer.appendChild(winEl);

  const state = {
    id,
    el: winEl,
    countries: [],
    colorOf: new Map(),
    metric: activeMetric,
    modes: {},
    highlight: null,
    cells: new Map(),
    cmpTabs: new Map(),
    rowEls: new Map(),
    headerEl: winEl.querySelector(".popup-header"),
    isoEl: winEl.querySelector(".popup-iso"),
    nameEl: winEl.querySelector(".popup-name"),
    metricEl: winEl.querySelector(".popup-metric"),
    cmpListEl: winEl.querySelector(".cmp-list"),
    chartBox: winEl.querySelector(".popup-chart-box"),
    bigEl: winEl.querySelector(".stat-big"),
    subEl: winEl.querySelector(".stat-sub"),
    scaleGroupEl: winEl.querySelector(".scale-group"),
    footLeftEl: winEl.querySelector(".foot-left"),
    deltaEl: winEl.querySelector(".delta-pill"),
    chart: null
  };
  countries.forEach(iso3 => {
    if (state.countries.length < MAX_COMPARE && !state.countries.includes(iso3)) {
      assignColor(state, iso3);
      state.countries.push(iso3);
    }
  });

  // Single-country view: grid of all indicators (click a cell to chart it)
  const grid = winEl.querySelector(".stat-grid");
  level.metrics.forEach(m => {
    const cell = document.createElement("button");
    cell.className = "stat-cell";
    cell.innerHTML = `<span class="k">${m.short}</span><span class="v"></span>`;
    cell.addEventListener("click", () => {
      if (state.metric !== m) setPopupMetric(state, m, true);
    });
    grid.appendChild(cell);
    state.cells.set(m.key, cell);
  });

  // Comparison view: compact metric tabs
  const tabs = winEl.querySelector(".cmp-tabs");
  level.metrics.forEach(m => {
    const tab = document.createElement("button");
    tab.className = "cmp-tab";
    tab.textContent = m.cmpShort || m.short;
    tab.title = `${m.label} (${m.unit})`;
    tab.addEventListener("click", () => {
      if (state.metric !== m) setPopupMetric(state, m, true);
    });
    tabs.appendChild(tab);
    state.cmpTabs.set(m.key, tab);
  });

  state.measureBtns = buildMeasureGroup(winEl.querySelector(".measure-bar .measure-group"));
  winEl.querySelector(".custom-bar .custom-change").addEventListener("click", () => openPicker());

  openWindows.set(id, state);
  makeDraggable(state);
  makeResizable(state);
  setupAddBar(state);
  winEl.querySelector(".popup-close").addEventListener("click", () => closeWindow(state));
  winEl.querySelector(".popup-dl").addEventListener("click", (e) => openExportMenu(state, e.currentTarget));
  winEl.querySelector(".popup-opts").addEventListener("click", () => openChartOptions(state));
  updateCountryFills();
  windowsChanged();
  if (phone.on) revealCard(winEl);

  // Render on next frame so clientWidth/Height are measured
  requestAnimationFrame(() => renderPopup(state, true));
  return state;
}

function openCountryWindow(iso3, preferredSide = null) {
  if (!hasAnyData(iso3)) return;
  const existing = findSingleWindow(iso3);
  if (existing) {
    showWindow(existing.el);
    return;
  }
  createWindow([iso3], computePopupPosition(preferredSide));
}
