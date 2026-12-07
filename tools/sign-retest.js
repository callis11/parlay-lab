// Edge-sign re-test on LIVE games (Dec 7). Rebuilds every NFL game since the current model (Nov 3) from the last commit of
// data.json / odds.json / calibration.json before its kickoff, rates every prop rung with today's engine, and grades it with
// nflverse box scores (same rules as backtest/replay.js: on the field with no stat line = 0). For each sign, on and off, it
// writes the % before signs, the signs that fired, and the result, so a sign can be judged by "hit vs % without it" and by
// out-of-sample Brier, week by week.
// Run: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node tools/sign-retest.js   (~2 min)
// Writes tools/out/sign-rows.json.gz (not committed) and prints the report. REPORT_ONLY=1 re-reads the rows.
const fs = require("fs"), zlib = require("zlib"), { execSync } = require("child_process");
const Engine = require("../engine.js");
const { getCSV, norm, NFLVERSE } = require("../build-data.js");
const OUT = "tools/out/sign-rows.json.gz", SINCE = process.env.SINCE || "2026-11-03T16:00:00Z";
const git = (a) => execSync("git " + a, { maxBuffer: 1 << 28 }).toString();
const at = (c, f) => { try { return JSON.parse(git(`show ${c}:${f}`)); } catch (e) { return null; } };
// NFL weeks by Tuesday 10:00 UTC, week 10 = Nov 3-10
const weekOf = t => 10 + Math.floor((t - Date.parse("2026-11-03T10:00:00Z")) / 6048e5);

// Each sign's key, from its text (signs that are ON today) or a hypothetical test (signs that are OFF)
const KEY = [[/Wind .* overs fall/, "wind over -5"], [/little drag/, "breezy pass -1"], [/unders cash more in wind/, "wind under +4"], [/underdog: overs/, "dog over -2"],
  [/underdog: unders/, "dog under +2"], [/beat the book every replayed/, "under mkts +1.5"], [/allow less than average/, "tough D under +1.5"], [/Away, outdoors/, "away outdoors over -1.5"],
  [/passes on/, "pass-heavy over -2"], [/Star target/, "star target -1.5"], [/Early season/, "early season -1"], [/His record says/, "record above book -1"],
  [/Missed his team/, "missed last -1.5"], [/game total has gone up/, "total rose under -1.5"], [/Price drifted/, "price drifted -1.5"]];
const keyOf = t => { for (const [re, k] of KEY) if (re.test(t)) return k; return "other: " + t.slice(0, 30); };

async function build() {
  const commits = git(`log --reverse --since=${SINCE} --format="%H %ct" -- data.json`).trim().split("\n").map(l => { const [h, t] = l.split(" "); return { h, t: +t * 1000 }; });
  // last data.json commit before each event's kickoff
  const last = {}, kick = {};
  for (const c of commits) { const o = at(c.h, "odds.json"); if (!o || !o.lines) continue;
    for (const e of o.lines) { const k = +new Date(e.commence_time); kick[e.id] = k; if (k > c.t) last[e.id] = c; } }
  const byC = {}; for (const id in last) (byC[last[id].h] = byC[last[id].h] || { c: last[id], ids: new Set() }).ids.add(id);
  const [stats, snaps] = await Promise.all([getCSV(`${NFLVERSE}/stats_player/stats_player_week_2026.csv`), getCSV(`${NFLVERSE}/snap_counts/snap_counts_2026.csv`)]);
  const byGid = {}; stats.forEach(r => (byGid[r.game_id] = byGid[r.game_id] || []).push(r));
  const PLAYED = {}; snaps.forEach(r => { if (+r.offense_snaps > 0 || +r.defense_snaps > 0 || +r.st_snaps > 0) (PLAYED[r.game_id] = PLAYED[r.game_id] || new Set()).add(norm(r.player)); });
  const rows = []; let games = 0, noStats = 0;
  for (const h in byC) {
    const { c, ids } = byC[h], odds = at(h, "odds.json"), data = at(h, "data.json"), calib = at(h, "calibration.json");
    if (!odds || !data) continue;
    const E = Engine.make(odds, data, "fanduel", c.t, Object.assign({}, Engine.OPTS.nfl, { calib }));
    for (const id of ids) {
      const gm = data.games[id]; if (!gm || !gm.gid) continue;
      const box = byGid[gm.gid]; if (!box) { noStats++; continue; } games++;
      const W = gm.weather || {};
      for (const p of E.P.filter(x => x.ev === id)) {
        const isHome = p.team ? p.team === gm.home : undefined, rest = gm.rest && p.team ? gm.rest[p.team] : null;
        const mainR = p.rungs.find(r => r.under !== undefined), O = (data.props.find(x => x.event === id && x.player === p.player && x.label === p.label) || {}).open;
        let r0 = box.find(x => norm(x.player_display_name) === norm(p.player));
        if (!r0) { if (!PLAYED[gm.gid] || !PLAYED[gm.gid].has(norm(p.player))) continue; r0 = {}; }
        const v = Engine.NFL_STAT[p.td ? "Anytime TD" : p.label] ? Engine.NFL_STAT[p.td ? "Anytime TD" : p.label](r0) : undefined; if (v === undefined || isNaN(v)) continue;
        for (const r of p.rungs) {
          if (r.p === undefined || r.n < 6) continue;
          const sides = [{ side: "over", a: r.a, pc: r.pc, sg: r.sg || [], won: v > r.line ? 1 : 0, p0: r.p0 }];
          if (r.under !== undefined && !p.td && r.pcU !== undefined && v !== r.line) sides.push({ side: "under", a: r.under, pc: r.pcU, sg: r.sgU || [], won: v < r.line ? 1 : 0, p0: r.pu0 });
          for (const s of sides) {
            if (s.pc === undefined || s.a < -400 || s.a > 250) continue;
            const over = s.side === "over", hyp = [];
            if (O && mainR && !p.td) { const mv = (mainR.line - O.line) * (over ? 1 : -1);
              if (mv > 0 && !over) hyp.push("OFF moved toward under +1.5"); else if (mv > 0 && over) hyp.push("OFF moved toward over +1.5"); else if (mv < 0) hyp.push("OFF moved against -1.5"); }
            if (over && p.oppF > 1.01) hyp.push("OFF soft D over +1");
            if (over && rest >= 8 && rest <= 10) hyp.push("OFF rest 8-10 over +1.5");
            if (over && isHome === true) hyp.push("OFF home over +1");
            const tm = gm.open && gm.now && gm.open.total != null && gm.now.total != null ? gm.now.total - gm.open.total : null;
            if (over && !p.td && tm != null && tm <= -3) hyp.push("OFF total fell 3+ over -2");
            rows.push({ wk: weekOf(kick[id]), ev: id, pl: p.player, mk: p.label, td: p.td ? 1 : 0, side: s.side, line: r.line, a: s.a, pc: +s.pc.toFixed(4), p0: s.p0 == null ? null : +s.p0.toFixed(4),
              on: s.sg.map(x => [keyOf(x.t), x.pts]), hyp, won: s.won, healthy: p.healthy ? 1 : 0, tgt3: p.tgt3, tsp: isHome === undefined ? null : E.G.find(g => g.id === id).legs[isHome ? "sp-h" : "sp-a"].pt, tm });
          }
        }
      }
    }
  }
  fs.mkdirSync("tools/out", { recursive: true }); fs.writeFileSync(OUT, zlib.gzipSync(JSON.stringify(rows)));
  console.log("games graded:", games, "(no box score yet:", noStats + ")", "rows:", rows.length);
  return rows;
}

function report(rows) {
  const cap = Engine.EDGE_CAP, clamp = p => Math.max(0.02, Math.min(0.97, p));
  const shown = (x, drop, add) => { let t = 0; for (const [k, pts] of x.on) if (k !== drop) t += pts; if (add) t += add; return clamp(x.pc + Math.max(-cap, Math.min(cap, t)) / 100); };
  const weeks = [...new Set(rows.map(x => x.wk))].sort((a, b) => a - b);
  const keys = {}; rows.forEach(x => { x.on.forEach(([k]) => keys[k] = 1); x.hyp.forEach(k => keys[k] = 1); });
  console.log("weeks", weeks.join(","), "rows", rows.length, "| gap = hit minus % without this sign (pts) | dBrier = with sign minus without (x1e-3, - = sign helps)");
  for (const k of Object.keys(keys).sort()) {
    const isOff = k.startsWith("OFF"), pts = isOff ? +k.match(/([+-][\d.]+)$/)[1] : null;
    const has = x => isOff ? x.hyp.includes(k) : x.on.some(o => o[0] === k);
    const L = rows.filter(has); if (L.length < 30) continue;
    const ptsOf = x => isOff ? pts : x.on.find(o => o[0] === k)[1];
    const without = x => isOff ? shown(x) : shown(x, k), withS = x => isOff ? shown(x, null, pts) : shown(x);
    const hit = L.reduce((a, x) => a + x.won, 0) / L.length, wo = L.reduce((a, x) => a + without(x), 0) / L.length;
    const per = weeks.map(w => { const Lw = L.filter(x => x.wk === w); if (!Lw.length) return "   -   "; let d = 0; for (const x of Lw) d += (withS(x) - x.won) ** 2 - (without(x) - x.won) ** 2; return (1000 * d / rows.filter(x => x.wk === w).length).toFixed(3).padStart(7); });
    const gw = weeks.map(w => { const Lw = L.filter(x => x.wk === w); if (Lw.length < 20) return "  -  "; return (100 * (Lw.reduce((a, x) => a + x.won - without(x), 0) / Lw.length)).toFixed(1).padStart(5); });
    console.log(k.padEnd(30), "n", String(L.length).padStart(5), "pts", String(isOff ? pts : (L.reduce((a, x) => a + ptsOf(x), 0) / L.length).toFixed(1)).padStart(4),
      "hit", (100 * hit).toFixed(1), "w/o", (100 * wo).toFixed(1), "gap", (100 * (hit - wo)).toFixed(1).padStart(5), "| gap by wk", gw.join(" "), "| dBrier", per.join(" "));
  }
}

module.exports = { keyOf, report };
if (require.main === module) (async () => {
  const rows = process.env.REPORT_ONLY ? JSON.parse(zlib.gunzipSync(fs.readFileSync(OUT))) : await build();
  report(rows);
})();
