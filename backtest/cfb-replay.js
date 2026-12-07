// College football props replay (Dec 7). Rates every 2025 prop we pulled (backtest/raw/cfb-props-2025, 45 min before kickoff)
// the way the live site does: cfb/props.js rateProps from ESPN box scores of games played BEFORE kickoff
// (backtest/raw/cfb-box-2025, fetched by .github/workflows/cfb-box.yml), the same engine and college calibration, FanDuel's
// price with DraftKings for what FanDuel doesn't post (picks.js BOOK2). Then grades each leg from that game's box score.
//   node backtest/cfb-replay.js  [CALIB=1 uses cfb/calibration.json, like the site]
// Writes backtest/cfb-results.json (said vs hit by market and price range) and backtest/cfb-graded-legs.json
// ([category, % before calibration, won, kickoff ms]). Dec 7: NOT used by picks.js yet: adding it at any weight made the one
// live college week we could test on (Nov 24-Dec 1, 259 prop legs) worse. Re-test next season before wiring it in.
const fs = require("fs"), zlib = require("zlib");
const Engine = require("../engine.js"), CP = require("../cfb/props.js");
const load = n => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync("backtest/raw/" + n + ".json.gz"))); } catch (e) { return null; } };
const YEAR = +(process.env.SEASON || 2025);
const CAL = process.env.CALIB === "1" ? JSON.parse(fs.readFileSync("cfb/calibration.json", "utf8")) : null;
const props = load("cfb-props-" + YEAR), linesF = load("cfb-lines-" + YEAR), boxF = load("cfb-box-" + YEAR);
if (!props || !linesF || !boxF) { console.error("need cfb-props, cfb-lines and cfb-box for", YEAR); process.exit(1); }
const dec = Engine.dec, imp = a => 1 / dec(a);
// game lines: each event's snapshot closest to its kickoff
const lineEv = {}; for (const k in linesF.windows) for (const e of linesF.windows[k].events) { const d = Math.abs(new Date(e.commence_time) - new Date(linesF.windows[k].at || k));
  if (!lineEv[e.id] || d < lineEv[e.id].d) lineEv[e.id] = { d, e }; }
const BG = boxF.games, bgList = Object.keys(BG).map(id => Object.assign({ id }, BG[id])).sort((a, b) => a.t.localeCompare(b.t));
const R = { builtAt: new Date().toISOString(), season: YEAR, games: 0, skipped: {}, byMarket: {}, byCat: {}, byP: {}, fallback: {} };
const add = (o, k, won, a, p) => { const x = o[k] = o[k] || { n: 0, w: 0, profit: 0, exp: 0, book: 0 }; x.n++; if (won) x.w++; x.profit += won ? 10 * (dec(a) - 1) : -10; x.exp += p; x.book += imp(a) / 1.045; };
const skip = why => { R.skipped[why] = (R.skipped[why] || 0) + 1; };
const graded = [];
for (const id in props) {
  const ev = props[id]; if (ev.error || !(ev.bookmakers || []).length) { skip("no props"); continue; }
  const L = lineEv[id] && lineEv[id].e; if (!L) { skip("no game line"); continue; }
  const t = +new Date(ev.commence_time);
  const g = bgList.find(x => Math.abs(+new Date(x.t) - t) < 2 * 864e5 && ((x.h === ev.home_team && x.a === ev.away_team) || (x.h === ev.away_team && x.a === ev.home_team)));
  if (!g) { skip("no ESPN box score"); continue; }
  const home = g.h === ev.home_team ? g.ha : g.aa, away = g.h === ev.home_team ? g.aa : g.ha;
  const before = { games: {} }; for (const x of bgList) { if (+new Date(x.t) >= t - 36e5) break; before.games[x.id] = x; }
  const rated = CP.rateProps([ev], { [id]: { away, home, gid: g.id } }, before);
  const data = { games: { [id]: { away, home, gid: g.id } }, props: rated, names: {} }, odds = { fetchedAt: new Date(t - 36e5).toISOString(), lines: [L], props: [ev] };
  const now = t - 36e5, opt = Object.assign({}, Engine.OPTS.cfb, { calib: CAL });
  const E = Engine.make(odds, data, "fanduel", now, opt), E2 = Engine.make(odds, data, "draftkings", now, opt);
  if (!E.G.length) { skip("engine: no game"); continue; }
  R.games++;
  const rows = g.rows, haveFD = new Set(E.P.map(p => p.player + "|" + p.label));
  for (const [Eng, fb] of [[E, false], [E2, true]]) for (const p of Eng.P) {
    if (fb && haveFD.has(p.player + "|" + p.label)) continue;
    const r0 = rows.find(x => CP.norm(x.player_display_name) === CP.norm(p.player)); if (!r0) continue; // not in the box = didn't play: void
    const v = Engine.NFL_STAT[p.td ? "Anytime TD" : p.label](r0);
    for (const r of p.rungs) {
      if (r.p === undefined || r.n < 6) continue;
      const sides = [{ side: "over", a: r.a, p: r.p, p0: r.p0, won: p.td ? v > 0 : v > r.line }];
      if (r.under !== undefined && !p.td && v !== r.line) sides.push({ side: "under", a: r.under, p: r.pu !== undefined ? r.pu : 1 - r.p, p0: r.pu0 !== undefined ? r.pu0 : 1 - r.p0, won: v < r.line });
      for (const s of sides) {
        if (s.a < -400 || s.a > 250) { if (!(p.td || s.side === "over")) continue; }
        const cat = Engine.category({ kind: "p", label: p.label, td: p.td, side: s.side, a: s.a, flag: p.healthy ? undefined : 1 }), mk = cat.split("|")[0];
        add(R.byCat, cat, s.won, s.a, s.p); add(R.byMarket, mk, s.won, s.a, s.p); add(R.byP, Math.min(9, Math.floor(s.p * 10)), s.won, s.a, s.p);
        if (fb) add(R.fallback, mk, s.won, s.a, s.p);
        graded.push([cat, +s.p0.toFixed(3), s.won ? 1 : 0, t]);
      }
    }
  }
}
const r2 = o => { for (const k in o) for (const f of ["profit", "exp", "book"]) o[k][f] = +o[k][f].toFixed(2); };
[R.byMarket, R.byCat, R.byP, R.fallback].forEach(r2);
fs.writeFileSync("backtest/cfb-results.json", JSON.stringify(R, null, 1));
fs.writeFileSync("backtest/cfb-graded-legs.json", JSON.stringify({ builtAt: R.builtAt, legs: graded }));
const f = x => `n ${String(x.n).padStart(5)}  hit ${(100 * x.w / x.n).toFixed(1)}  said ${(100 * x.exp / x.n).toFixed(1)}  book ${(100 * x.book / x.n).toFixed(1)}  gap ${(100 * (x.w - x.exp) / x.n).toFixed(1).padStart(5)}`;
console.log("games", R.games, "skipped", JSON.stringify(R.skipped), "legs", graded.length);
for (const k of Object.keys(R.byMarket).sort()) console.log(k.padEnd(26), f(R.byMarket[k]));
console.log("-- by what we said");
for (const k of Object.keys(R.byP).sort((a, b) => a - b)) console.log((k * 10 + "-" + (k * 10 + 10) + "%").padEnd(26), f(R.byP[k]));
