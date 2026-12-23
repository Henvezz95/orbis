// =========================================================================
// FORMATTERS
// =========================================================================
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
