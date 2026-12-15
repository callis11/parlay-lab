// Tests for the live-prices Worker. Run: node cloudflare/live/test.mjs   (Node 20+, no installs, no network)
// The deploy workflow runs this first and does not deploy if anything fails.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import worker, { paceLevel, easternNow, dueSports, livePull, tick } from "./worker.js";

const require = createRequire(import.meta.url);
const budget = require("../../budget.js");
let passed = 0;
const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log("ok  ", name); }, e => { console.log("FAIL", name, "\n   ", e.message); process.exitCode = 1; });

// ---------- a fake world: clock, site files, The Odds API, storage ----------
const realNow = Date.now;
const T0 = Date.UTC(2026, 11, 20, 19, 0, 0); // Sunday Dec 20, 2026, 2:00 PM Eastern
const iso = ms => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
const game = (id, kickoffMs, home, away, extra) => ({ id, t: iso(kickoffMs), home, away, ...extra });
const apiEvent = (g, books) => ({ id: g.id, commence_time: g.t, home_team: g.home, away_team: g.away,
  bookmakers: (books || ["fanduel", "draftkings"]).map((k, i) => ({ key: k, last_update: "2026-12-20T18:59:00Z",
    markets: [{ key: "h2h", last_update: "2026-12-20T18:58:0" + i + "Z", outcomes: [{ name: g.home, price: -150 - i }, { name: g.away, price: 130 + i }] }] })) });

function world(o) {
  const w = { now: o.now ?? T0, kv: new Map(Object.entries(o.kv || {})), apiCalls: 0, puts: [] };
  Date.now = () => w.now;
  const env = { SITE: "https://site.test", ODDS_BASE: "https://odds.test", ODDS_API_KEY: "key" in o ? o.key : "k123",
    LIVE: { async get(k, opt) { const v = w.kv.get(k); if (v === undefined) return null; return opt && opt.type === "json" ? JSON.parse(v) : v; },
            async put(k, v) { w.kv.set(k, v); w.puts.push(k); } } };
  globalThis.fetch = async url => {
    const u = new URL(String(url)), json = (b, status, headers) => new Response(JSON.stringify(b), { status: status || 200, headers });
    if (u.host === "site.test") { const f = (o.site || {})[u.pathname.slice(1)]; return f === undefined ? new Response("nope", { status: 404 }) : json(f); }
    if (u.host === "odds.test") {
      w.apiCalls++; w.apiUrl = u;
      if (o.apiStatus) return new Response("quota exceeded", { status: o.apiStatus, headers: { "x-requests-remaining": "0" } });
      return json(o.api || [], 200, o.noRemainingHeader ? {} : { "x-requests-remaining": String(o.remaining ?? 29000) });
    }
    throw new Error("unexpected fetch " + url);
  };
  w.env = env; return w;
}
const kick = (sport, games, credits) => ({ sport, credits: credits === undefined ? { remaining: 30000, at: iso(T0 - 36e5) } : credits, games });

// ---------- games used below ----------
const H = 36e5;
const gOn = game("on1", T0 - 1 * H, "Detroit Lions", "Chicago Bears");
const gOn2 = game("on2", T0 - 4 * H, "Buffalo Bills", "Miami Dolphins");
const gOver = game("over", T0 - 5 * H, "Dallas Cowboys", "New York Giants");         // kicked off 5 h ago: not "on"
const gLater = game("later", T0 + 3 * H, "Seattle Seahawks", "Arizona Cardinals");
const cMsu = game("msu", T0 - H, "Michigan State Spartans", "Toledo Rockets");
const cRanked = game("rk", T0 - H, "Ohio State Buckeyes", "Akron Zips", { ranked: true });
const cPlain = game("pl", T0 - H, "Tulsa Golden Hurricane", "Kennesaw State Owls");

await ok("pacer level matches budget.js for every credit count and day tried", () => {
  for (const day of [1, 7, 15, 20, 28, 31]) for (let cr = 0; cr <= 70000; cr += 250) {
    const now = Date.UTC(2026, 11, day, 17, 30);
    assert.equal(paceLevel(now, cr), budget.pace(now, cr).level, `Dec ${day}, ${cr} credits`);
  }
  assert.equal(paceLevel(T0, null), budget.pace(T0, null).level);
});

await ok("Eastern time slot: rounds down to 5 minutes, handles winter and summer", () => {
  assert.deepEqual(easternNow("America/New_York", Date.UTC(2026, 11, 20, 18, 7, 30)), { day: "Sun", time: "13:05" });
  assert.deepEqual(easternNow("America/New_York", Date.UTC(2026, 11, 22, 4, 59)), { day: "Mon", time: "23:55" });
  assert.deepEqual(easternNow("America/New_York", Date.UTC(2026, 8, 13, 17, 0)), { day: "Sun", time: "13:00" }); // EDT
});

await ok("live windows: read from jobs (live.yml) and from the new live list; other jobs ignored", () => {
  const s = { jobs: [{ workflow: "refresh.yml", days: ["Sun"], times: ["13:05"] },
                     { workflow: "live.yml", days: ["Sun"], times: ["13:05", "13:10"], inputs: { sport: "nfl" } },
                     { workflow: "live.yml", days: ["Sat"], times: ["13:05"], inputs: { sport: "cfb" } }],
              live: [{ sport: "cfb", days: ["Sun"], times: ["00:05"] }] };
  assert.deepEqual(dueSports(s, { day: "Sun", time: "13:05" }), ["nfl"]);
  assert.deepEqual(dueSports(s, { day: "Sat", time: "13:05" }), ["cfb"]);
  assert.deepEqual(dueSports(s, { day: "Sun", time: "00:05" }), ["cfb"]);
  assert.deepEqual(dueSports(s, { day: "Sun", time: "13:15" }), []);
  assert.deepEqual(dueSports({ jobs: [{ workflow: "refresh.yml", days: ["Sun"], times: ["13:05"] }] }, { day: "Sun", time: "13:05" }), []);
});

await ok("NFL: game on -> one pull, saved with the same shape as live.json, pull logged", async () => {
  const w = world({ site: { "kickoffs.json": kick("nfl", [gOn, gOn2, gOver, gLater]) }, api: [apiEvent(gOn), apiEvent(gOn2, ["betmgm"]), apiEvent(gLater)], remaining: 28999 });
  const r = await livePull(w.env, "nfl");
  assert.equal(r.fetched, true); assert.equal(w.apiCalls, 1);
  assert.equal(w.apiUrl.pathname, "/v4/sports/americanfootball_nfl/odds");
  assert.equal(w.apiUrl.search, "?apiKey=k123&bookmakers=fanduel,draftkings,betmgm,betrivers&markets=h2h&oddsFormat=american");
  const saved = JSON.parse(w.kv.get("live:nfl"));
  assert.deepEqual(Object.keys(saved), ["fetchedAt", "creditsRemaining", "events"]);
  assert.equal(saved.creditsRemaining, 28999);
  assert.deepEqual(Object.keys(saved.events).sort(), ["on1", "on2"]);             // the game 3 hours away is left out
  assert.deepEqual(saved.events.on1, { t: gOn.t, away: "Chicago Bears", home: "Detroit Lions",
    books: { fanduel: { a: 130, h: -150, at: "2026-12-20T18:58:00Z" }, draftkings: { a: 131, h: -151, at: "2026-12-20T18:58:01Z" } } });
  assert.deepEqual(w.puts, ["live:nfl", "log:nfl:" + saved.fetchedAt]);
});

await ok("a started game the kickoff list doesn't know is still priced (same rule as live-odds.js)", async () => {
  const extra = game("x9", T0 - 2 * H, "Green Bay Packers", "Minnesota Vikings");
  const w = world({ site: { "kickoffs.json": kick("nfl", [gOn]) }, api: [apiEvent(gOn), apiEvent(extra)] });
  await livePull(w.env, "nfl");
  assert.deepEqual(Object.keys(JSON.parse(w.kv.get("live:nfl")).events).sort(), ["on1", "x9"]);
});

await ok("no game on -> no pull, no credit spent, nothing saved", async () => {
  const w = world({ site: { "kickoffs.json": kick("nfl", [gOver, gLater]) } });
  const r = await livePull(w.env, "nfl");
  assert.equal(r.fetched, false); assert.equal(w.apiCalls, 0); assert.equal(w.puts.length, 0);
});

await ok("kickoff time edges: on from kickoff until 4.5 hours after", async () => {
  for (const [ago, on] of [[0, true], [4.49 * H, true], [4.5 * H, false], [-1000, false]]) {
    const w = world({ site: { "kickoffs.json": kick("nfl", [game("e", T0 - ago, "A", "B")]) }, api: [] });
    await livePull(w.env, "nfl"); assert.equal(w.apiCalls, on ? 1 : 0, "kicked off " + ago / H + " h ago");
  }
});

await ok("credits under 3,000 -> no pull; the newest count wins wherever it came from", async () => {
  let w = world({ site: { "kickoffs.json": kick("nfl", [gOn], { remaining: 2999, at: iso(T0 - H) }) } });
  assert.equal((await livePull(w.env, "nfl")).fetched, false); assert.equal(w.apiCalls, 0);
  w = world({ site: { "kickoffs.json": kick("nfl", [gOn], { remaining: 3000, at: iso(T0 - H) }) }, api: [apiEvent(gOn)] });
  assert.equal((await livePull(w.env, "nfl")).fetched, true);
  // an older file says plenty, our own newer pull says low: low wins
  w = world({ site: { "kickoffs.json": kick("nfl", [gOn], { remaining: 30000, at: iso(T0 - 5 * H) }) },
              kv: { "live:nfl": JSON.stringify({ fetchedAt: iso(T0 - 300e3), creditsRemaining: 2500, events: {} }) } });
  assert.equal((await livePull(w.env, "nfl")).fetched, false); assert.equal(w.apiCalls, 0);
  // the other sport's file is newer and low: low wins
  w = world({ site: { "kickoffs.json": kick("nfl", [gOn], { remaining: 30000, at: iso(T0 - 5 * H) }), "cfb/kickoffs.json": kick("cfb", [], { remaining: 1200, at: iso(T0 - H) }) } });
  assert.equal((await livePull(w.env, "nfl")).fetched, false);
  // no count known at all: pull (same as live-odds.js)
  w = world({ site: { "kickoffs.json": kick("nfl", [gOn], null) }, api: [apiEvent(gOn)] });
  assert.equal((await livePull(w.env, "nfl")).fetched, true);
});

await ok("college pacer: Michigan State always; ranked only with room (level 0); others never", async () => {
  const plenty = { remaining: 60000, at: iso(T0 - H) }, tight = { remaining: 9000, at: iso(T0 - H) };
  assert.equal(paceLevel(T0, 60000), 0); assert.ok(paceLevel(T0, 9000) >= 1);
  const run = async (games, credits) => { const w = world({ site: { "cfb/kickoffs.json": kick("cfb", games, credits) }, api: games.map(g => apiEvent(g)) }); const r = await livePull(w.env, "cfb"); return [r.fetched, w.apiCalls]; };
  assert.deepEqual(await run([cMsu, cPlain], plenty), [true, 1]);
  assert.deepEqual(await run([cMsu, cPlain], tight), [true, 1]);
  assert.deepEqual(await run([cRanked, cPlain], plenty), [true, 1]);
  assert.deepEqual(await run([cRanked, cPlain], tight), [false, 0]);
  assert.deepEqual(await run([cPlain], plenty), [false, 0]);
});

await ok("college: one pull prices every game on, and no second pull within 10 minutes", async () => {
  const site = { "cfb/kickoffs.json": kick("cfb", [cMsu, cPlain], { remaining: 60000, at: iso(T0 - H) }) }, api = [apiEvent(cMsu), apiEvent(cPlain)];
  let w = world({ site, api });
  await livePull(w.env, "cfb");
  assert.deepEqual(Object.keys(JSON.parse(w.kv.get("live:cfb")).events).sort(), ["msu", "pl"]);
  assert.equal(w.apiUrl.pathname, "/v4/sports/americanfootball_ncaaf/odds");
  w = world({ site, api, kv: { "live:cfb": JSON.stringify({ fetchedAt: iso(T0 - 9 * 6e4), creditsRemaining: 59000, events: {} }) } });
  assert.equal((await livePull(w.env, "cfb")).fetched, false); assert.equal(w.apiCalls, 0);
  w = world({ site, api, kv: { "live:cfb": JSON.stringify({ fetchedAt: iso(T0 - 10 * 6e4), creditsRemaining: 59000, events: {} }) } });
  assert.equal((await livePull(w.env, "cfb")).fetched, true); assert.equal(w.apiCalls, 1);
});

await ok("The Odds API says no -> old prices kept, nothing overwritten", async () => {
  const before = JSON.stringify({ fetchedAt: iso(T0 - 300e3), creditsRemaining: 29500, events: { on1: { t: gOn.t, away: "x", home: "y", books: {} } } });
  const w = world({ site: { "kickoffs.json": kick("nfl", [gOn]) }, apiStatus: 429, kv: { "live:nfl": before } });
  const r = await livePull(w.env, "nfl");
  assert.equal(r.fetched, false); assert.match(r.why, /429/); assert.equal(w.kv.get("live:nfl"), before); assert.equal(w.puts.length, 0);
});

await ok("missing key or missing kickoff list -> no pull, clear reason", async () => {
  let w = world({ site: { "kickoffs.json": kick("nfl", [gOn]) }, key: "" });
  let r = await livePull(w.env, "nfl"); assert.equal(r.fetched, false); assert.match(r.why, /ODDS_API_KEY/); assert.equal(w.apiCalls, 0);
  w = world({ site: {} }); r = await livePull(w.env, "nfl"); assert.equal(r.fetched, false); assert.match(r.why, /kickoffs/); assert.equal(w.apiCalls, 0);
});

const SCHED = { timezone: "America/New_York", jobs: [
  { workflow: "refresh.yml", days: ["Sun"], times: ["14:00"], inputs: { auto: "true" } },
  { workflow: "live.yml", days: ["Sun"], times: ["14:00", "14:05"], inputs: { sport: "nfl" } }] };

await ok("timer tick: pulls only inside a live window, and records what happened", async () => {
  const site = { "schedule.json": SCHED, "kickoffs.json": kick("nfl", [gOn]) };
  let w = world({ site, api: [apiEvent(gOn)] });
  let r = await tick(w.env, T0);                                   // Sun 2:00 PM: in the window
  assert.deepEqual(r.slot, { day: "Sun", time: "14:00" }); assert.equal(r.results.nfl.fetched, true); assert.equal(w.apiCalls, 1);
  assert.equal(JSON.parse(w.kv.get("status:nfl")).fetched, true);
  w = world({ site, api: [apiEvent(gOn)], now: T0 + 10 * 6e4 });    // Sun 2:10 PM: outside
  r = await tick(w.env, w.now); assert.deepEqual(r.results, {}); assert.equal(w.apiCalls, 0); assert.equal(w.puts.length, 0);
});

await ok("switch: liveWorker off in schedule.json stops every pull", async () => {
  const w = world({ site: { "schedule.json": { ...SCHED, liveWorker: "off" }, "kickoffs.json": kick("nfl", [gOn]) }, api: [apiEvent(gOn)] });
  const r = await tick(w.env, T0); assert.equal(r.off, true); assert.equal(w.apiCalls, 0);
});

await ok("site can't be read -> no pull, no crash", async () => {
  const w = world({ site: {} }); const r = await tick(w.env, T0); assert.ok(r.error); assert.equal(w.apiCalls, 0);
});

await ok("web addresses: /nfl/live.json, /cfb/live.json, /live.json, /check; no secrets shown", async () => {
  const live = JSON.stringify({ fetchedAt: iso(T0 - 6e4), creditsRemaining: 29000, events: { on1: { t: gOn.t, away: "Chicago Bears", home: "Detroit Lions", books: { fanduel: { a: 130, h: -150, at: null } } } } });
  const w = world({ site: { "schedule.json": SCHED }, kv: { "live:nfl": live }, key: "SECRET-KEY-VALUE" });
  const get = p => worker.fetch(new Request("https://w.test" + p), w.env);
  let r = await get("/nfl/live.json"); assert.equal(r.status, 200); assert.equal(await r.text(), live);
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  assert.equal(await (await get("/live.json")).text(), live);
  const empty = await (await get("/cfb/live.json")).json(); assert.deepEqual(empty.events, {}); assert.equal(empty.fetchedAt, null);
  r = await get("/check"); const c = await r.json(), text = JSON.stringify(c);
  assert.equal(c.oddsKey, "set"); assert.equal(c.storage, "ok"); assert.deepEqual(c.dueNow, ["nfl"]); assert.equal(c.nfl.lastPull.games, 1);
  assert.ok(!text.includes("SECRET-KEY-VALUE"));
  assert.equal((await get("/odds.json")).status, 404);
});

await ok("scheduled handler runs the tick", async () => {
  const w = world({ site: { "schedule.json": SCHED, "kickoffs.json": kick("nfl", [gOn]) }, api: [apiEvent(gOn)] });
  let p; const log = console.log; console.log = () => {};
  try { await worker.scheduled({ scheduledTime: T0 }, w.env, { waitUntil: x => { p = x; } }); await p; } finally { console.log = log; }
  assert.equal(w.apiCalls, 1); assert.ok(w.kv.has("live:nfl"));
});

Date.now = realNow;
console.log(process.exitCode ? "\nFAILED" : `\nall ${passed} passed`);
