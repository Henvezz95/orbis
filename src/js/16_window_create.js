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
        <button class="popup-dl" title="Download as PNG or SVG image, or CSV data">&#10515;</button>
        <button class="popup-add" title="Add a ${level.one}${level.isRegions ? "" : " or a group, such as the EU,"} to compare (or Shift+click it on the globe)">+</button>
        <button class="popup-place" title="Place it on half or a quarter of the screen (or drag it to an edge)" aria-label="Layout">${LAYOUT_ICON}</button>
        <button class="popup-opts" title="Chart options" aria-label="Chart options">${OPTIONS_ICON}</button>
        <button class="popup-close" title="Close">×</button>
      </div>
    </div>
    <div class="add-bar">
      <input class="add-input" type="text" placeholder="Add ${level.isRegions ? level.one : "country or group"} to compare..." autocomplete="off" />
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
    <div class="popup-chart-box">
      <div class="chart-hover-tag"></div>
    </div>
    <div class="popup-footer">
      <span class="foot-left"></span>
      <span class="delta-pill"></span>
    </div>
    <div class="source-line"><button class="notes-btn" title="About this data and map: what the figures cover, how they were put together, disputed borders" aria-label="About this data" aria-expanded="false" hidden>i</button><span class="source-names"></span><button class="see-regions"></button></div>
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
    gridEl: winEl.querySelector(".stat-grid"),
    cmpTabsEl: winEl.querySelector(".cmp-tabs"),
    sourceEl: winEl.querySelector(".source-names"),
    notesBtn: winEl.querySelector(".notes-btn"),
    regionsBtn: winEl.querySelector(".see-regions"),
    chart: null
  };
  countries.forEach(iso3 => {
    if (state.countries.length < MAX_COMPARE && !state.countries.includes(iso3)) {
      assignColor(state, iso3);
      state.countries.push(iso3);
    }
  });

  state.measureBtns = buildMeasureGroup(winEl.querySelector(".measure-bar .measure-group"));
  state.regionsBtn.addEventListener("click", () => (GROUPS.has(state.countries[0]) ? showMembers : showRegionsOf)(state.countries[0]));

  openWindows.set(id, state);
  makeDraggable(state);
  makeResizable(state);
  setupAddBar(state);
  winEl.querySelector(".popup-close").addEventListener("click", () => closeWindow(state));
  winEl.querySelector(".popup-dl").addEventListener("click", (e) => openExportMenu(state, e.currentTarget));
  winEl.querySelector(".popup-opts").addEventListener("click", () => openChartOptions(state));
  state.notesBtn.addEventListener("click", () => openDataNotes(state));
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
