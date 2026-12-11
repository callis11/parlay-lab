// Cost-ranked parlay test + "is any edge real" test (Dec 11, 2026). Rules: backtest/cost-test-plan.md (written first).
// Builds every week's board exactly like backtest/replay.js (2023-25) and every 2026 kickoff window from the board the site
// saved right before it (git history), then for each held-out board:
//   - builds the site's payout cards (today's builder) and the cost-ranked challenger with the SAME engine functions
//     (Engine likelyPool + bestCombo), using corrections and costs learned only from earlier data;
//   - writes one row per rated player pick with three chances (book, ours without signs, ours shown) and the Nov 3 signs.
// Run from the repo root (about 5 min, needs the proxy env for nflverse):
//   NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node backtest/cost-test.js
//   PART=replay | live  runs one half (live needs the replay half's saved rows); HIST_REPO = a clone with history since Nov 3
//   (git clone --bare --filter=blob:none --shallow-since=2026-11-01 <repo> /home/claude/pl-hist).
// Writes tools/out/cost-*.json.gz (not committed). Read them with: node backtest/cost-report.js
const fs = require("fs"), zlib = require("zlib"), { execSync } = require("child_process");
const Engine = require("../engine.js");
const { buildData, getCSV, norm, TEAM, NFLVERSE } = require("../build-data.js");
const dec = Engine.dec, BOOK = "fanduel";
TEAM["Washington Football Team"] = "WAS";
const load = n => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync("backtest/raw/" + n + ".json.gz"))); } catch (e) { return null; } };
const save = (n, o) => { fs.mkdirSync("tools/out", { recursive: true }); fs.writeFileSync("tools/out/" + n + ".json.gz", zlib.gzipSync(JSON.stringify(o))); };
const read = n => JSON.parse(zlib.gunzipSync(fs.readFileSync("tools/out/" + n + ".json.gz")));
const TIERS = [["+25", 1.25, 3], ["+50", 1.475, 3], ["+100", 2, 4], ["+300", 4, 4], ["+600", 7, 5]]; // name, decimal target, most picks (as engine likelySlips)
const K = 200, CAP = 0.15, MIN_LEGS = 15; // the site's learning rule today (picks.js)
const KC = 300, TOPK = 3;                 // cost shrink weight, cards per slate and level
const clamp = p => Math.min(0.97, Math.max(0.02, p));
const PART = process.env.PART || "all", HIST = process.env.HIST_REPO || "/home/claude/pl-hist";

// Same grading as backtest/replay.js (on the field with no stat line = 0), with the engine's Anytime TD stat
function grade(l, g, rows, played) {
  if (!g || g.result === "" || g.result === undefined) return null;
  const hs = +g.home_score, as = +g.away_score;
  if (l.kind === "g") {
    if (l.t === "ml-h" || l.t === "ml-a") { const m = l.t === "ml-h" ? hs - as : as - hs; return m > 0 ? "won" : m < 0 ? "lost" : "push"; }
    if (l.t === "sp-h" || l.t === "sp-a") { const m = (l.t === "sp-h" ? hs - as : as - hs) + l.pt; return m > 0 ? "won" : m < 0 ? "lost" : "push"; }
    const tot = hs + as; if (tot === l.pt) return "push";
    return (l.t === "ov") === (tot > l.pt) ? "won" : "lost";
  }
  if (!rows) return null; // no box score for this game: don't grade its props at all
  let r = rows.find(x => norm(x.player_display_name) === norm(l.player));
  if (!r) { if (!played || !played.has(norm(l.player))) return "void"; r = {}; }
  const f = Engine.NFL_STAT[l.td ? "Anytime TD" : l.label], v = f ? f(r) : undefined;
  if (v === undefined || isNaN(v)) return "void";
  if (l.side === "under") return v < l.line ? "won" : v > l.line ? "lost" : "push";
  return v > l.line ? "won" : "lost";
}

// ---------- learning: the site's correction factors (on our p0 and on the book's own %) and each pick type's cost ----------
// list: [{rows, w: category => weight}]
function learn(list) {
  const cal = {}, cal1 = {}, cost = {}, cls = {};
  for (const { rows, w } of list) for (const x of rows) {
    const wt = w(x.cc); if (!wt) continue;
    if (x.cal) { let c = cal[x.cc] = cal[x.cc] || { n: 0, hits: 0, exp: 0 }; c.n += wt; c.hits += wt * x.won; c.exp += wt * x.p0;
      c = cal1[x.cc] = cal1[x.cc] || { n: 0, hits: 0, exp: 0 }; c.n += wt; c.hits += wt * x.won; c.exp += wt * x.imp; }
    if (x.elig) { const loss = 1 - x.won * dec(x.a); let c = cost[x.ce] = cost[x.ce] || { n: 0, loss: 0, cls: x.cls }; c.n += wt; c.loss += wt * loss;
      c = cls[x.cls] = cls[x.cls] || { n: 0, loss: 0 }; c.n += wt; c.loss += wt * loss; }
  }
  const fac = o => { const out = { byCat: {} }; for (const k in o) { const c = o[k], m = c.exp / c.n; if (c.n >= MIN_LEGS && m > 0) out.byCat[k] = { n: +c.n.toFixed(1), factor: +Math.min(1 + CAP, Math.max(1 - CAP, ((c.hits + K * m) / (c.n + K)) / m)).toFixed(3) }; } return out; };
  const prior = {}; for (const k in cls) prior[k] = cls[k].loss / cls[k].n;
  const costT = {}, costN = {}; for (const k in cost) { const c = cost[k]; costT[k] = (c.loss + KC * prior[c.cls]) / (c.n + KC); costN[k] = +c.n.toFixed(1); }
  return { calib: fac(cal), calibL1: fac(cal1), cost: costT, costN, prior };
}
// picks.js pastW: how much a 2023-25 replay pick counts next to a 2026 live pick
const NEWER = /^(Pass attempts|Completions|Interceptions thrown|Rush attempts|Sacks|Solo tackles|Tackles \+ assists|Tackle assists|Field goals|Kicking points)( under)?\|/;
const pastW = cat => /^(Receiving yards|Receptions)\|/.test(cat) || NEWER.test(cat) ? 0.1 : 0.5;

// ---------- one row per rated pick on a board, for learning (rated with no corrections: p0 and the book % don't depend on them) ----------
function legRows(E, ctx, live) {
  const out = [];
  for (const g of E.G) { if (ctx.skip && ctx.skip(g.id)) continue;
    for (const t of ["ml-a", "ml-h", "sp-a", "sp-h", "ov", "un"]) { const L = g.legs[t], leg = { kind: "g", t, pt: L.pt, a: L.a, ev: g.id };
      const res = ctx.grade(leg); if (res !== "won" && res !== "lost") continue;
      const cat = Engine.category(leg); out.push({ cc: cat, ce: cat, cls: "game", a: L.a, imp: +g.p0[t].toFixed(4), p0: +g.p0[t].toFixed(4), won: res === "won" ? 1 : 0, elig: L.a >= -400 && L.a <= 200 ? 1 : 0, cal: 1 }); } }
  for (const p of E.P) { if (ctx.skip && ctx.skip(p.ev)) continue;
    for (const r of p.rungs) { if (r.p === undefined || r.n < 6) continue;
      const two = r.under !== undefined, io = 1 / dec(r.a), iu = two ? 1 / dec(r.under) : 0;
      const sides = [{ side: "over", a: r.a, p0: r.p0, imp: two ? io / (io + iu) : io / 1.045 }];
      if (two && !p.td && r.pu0 !== undefined) sides.push({ side: "under", a: r.under, p0: r.pu0, imp: iu / (io + iu) });
      for (const sd of sides) {
        if ((sd.a < -400 || sd.a > 250) && !(p.td || sd.side === "over")) continue; // same rule as replay.js graded-legs
        const leg = { kind: "p", ev: p.ev, player: p.player, label: p.label, td: p.td, line: r.line, side: sd.side, a: sd.a };
        const res = ctx.grade(leg); if (res !== "won" && res !== "lost") continue;
        const ce = Engine.category(leg), cc = live && !p.healthy ? Engine.category(Object.assign({ flag: 1 }, leg)) : ce; // live learns flagged players apart; the replay never did
        out.push({ cc, ce, cls: p.td ? "td" : sd.side === "under" ? "under" : "over", a: sd.a, imp: +sd.imp.toFixed(4), p0: +sd.p0.toFixed(4), won: res === "won" ? 1 : 0, elig: p.healthy && sd.a >= -400 && sd.a <= 200 ? 1 : 0, cal: 1 });
      } } }
  return out;
}

// ---------- Question 2 rows: every healthy rated player pick with the three chances and the Nov 3 signs ----------
const ORIG = ["wind 15+ over (-5)", "breezy pass/rec over (-1)", "wind 15+ under (+4)", "4.5+ underdog over (-2)", "4.5+ underdog under (+2)", "rush/receptions/rush+rec under (+1.5)", "tough defense under (+1.5)", "soft defense over (+1)",
  "8-10 days rest over (+1.5)", "home over (+1)", "away outdoors over (-1.5)", "pass-heavy team pass/rec over (-2)", "star target receiving over (-1.5)", "early season / 2 or fewer games (-1)", "record 12+ pts above book (-1)"];
const ORIG_DIR = [-1, -1, 1, -1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];
function origSigns(p, side, hp, impS, c) {
  const S = [], over = side !== "under", un = !over, lab = p.label || "", pr = /Pass|Rece/.test(lab), rec = /Receiv/.test(lab), windy = !c.dome && c.wind >= 15, breezy = !c.dome && c.wind >= 10 && c.wind < 15;
  if (over && windy) S.push(0); if (over && breezy && pr) S.push(1); if (un && windy) S.push(2);
  if (c.tsp != null && c.tsp >= 4.5) S.push(over ? 3 : 4);
  if (un && /Rushing yards|Receptions|Rush \+ rec/.test(lab) && !p.td) S.push(5);
  if (p.oppF != null) { if (un && p.oppF < 0.98) S.push(6); if (over && p.oppF > 1.01) S.push(7); }
  if (over && c.rest >= 8 && c.rest <= 10) S.push(8);
  if (over && c.home === true) S.push(9);
  if (over && c.home === false && !c.dome && c.wind !== undefined) S.push(10);
  if (over && pr && p.pass3 >= 0.61) S.push(11);
  if (over && rec && p.tgt3 >= 0.2) S.push(12);
  if ((c.week && c.week <= 4) || (p.gp != null && p.gp <= 2)) S.push(13);
  if (hp !== undefined && hp !== null && (over ? hp : 1 - hp) - impS >= 0.12) S.push(14);
  return S;
}
function q2Rows(E, ctx, L, tag) {
  const out = [], raw = {}; (ctx.data.props || []).forEach(p => { raw[p.event + "|" + p.player + "|" + p.label] = p; });
  for (const p of E.P) { if (!p.healthy || (ctx.skip && ctx.skip(p.ev))) continue;
    const gm = ctx.data.games[p.ev] || {}, W = gm.weather || {}, isHome = p.team && gm.home ? gm.home === p.team : undefined, g = E.G.find(x => x.id === p.ev);
    const c = { wind: W.wind == null ? undefined : +W.wind, dome: W.roof === "dome", home: isHome, tsp: isHome === undefined ? null : g.legs[isHome ? "sp-h" : "sp-a"].pt, rest: gm.rest && p.team ? gm.rest[p.team] : null, week: gm.week };
    const rp = raw[p.ev + "|" + p.player + "|" + p.label];
    for (const r of p.rungs) { if (r.p === undefined || r.n < 6) continue;
      const two = r.under !== undefined, io = 1 / dec(r.a), iu = two ? 1 / dec(r.under) : 0, rr = rp && rp.ladder.find(x => x.line === r.line), hp = rr ? rr.p : undefined;
      const sides = [{ side: "over", a: r.a, imp: two ? io / (io + iu) : io / 1.045, pc: r.pc !== undefined ? r.pc : r.p, p: r.p }];
      if (two && !p.td && r.pu !== undefined) sides.push({ side: "under", a: r.under, imp: iu / (io + iu), pc: r.pcU !== undefined ? r.pcU : r.pu, p: r.pu });
      for (const sd of sides) { if (sd.a < -400 || sd.a > 250) continue;
        const leg = { kind: "p", ev: p.ev, player: p.player, label: p.label, td: p.td, line: r.line, side: sd.side, a: sd.a };
        const res = ctx.grade(leg); if (res !== "won" && res !== "lost") continue;
        const cat = Engine.category(leg), f1 = L.calibL1.byCat[cat];
        out.push({ s: tag.s, wk: tag.wk, ev: p.ev, cat, side: sd.side, a: sd.a, L1: +clamp(sd.imp * (f1 ? f1.factor : 1)).toFixed(4), L2: +sd.pc.toFixed(4), L3: +sd.p.toFixed(4), og: origSigns(p, sd.side, hp, sd.imp, c), won: res === "won" ? 1 : 0 });
      } } }
  return out;
}

// ---------- the cards: today's builder (B) and the challengers, top 3 per slate and payout level that share no player or game ----------
const lk = l => l.k + "|" + (l.t || "") + "|" + (l.line == null ? "" : l.line);
function cardsFor(E, ctx, L, tag, groups, chk) {
  const out = [], base = E.likelyPool();
  const agreeU = r => { const x = r.pxU || {}, f = x.fanduel, d = x.draftkings; return f === undefined || d === undefined || Math.abs(1 / dec(f) - 1 / dec(d)) < 0.04; };
  const unders = []; E.P.forEach(p => { if (!p.healthy) return; p.rungs.forEach(r => { if (r.pu === undefined || r.n < 6 || r.under === undefined || r.under < -400 || r.under > 200 || !agreeU(r)) return;
    const leg = E.underLeg(p, r); if (leg) unders.push({ leg, who: p.player, ev: p.ev, p: r.pu, a: r.under }); }); });
  const clsOf = l => l.kind === "g" ? "game" : l.td ? "td" : l.side === "under" ? "under" : "over";
  const costOf = l => { const c = L.cost[Engine.category(l)]; return c !== undefined ? c : L.prior[clsOf(l)]; };
  const q = x => Object.assign({}, x, { p: Math.min(0.97, (1 - costOf(x.leg)) / dec(x.a)) });
  const all = base.concat(unders);
  // B today's cards · C1 cost-ranked (the challenger) · C2 today's % with unders in the pool · C3 cost ranking without unders · C4 cost-ranked, one-pick cards allowed
  // B1 and C5 were added AFTER the first results (exploratory, not part of the pre-set verdict): today's % with one-pick cards allowed, without and with unders
  const POOLS = { B: [base, 2], C1: [all.map(q), 2], C2: [all, 2], C3: [base.map(q), 2], C4: [all.map(q), 1], B1: [base, 1], C5: [all, 1] };
  for (const b in POOLS) { const pm = new Map(); POOLS[b][0].forEach(x => pm.set(lk(x.leg), x.p));
    for (const G of groups) { const set = new Set(G.ids), sg = G.ids.length === 1;
      for (const [tier, target, maxK] of TIERS) { if (sg && tier === "+600") continue;
        let pool = POOLS[b][0].filter(x => set.has(x.ev));
        for (let k = 0; k < TOPK; k++) { const legs = E.bestCombo(pool, target, maxK, sg, POOLS[b][1]); if (!legs) break;
          const used = new Set(legs.map(l => l.kind === "g" ? "G|" + l.ev : l.player)); pool = pool.filter(x => !used.has(x.who));
          let lost = false, d = 1, dn = 1, said = 1, nw = 0, skip = false; const LG = [];
          for (const l of legs) { const res = ctx.grade(l); if (res === null) { skip = true; break; } if (res === "lost") lost = true; if (res === "won") { d *= dec(l.a); nw++; } dn *= dec(l.a); said *= pm.get(lk(l)); LG.push([Engine.category(l), l.a, res, l.n]); }
          if (skip || (!lost && !nw)) continue;
          out.push({ s: tag.s, wk: tag.wk, grp: G.name, multi: sg ? 0 : 1, tier, b, k, key: legs.map(lk).sort().join(","), n: legs.length, said: +said.toFixed(4), dn: +dn.toFixed(3), won: lost ? 0 : 1, ret: +(lost ? -1 : d - 1).toFixed(4), legs: LG });
        } } } }
  // sanity: our top card for B must be the card the site builds (Engine.likelySlips)
  if (chk) for (const G of groups) { const site = E.likelySlips(G.ids), nm = { "+25": "Safest Shot at +25", "+50": "Safest Shot at +50", "+100": "Best Shot at +100", "+300": "Best Shot at +300", "+600": "Best Shot at +600" };
    for (const [tier, target, maxK] of TIERS) { const s = site.find(x => x.n === nm[tier]); if (!s) continue; const mine = E.bestCombo(base.filter(x => G.ids.indexOf(x.ev) >= 0), target, maxK, G.ids.length === 1);
      chk.n++; if (!mine || mine.map(lk).sort().join() !== s.l.map(lk).sort().join()) chk.bad++; } }
  return out;
}

// ---------- 2023-25 replay boards (same build as backtest/replay.js) ----------
async function replay() {
  const sched = await getCSV(`${NFLVERSE}/schedules/games.csv`), games = {}; sched.forEach(g => { games[g.game_id] = g; });
  const hist = {}, cards = [], q2 = [], chk = { n: 0, bad: 0 }, learned = {};
  for (const season of [2023, 2024, 2025]) {
    const lines = load("lines-" + season), props = load("props-" + season) || {}, deep = load("deep-" + season);
    if (deep) for (const id in deep) { const d = deep[id], ev = props[id]; if (!d || d.error || !ev || ev.error) continue;
      for (const db of d.bookmakers || []) { let b = (ev.bookmakers = ev.bookmakers || []).find(x => x.key === db.key); if (!b) { b = { key: db.key, title: db.title, markets: [] }; ev.bookmakers.push(b); }
        const keys = new Set((db.markets || []).map(m => m.key)); b.markets = b.markets.filter(m => !keys.has(m.key)).concat(db.markets || []); } }
    const [statsNow, statsPrev, injuries] = await Promise.all([getCSV(`${NFLVERSE}/stats_player/stats_player_week_${season}.csv`), getCSV(`${NFLVERSE}/stats_player/stats_player_week_${season - 1}.csv`), getCSV(`${NFLVERSE}/injuries/injuries_${season}.csv`)]);
    const byGid = {}; statsNow.forEach(r => { (byGid[r.game_id] = byGid[r.game_id] || []).push(r); });
    const SNAPS1 = (await getCSV(`${NFLVERSE}/snap_counts/snap_counts_${season}.csv`)) || [], SNAPS0 = (await getCSV(`${NFLVERSE}/snap_counts/snap_counts_${season - 1}.csv`)) || [];
    const gday = {}; sched.forEach(g => { gday[g.game_id] = +new Date(g.gameday + "T23:59:00Z"); });
    const PLAYED = {}; SNAPS1.forEach(r => { if (+r.offense_snaps > 0 || +r.defense_snaps > 0 || +r.st_snaps > 0) (PLAYED[r.game_id] = PLAYED[r.game_id] || new Set()).add(norm(r.player)); });
    const weeks = {}, best = {};
    for (const kick in lines) for (const ev of lines[kick].events) { const d = Math.abs(new Date(ev.commence_time) - new Date(kick)); if (!best[ev.id] || d < best[ev.id].d) best[ev.id] = { d, ev }; }
    for (const id in best) { const ev = best[id].ev, a = TEAM[ev.away_team], h = TEAM[ev.home_team];
      const row = sched.find(g => +g.season === season && g.game_type !== "" && g.away_team === a && g.home_team === h); if (!row) continue;
      (weeks[row.week] = weeks[row.week] || []).push({ ev, row, props: props[ev.id] && !props[ev.id].error ? props[ev.id] : null }); }
    const boards = [], rows = [];
    for (const wk of Object.keys(weeks).map(Number).sort((a, b) => a - b)) {
      const W = weeks[wk], first = Math.min(...W.map(x => +new Date(x.ev.commence_time))), now = first - 36e5;
      const odds = { fetchedAt: new Date(now).toISOString(), lines: W.map(x => x.ev), props: W.filter(x => x.props).map(x => x.props) };
      const snapsBefore = SNAPS0.concat(SNAPS1).filter(r => gday[r.game_id] !== undefined && gday[r.game_id] < first - 6 * 36e5);
      const data = await buildData(odds, { season, asOf: first, sched, statsNow, statsPrev, injuries, hist0: {}, snaps: snapsBefore.length ? snapsBefore : null });
      const gid = ev => (data.games[ev] || {}).gid;
      const ctx = { data, grade: l => grade(l, games[gid(l.ev)], byGid[gid(l.ev)], PLAYED[gid(l.ev)]) };
      const E0 = Engine.make(odds, data, BOOK, now, Object.assign({}, Engine.OPTS.nfl, { calib: null }));
      for (const x of legRows(E0, ctx, false)) rows.push(x);
      boards.push({ wk, odds, data, now, ctx });
      process.stdout.write(`${season} W${wk} rows ${rows.length}\n`);
    }
    hist[season] = rows;
    const prior = Object.keys(hist).filter(s => +s < season);
    if (!prior.length) continue; // 2023: learning only
    const L = learn(prior.map(s => ({ rows: hist[s], w: () => 1 }))); learned[season] = { cost: L.cost, costN: L.costN, prior: L.prior, calib: L.calib.byCat };
    for (const b of boards) {
      const E = Engine.make(b.odds, b.data, BOOK, b.now, Object.assign({}, Engine.OPTS.nfl, { calib: L.calib })), tag = { s: season, wk: season + "-" + String(b.wk).padStart(2, "0") };
      const groups = [{ name: "week", ids: E.G.map(g => g.id) }].concat(E.slates().map(s => ({ name: s.k, ids: s.g.map(g => g.id) })));
      for (const c of cardsFor(E, b.ctx, L, tag, groups, chk)) cards.push(c);
      for (const r of q2Rows(E, b.ctx, L, tag)) q2.push(r);
      process.stdout.write(`${tag.wk} cards ${cards.length} picks ${q2.length}\n`);
    }
  }
  console.log("builder check (our top card = the site's card):", chk.n - chk.bad, "of", chk.n);
  save("cost-hist", hist); save("cost-replay", { cards, q2, learned, chk });
}

// ---------- 2026 live boards: each kickoff window from the last board the site saved before its first kickoff ----------
async function live() {
  const hist = read("cost-hist"), past = [].concat(hist[2023], hist[2024], hist[2025]);
  const git = a => execSync(`git -C ${HIST} ${a}`, { maxBuffer: 1 << 29 }).toString();
  const at = (c, f) => { try { return JSON.parse(git(`show ${c}:${f}`)); } catch (e) { return null; } };
  const commits = git(`log --reverse --since=2026-11-03T16:00:00Z --format="%H %ct" -- data.json`).trim().split("\n").map(l => { const [h, t] = l.split(" "); return { h, t: +t * 1000 }; });
  const [sched, stats, snaps] = await Promise.all([getCSV(`${NFLVERSE}/schedules/games.csv`), getCSV(`${NFLVERSE}/stats_player/stats_player_week_2026.csv`), getCSV(`${NFLVERSE}/snap_counts/snap_counts_2026.csv`)]);
  const games = {}, byGid = {}, PLAYED = {}; sched.forEach(g => { games[g.game_id] = g; }); stats.forEach(r => (byGid[r.game_id] = byGid[r.game_id] || []).push(r));
  snaps.forEach(r => { if (+r.offense_snaps > 0 || +r.defense_snaps > 0 || +r.st_snaps > 0) (PLAYED[r.game_id] = PLAYED[r.game_id] || new Set()).add(norm(r.player)); });
  const T0 = Date.parse("2026-11-03T10:00:00Z"), weekOf = t => Math.floor((t - T0) / 6048e5);
  // every 2026 game since Nov 3 that has a final and a box score, by kickoff window (Eastern standard time after Nov 1)
  const wins = {};
  sched.filter(g => +g.season === 2026 && g.result !== "" && byGid[g.game_id]).forEach(g => { const k = Date.parse(g.gameday + "T" + g.gametime + ":00-05:00"); if (!(k > commits[0].t)) return;
    const key = weekOf(k) + "|" + Engine.slateName(new Date(k).toISOString()); (wins[key] = wins[key] || { key, wk: weekOf(k), name: Engine.slateName(new Date(k).toISOString()), first: Infinity, gids: [] }); wins[key].first = Math.min(wins[key].first, k); wins[key].gids.push(g.game_id); });
  const W = Object.values(wins).sort((a, b) => a.first - b.first), boards = [], rowsByWk = {};
  for (const w of W) {
    const c = commits.filter(x => x.t < w.first - 6e4).pop(); if (!c) { console.log("no board before", w.key); continue; }
    const odds = at(c.h, "odds.json"), data = at(c.h, "data.json"); if (!odds || !data) { console.log("unreadable board", w.key); continue; }
    const gid = ev => (data.games[ev] || {}).gid, mine = new Set(w.gids);
    const ctx = { data, grade: l => grade(l, games[gid(l.ev)], byGid[gid(l.ev)], PLAYED[gid(l.ev)]), skip: ev => !mine.has(gid(ev)) };
    const E0 = Engine.make(odds, data, BOOK, c.t, Object.assign({}, Engine.OPTS.nfl, { calib: null }));
    const rows = legRows(E0, ctx, true); (rowsByWk[w.wk] = rowsByWk[w.wk] || []).push(...rows);
    boards.push({ w, c, odds, data, ctx, gid });
    console.log(new Date(w.first).toISOString().slice(0, 16), w.name.padEnd(22), "games", w.gids.length, "board", new Date(c.t).toISOString().slice(5, 16), "min before", Math.round((w.first - c.t) / 6e4), "rows", rows.length);
  }
  const cards = [], q2 = [], chk = { n: 0, bad: 0 }, Lw = {}, learned = {};
  for (const b of boards) { const wk = b.w.wk;
    if (!Lw[wk]) { const list = [{ rows: past, w: pastW }]; for (const k in rowsByWk) if (+k < wk) list.push({ rows: rowsByWk[k], w: () => 1 }); Lw[wk] = learn(list); learned[wk] = { cost: Lw[wk].cost, costN: Lw[wk].costN, prior: Lw[wk].prior, calib: Lw[wk].calib.byCat }; }
    const L = Lw[wk], E = Engine.make(b.odds, b.data, BOOK, b.c.t, Object.assign({}, Engine.OPTS.nfl, { calib: L.calib })), tag = { s: 2026, wk: "2026-L" + String(wk).padStart(2, "0") };
    const mine = new Set(b.w.gids), ids = E.G.filter(g => mine.has(b.gid(g.id))).map(g => g.id), groups = [{ name: b.w.name, ids }];
    // rest of the week, as the site shows it at the Sunday 1 PM board: every game from then until Tuesday morning
    if (b.w.name === "Sun 1 PM") { const rest = E.G.filter(g => { const t = +new Date(g.t); return t >= b.w.first - 6e4 && weekOf(t) === wk && games[b.gid(g.id)] && games[b.gid(g.id)].result !== ""; }).map(g => g.id); if (rest.length > ids.length) groups.push({ name: "rest of week", ids: rest }); }
    const ctxAll = { data: b.data, grade: b.ctx.grade, skip: b.ctx.skip };
    for (const c of cardsFor(E, ctxAll, L, tag, groups, chk)) cards.push(c);
    for (const r of q2Rows(E, ctxAll, L, tag)) q2.push(r);
  }
  console.log("live windows", boards.length, "cards", cards.length, "picks", q2.length, "| builder check", chk.n - chk.bad, "of", chk.n);
  save("cost-live", { cards, q2, learned, chk });
}

(async () => {
  if (PART !== "live") await replay();
  if (PART !== "replay") await live();
})();
