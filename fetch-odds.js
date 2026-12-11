// Pulls NFL game lines + player props from The Odds API and saves odds.json
// Run: ODDS_API_KEY=your_key node fetch-odds.js   (Node 18+)
// Never put the key in the website's page code. Keep it in an env variable.
//
// Cost per run (The Odds API credits): 1 for game lines + 1 per prop market per game in the next 7 days.
// With 11 prop markets and ~14 games that's about 155 credits.

const fs = require("fs");
const KEY = process.env.ODDS_API_KEY;
if (!KEY) { console.error("Set ODDS_API_KEY first."); process.exit(1); }

const BASE = "https://api.the-odds-api.com/v4/sports/americanfootball_nfl";
// The four books the site shows. Up to 10 books costs the same as one region.
const SITE_BOOKS = "fanduel,draftkings,betmgm,betrivers";
// Sharp books (Dec 11): Pinnacle and Circa take big bets at a small cut, so their prices are the best read of the true chance.
// They ride along in the same calls (6 books is still one group of up to 10, so no extra credits) and are saved apart from the
// site's four as ev.sharp, so no page, price list or parlay sees them. odds.json "sharpSeen" says what came back. If the API
// rejects the longer list, the run falls back to the four books. SHARP_BOOKS=none turns it off.
let SHARP = (process.env.SHARP_BOOKS === undefined ? "pinnacle,circasports" : process.env.SHARP_BOOKS === "none" ? "" : process.env.SHARP_BOOKS).split(",").filter(Boolean);
let BOOKS = SITE_BOOKS + (SHARP.length ? "," + SHARP.join(",") : "");
const sharpSeen = {};
function split(ev, kind) { if (!ev || !ev.bookmakers) return ev; const sh = ev.bookmakers.filter(b => SITE_BOOKS.split(",").indexOf(b.key) < 0);
  if (sh.length) { ev.sharp = sh; ev.bookmakers = ev.bookmakers.filter(b => sh.indexOf(b) < 0);
    for (const b of sh) { const o = sharpSeen[b.key] = sharpSeen[b.key] || { lines: 0, props: 0, markets: {} }; o[kind]++; for (const m of b.markets || []) o.markets[m.key] = (o.markets[m.key] || 0) + 1; } }
  return ev; }
const CORE_MARKETS = [
  "player_pass_yds", "player_rush_yds", "player_reception_yds", "player_anytime_td",
  "player_pass_yds_alternate", "player_rush_yds_alternate", "player_reception_yds_alternate"
];
const EXTRA_MARKETS = ["player_receptions", "player_receptions_alternate", "player_pass_tds", "player_rush_reception_yds"];
// More market types (QB volume, carries, TDs by type, defense, kicking). Pulled in their own call per game, at most every
// DEEP_HOURS (default 6) and only while credits are above DEEP_MIN, then reused until kickoff. The Odds API only charges for
// markets that come back with prices, so a game with no defensive props costs less.
const DEEP_MARKETS = ["player_pass_attempts", "player_pass_completions", "player_pass_interceptions", "player_rush_attempts", "player_rush_tds", "player_reception_tds",
  "player_rush_reception_tds", "player_pass_rush_reception_yds", "player_sacks", "player_solo_tackles", "player_tackles_assists", "player_assists",
  "player_defensive_interceptions", "player_field_goals", "player_kicking_points"];
const PACE = require("./budget.js").note(require("./budget.js").pace(), "NFL");
// Credit pacer (budget.js): level 3+ pulls the more market types once a day instead of every 6 hours
const DEEP_HOURS = Math.max(+(process.env.DEEP_HOURS || 6), PACE.level >= 3 ? 24 : 0), DEEP_MIN = +(process.env.DEEP_MIN || 4000);
// Stop pulling props when credits get this low, so game lines keep updating until the plan resets
const MIN_CREDITS_FOR_PROPS = 400;

let remaining = null;
async function get(url) {
  const res = await fetch(url);
  const r = res.headers.get("x-requests-remaining");
  if (r !== null) remaining = +r;
  if (!res.ok) { const e = new Error(res.status + " " + (await res.text()).slice(0, 200)); e.status = res.status; throw e; }
  return res.json();
}
function readOld() { try { return JSON.parse(fs.readFileSync("odds.json", "utf8")); } catch (e) { return null; } }

(async () => {
  const old = readOld();
  let lines;
  try { lines = await get(`${BASE}/odds?apiKey=${KEY}&bookmakers=${BOOKS}&markets=h2h,spreads,totals&oddsFormat=american&includeLinks=true&includeSids=true`); }
  catch (e) { if (!SHARP.length) throw e; console.warn("Pull with sharp books failed (" + e.message + "): using the site's four books only."); SHARP = []; BOOKS = SITE_BOOKS;
    lines = await get(`${BASE}/odds?apiKey=${KEY}&bookmakers=${BOOKS}&markets=h2h,spreads,totals&oddsFormat=american&includeLinks=true&includeSids=true`); }
  lines.forEach(ev => split(ev, "lines"));
  console.log("credits remaining after game lines:", remaining);
  const weekEnd = Date.now() + 7 * 24 * 3600 * 1000;
  // Only buy props for games that haven't kicked off (Sunday afternoon pulls skip the 1 PM games, etc.)
  // NEAR_H (Dec 2, game-day runs every 15 min): only buy props for games starting within this many hours; the week's other
  // games keep the props from the last full pull (three a day), so frequent runs only pay for the games about to start.
  const NEAR_H = +(process.env.NEAR_H || 0);
  const upcomingAll = lines.filter(x => new Date(x.commence_time) < weekEnd && new Date(x.commence_time) > Date.now());
  const upcoming = NEAR_H > 0 && old && old.props ? upcomingAll.filter(x => +new Date(x.commence_time) - Date.now() < NEAR_H * 36e5) : upcomingAll;
  const keepOld = new Set(upcomingAll.filter(x => !upcoming.includes(x)).map(x => x.id));
  const started = new Set(lines.filter(x => new Date(x.commence_time) <= Date.now()).map(x => x.id));
  let props = [], markets = CORE_MARKETS.concat(EXTRA_MARKETS), propsAt = new Date().toISOString();

  // Credit pacer level 4: props refresh at most every 2 hours (game lines still update every run)
  const paceHold = PACE.level >= 4 && old && old.props && old.propsAt && Date.now() - new Date(old.propsAt) < 2 * 36e5 && process.env.FORCE !== "true";
  if (paceHold || (remaining !== null && remaining < MIN_CREDITS_FOR_PROPS + upcoming.length * markets.length)) {
    console.warn(paceHold ? `Credit pacer: props pulled at ${old.propsAt}, reusing them (lines updated).` : `Only ${remaining} credits left: keeping the last props pull instead of spending more.`);
    props = (old && old.props) || [];
    propsAt = (old && (old.propsAt || old.fetchedAt)) || null;
  } else {
    for (const g of upcoming) {
      try {
        props.push(split(await get(`${BASE}/events/${g.id}/odds?apiKey=${KEY}&bookmakers=${BOOKS}&markets=${markets.join(",")}&oddsFormat=american&includeLinks=true&includeSids=true`), "props"));
      } catch (e) {
        // If the provider rejects one of the newer market names, fall back to the core list
        if (e.status === 422 && markets !== CORE_MARKETS) {
          console.warn("Extra markets rejected, falling back to core markets:", e.message);
          markets = CORE_MARKETS;
          try { props.push(split(await get(`${BASE}/events/${g.id}/odds?apiKey=${KEY}&bookmakers=${BOOKS}&markets=${markets.join(",")}&oddsFormat=american&includeLinks=true&includeSids=true`), "props")); }
          catch (e2) { console.warn("props failed for", g.id, e2.message); }
        } else console.warn("props failed for", g.id, e.message);
      }
    }
  }
  // ---------- more market types ----------
  const deep = (old && old.deep) || { pulledAt: null, events: {} };
  for (const id in deep.events) if (+new Date(deep.events[id].t) < Date.now() - 12 * 36e5) delete deep.events[id];
  const deepDue = !deep.pulledAt || Date.now() - new Date(deep.pulledAt) > DEEP_HOURS * 36e5 || process.env.DEEP === "true";
  if (deepDue && remaining !== null && remaining > DEEP_MIN + upcoming.length * DEEP_MARKETS.length && process.env.DEEP !== "false") {
    let got = 0;
    for (const g of upcoming) {
      try { const j = await get(`${BASE}/events/${g.id}/odds?apiKey=${KEY}&bookmakers=${SITE_BOOKS}&markets=${DEEP_MARKETS.join(",")}&oddsFormat=american&includeLinks=true&includeSids=true`);
        deep.events[g.id] = { t: g.commence_time, at: new Date().toISOString(), bookmakers: j.bookmakers || [] }; got++; }
      catch (e) { console.warn("more markets failed for", g.id, e.message); if (e.status === 422) break; }
    }
    if (got) deep.pulledAt = new Date().toISOString();
    console.log("More market types pulled for", got, "games. Credits remaining:", remaining);
  } else console.log("More market types: reusing the pull from", deep.pulledAt);
  // Games already underway keep the props from the last pull before kickoff
  if (old && old.props) for (const p of old.props) if ((started.has(p.id) || keepOld.has(p.id)) && !props.some(x => x.id === p.id)) props.push(p);
  // Merge the saved extra markets into each game's prop books
  for (const ev of props) { const d = deep.events[ev.id]; if (!d) continue;
    for (const db of d.bookmakers) { let b = (ev.bookmakers || []).find(x => x.key === db.key); if (!b) { b = { key: db.key, title: db.title, markets: [] }; (ev.bookmakers = ev.bookmakers || []).push(b); }
      b.markets = b.markets.filter(m => !DEEP_MARKETS.includes(m.key)).concat(db.markets.filter(m => DEEP_MARKETS.includes(m.key))); } }
  const seen = Object.keys(sharpSeen).length ? sharpSeen : (SHARP.length ? { none: "asked for " + SHARP.join(", ") + ", nothing came back" } : (old && old.sharpSeen) || null);
  fs.writeFileSync("odds.json", JSON.stringify({ fetchedAt: new Date().toISOString(), propsAt, creditsRemaining: remaining, pace: PACE.level, sharpSeen: seen, lines, props, deep }));
  console.log("Sharp books:", JSON.stringify(seen));
  console.log("Saved odds.json:", lines.length, "games,", props.length, "prop events. Credits remaining:", remaining);
})();
