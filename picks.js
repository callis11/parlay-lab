// Records the site's auto-built parlays and grades them against final scores and box scores.
//   RECORD=true node picks.js   -> save/refresh slips that haven't kicked off yet (run after a fresh odds pull)
//   node picks.js               -> grade only
// A slip locks when its first game kicks off; the version saved at that point is the one graded.
// Prices are FanDuel's (DraftKings' for legs FanDuel doesn't post). Data: nflverse schedule (scores) and weekly player stats.

const fs = require("fs");
const Engine = require("./engine.js");

const BOOK = "fanduel";
const BOOK2 = process.env.BOOK2 === "none" ? null : "draftkings"; // fallback price for legs FanDuel doesn't post
// SPORT=nba grades the NBA page from nba/ files (ESPN box scores cached in nba/logs.json)
const SPORT = process.env.SPORT || "nfl";
const DIR = SPORT === "nfl" ? "" : SPORT + "/";
const NFLVERSE = "https://github.com/nflverse/nflverse-data/releases/download";
const now = Date.now();

const norm = s => (s || "").toLowerCase().replace(/[.'’]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
function parseCSV(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift();
  return rows.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
async function getCSV(url) {
  try { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return parseCSV(await r.text()); }
  catch (e) { console.warn("skip", url, e.message); return null; }
}
// Missing file -> default. A file that exists but won't parse (e.g. git conflict markers) stops the run instead of
// being treated as empty and overwritten: that wiped 221 NFL and 326 NBA slips on Nov 13-15, 2026.
const readJSON = (f, d) => { if (!fs.existsSync(f)) return d; const t = fs.readFileSync(f, "utf8");
  try { return JSON.parse(t); } catch (e) { throw new Error(f + " exists but is not valid JSON (" + e.message + "). Stopping so it is not overwritten; restore it from git."); } };

// ---------- closing line value ----------
// For each pick we keep the price when we first posted it (a1) and the last price before its game started (close).
// If the line moved toward our pick, the market agreed with us; beating the close over many bets is the earliest sign of a real edge.
function priceIndex(E) {
  const G = {}, P = {};
  E.G.forEach(g => { G[g.id] = g; });
  E.P.forEach(p => { P[p.ev + "|" + p.player + "|" + p.label] = p; });
  return function (l, ev) {
    if (l.kind === "g") { const g = G[ev]; const L = g && g.legs[l.t]; return L ? { a: L.a, pt: L.pt } : null; }
    const p = P[ev + "|" + l.player + "|" + l.label]; const r = p && p.rungs.find(x => x.line === l.line); if (!r) return null;
    const a = l.side === "under" ? r.under : r.a; return a === undefined ? null : { a };
  };
}
// Implied chance gained between the pick price and the close (positive = we beat the close). Moved numbers count about 3% a point (2% for totals).
function clvOf(l) {
  if (l.a1 === undefined || !l.close) return null;
  const imp = a => 1 / Engine.dec(a);
  if (l.kind === "g" && l.pt !== undefined && l.close.pt !== undefined && l.close.pt !== l.pt1) {
    const d = l.close.pt - l.pt1, tot = /ov$|un$/.test(l.t), per = tot ? 0.02 : 0.03;
    return +((/ov$/.test(l.t) ? d : -d) * per).toFixed(3);
  }
  return +(imp(l.close.a) - imp(l.a1)).toFixed(3);
}
function trackClose(legs, priceOf, evOf, both) {
  for (const l of legs) {
    if (+new Date(l.time) <= now) continue; // game started: close is final
    const c = priceOf(l, evOf(l)); if (!c) continue;
    if (both) { const d = both(evOf(l), Object.assign({}, l, { pt: c.pt !== undefined ? c.pt : l.pt }), BOOK2); if (d !== undefined) c.dk = d; } // DraftKings at the same moment, same line
    l.close = c; l.clv = clvOf(l);
  }
}

// ---------- FanDuel vs DraftKings ----------
// The same bet's price at each app (same side, same line); undefined if that app doesn't offer it.
function priceBoth(odds, data) {
  const L = {}, P = {};
  ((odds && odds.lines) || []).forEach(e => { L[e.id] = e; });
  ((data && data.props) || []).forEach(p => { P[p.event + "|" + p.player + "|" + p.label] = p; });
  return function (ev, l, book) {
    if (!book) return undefined;
    if (l.kind === "g") {
      const e = L[ev]; const b = e && (e.bookmakers || []).find(x => x.key === book); if (!b) return undefined;
      const h1 = l.t.charAt(0) === "1", t = l.t.replace(/^1/, ""), k = t.slice(0, 2) === "sp" ? "spreads" : t.slice(0, 2) === "ml" ? "h2h" : "totals";
      const m = (b.markets || []).find(x => x.key === k + (h1 ? "_h1" : "")); if (!m) return undefined;
      const name = /-a$/.test(t) ? e.away_team : /-h$/.test(t) ? e.home_team : t === "ov" ? "Over" : "Under";
      const o = m.outcomes.find(x => x.name === name && (k === "h2h" || x.point === l.pt)); return o ? o.price : undefined;
    }
    const p = P[ev + "|" + l.player + "|" + l.label]; const r = p && p.ladder.find(x => x.line === l.line); if (!r) return undefined;
    return l.side === "under" ? (r.under || {})[book] : (r.prices || {})[book];
  };
}
// $10 on a pick at a price: profit if it won, -10 if it lost
const flat = (a, won) => won ? 10 * (Engine.dec(a) - 1) : -10;
function bookSum(rows) { // rows: {fd, dk, won, mk}
  const o = { n: 0, fdMore: 0, dkMore: 0, same: 0, fd: 0, dk: 0, byMkt: {} };
  const add = (x, r) => { x.n++; const d = Engine.dec(r.fd) - Engine.dec(r.dk); if (d > 1e-9) x.fdMore++; else if (d < -1e-9) x.dkMore++; else x.same++; x.fd += flat(r.fd, r.won); x.dk += flat(r.dk, r.won); };
  for (const r of rows) { add(o, r); const m = o.byMkt[r.mk] = o.byMkt[r.mk] || { n: 0, fdMore: 0, dkMore: 0, same: 0, fd: 0, dk: 0 }; add(m, r); }
  const rd = x => { x.fd = +x.fd.toFixed(2); x.dk = +x.dk.toFixed(2); };
  rd(o); for (const k in o.byMkt) rd(o.byMkt[k]);
  return o;
}

// ---------- record ----------
function record(store) {
  const odds = readJSON(DIR + "odds.json", null), data = readJSON(DIR + "data.json", null);
  if (!odds || !data) { console.log("No odds/data to record from."); return; }
  const calib = readJSON(DIR + "calibration.json", null);
  const E = Engine.make(odds, data, BOOK, now, Object.assign({}, Engine.OPTS[SPORT], { calib }));
  const both = priceBoth(odds, data);
  const seen = {}; // groupKey -> ids made this run
  let added = 0, updated = 0;
  for (const grp of E.allParlays()) {
    for (const s of grp.slips) {
      const first = s.l.slice().sort((a, b) => new Date(a.time) - new Date(b.time))[0];
      const meta = data.games[first.ev] || {};
      if (!meta.week) continue;
      const gkey = `${meta.season}-W${meta.week}|${grp.group}`, id = `${gkey}|${s.n}`;
      (seen[gkey] = seen[gkey] || {})[id] = 1;
      const old = store.slips[id];
      const lock = Math.min(...s.l.map(l => +new Date(l.time)));
      if (old && old.lock <= now) continue; // already locked
      if (lock <= now) continue;
      const evs = {}; let sg = false; s.l.forEach(l => { if (evs[l.ev]) sg = true; evs[l.ev] = 1; });
      // first price we posted for each leg of this slip
      const firstOf = {}; if (old) old.legs.forEach(x => { if (x.a1 !== undefined) firstOf[x.n] = x; });
      store.slips[id] = {
        id, season: meta.season, week: meta.week, group: grp.group, name: s.n, desc: s.d, sg, lock, saved: now,
        legs: s.l.map(l => { const m = data.games[l.ev] || {};
          const f = firstOf[l.n];
          return { n: l.n, a: l.a, p: l.p, p0: l.p0, kind: l.kind, t: l.t, pt: l.pt, line: l.line, player: l.player, team: l.team, label: l.label, td: l.td, time: l.time, ev: l.ev, gid: m.gid, away: m.away, home: m.home,
            a1: f ? f.a1 : l.a, pt1: f ? f.pt1 : l.pt, t1: f ? f.t1 : now, dk: both(l.ev, l, BOOK2), es: l.sg ? Engine.edgeTotal(l.sg) : 0 }; }),
        status: "open"
      };
      old ? updated++ : added++;
    }
  }
  // Drop unlocked slips the current lines no longer produce (same week and group only)
  let dropped = 0;
  for (const id in store.slips) {
    const s = store.slips[id], gk = `${s.season}-W${s.week}|${s.group}`;
    if (seen[gk] && !seen[gk][id] && s.lock > now) { delete store.slips[id]; dropped++; }
  }
  // Keep following each leg's price until its own game starts (later games in a slip keep moving after the slip locks)
  const priceOf = priceIndex(E);
  for (const id in store.slips) { const s = store.slips[id]; if (["won", "lost", "push"].includes(s.status)) continue; trackClose(s.legs.filter(l => l.ev), priceOf, l => l.ev, both); }
  console.log(`Recorded: ${added} new, ${updated} refreshed, ${dropped} dropped`);
}

// ---------- game report cards ----------
// For every game: our top "pieces" (high-chance alt lines), 10 straight over/under picks on main lines,
// and (NFL) 5 anytime TD picks. Rebuilt on each refresh until kickoff, then locked and graded.
// Every other rated prop and game line goes into gradebook.json so we learn from all of them, not just slip legs.
function buildCards(cards, book) {
  const odds = readJSON(DIR + "odds.json", null), data = readJSON(DIR + "data.json", null);
  if (!odds || !data) return 0;
  const calib = readJSON(DIR + "calibration.json", null);
  const E = Engine.make(odds, data, BOOK, now, Object.assign({}, Engine.OPTS[SPORT], { calib }));
  // Fallback book: legs FanDuel doesn't post (e.g. NFL attempts, tackles, kicking) are graded at DraftKings' price
  const E2 = BOOK2 ? Engine.make(odds, data, BOOK2, now, Object.assign({}, Engine.OPTS[SPORT], { calib })) : null;
  const dec = Engine.dec, imp = a => 1 / dec(a) / 1.045;
  const both = priceBoth(odds, data), px = (ev, l) => ({ fd: both(ev, l, BOOK), dk: both(ev, l, BOOK2) });
  let made = 0;
  const legKey = l => l.player + "|" + l.label + "|" + l.line + "|" + l.side;
  // Every rated prop rung of one event from one engine, as gradebook legs. Players with an injury tag or who missed
  // their team's last game are kept (flag: 1) in their own calibration group, so we learn how they really do.
  // Unders use 1 - the over's estimate, same as before and as the backtest replay.
  function rated(Ex, ev, bk, opt) {
    const out = [];
    for (const p of Ex.P) {
      if (p.ev !== ev || (opt.only && !opt.only(p))) continue;
      for (const r of p.rungs) {
        if (r.p === undefined || (opt.minN && r.n < opt.minN)) continue;
        const base = { kind: "p", player: p.player, team: p.team, label: p.label, td: p.td, line: r.line, bk: bk === BOOK ? undefined : bk, flag: p.healthy ? undefined : 1 };
        if (!opt.range || (r.a >= -400 && r.a <= 250)) out.push(Object.assign({}, base, { side: "over", a: r.a, p0: r.p0, p: r.p }));
        if (opt.unders && r.under !== undefined && !p.td && (!opt.range || (r.under >= -400 && r.under <= 250))) out.push(Object.assign({}, base, { side: "under", a: r.under, p0: r.pu0 !== undefined ? r.pu0 : (r.p0 !== undefined ? 1 - r.p0 : undefined), p: r.pu })); // Dec 11: the under's own estimate, same as the report cards (was 1 - the over's, about 2 pts lower)
      }
    }
    return out;
  }
  // FanDuel's legs first; then DraftKings' legs for anything FanDuel doesn't price
  function withFallback(ev, have, opt) {
    if (!E2) return [];
    const seen = {}; have.forEach(l => { if (l.kind === "p") seen[legKey(l)] = 1; });
    return rated(E2, ev, BOOK2, opt).filter(l => !seen[legKey(l)]);
  }
  for (const g of E.G) {
    const meta = data.games[g.id] || {};
    if (+new Date(g.t) <= now || !meta.gid) continue; // locked once the game starts
    if (SPORT === "cfb" || SPORT === "cbb") { cards.book[g.id] = { gid: meta.gid, t: g.t, legs: ["ml-a", "ml-h", "sp-a", "sp-h", "ov", "un", "1sp-a", "1sp-h", "1ov", "1un"].filter(t => g.legs[t]).map(t => ({ kind: "g", t, pt: g.legs[t].pt, a: g.legs[t].a, p0: g.p0[t], p: g.p[t] }))
      .concat(SPORT === "cfb" ? (fd => fd.concat(withFallback(g.id, fd, { unders: true })))(rated(E, g.id, BOOK, { unders: true })) : []).map(l => Object.assign(l, px(g.id, l))) }; made++; continue; } // college basketball: game lines only
    const props = E.P.filter(p => p.ev === g.id && p.healthy);
    const all = [], overs = [], mains = [], tds = [];
    for (const p of props) for (const r of p.rungs) {
      if (r.p === undefined || r.n < 6) continue;
      const base = { kind: "p", player: p.player, team: p.team, label: p.label, td: p.td, line: r.line };
      const over = Object.assign({}, base, { side: "over", a: r.a, p: r.p, p0: r.p0, nm: ENG_NAME(p, r, "over"), es: r.sg ? Engine.edgeTotal(r.sg) : 0 });
      if (r.a >= -400 && r.a <= 250) all.push(over);
      if (p.role && /^RB/.test(p.role.dc || "") && !p.role.st && p.role.gp > 0) over.bkRB = 1; // backup running back (kept out of Pieces)
      if (p.td) tds.push(over); else overs.push(over);
      if (r.under !== undefined && !p.td) {
        const under = Object.assign({}, base, { side: "under", a: r.under, p: r.pu !== undefined ? r.pu : 1 - r.p, p0: r.pu0 !== undefined ? r.pu0 : (r.p0 !== undefined ? 1 - r.p0 : undefined), nm: ENG_NAME(p, r, "under"), es: r.sgU ? Engine.edgeTotal(r.sgU) : 0 });
        if (r.under >= -400 && r.under <= 250) all.push(under);
        mains.push({ over, under });
      }
    }
    ["ml-a", "ml-h", "sp-a", "sp-h", "ov", "un"].forEach(t => { const L = g.legs[t]; all.push({ kind: "g", t, pt: L.pt, a: L.a, p: g.p[t], p0: g.p0[t], nm: L.n }); });
    const onePer = (arr, n) => { const seen = {}, out = []; for (const x of arr) { const k = x.player + "|" + x.label; if (seen[k]) continue; seen[k] = 1; out.push(x); if (out.length === n) break; } return out; };
    const pieces = onePer(overs.filter(x => x.a >= -700 && x.a <= -110 && !x.bkRB).sort((a, b) => b.p - a.p), 20);
    const straights = onePer(mains.map(m => {
      const eo = m.over.p * dec(m.over.a) - 1, eu = m.under.p * dec(m.under.a) - 1;
      return eo >= eu ? Object.assign({ edge: eo }, m.over) : Object.assign({ edge: eu }, m.under);
    }).sort((a, b) => b.edge - a.edge), 10);
    const tdPicks = onePer(tds.sort((a, b) => b.p - a.p), 5);
    const prev = cards.cards[g.id], firstOf = {};
    if (prev) ["pieces", "straights", "tds"].forEach(k => { if (prev[k]) prev[k].legs.forEach(x => { if (x.a1 !== undefined) firstOf[x.nm] = x.a1; }); });
    const sec = legs => ({ legs: legs.map(l => ({ nm: l.nm, a1: firstOf[l.nm] !== undefined ? firstOf[l.nm] : l.a, kind: l.kind, player: l.player, team: l.team, label: l.label, td: l.td, line: l.line, side: l.side, a: l.a, dk: both(g.id, l, BOOK2), p: +(l.p || 0).toFixed(3), es: l.es || 0 })),
      bookExp: +legs.reduce((s, l) => s + imp(l.a), 0).toFixed(2), ourExp: +legs.reduce((s, l) => s + (l.p || 0), 0).toFixed(2) });
    cards.cards[g.id] = { ev: g.id, gid: meta.gid, away: g.away, home: g.home, aa: meta.away, ha: meta.home, t: g.t, season: meta.season, week: meta.week, saved: now, status: "open",
      pieces: sec(pieces), straights: sec(straights), tds: SPORT === "nfl" ? sec(tdPicks) : null };
    // the gradebook also takes injury-tagged / missed-last-game players (flagged) and DraftKings-only legs
    const flagged = rated(E, g.id, BOOK, { only: p => !p.healthy, minN: 6, range: true, unders: true });
    const fdAll = all.concat(flagged);
    const book = fdAll.concat(withFallback(g.id, fdAll, { minN: 6, range: true, unders: true }));
    cards.book[g.id] = { gid: meta.gid, t: g.t, legs: book.map(l => ({ kind: l.kind, t: l.t, pt: l.pt, player: l.player, label: l.label, td: l.td, line: l.line, side: l.side, a: l.a, p0: l.p0, p: l.p, bk: l.bk, flag: l.flag, fd: both(g.id, l, BOOK), dk: both(g.id, l, BOOK2) })) };
    made++;
  }
  return made;
}
// Display name for a prop leg, e.g. "Jake Ferguson under 3.5 receptions" or "Bucky Irving 40+ rushing yds"
function ENG_NAME(p, r, side) {
  if (p.td) return p.player + " anytime TD";
  if (side === "under") return p.player + " under " + r.line + " " + Engine.unit(p.label, r.line);
  return p.player + " " + (r.line + 0.5) + "+ " + Engine.unit(p.label, r.line + 0.5);
}

// ---------- grade ----------
function gradeLeg(l, games, stats) {
  const g = l.gid && games[l.gid];
  if (!g || g.result === "") return "pending";
  let hs = +g.home_score, as = +g.away_score;
  if (l.kind === "g" && l.t.charAt(0) === "1") { // first half
    if (g.h1_home == null || g.h1_away == null) return "void";
    hs = +g.h1_home; as = +g.h1_away; l = Object.assign({}, l, { t: l.t.slice(1) });
  }
  if (l.kind === "g") {
    if (l.t === "ml-h" || l.t === "ml-a") { const m = l.t === "ml-h" ? hs - as : as - hs; return m > 0 ? "won" : m < 0 ? "lost" : "push"; }
    if (l.t === "sp-h" || l.t === "sp-a") { const m = (l.t === "sp-h" ? hs - as : as - hs) + l.pt; return m > 0 ? "won" : m < 0 ? "lost" : "push"; }
    const tot = hs + as; if (tot === l.pt) return "push";
    return (l.t === "ov") === (tot > l.pt) ? "won" : "lost";
  }
  const rows = stats[l.gid];
  if (!rows) return "pending"; // box score not posted yet
  let r = rows.find(x => norm(x.player_display_name) === norm(l.player));
  if (!r) { // no stat row: if snap counts show he was on the field, books grade it as 0; otherwise he didn't play and the leg is void
    const pl = stats[l.gid + "|played"];
    if (SPORT !== "nba" && SPORT !== "cfb" && SPORT !== "cbb" && !pl) return "pending"; // NFL snap counts not posted yet: wait rather than void by mistake
    if (!pl || !pl[norm(l.player)]) return "void";
    r = {};
  }
  const v = l.td ? Engine.NFL_STAT["Anytime TD"](r)
    : SPORT === "nba" ? ({ "Points": r.pts, "Rebounds": r.reb, "Assists": r.ast, "Threes": r.fg3, "Pts + reb + ast": r.pts + r.reb + r.ast })[l.label]
    : (Engine.NFL_STAT[l.label] ? Engine.NFL_STAT[l.label](r) : undefined);
  if (v === undefined || isNaN(v)) return "void";
  l.actual = v;
  if (l.side === "under") return v < l.line ? "won" : v > l.line ? "lost" : "push";
  return v > l.line ? "won" : "lost";
}

(async () => {
  const store = readJSON(DIR + "picks.json", { slips: {} });
  const cards = readJSON(DIR + "cards.json", { cards: {} });
  cards.book = readJSON(DIR + "gradebook.json", {});
  const graded = readJSON(DIR + "graded-legs.json", { legs: [] });
  const finals = readJSON(DIR + "finals.json", { games: {} });
  const prices = readJSON(DIR + "pricebook.json", { legs: [] }); // [market, FanDuel price, DraftKings price, won 1/0, time] for every graded leg both apps priced // final scores + graded player stats, for grading "My bets" on the site // compact history of every graded leg: [category, raw estimate p0, won 1/0, time, fallback book or null, % shown on the site (from Nov 16)]
  if (process.env.RECORD === "true") { record(store); console.log("Report cards built:", buildCards(cards)); }

  // Open = not final yet, or final but with legs still waiting on a box score (a slip that lost early keeps grading
  // its other legs, so per-pick records and the closing-line numbers include them; Nov 9 fix: these used to stay pending forever)
  const open = Object.values(store.slips).filter(s => s.lock <= now && (!["won", "lost", "push"].includes(s.status) || (s.lock > now - 14 * 864e5 && s.legs.some(l => l.result === "pending" || l.result === undefined))));
  const openCards = Object.values(cards.cards).filter(c => c.status !== "graded" && +new Date(c.t) <= now);
  const openBook = Object.keys(cards.book).filter(id => +new Date(cards.book[id].t) <= now);
  if (open.length || openCards.length || openBook.length) {
    const games = {}, stats = {};
    if (SPORT === "cfb" || SPORT === "cbb") {
      const logs = readJSON(SPORT + "/logs.json", { games: {} });
      for (const id in logs.games) { const g = logs.games[id]; games[id] = { result: g.done ? "final" : "", home_score: g.h.score, away_score: g.a.score, h1_home: g.h.h1, h1_away: g.a.h1 }; }
      if (SPORT === "cfb") { const box = readJSON("cfb/box.json", { games: {} }); for (const id in box.games) stats[id] = box.games[id].rows; } // college player props
    } else if (SPORT === "nba") {
      const logs = readJSON("nba/logs.json", { games: {}, box: {} });
      for (const id in logs.games) { const g = logs.games[id]; games[id] = { result: g.done ? "final" : "", home_score: g.hs, away_score: g.as }; }
      for (const id in logs.box) stats[id] = logs.box[id].map(r => ({ player_display_name: r[0], pts: r[3], reb: r[4], ast: r[5], fg3: r[6] }));
    } else {
      const seasons = [...new Set(open.map(s => s.season).concat(openCards.map(c => c.season)).filter(Boolean))];
      const sched = await getCSV(`${NFLVERSE}/schedules/games.csv`);
      (sched || []).forEach(g => { games[g.game_id] = g; });
      for (const yr of seasons) {
        const rows = await getCSV(`${NFLVERSE}/stats_player/stats_player_week_${yr}.csv`);
        (rows || []).forEach(r => { (stats[r.game_id] = stats[r.game_id] || []).push(r); });
        const snaps = await getCSV(`${NFLVERSE}/snap_counts/snap_counts_${yr}.csv`); // who was on the field (a player with snaps but no stats is a 0, not a void)
        (snaps || []).forEach(r => { if (+r.offense_snaps > 0 || +r.defense_snaps > 0 || +r.st_snaps > 0) { const k = r.game_id + "|played"; (stats[k] = stats[k] || {})[norm(r.player)] = 1; } });
      }
    }
    for (const s of open) {
      s.legs.forEach(l => { l.result = gradeLeg(l, games, stats); });
      const res = s.legs.map(l => l.result);
      if (res.includes("lost")) s.status = "lost";
      else if (res.includes("pending")) s.status = "pending";
      else if (res.every(r => r === "void" || r === "push")) s.status = "push";
      else s.status = "won";
      s.dec = s.legs.filter(l => l.result === "won").reduce((d, l) => d * Engine.dec(l.a), 1);
      if (s.status !== "pending") s.graded = now;
    }
    // Report cards
    for (const c of openCards) {
      let pending = false;
      for (const k of ["pieces", "straights", "tds"]) {
        const sec = c[k]; if (!sec) continue;
        sec.legs.forEach(l => { l.gid = c.gid; l.result = gradeLeg(l, games, stats); delete l.gid; if (l.result === "pending") pending = true; });
        sec.hit = sec.legs.filter(l => l.result === "won").length; sec.graded = sec.legs.filter(l => l.result === "won" || l.result === "lost").length;
      }
      if (!pending) { c.status = "graded"; c.graded = now; } else c.status = "live";
    }
    // Every rated leg: grade, keep only the compact result for learning
    for (const id of openBook) {
      const b = cards.book[id]; let pending = false; const out = [], pb = [];
      const gm = games[b.gid];
      if (gm && gm.result !== "") { // final: keep the score (and each graded player's stat) so the site can grade anyone's bets on this game
        const f = finals.games[id] = finals.games[id] || { t: b.t, props: {} };
        f.hs = +gm.home_score; f.as = +gm.away_score;
        if (gm.h1_home != null && gm.h1_away != null) { f.h1h = +gm.h1_home; f.h1a = +gm.h1_away; }
      }
      for (const l of b.legs) {
        l.gid = b.gid; const r = gradeLeg(l, games, stats);
        if (l.kind === "p" && finals.games[id] && (r === "won" || r === "lost" || r === "push")) finals.games[id].props[l.player + "|" + l.label] = l.actual;
        if (l.kind === "p" && finals.games[id] && r === "void") finals.games[id].props[l.player + "|" + l.label] = null; // didn't play
        if (r === "pending") { pending = true; break; }
        if ((r === "won" || r === "lost") && l.fd !== undefined && l.fd !== null && l.dk !== undefined && l.dk !== null) pb.push([Engine.category(l).split("|")[0], l.fd, l.dk, r === "won" ? 1 : 0, +new Date(b.t)]);
        if ((r === "won" || r === "lost") && l.p0 !== undefined && l.p0 !== null) out.push([Engine.category(l), +l.p0.toFixed(3), r === "won" ? 1 : 0, +new Date(b.t), l.bk || null].concat(l.p != null ? [+l.p.toFixed(3)] : []));
      }
      if (!pending) { graded.legs.push(...out); prices.legs.push(...pb); delete cards.book[id]; }
    }
  }
  // Keep about a season of graded legs and 60 days of cards
  graded.legs = graded.legs.filter(x => x[3] > now - 200 * 864e5);
  for (const id in cards.cards) if (+new Date(cards.cards[id].t) < now - 60 * 864e5) delete cards.cards[id];
  const all = Object.values(store.slips);

  // ---------- learn from results ----------
  // For each kind of leg (market + price range), compare how often it hit with our raw estimate.
  // The correction is shrunk toward "no change" until there are lots of results, and capped at +/-25%.
  // Dec 11 review: K 40 -> 200 and the cap 25% -> 15%. 44 of 126 corrections were moving a % by 5%+ on a gap inside normal luck;
  // out-of-sample on live weeks 11-13 the steadier setting scored .23822 vs .23838 (better weeks 12-13, a hair worse week 11).
  const K = 200, CAP = 0.15, MIN_LEGS = 15, byCat = {}, byStrategy = {};
  // Learn from every graded leg in the gradebook; if there are none yet, use the slip legs
  const useBook = graded.legs.length > 0;
  // Only legs rated by the current model (Nov 3 change: book is the backbone, HIST_K=120). Older live legs carry the old,
  // too-optimistic estimates and would push today's corrections the wrong way (Nov 5 finding). They stay in the file.
  const MODEL_T = Date.parse("2026-11-03T16:00:00Z");
  // NBA has no replay to lean on, so its older live legs still count, at half weight (Nov 9 review: out-of-sample Brier
  // .2384 -> .2368 on 5,482 weekend props, better on all 4 days). NFL and college keep the current-model-only rule.
  const OLD_W = SPORT === "nba" ? 0.5 : 0;
  if (useBook) for (const x of graded.legs) { const w = x[3] < MODEL_T ? OLD_W : 1; if (!w) continue; const c = byCat[x[0]] = byCat[x[0]] || { n: 0, hits: 0, exp: 0 }; c.n += w; c.exp += w * x[1]; c.hits += w * x[2]; }
  // NFL: past seasons from the backtest count too, at half weight so this season's results can still move things
  const past = SPORT === "nfl" ? readJSON("backtest/graded-legs.json", { legs: [] }).legs : [];
  // Dec 2 review: receiving yards and receptions OVERS run 4-7 pts under our % live (weeks 10-12, ~2,100 legs priced -120 or
  // shorter) while 2023-25 says they're honest, and the replay's 9,000+ legs per category drowned the live ones. These two
  // over markets lean on this season: replay at 0.1 weight (out-of-sample Brier better in all 3 week splits). Everything else keeps 0.5.
  // Dec 7: the newer market types (attempts, completions, INTs, carries, sacks, tackles, kicking) got one replay season (2025,
  // backtest/raw/deep-2025). Out-of-sample on live weeks 11-14 the best weight was 0.1-0.25 overall, and 0 in the last two weeks
  // (2025 and this season disagree: e.g. INT overs ran 6 pts cold in 2025, hot live), so they get a light 0.1.
  const NEWER = /^(Pass attempts|Completions|Interceptions thrown|Rush attempts|Sacks|Solo tackles|Tackles \+ assists|Tackle assists|Field goals|Kicking points)( under)?\|/;
  const pastW = cat => /^(Receiving yards|Receptions)\|/.test(cat) || NEWER.test(cat) ? 0.1 : 0.5;
  for (const x of past) { const c = byCat[x[0]] = byCat[x[0]] || { n: 0, hits: 0, exp: 0 }, w = pastW(x[0]); c.n += w; c.exp += w * x[1]; c.hits += w * x[2]; }
  // The same slip can be saved under two groups ("Most likely to hit" and the day's own slate make the identical slip; NBA:
  // about a third of slips). Count it once in the slip-type records (Dec 2 review).
  const slipSeen = {};
  for (const s of all) {
    if (!["won", "lost", "push"].includes(s.status)) continue;
    const sk = s.name + "|" + s.lock + "|" + s.legs.map(l => l.n).sort().join(","); if (slipSeen[sk]) continue; slipSeen[sk] = 1;
    if (!useBook) for (const l of s.legs) {
      if (l.result !== "won" && l.result !== "lost") continue;
      const est = l.p0 !== undefined && l.p0 !== null ? l.p0 : l.p; if (est === undefined || est === null) continue;
      const c = byCat[Engine.category(l)] = byCat[Engine.category(l)] || { n: 0, hits: 0, exp: 0 };
      c.n++; c.exp += est; if (l.result === "won") c.hits++;
    }
    if (s.status !== "push") {
      const st = byStrategy[s.name] = byStrategy[s.name] || { n: 0, w: 0, profit: 0 };
      st.n++; if (s.status === "won") { st.w++; st.profit += 10 * (s.dec - 1); } else st.profit -= 10;
    }
  }
  for (const k in byCat) {
    const c = byCat[k], m = c.exp / c.n;
    c.rate = +(c.hits / c.n).toFixed(3); c.est = +m.toFixed(3); c.n = Math.round(c.n);
    if (c.n >= MIN_LEGS) c.factor = +Math.min(1 + CAP, Math.max(1 - CAP, ((c.hits + K * m) / (c.n + K)) / m)).toFixed(3);
  }
  for (const k in byStrategy) { const st = byStrategy[k]; st.profit = +st.profit.toFixed(2); st.roi = +(st.profit / (10 * st.n)).toFixed(3); }
  // Estimate vs reality: group every graded leg by what we predicted
  const buckets = {};
  for (const x of graded.legs) { const b = Math.min(9, Math.floor(x[1] * 10)); const k = b * 10; const o = buckets[k] = buckets[k] || { n: 0, hits: 0, est: 0 }; o.n++; o.hits += x[2]; o.est += x[1]; }
  for (const k in buckets) { const o = buckets[k]; o.rate = +(o.hits / o.n).toFixed(3); o.est = +(o.est / o.n).toFixed(3); }
  // Honest-% bands (Nov 16 review): every graded leg rated by the current model, grouped by the % the site showed in 5-pt
  // bands (90 = 90%+). The site puts "this season, picks we rated 70-75% hit X%" next to each pick's %. Uses every rated
  // leg (thousands), not just slip picks, and survives a picks.json problem.
  const bands = {};
  for (const x of graded.legs) { const p = x[5]; if (p == null || p < 0.5 || x[3] < MODEL_T) continue;
    const k = Math.min(90, Math.floor(p * 20) * 5), o = bands[k] = bands[k] || { n: 0, w: 0, est: 0 }; o.n++; o.w += x[2]; o.est += p; }
  for (const k in bands) bands[k].est = +(bands[k].est / bands[k].n).toFixed(3);
  // FanDuel vs DraftKings: every graded leg both apps priced, our own picks (slip + report-card legs, each once),
  // and our parlays at each app's prices (different-game parlays only: each app prices same-game parlays its own way)
  prices.legs = prices.legs.filter(x => x[4] > now - 200 * 864e5);
  const pickRows = [], pseen = {};
  const addPick = (key, l, fd, dk) => { if (pseen[key] || (l.result !== "won" && l.result !== "lost") || fd == null || dk == null) return; pseen[key] = 1; pickRows.push({ fd, dk, won: l.result === "won" ? 1 : 0, mk: Engine.category(Object.assign({}, l, { a: fd })).split("|")[0] }); };
  for (const s of all) for (const l of s.legs) { const c = l.close && l.close.dk !== undefined ? l.close : null; addPick(l.ev + "|" + l.n, l, c ? c.a : l.a, c ? c.dk : l.dk); }
  for (const id in cards.cards) for (const k of ["pieces", "straights", "tds"]) { const sec = cards.cards[id][k]; if (sec) sec.legs.forEach(l => addPick(id + "|" + l.nm, l, l.a, l.dk)); }
  const par = { n: 0, w: 0, fd: 0, dk: 0, fdMore: 0, dkMore: 0 };
  for (const s of all) {
    if (!["won", "lost"].includes(s.status) || s.sg) continue;
    const L = s.legs.filter(l => l.result !== "void" && l.result !== "push"); if (!L.length || L.some(l => l.dk == null)) continue;
    const fdD = L.reduce((d, l) => d * Engine.dec(l.a), 1), dkD = L.reduce((d, l) => d * Engine.dec(l.dk), 1), won = s.status === "won";
    par.n++; if (won) par.w++; par.fd += won ? 10 * (fdD - 1) : -10; par.dk += won ? 10 * (dkD - 1) : -10;
    if (fdD > dkD + 1e-9) par.fdMore++; else if (dkD > fdD + 1e-9) par.dkMore++;
  }
  par.fd = +par.fd.toFixed(2); par.dk = +par.dk.toFixed(2);
  const books = { rated: bookSum(prices.legs.map(x => ({ mk: x[0], fd: x[1], dk: x[2], won: x[3] }))), picks: bookSum(pickRows), parlays: par };
  fs.writeFileSync(DIR + "pricebook.json", JSON.stringify(prices));
  fs.writeFileSync(DIR + "calibration.json", JSON.stringify({ updated: new Date(now).toISOString(), legsGraded: graded.legs.length, byCat, byStrategy, buckets, bands, books }));
  const book = cards.book; delete cards.book;
  cards.updated = new Date(now).toISOString();
  fs.writeFileSync(DIR + "cards.json", JSON.stringify(cards));
  fs.writeFileSync(DIR + "gradebook.json", JSON.stringify(book));
  fs.writeFileSync(DIR + "graded-legs.json", JSON.stringify(graded));
  for (const id in finals.games) if (+new Date(finals.games[id].t) < now - 45 * 864e5) delete finals.games[id];
  finals.updated = new Date(now).toISOString();
  fs.writeFileSync(DIR + "finals.json", JSON.stringify(finals));
  const counts = all.reduce((c, s) => (c[s.status] = (c[s.status] || 0) + 1, c), {});
  store.updated = new Date(now).toISOString();
  fs.writeFileSync(DIR + "picks.json", JSON.stringify(store));
  console.log("picks.json:", all.length, "slips", JSON.stringify(counts));
})();
