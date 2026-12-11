// Builds data.json for the site from odds.json + free nflverse data + Open-Meteo weather.
// Run after fetch-odds.js:  node build-data.js   (Node 18+, no packages needed)
// Adds: matchup history (head-to-head with spread/total results), season ATS and O/U records,
// game-time weather for outdoor stadiums, and player prop ladders with hit %, fair odds and edge.

const fs = require("fs");

const SEASON_NOW = 2026;
const LAST_N = 10;          // recent games used for player hit %
const MIN_GAMES = 4;        // need at least this many games to rate a prop
const NFLVERSE = "https://github.com/nflverse/nflverse-data/releases/download";

const TEAM = {
  "Arizona Cardinals": "ARI", "Atlanta Falcons": "ATL", "Baltimore Ravens": "BAL", "Buffalo Bills": "BUF",
  "Carolina Panthers": "CAR", "Chicago Bears": "CHI", "Cincinnati Bengals": "CIN", "Cleveland Browns": "CLE",
  "Dallas Cowboys": "DAL", "Denver Broncos": "DEN", "Detroit Lions": "DET", "Green Bay Packers": "GB",
  "Houston Texans": "HOU", "Indianapolis Colts": "IND", "Jacksonville Jaguars": "JAX", "Kansas City Chiefs": "KC",
  "Las Vegas Raiders": "LV", "Los Angeles Chargers": "LAC", "Los Angeles Rams": "LA", "Miami Dolphins": "MIA",
  "Minnesota Vikings": "MIN", "New England Patriots": "NE", "New Orleans Saints": "NO", "New York Giants": "NYG",
  "New York Jets": "NYJ", "Philadelphia Eagles": "PHI", "Pittsburgh Steelers": "PIT", "San Francisco 49ers": "SF",
  "Seattle Seahawks": "SEA", "Tampa Bay Buccaneers": "TB", "Tennessee Titans": "TEN", "Washington Commanders": "WAS"
};
// Home stadium coordinates (approximate) for weather lookups
const STADIUM = {
  ARI: [33.528, -112.263], ATL: [33.755, -84.401], BAL: [39.278, -76.623], BUF: [42.774, -78.787],
  CAR: [35.226, -80.853], CHI: [41.862, -87.617], CIN: [39.095, -84.516], CLE: [41.506, -81.700],
  DAL: [32.748, -97.093], DEN: [39.744, -105.020], DET: [42.340, -83.046], GB: [44.501, -88.062],
  HOU: [29.685, -95.411], IND: [39.760, -86.164], JAX: [30.324, -81.637], KC: [39.049, -94.484],
  LV: [36.091, -115.184], LAC: [33.953, -118.339], LA: [33.953, -118.339], MIA: [25.958, -80.239],
  MIN: [44.974, -93.258], NE: [42.091, -71.264], NO: [29.951, -90.081], NYG: [40.813, -74.074],
  NYJ: [40.813, -74.074], PHI: [39.901, -75.168], PIT: [40.447, -80.016], SF: [37.403, -121.970],
  SEA: [47.595, -122.332], TB: [27.976, -82.503], TEN: [36.166, -86.771], WAS: [38.908, -76.865]
};
const MARKETS = {
  player_pass_yds: { label: "Passing yards", stat: r => +r.passing_yards },
  player_pass_yds_alternate: { label: "Passing yards", stat: r => +r.passing_yards },
  player_rush_yds: { label: "Rushing yards", stat: r => +r.rushing_yards },
  player_rush_yds_alternate: { label: "Rushing yards", stat: r => +r.rushing_yards },
  player_reception_yds: { label: "Receiving yards", stat: r => +r.receiving_yards },
  player_reception_yds_alternate: { label: "Receiving yards", stat: r => +r.receiving_yards },
  player_anytime_td: { label: "Anytime TD", stat: r => (+r.rushing_tds || 0) + (+r.receiving_tds || 0) + (+r.special_teams_tds || 0) + (+r.def_tds || 0) + (+r.fumble_recovery_tds || 0), td: true },
  player_receptions: { label: "Receptions", stat: r => +r.receptions },
  player_receptions_alternate: { label: "Receptions", stat: r => +r.receptions },
  player_pass_tds: { label: "Passing TDs", stat: r => +r.passing_tds },
  player_rush_reception_yds: { label: "Rush + rec yards", stat: r => (+r.rushing_yards || 0) + (+r.receiving_yards || 0) }
};
// More market types (fetch-odds.js DEEP_MARKETS). Stats come from the shared definitions in engine.js.
const S = require("./engine.js").NFL_STAT;
[["player_pass_attempts", "Pass attempts"], ["player_pass_completions", "Completions"], ["player_pass_interceptions", "Interceptions thrown"], ["player_rush_attempts", "Rush attempts"],
 ["player_rush_tds", "Rushing TDs"], ["player_reception_tds", "Receiving TDs"], ["player_rush_reception_tds", "Rush + rec TDs"], ["player_pass_rush_reception_yds", "Pass + rush + rec yards"],
 ["player_sacks", "Sacks"], ["player_solo_tackles", "Solo tackles"], ["player_tackles_assists", "Tackles + assists"], ["player_assists", "Tackle assists"],
 ["player_defensive_interceptions", "Def interceptions"], ["player_field_goals", "Field goals"], ["player_kicking_points", "Kicking points"]]
  .forEach(([k, label]) => { MARKETS[k] = { label, stat: S[label] }; });
// Low-count stats (0, 1, 2...) use a Poisson fit instead of a bell curve
const COUNT = new Set(["Interceptions thrown", "Rushing TDs", "Receiving TDs", "Rush + rec TDs", "Sacks", "Def interceptions", "Field goals"]);
// Which defensive stat each market is adjusted by, and how much spread to assume at minimum
const CAT = { "Passing yards": "pass", "Rushing yards": "rush", "Receiving yards": "rec", "Receptions": "recs", "Passing TDs": "ptd", "Rush + rec yards": "rr" };
const CAT_STAT = { pass: r => +r.passing_yards, rush: r => +r.rushing_yards, rec: r => +r.receiving_yards, recs: r => +r.receptions, ptd: r => +r.passing_tds, rr: r => (+r.rushing_yards || 0) + (+r.receiving_yards || 0) };
const SD_FLOOR = { "Receptions": m => 0.25 * m + 0.8, "Passing TDs": m => 0.35 * m + 0.4, "Pass attempts": m => 0.15 * m + 3, "Completions": m => 0.18 * m + 2.5, "Rush attempts": m => 0.25 * m + 2,
  "Solo tackles": m => 0.3 * m + 1, "Tackles + assists": m => 0.3 * m + 1.5, "Tackle assists": m => 0.4 * m + 1, "Kicking points": m => 0.3 * m + 2 };
const WIND_HIT = { "Passing yards": 0.93, "Receiving yards": 0.93, "Receptions": 0.95, "Passing TDs": 0.93, "Rush + rec yards": 0.97 };

// ---------- helpers ----------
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
async function getText(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(res.status + " " + url);
  return res.text();
}
async function getCSV(url) { try { return parseCSV(await getText(url)); } catch (e) { console.warn("skip:", e.message); return []; } }
const norm = s => (s || "").toLowerCase().replace(/[.'’]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
const toDec = a => a > 0 ? 1 + a / 100 : 1 + 100 / -a;
const toAm = p => { if (p <= 0 || p >= 1) return null; return p >= 0.5 ? Math.round(-100 * p / (1 - p)) : Math.round(100 * (1 - p) / p); };
function normCdf(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }

// Probability the stat goes over the line: half empirical hit rate (smoothed), half normal fit
// vals are already adjusted for opponent and weather; raw is used only for the displayed hit count
function overProb(vals, line, label, raw) {
  const n = vals.length, hits = (raw || vals).filter(v => v > line).length, adjHits = vals.filter(v => v > line).length;
  const emp = (adjHits + 1) / (n + 2);
  const mean = vals.reduce((a, b) => a + b, 0) / n;
  const floor = (SD_FLOOR[label] || (m => 0.25 * m + 5))(mean);
  const sd = Math.max(Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(n - 1, 1)), floor);
  let fit = 1 - normCdf((line - mean) / sd);
  if (COUNT.has(label)) { const lam = Math.max(0.05, mean), k = Math.floor(line); let c = 0, t = Math.exp(-lam); for (let i = 0; i <= k; i++) { c += t; t *= lam / (i + 1); } fit = 1 - c; }
  return { p: 0.5 * emp + 0.5 * fit, hits, n, mean };
}

// Builds the site's data from odds + nflverse. ctx.asOf (ms) makes it point-in-time for the backtest:
// only games played before asOf count, and weather comes from the schedule instead of a forecast.
async function buildData(odds, ctx) {
  const SEASON = ctx.season, asOf = ctx.asOf || null;
  let { sched, statsNow, statsPrev, injuries } = ctx;
  if (asOf) {
    const day = {}; sched.forEach(g => { day[g.game_id] = +new Date(g.gameday + "T23:59:00Z"); });
    const before = r => day[r.game_id] !== undefined && day[r.game_id] < asOf - 6 * 36e5;
    statsNow = statsNow.filter(before); statsPrev = statsPrev.filter(before);
    sched = sched.map(g => +new Date(g.gameday + "T23:59:00Z") < asOf - 6 * 36e5 ? g : Object.assign({}, g, { result: "" }));
  }

  // ---------- team history ----------
  const done = sched.filter(g => g.result !== "" && g.game_type);
  function gameResult(g) {
    const res = +g.result, spr = g.spread_line === "" ? null : +g.spread_line, tot = g.total_line === "" ? null : +g.total_line;
    let cover = null, ou = null;
    if (spr !== null) cover = res > spr ? g.home_team : res < spr ? g.away_team : "PUSH";
    if (tot !== null) ou = +g.total > tot ? "O" : +g.total < tot ? "U" : "P";
    return { season: +g.season, week: g.week, away: g.away_team, home: g.home_team, as: +g.away_score, hs: +g.home_score, spread: spr, total: tot, cover, ou, temp: g.temp === "" ? null : +g.temp, wind: g.wind === "" ? null : +g.wind };
  }
  function teamRecord(t) {
    const r = { ats: [0, 0, 0], ou: [0, 0, 0], pf: 0, pa: 0, g: 0 };
    done.filter(g => +g.season === SEASON && g.game_type === "REG" && (g.home_team === t || g.away_team === t)).forEach(g => {
      const x = gameResult(g); const home = x.home === t;
      r.g++; r.pf += home ? x.hs : x.as; r.pa += home ? x.as : x.hs;
      if (x.cover) r.ats[x.cover === "PUSH" ? 2 : x.cover === t ? 0 : 1]++;
      if (x.ou) r.ou[x.ou === "O" ? 0 : x.ou === "U" ? 1 : 2]++;
    });
    return { ats: r.ats, ou: r.ou, ppg: r.g ? +(r.pf / r.g).toFixed(1) : null, papg: r.g ? +(r.pa / r.g).toFixed(1) : null, games: r.g };
  }

  // ---------- weather ----------
  const RETRACTABLE = { ATL: 1, IND: 1, HOU: 1, ARI: 1, DAL: 1 }; // home stadiums with a roof that opens
  async function weather(home, iso, roof, neutral, row) {
    if (neutral) return { note: "Neutral site" };
    if (asOf) return roof === "dome" || roof === "closed" ? { roof: "dome" } : row && row.wind !== "" ? { roof: roof || "outdoors", temp: row.temp === "" ? null : +row.temp, wind: +row.wind } : { roof };
    if (roof === "dome" || roof === "closed") return { roof: "dome" };
    // Retractable roofs (Nov 16 review): nflverse leaves roof blank until after the game, so these were treated as outdoors and
    // got wind and "away, outdoors" signs inside closed stadiums (weeks 9-10: 625 legs with those signs hit 5 pts above our %
    // before the signs, 7 after). They are closed ~85% of the time (2023-26 nflverse), so treat them as closed unless the
    // schedule says "open". The replay already used the real roof, so this makes live match it.
    if (RETRACTABLE[home] && roof !== "open" && roof !== "outdoors") return { roof: "dome", note: "Retractable roof (usually closed)" };
    const c = STADIUM[home]; if (!c) return null;
    const hoursOut = (new Date(iso) - Date.now()) / 36e5;
    if (hoursOut > 15 * 24 || hoursOut < -6) return { roof };
    // Dec 2 review: whole runs sometimes got no forecast (week 12: KC@BUF, NO@CIN, TEN@JAX, NYJ@MIA went into kickoff with no
    // wind, so wind signs and notes never fired). Try twice, then keep the last good forecast for this game from data.json.
    const day = iso.slice(0, 10);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${c[0]}&longitude=${c[1]}&hourly=temperature_2m,wind_speed_10m,precipitation_probability&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=UTC&start_date=${day}&end_date=${new Date(new Date(iso).getTime() + 864e5).toISOString().slice(0, 10)}`;
    let err = null;
    for (let tryN = 0; tryN < 2; tryN++) {
      try {
        if (tryN) await new Promise(r => setTimeout(r, 2000));
        const w = JSON.parse(await getText(url)).hourly;
        const hr = iso.slice(0, 13) + ":00"; let i = w.time.indexOf(hr); if (i < 0) i = 0;
        if (w.wind_speed_10m[i] == null) throw new Error("no wind in forecast");
        return { roof: roof || "outdoors", temp: Math.round(w.temperature_2m[i]), wind: Math.round(w.wind_speed_10m[i]), rain: w.precipitation_probability[i] };
      } catch (e) { err = e; }
    }
    const prev = row && ctx.prevWx && ctx.prevWx[row.game_id];
    if (prev && prev.wind != null) { console.warn("weather skip", home, err && err.message, "- kept the last forecast"); return Object.assign({}, prev, { note: "Forecast from an earlier update" }); }
    console.warn("weather skip", home, err && err.message); return { roof };
  }

  // ---------- players ----------
  const byPlayer = {};
  [...statsPrev, ...statsNow].filter(r => r.season_type === "REG").forEach(r => {
    const k = norm(r.player_display_name); (byPlayer[k] = byPlayer[k] || []).push(r);
  });
  // RBs, WRs and TEs who were on the field for offense but have no stat line (no carry, no target) never made it into the data above, so a
  // backup's history looked like "caught a pass every time he touched the ball". Add those games back as zeros (live builds only).
  if (ctx.snaps) {
    const have = new Set(); [...statsPrev, ...statsNow].forEach(r => { if (r.season_type === "REG") have.add(norm(r.player_display_name) + "|" + r.game_id); });
    const tmpl = statsNow.find(r => r.season_type === "REG") || statsPrev.find(r => r.season_type === "REG"); let added = 0;
    if (tmpl) ctx.snaps.forEach(r => {
      if (r.game_type !== "REG" || !/^(RB|FB|WR|TE)$/.test(r.position) || !(+r.offense_snaps > 0)) return;
      const k = norm(r.player); if (have.has(k + "|" + r.game_id) || !byPlayer[k]) return; // only players we already track by name
      const z = {}; for (const f in tmpl) z[f] = "0";
      Object.assign(z, { player_display_name: r.player, player_name: r.player, position: r.position, team: r.team, recent_team: r.team, season: r.season, week: r.week, season_type: "REG", opponent_team: r.opponent, game_id: r.game_id, noStat: true });
      byPlayer[k].push(z); have.add(k + "|" + r.game_id); added++;
    });
    if (!asOf) console.log("RB games with snaps but no stat line added as zeros:", added);
  }
  for (const k in byPlayer) byPlayer[k].sort((a, b) => (+a.season - +b.season) || (+a.week - +b.week));
  // Every regular-season game since 2023 (ctx.statsOld adds the older seasons), for "hit this exact line in X of Y games"
  const longRun = {};
  [...(ctx.statsOld || []), ...statsPrev, ...statsNow].filter(r => r.season_type === "REG").forEach(r => { const k = norm(r.player_display_name); (longRun[k] = longRun[k] || []).push(r); });
  // Favor this season: use up to the last 10 games this season, topping up from last season only if fewer than 6
  function history(name) {
    const all = byPlayer[norm(name)] || [];
    const cur = all.filter(r => +r.season === SEASON), prev = all.filter(r => +r.season === SEASON - 1);
    return cur.length >= 6 ? cur.slice(-LAST_N) : prev.slice(-(LAST_N - cur.length)).concat(cur);
  }
  // Each team's most recent game this season, to spot players who missed it
  const teamLast = {};
  statsNow.filter(r => r.season_type === "REG").forEach(r => { if (!teamLast[r.team] || +r.week > teamLast[r.team].week) teamLast[r.team] = { week: +r.week, gid: r.game_id }; });

  // ---------- opponent defense: how much each team allows vs league average ----------
  const allowed = {}; // cat -> team -> {gid: total}
  statsNow.filter(r => r.season_type === "REG").forEach(r => {
    for (const c in CAT_STAT) { const t = ((allowed[c] = allowed[c] || {})[r.opponent_team] = allowed[c][r.opponent_team] || {}); t[r.game_id] = (t[r.game_id] || 0) + (CAT_STAT[c](r) || 0); }
  });
  const defFactor = {}; // cat -> team -> factor
  for (const c in allowed) {
    const avg = {}; for (const t in allowed[c]) { const v = Object.values(allowed[c][t]); avg[t] = v.reduce((a, b) => a + b, 0) / v.length; }
    const lg = Object.values(avg).reduce((a, b) => a + b, 0) / Math.max(Object.keys(avg).length, 1);
    defFactor[c] = {}; for (const t in avg) defFactor[c][t] = Math.min(1.15, Math.max(0.85, 1 + 0.5 * (avg[t] / lg - 1)));
  }

  // ---------- injury report (latest status for the game's week) ----------
  const inj = {};
  injuries.forEach(r => {
    const k = norm(r.full_name) + "|" + r.week;
    const dnp = /did not participate/i.test(r.practice_status), lim = /limited/i.test(r.practice_status);
    inj[k] = r.report_status || (dnp ? "Did not practice" : lim ? "Limited practice" : "");
  });

  // ---------- line movement: remember the first line we saw for each game ----------
  let hist0 = ctx.hist0 || {};
  function snap(ev) {
    const b = (ev.bookmakers || []).find(x => x.key === "fanduel") || (ev.bookmakers || [])[0]; if (!b) return null;
    const m = k => (b.markets || []).find(x => x.key === k), o = (mk, n) => mk && mk.outcomes.find(x => x.name === n);
    const sp = o(m("spreads"), ev.home_team), tt = o(m("totals"), "Over"), mh = o(m("h2h"), ev.home_team), ma = o(m("h2h"), ev.away_team);
    return { at: odds.fetchedAt, spread: sp ? sp.point : null, total: tt ? tt.point : null, mlH: mh ? mh.price : null, mlA: ma ? ma.price : null };
  }

  // ---------- edge signs (see HANDOFF "Signal study"): team pass rate over its last 3 games, days since each team's last game ----------
  const teamPass = {}; { const tg = {};
    statsNow.filter(r => r.season_type === "REG").forEach(r => { const t = (tg[r.team] = tg[r.team] || {})[r.game_id] = tg[r.team][r.game_id] || { w: +r.week, att: 0, car: 0 }; t.att += +r.attempts || 0; t.car += +r.carries || 0; });
    for (const t in tg) { const L = Object.values(tg[t]).sort((a, b) => a.w - b.w).slice(-3), att = L.reduce((a, b) => a + b.att, 0), car = L.reduce((a, b) => a + b.car, 0); if (att + car) teamPass[t] = +(att / (att + car)).toFixed(3); } }
  function restDays(team, iso) { const t = +new Date(iso), prev = sched.filter(g => +g.season === SEASON && g.game_type === "REG" && (g.home_team === team || g.away_team === team) && +new Date(g.gameday + "T17:00:00Z") < t - 12 * 36e5)
    .map(g => +new Date(g.gameday + "T17:00:00Z")).sort((a, b) => b - a)[0]; return prev ? Math.round((t - prev) / 864e5) : null; }

  // ---------- games ----------
  const games = {}; const props = [];
  for (const ev of odds.lines || []) {
    const away = TEAM[ev.away_team], home = TEAM[ev.home_team]; if (!away || !home) continue;
    const t = new Date(ev.commence_time);
    const row = sched.find(g => +g.season === SEASON && g.away_team === away && g.home_team === home && Math.abs(new Date(g.gameday + "T12:00:00Z") - t) < 2.5 * 864e5);
    const h2h = done.filter(g => (g.home_team === home && g.away_team === away) || (g.home_team === away && g.away_team === home))
      .sort((a, b) => (+b.season - +a.season) || (+b.week - +a.week)).slice(0, 6).map(gameResult);
    games[ev.id] = {
      away, home, h2h, gid: row ? row.game_id : null, season: SEASON, week: row ? +row.week : null,
      rec: { [away]: teamRecord(away), [home]: teamRecord(home) },
      div: row ? row.div_game === "1" : false,
      weather: await weather(home, ev.commence_time, row ? row.roof : null, row ? row.location === "Neutral" : false, row),
      stadium: row ? row.stadium : null,
      rest: { [away]: restDays(away, ev.commence_time), [home]: restDays(home, ev.commence_time) }
    };
    const now = snap(ev);
    if (now) { if (!hist0[ev.id]) hist0[ev.id] = { open: now, t: ev.commence_time }; games[ev.id].open = hist0[ev.id].open; games[ev.id].now = now; }
  }

  // ---------- props ----------
  for (const ev of odds.props || []) {
    const G = games[ev.id] || {};
    const windy = G.weather && G.weather.wind >= 15;
    const lines = {}; // player|label -> {player, label, td, rows:{line: {book: price}}}
    for (const bk of ev.bookmakers || []) for (const m of bk.markets || []) {
      const M = MARKETS[m.key]; if (!M) continue;
      for (const o of m.outcomes) {
        const isUnder = !M.td && o.name === "Under";
        if (!isUnder && (M.td ? o.name !== "Yes" : o.name !== "Over")) continue;
        const key = o.description + "|" + M.label, line = M.td ? 0.5 : o.point;
        const L = lines[key] = lines[key] || { player: o.description, label: M.label, td: !!M.td, stat: M.stat, rows: {}, un: {} };
        if (isUnder) { (L.un[line] = L.un[line] || {})[bk.key] = o.price; continue; } // main lines also have an Under price
        (L.rows[line] = L.rows[line] || {})[bk.key] = o.price;
        if (o.link) ((L.lk = L.lk || {})[line] = L.lk[line] || {})[bk.key] = o.link; // each book's add-to-bet-slip link
      }
    }
    for (const L of Object.values(lines)) {
      const hist = history(L.player);
      const raw = hist.map(L.stat);
      const team = hist.length ? hist[hist.length - 1].team : null;
      const opp = team && G.home ? (team === G.home ? G.away : team === G.away ? G.home : null) : null;
      const cat = CAT[L.label];
      const oppF = opp && cat && defFactor[cat] && defFactor[cat][opp] ? +defFactor[cat][opp].toFixed(3) : 1;
      const windF = windy ? (WIND_HIT[L.label] || 1) : 1;
      const vals = raw.map(v => v * oppF * windF);
      const injury = inj[norm(L.player) + "|" + G.week] || "";
      const last = hist[hist.length - 1];
      const missedLast = !!(team && teamLast[team] && (!last || +last.season !== SEASON || last.game_id !== teamLast[team].gid));
      // Opening number: the first main line (and FanDuel price) we saw for this player + stat this week, kept in history.json
      let open = null; { const mainL = L.td ? 0.5 : Object.keys(L.rows).map(Number).find(x => L.un[x] !== undefined);
        if (mainL !== undefined && L.rows[mainL]) { const H = hist0[ev.id] = hist0[ev.id] || { t: ev.commence_time }; H.props = H.props || {}; const k = L.player + "|" + L.label;
          const bk = L.rows[mainL].fanduel !== undefined ? "fanduel" : Object.keys(L.rows[mainL])[0];
          if (!H.props[k] && bk) H.props[k] = { line: mainL, a: L.rows[mainL][bk], u: L.un[mainL] ? L.un[mainL][bk] : undefined, bk, at: odds.fetchedAt };
          open = H.props[k] || null; } }
      const ladder = Object.keys(L.rows).map(Number).sort((a, b) => a - b).map(line => {
        const out = { line, prices: L.rows[line] };
        if (L.un[line]) out.under = L.un[line];
        if (L.lk && L.lk[line]) out.links = L.lk[line];
        if (vals.length >= MIN_GAMES) {
          const r = L.td ? { p: (raw.filter(v => v > 0).length + 1) / (raw.length + 2), hits: raw.filter(v => v > 0).length, n: raw.length } : overProb(vals, line, L.label, raw);
          out.p = +r.p.toFixed(3); out.hits = r.hits; out.n = r.n; out.fair = toAm(r.p);
          if (ctx.statsOld) { const all = (longRun[norm(L.player)] || []).map(L.stat); out.since = [all.filter(v => L.td ? v > 0 : v > line).length, all.length];
            if (opp) { const vg = (longRun[norm(L.player)] || []).filter(z => z.opponent_team === opp).map(L.stat); if (vg.length) out.vs = [vg.filter(v => L.td ? v > 0 : v > line).length, vg.length]; } }
        }
        return out;
      });
      const curN = (byPlayer[norm(L.player)] || []).filter(r => +r.season === SEASON).length;
      const tg3 = hist.slice(-3).map(r => +r.target_share).filter(x => !isNaN(x)), tgt3 = tg3.length ? +(tg3.reduce((a, b) => a + b, 0) / tg3.length).toFixed(3) : null;
      props.push({
        event: ev.id, player: L.player, team, opp, oppF, windF, injury, missedLast, label: L.label, td: L.td, ladder, gp: curN, tgt3, pass3: teamPass[team] || null, open,
        recent: raw.slice(-5), avg: raw.length ? +(raw.reduce((a, b) => a + b, 0) / raw.length).toFixed(1) : null
      });
    }
  }

  return { games, props, hist0 };
}

async function main() {
  const odds = JSON.parse(fs.readFileSync("odds.json", "utf8"));
  const SEASON = SEASON_NOW;
  const [sched, statsNow, statsPrev, injuries] = await Promise.all([
    getCSV(`${NFLVERSE}/schedules/games.csv`),
    getCSV(`${NFLVERSE}/stats_player/stats_player_week_${SEASON}.csv`),
    getCSV(`${NFLVERSE}/stats_player/stats_player_week_${SEASON - 1}.csv`),
    getCSV(`${NFLVERSE}/injuries/injuries_${SEASON}.csv`)
  ]);
  let snaps = []; try { snaps = [...await getCSV(`${NFLVERSE}/snap_counts/snap_counts_${SEASON - 1}.csv`), ...await getCSV(`${NFLVERSE}/snap_counts/snap_counts_${SEASON}.csv`)]; } catch (e) { console.warn("snap zero-fill skipped:", e.message); }
  const statsOld = [];
  for (let y = 2023; y < SEASON - 1; y++) statsOld.push(...await getCSV(`${NFLVERSE}/stats_player/stats_player_week_${y}.csv`));
  console.log("injury rows:", injuries.length);
  console.log("schedule rows:", sched.length, "player rows:", statsNow.length, statsPrev.length);
  // history.json keeps each game's opening line; a file that exists but won't parse stops the run instead of starting empty
  let hist0 = {}; if (fs.existsSync("history.json")) { try { hist0 = JSON.parse(fs.readFileSync("history.json", "utf8")); } catch (e) { throw new Error("history.json exists but is not valid JSON (" + e.message + "). Stopping so it is not overwritten; restore it from git."); } }
  // last good forecast per game (by nflverse game id), used when Open-Meteo doesn't answer this run
  const prevWx = {}; try { const d0 = JSON.parse(fs.readFileSync("data.json", "utf8")); for (const id in d0.games) { const g = d0.games[id]; if (g.gid && g.weather && g.weather.wind != null) prevWx[g.gid] = Object.assign({}, g.weather, { note: undefined }); } } catch (e) { /* first run or unreadable: no fallback */ }
  const { games, props } = await buildData(odds, { season: SEASON, sched, statsNow, statsPrev, injuries, hist0, statsOld, snaps: snaps.length ? snaps : null, prevWx });
  // Keep history only for games from the last 3 weeks
  for (const id in hist0) if (new Date(hist0[id].t) < Date.now() - 21 * 864e5) delete hist0[id];
  fs.writeFileSync("history.json", JSON.stringify(hist0));
  // Team history (this season + last season, splits, last 5, meetings), same shape as the other sports
  const rows = sched.filter(g => g.result !== "" && (+g.season === SEASON || +g.season === SEASON - 1)).map(g => ({ d: g.gameday, cur: +g.season === SEASON, h: g.home_team, a: g.away_team,
    hs: +g.home_score, as: +g.away_score, sp: g.spread_line === "" ? null : -g.spread_line, tot: g.total_line === "" ? null : +g.total_line }));
  const gl = Object.values(games), th = require("./teamhist.js").build(rows, gl.flatMap(g => [g.away, g.home]), gl.map(g => [g.away, g.home]), { curLabel: String(SEASON), prevLabel: String(SEASON - 1) });
  // Player roles (depth chart + snap share + 50%+-snap games this year and career), attached to each prop
  try { const R = await require("./roles.js").build(NFLVERSE, SEASON, norm, getText); fs.writeFileSync("roles.json", JSON.stringify(R));
    for (const p of props) { const r = R.p[norm(p.player)]; if (r && (!p.team || !r.team || r.team === p.team || r.dteam === p.team)) p.role = Object.assign({ wk: R.snapsWeek }, r); } }
  catch (e) { console.warn("roles skipped:", e.message); }
  // Backup RBs: even with no-stat games counted, 1+ catch picks hit less than the percentage says (replay of 2019-25, ~3,600 games:
  // said 65-85% hit 55-77%). Pull those percentages down to what actually happened. Starters and other stats are untouched.
  const BK = [[0.5, 0.45], [0.55, 0.50], [0.65, 0.55], [0.75, 0.64], [0.85, 0.77], [0.93, 0.88], [1, 0.92]];
  const bkAdj = p => { if (p <= BK[0][0]) return p; for (let i = 1; i < BK.length; i++) if (p <= BK[i][0]) { const [x0, y0] = BK[i - 1], [x1, y1] = BK[i]; return y0 + (y1 - y0) * (p - x0) / (x1 - x0); } return BK[BK.length - 1][1]; };
  let adjN = 0;
  for (const p of props) { const R = p.role; if (!R || !/^RB/.test(R.dc || "") || R.st || p.label !== "Receptions" || p.td) continue;
    for (const l of p.ladder) if (l.line === 0.5 && l.p !== undefined && l.p > 0.5) { l.praw = l.p; l.p = +bkAdj(l.p).toFixed(3); l.fair = toAm(l.p); adjN++; } }
  console.log("backup RB 1+ catch percentages adjusted:", adjN);
  fs.writeFileSync("data.json", JSON.stringify({ builtAt: new Date().toISOString(), oddsAt: odds.fetchedAt, games, props, th }));
  const rated = props.filter(p => p.ladder.some(l => l.p !== undefined)).length;
  console.log("Saved data.json:", Object.keys(games).length, "games,", props.length, "props (", rated, "rated)");
}
module.exports = { buildData, getCSV, norm, TEAM, NFLVERSE, overProb, MARKETS };
if (require.main === module) main();
