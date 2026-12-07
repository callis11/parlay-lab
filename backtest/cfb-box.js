// College football box scores for the props replay (free, ESPN). Runs on GitHub Actions (ESPN is blocked from the Claude
// container): .github/workflows/cfb-box.yml. For every FBS game of the season that involves a team in
// backtest/raw/cfb-props-<season>, saves the box score as nflverse-style rows (cfb/props.js boxRows), so
// backtest/cfb-replay.js can rate each prop from games played before it and grade it afterwards.
//   BOX_SEASON=2025 node backtest/cfb-box.js   -> backtest/raw/cfb-box-2025.json.gz (resumable: saved games are skipped)
const fs = require("fs"), zlib = require("zlib");
const { boxRows } = require("../cfb/props.js");
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/college-football";
const YEAR = +(process.env.BOX_SEASON || 2025), file = n => "backtest/raw/" + n + ".json.gz";
const load = n => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(file(n)))); } catch (e) { return null; } };
async function get(url) {
  for (let a = 0; a < 4; a++) {
    try { const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 parlay-lab" } }); if (res.ok) return res.json(); if (res.status !== 429 && res.status < 500) throw new Error(res.status); } catch (e) { if (a === 3) throw e; }
    await new Promise(r => setTimeout(r, 1500 * (a + 1)));
  }
}
(async () => {
  const props = load("cfb-props-" + YEAR); if (!props) { console.error("no cfb-props-" + YEAR); process.exit(1); }
  const teams = new Set(); for (const id in props) { const e = props[id]; if (e.error) continue; teams.add(e.home_team); teams.add(e.away_team); }
  const out = load("cfb-box-" + YEAR) || { season: YEAR, games: {} };
  const games = {};
  const add = j => (j && j.events || []).forEach(e => { const c = e.competitions && e.competitions[0]; if (!c || !(c.status && c.status.type && c.status.type.completed)) return;
    const h = c.competitors.find(x => x.homeAway === "home"), a = c.competitors.find(x => x.homeAway === "away"); if (!h || !a) return;
    games[e.id] = { t: e.date, h: h.team.displayName, a: a.team.displayName, ha: h.team.abbreviation, aa: a.team.abbreviation, hs: +h.score, as: +a.score }; });
  for (let w = 1; w <= 16; w++) { try { add(await get(`${ESPN}/scoreboard?dates=${YEAR}&seasontype=2&week=${w}&groups=80&limit=500`)); } catch (e) { console.warn("week", w, e.message); } }
  try { add(await get(`${ESPN}/scoreboard?dates=${YEAR}&seasontype=3&week=1&groups=80&limit=500`)); } catch (e) { console.warn("bowls", e.message); }
  const need = Object.keys(games).filter(id => (teams.has(games[id].h) || teams.has(games[id].a)) && !out.games[id]);
  const unmatched = [...teams].filter(t => !Object.values(games).some(g => g.h === t || g.a === t));
  console.log(YEAR + ":", Object.keys(games).length, "FBS games,", teams.size, "prop teams (" + unmatched.length + " not found on ESPN: " + unmatched.slice(0, 10).join(", ") + "),", need.length, "box scores to get");
  let got = 0, fail = 0; const q = need.slice();
  await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) { const id = q.shift();
    try { const rows = boxRows(await get(`${ESPN}/summary?event=${id}`)); if (rows.length) { out.games[id] = Object.assign({}, games[id], { rows }); got++; } else fail++; } catch (e) { fail++; } } }));
  fs.writeFileSync(file("cfb-box-" + YEAR), zlib.gzipSync(JSON.stringify(out)));
  console.log("Saved", got, "new box scores (" + fail + " failed);", Object.keys(out.games).length, "in cfb-box-" + YEAR);
})();
