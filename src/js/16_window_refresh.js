// =========================================================================
// KEEPING THE CHARTS UP TO DATE — at once where they can be seen. In the row of cards on
// phones and tablets, those more than a screen away wait until they come closer or until
// nothing else is going on: many open charts then do not slow down the ones in view.
// =========================================================================
const farCards = new Set();     // elements of the cards far from the view
const staleWindows = new Set(); // their windows, when something has changed
let catchUpTimer = null;

function whenNear(st, redraw) {
  if (farCards.has(st.el)) {
    staleWindows.add(st);
    catchUpLater(500);
  } else {
    redraw();
  }
}

function catchUp(st) {
  if (!staleWindows.delete(st) || !st.el.isConnected) return;
  if (st.render) st.render();
  else renderPopup(st, false);
}

// One chart at a time, and none during a gesture
function catchUpLater(delay) {
  clearTimeout(catchUpTimer);
  catchUpTimer = setTimeout(() => {
    const isBusy = activePointers.size > 0 || phone.moving || !!playTimer || !!lift;
    if (!isBusy && staleWindows.size) catchUp([...staleWindows][0]);
    if (staleWindows.size) catchUpLater(isBusy ? 500 : 60);
  }, delay);
}

function setFar(el, isFar) {
  el.classList.toggle("far", isFar);
  if (isFar) {
    farCards.add(el);
    return;
  }
  farCards.delete(el);
  const st = windowOf(el);
  if (st) catchUp(st);
}

const cardObserver = new IntersectionObserver(entries => {
  entries.forEach(({ target, isIntersecting }) => setFar(target, phone.on && target.isConnected && !isIntersecting));
}, { root: popupsLayer, rootMargin: "100%" });

function forgetFarCards() {
  cardObserver.disconnect();
  [...farCards].forEach(el => setFar(el, false));
}
