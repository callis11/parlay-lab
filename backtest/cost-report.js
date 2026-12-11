// Reads tools/out/cost-replay.json.gz + cost-live.json.gz (backtest/cost-test.js) and prints the tables and verdicts
// defined in backtest/cost-test-plan.md. Run: node backtest/cost-report.js   (BOOT=10000 resamples by default)
const fs = require("fs"), zlib = require("zlib");
const Engine = require("../engine.js"), dec = Engine.dec;
const read = n => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync("tools/out/" + n + ".json.gz"))); } catch (e) { return null; } };
const R = read("cost-replay"), Lv = read("cost-live");
const BOOT = +process.env.BOOT || 10000, SEASONS = [2024, 2025, 2026];
const pct = (x, d) => (100 * x).toFixed(d === undefined ? 1 : d), pad = (s, n) => String(s).padStart(n), padE = (s, n) => String(s).padEnd(n);
// small seeded random generator so the resampling prints the same numbers every run
let seed = 20261211; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const Phi = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };

// ================= Question 1: the cards =================
const all = [].concat(R ? R.cards : [], Lv ? Lv.cards : []);
// the same card in two groups of one week counts once (a 2+ game group wins over a one-game window, then the better rank)
function dedupe(cards) { const m = new Map(); for (const c of cards) { const k = c.b + "|" + c.wk + "|" + c.tier + "|" + c.key, o = m.get(k); if (!o || c.multi > o.multi || (c.multi === o.multi && c.k < o.k)) m.set(k, c); } return [...m.values()]; }
const D = dedupe(all);
const sum = (L, f) => L.reduce((a, x) => a + f(x), 0);
const stat = L => L.length ? { n: L.length, win: sum(L, x => x.won) / L.length, said: sum(L, x => x.said) / L.length, roi: sum(L, x => x.ret) / L.length, pay: sum(L, x => x.dn) / L.length, legs: sum(L, x => x.n) / L.length } : null;
const line = (name, s) => s ? padE(name, 26) + "cards " + pad(s.n, 5) + "  won " + pad(pct(s.win), 5) + "%  said " + pad(pct(s.said), 5) + "%  per $1 " + pad((100 * s.roi >= 0 ? "+" : "") + (100 * s.roi).toFixed(1), 6) + "c  avg payout x" + s.pay.toFixed(2) + "  picks " + s.legs.toFixed(2) : padE(name, 26) + "none";
// weeks resampled inside each season; statistic = challenger per-$1 minus baseline per-$1 over the resampled weeks
function boot(cards, a, b) {
  const byW = {}; for (const c of cards) { if (c.b !== a && c.b !== b) continue; const w = byW[c.wk] = byW[c.wk] || { s: c.s, a: [0, 0, 0], b: [0, 0, 0] }; const t = c.b === a ? w.a : w.b; t[0]++; t[1] += c.ret; t[2] += c.won; }
  const bySeason = {}; for (const k in byW) (bySeason[byW[k].s] = bySeason[byW[k].s] || []).push(byW[k]);
  const diffs = [], wd = []; let ahead = 0;
  for (let i = 0; i < BOOT; i++) { const A = [0, 0, 0], B = [0, 0, 0];
    for (const s in bySeason) { const W = bySeason[s]; for (let j = 0; j < W.length; j++) { const w = W[Math.floor(rnd() * W.length)]; for (let q = 0; q < 3; q++) { A[q] += w.a[q]; B[q] += w.b[q]; } } }
    if (!A[0] || !B[0]) continue; const d = B[1] / B[0] - A[1] / A[0]; diffs.push(d); wd.push(B[2] / B[0] - A[2] / A[0]); if (d > 0) ahead++; }
  diffs.sort((x, y) => x - y); wd.sort((x, y) => x - y);
  return { ahead: ahead / diffs.length, lo: diffs[Math.floor(0.05 * diffs.length)], hi: diffs[Math.floor(0.95 * diffs.length)], wlo: wd[Math.floor(0.05 * wd.length)], whi: wd[Math.floor(0.95 * wd.length)], weeks: Object.keys(byW).length };
}
function verdict(ch, label) {
  const M = D.filter(c => c.multi), B = M.filter(c => c.b === "B"), C = M.filter(c => c.b === ch), sB = stat(B), sC = stat(C);
  console.log("\n===== " + label + " (" + ch + ") vs today's cards, slates with 2+ games, held-out seasons =====");
  console.log(line("today (all 3 per slate)", sB)); console.log(line(label, sC));
  const bt = boot(M, "B", ch), d = sC.roi - sB.roi;
  console.log("  difference per $1: " + (100 * d >= 0 ? "+" : "") + (100 * d).toFixed(1) + "c   90% range " + (100 * bt.lo).toFixed(1) + " to " + (100 * bt.hi).toFixed(1) + "c   ahead in " + pct(bt.ahead) + "% of " + BOOT + " week resamples (" + bt.weeks + " weeks)");
  console.log("  win rate difference: " + (100 * (sC.win - sB.win) >= 0 ? "+" : "") + pct(sC.win - sB.win) + " pts   90% range " + pct(bt.wlo) + " to " + pct(bt.whi));
  const top = c => c.k === 0, s1B = stat(B.filter(top)), s1C = stat(C.filter(top)), b1 = boot(M.filter(top), "B", ch);
  console.log("  shown card only (best per slate and level):"); console.log("   " + line("today", s1B)); console.log("   " + line(label, s1C));
  console.log("   difference per $1: " + (100 * (s1C.roi - s1B.roi)).toFixed(1) + "c   ahead in " + pct(b1.ahead) + "% of resamples");
  let seasonsAhead = 0; console.log("  by season:");
  for (const s of SEASONS) { const a = stat(B.filter(c => c.s === s)), b = stat(C.filter(c => c.s === s)); if (!a || !b) { console.log("   " + s + ": no cards"); continue; } if (b.roi > a.roi) seasonsAhead++;
    console.log("   " + s + "  today " + pad(a.n, 4) + " cards won " + pct(a.win) + "% per $1 " + (100 * a.roi).toFixed(1) + "c | " + label + " " + pad(b.n, 4) + " cards won " + pct(b.win) + "% per $1 " + (100 * b.roi).toFixed(1) + "c | diff " + (100 * (b.roi - a.roi)).toFixed(1) + "c, wins " + pct(b.win - a.win) + " pts"); }
  console.log("  by payout level:");
  for (const t of ["+25", "+50", "+100", "+300", "+600"]) { const a = stat(B.filter(c => c.tier === t)), b = stat(C.filter(c => c.tier === t)); if (!a || !b) continue;
    console.log("   " + padE(t, 5) + " today " + pad(a.n, 4) + " won " + pad(pct(a.win), 5) + "% said " + pad(pct(a.said), 5) + "% per $1 " + pad((100 * a.roi).toFixed(1), 6) + "c x" + a.pay.toFixed(2) + " | " + ch + " " + pad(b.n, 4) + " won " + pad(pct(b.win), 5) + "% said " + pad(pct(b.said), 5) + "% per $1 " + pad((100 * b.roi).toFixed(1), 6) + "c x" + b.pay.toFixed(2) + " picks " + b.legs.toFixed(1)); }
  const r1 = d >= 0.03 && bt.ahead >= 0.95, r2 = s1C.roi > s1B.roi, r3 = sC.win >= sB.win - 0.01, r4 = seasonsAhead >= 2;
  const v = r1 && r2 && r3 && r4 ? "PASS" : (d <= 0 || (sC.win < sB.win - 0.01 && d <= 0)) ? "FAIL" : "NOT PROVEN";
  console.log("  rules: 1 money (3c+ and 95%) " + (r1 ? "yes" : "no") + " · 2 shown card ahead " + (r2 ? "yes" : "no") + " · 3 wins within 1 pt " + (r3 ? "yes" : "no") + " · 4 seasons ahead " + seasonsAhead + " of 3 " + (r4 ? "yes" : "no") + "  =>  " + v);
  return v;
}
if (all.length) {
  console.log("cards: " + all.length + " built, " + D.length + " after counting repeats once · builder check: replay " + (R ? (R.chk.n - R.chk.bad) + "/" + R.chk.n : "-") + ", live " + (Lv ? (Lv.chk.n - Lv.chk.bad) + "/" + Lv.chk.n : "-"));
  verdict("C1", "cost-ranked");
  verdict("C2", "today's % + unders"); verdict("C3", "cost rank, no unders"); verdict("C4", "cost-ranked, 1 pick ok");
  // added after the first results (exploratory, never part of the verdict): today's % with one-pick cards allowed
  if (D.some(c => c.b === "B1")) { verdict("B1", "EXPLORATORY today's %, 1 pick ok"); verdict("C5", "EXPLORATORY today's % + unders, 1 pick ok"); }
  // robustness of the main comparison (not part of the rules): other ways to count
  console.log("\n===== robustness (2+ game slates): difference per $1 vs today's cards, share of week resamples ahead =====");
  const dd2 = (() => { const m = new Map(); for (const c of all) { const k = c.b + "|" + c.wk + "|" + c.key, o = m.get(k); if (!o || c.multi > o.multi || (c.multi === o.multi && c.k < o.k)) m.set(k, c); } return [...m.values()]; })();
  const rb = (set, ch, f) => { const M = set.filter(c => c.multi && (!f || f(c))), a = stat(M.filter(c => c.b === "B")), b = stat(M.filter(c => c.b === ch)), bt = boot(M, "B", ch); return (100 * (b.roi - a.roi) >= 0 ? "+" : "") + (100 * (b.roi - a.roi)).toFixed(1) + "c (" + pct(bt.ahead, 0) + "%), wins " + (100 * (b.win - a.win) >= 0 ? "+" : "") + pct(b.win - a.win) + " pts"; };
  for (const ch of ["C1", "C2", "C3", "C4"].concat(D.some(c => c.b === "B1") ? ["B1", "C5"] : []))
    console.log(padE(ch, 4) + "as planned " + rb(D, ch) + " · each card once a week " + rb(dd2, ch) + " · replay 2024-25 only " + rb(D, ch, c => c.s !== 2026) + " · +25/+50/+100 only " + rb(D, ch, c => /^\+(25|50|100)$/.test(c.tier)));
  // one-game windows (payout there is set by the app; shown for the record)
  console.log("\n===== one-game windows (not part of the verdict) =====");
  for (const b of ["B", "C1", "C2", "C3", "C4"]) console.log(line(b, stat(D.filter(c => !c.multi && c.b === b))));
  // what each builder picked: unique picks per week, their cost per $1 and the mix
  console.log("\n===== the picks each builder chose (2+ game slates, each pick once per week) =====");
  for (const b of ["B", "C1", "C2", "C3", "C4"]) { const seen = new Set(), L = []; for (const c of D) { if (!c.multi || c.b !== b) continue; for (const l of c.legs) { const k = c.wk + "|" + l[3]; if (seen.has(k) || (l[2] !== "won" && l[2] !== "lost")) continue; seen.add(k); L.push(l); } }
    const cls = l => /Moneyline|Spread|Total/.test(l[0]) ? "game line" : / under\|/.test(l[0]) ? "under" : /Anytime TD/.test(l[0]) ? "TD" : "over", mix = {}; L.forEach(l => { mix[cls(l)] = (mix[cls(l)] || 0) + 1; });
    const cost = -sum(L, l => (l[2] === "won" ? dec(l[1]) : 0) - 1) / L.length, hit = sum(L, l => l[2] === "won" ? 1 : 0) / L.length, impl = sum(L, l => 1 / dec(l[1])) / L.length;
    console.log(padE(b, 4) + "picks " + pad(L.length, 5) + "  hit " + pct(hit) + "%  price says " + pct(impl) + "%  cost per $1 " + (100 * cost).toFixed(1) + "c  mix " + Object.entries(mix).map(([k, v]) => k + " " + Math.round(100 * v / L.length) + "%").join(", ")); }
}

// ================= Question 2: is our % or any sign better than the book? =================
const Q = [].concat(R ? R.q2 : [], Lv ? Lv.q2 : []);
if (Q.length) {
  const brier = (L, k) => sum(L, x => (x[k] - x.won) ** 2) / L.length, ll = (L, k) => -sum(L, x => Math.log(x.won ? x[k] : 1 - x[k])) / L.length;
  console.log("\n===== Question 2: accuracy on held-out player picks (lower Brier = better) =====");
  console.log(padE("", 10) + padE("picks", 8) + padE("hit", 7) + padE("book", 20) + padE("ours no signs", 20) + "ours shown");
  const show = (name, L) => console.log(padE(name, 10) + padE(L.length, 8) + padE(pct(sum(L, x => x.won) / L.length), 7) + ["L1", "L2", "L3"].map(k => padE(brier(L, k).toFixed(5) + " (" + pct(sum(L, x => x[k]) / L.length) + "%)", 20)).join(""));
  for (const s of SEASONS) { const L = Q.filter(x => x.s === s); if (L.length) show(s, L); } show("all", Q);
  // week-resampled difference in Brier
  const byW = {}; for (const x of Q) { const w = byW[x.wk] = byW[x.wk] || { s: x.s, n: 0, b1: 0, b2: 0, b3: 0 }; w.n++; w.b1 += (x.L1 - x.won) ** 2; w.b2 += (x.L2 - x.won) ** 2; w.b3 += (x.L3 - x.won) ** 2; }
  const bySeason = {}; for (const k in byW) (bySeason[byW[k].s] = bySeason[byW[k].s] || []).push(byW[k]);
  const cnt = { "ours shown vs book": [0, []], "ours no signs vs book": [0, []], "signs (shown vs no signs)": [0, []] };
  for (let i = 0; i < BOOT; i++) { let n = 0, b1 = 0, b2 = 0, b3 = 0; for (const s in bySeason) { const W = bySeason[s]; for (let j = 0; j < W.length; j++) { const w = W[Math.floor(rnd() * W.length)]; n += w.n; b1 += w.b1; b2 += w.b2; b3 += w.b3; } }
    const d = [(b3 - b1) / n, (b2 - b1) / n, (b3 - b2) / n]; Object.keys(cnt).forEach((k, q) => { if (d[q] < 0) cnt[k][0]++; cnt[k][1].push(d[q]); }); }
  for (const k in cnt) { const v = cnt[k][1].sort((a, b) => a - b), per = SEASONS.map(s => { const L = Q.filter(x => x.s === s); if (!L.length) return s + " -"; const d = k === "ours shown vs book" ? brier(L, "L3") - brier(L, "L1") : k === "ours no signs vs book" ? brier(L, "L2") - brier(L, "L1") : brier(L, "L3") - brier(L, "L2"); return s + " " + (d < 0 ? "better" : "worse") + " " + (1e5 * d).toFixed(1); }).join(", ");
    console.log("  " + padE(k, 28) + "better in " + pct(cnt[k][0] / BOOT) + "% of week resamples · Brier change x1e-5: 90% range " + (1e5 * v[Math.floor(0.05 * v.length)]).toFixed(1) + " to " + (1e5 * v[Math.floor(0.95 * v.length)]).toFixed(1) + " · by season: " + per); }
  // slope test: does the gap between two versions predict results? logit P = logit(base) + beta * (logit(alt) - logit(base))
  const lg = p => Math.log(p / (1 - p)), sg = z => 1 / (1 + Math.exp(-z));
  const slope = (L, base, alt) => { let b = 0; for (let it = 0; it < 30; it++) { let g = 0, h = 0; for (const x of L) { const d = lg(x[alt]) - lg(x[base]); if (!d) continue; const p = sg(lg(x[base]) + b * d); g += (x.won - p) * d; h += p * (1 - p) * d * d; } if (!h) break; b += g / h; } return b; };
  const weeks = Object.keys(byW), rowsW = {}; for (const x of Q) (rowsW[x.wk] = rowsW[x.wk] || []).push(x);
  console.log("  slope test (1 = our change to the book's number is fully right, 0 = it carries no information, below 0 = it points the wrong way):");
  for (const [nm, base, alt] of [["history blend (no signs vs book)", "L1", "L2"], ["edge signs (shown vs no signs)", "L2", "L3"], ["both (shown vs book)", "L1", "L3"]]) {
    const b = slope(Q, base, alt), bs = []; for (let i = 0; i < 300; i++) { let L = []; for (let j = 0; j < weeks.length; j++) L = L.concat(rowsW[weeks[Math.floor(rnd() * weeks.length)]]); bs.push(slope(L, base, alt)); } bs.sort((x, y) => x - y);
    console.log("   " + padE(nm, 36) + "slope " + b.toFixed(2) + "   90% range " + bs[15].toFixed(2) + " to " + bs[285].toFixed(2) + "   by season: " + SEASONS.map(s => { const L = Q.filter(x => x.s === s); return L.length ? s + " " + slope(L, base, alt).toFixed(2) : s + " -"; }).join(", ")); }
  // where we disagree with the book most
  console.log("  when ours (shown) and the book disagree:");
  for (const [nm, f] of [["ours 3+ pts above the book", x => x.L3 - x.L1 >= 0.03], ["within 3 pts", x => Math.abs(x.L3 - x.L1) < 0.03], ["ours 3+ pts below the book", x => x.L3 - x.L1 <= -0.03]]) { const L = Q.filter(f); if (L.length) console.log("   " + padE(nm, 30) + "picks " + pad(L.length, 6) + "  book " + pct(sum(L, x => x.L1) / L.length) + "%  ours " + pct(sum(L, x => x.L3) / L.length) + "%  hit " + pct(sum(L, x => x.won) / L.length) + "%"); }

  // the 15 signs fixed on Nov 3, tested on 2026 (not used to pick them); picks grouped by game
  const ORIG = ["wind 15+ over (-5)", "breezy pass/rec over (-1)", "wind 15+ under (+4)", "4.5+ underdog over (-2)", "4.5+ underdog under (+2)", "rush/receptions/rush+rec under (+1.5)", "tough defense under (+1.5)", "soft defense over (+1)",
    "8-10 days rest over (+1.5)", "home over (+1)", "away outdoors over (-1.5)", "pass-heavy team pass/rec over (-2)", "star target receiving over (-1.5)", "early season / 2 or fewer games (-1)", "record 12+ pts above book (-1)"];
  const DIR = [-1, -1, 1, -1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1];
  const signStat = (L, i) => { const G = {}; let n = 0, d = 0, base = 0; for (const x of L) { if (x.og.indexOf(i) < 0) continue; const g = G[x.ev] = G[x.ev] || [0, 0]; g[0]++; g[1] += x.won - x.L2; n++; d += x.won - x.L2; base += x.L2; }
    const ng = Object.keys(G).length; if (n < 30 || ng < 5) return { n, ng }; const gap = d / n; let v = 0; for (const k in G) v += (G[k][1] - gap * G[k][0]) ** 2; const se = Math.sqrt(v * ng / (ng - 1)) / n;
    return { n, ng, gap, se, z: gap / se, base: base / n }; };
  console.log("\n===== the 15 edge signs fixed Nov 3, on 2026 games (gap = hit minus the % without signs) =====");
  const L26 = Q.filter(x => x.s === 2026), LR = Q.filter(x => x.s !== 2026), res = ORIG.map((nm, i) => Object.assign({ nm, i, dir: DIR[i] }, signStat(L26, i), { rep: signStat(LR, i) }));
  res.forEach(r => { r.p = r.z === undefined ? 1 : 1 - Phi(r.dir * r.z); });
  const ord = res.slice().sort((a, b) => a.p - b.p); let run = 0; ord.forEach((r, j) => { run = Math.max(run, Math.min(1, (ORIG.length - j) * r.p)); r.holm = run; });
  let right = 0, tested = 0;
  for (const r of res) { const rp = r.rep && r.rep.gap !== undefined ? (100 * r.rep.gap >= 0 ? "+" : "") + (100 * r.rep.gap).toFixed(1) + " (" + r.rep.n + ")" : "-";
    if (r.gap === undefined) { console.log(padE(r.nm, 40) + "2026: too few picks (" + r.n + " picks, " + r.ng + " games)   replay 2024-25 gap " + rp); continue; }
    tested++; const ok = r.dir * r.gap > 0; if (ok) right++;
    console.log(padE(r.nm, 40) + "2026 picks " + pad(r.n, 5) + " games " + pad(r.ng, 3) + "  gap " + pad((100 * r.gap >= 0 ? "+" : "") + (100 * r.gap).toFixed(1), 5) + " pts (se " + (100 * r.se).toFixed(1) + ")  " + (ok ? "right way" : "WRONG way") + "  p " + r.p.toFixed(3) + "  corrected " + r.holm.toFixed(2) + (r.holm < 0.05 ? "  REAL" : "") + "   replay 2024-25 gap " + rp); }
  // added after the first results: the Nov 3 set as ONE test (original points, cap 6), games resampled
  const PTS = [-5, -1, 4, -2, 2, 1.5, 1.5, 1, 1.5, 1, -1.5, -2, -1.5, -1, -1], cl = p => Math.max(0.02, Math.min(0.97, p));
  for (const x of Q) { let t = 0; for (const i of x.og) t += PTS[i]; x.O = cl(x.L2 + Math.max(-6, Math.min(6, t)) / 100); }
  console.log("the Nov 3 set as one test (slope 1 = fully right, 0 = no information; 95% range from resampling games):");
  for (const s of SEASONS) { const L = Q.filter(x => x.s === s); if (!L.length) continue; const G = {}; for (const x of L) (G[x.ev] = G[x.ev] || []).push(x); const ks = Object.keys(G), bs = [];
    for (let i = 0; i < 400; i++) { let S = []; for (let j = 0; j < ks.length; j++) S = S.concat(G[ks[Math.floor(rnd() * ks.length)]]); bs.push(slope(S, "L2", "O")); } bs.sort((a, b) => a - b);
    console.log("  " + s + (s === 2026 ? " (clean: not used to find them)" : " (used to find them)      ") + " slope " + slope(L, "L2", "O").toFixed(2) + "  range " + bs[10].toFixed(2) + " to " + bs[389].toFixed(2) + "  at or below 0 in " + pct(bs.filter(v => v <= 0).length / 400, 0) + "% of resamples · Brier without signs " + brier(L, "L2").toFixed(5) + ", with " + brier(L, "O").toFixed(5) + " · games " + ks.length); }
  const cost = L => -sum(L, x => x.won * dec(x.a) - 1) / L.length;
  console.log("cost per $1 of the 10% of picks our % likes most vs the book, and the 10% it likes least:");
  for (const s of SEASONS) { const L = Q.filter(x => x.s === s); if (!L.length) continue; const f = k => { const S = L.slice().sort((a, b) => (b[k] - b.L1) - (a[k] - a.L1)), n = Math.floor(S.length / 10); return (100 * cost(S.slice(0, n))).toFixed(1) + "c vs " + (100 * cost(S.slice(-n))).toFixed(1) + "c"; };
    console.log("  " + s + ": all picks " + (100 * cost(L)).toFixed(1) + "c · today's signs " + f("L3") + " · Nov 3 set " + f("O") + " · no signs " + f("L2")); }
  console.log("signs pointing the way the study said in 2026: " + right + " of " + tested + " with enough picks (luck alone would give about " + (tested / 2).toFixed(1) + ")");
}
