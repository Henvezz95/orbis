// =========================================================================
// EMBEDDED DATA SNAPSHOT
// =========================================================================
const BUNDLE = JSON.parse(document.getElementById("data-bundle").textContent);
// Map feature id (ISO 3166-1 numeric, as used by world-atlas) -> [ISO3, display name]
const ISO_NUM_MAP = BUNDLE.isoCountries;
// Features in countries-110m that carry no numeric id
const NAME_TO_ISO3 = { "Kosovo": "XKX" };
const WORLD = "WLD";
const EU = "EU27";
const AGGREGATES = new Set([WORLD, EU]);
const FIRST_DATA_YEAR = 1960;
const LAST_DATA_YEAR = new Date().getFullYear() - 1; // the current year is incomplete or a projection
const CARRY_YEARS = 3; // in year mode, reuse a country's value from up to N years earlier
const NO_DATA_FILL = "#d5d8d2";

const countryNames = new Map(Object.entries(BUNDLE.names));
Object.values(ISO_NUM_MAP).forEach(([iso3, name]) => {
  if (countryNames.has(iso3)) countryNames.set(iso3, name);
});

// Groups of countries, such as the EU (04_groups.js): id -> { id, name, alias, members: [iso3, ...] }
const GROUPS = new Map(BUNDLE.groups.map(group => [group.id, { ...group, members: group.members.split(" ") }]));
GROUPS.forEach(({ name }, id) => countryNames.set(id, name));
