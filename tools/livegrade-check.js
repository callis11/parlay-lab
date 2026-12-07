// Live grading check (Dec 7): serve the repo (python3 -m http.server 8765), then node tools/livegrade-check.js
// Picks the latest open NFL report card (cards.json), fakes the clock 90 min after its kickoff and mocks ESPN's scoreboard +
// box score. Checks the Results report card and the team page grade the locked picks live:
//   - an over already cleared -> ✓, an over still short -> "has X, needs Y", an under already broken -> ✗, a TD scored -> ✓
//   - after ESPN says final: overs that fell short -> ✗, unders that held -> ✓, badge "Final, not graded yet"
//   - ESPN unreachable: no live marks, no errors
const { chromium } = require("playwright"), fs = require("fs");
const cards = JSON.parse(fs.readFileSync("cards.json")).cards, meta = JSON.parse(fs.readFileSync("data.json")).games;
const hasLegs = x => ["pieces", "straights", "tds"].some(k => x[k] && x[k].legs.some(l => l.side === "under")) && x.pieces && x.pieces.legs.length > 3;
const c = Object.values(cards).filter(x => x.status === "open" && meta[x.ev] && hasLegs(x)).sort((a, b) => new Date(a.t) - new Date(b.t))[0];
if (!c) { console.log("no open card with a game in data.json; skipped"); process.exit(0); }
const m = meta[c.ev], ABBR = { LA: "LAR", WAS: "WSH" }, T = +new Date(c.t) + 90 * 6e4;
const legs = ["pieces", "straights", "tds"].flatMap(k => (c[k] ? c[k].legs : []));
// box score: first over leg clears, second over leg is short, first under leg is broken, first TD leg scores
const overs = legs.filter(l => l.side === "over" && !l.td && /Rushing yards|Receiving yards|Receptions/.test(l.label)), unders = legs.filter(l => l.side === "under" && /Rushing yards|Receiving yards|Receptions/.test(l.label)), tds = legs.filter(l => l.td);
const want = {}; // player|label -> value
const P = {}; const setv = (pl, lab, v) => { (P[pl] = P[pl] || {})[lab] = v; };
const A = overs[0], B = overs.find(l => l.player !== A.player && l.label !== A.label) || overs[1], U = unders.find(l => l.player !== A.player && l.player !== B.player), TD = tds.find(l => l.player !== B.player && (!U || l.player !== U.player));
setv(A.player, A.label, Math.floor(A.line) + 5); setv(B.player, B.label, Math.max(0, Math.floor(B.line) - 10)); if (U) setv(U.player, U.label, Math.floor(U.line) + 3); if (TD) setv(TD.player, "td", 1);
const team = pl => (legs.find(l => l.player === pl) || {}).team;
function summary() {
  const byTeam = {};
  for (const pl in P) { const tm = team(pl), x = P[pl], T0 = byTeam[tm] = byTeam[tm] || { rushing: [], receiving: [] };
    if (x["Rushing yards"] != null || x.td) T0.rushing.push({ athlete: { displayName: pl }, stats: ["5", String(x["Rushing yards"] || 0), String(x.td || 0)] });
    if (x["Receiving yards"] != null || x["Receptions"] != null) T0.receiving.push({ athlete: { displayName: pl }, stats: [String(x["Receptions"] || 1), String(x["Receiving yards"] || 0), "0"] }); }
  return { boxscore: { players: Object.keys(byTeam).map(tm => ({ team: { abbreviation: ABBR[tm] || tm }, statistics: [
    { name: "rushing", keys: ["rushingAttempts", "rushingYards", "rushingTouchdowns"], athletes: byTeam[tm].rushing },
    { name: "receiving", keys: ["receptions", "receivingYards", "receivingTouchdowns"], athletes: byTeam[tm].receiving }] })) } };
}
const board = state => ({ events: [{ id: "401999999", date: c.t, status: { type: { state, shortDetail: state === "in" ? "Q3 8:12" : "Final" } }, competitions: [{ status: { type: { state, shortDetail: state === "in" ? "Q3 8:12" : "Final" } },
  competitors: [{ homeAway: "home", score: "17", team: { abbreviation: ABBR[m.home] || m.home } }, { homeAway: "away", score: "14", team: { abbreviation: ABBR[m.away] || m.away } }],
  situation: { lastPlay: { probability: { homeWinPercentage: 0.6, awayWinPercentage: 0.4 } } } }] }] });
(async () => {
  const b = await chromium.launch(); let fails = 0;
  for (const mode of ["live", "down"]) {
    const p = await b.newPage({ viewport: { width: 390, height: 844 } }), errs = []; p.on("pageerror", e => errs.push(e.message));
    let state = "in";
    await p.route("**/site.api.espn.com/**", r => { if (mode === "down") return r.abort(); const u = r.request().url(); r.fulfill({ contentType: "application/json", body: JSON.stringify(/summary/.test(u) ? summary() : board(state)) }); });
    await p.route("**/sports.core.api.espn.com/**", r => r.abort());
    await p.route(/\/live\.json/, r => r.fulfill({ contentType: "application/json", body: JSON.stringify({ fetchedAt: new Date(T - 6e4).toISOString(), events: {} }) }));
    await p.clock.install({ time: new Date(T) });
    await p.goto("http://localhost:8765/"); await p.evaluate(() => { localStorage.age21 = "yes"; localStorage.tour1 = "seen"; localStorage.setup1 = "done"; });
    await p.goto("http://localhost:8765/"); await p.clock.runFor(4000); await p.waitForTimeout(1500);
    for (let i = 0; i < 20 && !(await p.evaluate(ev => !!LBOX[ev] || (LIVE.at > 0 && !LIVE.busy && LIVE.fail > 0), c.ev)); i++) { await p.clock.runFor(1000); await p.waitForTimeout(250); }
    let lis = [];
    const read = async () => { const r = await p.evaluate(ev => { renderCards(); const el = document.querySelector('[data-lcard="' + ev + '"]'); return el ? { t: el.innerText, lis: [...el.querySelectorAll("li")].map(x => x.innerText.replace(/\s+/g, " ").trim()) } : { t: "NO CARD", lis: [] }; }, c.ev); lis = r.lis; return r.t; };
    let txt = await read(); const bad = [];
    const line = l => (lis.find(x => x.includes(l.nm)) || "");
    if (mode === "live") {
      if (!/^✓/.test(line(A).trim()) || !/has \d+/.test(line(A))) bad.push("A not ✓: " + line(A));
      if (!/needs \d+/.test(line(B)) || /^[✓✗]/.test(line(B).trim())) bad.push("B not pending: " + line(B));
      if (U && !/^✗/.test(line(U).trim())) bad.push("U not ✗: " + line(U));
      if (TD && !/^✓/.test(line(TD).trim())) bad.push("TD not ✓: " + line(TD));
      if (!/hit so far/.test(txt)) bad.push("no live tally");
      // team page for the home team shows the same card, live
      const team = await p.evaluate(({ h, ev }) => { TEAM = h; TGAME = ev; renderTeamLower(); var r = ENG.teamSlips(h, TGAME); return (r.g ? "game " + r.g.id + " " + r.g.t + " | " : "no game | ") + $("pr-team").innerText; }, { h: m.home, ev: c.ev });
      if (!/graded live/.test(team) || !team.includes(A.nm)) bad.push("team page: " + team.slice(0, 200));
      // final: B (short) becomes ✗; an under not broken becomes ✓
      state = "post"; await p.clock.runFor(61000); await p.waitForTimeout(1200);
      for (let i = 0; i < 10 && !(await p.evaluate(ev => LBOX[ev] && LBOX[ev].state === "post", c.ev)); i++) { await p.clock.runFor(5000); await p.waitForTimeout(300); }
      txt = await read();
      const U2 = unders.find(l => !P[l.player] || P[l.player][l.label] == null);
      if (!/^✗/.test(line(B).trim())) bad.push("final B not ✗: " + line(B));
      if (U2 && !/no stats|^✓/.test(line(U2).trim())) bad.push("final U2: " + line(U2));
      if (!/Final, not graded yet/.test(txt)) bad.push("no final badge");
    } else if (/hit so far|graded live/.test(txt)) bad.push("live marks with ESPN down");
    if (errs.length) bad.push("page errors: " + errs.join(";"));
    if (bad.length) fails++;
    console.log(`[${mode}] ${c.away} at ${c.home}: ${bad.length ? "FAIL " + bad.join(" | ") : "PASS"}`);
    if (mode === "live") { await p.evaluate(ev => { document.getElementById("t-results").click(); renderCards(); const el = document.querySelector('[data-lcard="' + ev + '"]'); if (el) { el.querySelectorAll("details").forEach((d, i) => d.open = i < 2); el.scrollIntoView(); } }, c.ev); await p.waitForTimeout(400); }
    if (mode === "live") { await p.evaluate(ev => { const el = document.querySelector('[data-lcard="' + ev + '"]'); if (el) el.querySelectorAll("details").forEach((d, i) => d.open = i < 2); }, c.ev); await p.locator('#resCards [data-lcard="' + c.ev + '"]').screenshot({ path: process.env.SHOT || "tools/out/livegrade.png" }); }
    await p.close();
  }
  console.log(fails ? fails + " FAILED" : "ALL PASS"); await b.close(); process.exit(fails ? 1 : 0);
})();
