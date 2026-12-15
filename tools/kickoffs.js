// Kickoff list for the Cloudflare live-prices Worker (cloudflare/live/worker.js), Dec 15, 2026.
//   node tools/kickoffs.js nfl   -> kickoffs.json
//   node tools/kickoffs.js cfb   -> cfb/kickoffs.json
//
// The Worker needs to know which games are on right now, and odds.json (about 1 MB) is too big for it to read
// every 5 minutes. This writes the few facts it needs: each game's id, kickoff and teams, the newest credit count
// this sport's odds file saw, and for college whether a ranked team is playing (the credit pacer's rule).
// Same source as live-odds.js: the "lines" list in odds.json. Never fails the run: on any problem it leaves the
// old file alone. The file only changes when the games or the credit count change.
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const SP = process.argv[2] === "cfb" ? "cfb" : "nfl", DIR = SP === "nfl" ? "" : "cfb/";
const read = f => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, f), "utf8")); } catch (e) { return null; } };

function build() {
  const odds = read(DIR + "odds.json");
  if (!odds || !Array.isArray(odds.lines)) return null;
  const names = SP === "cfb" ? ((read("cfb/data.json") || {}).names || {}) : {};
  const ranked = t => /^#\d+/.test(names[t] || t);
  const games = odds.lines.map(e => {
    const g = { id: e.id, t: e.commence_time, home: e.home_team, away: e.away_team };
    if (SP === "cfb" && (ranked(e.home_team) || ranked(e.away_team))) g.ranked = true;
    return g;
  });
  const credits = odds.creditsRemaining == null ? null : { remaining: +odds.creditsRemaining, at: odds.fetchedAt || null };
  return { sport: SP, credits, games };
}

if (require.main === module) {
  try {
    const out = build(), file = path.join(ROOT, DIR + "kickoffs.json");
    if (!out) console.log("kickoffs:", DIR + "odds.json has no lines; left as is");
    else {
      const text = JSON.stringify(out);
      let old = null; try { old = fs.readFileSync(file, "utf8"); } catch (e) {}
      if (old === text) console.log("kickoffs:", SP, "unchanged,", out.games.length, "games");
      else { fs.writeFileSync(file, text); console.log("kickoffs:", SP, "saved,", out.games.length, "games"); }
    }
  } catch (e) { console.log("kickoffs: skipped:", e.message); }
}
module.exports = { build };
