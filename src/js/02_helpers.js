// =========================================================================
// HELPERS: page elements, text and number formats
// =========================================================================
const DEG = Math.PI / 180;
const byId = id => document.getElementById(id);

// A library for a single feature, such as "gifenc@1.0.3/dist/gifenc.esm.js". Without an answer from
// jsDelivr, the copy in site/lib/ (d3 and topojson have the same in index.html)
const loadLibrary = path => import(`https://cdn.jsdelivr.net/npm/${path}`)
  .catch(() => import(`./lib/${path.split("/")[0].replace("@", "-")}.js`));

// An element with plain text or a child node inside
function makeEl(tag, className, content = "") {
  const node = document.createElement(tag);
  node.className = className;
  if (content instanceof Node) node.append(content);
  else node.textContent = content;
  return node;
}

const escapeHtml = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// For searching: "Île-de-France" is also found as "ile", "CO₂" as "co2"
const plain = text => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/₂/g, "2");

function shorten(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// The same, without cutting a word in half
function shortenWords(text, max) {
  return text.length > max ? `${text.slice(0, max - 1).replace(/[\s,;]+\S*$/, "")}…` : text;
}

const countText = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function sig3(x) {
  const a = Math.abs(x);
  return x.toFixed(a >= 100 ? 0 : a >= 10 ? 1 : 2);
}

function fmtCompact(v, prefix = "") {
  const a = Math.abs(v);
  const units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "k"]];
  for (const [div, suffix] of units) {
    if (a >= div) return `${prefix}${sig3(v / div)}${suffix}`;
  }
  return `${prefix}${sig3(v)}`;
}

// Axis/legend variant: drops trailing zeros ("$40k", "$1B", "$0")
function fmtCompactAxis(v, prefix = "") {
  const a = Math.abs(v);
  const units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "k"]];
  for (const [div, suffix] of units) {
    if (a >= div) return `${prefix}${fmtTrim(+sig3(v / div))}${suffix}`;
  }
  return `${prefix}${fmtTrim(+sig3(v))}`;
}

const fmtTrim = d3.format("~g");
const fmtUsd = v => "$" + Math.round(v).toLocaleString("en-US");

// Write only what is new: the browser would lay out the same text again
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
const writtenHtml = new WeakMap(); // element -> its last setHtml()
function setHtml(el, html) {
  if (writtenHtml.get(el) === html) return;
  writtenHtml.set(el, html);
  el.innerHTML = html;
}

// ---- Colours of the theme, by their name in src/css/01_base.css and 19_dark.css ----
//      Pages and charts use var(--name); a canvas needs the colour itself. Pictures and videos can have
//      another theme than the page.
const themeRules = selector => Array.from(document.styleSheets).filter(sheet => !sheet.href)
  .flatMap(sheet => Array.from(sheet.cssRules)).filter(rule => rule.selectorText === selector);
const COLOR_RULES = { light: themeRules(":root"), dark: [...themeRules(":root[data-theme=\"dark\"]"), ...themeRules(":root")] };
const themeColors = new Map(); // "dark --ink" -> colour
function colorIn(theme, name) {
  const key = `${theme} ${name}`;
  if (!themeColors.has(key)) themeColors.set(key, COLOR_RULES[theme].map(rule => rule.style.getPropertyValue(name).trim()).find(Boolean));
  return themeColors.get(key);
}
let drawnTheme = null; // see inTheme()
const isDark = () => (drawnTheme || document.documentElement.dataset.theme) === "dark";
const themeColor = name => colorIn(isDark() ? "dark" : "light", name);

// Runs a function as if the page had this theme. It must finish at once: nothing may wait inside it
function inTheme(theme, run) {
  const before = drawnTheme;
  drawnTheme = theme;
  try {
    return run();
  } finally {
    drawnTheme = before;
  }
}
