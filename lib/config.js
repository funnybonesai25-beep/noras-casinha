/**
 * Property configuration — everything specific to Nora's Casinha lives here,
 * so the rest of the code stays generic (and reusable for another property).
 */

export const PROPERTY = {
  name: "Nora's Casinha",
  location: "Candolim, North Goa",
  timezone: "Asia/Kolkata",
  icalDomain: "noras-casinha.vercel.app"
};

/** Bookable units. `parent` units contain their `children`. */
export const UNITS = {
  full_3bhk: { label: "Full 3 BHK Floor", children: ["wing_2bhk", "wing_1bhk"] },
  wing_2bhk: { label: "2 BHK Main Wing", parent: "full_3bhk" },
  wing_1bhk: { label: "1 BHK Attached Wing", parent: "full_3bhk" }
};

export const UNIT_KEYS = Object.keys(UNITS);

/**
 * Calendar feeds the sync reads. `column` is the field in ota_feed_settings.
 * The site only READS these calendars; it never writes to Airbnb or Agoda.
 */
export const FEEDS = [
  { key: "airbnb_full_3bhk", source: "airbnb", unit: "full_3bhk", column: "airbnb_3bhk_url", label: "Airbnb · 3 BHK" },
  { key: "airbnb_wing_2bhk", source: "airbnb", unit: "wing_2bhk", column: "airbnb_2bhk_url", label: "Airbnb · 2 BHK" },
  { key: "airbnb_wing_1bhk", source: "airbnb", unit: "wing_1bhk", column: "airbnb_1bhk_url", label: "Airbnb · 1 BHK" },
  { key: "agoda_full_3bhk", source: "agoda", unit: "full_3bhk", column: "agoda_3bhk_url", label: "Agoda · 3 BHK" },
  { key: "agoda_wing_2bhk", source: "agoda", unit: "wing_2bhk", column: "agoda_2bhk_url", label: "Agoda · 2 BHK" },
  { key: "agoda_wing_1bhk", source: "agoda", unit: "wing_1bhk", column: "agoda_1bhk_url", label: "Agoda · 1 BHK" }
];

export const FEED_COLUMNS = FEEDS.map((f) => f.column);

/** Only these hosts are accepted as calendar links (blocks pointing the sync elsewhere). */
export const ALLOWED_FEED_HOSTS = [
  /(^|\.)airbnb\.[a-z.]+$/i,
  /(^|\.)agoda\.com$/i
];

/** How far ahead the public calendar and outgoing feeds look. */
export const HORIZON_DAYS = 540;
