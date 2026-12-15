// ParlayLabs live prices (Cloudflare Worker "parlaylabs-live"), Dec 15, 2026
// The same job as live-odds.js + .github/workflows/live.yml, run on Cloudflare instead of GitHub:
// live moneylines for games in progress (The Odds API, 1 credit a pull, only while a game is on).
//
// Why: on GitHub each pull is a job (billed a full minute in a private repo), a commit and a website publish.
// Live prices were about 2 of every 3 job minutes (Dec 11-15: 402 of 626). Here a pull is one small web call
// and one saved value: no job, no commit, no publish.
//
// What it does every 5 minutes (Cron Trigger "*/5 * * * *"):
//   1. Reads schedule.json from the site. Live windows are the jobs whose workflow is "live.yml", plus anything
//      under a top-level "live" list ([{ "sport": "nfl", "days": [...], "times": [...] }]). The timer Worker only
//      reads "jobs", so moving a window from "jobs" to "live" stops GitHub's copy and keeps this one.
//      "liveWorker": "off" in schedule.json turns this Worker off without touching Cloudflare.
//   2. For each sport in a window: reads kickoffs.json (written by tools/kickoffs.js on every refresh), applies the
//      same rules as live-odds.js (game on now, credit floor, college pacer), pulls, and saves the result.
//
// What it serves (same shape as live.json, so the page can read either):
//   /nfl/live.json  /cfb/live.json  (also /live.json = NFL)     { fetchedAt, creditsRemaining, events }
//   /check                                                      status, no secrets
//
// Setup is automatic: .github/workflows/cloudflare.yml deploys this folder (wrangler.toml) and copies the
// ODDS_API_KEY GitHub secret into the Worker. Storage is the KV namespace bound as LIVE.

const BOOKS = "fanduel,draftkings,betmgm,betrivers";
const SPORTS = { nfl: { api: "americanfootball_nfl", dir: "" }, cfb: { api: "americanfootball_ncaaf", dir: "cfb/" } };
const LIVE_H = 4.5;            // a game counts as "on" from kickoff until this many hours after (live-odds.js LIVE_H)
const MIN_CREDITS = 3000;      // stop live pulls below this, so pre-game pulls keep running (LIVE_MIN_CREDITS)
const CFB_GAP_MS = 9.5 * 6e4;  // college: at most one pull every 10 minutes
const ODDS_API = "https://api.the-odds-api.com";

// ---- credit pacer: the level rule from budget.js (keep the numbers the same as that file's defaults) ----
const RESERVE = 1000, NFL_FULL = 6800, NFL_TRIM = 3600, OTHER_LEAN = 1500, OTHER_MIN = 900, OTHER_LINES = 300;
export function paceLevel(now, cr) {
  if (cr === null || cr === undefined) return 0;
  const d = new Date(now), w = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - now) / 864e5 / 7;
  const needs = [NFL_FULL + OTHER_LEAN, NFL_FULL + OTHER_MIN, NFL_FULL + OTHER_LINES, NFL_TRIM + OTHER_LINES].map(x => Math.round(RESERVE + x * w));
  let level = 0; while (level < 4 && cr < needs[level]) level++;
  return level;
}

// ---- time: same 5-minute slot rule as the timer Worker ----
export function easternNow(tz, when) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(when)).map(p => [p.type, p.value]));
  const min = Math.floor(+parts.minute / 5) * 5;
  return { day: parts.weekday, time: `${parts.hour}:${String(min).padStart(2, "0")}` };
}

// Which sports have a live window in this 5-minute slot
export function dueSports(schedule, slot) {
  const windows = (schedule.jobs || []).filter(j => j.workflow === "live.yml")
    .map(j => ({ sport: j.inputs && j.inputs.sport, days: j.days, times: j.times }))
    .concat(schedule.live || []);
  const due = [];
  for (const w of windows) {
    const sp = w.sport === "cfb" ? "cfb" : "nfl";
    if ((w.days || []).includes(slot.day) && (w.times || []).includes(slot.time) && !due.includes(sp)) due.push(sp);
  }
  return due;
}

const site = env => (env.SITE || "https://parlaylabs.net").replace(/\/+$/, "");
async function siteJSON(env, path) {
  try {
    const r = await fetch(`${site(env)}/${path}?t=${Date.now()}`, { cf: { cacheTtl: 0 } });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}
async function kvJSON(env, key) { try { return await env.LIVE.get(key, { type: "json" }); } catch (e) { return null; } }

// One live pull for one sport. Mirrors live-odds.js line for line; returns what happened.
export async function livePull(env, sp, opts) {
  const S = SPORTS[sp], now = Date.now(), force = !!(opts && opts.force);
  const [kick, kickOther, lastNfl, lastCfb] = await Promise.all([
    siteJSON(env, S.dir + "kickoffs.json"), siteJSON(env, (sp === "nfl" ? "cfb/" : "") + "kickoffs.json"),
    kvJSON(env, "live:nfl"), kvJSON(env, "live:cfb")
  ]);
  if (!kick || !Array.isArray(kick.games)) return { fetched: false, why: "no kickoffs.json on the site yet" };
  const on = kick.games.filter(e => { const t = +new Date(e.t); return t <= now && t > now - LIVE_H * 36e5; });
  if (!on.length) return { fetched: false, why: "no game on right now (free)", on: 0 };

  // Credits are shared by every sport: use the newest count we know of (both kickoffs files + our own last pulls)
  let cr = null, crAt = 0;
  const seen = (n, at) => { const t = +new Date(at || 0); if (n !== null && n !== undefined && t > crAt) { crAt = t; cr = +n; } };
  [kick, kickOther].forEach(k => k && k.credits && seen(k.credits.remaining, k.credits.at));
  [lastNfl, lastCfb].forEach(l => l && seen(l.creditsRemaining, l.fetchedAt));

  // Credit pacer, college only (the owner protects the NFL): pull while Michigan State or a ranked team is playing
  // (level 1+: Michigan State only), at most every 10 minutes. One pull still prices every game that is on.
  if (sp === "cfb" && !force) {
    const level = paceLevel(now, cr), msu = t => /^Michigan St/.test(t);
    const key = on.filter(e => msu(e.home) || msu(e.away) || (level < 1 && e.ranked));
    if (!key.length) return { fetched: false, why: `no ${level < 1 ? "Michigan State or ranked" : "Michigan State"} game on (credit pacer, level ${level})`, on: on.length };
    if (lastCfb && lastCfb.fetchedAt && now - +new Date(lastCfb.fetchedAt) < CFB_GAP_MS) return { fetched: false, why: "college live prices are under 10 minutes old (credit pacer)", on: on.length };
  }
  if (cr !== null && cr < MIN_CREDITS && !force) return { fetched: false, why: `only ${cr} credits left (under ${MIN_CREDITS})`, on: on.length };
  if (!env.ODDS_API_KEY) return { fetched: false, why: "ODDS_API_KEY secret is missing", on: on.length };

  let res;
  try { res = await fetch(`${env.ODDS_BASE || ODDS_API}/v4/sports/${S.api}/odds?apiKey=${env.ODDS_API_KEY}&bookmakers=${BOOKS}&markets=h2h&oddsFormat=american`); }
  catch (e) { return { fetched: false, why: "live pull failed: " + e.message, on: on.length }; }
  const rem = res.headers.get("x-requests-remaining");
  if (!res.ok) return { fetched: false, why: `live pull failed: ${res.status} ${(await res.text()).slice(0, 120)}`, on: on.length };
  const list = await res.json(), ids = new Set(on.map(e => e.id)), events = {};
  list.forEach(e => {
    if (!ids.has(e.id) && +new Date(e.commence_time) > now) return; // only games that have started
    const books = {};
    (e.bookmakers || []).forEach(b => {
      const m = (b.markets || []).filter(x => x.key === "h2h")[0]; if (!m) return;
      const a = m.outcomes.filter(o => o.name === e.away_team)[0], h = m.outcomes.filter(o => o.name === e.home_team)[0];
      if (a && h) books[b.key] = { a: a.price, h: h.price, at: m.last_update || b.last_update || null };
    });
    if (Object.keys(books).length) events[e.id] = { t: e.commence_time, away: e.away_team, home: e.home_team, books };
  });
  const file = { fetchedAt: new Date().toISOString(), creditsRemaining: rem === null ? null : +rem, events };
  const body = JSON.stringify(file);
  await env.LIVE.put("live:" + sp, body);
  await env.LIVE.put(`log:${sp}:${file.fetchedAt}`, body); // every pull is kept (the repo's commit history used to do this)
  return { fetched: true, why: `live prices for ${Object.keys(events).length} of ${on.length} games on`, on: on.length, credits: file.creditsRemaining };
}

export async function tick(env, when) {
  const s = await siteJSON(env, "schedule.json");
  if (!s) return { error: "could not read schedule.json" };
  const slot = easternNow(s.timezone || "America/New_York", when);
  if (s.liveWorker === "off") return { slot, off: true };
  const results = {};
  for (const sp of dueSports(s, slot)) {
    let r; try { r = await livePull(env, sp); } catch (e) { r = { fetched: false, why: "error: " + e.message }; }
    results[sp] = r;
    try { await env.LIVE.put("status:" + sp, JSON.stringify({ at: new Date().toISOString(), slot, ...r })); } catch (e) {}
  }
  return { slot, results };
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" };
const memo = {}; // per-instance, 15 seconds: many phones asking at once cost one storage read

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(tick(env, event.scheduledTime || Date.now()).then(r => console.log(JSON.stringify(r))).catch(e => console.log("live error: " + e.message)));
  },
  async fetch(request, env) {
    const path = new URL(request.url).pathname.replace(/\/+$/, "");
    const m = path.match(/^\/(?:(nfl|cfb)\/)?live\.json$/);
    if (m) {
      const sp = m[1] || "nfl", c = memo[sp];
      let body = c && Date.now() - c.at < 15e3 ? c.body : null;
      if (body === null) { body = (await env.LIVE.get("live:" + sp)) || '{"fetchedAt":null,"creditsRemaining":null,"events":{}}'; memo[sp] = { at: Date.now(), body }; }
      return new Response(body, { headers: { ...JSON_HEADERS, "cache-control": "no-store" } });
    }
    if (path === "" || path === "/check") {
      const out = { worker: "parlaylabs-live", oddsKey: env.ODDS_API_KEY ? "set" : "MISSING", storage: env.LIVE ? "ok" : "MISSING" };
      const s = await siteJSON(env, "schedule.json");
      if (!s) out.scheduleError = "could not read schedule.json from " + site(env);
      else {
        out.easternNow = easternNow(s.timezone || "America/New_York", Date.now());
        out.switch = s.liveWorker === "off" ? "off (schedule.json liveWorker)" : "on";
        out.dueNow = dueSports(s, out.easternNow);
      }
      if (env.LIVE) for (const sp of ["nfl", "cfb"]) {
        const [st, lv] = await Promise.all([kvJSON(env, "status:" + sp), kvJSON(env, "live:" + sp)]);
        out[sp] = { lastWindowTick: st, lastPull: lv ? { fetchedAt: lv.fetchedAt, games: Object.keys(lv.events || {}).length, creditsRemaining: lv.creditsRemaining } : null };
      }
      return new Response(JSON.stringify(out, null, 2), { headers: { ...JSON_HEADERS, "cache-control": "no-store" } });
    }
    return new Response("not found", { status: 404 });
  }
};
