// Proof that the Worker does what live-odds.js does. Run: node cloudflare/live/parity.mjs   (about 5 minutes, no network)
// Copies the repo's real odds files to a temp folder, then for thousands of situations (clock before / during / after
// each real kickoff, different credit counts, last-pull ages, Michigan State on or not, API up or down) runs the
// ORIGINAL live-odds.js and the Worker with the same clock and the same fake API answer, and compares what each saved.
// Not part of the deploy (too slow); run it by hand after changing either file. QUICK=1 does a 30-second sample.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import cp from "node:child_process"; import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.join(HERE, "..", ".."), TMP = fs.mkdtempSync(path.join(os.tmpdir(), "live-parity-"));
const { livePull } = await import("./worker.js");
for (const f of ["live-odds.js", "budget.js", "tools/kickoffs.js", "odds.json", "cfb/odds.json", "cfb/data.json", "nba/odds.json", "cbb/odds.json", "live.json", "cfb/live.json"]) {
  fs.mkdirSync(path.dirname(path.join(TMP, f)), { recursive: true }); fs.copyFileSync(path.join(REPO, f), path.join(TMP, f)); }
const rd = f => JSON.parse(fs.readFileSync(path.join(TMP, f), "utf8")), wr = (f, j) => fs.writeFileSync(path.join(TMP, f), JSON.stringify(j));
const ORIG = Object.fromEntries(["odds.json", "cfb/odds.json", "nba/odds.json", "cbb/odds.json", "live.json", "cfb/live.json"].map(f => [f, rd(f)]));
const realNow = Date.now, realFetch = globalThis.fetch;
const iso = ms => new Date(ms).toISOString();
let n = 0, pulled = 0, skipped = 0;

async function scenario(sp, now, o) {
  const dir = sp === "nfl" ? "" : "cfb/";
  // --- arrange the files both sides will read ---
  const odds = structuredClone(ORIG[dir + "odds.json"]);
  if (o.msu) { odds.lines[o.msu % odds.lines.length].home_team = "Michigan State Spartans"; }
  if (o.credits === null) delete odds.creditsRemaining; else odds.creditsRemaining = o.credits;
  odds.fetchedAt = iso(now - 40 * 6e4);
  wr(dir + "odds.json", odds);
  const other = structuredClone(ORIG[(sp === "nfl" ? "cfb/" : "") + "odds.json"]); other.fetchedAt = iso(now - 3 * 36e5); other.creditsRemaining = o.otherCredits ?? 50000; wr((sp === "nfl" ? "cfb/" : "") + "odds.json", other);
  for (const f of ["nba/odds.json", "cbb/odds.json"]) { const j = structuredClone(ORIG[f]); j.fetchedAt = iso(now - 6 * 36e5); wr(f, j); } // older than the rest (the Worker can't see these two)
  const lastAge = o.lastAgeMin ?? 600;
  const lv = { fetchedAt: iso(now - lastAge * 6e4), creditsRemaining: o.lastCredits ?? 50000, events: {} };
  wr(dir + "live.json", lv);
  const lvOther = { fetchedAt: iso(now - 9 * 36e5), creditsRemaining: 51000, events: {} }; wr((sp === "nfl" ? "cfb/" : "") + "live.json", lvOther);
  // what The Odds API would answer: every listed game, moneylines only
  const api = odds.lines.map(e => ({ id: e.id, sport_key: e.sport_key, commence_time: e.commence_time, home_team: e.home_team, away_team: e.away_team,
    bookmakers: (e.bookmakers || []).map(b => ({ key: b.key, title: b.title, last_update: b.last_update, markets: (b.markets || []).filter(m => m.key === "h2h") })) }));
  fs.writeFileSync(path.join(TMP, "api.json"), JSON.stringify(api));
  cp.execFileSync("node", ["tools/kickoffs.js", "nfl"], { cwd: TMP }); cp.execFileSync("node", ["tools/kickoffs.js", "cfb"], { cwd: TMP });

  // --- the ORIGINAL script ---
  const outFile = path.join(TMP, "gh_out"); fs.writeFileSync(outFile, "");
  const before = fs.readFileSync(path.join(TMP, dir + "live.json"), "utf8");
  cp.execFileSync("node", ["-r", path.join(HERE, "parity-mock.cjs"), "live-odds.js"], { cwd: TMP, stdio: "pipe",
    env: { ...process.env, SPORT: sp, ODDS_API_KEY: "k", MOCK_NOW: String(now), MOCK_API: path.join(TMP, "api.json"), MOCK_STATUS: String(o.status || 200), MOCK_REM: "27777", GITHUB_OUTPUT: outFile } });
  const oFetched = /fetched=true/.test(fs.readFileSync(outFile, "utf8")), oFile = rd(dir + "live.json");
  if (!oFetched) assert.equal(fs.readFileSync(path.join(TMP, dir + "live.json"), "utf8"), before);

  // --- the Worker, given the same files ---
  const kv = new Map([["live:" + sp, JSON.stringify(lv)], ["live:" + (sp === "nfl" ? "cfb" : "nfl"), JSON.stringify(lvOther)]]);
  const site = { "kickoffs.json": rd("kickoffs.json"), "cfb/kickoffs.json": rd("cfb/kickoffs.json") };
  Date.now = () => now;
  globalThis.fetch = async url => { const u = new URL(String(url));
    if (u.host === "site.test") return new Response(JSON.stringify(site[u.pathname.slice(1)]));
    const st = o.status || 200; return new Response(st === 200 ? fs.readFileSync(path.join(TMP, "api.json"), "utf8") : "upstream error", { status: st, headers: { "x-requests-remaining": "27777" } }); };
  const env = { SITE: "https://site.test", ODDS_BASE: "https://odds.test", ODDS_API_KEY: "k",
    LIVE: { get: async (k, opt) => { const v = kv.get(k); return v === undefined ? null : opt && opt.type === "json" ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, v); } } };
  const r = await livePull(env, sp);
  Date.now = realNow; globalThis.fetch = realFetch;

  const tag = `${sp} @${iso(now)} ${JSON.stringify(o)}`;
  assert.equal(r.fetched, oFetched, "pulled or not differs: " + tag + " | worker: " + r.why);
  if (oFetched) { const wFile = JSON.parse(kv.get("live:" + sp));
    assert.deepEqual(wFile.events, oFile.events, "prices differ: " + tag); assert.equal(wFile.creditsRemaining, oFile.creditsRemaining, tag);
    assert.deepEqual(Object.keys(wFile), Object.keys(oFile)); pulled++; } else skipped++;
  n++;
}

const H = 36e5, times = sp => { const ks = [...new Set(ORIG[(sp === "nfl" ? "" : "cfb/") + "odds.json"].lines.map(l => +new Date(l.commence_time)))].sort();
  const out = []; for (const k of ks.slice(0, process.env.QUICK ? 2 : sp === "nfl" ? 8 : 10)) for (const d of [-60e3, 0, 1, 1.5 * H, 4.5 * H - 1, 4.5 * H, 5 * H]) out.push(k + d); return out; };
for (const sp of ["nfl", "cfb"]) for (const now of times(sp)) {
  for (const credits of [null, 2000, 2999, 3000, 9000, 29000, 62000]) await scenario(sp, now, { credits });
  await scenario(sp, now, { credits: 29000, status: 500 });
  await scenario(sp, now, { credits: 62000, lastAgeMin: 5 }); await scenario(sp, now, { credits: 62000, lastAgeMin: 9.6 }); await scenario(sp, now, { credits: 62000, lastAgeMin: 11 });
  await scenario(sp, now, { credits: 62000, lastAgeMin: 3, lastCredits: 2500 });           // our own newer pull says credits are low
  await scenario(sp, now, { credits: 29000, otherCredits: 1500 });                            // the other sport's older file says low: ignored by both
  if (sp === "cfb") for (const msu of [1, 2, 3, 4, 5, 6, 7, 8]) { await scenario(sp, now, { credits: 9000, msu }); await scenario(sp, now, { credits: 62000, msu, lastAgeMin: 4 }); }
}
console.log(`${n} situations compared: ${pulled} where both pulled and saved identical prices, ${skipped} where both skipped. No differences.`);
fs.rmSync(TMP, { recursive: true, force: true });
