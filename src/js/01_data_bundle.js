// =========================================================================
// EMBEDDED DATA SNAPSHOT
// =========================================================================
const BUNDLE = JSON.parse(document.getElementById("data-bundle").textContent);
const WORLD = "WLD";
const EU = "EU27";
const AGGREGATES = new Set([WORLD, EU]);
const FIRST_DATA_YEAR = 1960;
const EARLIEST_HISTORY_YEAR = 1800; // long-run OWID and IMF series keep pre-1960 observations
const LAST_DATA_YEAR = new Date().getFullYear() - 1; // the current year is incomplete or a projection
const CARRY_YEARS = 3; // in year mode, reuse a country's value from up to N years earlier
const NO_DATA_FILL = "#d5d8d2";

const countryNames = new Map(Object.entries(BUNDLE.names));
const WITHOUT_DATA = { ATA: "Antarctica", ATF: "French Southern Lands" }; // on the map only

// Groups of countries, such as the EU (04_groups.js): id -> { id, name, alias, members: [iso3, ...] }
const GROUPS = new Map(BUNDLE.groups.map(group => [group.id, { ...group, members: group.members.split(" ") }]));
GROUPS.forEach(({ name }, id) => countryNames.set(id, name));
