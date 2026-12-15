// Dec 15: build the 3 curated NFL parlays for a slate and print FanDuel links.
// Run after lines are posted: node tools/slate-links.js [slate-name-or-"all"]
// Output is plain text you can paste into an email/SMS. Site stays general.
const fs = require("fs");
const path = require("path");
const Engine = require("../engine.js");

const odds = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "odds.json"), "utf8"));
const data = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data.json"), "utf8"));
const now = Date.now();
const eng = Engine.make(odds, data, "fanduel", now, Object.assign({}, Engine.OPTS.nfl, { upcomingOnly: true }));

function keyOf(s) { return (s.l || []).map(l => l.k + "|" + (l.t || "") + "|" + (l.line || "")).sort().join(); }
function shares(a, b) {
  if (!a || !b) return 0;
  const k = {}; (a.l || []).forEach(l => k[l.k] = 1);
  let n = 0; (b.l || []).forEach(l => { if (k[l.k]) n++; });
  return n;
}
function curated(list) {
  const L = list.filter(s => s && !(s.l || []).some(l => new Date(l.time) < now));
  if (!L.length) return [];
  L.sort((a, b) => (Engine.chance(b.l) || 0) - (Engine.chance(a.l) || 0));
  const safest = L[0];
  let value = null, bestV = -1e9;
  L.forEach(s => {
    if (keyOf(s) === keyOf(safest)) return;
    const d = (s.l || []).reduce((p, l) => p * Engine.dec(l.a), 1);
    const ch = Engine.chance(s.l) || 0;
    const v = ch * d - 1;
    if (v > bestV) { bestV = v; value = s; }
  });
  let diff = null, bestD = -1e9;
  L.forEach(s => {
    if (keyOf(s) === keyOf(safest) || (value && keyOf(s) === keyOf(value))) return;
    if (shares(safest, s) + (value ? shares(value, s) : 0) > 1) return;
    const d = (s.l || []).reduce((p, l) => p * Engine.dec(l.a), 1);
    const ch = Engine.chance(s.l) || 0;
    const v = ch * d - 1;
    if (v > bestD) { bestD = v; diff = s; }
  });
  return [safest, value, diff].filter(Boolean);
}
function linkOf(s) {
  const r = Engine.betslipLink(s.l || [], "fanduel", 10);
  return r && r.url ? r.url : "(no combined FanDuel link)";
}
function line(s, label) {
  const ch = Engine.chance(s.l);
  const d = (s.l || []).reduce((p, l) => p * Engine.dec(l.a), 1);
  const names = (s.l || []).map(l => l.n).join(" + ");
  return label + ": " + names + " | " + (ch ? Math.round(ch * 100) + "%" : "?") + " | " + Engine.amFromDec(d) + "\n" + linkOf(s);
}

const want = process.argv[2] || "all";
const groups = eng.allParlays();
const out = [];
groups.forEach(g => {
  if (want !== "all" && g.group.toLowerCase().indexOf(want.toLowerCase()) < 0) return;
  const three = curated(g.slips || []);
  if (!three.length) return;
  out.push("=== " + g.group + " ===");
  three.forEach((s, i) => out.push(line(s, ["Safest", "Best value", "Different"][i] || "Alt")));
  out.push("");
});
console.log(out.join("\n") || "No parlays found for that window.");
