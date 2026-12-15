import { useState, useRef, useEffect } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./mapControls.css";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import dailyData from "./data/conditions.json";

// Leaflet's default marker icon references relative image paths that break
// under Vite's bundling (the images never resolve, leaving a blank/broken
// pin) — re-pointing them at the actual bundled asset URLs fixes it globally
// for every L.marker() call in this file.
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({ iconUrl: markerIcon, iconRetinaUrl: markerIcon2x, shadowUrl: markerShadow });

// ── SHARED CONDITIONS ─────────────────────────────────────────────────────────
// Only the truly evergreen config lives here. Everything that changes day-to-day
// (date, wind, weather, tide, moon phase, forecast, local bite report) comes from
// src/data/conditions.json, which the daily GitHub Action overwrites automatically.
const STATIC_CONDITIONS = {
  launch: "Shipyard Marina · 116 Shipyard Rd, Freeport FL 32439 · (850) 866-3865 · Open 7:30 AM–5 PM. Cruise 4 miles down the creek to east Choctawhatchee Bay. Fuel on-site. Copeland's Bait & Tackle: 17290 US-331 S · open 6 AM · (850) 835-4277.",
  windGuidance: [
    { dir: "N", icon: "↓", advice: "Fish protected south shore — calm water, grass flats east of bridge" },
    { dir: "S", icon: "↑", advice: "Fish north shoreline — LaGrange Bayou mouth and creek edges" },
    { dir: "E", icon: "→", advice: "Fish the bridge — east wind pushes bait against west pilings" },
    { dir: "W", icon: "←", advice: "Fish bayou mouths — LaGrange and Alaqua mouths concentrate fish" },
    { dir: "SW", icon: "↖", advice: "Fish LaGrange/Alaqua mouths and north shoreline — SW wind pushes bait toward both" },
    { dir: "NW", icon: "↘", advice: "Fish south shore and bayou mouths — NW wind pushes bait that direction" },
    { dir: "SE", icon: "↖", advice: "Fish the bridge and north shoreline — SE wind behaves like a mix of E and S" },
    { dir: "NE", icon: "↙", advice: "Fish the bridge and south shore — NE wind behaves like a mix of E and N" },
  ],
  windWarning: "Winds over 15 knots: Stay inside LaGrange Bayou. Avoid crossing open bay water.",
  lureMatrix: {
    "Cloudy morning": [
      { lure: "Spook Jr.", detail: "Bone color · Walk-the-dog across structure", category: "topwater" },
      { lure: "MirrOlure Top Dog", detail: "Black/silver · Low light topwater", category: "topwater" },
      { lure: "MirrOlure 52M", detail: "Suspending twitch bait · Count down and pause in low light", category: "twitch" },
    ],
    "Bright sun": [
      { lure: "White paddle-tail", detail: "1/8 oz jig · Slow bottom bounce", category: "paddletail" },
      { lure: "Gulp! Shrimp", detail: "New penny · Under popping cork", category: "shrimp_plastic" },
      { lure: "Rat-L-Trap 1/2 oz", detail: "Chrome/blue · Fan cast when fish are scattered in bright light", category: "rattle" },
    ],
    "Dirty water": [
      { lure: "New Penny soft plastic", detail: "High contrast in stained water", category: "paddletail" },
      { lure: "Gold spoon", detail: "Johnson weedless · Flash draws strikes", category: "spoon" },
    ],
    "Slightly stained": [
      { lure: "Chartreuse paddle-tail", detail: "1/8 oz jig · Visible in off-color water", category: "paddletail" },
      { lure: "White/chartreuse Z-Man", detail: "MinnowZ · Slow retrieve near grass", category: "paddletail" },
      { lure: "Gold spoon", detail: "Slow retrieve over grass and oyster bars", category: "spoon" },
    ],
  },
  regulations: [
    { species: "Redfish", rules: "18–27 in · 1 per person per day" },
    { species: "Speckled Trout", rules: "15–19 in slot · 3 per person per day · 1 over-slot (19+ in) per vessel · Closed February · (FWC rule eff. April 1, 2026)" },
    { species: "Flounder", rules: "14 in min · 5 per person per day · Gulf season closed Oct 15–Nov 30" },
    { species: "Pompano", rules: "11 in fork length min · 6 per person per day" },
    { species: "Black Drum", rules: "14 in min · 25 in max slot · 5 per person per day" },
    { species: "License", rules: "FL saltwater fishing license required" },
    { species: "Verify", rules: "Always confirm at myfwc.com — regulations change" },
  ],
};

const CONDITIONS = { ...dailyData, ...STATIC_CONDITIONS };
const FORECAST = dailyData.forecast;

// Structured, machine-checkable mirror of the closed-season rules already
// spelled out in STATIC_CONDITIONS.regulations' free-text `rules` strings
// (e.g. "Closed February", "Gulf season closed Oct 15–Nov 30") — kept as a
// separate table because parsing that prose reliably isn't worth it, but the
// two must be updated together if a season changes. Used to flag a species
// in the per-location confidence list instead of silently recommending
// harvest during a closed window.
const SEASON_CLOSURES = {
  "Speckled Trout": [{ startMonth: 2, startDay: 1, endMonth: 2, endDay: 29 }], // February, FWC rule eff. April 1 2026
  "Flounder": [{ startMonth: 10, startDay: 15, endMonth: 11, endDay: 30 }], // Gulf state season
};
function isClosedSeason(speciesName, dateISO) {
  const ranges = SEASON_CLOSURES[speciesName];
  if (!ranges || !dateISO) return false;
  const [, m, d] = dateISO.split("-").map(Number);
  return ranges.some(r =>
    (m > r.startMonth || (m === r.startMonth && d >= r.startDay)) &&
    (m < r.endMonth || (m === r.endMonth && d <= r.endDay))
  );
}

function getLocationNotes(loc) {
  return {
    ...loc,
    todaysCall: getTodaysCall(loc),
  };
}

// ── UNIFIED RATING SYSTEM ──────────────────────────────────────────────────
// Every score on the page (top forecast AND each location) uses this same
// scale and the same today's-storms/wind penalty, so "Excellent" never shows
// next to a 40% storm day while the forecast card says "Fair" for the same day.
function ratingLabel(score) {
  if (score >= 8) return "Excellent";
  if (score >= 7) return "Good";
  if (score >= 5.5) return "Fair";
  return "Poor";
}
function ratingColor(score) {
  return score >= 7.5 ? "#4ade80" : score >= 6 ? "#facc15" : "#f87171";
}
// Maps this report's species display names to the Atlas intelligence
// packet's species keys (public/atlas/intelligence.json, echoed into
// conditions.json as `speciesSignals` by build-atlas-intelligence.mjs).
// Species not tracked by that packet (e.g. Largemouth Bass, Spanish
// Mackerel, Pompano) are simply left unmapped and skipped below.
const SPECIES_SIGNAL_KEY = {
  "Speckled Trout": "spotted_seatrout",
  "Redfish": "redfish",
  "Flounder": "gulf_flounder",
  "Black Drum": "black_drum",
  "Sheepshead": "sheepshead",
};

// Finds which way the tide is moving at a given minutes-since-midnight,
// from the same H/L event list the tide curve renders. Extends one virtual
// event on each side using the day's actual average H-L spacing (same
// technique TideCurve uses) so a target time before the first event or
// after the last one still resolves instead of returning nothing.
function tideDirectionAt(events, targetMins) {
  if (!events || events.length < 2 || targetMins == null) return null;
  const pts = events.map(e => ({ ...e, mins: timeToMinutes(e.time) })).filter(e => e.mins != null).sort((a, b) => a.mins - b.mins);
  if (pts.length < 2) return null;
  const avgInterval = (pts[pts.length - 1].mins - pts[0].mins) / (pts.length - 1);
  if (!avgInterval) return null;
  const all = [...pts];
  // Extend virtual points on both ends (alternating H/L, avgInterval apart)
  // until targetMins is safely bracketed. A single virtual point on each
  // side (the original approach) covers the common case, but a day whose
  // only H and L happen to sit close together — e.g. near a
  // diurnal-inequality date, or the 3-Day Look Ahead's day-2/3 tide
  // predictions, which only carry that one day's events — can leave an
  // early-morning target short of the first virtual point, silently
  // returning null instead of a real direction. Capped iteration count
  // guards against runaway extension on degenerate data.
  let guard = 0;
  while (all[0].mins > targetMins && guard++ < 200) {
    all.unshift({ mins: all[0].mins - avgInterval, type: all[0].type === "H" ? "L" : "H" });
  }
  guard = 0;
  while (all[all.length - 1].mins < targetMins && guard++ < 200) {
    all.push({ mins: all[all.length - 1].mins + avgInterval, type: all[all.length - 1].type === "H" ? "L" : "H" });
  }
  for (let i = 0; i < all.length - 1; i++) {
    if (targetMins >= all[i].mins && targetMins <= all[i + 1].mins) {
      return all[i].type === "L" ? "incoming" : "outgoing"; // rising off a low = incoming, falling off a high = outgoing
    }
  }
  return null;
}

// Day-over-day change in bay water temp, in °F (positive = warming). A sharp
// swing matters as much as the absolute level — a fast post-front drop can
// shut a bite down even at an otherwise comfortable number, and a fast
// rebound after a cold snap can trigger a strong feeding push. Returns null
// (rather than 0) when yesterday's reading isn't available, so callers can
// tell "no change" apart from "no data".
function waterTempDelta() {
  const prev = CONDITIONS.previousDay?.waterTemp;
  const cur = CONDITIONS.waterTemp;
  return (typeof prev === "number" && typeof cur === "number") ? cur - prev : null;
}

// Takes a full LOCATIONS entry (not just its base score) so the
// tide-alignment and species-signal factors below have what they need.
// dayIndex selects which of FORECAST's 3 entries to score against (0 =
// today, 1 = tomorrow, 2 = day after). Every factor below is either a real
// per-day forecast (weather, tide, moon phase — update-conditions.mjs now
// fetches/computes all three out to day 2) or is explicitly noted as reused
// from today's single reading because no multi-day forecast source exists
// for it (water temp, water clarity, species-activity signal) — see each
// block's comment. The day-over-day *trend* bonuses (water-temp delta,
// which needs a real "yesterday" reading to compare against) only apply to
// today; extending a measured trend out to a day we have no real reading
// for would overstate how confident that projection actually is, so those
// are skipped entirely on day 1/2 rather than guessed at.
function adjustedScoreForDay(loc, dayIndex = 0) {
  const day = FORECAST[dayIndex] || {};
  let score = loc.overallScore;

  // Weather — real forecast for every day in the 3-day window.
  score -= (day.storms || 0) / 40; // 40% storm chance ≈ -1.0
  const windSpeed = dayIndex === 0 ? (CONDITIONS.wind?.speed || 0) : (day.windSpeed || 0);
  if (windSpeed > 15) score -= 1;

  // Moon phase / tidal strength — real forecast for every day (pure
  // astronomy computed for that specific date, not approximated). Spring
  // tides (new/full moon) push more water and move more bait; neap tides
  // (quarter moons) move noticeably less water and fish less predictably.
  const moon = (dayIndex === 0 ? CONDITIONS.moonPhase : (day.moonPhase || CONDITIONS.moonPhase) || "").toLowerCase();
  if (moon.includes("spring tide")) score += 0.3;
  else if (moon.includes("neap tide")) score -= 0.2;

  // Water temp — reds/trout get lethargic and push to deeper, cooler water
  // outside a comfortable activity range. No multi-day water-temp forecast
  // exists, so day 1/2 reuse today's single reading as a "conditions
  // roughly persist" assumption — reasonable over a couple of days, but not
  // a real prediction, which is why the trend bonus below stays today-only.
  const wt = CONDITIONS.waterTemp;
  if (typeof wt === "number" && (wt > 88 || wt < 55)) score -= 0.4;
  if (dayIndex === 0) {
    const wtDelta = waterTempDelta();
    if (wtDelta != null) {
      if (wtDelta <= -5) score -= 0.5; // sharp drop — classic post-front lockjaw
      else if (wtDelta >= 5) score += 0.2; // sharp rebound warm-up can trigger a feeding push
    }
  }

  // Water clarity — muddy/off-color water hurts sight-fishing and most of
  // the artificial presentations this report leans on. No forecast source;
  // reused from today's reading same as water temp above.
  const clarity = (CONDITIONS.waterClarity || "").toLowerCase();
  if (clarity.includes("muddy") || clarity.includes("off-color") || clarity.includes("off color")) score -= 0.3;

  // Tide alignment — does that day's tide match this spot's preferred stage
  // (per its own stops/species notes, captured in `bestTide`) during the
  // best fishing window? `bestTide` is "incoming" at all 10 locations —
  // checked every one's own stops/species notes directly (2026-08) rather
  // than assume that's a copy-paste artifact, and it holds up: the
  // mouth/oyster-bar stop is the highest-confidence pattern everywhere in
  // this bay, because bait gets pushed up onto that structure from the
  // open bay on the incoming tide — a real, shared estuary pattern, not a
  // lazy default. Real per-day tide predictions now back this check for
  // day 1/2 too (not just today), so the direction actually reflects that
  // specific day — the best-window start time (sunrise) is reused from
  // today across all 3 days, since sunrise shifts only ~1-2 min/day this
  // time of year, well within this check's tolerance.
  //
  // What genuinely does vary by location — derived straight from each
  // location's own `stops`, not a hand-set flag that could drift out of
  // sync with them — is whether there's also a documented fallback stop
  // built around the opposite tide (an interior deep hole or drop-off
  // explicitly tagged "Outgoing"). Every location has one except Alaqua,
  // whose three stops are Incoming / Mid-incoming / Any (bass water) —
  // nothing there for a falling tide. So a wrong-tide day costs almost
  // nothing where that fallback exists, and the full penalty only where
  // it genuinely doesn't.
  if (loc.bestTide) {
    const tideEvents = dayIndex === 0 ? CONDITIONS.tideEvents : (day.tideEvents?.length ? day.tideEvents : CONDITIONS.tideEvents);
    const dir = tideDirectionAt(tideEvents, getBestWindow().start);
    if (dir === loc.bestTide) score += 0.3;
    else if (dir) {
      const opposite = loc.bestTide === "incoming" ? "outgoing" : "incoming";
      const hasFallback = (loc.stops || []).some(s => typeof s.tide === "string" && new RegExp(opposite, "i").test(s.tide));
      score -= hasFallback ? 0.05 : 0.2;
    }
  }

  // Bay-wide species-activity signal, sourced from the Atlas's daily
  // intelligence packet — regional evidence only, not spot-specific proof
  // (see that packet's own scopeNote). No multi-day version of this exists
  // either (it's a read on the last week or two of reports, not a
  // forecast), so day 1/2 reuse today's signal on the same "recent pattern
  // reasonably persists a couple of days" assumption as water temp/clarity
  // above. Weighted across this location's whole species list (not just
  // its top pick) so two locations that share the same #1 species but
  // differ further down the list — e.g. one backed up by flounder and
  // black drum, another by sheepshead — actually score differently instead
  // of moving in lockstep. Each mapped species contributes in proportion
  // to its own confidence; species this packet doesn't track (Largemouth
  // Bass, Spanish Mackerel, Pompano) are skipped rather than guessed at.
  const signals = CONDITIONS.speciesSignals || [];
  const mapped = (loc.species || [])
    .map(s => ({ confidence: s.confidence, signal: signals.find(sig => sig.key === SPECIES_SIGNAL_KEY[s.name]) }))
    .filter(s => s.signal);
  const totalConfidence = mapped.reduce((sum, s) => sum + s.confidence, 0);
  if (totalConfidence > 0) {
    const weightedActivity = mapped.reduce((sum, s) => sum + s.confidence * (s.signal.current ? 1 : -1), 0) / totalConfidence;
    score += weightedActivity * 0.3; // scales to the same +/-0.3 range the old top-species-only check used
  }

  return Math.max(3, Math.min(10, Math.round(score * 10) / 10));
}

// Back-compat name for the day-0 (today) case — kept so every existing call
// site didn't need to change just to thread a dayIndex through.
function todaysAdjustedScore(loc) {
  return adjustedScoreForDay(loc, 0);
}

// Averages today's high temp and storm chance across whichever of the two
// forecast sources (NWS, Open-Meteo) actually returned a value.
function averageForecast() {
  const highs = [FORECAST[0]?.high, CONDITIONS.openMeteo?.[0]?.high]
    .filter((v) => typeof v === "number");
  const storms = [FORECAST[0]?.storms, CONDITIONS.openMeteo?.[0]?.stormChance]
    .filter((v) => typeof v === "number");
  const avg = (arr) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : null);
  return { high: avg(highs), storms: avg(storms), sourceCount: highs.length };
}

// ── TIME HELPERS ─────────────────────────────────────────────────────────────
// Parse "6:44 AM" style strings into minutes-since-midnight for math/graphing.
function timeToMinutes(t) {
  const m = t.match(/(\d+):(\d+)\s*(AM|PM)/i);
  if (!m) return null;
  let [, h, min, ap] = m;
  h = parseInt(h, 10); min = parseInt(min, 10);
  if (/PM/i.test(ap) && h !== 12) h += 12;
  if (/AM/i.test(ap) && h === 12) h = 0;
  return h * 60 + min;
}
function minutesToTime(mins) {
  mins = ((mins % 1440) + 1440) % 1440;
  let h = Math.floor(mins / 60), m = Math.round(mins % 60);
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, "0")} ${ap}`;
}
// Both CONDITIONS.date and previousDay.date are plain strings like "July 7,
// 2026" — JS's Date constructor parses that format natively, no custom
// parser needed.
function daysBetween(dateStrEarlier, dateStrLater) {
  const a = Date.parse(dateStrEarlier), b = Date.parse(dateStrLater);
  if (isNaN(a) || isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}
// ── BEST BET TODAY ───────────────────────────────────────────────────────────
// Ranks every location by that day's adjusted score and returns the top
// pick. dayIndex defaults to 0 (today); the 3-Day Look Ahead calls this for
// 1 and 2 as well so each day gets its own real Best Bet, not just today's.
function getBestBet(dayIndex = 0) {
  const ranked = LOCATIONS.map(loc => ({ loc, score: adjustedScoreForDay(loc, dayIndex) }))
    .sort((a, b) => b.score - a.score);
  return ranked[0];
}

// ── BEST FISHING WINDOW ──────────────────────────────────────────────────────
// Combines sunrise, storm timing, and heat index into a single "fish from X to Y" call.
function getBestWindow() {
  const sunrise = timeToMinutes(CONDITIONS.sunrise || "6:00 AM");
  let end = sunrise + 5 * 60; // default: 5-hour morning window
  let reason = "before the afternoon heat builds";
  // Only clip for storms when there's actually meaningful risk — stormWindow
  // (a "before X" time string) can still be populated by the pipeline even
  // on a 0%-chance day, which used to clip the window and say "before
  // storms build" with nothing actually building. Gated at the same 20%
  // threshold the storm-risk box, TideCurve's shaded range, and
  // getEveningWindow() already use, so this matches the rest of the app
  // instead of being the one place that ignored stormChance entirely.
  const stormWindow = (CONDITIONS.stormChance >= 20) ? (CONDITIONS.stormWindow || "") : "";
  const stormMatch = stormWindow.match(/before\s+(\d+)\s*(AM|PM)/i);
  if (stormMatch) {
    const stormEnd = timeToMinutes(`${stormMatch[1]}:00 ${stormMatch[2]}`);
    if (stormEnd && stormEnd < end) {
      end = stormEnd - 30; // build in a 30-min buffer before storms arrive
      reason = `before storms build (${stormWindow})`;
    }
  }
  return { start: sunrise, end, startText: minutesToTime(sunrise), endText: minutesToTime(end), reason };
}

// Evening/dusk counterpart to getBestWindow() — this used to not exist at
// all, which meant every "best window" claim on this page was hardcoded to
// morning regardless of actual conditions. Inshore species feed again as
// light drops and temps cool, so this mirrors the morning window's shape
// (a few hours, storm-aware) anchored to sunset instead of sunrise: starts
// 2.5 hours before sunset, runs 30 min past it (still fishable light, not
// full dark). Uses parseStormRange() (below) rather than duplicating its
// before/after parsing, since an evening window can get clipped from
// either side — storms clearing late ("after 4 PM") push the start later,
// storms building ("before 7 PM" meaning they arrive before then) pull the
// end earlier. Returns null if storm risk wipes the window out entirely.
function getEveningWindow() {
  const sunset = timeToMinutes(CONDITIONS.sunset || "7:00 PM");
  let start = sunset - 150; // 2.5 hours before sunset
  let end = sunset + 30; // 30 min past sunset
  let reason = "as temps cool toward dusk";

  const stormRange = (CONDITIONS.stormChance >= 20) ? parseStormRange(CONDITIONS.stormWindow) : null;
  if (stormRange) {
    const [riskStart, riskEnd] = stormRange;
    if (riskStart <= start && riskEnd >= end) return null; // storms cover the whole window
    if (riskStart > start && riskStart < end) {
      end = Math.min(end, riskStart - 30);
      reason = `before storms build (${CONDITIONS.stormWindow})`;
    } else if (riskEnd > start && riskEnd < end) {
      start = Math.max(start, riskEnd + 30);
      reason = `after storms clear (${CONDITIONS.stormWindow})`;
    }
  }
  if (start >= end) return null;
  return { start, end, startText: minutesToTime(start), endText: minutesToTime(end), reason };
}

// ── WHAT CHANGED SINCE YESTERDAY ─────────────────────────────────────────────
// Compares today's conditions against the previousDay snapshot the automation
// script captures each morning before overwriting. Returns a short plain-
// English line, or null if there's nothing to compare against yet (e.g. the
// very first run, before any previousDay data exists).
function getConditionsDiff() {
  const prev = CONDITIONS.previousDay;
  if (!prev) return null;
  const changes = [];
  if (prev.wind?.dir && prev.wind.dir !== CONDITIONS.wind.dir) {
    changes.push(`wind shifted ${prev.wind.dir} → ${CONDITIONS.wind.dir}`);
  }
  const todayHigh = FORECAST[0]?.high;
  if (typeof prev.high === "number" && typeof todayHigh === "number" && prev.high !== todayHigh) {
    const dir = todayHigh > prev.high ? "up" : "down";
    changes.push(`high ${dir} ${Math.abs(todayHigh - prev.high)}° (${prev.high}° → ${todayHigh}°)`);
  }
  const todayStorms = CONDITIONS.stormChance ?? FORECAST[0]?.storms ?? 0;
  if (typeof prev.stormChance === "number" && prev.stormChance !== todayStorms) {
    const dir = todayStorms > prev.stormChance ? "up" : "down";
    changes.push(`storm chance ${dir} ${Math.abs(todayStorms - prev.stormChance)}% (${prev.stormChance}% → ${todayStorms}%)`);
  }
  if (changes.length === 0) return "Conditions steady since yesterday — no meaningful change in wind, temps, or storm risk.";
  return `Since yesterday: ${changes.join(" · ")}.`;
}

// ── TEMPLATED DAILY COPY (no API call) ───────────────────────────────────────
// This used to be written by scripts/update-location-notes.mjs calling
// Claude once a day. That script only ever synthesized text from data the
// pipeline already had (wind, storm timing, tide, each location's own
// stops/species) — it never needed web search or anything Claude could see
// that this page can't — so it's assembled here instead: zero cost, always
// in sync with what's rendered elsewhere on the page, and with no risk of a
// stale/invented specific (a named catch, a number) surviving past the day
// it was true. update-bite-report.mjs is different — that one genuinely
// reads external fishing-report sites and paraphrases them, which nothing
// on this page can substitute for — and is the one piece that still calls
// the Anthropic API.
function resolveText(val, wind) {
  return typeof val === "function" ? val(wind) : val;
}

// Picks which of this location's stops to recommend for the tide direction
// actually happening during today's best window, falling back to its primary
// (bestTide-matching) stop otherwise — the same wrong-tide fallback logic
// adjustedScoreForDay() already uses to score the day, just reused here to
// pick a stop instead of a score.
function pickStopForTide(loc, tideDir) {
  if (!loc.stops?.length) return null;
  if (!tideDir || tideDir === loc.bestTide) return loc.stops[0];
  const opposite = loc.bestTide === "incoming" ? "outgoing" : "incoming";
  return loc.stops.find(s => typeof s.tide === "string" && new RegExp(opposite, "i").test(s.tide)) || loc.stops[0];
}

// Per-location "Today's advice" — deliberately doesn't repeat the wind-
// specific tip already shown in that stop's own step list below it (see
// leeSideBaitNote() and the Fishing Spots section); this says which stop to
// fish and why, given today's actual tide timing and top species, for both
// the morning and evening windows rather than assuming morning is always
// the only option.
function getTodaysCall(loc) {
  const morning = getBestWindow();
  const evening = getEveningWindow();
  const morningTide = tideDirectionAt(CONDITIONS.tideEvents, morning.start);
  const morningStop = pickStopForTide(loc, morningTide);
  if (!morningStop) return null;

  const sentences = [];
  if (CONDITIONS.stormChance >= 40) {
    sentences.push(`${CONDITIONS.stormChance}% chance of storms today${CONDITIONS.stormWindow ? ` (${CONDITIONS.stormWindow})` : ""} — fish the ${morning.startText}–${morning.endText} morning window and be ready to head in.`);
  } else if (CONDITIONS.stormChance >= 20) {
    sentences.push(`A ${CONDITIONS.stormChance}% storm chance keeps the morning window (${morning.startText}–${morning.endText}) the safer bet.`);
  } else {
    sentences.push(`Low storm risk today — morning (${morning.startText}–${morning.endText})${evening ? ` and evening (${evening.startText}–${evening.endText})` : ""} are both fair game.`);
  }

  const morningStopLabel = resolveText(morningStop.name, CONDITIONS.wind);
  if (morningTide && morningTide !== loc.bestTide) {
    sentences.push(`Morning tide will be ${morningTide} rather than this spot's usual ${loc.bestTide} pattern, so ${morningStopLabel} is the better morning call.`);
  } else {
    sentences.push(`Morning tide will be ${morningTide || loc.bestTide} — right in this spot's wheelhouse at ${morningStopLabel}.`);
  }

  if (evening) {
    const eveningTide = tideDirectionAt(CONDITIONS.tideEvents, evening.start);
    const eveningStop = pickStopForTide(loc, eveningTide);
    if (eveningStop) {
      const eveningStopLabel = resolveText(eveningStop.name, CONDITIONS.wind);
      sentences.push(eveningTide === loc.bestTide
        ? `Evening tide lines up the same way at ${eveningStopLabel} — just as worth fishing as the morning window today.`
        : `Evening runs ${eveningTide || "differently"} instead, so ${eveningStopLabel} is the better call if you're out at dusk.`);
    }
  }

  const top = (loc.species || [])[0];
  if (top) sentences.push(`Top target: ${top.name} — ${top.note}.`);

  return sentences.join(" ");
}

// Bay-wide equivalent of the old Claude-written "AI Summary" card — today's
// weather/storm picture plus the day's top-scoring location.
function getDailySummary() {
  const morning = getBestWindow();
  const evening = getEveningWindow();
  const best = getBestBet();
  const sentences = [`${CONDITIONS.weather} · ${CONDITIONS.wind.description}.`];
  sentences.push(CONDITIONS.stormChance >= 40
    ? `${CONDITIONS.stormChance}% storm chance${CONDITIONS.stormWindow ? ` (${CONDITIONS.stormWindow})` : ""} — plan around the morning window (${morning.startText}–${morning.endText}).`
    : `Morning (${morning.startText}–${morning.endText})${evening ? ` and evening (${evening.startText}–${evening.endText})` : ""} both look good today.`);
  if (best) sentences.push(`Today's top pick: ${best.loc.label} at ${best.score.toFixed(1)}/10 (${ratingLabel(best.score)}).`);
  return sentences.join(" ");
}

// ── BAIT INVENTORY & RECOMMENDATIONS ─────────────────────────────────────────
// ── LURE INVENTORY ────────────────────────────────────────────────────────────
const ALL_LURES = [
  { id: "none",           label: "None",                     emoji: "🚫" },
  { id: "topwater",       label: "Topwater Plugs",           emoji: "🎣" },
  { id: "paddletail",     label: "Paddle-Tail Soft Plastics", emoji: "🐟" },
  { id: "shrimp_plastic", label: "Shrimp-Imitation Plastic",  emoji: "🍤" },
  { id: "spoon",          label: "Gold/Silver Spoons",       emoji: "🥄" },
  { id: "twitch",         label: "Suspending Twitch Baits",  emoji: "🌊" },
  { id: "rattle",         label: "Lipless Rattle Baits",     emoji: "💥" },
];

const ALL_BAITS = [
  { id: "none",           label: "None",              emoji: "🚫" },
  { id: "live_shrimp",    label: "Live Shrimp",      emoji: "🦐" },
  { id: "mud_minnow",     label: "Mud Minnows",       emoji: "🐟" },
  { id: "fiddler_crab",   label: "Fiddler Crabs",     emoji: "🦀" },
  { id: "mullet",         label: "Live/Cut Mullet",   emoji: "🐠" },
  { id: "frozen_shrimp",  label: "Frozen Shrimp",     emoji: "🧊" },
  { id: "squid",          label: "Squid",             emoji: "🦑" },
  { id: "no_bait",        label: "Artificials Only",  emoji: "🪝" },
];

// Rigging & tips keyed to bait id
const BAIT_RECS = {
  live_shrimp: {
    rigs: [
      { name: "Popping Cork", detail: "18-inch leader · 1/0 kahle hook · Cork 18 inches above shrimp · Twitch every 10–15 sec" },
      { name: "Free-lined", detail: "No weight · 1/0 hook through tail · Deadly on calm days near structure" },
      { name: "Under a float", detail: "Slip float · Set depth to 1–2 ft off bottom · Drift over grass flats" },
      { name: "Bottom rig", detail: "Split shot 8 inches above hook · 2/0 kahle · For drum and sheepshead near pilings" },
    ],
    tip: "Hook through the tail for free-lining or cork rigs — keeps it alive longest. Hook through the horn (head) when bottom fishing so it can't burrow.",
  },
  mud_minnow: {
    rigs: [
      { name: "Jig head", detail: "1/4 oz jig · Hook up through lower lip · Hop along bottom for flounder" },
      { name: "Carolina rig", detail: "1/4 oz egg sinker · 12-inch fluorocarbon leader · 2/0 hook · Drag slowly on bottom" },
      { name: "Under cork", detail: "Popping cork · 18-inch leader · Hook through lips · Best near oyster bars" },
    ],
    tip: "Mud minnows are the top flounder bait in the bayous. Keep them in an aerated bucket — they die fast. Fish slowly on the bottom near structure.",
  },
  fiddler_crab: {
    rigs: [
      { name: "Bottom rig", detail: "1/0–2/0 hook · Thread through top of shell · No weight needed near pilings" },
      { name: "Split shot rig", detail: "Light split shot · 12-inch leader · Drift along oyster bar edges for sheepshead" },
    ],
    tip: "Best bait for sheepshead and black drum at the 331 Bridge pilings. Let it sit on the bottom — don't move it much. Use 20 lb fluorocarbon leader.",
  },
  mullet: {
    rigs: [
      { name: "Live under float", detail: "Large popping cork · 2/0–3/0 hook through back · Redfish and big trout" },
      { name: "Cut chunk on jig", detail: "1-inch chunk on 1/4 oz jig head · Drag on bottom · Deadly for flounder" },
      { name: "Free-lined live", detail: "No weight · 3/0 hook · Let it swim near grass edges and creek mouths" },
    ],
    tip: "Live finger mullet are top-tier redfish bait — free-lined near oyster bars. Cut mullet chunks on a jig head are arguably the best flounder bait in the bayous.",
  },
  frozen_shrimp: {
    rigs: [
      { name: "Bottom rig", detail: "1/4 oz egg sinker · 2/0 kahle hook · Whole shrimp with shell on · Drum, sheepshead" },
      { name: "Jig head", detail: "1/8 oz jig · Peeled shrimp on hook · Slow hop near oyster bars · Trout and reds" },
      { name: "Under cork", detail: "Popping cork · 18-inch leader · Peeled or whole · Works but not as well as live" },
    ],
    tip: "Thaw in saltwater, not fresh water. Keep it cold — warm frozen shrimp falls apart fast. Peel for jig fishing, leave shell on for bottom rigs so it stays on the hook longer.",
  },
  squid: {
    rigs: [
      { name: "Strip on bottom", detail: "1-inch strip on 2/0 hook · Egg sinker rig · Black drum and sheepshead at pilings" },
      { name: "Tipped jig", detail: "Small strip on paddle-tail jig · Adds scent to artificial — good in dirty water" },
    ],
    tip: "Squid is tough and stays on the hook well — great for fishing hard structure like pilings where you get snagged often. Black drum love it.",
  },
  no_bait: {
    rigs: [
      { name: "Gold Johnson Spoon", detail: "Slow retrieve over grass and oyster bars — most versatile artificial here" },
      { name: "Z-Man MinnowZ 3in", detail: "White or chartreuse · 1/8 oz jig · Slow twitch near grass edges" },
      { name: "Gulp! Shrimp", detail: "New Penny or Pumpkinseed · Closest artificial to live shrimp · Fish under cork" },
      { name: "MirrOlure Top Dog", detail: "Bone/chrome · Walk-the-dog at first light along pilings and bars" },
      { name: "MirrOlure 52M", detail: "Suspending twitch bait · Count down to depth, twitch and pause for trout" },
      { name: "Rat-L-Trap 1/2 oz", detail: "Chrome/blue · Fan cast grass flats when fish are scattered" },
    ],
    tip: "Gold spoon covers all four locations. Gulp! Shrimp in New Penny comes closest to live shrimp for trout. Work topwater until the sun clears the tree line, then switch to soft plastics.",
  },
};

// ── WIND HELPERS (drive dynamic stop text so it can never drift from actual conditions) ──
const DIR_WORD = { N: "north", S: "south", E: "east", W: "west", NE: "northeast", NW: "northwest", SE: "southeast", SW: "southwest" };
const OPPOSITE_DIR = { N: "S", S: "N", E: "W", W: "E", NE: "SW", SW: "NE", SE: "NW", NW: "SE" };

// NWS reports wind in the full 16-point compass (e.g. "WSW", "NNE"), but our
// advice text and highlighting only cover the 8 primary directions. Without
// this, a reading like "WSW" matched nothing anywhere — no highlighted row
// in Wind Guidance, a compass arrow silently defaulting to due north, and
// garbled text like "Bridge Pilings (WSW Side)". This lookup + snap function
// fixes all three at the source instead of patching each symptom separately.
const DIR16_TO_DEG = {
  N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
  S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5,
};
function dirToDegrees(dir) { return DIR16_TO_DEG[dir] ?? 0; }
const OCTANTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
function nearestOctant(dir) { return OCTANTS[Math.round(dirToDegrees(dir) / 45) % 8]; }

function leeSide(dir) { const oct = nearestOctant(dir); return DIR_WORD[OPPOSITE_DIR[oct]] || dir; }
function windWord(dir) { return DIR_WORD[nearestOctant(dir)] || dir; }
function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// Shared step-text generator for any stop built around oyster bars or other
// hard structure: with any real wind behind it, bait and the fish feeding on
// it stack against the downwind (lee) side of the structure — the same read
// the 331 Bridge stop already made, just reusable everywhere there's actual
// structure to have a lee side. On a near-calm day there's no lee to speak
// of, so fish spread evenly instead of stacking. Only wired into stops that
// already reference real oyster bars/hard bottom below — grass-only stops
// don't get this, since there's no structure for "lee side" to mean anything.
function leeSideBaitNote(structureLabel = "the structure") {
  return (wind) => wind.speed > 3
    ? `${capitalize(windWord(wind.dir))} wind stacks bait against the ${leeSide(wind.dir)} side of ${structureLabel} — work that edge first`
    : `${wind.description} — calm enough that fish should be spread evenly across ${structureLabel}, not stacked on one side`;
}

// "Monday, July 20, 2026" → { day: "MON", month: "JUL", date: "20" }, for the
// compact date stamp on the share card.
function shortDate(dateStr) {
  const m = (dateStr || "").match(/^(\w{3})\w*,\s*(\w{3})\w*\s+(\d+)/);
  return m ? { day: m[1].toUpperCase(), month: m[2].toUpperCase(), date: m[3] } : { day: "", month: "", date: "" };
}

// Cuts at the last whole word within `max` chars instead of mid-word, so the
// share-card caption never ends on a fragment.
function truncateWords(text, max) {
  if (!text || text.length <= max) return text || "";
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut) + "…";
}

// ── PER-LOCATION REPORTS ──────────────────────────────────────────────────────
const LOCATIONS = [
  {
    id: "bridge",
    label: "331 Bridge",
    emoji: "🌉",
    lat: 30.4175, lng: -86.1604, // OpenStreetMap (Overpass) — midpoint of the bridge's "highway=trunk, bridge=yes, ref=US 331" way segments; unnamed in OSM, which is why Nominatim's name search missed it
    overallScore: 8.0,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Excellent",
    species: [
      { name: "Speckled Trout", confidence: 88, note: "Along pilings on incoming tide, topwater at first light" },
      { name: "Redfish", confidence: 82, note: "East side channel edge, gold spoon or live shrimp" },
      { name: "Black Drum", confidence: 72, note: "Bottom near pilings, cut crab or shrimp" },
      { name: "Sheepshead", confidence: 55, note: "Tight to pilings with fiddler crab" },
      { name: "Flounder", confidence: 40, note: "Deep channel under bridge, mud minnow on jig" },
    ],
    stops: [
      { order: 1, name: (wind) => `Bridge Pilings (${capitalize(leeSide(wind.dir))} Side)`, tide: "Incoming tide · sunrise", steps: [
        "Bone/white Spook Jr. topwater along pilings pre-dawn",
        "Switch to chartreuse paddle-tail as sun rises",
        (wind) => `${capitalize(windWord(wind.dir))} wind today — bait stacks on the ${leeSide(wind.dir)} face of pilings`,
      ] },
      { order: 2, name: "Channel Edge", tide: "Mid-incoming", steps: ["Gold Johnson spoon slow-retrieved through the channel", "Live shrimp under popping cork in 4–6 ft", "Target the depth change between grass and sand"] },
      { order: 3, name: "South Shore Grass Flats", tide: "Outgoing", steps: ["Weedless paddle-tail in white or new penny", "Sight fish tailing reds in 1–2 ft", (wind) => `${wind.description} — check for chop before committing here`] },
    ],
    aiNote: "The 331 Bridge spans the narrow neck of Choctawhatchee Bay, creating a current funnel where bait gets pushed through on both tides. The pilings hold trout, reds, sheepshead, and black drum year-round. The lee-side pilings are the prime ambush zone on incoming tides. Open water here is exposed to weather and chop — it is the first spot to become unfishable when wind picks up.",
    todaysCall: "Storm-watch day for the bridge — 40% chance of showers and thunderstorms, mainly before 4 PM, so launch early and keep an eye on the radar. SW wind at 5-10 mph stacks bait against the northeast pilings. This matches what guides are seeing bay-wide right now — reds and trout schooling tight to bridge structure as the summer pattern locks in. Get your fishing in during the morning window and be ready to head in if storms build.",
  },
  {
    id: "alaqua",
    label: "Alaqua Bayou",
    emoji: "🌿",
    lat: 30.4865855, lng: -86.2029980, // OpenStreetMap
    overallScore: 7.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Good",
    species: [
      { name: "Redfish", confidence: 90, note: "Oyster bars and creek bends, gold spoon or live shrimp" },
      { name: "Speckled Trout", confidence: 75, note: "Grass flat edges at bayou mouth on incoming tide" },
      { name: "Flounder", confidence: 65, note: "Mud bottom near oyster bars, mud minnow on jig" },
      { name: "Black Drum", confidence: 55, note: "Deeper holes in the bayou, shrimp on bottom" },
      { name: "Largemouth Bass", confidence: 45, note: "Upper creek near freshwater inflow, soft plastics" },
    ],
    stops: [
      { order: 1, name: "Bayou Mouth Oyster Bars", tide: "Incoming tide", steps: ["Gold spoon along oyster bar edges", "Live shrimp under popping cork", leeSideBaitNote("the oyster bars")] },
      { order: 2, name: "Creek Bends (Mid-Bayou)", tide: "Mid-incoming", steps: ["Slow-roll paddle-tail through bends", "Topwater along overhanging banks at dawn", "Mud minnow on 1/4 oz jig for flounder on bottom"] },
      { order: 3, name: "Upper Alaqua Creek", tide: "Any", steps: ["Transitions to bass-fishing style in upper reaches", "Soft plastics and small swimbaits near structure", "Watch for alligators — keep hooks away from the bank"] },
    ],
    aiNote: "Alaqua Bayou is protected water with a strong year-round redfish population, plus trout and flounder at the mouth. The oyster bars at the creek mouth are the prime spot. Tree cover keeps it a few degrees cooler than the open bay and offers shelter from wind and weather. The upper creek transitions toward brackish and holds bass alongside small reds.",
    todaysCall: "Fish the oyster bars at the bayou mouth early on the incoming tide with a gold spoon — a 40% chance of storms moves in by afternoon, mainly before 4 PM, so this is a morning-window day. SW wind 5-10 mph. Water temps sitting in the low 80s bay-wide right now, and the trout bite has been strong the last several days — good sign for the mouth flats. Tree line offers some storm shelter if you need to duck in.",
  },
  {
    id: "basin",
    label: "Basin Bayou",
    emoji: "🦅",
    lat: 30.4940855, lng: -86.2432766, // OpenStreetMap
    overallScore: 7.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Good",
    species: [
      { name: "Redfish", confidence: 85, note: "Shallow grass flats and oyster bars throughout" },
      { name: "Speckled Trout", confidence: 70, note: "Bayou mouth and deeper grass flat edges" },
      { name: "Flounder", confidence: 60, note: "Sandy pockets near the mouth, mud minnow" },
      { name: "Black Drum", confidence: 50, note: "Deeper holes, shrimp or cut crab on bottom" },
      { name: "Pompano", confidence: 35, note: "Bayou mouth on moving tide, small jig or sand flea" },
    ],
    stops: [
      { order: 1, name: "Basin Bayou Mouth", tide: "Incoming tide", steps: ["Live shrimp under popping cork", "Work the tide line where bay meets bayou", "Pompano possible on small jigs near the mouth"] },
      { order: 2, name: "Interior Grass Flats", tide: "Mid-incoming", steps: ["Weedless gold spoon — slow retrieve over grass", "Sight fish for tailing reds in skinny water", "Stay shallow — most reds here are in under 2 feet"] },
      { order: 3, name: "Oyster Bar Edges", tide: "Outgoing", steps: ["Switch to paddle-tail on falling tide", "Work parallel to oyster edges, not over them", "Flounder stack in sandy pockets adjacent to bars", leeSideBaitNote("these oyster bars")] },
    ],
    aiNote: "Basin Bayou sees less pressure than Alaqua and LaGrange, which means less-educated fish. The interior grass flats are classic sight-fishing territory for reds — poling or drifting quietly in under 2 feet. Pompano occasionally show at the mouth on moving tides in late spring and early summer. Less protected than LaGrange when weather builds.",
    todaysCall: "Sunny calm day — smooth water is ideal for sight-fishing the interior grass flats. Perfect for spotting tailing reds in skinny water, and guides have been finding some genuinely big reds on the flats this week — including a 40+ inch bull redfish reported near Santa Rosa Beach. Start at the mouth with small jigs for pompano on the moving tide, then pole inside as the sun climbs.",
  },
  {
    id: "lagrange",
    label: "LaGrange Bayou",
    emoji: "🦪",
    lat: 30.4668636, lng: -86.1457743, // OpenStreetMap
    overallScore: 8.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Excellent",
    species: [
      { name: "Speckled Trout", confidence: 92, note: "Oyster bars and grass flats — best trout spot in the area" },
      { name: "Redfish", confidence: 85, note: "Shallow flats and creek edges, especially on falling tide" },
      { name: "Flounder", confidence: 60, note: "Sandy bottom near oyster bars, mud minnow on jig" },
      { name: "Black Drum", confidence: 55, note: "Deep holes inside bayou, shrimp on bottom" },
      { name: "Sheepshead", confidence: 45, note: "Dock pilings and any hard structure inside bayou" },
    ],
    stops: [
      { order: 1, name: "LaGrange Mouth Oyster Bars", tide: "Incoming tide", steps: ["Popping cork with live shrimp — classic setup", "Bone topwater along bar edges at first light", "Best trout spot in the area on incoming tide", leeSideBaitNote("the oyster bars")] },
      { order: 2, name: "Interior Grass Flats", tide: "Mid-incoming", steps: ["Gold spoon or weedless paddle-tail", "Slow retrieve over submerged grass", "Reds and trout both active here mid-morning"] },
      { order: 3, name: "Deep Holes (Interior)", tide: "Outgoing or any falling water", steps: ["Fish deeper holes with shrimp on bottom for black drum", "Sheepshead near any dock pilings or hard structure", "Protected water makes a good late-morning stop as heat builds"] },
    ],
    aiNote: "LaGrange is the top trout producer in this report — its oyster bars at the mouth are legendary, and the interior grass flats hold reds year-round. Deep holes inside hold black drum and sheepshead. The bayou is also the most protected water on this side of the bay, making it the go-to spot when weather builds. Premium spot in both calm and rough conditions.",
    todaysCall: "Premium trout day — sunny, calm, no weather pressure. Hit the oyster bars at the mouth at sunrise with popping cork and live shrimp. Guides across the bay have been calling the trout bite genuinely strong this week with water temps in the low 80s, and LaGrange's oyster bars are exactly the kind of structure that's been producing. As the sun climbs, switch to gold spoon on the interior grass flats. This is the best trout chance of the week.",
  },
  {
    id: "mallet",
    label: "Mallet Bayou",
    emoji: "🌱",
    lat: 30.4532529, lng: -86.1454966, // OpenStreetMap node, natural=bay, gnis:feature_id=286328 — confirmed against GNIS (Mallet Bayou, Walton County, FL)
    overallScore: 6.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Fair",
    species: [
      { name: "Redfish", confidence: 75, note: "Confluence with LaGrange Bayou and marsh edges throughout" },
      { name: "Speckled Trout", confidence: 65, note: "Near the confluence on incoming tide, same bite as LaGrange next door" },
      { name: "Flounder", confidence: 48, note: "Sandy pockets near the mouth, mud minnow on jig" },
      { name: "Black Drum", confidence: 42, note: "Interior holes, shrimp on bottom" },
      { name: "Sheepshead", confidence: 32, note: "Any hard structure near the confluence, fiddler crab" },
    ],
    stops: [
      { order: 1, name: "Confluence with LaGrange Bayou", tide: "Incoming tide", steps: ["Live shrimp under popping cork working the mouth", "Gold spoon along any visible oyster structure", leeSideBaitNote("the oyster structure"), (wind) => `${wind.description} — pair this with LaGrange Bayou on the same trip`] },
      { order: 2, name: "Marsh Edges", tide: "Mid-incoming", steps: ["Weedless paddle-tail along the grass line", "Watch for wakes and tailing fish in skinny water", "Quieter than LaGrange itself — less boat traffic this far up"] },
      { order: 3, name: "Interior Holes", tide: "Outgoing", steps: ["Shrimp on bottom in deeper holes for black drum", "Sheepshead near any dock or hard structure", "Fall back here once the confluence bite slows"] },
    ],
    aiNote: "Mallet Bayou is a small tributary that feeds directly into LaGrange Bayou — this dashboard's top trout producer — just south of Freeport in Walton County. That direct connection means LaGrange's oyster-bar trout-and-redfish pattern plausibly extends up into this smaller, quieter water, though there's far less documented fishing history for Mallet Bayou itself than for LaGrange, hence the more conservative numbers here. Its small size and interior character likely make it a calm-water fallback when wind picks up on the open bay.",
    todaysCall: "Treat Mallet Bayou as a quiet extension of a LaGrange Bayou trip rather than a standalone destination — work the confluence and marsh edges on the incoming tide, then fall back to the interior holes as it drops. General wind, storm, and tide guidance for LaGrange applies here too, but treat any species pattern as a reasonable inference from its larger neighbor rather than a proven local pattern.",
  },
  {
    id: "fourmile",
    label: "Four Mile Creek",
    emoji: "🛶",
    lat: 30.488505, lng: -86.13732, // corrected 2026-07-29 — the NOAA-chart/Shipyard-Marina-address point landed on the marina's warehouse rooftop, not the creek; moved into the open channel just downstream of the docks, verified against satellite imagery
    overallScore: 7.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Good",
    species: [
      { name: "Redfish", confidence: 85, note: "Grass flat edges and creek bends — tailing reds in skinny water" },
      { name: "Speckled Trout", confidence: 75, note: "Deeper bends and channel edges, especially near the bay end" },
      { name: "Flounder", confidence: 65, note: "Sandy bottom at creek bends and the bay mouth, mud minnow on jig" },
      { name: "Largemouth Bass", confidence: 50, note: "Upper creek near freshwater transition, soft plastics near overhangs" },
      { name: "Black Drum", confidence: 45, note: "Deeper holes mid-creek, shrimp on bottom" },
    ],
    stops: [
      { order: 1, name: "Upper Creek (Near Shipyard)", tide: "Any — fish on the way out", steps: ["Overhanging banks and fallen structure hold bass and juvenile reds", "Small paddle-tail or soft plastic near shaded banks", "Quiet water — pole or drift, no running the motor"] },
      { order: 2, name: "Mid-Creek Grass Flats", tide: "Incoming tide — bait pushes up from bay", steps: ["Weedless gold spoon along grass edges", "Popping cork with live shrimp in 2-4 ft", "Watch for wakes and surface disturbances — reds visible here"] },
      { order: 3, name: "Creek Mouth (Bay Entry)", tide: "Incoming or outgoing — best on moving water", steps: ["Prime flounder zone where creek meets bay", "Mud minnow on 1/4 oz jig dragged on bottom", "Free-line live shrimp on the current seam for trout and reds"] },
    ],
    aiNote: "Four Mile Creek is the tidal creek that runs between Shipyard Marina and Choctawhatchee Bay. Tidal flow pushes baitfish up the creek on incoming tides, concentrating reds and trout in the bends and grass edges. The upper section near Shipyard transitions toward brackish and holds bass alongside small reds. The creek mouth where it joins the bay is a prime flounder zone. Because it is short and protected, it is your safest fishery when weather threatens — you are minutes from the dock anywhere on it.",
    todaysCall: "Glass-smooth creek conditions — pole or drift the bends quietly for tailing reds and trout. Hit the mid-creek grass flats and the creek mouth at first light on the incoming tide. Bay-wide reports have the trout bite running hot with water in the low 80s, so don't overlook this creek just because it's small — that pattern of fish stacking tight to structure applies here too. No weather pressure means you can work the creek fully or continue out to the bay.",
  },
  {
    id: "hogtown",
    label: "Hogtown Bayou",
    emoji: "🌾",
    lat: 30.3979769, lng: -86.2454994, // OpenStreetMap
    overallScore: 7.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Good",
    species: [
      { name: "Speckled Trout", confidence: 88, note: "Grass flats and grassy patches — peak summer bite, schools active early morning" },
      { name: "Redfish", confidence: 82, note: "Oyster bars and marsh grass edges, especially incoming tide" },
      { name: "Spanish Mackerel", confidence: 55, note: "Open bay side of mouth on moving tide, Clark spoon trolled slow" },
      { name: "Flounder", confidence: 50, note: "Sandy bottom transition zones, mud minnow on jig" },
      { name: "Black Drum", confidence: 45, note: "Deeper holes inside bayou, shrimp or crab on bottom" },
    ],
    stops: [
      { order: 1, name: "Bayou Mouth Grass Flats", tide: "Incoming tide · first light", steps: ["Topwater along grass bed edges — trout active pre-dawn", "Switch to chartreuse paddle-tail as sun rises", "Wade or drift quietly — less boat pressure here than bridge area"] },
      { order: 2, name: "Interior Grassy Patches", tide: "Mid-incoming", steps: ["Popping cork with live shrimp over grass in 2-4 ft", "Gold spoon slow-retrieved parallel to grass edges", "Watch for surface wakes — tailing reds visible in clear water"] },
      { order: 3, name: "Bay Side Drop-off", tide: "Outgoing", steps: ["Troll a Clark spoon for Spanish mackerel on falling tide", "Free-line live shrimp along the depth change", "Deeper channel holds flounder on outgoing current"] },
    ],
    aiNote: "Hogtown Bayou is the signature fishing spot of the Santa Rosa Beach guides and one of the most productive trout flats on Choctawhatchee Bay. It sees regular pressure but produces consistently. Summer mornings are peak — trout stack on the grass in 2-4 feet. Spanish mackerel show at the mouth on moving tides. Notably further from the 331 bridge than the other bayous — factor in run time when planning.",
    todaysCall: "Green light for Hogtown today — the long run is now safe. Smooth water and no storm threat make this a top pick for trout numbers, and the timing lines up: this is the Santa Rosa Beach spot where guides landed a 40+ inch, 26 lb bull redfish just this week, and the trout bite has been strong bay-wide. Fish the mouth at first light on the incoming tide with popping cork, then work interior grass flats. Plan run time so you are off by 10:30 AM before heat builds.",
  },
  {
    id: "mack",
    label: "Mack Bayou",
    emoji: "🌊",
    lat: 30.4003944, lng: -86.3030728, // OpenStreetMap
    overallScore: 7.0,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Good",
    species: [
      { name: "Redfish", confidence: 78, note: "Marsh grass edges and oyster bars throughout the bayou" },
      { name: "Speckled Trout", confidence: 68, note: "Bayou mouth on incoming tide, especially early morning" },
      { name: "Flounder", confidence: 55, note: "Sandy pockets near the mouth, mud minnow on jig" },
      { name: "Black Drum", confidence: 45, note: "Deeper holes inside the bayou, shrimp on bottom" },
      { name: "Sheepshead", confidence: 40, note: "Any hard structure or dock pilings near the mouth" },
    ],
    stops: [
      { order: 1, name: "Bayou Mouth", tide: "Incoming tide", steps: ["Live shrimp under popping cork along the mouth", "Gold spoon slow-retrieved over oyster structure", leeSideBaitNote("the oyster structure"), (wind) => `${wind.description} — calm mornings are worth the run out here`] },
      { order: 2, name: "Marsh Grass Edges", tide: "Mid-incoming", steps: ["Weedless paddle-tail worked along grass lines", "Watch for tailing reds in skinny water on a rising tide", "Sight-fishing quality similar to the state-park bayous further north"] },
      { order: 3, name: "Interior Holes", tide: "Outgoing", steps: ["Shrimp or cut bait on bottom for black drum", "Sheepshead near any structure with fiddler crab", "Good fallback once the mouth bite slows on the drop"] },
    ],
    aiNote: "Mack Bayou sits on the barrier-island (30-A) side of Choctawhatchee Bay near Topsail Hill Preserve State Park, well west of the 331 Bridge — this is a long-run destination, not a quick local trip. It shares the same protected-bayou character as Alaqua and LaGrange (marsh grass, oyster bars, a few interior holes) and sees noticeably less fishing pressure simply because of the distance. Neighbors Hewett Bayou and Buck Bayou immediately to the east, so all three can realistically be fished in one trip.",
    todaysCall: "Mack Bayou is a run-time spot — check that the long haul out here is worth it before committing. Fish the mouth and grass edges early on the incoming tide, then drop into the interior holes as the tide falls. Bay-wide conditions and bite trends generally apply here too, since the habitat mirrors the closer-in bayous — just budget extra time getting to and from the dock.",
  },
  {
    id: "hewett",
    label: "Hewett Bayou",
    emoji: "🦀",
    lat: 30.3964205, lng: -86.2877798, // Nudged into the main basin 2026-07-29 — the USGS/topozone GNIS point (30.3979771,-86.2866115) sits right at the shoreline tip, where OSM's standard tile style doesn't fill this narrow bayou as water until zoom 16+, so the marker rendered on "land" at the app's zoom-14 mini-map even though it's technically in the bayou. This point sits ~30m off the nearest dock in the open basin, verified against satellite imagery, and renders correctly as water at zoom 14.
    overallScore: 7.0,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Good",
    species: [
      { name: "Redfish", confidence: 80, note: "Oyster bars and marsh edges — similar pattern to Mack Bayou next door" },
      { name: "Speckled Trout", confidence: 70, note: "Deeper water near the mouth on moving tide" },
      { name: "Flounder", confidence: 55, note: "Sandy transition zones near the entrance, mud minnow on jig" },
      { name: "Sheepshead", confidence: 45, note: "Structure and pilings near the mouth, fiddler crab" },
      { name: "Black Drum", confidence: 40, note: "Interior holes, shrimp on bottom" },
    ],
    stops: [
      { order: 1, name: "Bayou Entrance", tide: "Incoming tide", steps: ["Popping cork with live shrimp working the entrance", "Gold spoon along any visible oyster structure", leeSideBaitNote("the oyster structure"), (wind) => `${wind.description} — pair this with Mack Bayou next door on the same trip`] },
      { order: 2, name: "Marsh Edges", tide: "Mid-incoming", steps: ["Weedless paddle-tail along the grass line", "Watch for wakes and tailing fish in skinny water", "Low boat traffic out here compared to bayous near the bridge"] },
      { order: 3, name: "Interior Water", tide: "Outgoing", steps: ["Shrimp on bottom in deeper holes for black drum", "Sheepshead near any dock or hard structure", "Fall back here once the entrance bite slows"] },
    ],
    aiNote: "Hewett Bayou sits immediately east of Mack Bayou on the barrier-island (30-A) side of Choctawhatchee Bay, near Topsail Hill Preserve State Park — another long-run spot from the 331 Bridge, but one that pairs naturally with Mack and Buck Bayou in the same trip. Same protected-bayou habitat as its neighbors: oyster bars and marsh grass at the mouth, a few deeper interior holes further in. Fishing pressure here is light simply because of the distance from the main boat ramps.",
    todaysCall: "Treat Hewett Bayou as part of a north-shore run alongside Mack and Buck Bayou rather than a standalone trip. Work the entrance and marsh edges early on the incoming tide, then fall back to the interior holes as the tide drops. General bay-wide wind and storm guidance applies the same way it does at the closer bayous — the extra factor here is simply run time.",
  },
  {
    id: "buck",
    label: "Buck Bayou",
    emoji: "🦌",
    lat: 30.4079007, lng: -86.3087806, // OpenStreetMap
    overallScore: 6.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Fair",
    species: [
      { name: "Redfish", confidence: 72, note: "Marsh grass edges throughout the bayou" },
      { name: "Speckled Trout", confidence: 60, note: "Near the mouth on incoming tide" },
      { name: "Flounder", confidence: 50, note: "Sandy pockets near the entrance" },
      { name: "Black Drum", confidence: 40, note: "Interior holes, shrimp on bottom" },
      { name: "Sheepshead", confidence: 35, note: "Any hard structure near the mouth" },
    ],
    stops: [
      { order: 1, name: "Bayou Mouth", tide: "Incoming tide", steps: ["Live shrimp under popping cork at the entrance", "Gold spoon over any oyster or hard bottom", "Smallest and least-fished of the three north-shore bayous", leeSideBaitNote("any oyster or hard bottom here")] },
      { order: 2, name: "Marsh Grass Edges", tide: "Mid-incoming", steps: ["Weedless paddle-tail along grass edges", "Sight-fish for tailing reds if water is clear", "Quiet water — pole or drift rather than run the motor"] },
      { order: 3, name: "Interior Water", tide: "Outgoing", steps: ["Shrimp on bottom in deeper spots for black drum", "Good last stop before heading back out to the bay"] },
    ],
    aiNote: "Buck Bayou is the smallest and least-documented of the three neighboring bayous (with Mack and Hewett) on the barrier-island (30-A) side of Choctawhatchee Bay near Topsail Hill Preserve State Park. Habitat and species mix should track its larger neighbors — marsh grass, some oyster structure, a modest interior — but there's less basis to speak confidently about it, hence the more conservative score and confidence numbers here. Best treated as a bonus stop on a Mack/Hewett Bayou trip rather than a standalone destination.",
    todaysCall: "Fish Buck Bayou as an add-on to a Mack/Hewett Bayou trip rather than the main destination — work the mouth and grass edges on the incoming tide. General wind, storm, and tide guidance for the north-shore bayous applies here too, but treat any species pattern here as a reasonable guess rather than a proven local pattern.",
  },
  {
    // Added 2026-12-15 from Danny's own report: reds and trout on the grass
    // flats, incoming tide, "Fair" overall, reds more reliable than trout.
    // Lures, wind and access aren't recorded yet. Fill them in from real
    // trips, never by guessing (see CLAUDE.md).
    id: "bunker",
    label: "Bunker Cove",
    emoji: "🌱",
    lat: 30.3889939, lng: -86.1052036, // GNIS (Bunker Cove, Walton County); checked against Esri imagery 2026-12-15, in open water at the cove mouth. Same point as the Atlas's JB-CV-001
    overallScore: 6.0,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Fair",
    species: [
      { name: "Redfish", confidence: 85, note: "Grass flats on the incoming tide" },
      { name: "Speckled Trout", confidence: 70, note: "Grass flats on the incoming tide" },
    ],
    stops: [
      { order: 1, name: "Grass Flats", tide: "Incoming tide", steps: [] },
    ],
    aiNote: "Bunker Cove is a marsh-lined cove south of Jolly Bay, near the Choctawhatchee River's South Mouth. Reds and trout work its grass flats on the incoming tide, with reds the more reliable of the two. Lures, wind and access details aren't recorded here yet; log what works in the Trip Log so they can be added.",
  },
  {
    // Added 2026-12-15 from Danny's own report: reds and trout on the
    // incoming tide, "Fair" overall, reds more reliable than trout. Where
    // in the lake they bite, lures, wind and access aren't recorded yet.
    // Fill them in from real trips, never by guessing (see CLAUDE.md).
    id: "ducklake",
    label: "Duck Lake",
    emoji: "🦆",
    lat: 30.4099205, lng: -86.1185516, // OpenStreetMap (node 369135204); checked against Esri imagery 2026-07-30, in open water. Same point as the Atlas's JB-DL-001
    overallScore: 6.0,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Fair",
    species: [
      { name: "Redfish", confidence: 85, note: "Best on the incoming tide" },
      { name: "Speckled Trout", confidence: 70, note: "Best on the incoming tide" },
    ],
    stops: [
      { order: 1, name: "Duck Lake", tide: "Incoming tide", steps: [] },
    ],
    aiNote: "Duck Lake is an enclosed marsh lake just south of Jolly Bay. Satellite imagery shows pale, shallow flats along its northeast edge. Reds and trout bite best on the incoming tide, with reds the more reliable of the two. Lures, wind and access details aren't recorded here yet; log what works in the Trip Log so they can be added.",
  },
  {
    // Added 2026-12-15 from Danny's own report: reds and trout on the
    // incoming tide, "Good" overall, reds more reliable than trout. Wind
    // exposure is the Atlas's aerial assessment (JB-PROP-001). Lures and
    // access aren't recorded yet. Fill them in from real trips, never by
    // guessing (see CLAUDE.md).
    id: "northgrass",
    label: "North Grass Flat",
    emoji: "🍃",
    lat: 30.428283, lng: -86.128438, // Atlas JB-PROP-001; re-checked against Esri imagery 2026-12-15, in open water on the patchy grass flat ~150 m off Jolly Bay's north shore
    overallScore: 7.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Good",
    species: [
      { name: "Redfish", confidence: 85, note: "On the grass flat on the incoming tide" },
      { name: "Speckled Trout", confidence: 70, note: "On the grass flat on the incoming tide" },
    ],
    stops: [
      { order: 1, name: "North Grass Flat", tide: "Incoming tide", steps: [] },
    ],
    aiNote: "North Grass Flat is a patchy grass flat about 150 m off Jolly Bay's north shoreline; the grass patches show clearly in satellite imagery. It's open to wind from the west around to the southeast, so any wind with a west-of-south component puts chop on it, while the shoreline blocks north and northeast winds. Reds and trout bite best on the incoming tide, with reds the more reliable of the two. Lures and access details aren't recorded here yet; log what works in the Trip Log so they can be added.",
  },
  {
    // Added 2026-12-15 from Danny's own report: redfish on the incoming
    // tide, "Good" overall. Danny picked this point (the west tip of the
    // long southern marsh island) from an imagery crop; the old Atlas pin
    // sat ~640 m east in a channel. Wind exposure is the Atlas's aerial
    // assessment. Lures and access aren't recorded yet. Fill them in from
    // real trips, never by guessing (see CLAUDE.md).
    id: "southpoint",
    label: "South Point",
    emoji: "🏝️",
    lat: 30.421667, lng: -86.138382, // Atlas JB-PROP-006; checked against Esri imagery 2026-12-15, in open water ~15 m off the point's west tip
    overallScore: 7.5,
    bestTide: "incoming", // matches this location's own stops[0]/species notes
    conditions: "Good",
    species: [
      { name: "Redfish", confidence: 85, note: "Off the point on the incoming tide" },
    ],
    stops: [
      { order: 1, name: "South Point", tide: "Incoming tide", steps: [] },
    ],
    aiNote: "South Point is the west tip of the long marsh island on the south side of Jolly Bay. It's open to wind from the west, southwest and south, with only the marsh to the north and northeast for shelter. A broad, pale sandy shoal spreads to its south and southwest in satellite imagery. Reds are the target here, best on the incoming tide. Lures and access details aren't recorded here yet; log what works in the Trip Log so they can be added.",
  },
];

// ── TRIP LOG ──────────────────────────────────────────────────────────────────
const EMPTY_TRIP = { date: "", hours: "", start: "", tide: "", wind: "", species: "", kept: "", lures: "", notes: "", archivedConditions: null };

// ── COMPONENTS ────────────────────────────────────────────────────────────────
// size is the only thing callers vary — the compact hero-card ring and the
// large share-card ring reuse this at different scales. All other numbers
// (stroke width, font sizes, text offsets) are derived from size so the
// original 82px proportions are preserved exactly at the default size.
function ScoreRing({ score, size = 82 }) {
  const stroke = Math.max(6, size * 0.085);
  const c = size / 2, r = c - stroke;
  const circ = 2 * Math.PI * r, fill = (score / 10) * circ;
  const color = score >= 7.5 ? "#4ade80" : score >= 6 ? "#facc15" : "#f87171";
  const numSize = size * 0.22, subSize = size * 0.12;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={c} cy={c} r={r} fill="none" stroke="#1a3828" strokeWidth={stroke} />
      <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth={stroke}
        strokeDasharray={`${fill} ${circ}`} strokeLinecap="round"
        transform={`rotate(-90 ${c} ${c})`} style={{ transition: "all 0.8s ease" }} />
      <text x={c} y={c - numSize * 0.18} textAnchor="middle" fill={color} fontSize={numSize} fontWeight="700" fontFamily="'Space Grotesk',sans-serif">{score}</text>
      <text x={c} y={c + numSize * 0.58} textAnchor="middle" fill="#7ab898" fontSize={subSize} fontFamily="'Space Grotesk',sans-serif">/10</text>
    </svg>
  );
}

// Compass-style wind indicator — faster to read at a glance than "SW 5-10 mph"
// text, especially with sun glare on a phone screen. Uses dirToDegrees (the
// full 16-point lookup defined above) so a reading like "WSW" points exactly
// where it should, instead of the old 8-point-only map silently defaulting
// unrecognized directions to due north.
function WindCompass({ dir, size = 64 }) {
  const deg = dirToDegrees(dir);
  const c = size / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={c} cy={c} r={c - 3} fill="none" stroke="#1a3828" strokeWidth="2" />
      {["N", "E", "S", "W"].map((d) => {
        const a = (DIR16_TO_DEG[d] - 90) * (Math.PI / 180);
        const x = c + (c - 12) * Math.cos(a), y = c + (c - 12) * Math.sin(a);
        return <text key={d} x={x} y={y + 4} textAnchor="middle" fontSize="10" fill="#4a6b58" fontFamily="'Space Grotesk',sans-serif">{d}</text>;
      })}
      {/* Arrow points in the direction wind is blowing TOWARD (i.e. where it pushes bait) */}
      <g transform={`rotate(${deg} ${c} ${c})`}>
        <line x1={c} y1={c + 14} x2={c} y2={c - 14} stroke="#4ade80" strokeWidth="3" strokeLinecap="round" />
        <polygon points={`${c - 6},${c - 8} ${c + 6},${c - 8} ${c},${c - 18}`} fill="#4ade80" />
      </g>
    </svg>
  );
}

// Simple tide curve — a smooth rise/fall between today's high and low, with a
// marker for the current time. Easier to read at a glance on a moving boat
// than parsing "High ~6:44 AM · Low ~7:03 PM" as text.
//
// Layout note: all label Y-positions below are deliberately spelled out as
// explicit numbers (not relative offsets) and checked against vbH, because a
// prior version computed the Low time's Y position as 212 while the viewBox
// only went to 200 — it was silently clipped off the bottom edge. Every text
// element's Y here is comfortably inside 0..vbH.
//
// Parses "before 4 PM" / "after 1 PM" style strings into a shaded time range
// so storm risk shows up directly on the same timeline as the tide, instead
// of needing to cross-reference the text banner separately.
function parseStormRange(stormWindow) {
  if (!stormWindow) return null;
  const m = stormWindow.match(/(before|after)\s+(\d+)\s*(AM|PM)/i);
  if (!m) return null;
  const mins = timeToMinutes(`${m[2]}:00 ${m[3]}`);
  if (mins == null) return null;
  return m[1].toLowerCase() === "before" ? [0, mins] : [mins, 1440];
}

function TideCurve({ events, sunrise, sunset, stormWindow, stormChance }) {
  if (!events || events.length < 2) return null;
  const pts = events.map(e => ({ ...e, mins: timeToMinutes(e.time) })).filter(e => e.mins != null).sort((a, b) => a.mins - b.mins);
  if (pts.length < 2) return null;
  const nowMins = (() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); })();

  const vbW = 400, vbH = 230;
  const padX = 30;
  const curveTopY = 54;     // where the High point sits on the curve
  const curveBottomY = 138; // where the Low point sits on the curve
  const axisY = 200;        // horizontal hour-axis line
  const tickLabelY = 222;   // hour numbers below the axis line

  const w = vbW - padX * 2;
  const yFor = (type) => type === "H" ? curveTopY : curveBottomY;
  const xFor = (mins) => padX + (mins / 1440) * w;
  const first = pts[0], last = pts[pts.length - 1];

  // Build the curve with cosine (ease-in/ease-out) interpolation between each
  // known point, sampled densely, instead of hand-placed bezier control
  // points. A prior version used "Q x-25,y x,y" control points, which
  // produced a visibly wrong hook on the left edge.
  //
  // A second bug showed up after that fix: this location has a diurnal tide
  // (one high, one low per day), and on days where that single high or low
  // lands very close to midnight (e.g. 12:51 AM), simply assuming the
  // "opposite" tide sits exactly at x=0 forces the curve to travel the full
  // high-to-low distance in the few minutes between midnight and that event
  // — an unnaturally steep near-vertical whip at the edge, not a real tide
  // shape. The fix: extrapolate virtual boundary points using the ACTUAL
  // observed spacing between real events, not a fixed midnight snap. This
  // keeps the curve's pace consistent regardless of where events fall.
  const avgInterval = pts.length >= 2
    ? (pts[pts.length - 1].mins - pts[0].mins) / (pts.length - 1)
    : 360; // fallback if somehow only one point made it through (shouldn't happen — we already return null above for pts.length < 2)

  const anchors = [...pts];
  // Extend left until we've covered before x=0, alternating H/L using the real spacing
  while (anchors[0].mins > -60) {
    const prevType = anchors[0].type === "H" ? "L" : "H";
    anchors.unshift({ mins: anchors[0].mins - avgInterval, type: prevType });
  }
  // Extend right until we've covered past x=1440
  while (anchors[anchors.length - 1].mins < 1500) {
    const nextType = anchors[anchors.length - 1].type === "H" ? "L" : "H";
    anchors.push({ mins: anchors[anchors.length - 1].mins + avgInterval, type: nextType });
  }

  const SAMPLES_PER_SEGMENT = 24;
  const pathPoints = [];
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i], b = anchors[i + 1];
    const yA = yFor(a.type), yB = yFor(b.type);
    for (let s = 0; s <= SAMPLES_PER_SEGMENT; s++) {
      if (i > 0 && s === 0) continue; // avoid duplicating the shared point between segments
      const f = s / SAMPLES_PER_SEGMENT;
      const eased = (1 - Math.cos(f * Math.PI)) / 2; // smooth ease, no overshoot
      const mins = a.mins + (b.mins - a.mins) * f;
      if (mins < -20 || mins > 1460) continue; // skip samples well outside the visible day — keeps the path array small
      const y = yA + (yB - yA) * eased;
      pathPoints.push([xFor(mins), y]);
    }
  }
  const path = pathPoints.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");

  const hourTicks = [0, 360, 720, 1080, 1440].map((m, i) => ({ mins: m, label: ["12A", "6A", "12P", "6P", "12A"][i] }));
  const stormRange = (stormChance >= 20) ? parseStormRange(stormWindow) : null;
  const sunriseMins = sunrise ? timeToMinutes(sunrise) : null;
  const sunsetMins = sunset ? timeToMinutes(sunset) : null;

  return (
    <div style={{ width: "100%", aspectRatio: `${vbW} / ${vbH}`, maxWidth: 460, margin: "0 auto" }}>
      <svg width="100%" height="100%" viewBox={`0 0 ${vbW} ${vbH}`} preserveAspectRatio="xMidYMid meet" style={{ display: "block" }}>

        {/* Storm-risk shading, drawn first so it sits behind the curve and labels */}
        {stormRange && (
          <rect x={xFor(stormRange[0])} y="4" width={xFor(stormRange[1]) - xFor(stormRange[0])} height={axisY - 4} fill="#f87171" opacity="0.12" />
        )}

        <path d={path} fill="none" stroke="#4ade80" strokeWidth="4" strokeLinecap="round" />

        {pts.map((p, i) => (
          <g key={i}>
            <circle cx={xFor(p.mins)} cy={yFor(p.type)} r="7" fill="#4ade80" />
            {/* High labels sit above the curve point; Low labels sit below it — each pair (name + time) is grouped tightly together and fully inside the viewBox */}
            <text x={xFor(p.mins)} y={p.type === "H" ? curveTopY - 18 : curveBottomY + 30} textAnchor="middle" fontSize="19" fontWeight="700" fill="#d1f0e0" fontFamily="'Space Grotesk',sans-serif">{p.type === "H" ? "High" : "Low"}</text>
            <text x={xFor(p.mins)} y={p.type === "H" ? curveTopY - 2 : curveBottomY + 48} textAnchor="middle" fontSize="17" fill="#86c7a0" fontFamily="'Space Grotesk',sans-serif">{p.time}</text>
          </g>
        ))}

        {/* Now marker */}
        <line x1={xFor(nowMins)} y1="14" x2={xFor(nowMins)} y2={axisY} stroke="#facc15" strokeWidth="2" strokeDasharray="4,4" />
        <text x={xFor(nowMins)} y="12" textAnchor="middle" fontSize="13" fontWeight="700" fill="#facc15" fontFamily="'Space Grotesk',sans-serif">now</text>

        {/* X-axis: hour markers so the curve has actual time context, not just two labeled dots */}
        <line x1={padX} y1={axisY} x2={vbW - padX} y2={axisY} stroke="#2a4a38" strokeWidth="1.5" />
        {hourTicks.map((t, i) => (
          <g key={i}>
            <line x1={xFor(t.mins)} y1={axisY - 4} x2={xFor(t.mins)} y2={axisY + 4} stroke="#2a4a38" strokeWidth="1.5" />
            <text x={xFor(t.mins)} y={tickLabelY} textAnchor="middle" fontSize="13" fill="#7ab898" fontFamily="'Space Grotesk',sans-serif">{t.label}</text>
          </g>
        ))}

        {/* Sunrise/sunset markers on the axis, so you can see at a glance whether
            the best tide window overlaps daylight without cross-referencing separately */}
        {sunriseMins != null && (
          <g>
            <line x1={xFor(sunriseMins)} y1={axisY - 4} x2={xFor(sunriseMins)} y2={axisY + 4} stroke="#facc15" strokeWidth="2" />
            <text x={xFor(sunriseMins)} y={axisY - 16} textAnchor="middle" fontSize="26">🌅</text>
          </g>
        )}
        {sunsetMins != null && (
          <g>
            <line x1={xFor(sunsetMins)} y1={axisY - 4} x2={xFor(sunsetMins)} y2={axisY + 4} stroke="#facc15" strokeWidth="2" />
            <text x={xFor(sunsetMins)} y={axisY - 16} textAnchor="middle" fontSize="26">🌇</text>
          </g>
        )}
      </svg>
    </div>
  );
}

function ConfBar({ pct }) {
  const c = pct >= 75 ? "#4ade80" : pct >= 50 ? "#facc15" : "#f87171";
  return (
    <div style={{ flex: 1, height: 5, background: "#1a3828", borderRadius: 3, overflow: "hidden" }}>
      <div style={{ width: `${pct}%`, height: "100%", background: c, borderRadius: 3, transition: "width 0.8s ease" }} />
    </div>
  );
}

function Tag({ children, color = "#1e3a2f", text = "#4ade80" }) {
  return (
    <span style={{ background: color, color: text, borderRadius: 4, padding: "3px 10px", fontSize: 16, fontWeight: 600, fontFamily: "'Space Grotesk',sans-serif", letterSpacing: "0.03em", border: `1px solid ${text}22` }}>{children}</span>
  );
}

function Collapsible({ title, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div style={{ marginBottom: 10, border: "1px solid #1a3828", borderRadius: 10, overflow: "hidden" }}>
      <button onClick={() => setOpen(!open)} style={{ width: "100%", background: "#0f2a1c", border: "none", padding: "11px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer", fontFamily: "'Space Grotesk',sans-serif" }}>
        <span style={{ fontSize: 16, color: "#7ab898", letterSpacing: "0.12em", textTransform: "uppercase", fontWeight: 600 }}>{title}</span>
        <span style={{ color: "#7ab898", fontSize: 16, transform: open ? "rotate(180deg)" : "none", transition: "0.2s" }}>▾</span>
      </button>
      {open && <div style={{ padding: "0 16px 14px", background: "#0a1f14" }}>{children}</div>}
    </div>
  );
}

// The visual card shown when you tap Share — designed to be screenshotted
// and sent as an image (group text, Instagram story), not read as a
// document. Sized 4:5 to match how those surfaces crop a portrait image.
function ShareCard({ C, bestBet }) {
  const { day, month, date } = shortDate(C.date);
  const caption = truncateWords(getDailySummary(), 130);
  const statStyle = { fontSize: 11, background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 6, padding: "5px 8px", color: "#86c7a0" };
  return (
    <div style={{
      position: "relative", aspectRatio: "4 / 5", borderRadius: 20,
      border: "1px solid #4ade8066",
      background: "radial-gradient(120% 90% at 50% 0%, #4ade8029, transparent 55%), linear-gradient(180deg, #0d2918 0%, #0a1f14 100%)",
      padding: "20px 18px 16px", display: "flex", flexDirection: "column",
      boxShadow: "0 30px 70px -28px #000000bb", overflow: "hidden",
      fontFamily: "'Space Grotesk',sans-serif",
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div style={{ fontSize: 12, letterSpacing: "0.1em", color: "#7ab898", lineHeight: 1.5 }}>
          <span style={{ color: "#f0faf4", fontWeight: 700 }}>331 BRIDGE</span><br />FISHING REPORT
        </div>
        <div style={{ fontSize: 12, color: "#4a6b58", textAlign: "right", lineHeight: 1.5 }}>{day}<br />{month} {date}</div>
      </div>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, margin: "6px 0" }}>
        <ScoreRing score={bestBet.score} size={124} />
        <div style={{ fontSize: 17, fontWeight: 700, color: "#f0faf4", marginTop: 6, textAlign: "center" }}>{bestBet.loc.emoji} {bestBet.loc.label} · {ratingLabel(bestBet.score)}</div>
        {caption && <div style={{ fontSize: 13, lineHeight: 1.6, color: "#d1f0e0", textAlign: "center", maxWidth: "30ch", margin: "10px auto 0" }}>{caption}</div>}
        <div style={{ display: "flex", gap: 6, justifyContent: "center", marginTop: 12, flexWrap: "wrap" }}>
          {C.wind?.description && <div style={statStyle}>💨 <b style={{ color: "#f0faf4" }}>{C.wind.description}</b></div>}
          {C.waterTemp && <div style={statStyle}>🌊 <b style={{ color: "#f0faf4" }}>{C.waterTemp}°F</b></div>}
          {C.stormChance != null && <div style={statStyle}>⛈️ <b style={{ color: "#f0faf4" }}>{C.stormChance}%</b></div>}
        </div>
      </div>
      <div style={{ marginTop: 6, paddingTop: 10, borderTop: "1px solid #1a3828", textAlign: "center", fontSize: 11, color: "#4a6b58", letterSpacing: "0.04em" }}>
        331fishingreport.com
      </div>
    </div>
  );
}

// ── FORECAST COMPONENT ─────────────────────────────────────────────────────────
function ForecastStrip() {
  return (
    <Collapsible title="📅 3-Day Look Ahead" defaultOpen={true}>
      <div style={{ marginTop: 12 }}>
        {FORECAST.map((day, i) => {
          // Score (and now Best Bet location) for every day in the window
          // comes from the same location-adjusted ranking, not a separate
          // formula — this used to only be true for i===0 (day.fishingScore
          // was its own independent number for tomorrow/day-after, which
          // could silently disagree with the location cards). Now every day
          // gets a real per-day Best Bet: real tide predictions and moon
          // phase for that specific date, real forecasted storms/wind —
          // see adjustedScoreForDay()'s comments for exactly which factors
          // are day-specific vs. reused from today (water temp, clarity,
          // species signal have no multi-day forecast source).
          const bestBet = getBestBet(i);
          const sc = bestBet.score;
          const color = ratingColor(sc);
          const rating = ratingLabel(sc);
          const stormColor = day.storms >= 60 ? "#f87171" : day.storms >= 30 ? "#facc15" : "#4ade80";
          return (
            <div key={i} style={{ marginBottom: 10, padding: "14px 14px", background: "#0f2a1c", borderRadius: 10, border: `1px solid ${color}33` }}>
              {/* Top row: day info + big score ring */}
              <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 10 }}>
                <ScoreRing score={sc} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 15, color: "#7ab898", textTransform: "uppercase", letterSpacing: "0.1em", fontWeight: 600 }}>{day.label}</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "#d1f0e0", marginBottom: 2 }}>{day.day}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: color }}>{rating} conditions</div>
                </div>
                <div style={{ fontSize: 37 }}>{day.emoji}</div>
              </div>

              {/* Best Bet for this specific day */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15, color: "#4ade80", fontWeight: 600, marginBottom: 8, background: "#0d2918", border: "1px solid #4ade8033", borderRadius: 8, padding: "6px 10px" }}>
                🏆 Best bet: {bestBet.loc.emoji} {bestBet.loc.label}
              </div>

              {/* Headline */}
              <div style={{ fontSize: 16, color: "#d1f0e0", marginBottom: 8 }}>{day.headline}</div>

              {/* Metrics row */}
              <div style={{ display: "flex", gap: 14, fontSize: 15, color: "#7ab898", marginBottom: 10, flexWrap: "wrap" }}>
                <span>🌡️ {day.high}°/{day.low}°F</span>
                <span>💨 {day.wind}</span>
                <span style={{ color: stormColor }}>⛈️ {day.storms}%</span>
              </div>

              {/* Tide times — real per-day NOAA predictions, not reused from today (see FORECAST comment above) */}
              {day.tideEvents?.length > 0 && (
                <div style={{ fontSize: 15, color: "#7ab898", marginBottom: 10 }}>
                  🌊 {day.tideEvents.map((e, j) => (
                    <span key={j}>
                      {j > 0 && " · "}
                      {e.type === "H" ? "High" : "Low"} <b style={{ color: "#d1f0e0" }}>{e.time}</b>
                    </span>
                  ))}
                </div>
              )}

              {/* AI call */}
              <div style={{ fontSize: 16, color: "#86c7a0", lineHeight: 1.6, paddingTop: 10, borderTop: "1px solid #1a3828" }}>
                💡 {day.aiCall}
              </div>
            </div>
          );
        })}
      </div>
    </Collapsible>
  );
}

// ── BAIT PICKER COMPONENT ─────────────────────────────────────────────────────
function BaitPicker() {
  const [selected, setSelected] = useState(["none"]);

  function toggle(id) {
    if (id === "no_bait" || id === "none") {
      setSelected([id]);
      return;
    }
    setSelected(prev => {
      const cleared = prev.filter(x => x !== "no_bait" && x !== "none");
      return cleared.includes(id)
        ? cleared.filter(x => x !== id)
        : [...cleared, id];
    });
  }

  const recs = selected.flatMap(id => BAIT_RECS[id]?.rigs || []);
  const tips = [...new Set(selected.map(id => BAIT_RECS[id]?.tip).filter(Boolean))];
  const isNone = selected.includes("none");

  return (
    <Collapsible title="🪝 What Bait Do You Have?" defaultOpen={true}>
      <div style={{ marginTop: 12 }}>

        {/* Bait toggle grid */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 14 }}>
          {ALL_BAITS.map(b => {
            const on = selected.includes(b.id);
            return (
              <button key={b.id} onClick={() => toggle(b.id)} style={{
                padding: "10px 10px", borderRadius: 8, border: on ? "1px solid #4ade80" : "1px solid #1a3828",
                background: on ? "#0d2918" : "#0f2a1c", cursor: "pointer",
                fontFamily: "'Space Grotesk',sans-serif", textAlign: "left",
                display: "flex", alignItems: "center", gap: 8, transition: "all 0.15s",
              }}>
                <span style={{ fontSize: 22 }}>{b.emoji}</span>
                <span style={{ fontSize: 16, fontWeight: 600, color: on ? "#4ade80" : "#7ab898", lineHeight: 1.3 }}>{b.label}</span>
                {on && <span style={{ marginLeft: "auto", color: "#4ade80", fontSize: 16 }}>✓</span>}
              </button>
            );
          })}
        </div>

        {/* Tips */}
        {tips.map((tip, i) => (
          <div key={i} style={{ background: "#0d2918", border: "1px solid #4ade8033", borderRadius: 8, padding: "10px 14px", marginBottom: 10, fontSize: 16, color: "#d1f0e0", lineHeight: 1.65 }}>
            💡 {tip}
          </div>
        ))}

        {/* Rigs */}
        {recs.length > 0 ? recs.map((r, i) => (
          <div key={i} style={{ marginBottom: 8, padding: "10px 13px", background: "#0f2a1c", borderRadius: 8, border: "1px solid #1a3828" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#86c7a0" }}>{r.name}</div>
            <div style={{ fontSize: 16, color: "#7ab898", marginTop: 3, lineHeight: 1.6 }}>{r.detail}</div>
          </div>
        )) : isNone ? (
          <div style={{ textAlign: "center", color: "#7ab898", fontSize: 16, padding: "16px 0", lineHeight: 1.6 }}>
            No bait or lures — that's alright. Focus on precise casting near structure, sight-fishing shallow water, and working the tide window instead of relying on bait.
          </div>
        ) : (
          <div style={{ textAlign: "center", color: "#7ab898", fontSize: 16, padding: "16px 0" }}>Select what you have above to see rigging tips.</div>
        )}
      </div>
    </Collapsible>
  );
}

// ── LURE PICKER COMPONENT ─────────────────────────────────────────────────────
// Mirrors BaitPicker's pattern: check off what's actually in your tackle box,
// and it filters today's condition-based recommendations (from lureMatrix)
// down to just the categories you own, instead of always showing the same
// fixed list regardless of what you actually have with you.
// Cold-water note shown above the lure list from December through February.
// Keyed to the report's date (CONDITIONS.dateISO), same as isClosedSeason, so
// it follows the data being shown rather than the phone's clock.
const WINTER_LURE_NOTE = "Winter water: slow down. Trout and reds move into the deeper bayou holes and creek bends and won't chase. A slow-sinking shrimp imitation (D.O.A. Shrimp 3in or Vudu Shrimp, 1/8–1/4 oz) beats a cork now: let it sink, short twitch, count to five, repeat. Gulp! Shrimp still wins in stained water for its scent. Fish the warmest part of the afternoon.";

function isWinterMonth(dateISO) {
  const m = dateISO ? Number(dateISO.split("-")[1]) : new Date().getMonth() + 1;
  return m === 12 || m === 1 || m === 2;
}

function LurePicker({ lureKey, lureList }) {
  const [selected, setSelected] = useState(["none"]);
  const winter = isWinterMonth(CONDITIONS.dateISO);

  function toggle(id) {
    if (id === "none") { setSelected(["none"]); return; }
    setSelected(prev => {
      const cleared = prev.filter(x => x !== "none");
      return cleared.includes(id) ? cleared.filter(x => x !== id) : [...cleared, id];
    });
  }

  const isNone = selected.includes("none");
  const matches = isNone ? [] : lureList.filter(l => selected.includes(l.category));

  return (
    <Collapsible title={`🪝 Lures — ${lureKey}`} defaultOpen={true}>
      <div style={{ marginTop: 12 }}>

        {/* Lure toggle grid */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 14 }}>
          {ALL_LURES.map(l => {
            const on = selected.includes(l.id);
            return (
              <button key={l.id} onClick={() => toggle(l.id)} style={{
                padding: "10px 10px", borderRadius: 8, border: on ? "1px solid #4ade80" : "1px solid #1a3828",
                background: on ? "#0d2918" : "#0f2a1c", cursor: "pointer",
                fontFamily: "'Space Grotesk',sans-serif", textAlign: "left",
                display: "flex", alignItems: "center", gap: 8, transition: "all 0.15s",
              }}>
                <span style={{ fontSize: 22 }}>{l.emoji}</span>
                <span style={{ fontSize: 16, fontWeight: 600, color: on ? "#4ade80" : "#7ab898", lineHeight: 1.3 }}>{l.label}</span>
                {on && <span style={{ marginLeft: "auto", color: "#4ade80", fontSize: 16 }}>✓</span>}
              </button>
            );
          })}
        </div>

        {winter && (
          <div style={{ background: "#0d2918", border: "1px solid #4ade8033", borderRadius: 8, padding: "10px 14px", marginBottom: 10, fontSize: 16, color: "#d1f0e0", lineHeight: 1.65 }}>
            ❄️ {WINTER_LURE_NOTE}
          </div>
        )}

        {/* Matches */}
        {matches.length > 0 ? matches.map((l, i) => (
          <div key={i} style={{ marginBottom: 9, padding: "10px 12px", background: "#0f2a1c", borderRadius: 8, border: "1px solid #1a3828" }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#86c7a0" }}>{l.lure}</div>
            <div style={{ fontSize: 16, color: "#7ab898", marginTop: 2 }}>{l.detail}</div>
          </div>
        )) : isNone ? (
          <div style={{ textAlign: "center", color: "#7ab898", fontSize: 16, padding: "16px 0", lineHeight: 1.6 }}>
            Check off what's in your tackle box above to see which of your lures fit today's {lureKey.toLowerCase()} conditions.
          </div>
        ) : (
          <div style={{ padding: "10px 4px", lineHeight: 1.6 }}>
            <div style={{ color: "#7ab898", fontSize: 15, marginBottom: 10 }}>None of your selected categories are today's top pick for {lureKey.toLowerCase()} — but here's what's working regardless:</div>
            {lureList.map((l, i) => (
              <div key={i} style={{ marginBottom: 9, padding: "10px 12px", background: "#0f2a1c", borderRadius: 8, border: "1px solid #1a3828" }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: "#86c7a0" }}>{l.lure}</div>
                <div style={{ fontSize: 16, color: "#7ab898", marginTop: 2 }}>{l.detail}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Collapsible>
  );
}

// Small embedded map per location, same idea as the standalone Fishing
// Intelligence Atlas (atlas.html) but scoped to a single spot inline in the
// daily report. Leaflet manages its own DOM imperatively — same reason the
// Atlas stays vanilla JS instead of using react-leaflet — so this mounts and
// tears down a whole map instance per location via a plain effect rather
// than trying to imperatively pan/update one persistent instance across
// location switches. Simpler and correctly avoids stale state when the user
// swipes to a different spot.
function LocationMiniMap({ lat, lng, label }) {
  const containerRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current || lat == null || lng == null) return;
    const map = L.map(containerRef.current, { zoomControl: true, attributionControl: true }).setView([lat, lng], 14);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    L.marker([lat, lng]).addTo(map).bindPopup(label);
    return () => map.remove();
  }, [lat, lng, label]);

  if (lat == null || lng == null) return null;
  // Capped to 55% of the viewport so on a phone the map doesn't fill the
  // whole screen and trap every scroll gesture as a map pan.
  return <div ref={containerRef} style={{ height: "min(460px, 55vh)", borderRadius: 10, overflow: "hidden" }} />;
}

function LocationReport({ loc }) {
  const C = CONDITIONS;
  const lureKey = C.sky === "Cloudy" ? "Cloudy morning" : C.sky === "Bright sun" ? "Bright sun" : C.waterClarity === "Dirty" ? "Dirty water" : "Slightly stained";
  const lures = C.lureMatrix[lureKey] || [];
  const todaysScore = todaysAdjustedScore(loc);
  const todaysLabel = ratingLabel(todaysScore);
  const cc = ratingColor(todaysScore);
  const card = { background: "#0f2a1c", borderRadius: 10, padding: "13px 15px", border: "1px solid #1a3828", marginBottom: 10 };
  const lbl = { fontSize: 16, color: "#7ab898", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 8 };
  const divider = <div style={{ height: 1, background: "#1a3828", margin: "11px 0" }} />;

  return (
    <div>
      {/* Score card */}
      <div style={{ ...card, display: "flex", alignItems: "center", gap: 18, marginBottom: 10, flexWrap: "wrap" }}>
        <ScoreRing score={todaysScore} />
        <div style={{ flex: 1, minWidth: 160 }}>
          <div style={{ fontSize: 22, fontWeight: 700, color: cc }}>{todaysLabel} today{todaysLabel !== ratingLabel(loc.overallScore) ? ` (usually ${ratingLabel(loc.overallScore)})` : ""}</div>
          <div style={{ fontSize: 16, color: "#86c7a0", marginTop: 2 }}>{C.weather}</div>
          <div style={{ fontSize: 16, color: "#7ab898", marginTop: 2 }}>🌊 {C.tide}</div>
          <div style={{ fontSize: 16, color: "#7ab898", marginTop: 1 }}>💨 {C.wind.description} · 🌙 {C.moonPhase}</div>
          {/* Guides watch this more closely than almost any other single number —
              a falling barometer ahead of a front is the classic "bite's about to
              turn on" signal; a steady high is the classic tough-bite day. */}
          {C.pressure && (
            <div style={{ fontSize: 16, color: "#7ab898", marginTop: 1 }}>
              {C.pressure.direction === "falling" ? "📉" : C.pressure.direction === "rising" ? "📈" : "➡️"} Pressure {C.pressure.direction} ({C.pressure.hpa} mb)
            </div>
          )}
          {/* Trend, not just level — a fast swing either direction changes the
              bite even when the absolute reading still looks "fine". */}
          {Math.abs(waterTempDelta() ?? 0) >= 2 && (
            <div style={{ fontSize: 16, color: "#7ab898", marginTop: 1 }}>
              {waterTempDelta() < 0 ? "📉" : "📈"} Water temp {waterTempDelta() < 0 ? "dropping" : "rising"} ({waterTempDelta() > 0 ? "+" : ""}{waterTempDelta()}° vs yesterday)
            </div>
          )}
        </div>
        <WindCompass dir={C.wind.dir} />
      </div>

      {/* Tide curve — faster to read at a glance than the text description above */}
      {C.tideEvents && (
        <div style={{ ...card, width: "100%", boxSizing: "border-box" }}>
          <TideCurve events={C.tideEvents} sunrise={C.sunrise} sunset={C.sunset} stormWindow={C.stormWindow} stormChance={C.stormChance} />
        </div>
      )}

      {/* Species */}
      <Collapsible title="🐟 Species Confidence">
        <div style={{ marginTop: 10 }}>
          {loc.species.map(s => {
            const closed = isClosedSeason(s.name, C.dateISO);
            return (
            <div key={s.name} style={{ marginBottom: 11 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 3, flexWrap: "wrap" }}>
                <span style={{ fontSize: 16, fontWeight: 600, color: "#d1f0e0", minWidth: 130 }}>{s.name}</span>
                <ConfBar pct={s.confidence} />
                <span style={{ fontSize: 16, fontWeight: 700, color: s.confidence >= 75 ? "#4ade80" : s.confidence >= 50 ? "#facc15" : "#f87171", minWidth: 36, textAlign: "right" }}>{s.confidence}%</span>
                {closed && (
                  <span style={{ fontSize: 12, fontWeight: 700, color: "#f87171", background: "#f8717122", border: "1px solid #f8717155", borderRadius: 6, padding: "2px 7px", whiteSpace: "nowrap" }}>
                    🚫 Closed season — catch &amp; release only
                  </span>
                )}
              </div>
              <div style={{ fontSize: 16, color: "#7ab898" }}>{s.note}</div>
            </div>
            );
          })}
        </div>
      </Collapsible>

      {/* Strategy */}
      <Collapsible title="🗺️ Fishing Strategy">
        <div style={{ marginTop: 10 }}>
          {loc.stops.map((stop, i) => {
            const stopName = typeof stop.name === "function" ? stop.name(C.wind) : stop.name;
            return (
            <div key={stop.order}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 7 }}>
                <div style={{ width: 24, height: 24, borderRadius: "50%", background: "#4ade80", color: "#0a1f14", fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{stop.order}</div>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "#f0faf4" }}>{stopName}</div>
                  <div style={{ fontSize: 16, color: "#7ab898" }}>{stop.tide}</div>
                </div>
              </div>
              {stop.steps.length > 0 && (
              <ul style={{ margin: 0, padding: "0 0 0 34px", fontSize: 16, color: "#86c7a0", lineHeight: 2.0 }}>
                {stop.steps.map((s, idx) => <li key={idx}>{typeof s === "function" ? s(C.wind) : s}</li>)}
              </ul>
              )}
              {i < loc.stops.length - 1 && divider}
            </div>
            );
          })}
        </div>
      </Collapsible>

      {/* Lures */}
      <LurePicker lureKey={lureKey} lureList={lures} />

      {/* Bait picker */}
      <BaitPicker />

            {/* AI note — split into static "Why this spot" + dynamic "Today's advice" */}
      <div style={{ background: "#0d2918", border: "1px solid #4ade8033", borderRadius: 10, padding: "14px 16px", marginBottom: 10 }}>
        <div style={{ fontSize: 15, color: "#4ade80", letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 8, fontWeight: 600 }}>📌 Spot Notes</div>
        <div style={{ fontSize: 14, color: "#7ab898", marginBottom: 12, lineHeight: 1.6 }}>
          Background on this location plus today's best move, computed from current conditions.
        </div>

        {/* Static: why this spot */}
        <div style={{ fontSize: 15, color: "#7ab898", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4, fontWeight: 600 }}>Why this spot</div>
        <p style={{ margin: "0 0 12px 0", fontSize: 16, lineHeight: 1.75, color: "#d1f0e0" }}>{loc.aiNote}</p>

        {/* Dynamic: today's advice */}
        {loc.todaysCall && <>
          <div style={{ height: 1, background: "#1a3828", margin: "10px 0 12px 0" }} />
          <div style={{ fontSize: 15, color: "#4ade80", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4, fontWeight: 600 }}>📍 Today's advice</div>
          <p style={{ margin: 0, fontSize: 16, lineHeight: 1.75, color: "#d1f0e0" }}>{loc.todaysCall}</p>
        </>}
      </div>
    </div>
  );
}

function Input({ label, value, onChange, placeholder, type = "text", inputMode }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 15, color: "#7ab898", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 4 }}>{label}</div>
      <input type={type} inputMode={inputMode} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        style={{ width: "100%", background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 6, padding: "8px 12px", color: "#d1f0e0", fontSize: 16, fontFamily: "'Space Grotesk',sans-serif", outline: "none", boxSizing: "border-box" }} />
    </div>
  );
}

// ── MAIN APP ──────────────────────────────────────────────────────────────────
export default function App() {
  const [mainTab, setMainTab] = useState("report");
  const [locTab, setLocTab] = useState("bridge");
  const [trips, setTrips] = useState([]);
  const [form, setForm] = useState(EMPTY_TRIP);
  const [saved, setSaved] = useState(false);
  const [shared, setShared] = useState(false);
  const [showShareCard, setShowShareCard] = useState(false);
  const [archiveStatus, setArchiveStatus] = useState(null); // { found: bool, message: string } — shown under the trip log Date field
  const swipeStartX = useRef(null);

  // Swipe left/right between location tabs — natural on a phone instead of
  // only being able to tap the small tab strip. A 50px threshold avoids
  // triggering on ordinary vertical scrolling.
  function handleSwipeStart(e) {
    // Dragging the Leaflet map pans it — don't also change locations.
    if (e.target.closest?.(".leaflet-container")) { swipeStartX.current = null; return; }
    swipeStartX.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function handleSwipeEnd(e) {
    if (swipeStartX.current == null) return;
    const deltaX = e.changedTouches[0].clientX - swipeStartX.current.x;
    const deltaY = e.changedTouches[0].clientY - swipeStartX.current.y;
    swipeStartX.current = null;
    if (Math.abs(deltaX) < 50) return; // too small — probably just a scroll/tap
    if (Math.abs(deltaX) < Math.abs(deltaY) * 1.5) return; // mostly vertical — a scroll with some drift
    const idx = LOCATIONS.findIndex(l => l.id === locTab);
    if (idx === -1) return;
    const nextIdx = deltaX < 0
      ? (idx + 1) % LOCATIONS.length          // swipe left → next location
      : (idx - 1 + LOCATIONS.length) % LOCATIONS.length; // swipe right → previous
    selectLocTab(LOCATIONS[nextIdx].id);
  }
  const C = CONDITIONS;
  const bestBet = getBestBet();
  const bestWindow = getBestWindow();
  const eveningWindow = getEveningWindow();
  const conditionsDiff = getConditionsDiff();
  const dailySummary = getDailySummary();
  const bitReportAge = C.localBiteUpdated ? daysBetween(C.localBiteUpdated, C.date) : null;
  const avgForecast = averageForecast();

  useState(() => {
    (async () => { try { const r = await window.storage.get("trips"); if (r?.value) setTrips(JSON.parse(r.value)); } catch {} })();
    // Remember whichever location tab you last viewed, so the app opens back
    // to your usual spot instead of always defaulting to the Bridge.
    (async () => { try { const r = await window.storage.get("lastLocTab"); if (r?.value) setLocTab(r.value); } catch {} })();
  });

  function selectLocTab(id) {
    setLocTab(id);
    try { window.storage.set("lastLocTab", id).catch(() => {}); } catch {}
    // Keep the active chip visible in the horizontal strip — but only for
    // this explicit user action (swipe/tap), never for the silent
    // storage-restore on load (that calls setLocTab directly, not this
    // function). A previous version did this in a useEffect keyed on
    // locTab, which also fired when the restored tab arrived post-mount —
    // scrolling the chip into view pushed the whole page down from the top
    // on every cold load where the last-viewed spot wasn't the default.
    document.querySelector(`[data-loc="${id}"]`)
      ?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }

  function switchMainTab(key) {
    if (key === "log") goToLogTab(); else setMainTab(key);
    window.scrollTo({ top: 0 });
  }

  async function shareReport() {
    const text = `331 Bridge Area Fishing Report — ${C.date}\n${C.weather}\n${C.tide}\nBest bet today: ${bestBet.loc.label} (${bestBet.score}/10)\nMorning window: ${bestWindow.startText}–${bestWindow.endText} (${bestWindow.reason})${eveningWindow ? `\nEvening window: ${eveningWindow.startText}–${eveningWindow.endText} (${eveningWindow.reason})` : ""}`;
    if (navigator.share) {
      try { await navigator.share({ title: "Fishing Report", text }); return; } catch { /* user cancelled or unsupported, fall through */ }
    }
    try {
      await navigator.clipboard.writeText(text);
      setShared(true); setTimeout(() => setShared(false), 2000);
    } catch { /* clipboard unavailable, nothing more we can do silently */ }
  }

  function goToLogTab() {
    setMainTab("log");
    // Pre-fill the location with whichever spot you were just viewing, so you
    // don't have to pick it again from scratch after fishing there.
    const active = LOCATIONS.find(l => l.id === locTab);
    if (active && !form.start) setForm(f => ({ ...f, start: active.label }));
  }

  // Maps a real wind reading to the closest of the Trip Log's existing wind-
  // bucket dropdown options. Only wind is auto-filled from the archive — tide
  // (Incoming/Outgoing/slack) genuinely depends on what time of day you were
  // out fishing, which the form doesn't collect, so guessing that from a
  // single daily high/low would likely be wrong more often than it's right.
  // Better to leave it honestly blank than silently guess.
  function windToBucket(wind) {
    if (!wind || !wind.dir) return "";
    if (wind.speed === 0) return "Calm";
    const oct = nearestOctant(wind.dir);
    if (!["N", "S", "E", "W", "SW", "SE"].includes(oct)) return ""; // NE/NW aren't in the dropdown's options
    return `${oct} ${wind.speed > 15 ? "over 15" : "under 10"}`;
  }

  // When you pick a date in the Trip Log, look up that day's real archived
  // conditions (written daily by the automation script into public/history/)
  // instead of relying on memory. Auto-fills wind where it can, and always
  // stores the full archived snapshot on the trip record for later analysis
  // — e.g. checking whether the app's predicted fishing score actually
  // correlated with what you caught that day.
  async function handleTripDateChange(dateStr) {
    setForm(f => ({ ...f, date: dateStr, archivedConditions: null }));
    setArchiveStatus(null);
    if (!dateStr) return;
    try {
      // BASE_URL, not "/" — the Pages site lives under /331-fishing-report/.
      const res = await fetch(`${import.meta.env.BASE_URL}history/${dateStr}.json`);
      if (!res.ok) throw new Error("no archive for this date");
      const archived = await res.json();
      const windBucket = windToBucket(archived.wind);
      setForm(f => ({
        ...f,
        wind: windBucket || f.wind, // only overwrite if we found a confident match
        archivedConditions: archived, // full snapshot, kept for later score-accuracy analysis
      }));
      setArchiveStatus({ found: true, message: `✓ Found archived conditions for this date — wind auto-filled${windBucket ? "" : " (direction was NE/NW, not in the dropdown — left as-is)"}.` });
    } catch {
      setArchiveStatus({ found: false, message: "No archived conditions for this date (either before archiving started, or it's today/future) — fill in manually." });
    }
  }

  async function saveTrip() {
    const updated = [{ ...form, id: Date.now() }, ...trips];
    setTrips(updated);
    try { await window.storage.set("trips", JSON.stringify(updated)); } catch {}
    setForm(EMPTY_TRIP); setSaved(true); setArchiveStatus(null); setTimeout(() => setSaved(false), 2500);
  }

  async function deleteTrip(id) {
    const updated = trips.filter(t => t.id !== id);
    setTrips(updated);
    try { await window.storage.set("trips", JSON.stringify(updated)); } catch {}
  }

  function getPatterns() {
    if (trips.length < 3) return null;
    const withCatch = trips.filter(t => t.species && parseInt(t.kept) > 0);
    if (withCatch.length < 2) return null;
    const tG = {}, wG = {};
    withCatch.forEach(t => {
      if (t.tide) tG[t.tide] = (tG[t.tide] || 0) + parseInt(t.kept || 0);
      if (t.wind) wG[t.wind] = (wG[t.wind] || 0) + parseInt(t.kept || 0);
    });
    return {
      bestTide: Object.entries(tG).sort((a, b) => b[1] - a[1])[0],
      bestWind: Object.entries(wG).sort((a, b) => b[1] - a[1])[0],
      totalTrips: trips.length,
      totalKept: trips.reduce((s, t) => s + parseInt(t.kept || 0), 0),
    };
  }

  const patterns = getPatterns();
  const activeLoc = getLocationNotes(LOCATIONS.find(l => l.id === locTab) || LOCATIONS[0]);
  const lbl = { fontSize: 16, color: "#7ab898", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 8 };

  return (
    <div style={{
      minHeight: "100vh", background: "#0a1f14", fontFamily: "'Space Grotesk',sans-serif", color: "#d1f0e0",
      // Safe-area insets keep content clear of the notch/Dynamic Island when
      // launched from the home screen; the bottom pad clears the tab bar.
      padding: "calc(20px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right)) calc(84px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left))",
    }}>
      <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet" />
      <div style={{ maxWidth: 600, margin: "0 auto" }}>

        {/* Header */}
        {/* Atlas/Share used to be header buttons; they now live in the bottom
            tab bar, within thumb reach on a phone. */}
        <div style={{ marginBottom: 4 }}>
          <div style={{ fontSize: 15, letterSpacing: "0.16em", color: "#4ade80", textTransform: "uppercase", marginBottom: 3 }}>🎣 Daily Fishing Intel</div>
          <h1 style={{ margin: 0, fontSize: 25, fontWeight: 700, color: "#f0faf4", lineHeight: 1.2 }}>331 Bridge Area · {C.date.split(",")[0]}</h1>
          <div style={{ fontSize: 16, color: "#86c7a0", marginTop: 2 }}>Fishing Report · Freeport, FL</div>
          <div style={{ fontSize: 16, color: "#86c7a0" }}>{C.date}</div>
        </div>

        {mainTab === "report" && <>

        {/* Best Bet — the single number people open the app to check, sized
            and centered so it wins the page instead of tying visually with
            every other card below it. */}
        <div style={{
          position: "relative", marginTop: 12, marginBottom: 4, textAlign: "center", overflow: "hidden",
          background: "radial-gradient(140% 100% at 50% -10%, #4ade8022, transparent 60%), #0d2918",
          border: "1px solid #4ade8066", borderRadius: 16, padding: "22px 18px 18px",
        }}>
          <div style={{ fontSize: 13, color: "#7ab898", letterSpacing: "0.14em", textTransform: "uppercase", marginBottom: 4 }}>🏆 Best Bet Today</div>
          <div style={{ fontSize: 19, fontWeight: 700, color: "#f0faf4", marginBottom: 10 }}>{bestBet.loc.emoji} {bestBet.loc.label}</div>
          <div style={{ display: "flex", justifyContent: "center" }}>
            <ScoreRing score={bestBet.score} size={156} />
          </div>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#4ade80", letterSpacing: "0.03em", marginTop: 2 }}>{ratingLabel(bestBet.score).toUpperCase()}</div>
          <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginTop: 16 }}>
            <div style={{ fontSize: 13, border: "1px solid #1a3828", background: "#0f2a1c", borderRadius: 8, padding: "7px 11px", textAlign: "left" }}>
              <div style={{ fontSize: 11, color: "#7ab898", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 2 }}>🌅 Morning window</div>
              <div style={{ color: "#f0faf4", fontWeight: 700 }}>{bestWindow.startText} – {bestWindow.endText}</div>
              <div style={{ fontSize: 11, color: "#86c7a0", marginTop: 1 }}>{bestWindow.reason}</div>
            </div>
            {/* Evening counterpart — this didn't exist before; the app used
                to only ever compute and show a morning window, which made
                it look like mornings were always recommended regardless of
                actual conditions. null when storm risk wipes the window out
                entirely (see getEveningWindow()). */}
            {eveningWindow && (
              <div style={{ fontSize: 13, border: "1px solid #1a3828", background: "#0f2a1c", borderRadius: 8, padding: "7px 11px", textAlign: "left" }}>
                <div style={{ fontSize: 11, color: "#7ab898", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 2 }}>🌇 Evening window</div>
                <div style={{ color: "#f0faf4", fontWeight: 700 }}>{eveningWindow.startText} – {eveningWindow.endText}</div>
                <div style={{ fontSize: 11, color: "#86c7a0", marginTop: 1 }}>{eveningWindow.reason}</div>
              </div>
            )}
            {/* Solunar majors/minors — a different signal than the tide-based
                window above (moon position vs. water movement), shown
                alongside it rather than merged in. */}
            {(C.solunar?.majors?.length > 0) && (
              <div style={{ fontSize: 13, border: "1px solid #1a3828", background: "#0f2a1c", borderRadius: 8, padding: "7px 11px", textAlign: "left" }}>
                <div style={{ fontSize: 11, color: "#7ab898", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 2 }}>🌙 Solunar majors</div>
                {C.solunar.majors.map((m, i) => (
                  <div key={i} style={{ color: "#f0faf4", fontWeight: 700 }}>{m.window}</div>
                ))}
                {C.solunar.minors?.length > 0 && (
                  <div style={{ fontSize: 11, color: "#86c7a0", marginTop: 1 }}>
                    Minors: {C.solunar.minors.map(m => m.window).join(" · ")}
                  </div>
                )}
              </div>
            )}
            {C.stormChance >= 10 && (
              <div style={{ fontSize: 13, border: "1px solid #1a3828", background: "#0f2a1c", borderRadius: 8, padding: "7px 11px", textAlign: "left" }}>
                <div style={{ fontSize: 11, color: "#7ab898", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 2 }}>⛈️ Storm risk</div>
                <div style={{ color: "#facc15", fontWeight: 700 }}>{C.stormChance}%{C.stormWindow ? ` · ${C.stormWindow}` : ""}</div>
              </div>
            )}
          </div>
        </div>

        {/* What changed since yesterday — a quick delta instead of re-reading the full report */}
        {conditionsDiff && (
          <div style={{ fontSize: 14, color: "#7ab898", padding: "2px 4px 10px", lineHeight: 1.6 }}>
            🔄 {conditionsDiff}
          </div>
        )}

        {/* NWS and Open-Meteo are two independent forecast sources. NWS is the
            official U.S. government forecast. Open-Meteo is a free global
            model-based second opinion. Bay water temp is a separate real
            (model-derived) sea surface reading, not tied to either forecast
            source, so it's repeated on each card.
            Yr.no was dropped as a third source — its compact API only
            returns forward-looking timeseries entries, so once most of the
            day had already elapsed by the time the daily refresh ran, there
            were no remaining "today" entries to compute a high/low from,
            and it silently showed "n/a" instead of a real temperature. */}
        {C.openMeteo?.[0] && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
              <div style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 8, padding: "10px 12px" }}>
                <div style={{ fontSize: 13, color: "#7ab898", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>NWS (official)</div>
                <div style={{ fontSize: 15, color: "#d1f0e0" }}>{FORECAST[0].high}°F · {FORECAST[0].storms}% storms</div>
                <div style={{ fontSize: 14, color: "#7ab898" }}>{FORECAST[0].wind}</div>
                {C.waterTemp && <div style={{ fontSize: 14, color: "#7ab898" }}>🌊 Bay water {C.waterTemp}°F</div>}
              </div>
              <div style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 8, padding: "10px 12px" }}>
                <div style={{ fontSize: 13, color: "#7ab898", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>Open-Meteo</div>
                <div style={{ fontSize: 15, color: "#d1f0e0" }}>{C.openMeteo[0].high}°F · {C.openMeteo[0].stormChance}% storms</div>
                <div style={{ fontSize: 14, color: "#7ab898" }}>{C.openMeteo[0].windDir} {C.openMeteo[0].windSpeed} mph</div>
                {C.waterTemp && <div style={{ fontSize: 14, color: "#7ab898" }}>🌊 Bay water {C.waterTemp}°F</div>}
              </div>
            </div>
            {avgForecast.high != null && (
              <div style={{ background: "#0d2918", border: "1px solid #4ade8066", borderRadius: 8, padding: "10px 12px", marginBottom: 12, textAlign: "center" }}>
                <div style={{ fontSize: 13, color: "#4ade80", letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 4 }}>Average ({avgForecast.sourceCount} sources)</div>
                <div style={{ fontSize: 15, color: "#d1f0e0" }}>{avgForecast.high}°F · {avgForecast.storms}% storms</div>
              </div>
            )}
          </>
        )}

        {/* Storm warning */}
        <div style={{ background: "#0d2918", border: "1px solid #4ade8066", borderRadius: 8, padding: "10px 14px", fontSize: 16, color: "#86efac", margin: "12px 0", lineHeight: 1.5 }}>
          {(() => {
            const dayName = C.date.split(",")[0];
            const emoji = C.stormChance >= 30 ? "⛈️" : C.stormChance >= 10 ? "⛅" : "🌞";
            const stormNote = C.stormChance >= 10
              ? `${C.stormChance}% chance of showers/storms${C.stormWindow ? `, ${C.stormWindow}` : ""} — plan around it and watch the radar. `
              : "No storm threat today. ";
            return `${emoji} ${dayName}: ${stormNote}${C.weather}`;
          })()}
        </div>

        {/* 3-day look ahead — always visible */}
        <ForecastStrip />

        <div style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 10, padding: "13px 16px", marginBottom: 10 }}>
          <div style={{ fontSize: 15, color: "#4ade80", letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 8, fontWeight: 600 }}>📋 Today's Summary</div>
          <p style={{ margin: 0, fontSize: 16, color: "#d1f0e0", lineHeight: 1.75 }}>{dailySummary}</p>
        </div>

        {/* Local bite report — grounded in real recent guide/charter reports */}
        <div style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 10, padding: "13px 16px", marginBottom: 4 }}>
          <div style={{ fontSize: 16, color: "#7ab898", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 8, fontWeight: 600 }}>🎣 What's Being Caught — Local Reports</div>
          <p style={{ margin: 0, fontSize: 16, color: "#d1f0e0", lineHeight: 1.7 }}>{C.localBiteReport}</p>
          {bitReportAge != null && (
            <div style={{ fontSize: 14, fontWeight: 600, marginTop: 6, color: bitReportAge > 14 ? "#f87171" : bitReportAge > 7 ? "#facc15" : "#7ab898" }}>
              {bitReportAge === 0 ? "Refreshed today" : `Last refreshed ${bitReportAge} day${bitReportAge === 1 ? "" : "s"} ago`}
              {bitReportAge > 7 ? " — consider asking Claude to refresh this" : ""}
            </div>
          )}
        </div>

          {/* Location tabs — horizontal scroll */}
          <div style={{ display: "flex", gap: 6, marginBottom: 14, marginTop: 14, overflowX: "auto", paddingBottom: 4, WebkitOverflowScrolling: "touch" }}>
            {LOCATIONS.map(loc => {
              const active = locTab === loc.id;
              const sc = todaysAdjustedScore(loc);
              const dot = ratingColor(sc);
              return (
                <button key={loc.id} data-loc={loc.id} onClick={() => selectLocTab(loc.id)} style={{
                  padding: "10px 10px", borderRadius: 8, border: active ? "1px solid #4ade8066" : "1px solid #1a3828",
                  cursor: "pointer", fontFamily: "'Space Grotesk',sans-serif", fontWeight: 600, fontSize: 16,
                  background: active ? "#0d2918" : "#0f2a1c", color: active ? "#f0faf4" : "#7ab898",
                  textAlign: "center", lineHeight: 1.4, transition: "all 0.15s",
                  flexShrink: 0, minWidth: 72,
                }}>
                  <div style={{ fontSize: 22, marginBottom: 3 }}>{loc.emoji}</div>
                  <div style={{ fontSize: 15, whiteSpace: "nowrap" }}>{loc.label}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: dot, marginTop: 3 }}>{sc}</div>
                </button>
              );
            })}
          </div>

          {/* Active location name + report — swipeable on touch devices */}
          <div onTouchStart={handleSwipeStart} onTouchEnd={handleSwipeEnd}>
            <div style={{ fontSize: 20, fontWeight: 700, color: "#f0faf4", marginBottom: 12 }}>
              {activeLoc.emoji} {activeLoc.label} <span style={{ fontSize: 13, color: "#4a6b58", fontWeight: 400 }}>· swipe for next spot</span>
            </div>

            {/* Map — directly below the location choices, same tiles/library as
                the standalone Fishing Intelligence Atlas. Keyed by location:
                Collapsible's open/closed state lives inside the component
                itself, and this isn't remounted when you switch locations —
                without this key, collapsing the map for one spot would leave
                it collapsed after switching to another. */}
            {activeLoc.lat != null && activeLoc.lng != null && (
              <Collapsible key={activeLoc.id} title="📍 Map">
                <div style={{ marginTop: 10, border: "1px solid #1a3828", borderRadius: 10, overflow: "hidden" }}>
                  <LocationMiniMap lat={activeLoc.lat} lng={activeLoc.lng} label={activeLoc.label} />
                </div>
              </Collapsible>
            )}

            {/* Location report */}
            {activeLoc && <LocationReport loc={activeLoc} />}
          </div>

          {/* Shared sections */}
          <div style={{ height: 1, background: "#1a3828", margin: "14px 0" }} />

          {/* Live radar — makes "watch the radar" actually actionable instead of requiring a second app */}
          <Collapsible title="🌧️ Live Radar" defaultOpen>
            <div style={{ marginTop: 10, borderRadius: 8, overflow: "hidden", border: "1px solid #1a3828" }}>
              <iframe
                title="Live radar — Freeport, FL"
                src="https://embed.windy.com/embed2.html?lat=30.48&lon=-86.14&detailLat=30.48&detailLon=-86.14&width=650&height=400&zoom=8&level=surface&overlay=radar&menu=&message=true&marker=&calendar=now&pressure=&type=map&location=coordinates&detail=&metricWind=default&metricTemp=default&radarRange=-1"
                width="100%" height="320" frameBorder="0" style={{ display: "block" }}
              />
            </div>
            <div style={{ fontSize: 13, color: "#7ab898", marginTop: 6, textAlign: "center" }}>Live radar via Windy.com</div>
          </Collapsible>

          {/* Wind guidance */}
          <div style={{ border: "1px solid #1a3828", borderRadius: 10, overflow: "hidden", marginBottom: 10 }}>
            <div style={{ background: "#0f2a1c", padding: "11px 16px" }}>
              <span style={{ fontSize: 16, color: "#7ab898", letterSpacing: "0.12em", textTransform: "uppercase", fontWeight: 600 }}>💨 Wind Guidance — All Locations</span>
            </div>
            <div style={{ padding: "10px 16px 14px", background: "#0a1f14" }}>
              {C.windGuidance.map(w => {
                const active = nearestOctant(C.wind.dir) === w.dir;
                return (
                  <div key={w.dir} style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 9, padding: "9px 12px", borderRadius: 8, background: active ? "#0d2918" : "transparent", border: active ? "1px solid #4ade8044" : "1px solid transparent" }}>
                    <div style={{ fontSize: 20, minWidth: 22, textAlign: "center" }}>{w.icon}</div>
                    <div><span style={{ fontSize: 16, fontWeight: 700, color: active ? "#4ade80" : "#86c7a0" }}>{w.dir} wind{active ? " ← today" : ""} · </span><span style={{ fontSize: 16, color: "#d1f0e0" }}>{w.advice}</span></div>
                  </div>
                );
              })}
              <div style={{ background: "#2a1a00", border: "1px solid #facc1566", borderRadius: 8, padding: "9px 12px", fontSize: 16, color: "#fde68a", marginTop: 4 }}>⚠️ {C.windWarning}</div>
            </div>
          </div>

          {/* Launch */}
          <div style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 10, padding: "13px 16px", marginBottom: 10 }}>
            <div style={lbl}>🚤 Launch & Bait</div>
            <div style={{ fontSize: 16, color: "#d1f0e0", lineHeight: 1.7 }}>{C.launch}</div>
          </div>

          {/* Regs */}
          <div style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 10, padding: "13px 16px", marginBottom: 10 }}>
            <div style={lbl}>📋 Regulations</div>
            {C.regulations.map(r => (
              <div key={r.species} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "6px 0", borderBottom: "1px solid #1a3828" }}>
                <span style={{ fontSize: 16, fontWeight: 600, color: "#86c7a0" }}>{r.species}</span>
                <span style={{ fontSize: 16, color: "#d1f0e0", textAlign: "right", maxWidth: "60%" }}>{r.rules}</span>
              </div>
            ))}
          </div>
        </>}

        {/* ── TRIP LOG ── */}
        {mainTab === "log" && <>
          <div style={{ height: 14 }} />
          {patterns && (
            <div style={{ background: "#0d2918", border: "1px solid #4ade8033", borderRadius: 10, padding: "14px 16px", marginBottom: 12 }}>
              <div style={{ fontSize: 15, color: "#4ade80", letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 8, fontWeight: 600 }}>📈 Your Patterns ({patterns.totalTrips} trips · {patterns.totalKept} kept)</div>
              {patterns.bestTide && <div style={{ fontSize: 16, color: "#d1f0e0", marginBottom: 4 }}>🌊 Best tide: <span style={{ color: "#4ade80", fontWeight: 600 }}>{patterns.bestTide[0]}</span> — {patterns.bestTide[1]} fish kept</div>}
              {patterns.bestWind && <div style={{ fontSize: 16, color: "#d1f0e0" }}>💨 Best wind: <span style={{ color: "#4ade80", fontWeight: 600 }}>{patterns.bestWind[0]}</span> — {patterns.bestWind[1]} fish kept</div>}
            </div>
          )}

          <div style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 10, padding: "14px 16px", marginBottom: 12 }}>
            <div style={{ fontSize: 16, color: "#7ab898", letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 12, fontWeight: 600 }}>➕ Log a Trip</div>
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 15, color: "#7ab898", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 4 }}>Date</div>
              <input type="date" value={form.date} onChange={e => handleTripDateChange(e.target.value)}
                style={{ width: "100%", background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 6, padding: "8px 12px", color: "#d1f0e0", fontSize: 16, fontFamily: "'Space Grotesk',sans-serif", outline: "none", boxSizing: "border-box" }} />
              {archiveStatus && <div style={{ fontSize: 14, color: archiveStatus.found ? "#4ade80" : "#7ab898", marginTop: 4 }}>{archiveStatus.message}</div>}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <Input label="Hours fished" value={form.hours} onChange={v => setForm(f => ({ ...f, hours: v }))} placeholder="4" inputMode="decimal" />
              <div>
                <div style={{ fontSize: 15, color: "#7ab898", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 4 }}>Location</div>
                <select value={form.start} onChange={e => setForm(f => ({ ...f, start: e.target.value }))}
                  style={{ width: "100%", background: "#0a1f14", border: "1px solid #1a3828", borderRadius: 6, padding: "8px 10px", color: "#d1f0e0", fontSize: 16, fontFamily: "'Space Grotesk',sans-serif" }}>
                  <option value="">Select…</option>
                  {["331 Bridge", "Alaqua Bayou", "Basin Bayou", "LaGrange Bayou", "Grass Flats", "Multiple"].map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <div style={{ fontSize: 15, color: "#7ab898", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 4 }}>Tide</div>
                <select value={form.tide} onChange={e => setForm(f => ({ ...f, tide: e.target.value }))}
                  style={{ width: "100%", background: "#0a1f14", border: "1px solid #1a3828", borderRadius: 6, padding: "8px 10px", color: "#d1f0e0", fontSize: 16, fontFamily: "'Space Grotesk',sans-serif" }}>
                  <option value="">Select…</option>
                  {["Incoming", "High slack", "Outgoing", "Low slack"].map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <div style={{ fontSize: 15, color: "#7ab898", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 4 }}>Wind</div>
                <select value={form.wind} onChange={e => setForm(f => ({ ...f, wind: e.target.value }))}
                  style={{ width: "100%", background: "#0a1f14", border: "1px solid #1a3828", borderRadius: 6, padding: "8px 10px", color: "#d1f0e0", fontSize: 16, fontFamily: "'Space Grotesk',sans-serif" }}>
                  <option value="">Select…</option>
                  {["N under 10", "N over 15", "S under 10", "S over 15", "E under 10", "E over 15", "W under 10", "W over 15", "SW under 10", "SW over 15", "SE under 10", "SE over 15", "Calm"].map(w => <option key={w} value={w}>{w}</option>)}
                </select>
              </div>
            </div>
            <Input label="Species caught" value={form.species} onChange={v => setForm(f => ({ ...f, species: v }))} placeholder="Trout, reds, drum…" />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <Input label="Number kept" value={form.kept} onChange={v => setForm(f => ({ ...f, kept: v }))} placeholder="3" type="number" inputMode="numeric" />
              <Input label="Best lure" value={form.lures} onChange={v => setForm(f => ({ ...f, lures: v }))} placeholder="Gold spoon, shrimp…" />
            </div>
            <Input label="Notes" value={form.notes} onChange={v => setForm(f => ({ ...f, notes: v }))} placeholder="What worked, what didn't…" />
            <button onClick={saveTrip} disabled={!form.date} style={{ width: "100%", marginTop: 4, padding: "11px 0", borderRadius: 8, border: "none", background: form.date ? "#4ade80" : "#1a3828", color: form.date ? "#0a1f14" : "#7ab898", fontWeight: 700, fontSize: 16, cursor: form.date ? "pointer" : "not-allowed", fontFamily: "'Space Grotesk',sans-serif" }}>
              {saved ? "✓ Saved!" : "Save Trip"}
            </button>
          </div>

          {trips.length === 0 ? (
            <div style={{ textAlign: "center", padding: "40px 0", color: "#7ab898", fontSize: 16 }}>No trips logged yet. Patterns appear after 3 entries.</div>
          ) : trips.map(t => (
            <div key={t.id} style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 10, padding: "13px 16px", marginBottom: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "#d1f0e0" }}>{t.date}</div>
                  <div style={{ fontSize: 16, color: "#7ab898", marginTop: 2 }}>{t.hours && `${t.hours}h`}{t.start && ` · ${t.start}`}{t.tide && ` · ${t.tide}`}{t.wind && ` · ${t.wind}`}</div>
                </div>
                {/* 44px tap target + confirm — a stray thumb used to wipe a trip instantly. */}
                <button aria-label="Delete trip" onClick={() => { if (window.confirm(`Delete the ${t.date} trip?`)) deleteTrip(t.id); }} style={{ background: "none", border: "none", color: "#7ab898", cursor: "pointer", fontSize: 20, width: 44, height: 44, margin: "-10px -12px 0 0", flexShrink: 0 }}>✕</button>
              </div>
              {t.species && <div style={{ fontSize: 16, color: "#86c7a0", marginTop: 6 }}>🐟 {t.species}{t.kept && ` · ${t.kept} kept`}</div>}
              {t.lures && <div style={{ fontSize: 16, color: "#7ab898", marginTop: 3 }}>🪝 {t.lures}</div>}
              {t.notes && <div style={{ fontSize: 16, color: "#7ab898", marginTop: 3, fontStyle: "italic" }}>"{t.notes}"</div>}
            </div>
          ))}
        </>}

        <div style={{ height: 36 }} />
        <div style={{ textAlign: "center", fontSize: 16, color: "#7ab898", lineHeight: 1.7 }}>
          Data sourced by Claude · Always verify conditions before heading out<br />{C.lastUpdated}
        </div>
      </div>

      {/* Bottom tab bar — the Report/Trip Log switch used to sit ~8 cards down
          the page, so on a phone you had to scroll to find it. Fixed to the
          bottom like a native iOS tab bar, padded for the home indicator. */}
      <nav style={{
        position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 40,
        background: "#0a1f14f2", backdropFilter: "blur(12px)", WebkitBackdropFilter: "blur(12px)",
        borderTop: "1px solid #1a3828",
        paddingBottom: "env(safe-area-inset-bottom)", paddingLeft: "env(safe-area-inset-left)", paddingRight: "env(safe-area-inset-right)",
      }}>
        <div style={{ maxWidth: 600, margin: "0 auto", display: "flex" }}>
          {[
            { key: "report", icon: "📋", label: "Report", onClick: () => switchMainTab("report") },
            { key: "log", icon: "📓", label: "Trip Log", onClick: () => switchMainTab("log") },
            { key: "atlas", icon: "🗺️", label: "Atlas", href: "atlas.html" },
            { key: "share", icon: "📤", label: "Share", onClick: () => setShowShareCard(true) },
          ].map(item => {
            const active = mainTab === item.key;
            const style = {
              flex: 1, minHeight: 56, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2,
              background: "none", border: "none", cursor: "pointer", textDecoration: "none", padding: "6px 0",
              fontFamily: "'Space Grotesk',sans-serif", fontSize: 12, fontWeight: 600,
              color: active ? "#4ade80" : "#7ab898",
            };
            const inner = <><span style={{ fontSize: 22, lineHeight: 1 }}>{item.icon}</span>{item.label}</>;
            return item.href
              ? <a key={item.key} href={item.href} style={style}>{inner}</a>
              : <button key={item.key} onClick={item.onClick} aria-current={active ? "page" : undefined} style={style}>{inner}</button>;
          })}
        </div>
      </nav>

      {/* Share card overlay — screenshot-first, with the old text share/copy
          kept as a fallback for cases (e.g. desktop) where an image is overkill. */}
      {showShareCard && (
        <div onClick={() => setShowShareCard(false)} style={{ position: "fixed", inset: 0, background: "#000000cc", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, zIndex: 50 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: 340 }}>
            <ShareCard C={C} bestBet={bestBet} />
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <button onClick={shareReport} style={{ flex: 1, background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 8, padding: "10px 0", color: "#7ab898", fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: "'Space Grotesk',sans-serif" }}>
                {shared ? "✓ Copied" : "📋 Copy as text"}
              </button>
              <button onClick={() => setShowShareCard(false)} style={{ background: "#0f2a1c", border: "1px solid #1a3828", borderRadius: 8, padding: "10px 16px", color: "#7ab898", fontSize: 15, fontWeight: 600, cursor: "pointer", fontFamily: "'Space Grotesk',sans-serif" }}>
                ✕
              </button>
            </div>
            <div style={{ textAlign: "center", fontSize: 12, color: "#7ab898", marginTop: 10 }}>Screenshot this to share to your group chat</div>
          </div>
        </div>
      )}
    </div>
  );
}
