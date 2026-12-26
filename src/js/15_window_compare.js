function setPopupMetric(state, m, animate) {
  state.metric = m;
  state.xZoom = null;
  whenNear(state, () => renderPopup(state, animate));
}

function flashFooter(state, msg) {
  if (phone.on) {
    showToast(msg);
    return;
  }
  setHtml(state.footLeftEl, escapeHtml(msg));
  state.footLeftEl.classList.add("flash");
  clearTimeout(state.flashTimer);
  state.flashTimer = setTimeout(() => {
    state.footLeftEl.classList.remove("flash");
    updatePopupValues(state);
  }, 1800);
}

function addCountryToWindow(state, iso3, render = true) {
  if (!hasAnyData(iso3) || state.countries.includes(iso3)) return false;
  if (state.countries.length >= MAX_COMPARE) {
    flashFooter(state, `Max ${MAX_COMPARE} ${level.many} per window`);
    return false;
  }
  assignColor(state, iso3);
  state.countries.push(iso3);
  if (render) {
    renderPopup(state, true);
    updateCountryFills();
  }
  return true;
}

function removeCountryFromWindow(state, iso3) {
  state.countries = state.countries.filter(c => c !== iso3);
  state.colorOf.delete(iso3);
  if (!state.countries.length) {
    closeWindow(state);
    return;
  }
  renderPopup(state, false);
  updateCountryFills();
}

// From the × beside its name: easy to touch by mistake, so it can come back in the same place
function removeWithUndo(state, iso3) {
  const position = state.countries.indexOf(iso3);
  const color = state.colorOf.get(iso3);
  removeCountryFromWindow(state, iso3);
  const undo = () => {
    if (!openWindows.has(state.id) || !addCountryToWindow(state, iso3, false)) return;
    state.countries.splice(position, 0, state.countries.pop());
    const isFree = [...state.colorOf].every(([other, used]) => other === iso3 || used !== color);
    if (isFree) state.colorOf.set(iso3, color);
    renderPopup(state, false);
    updateCountryFills();
  };
  showToast(`${placeName(iso3)} removed`, { label: "Undo", run: undo });
}

function closeWindow(state) {
  const gi = measureGroups.indexOf(state.measureBtns);
  if (gi >= 0) measureGroups.splice(gi, 1);
  if (notesButton === state.notesBtn) closeDataNotes();
  state.el.remove();
  openWindows.delete(state.id);
  windowsChanged();
  updateCountryFills();
  scheduleArcs();
}

// Drop one window onto another: all its countries join the target
function mergeWindows(source, target) {
  let added = 0;
  source.countries.forEach(iso3 => {
    if (addCountryToWindow(target, iso3, false)) added++;
  });
  const skipped = source.countries.filter(c => !target.countries.includes(c)).length;
  closeWindow(source);
  showWindow(target.el);
  if (added) renderPopup(target, true);
  updateCountryFills();
  if (skipped) flashFooter(target, `Max ${MAX_COMPARE} ${level.many} — ${skipped} not added`);
}

// Shift+click on the globe / pills / search: add to the front-most window
function addToFrontWindow(iso3) {
  const st = frontWindow();
  if (!st) {
    openCountryWindow(iso3);
    return;
  }
  showWindow(st.el);
  addCountryToWindow(st, iso3);
}

function setupAddBar(state) {
  const input = state.el.querySelector(".add-input");
  const results = state.el.querySelector(".add-results");
  const addBtn = state.el.querySelector(".popup-add");

  function close() {
    state.el.classList.remove("adding");
    input.value = "";
    results.classList.remove("open");
    results.innerHTML = "";
    scheduleArcs();
  }

  function render() {
    const q = input.value;
    const ideas = comparisonIdeas(state).map(iso3 => ({ iso3, name: placeName(iso3) }));
    const matches = q.trim() ? searchCountries(q, 10).filter(c => !state.countries.includes(c.iso3)) : ideas;
    results.innerHTML = "";
    if (!q.trim() && !ideas.length) {
      results.classList.remove("open");
      return;
    }
    if (!matches.length) {
      results.innerHTML = `<div class="search-item" style="cursor:default;opacity:0.6;">No matching ${level.one}</div>`;
    }
    matches.forEach(c => {
      const pt = pointAt(state.metric, c.iso3, viewYear);
      const row = document.createElement("div");
      row.className = "search-item";
      const detail = placeDetail(c.iso3);
      row.innerHTML = `<span>${escapeHtml(c.name)}${detail ? ` <i>${detail}</i>` : ""}</span><span class="val">${pt ? state.metric.fmtShort(pt.value) : "—"}</span>`;
      row.addEventListener("click", () => {
        addCountryToWindow(state, c.iso3);
        input.value = "";
        render();
        input.focus();
      });
      results.appendChild(row);
    });
    results.classList.add("open");
  }

  addBtn.addEventListener("click", () => {
    if (phone.on) {
      openPhoneSearch(state);
      return;
    }
    if (state.el.classList.contains("adding")) {
      close();
    } else {
      state.el.classList.add("adding");
      render();
      input.focus();
      scheduleArcs();
    }
  });
  input.addEventListener("input", render);
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      const first = results.querySelector(".search-item");
      if (first) first.click();
    } else if (e.key === "Escape") {
      close();
    }
  });
  state.closeAddBar = close;
  state.renderAddBar = render;
}
