// Parlay Lab engine: builds games, props and auto parlays from odds.json + data.json.
// Shared by the website (index.html) and the grader (picks.js) so both build the same slips.
(function (root) {
  function dec(a) { return a > 0 ? 1 + a / 100 : 1 + 100 / -a; }
  function amFromDec(d) { var a = d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)); return a; }
  // Live legs: lowest ESPN win % a started game's team may have to stay in a parlay (the generators add their own style bar on top), and how old live data may be
  var LIVE_MIN = 0.25, LIVE_MAX_AGE = 10 * 60e3, LIVE_PRICE_AGE = 12 * 60e3;
  // Estimated live moneyline from a win %: a live book prices a little under fair (about a 3-pt cut on the favorite's side)
  function liveA(wp) { return amFromDec(1 / Math.min(0.985, Math.max(0.03, wp) + 0.03)); }
  function nick(n) { return n.split(" ").pop(); }
  // Same name cleanup as picks.js / build-data.js norm(): lower case, no dots or suffixes
  function nameKey(s) { return String(s || "").toLowerCase().replace(/[.'\u2019]/g, "").replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim(); }
  var BOOKS = ["fanduel", "draftkings", "betmgm", "betrivers"];
  var BOOK_NAMES = { fanduel: "FanDuel", draftkings: "DraftKings", betmgm: "BetMGM", betrivers: "BetRivers" };
  function unit(label, n) {
    return { "Passing yards": "passing yds", "Rushing yards": "rushing yds", "Receiving yards": "receiving yds", "Receptions": n === 1 ? "reception" : "receptions", "Passing TDs": n === 1 ? "passing TD" : "passing TDs", "Rush + rec yards": "rush + rec yds",
      "Pass attempts": n === 1 ? "pass attempt" : "pass attempts", "Completions": n === 1 ? "completion" : "completions", "Interceptions thrown": n === 1 ? "INT thrown" : "INTs thrown",
      "Rush attempts": n === 1 ? "carry" : "carries", "Rushing TDs": n === 1 ? "rushing TD" : "rushing TDs", "Receiving TDs": n === 1 ? "receiving TD" : "receiving TDs", "Rush + rec TDs": n === 1 ? "rush + rec TD" : "rush + rec TDs",
      "Pass + rush + rec yards": "pass + rush + rec yds", "Sacks": n === 1 ? "sack" : "sacks", "Solo tackles": n === 1 ? "solo tackle" : "solo tackles", "Tackles + assists": "tackles + assists", "Tackle assists": n === 1 ? "tackle assist" : "tackle assists",
      "Def interceptions": n === 1 ? "interception" : "interceptions", "Field goals": n === 1 ? "field goal" : "field goals", "Kicking points": n === 1 ? "kicking point" : "kicking points",
      "Points": n === 1 ? "point" : "points", "Rebounds": n === 1 ? "rebound" : "rebounds", "Assists": n === 1 ? "assist" : "assists", "Threes": n === 1 ? "three" : "threes", "Pts + reb + ast": "pts + reb + ast" }[label] || label.toLowerCase();
  }
  // ---------- NFL stat for each prop market, from an nflverse weekly player row (shared by build-data, picks and the backtest) ----------
  function n0(x) { return +x || 0; }
  var NFL_STAT = {
    "Passing yards": function (r) { return n0(r.passing_yards); }, "Rushing yards": function (r) { return n0(r.rushing_yards); }, "Receiving yards": function (r) { return n0(r.receiving_yards); },
    "Receptions": function (r) { return n0(r.receptions); }, "Passing TDs": function (r) { return n0(r.passing_tds); }, "Rush + rec yards": function (r) { return n0(r.rushing_yards) + n0(r.receiving_yards); },
    "Anytime TD": function (r) { return n0(r.rushing_tds) + n0(r.receiving_tds) + n0(r.special_teams_tds) + n0(r.def_tds) + n0(r.fumble_recovery_tds); }, // Dec 11: any TD he scores himself (returns and fumble recoveries count at the books)
    "Pass attempts": function (r) { return n0(r.attempts); }, "Completions": function (r) { return n0(r.completions); }, "Interceptions thrown": function (r) { return n0(r.passing_interceptions); },
    "Rush attempts": function (r) { return n0(r.carries); }, "Rushing TDs": function (r) { return n0(r.rushing_tds); }, "Receiving TDs": function (r) { return n0(r.receiving_tds); },
    "Rush + rec TDs": function (r) { return n0(r.rushing_tds) + n0(r.receiving_tds); }, "Pass + rush + rec yards": function (r) { return n0(r.passing_yards) + n0(r.rushing_yards) + n0(r.receiving_yards); },
    "Sacks": function (r) { return n0(r.def_sacks); }, "Solo tackles": function (r) { return n0(r.def_tackles_solo); },
    "Tackles + assists": function (r) { return n0(r.def_tackles_solo) + n0(r.def_tackles_with_assist) + n0(r.def_tackle_assists); },
    "Tackle assists": function (r) { return n0(r.def_tackles_with_assist) + n0(r.def_tackle_assists); }, "Def interceptions": function (r) { return n0(r.def_interceptions); },
    "Field goals": function (r) { return n0(r.fg_made); }, "Kicking points": function (r) { return 3 * n0(r.fg_made) + n0(r.pat_made); }
  };
  // Market groups for the Players generator's market picker (any label not listed gets its own chip)
  var MARKET_GROUPS = {
    nfl: [["Yards", ["Passing yards", "Rushing yards", "Receiving yards", "Rush + rec yards", "Pass + rush + rec yards"]], ["Receptions", ["Receptions"]],
      ["Touchdowns", ["Anytime TD", "Passing TDs", "Rushing TDs", "Receiving TDs", "Rush + rec TDs"]], ["QB volume", ["Pass attempts", "Completions", "Interceptions thrown"]],
      ["Carries", ["Rush attempts"]], ["Defense", ["Sacks", "Solo tackles", "Tackles + assists", "Tackle assists", "Def interceptions"]], ["Kicking", ["Field goals", "Kicking points"]]],
    nba: [["Points", ["Points"]], ["Rebounds", ["Rebounds"]], ["Assists", ["Assists"]], ["Threes", ["Threes"]], ["Combos", ["Pts + reb + ast"]]]
  };
  function marketGroup(sport, label, td) { var G = MARKET_GROUPS[sport] || []; if (td) label = "Anytime TD"; for (var i = 0; i < G.length; i++) if (G[i][1].indexOf(label) >= 0) return G[i][0]; return label; }
  // ---------- send picks to a sportsbook's bet slip ----------
  // Each leg carries links from The Odds API ({book: url}). FanDuel and DraftKings links can be combined
  // into one parlay link; BetMGM and BetRivers get one link per leg.
  function fixUrl(u, stake) { return u.replace(/\{state\}/g, "mi").replace("{pickType}", "single").replace("{wagerAmount}", stake > 0 ? String(stake) : ""); }
  function betslipLink(legs, book, stake) {
    var urls = legs.map(function (l) { return l.links && l.links[book]; }).filter(Boolean);
    if (!urls.length) return null;
    if (urls.length === 1) return { url: fixUrl(urls[0], stake), n: 1, combined: true };
    if (book === "fanduel") {
      var ps = urls.map(function (u) { var q = u.split("?")[1] || "", m = /marketId=([^&]+)/.exec(q), s = /selectionId=([^&]+)/.exec(q); return m && s ? { m: m[1], s: s[1] } : null; }).filter(Boolean);
      return { url: urls[0].split("?")[0] + "?" + ps.map(function (x, i) { return "marketId[" + i + "]=" + x.m + "&selectionId[" + i + "]=" + x.s; }).join("&"), n: ps.length, combined: true };
    }
    if (book === "draftkings") {
      var ids = urls.map(function (u) { var m = /outcomes=([^&]+)/.exec(u); return m && m[1]; }).filter(Boolean);
      return { url: "https://sportsbook.draftkings.com/?outcomes=" + ids.join("+"), n: ids.length, combined: true };
    }
    return { url: null, n: urls.length, combined: false };
  }
  function legLink(leg, book) { var u = leg.links && leg.links[book]; return u ? fixUrl(u) : null; }
  // ---------- learning from results ----------
  // Every graded leg falls into a category (market + price range). picks.js compares how often each category
  // actually hit with what we estimated and saves a correction factor in calibration.json.
  function bucket(a) { return a <= -250 ? "big fav" : a <= -120 ? "fav" : a < 120 ? "even" : "dog"; }
  function category(leg) {
    var t2 = leg.kind === "g" ? leg.t.replace(/^1/, "") : "", h1 = leg.kind === "g" && leg.t.charAt(0) === "1" ? "1H " : "";
    var mk = leg.kind === "g" ? h1 + (t2.slice(0, 2) === "ml" ? "Moneyline" : t2.slice(0, 2) === "sp" ? "Spread" : "Total") : leg.label + (leg.side === "under" ? " under" : "");
    // flag: injury tag or missed his team's last game; learned separately from healthy players
    return mk + "|" + bucket(leg.a) + (leg.flag ? "|flag" : "");
  }
  function calibrate(p, cat, calib) {
    var c = calib && calib.byCat && calib.byCat[cat];
    if (!c || !c.factor || p === undefined || p === null) return p;
    return Math.min(0.97, Math.max(0.02, p * c.factor));
  }
  // Our estimated chance a whole slip hits, treating legs as independent
  function chance(legs) { var p = 1; for (var i = 0; i < legs.length; i++) { if (legs[i].p === undefined || legs[i].p === null) return null; p *= legs[i].p; } return p; }
  // Slate label in US Eastern time, e.g. "Thursday night", "Sunday", "Monday night"
  // NFL slate label in US Eastern time: "Thu Night", "Sun 9:30 AM", "Sun 1 PM", "Sun 4 PM", "Sun Night", "Mon Night",
  // plus holidays ("Thanksgiving 12:30 PM", "Black Friday", "Christmas 1 PM") and Saturdays
  function slateName(iso) {
    var d = new Date(iso), o = {};
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d).forEach(function (x) { o[x.type] = x.value; });
    var h = +o.hour % 24, m = +o.month, day = +o.day, w = o.weekday;
    var t = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).replace(":00", "");
    var special = m === 11 && w === "Thu" && day >= 22 && day <= 28 ? "Thanksgiving" : m === 11 && w === "Fri" && day >= 23 && day <= 29 ? "Black Friday" : m === 12 && day === 25 ? "Christmas" : null;
    if (special) return special + (h >= 19 ? " Night" : " " + t);
    if (w === "Sun") return h < 12 ? "Sun " + t : h < 15 ? "Sun 1 PM" : h < 19 ? "Sun 4 PM" : "Sun Night";
    return w + (h >= 17 ? " Night" : " " + t);
  }

  // Date label in US Eastern time, e.g. "Thu, Oct 29" (used for daily sports like the NBA)
  function dateName(iso) { return new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" }); }
  // Per-sport settings: how far ahead to show games, how to group them, and whether to show a "Best of the week" row
  // featured: the hometown team that gets its own section on the Parlays page
  var OPTS = { nfl: { featured: "DET", featuredName: "Lions", edges: true }, nba: { windowH: 30, slate: "date", noWeek: true, featured: "DET", featuredName: "Pistons" },
    cfb: { windowH: 192, slate: "cfb", full: true, featured: "MSU", featuredName: "Michigan State" },
    cbb: { windowH: 72, slate: "date", noWeek: true, full: true, featured: "MSU", featuredName: "Michigan State" } };

  // College slates in US Eastern time: "Sat Noon", "Sat 3:30", "Sat Night", "Fri Night", "Tue Night", plus holidays
  function cfbSlate(iso) {
    var d = new Date(iso), o = {};
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23" })
      .formatToParts(d).forEach(function (x) { o[x.type] = x.value; });
    var h = +o.hour % 24, w = o.weekday, m = +o.month, day = +o.day;
    if (m === 11 && w === "Fri" && day >= 23 && day <= 29) w = "Black Friday";
    else if (m === 11 && w === "Thu" && day >= 22 && day <= 28) w = "Thanksgiving";
    if (w === "Sat") return h < 15 ? "Sat Noon" : h < 19 ? "Sat 3:30" : "Sat Night";
    return w + (h >= 17 ? " Night" : " Day");
  }
  // Edge signs (NFL props). From the signal study (HANDOFF "Signal study", Nov 3, 2026): traits that beat or trailed the
  // book's price in every replayed season 2023-25. Each is a few points added to the % after calibration; the book's price
  // stays the backbone. Returns [{pts, t}] in plain English. ctx: {wind, dome, home, tsp (own team's spread), rest, week}
  var EDGE_CAP = 6;
  // How much a player's own record counts vs the book's price: n/(n+HIST_K). Study Nov 3 (174K picks): picks hit at the book's
  // rate whatever the record said; n/(n+15) was the least accurate weight tested, n/(n+120) is within a hair of book-only.
  var HIST_K = 120;
  function edgeSigns(p, side, r, ctx) {
    var S = [], over = side !== "under", un = !over, lab = p.label || "", pr = /Pass|Rece/.test(lab), rec = /Receiv/.test(lab);
    var windy = !ctx.dome && ctx.wind >= 15, breezy = !ctx.dome && ctx.wind >= 10 && ctx.wind < 15, w = ctx.wind;
    // Dec 7 re-test: wind -5 / +4 were too big. Replay 2023-25: wind overs hit 2.0 pts under the % without the sign, unders 2.2 over
    // (4,785 / 1,507 legs); live weeks 11-14 (4 windy games) went the other way. Cut to -2 / +2.
    if (over && windy) S.push({ pts: -2, t: "Wind " + w + " mph: overs fall short in wind" });
    if (over && breezy && pr) S.push({ pts: -1, t: "Wind " + w + " mph: a little drag on passing" });
    if (un && windy) S.push({ pts: 2, t: "Wind " + w + " mph: unders cash more in wind" });
    if (ctx.tsp !== undefined && ctx.tsp !== null && ctx.tsp >= 4.5) S.push(over ? { pts: -2, t: "His team is a " + ctx.tsp + "-pt underdog: overs on dogs trail the book" } : { pts: 2, t: "His team is a " + ctx.tsp + "-pt underdog: unders on dogs beat the book" });
    // Dec 7 re-test: OFF (was +1.5 "Unders on <market> beat the book every replayed season"). With calibration learning these
    // unders, the sign over-shot: replay -0.9 pts vs the % without it (12,623 legs), live weeks 10-14 -0.2, Brier worse in both.
    if (un && /Rushing yards|Receptions|Rush \+ rec/.test(lab) && !p.td) { /* was +1.5 */ }
    if (p.oppF !== undefined && p.oppF !== null) {
      // Dec 7 re-test: OFF (was +1.5). Replay +0.1 vs the % without it (8,846 legs: the sign added nothing), live weeks 10-14 -2.9 (856 legs).
      if (un && p.oppF < 0.98) { /* was +1.5: "<opp> allow less than average here" */ }
      // Dec 2 review: OFF. Overs vs a soft defense hit 4.8 pts BELOW the % before signs (4,302 legs, below every week 9-12).
      if (over && p.oppF > 1.01) { /* was +1: "<opp> allow more than average here" */ }
    }
    // Dec 2 review: the three "plus" signs on overs (soft defense, rest, home) are OFF. Live weeks 9-12 they ran -4.8 / -4.2 / -1.3
    // vs the % before signs while overs ran cold overall; removing all three improved Brier in every out-of-sample split
    // (train 9-11 test 12: -0.44e-3; train 9-10 test 11-12: -0.42e-3). The minus signs on overs keep working and stay.
    // Re-test with the rest of the signs after the season (replay 2023-25 said +1.2 / +1.9 / +0.9).
    if (over && ctx.rest >= 8 && ctx.rest <= 10) { /* was +1.5: "N days of rest: rested players clear overs more" */ }
    // Dec 7 re-test: home is back ON at +1. Replay +2.8 pts vs the % without it (39,286 legs, Brier better all 3 seasons); live
    // weeks 10-14 +1.2 (5,021 legs, Brier better weeks 11-14). Soft defense and rest stay off (replay +3.3/+2.9, live -1.1/-0.6).
    if (over && ctx.home === true) S.push({ pts: 1, t: "At home: overs do a little better at home" });
    // Dec 7 re-test: OFF (was -1.5 "Away, outdoors"). Replay +0.4 vs the % without it (24,546 legs, Brier worse all 3 seasons), live +0.4.
    if (over && ctx.home === false && !ctx.dome && ctx.wind !== undefined) { /* was -1.5 */ }
    if (over && pr && p.pass3 >= 0.61) S.push({ pts: -2, t: "His team passes on " + Math.round(100 * p.pass3) + "% of plays lately; that usually cools off" });
    if (over && rec && p.tgt3 >= 0.2) S.push({ pts: -1.5, t: "Star target (" + Math.round(100 * p.tgt3) + "% of targets): the public bets his overs, so the price is tight" });
    if ((ctx.week && ctx.week <= 4) || (p.gp !== undefined && p.gp !== null && p.gp <= 2)) S.push({ pts: -1, t: "Early season: fewer games to go on, picks run a little worse" });
    if (r && r.p !== undefined && ctx.imp !== undefined && (over ? r.p : 1 - r.p) - ctx.imp >= 0.12) S.push({ pts: -1, t: "His record says much more than the book does; when they disagree this much, the book is usually right" });
    if (p.missedLast) S.push({ pts: -1.5, t: "Missed his team's last game" });
    // Dec 3 test: when the game total has risen 1+ since the line opened, player unders trail. Replay 2023-25 (opening lines pulled
    // Dec 2): -2.8 pts vs our % (4,321 legs, 204 games; -3.0 / -3.6 / -0.5 by season), -4.1 when it rose 3+; live weeks 9-12 a -2
    // sign improved Brier 3 of 4 weeks. Set a little below the measured gap.
    if (un && !p.td && ctx.totMove != null && ctx.totMove >= 1) S.push({ pts: -1.5, t: "The game total has gone up " + ctx.totMove + " since it opened: the market expects more scoring, and unders trail when that happens" });
    // Line movement since the opening number (build-data keeps the first main line seen each week)
    var O = p.open; if (O && ctx.mainLine !== undefined && ctx.mainLine !== null && !p.td) {
      var dir = over ? 1 : -1, mv = (ctx.mainLine - O.line) * dir;
      // Nov 9 review: "moved toward the OVER" failed the every-season rule (replay 2024 +3.7, 2025 -0.8) and live week 9 (overs
      // hit 41% when the line rose, 113 lines), so it no longer adds points. Toward the under (+2.5/+1.6 in the replay) stays.
      // Nov 16 review: both "main number moved" signs are OFF (0 pts). Weeks 9-10 live, 2,567 legs: before the signs, legs where
      // the number moved against us hit 4.4 / 0.4 pts ABOVE our % and toward-the-under legs -1.5 / +0.3; removing them improved
      // Brier both weeks (.23533 -> .23485, .24341 -> .24323). The 2024-25 replay said the opposite, so re-test at week 13 and
      // after the 2023 opening pull. The if/else shape is kept so "Price drifted" still fires exactly as before.
      if (mv > 0 && !over) { /* was +1.5: "Main number moved ... the market leans this way" */ }
      else if (mv < 0) { /* was -1.5: "Main number moved ... the market leans the other way" */ }
      else if (r && r.line === O.line && ctx.closeA !== undefined && (over ? O.a : O.u) !== undefined) { var d = (1 / dec(ctx.closeA) - 1 / dec(over ? O.a : O.u)) * 100;
        if (d <= -3) S.push({ pts: -1.5, t: "Price drifted " + Math.abs(d).toFixed(0) + " pts against this side since it opened (" + amFromDec(dec(over ? O.a : O.u)) + " \u2192 " + amFromDec(dec(ctx.closeA)) + ")" }); } }
    return S;
  }
  function edgeTotal(S) { var x = 0; S.forEach(function (e) { x += e.pts; }); return Math.max(-EDGE_CAP, Math.min(EDGE_CAP, x)); }
  function make(odds, data, book, now, opts) {
    opts = opts || {};
    var G = [], P = [];
    // Parlays only use games that haven't kicked off (the site passes upcomingOnly; Node point-in-time builds don't)
    function up(g) { return !(opts && opts.upcomingOnly) || +new Date(g.t) > Date.now(); }
    // ---------- live legs (started games) ----------
    // A started game can stay in a later parlay only as a moneyline on the team ESPN's live win % still likes (opts.live = {eventId: {state, wp:{a,h}, hs, as, detail, at}}).
    // The chance IS ESPN's live win % (no pre-game model, no history); the price is an estimate from that % with a normal live cut, so the app's own live price will differ.
    // Pre-game spreads, totals and props of a started game are never offered (their numbers are gone once the game starts).
    // Live chance for one side: the LOWER of ESPN's live win % and the live sportsbook price with its cut removed
    // (g.live.odds = {at, books:{fanduel:{a,h}}}, from live.json, used only when under LIVE_PRICE_AGE old).
    // Price = this book's real live price when we have it, else an estimate from the win %.
    function liveInfo(g, side) { var L = g.live; if (!L || L.state !== "in" || !L.wp || Date.now() - (L.at || 0) >= LIVE_MAX_AGE) return null;
      var wp = L.wp[side]; if (wp === undefined || wp === null) return null;
      var O = L.odds, fresh = O && O.books && Date.now() - +new Date(O.at) < LIVE_PRICE_AGE, px = null, a = null, nv = null, bk = null;
      if (fresh) { px = {}; Object.keys(O.books).forEach(function (k) { var b = O.books[k]; if (b && b[side] !== undefined) px[k] = b[side]; });
        var mine = O.books[book] ? book : O.books.fanduel ? "fanduel" : Object.keys(O.books)[0], b = mine && O.books[mine];
        if (b && b.a !== undefined && b.h !== undefined) { bk = mine; a = b[side]; var pa = 1 / dec(b.a), ph = 1 / dec(b.h); nv = (side === "a" ? pa : ph) / (pa + ph); }
        if (!Object.keys(px).length) px = null; }
      var p = nv === null ? wp : Math.min(wp, nv);
      return { p: p, wp: wp, nv: nv, a: a === null ? liveA(wp) : a, real: a !== null, book: bk, px: px, at: fresh ? O.at : null }; }
    function liveOK(g, side) { var I = liveInfo(g, side); return !!I && I.p >= LIVE_MIN; }
    function liveSide(g) { var a = liveOK(g, "a"), h = liveOK(g, "h"); if (a && h) return liveInfo(g, "h").p >= liveInfo(g, "a").p ? "h" : "a"; return h ? "h" : a ? "a" : null; }
    function liveGame(g) { return !up(g) && !!liveSide(g); }
    // Team display name: college uses the school (and AP rank) from ESPN; pro leagues use the nickname
    function tname(full) { return (data && data.names && data.names[full]) || (opts.full ? full : nick(full)); }
    var wk = now + (opts.windowH || 168) * 36e5;
    // ---------- games ----------
    ((odds && odds.lines) || []).filter(function (e) { var t = new Date(e.commence_time); return e.bookmakers && e.bookmakers.length && t < wk && t > now - 4 * 36e5; })
      .sort(function (a, b) { return new Date(a.commence_time) - new Date(b.commence_time); }).forEach(function (e) {
        var bk = e.bookmakers.filter(function (b) { return b.key === book; })[0], alt = !bk;
        if (!bk) bk = e.bookmakers.filter(function (b) { return b.key === "fanduel"; })[0] || e.bookmakers[0];
        function mk(k) { return (bk.markets || []).filter(function (m) { return m.key === k; })[0]; }
        function oc(m, n) { return m && m.outcomes.filter(function (o) { return o.name === n; })[0]; }
        var h = mk("h2h"), s = mk("spreads"), t = mk("totals"); if (!h || !s || !t) return;
        var A = tname(e.away_team), H = tname(e.home_team), as = oc(s, e.away_team), hs = oc(s, e.home_team), ov = oc(t, "Over"), un = oc(t, "Under");
        if (!as || !hs || !ov || !un || !oc(h, e.away_team) || !oc(h, e.home_team)) return;
        // Fair chance from this book's two-way prices (vig removed)
        function nv(x, y) { var px = 1 / dec(x), py = 1 / dec(y); return px / (px + py); }
        // Best price for the same side at the same number across the four books
        function best(mkey, name, pt, mine) {
          var px = {}; px[bk.key] = mine; // px = every book's price for this side at this number
          var b = { a: mine, book: bk.title, px: px };
          e.bookmakers.forEach(function (o) {
            if (BOOKS.indexOf(o.key) < 0) return;
            var m = (o.markets || []).filter(function (x) { return x.key === mkey; })[0]; if (!m) return;
            var oc2 = m.outcomes.filter(function (x) { return x.name === name && (pt === undefined || x.point === pt); })[0];
            if (!oc2) return; px[o.key] = oc2.price;
            if (dec(oc2.price) > dec(b.a)) { b.a = oc2.price; b.book = o.title; }
          });
          return b;
        }
        var mlA = oc(h, e.away_team).price, mlH = oc(h, e.home_team).price;
        var raw = { "sp-a": nv(as.price, hs.price), "sp-h": nv(hs.price, as.price), "ml-a": nv(mlA, mlH), "ml-h": nv(mlH, mlA), "ov": nv(ov.price, un.price), "un": nv(un.price, ov.price) };
        // Dec 11 review: tried capping game-line corrections so they could only lower the no-vig % (a 52% spread was showing 56%).
        // The 2023-25 replay did worse with the cap (all parlay types -2.9% vs -1.0% without), so it is NOT applied; the steadier
        // K=200 learning in picks.js and the 70% floor on the Lock card handle that case instead.
        function cg(pp, t, a) { return calibrate(pp, category({ kind: "g", t: t, a: a }), opts.calib); }
        // Each book's add-to-bet-slip link for each side
        function fl(mkey, name) {
          var out = {};
          e.bookmakers.forEach(function (b2) { var m = (b2.markets || []).filter(function (x) { return x.key === mkey; })[0], o = m && m.outcomes.filter(function (x) { return x.name === name; })[0]; if (o && o.link) out[b2.key] = o.link; });
          return out;
        }
        // First-half lines (college basketball): spreads_h1 / totals_h1, pulled for a handful of games a day
        var h1s = mk("spreads_h1"), h1t = mk("totals_h1"), H1 = null;
        if (h1s && h1t) { var a1 = oc(h1s, e.away_team), b1 = oc(h1s, e.home_team), o1 = oc(h1t, "Over"), u1 = oc(h1t, "Under");
          if (a1 && b1 && o1 && u1) H1 = { "1sp-a": [a1, b1, "spreads_h1", e.away_team, A + " 1H " + (a1.point > 0 ? "+" : "") + a1.point], "1sp-h": [b1, a1, "spreads_h1", e.home_team, H + " 1H " + (b1.point > 0 ? "+" : "") + b1.point],
            "1ov": [o1, u1, "totals_h1", "Over", A + "/" + H + " 1H over " + o1.point], "1un": [u1, o1, "totals_h1", "Under", A + "/" + H + " 1H under " + u1.point] }; }
        var lk = { "sp-a": fl("spreads", e.away_team), "sp-h": fl("spreads", e.home_team), "ml-a": fl("h2h", e.away_team), "ml-h": fl("h2h", e.home_team), "ov": fl("totals", "Over"), "un": fl("totals", "Under") };
        G.push({ id: e.id, t: e.commence_time, away: A, home: H, alt: alt ? bk.title : null, total: ov.point, p0: raw, links: lk,
          live: opts.live && opts.live[e.id] && +new Date(e.commence_time) <= Date.now() ? opts.live[e.id] : null,
          p: { "sp-a": cg(nv(as.price, hs.price), "sp-a", as.price), "sp-h": cg(nv(hs.price, as.price), "sp-h", hs.price), "ml-a": cg(nv(mlA, mlH), "ml-a", mlA), "ml-h": cg(nv(mlH, mlA), "ml-h", mlH), "ov": cg(nv(ov.price, un.price), "ov", ov.price), "un": cg(nv(un.price, ov.price), "un", un.price) },
          best: { "sp-a": best("spreads", e.away_team, as.point, as.price), "sp-h": best("spreads", e.home_team, hs.point, hs.price),
            "ml-a": best("h2h", e.away_team, undefined, mlA), "ml-h": best("h2h", e.home_team, undefined, mlH),
            "ov": best("totals", "Over", ov.point, ov.price), "un": best("totals", "Under", un.point, un.price) },
          legs: {
          "sp-a": { n: A + " " + (as.point > 0 ? "+" : "") + as.point, a: as.price, pt: as.point },
          "sp-h": { n: H + " " + (hs.point > 0 ? "+" : "") + hs.point, a: hs.price, pt: hs.point },
          "ml-a": { n: A + " ML", a: oc(h, e.away_team).price },
          "ml-h": { n: H + " ML", a: oc(h, e.home_team).price },
          "ov": { n: A + "/" + H + " over " + ov.point, a: ov.price, pt: ov.point },
          "un": { n: A + "/" + H + " under " + un.point, a: un.price, pt: un.point } } });
        if (H1) { var gg = G[G.length - 1]; gg.h1 = true;
          for (var t1 in H1) { var X = H1[t1], q = nv(X[0].price, X[1].price);
            gg.legs[t1] = { n: X[4], a: X[0].price, pt: X[0].point }; gg.p0[t1] = q; gg.p[t1] = cg(q, t1, X[0].price);
            gg.best[t1] = best(X[2], X[3], X[0].point, X[0].price); gg.links[t1] = fl(X[2], X[3]); } }
      });
    function gkey(g, t) { var h = t.charAt(0) === "1" ? "1" : "", u = t.replace(/^1/, ""); return "G|" + g.id + "|" + h + (u.slice(0, 2) === "sp" ? "sp" : u.slice(0, 2) === "ml" ? "ml" : "tot"); }
    function gameLeg(g, t) { var L = g.legs[t], side = t === "ml-a" ? "a" : t === "ml-h" ? "h" : null;
      if (side && g.live && liveOK(g, side)) { var I = liveInfo(g, side);
        return { k: gkey(g, t), kind: "g", t: t, n: L.n, a: I.a, ev: g.id, time: g.t, p: I.p, p0: I.p, best: null, px: I.px, links: null,
          live: { wp: I.wp, nv: I.nv, real: I.real, book: I.book, pat: I.at, hs: g.live.hs, as: g.live.as, ha: g.live.ha, aa: g.live.aa, detail: g.live.detail, at: g.live.at } }; }
      return { k: gkey(g, t), kind: "g", t: t, n: L.n, a: L.a, pt: L.pt, ev: g.id, time: g.t, p: g.p[t], p0: g.p0[t], best: g.best[t], px: g.best[t] ? g.best[t].px : null, links: g.links[t] }; }

    // ---------- props ----------
    var live = {}; G.forEach(function (g) { live[g.id] = g; });
    ((data && data.props) || []).forEach(function (p) {
      var g = live[p.event]; if (!g) return;
      // Healthy = no injury designation and played in his team's last game. Only healthy players go in auto parlays.
      // Dec 11: opts.out = {normalized name: {s: status, d: date}} from ESPN's game page, read on the phone (the site's status check).
      // Anyone ESPN lists Out, Doubtful or on a reserve list is treated like an injury-tagged player: rated, flagged, never in auto parlays.
      var es = opts.out && opts.out[nameKey(p.player)], esOut = !!(es && /out|doubtful|reserve|suspen|unable/i.test(es.s || ""));
      var healthy = !p.injury && !p.missedLast && !esOut, flag = healthy ? undefined : 1;
      var gm = (data && data.games && data.games[p.event]) || {}, Wx = gm.weather || {}, isHome = p.team && gm.home ? gm.home === p.team : undefined;
      var mainR = (p.ladder || []).filter(function (x) { return x.under && x.under[book] !== undefined; })[0];
      var ectx = opts.edges ? { wind: Wx.wind === undefined || Wx.wind === null ? undefined : +Wx.wind, dome: Wx.roof === "dome", home: isHome, tsp: isHome === undefined ? null : g.legs[isHome ? "sp-h" : "sp-a"].pt,
        rest: gm.rest && p.team ? gm.rest[p.team] : null, week: gm.week, mainLine: mainR ? mainR.line : null,
        totMove: gm.open && gm.now && gm.open.total != null && gm.now.total != null ? gm.now.total - gm.open.total : null } : null;
      var rungs = p.ladder.filter(function (r) { return r.prices[book] !== undefined; }).map(function (r) {
        // Blend the player's history with the book's own price (less history = lean more on the book)
        var a = r.prices[book], pa, ev = null, fair = null;
        var p0;
        var ua = r.under ? r.under[book] : undefined, pu, pu0;
        var sg = null, sgU = null, pc, pcU;
        // Dec 11 review: a main line has both prices, so take the book's cut out exactly (over / (over + under)) instead of a flat 4.5%.
        // Measured Dec 11 on two-sided props: FanDuel 6.7%, DraftKings 5.9%, BetMGM 7.1%, BetRivers 7.4%. Alt lines (one price) keep 4.5% + calibration.
        var two = ua !== undefined, io = 1 / dec(a), iu = two ? 1 / dec(ua) : 0;
        if (r.p !== undefined && ua !== undefined) { var impU = iu / (io + iu), wu = r.n / (r.n + HIST_K); pu0 = wu * (1 - r.p) + (1 - wu) * impU; pu = calibrate(pu0, category({ kind: "p", label: p.label, a: ua, side: "under", flag: flag }), opts.calib); pcU = pu;
          if (ectx) { sgU = edgeSigns(p, "under", r, Object.assign({ imp: impU, closeA: ua }, ectx)); pcU = pu; pu = Math.max(0.02, Math.min(0.97, pu + edgeTotal(sgU) / 100)); } }
        if (r.p !== undefined) { var imp = two ? io / (io + iu) : io / 1.045, w = r.n / (r.n + HIST_K); pa = w * r.p + (1 - w) * imp; p0 = pa;
          pa = calibrate(pa, category({ kind: "p", label: p.label, a: a, flag: flag }), opts.calib);
          // the two sides of one line can't add to more than 100%: if the separate corrections pushed them over, scale both back
          if (two && pcU !== undefined && pa + pcU > 1) { var sc = 1 / (pa + pcU), puN = pcU * sc; pa = pa * sc; pu = Math.max(0.02, Math.min(0.97, puN + (sgU ? edgeTotal(sgU) / 100 : 0))); pcU = puN; }
          if (ectx) { sg = edgeSigns(p, "over", r, Object.assign({ imp: imp, closeA: a }, ectx)); pc = pa; pa = Math.max(0.02, Math.min(0.97, pa + edgeTotal(sg) / 100)); }
          ev = pa * dec(a) - 1; fair = pa >= 0.5 ? Math.round(-100 * pa / (1 - pa)) : Math.round(100 * (1 - pa) / pa); }
        var b = { a: a, book: BOOK_NAMES[book] || book };
        BOOKS.forEach(function (k) { var x = r.prices[k]; if (x !== undefined && dec(x) > dec(b.a)) b = { a: x, book: BOOK_NAMES[k] }; });
        return { line: r.line, a: a, p: pa, p0: p0, pc: pc, sg: sg, hits: r.hits, n: r.n, since: r.since, vs: r.vs, fair: fair, ev: ev, best: b, links: r.links || (r.fd ? { fanduel: r.fd } : null), under: ua, pu: pu, pu0: pu0, pcU: pcU, sgU: sgU, px: r.prices, pxU: r.under || null };
      });
      if (!rungs.length) return;
      P.push({ id: p.event + "|" + p.player + "|" + p.label, ev: p.event, g: g, player: p.player, team: p.team, opp: p.opp, oppF: p.oppF, windF: p.windF, injury: p.injury, missedLast: p.missedLast, healthy: healthy, status: es ? es.s : null, role: p.role, gp: p.gp, tgt3: p.tgt3, pass3: p.pass3,
        label: p.label, td: p.td, avg: p.avg, recent: p.recent, rungs: rungs,
        best: Math.max.apply(null, rungs.map(function (r) { return r.ev === null || r.n < 6 || r.a > 400 ? -9 : r.ev; })),
        top: Math.max.apply(null, rungs.map(function (r) { return r.p || 0; })) });
    });
    function rungName(p, r) { return p.player + (p.td ? " anytime TD" : " " + (r.line + 0.5) + "+ " + unit(p.label, r.line + 0.5)); }
    // The under side of a main line (only main lines have an under price)
    function underLeg(p, r) { if (r.under === undefined || r.pu === undefined) return null;
      return { k: "P|" + p.id + "|u", kind: "p", side: "under", since: r.since ? [r.since[1] - r.since[0], r.since[1]] : r.since, line: r.line, n: p.player + " under " + r.line + " " + unit(p.label, r.line), a: r.under, ev: p.ev, time: p.g.t, player: p.player, team: p.team, label: p.label, td: false, p: r.pu, p0: r.pu0, pc: r.pcU, sg: r.sgU, px: r.pxU, best: { a: r.under, book: BOOK_NAMES[book] || book }, links: null }; }
    function propLeg(p, r) { return { k: "P|" + p.id, kind: "p", since: r.since, line: r.line, n: rungName(p, r), a: r.a, ev: p.ev, time: p.g.t, player: p.player, team: p.team, label: p.label, td: p.td, p: r.p, p0: r.p0, pc: r.pc, sg: r.sg, px: r.px, best: r.best, links: r.links }; }

    // Dec 11 review. (1) Regulars only in the safest parlays: high-% overs on starters said 76.9% and hit 75.0% (1,162 report-card
    // picks, weeks 9-13); non-starters said 74.9% and hit 65.7% (271); under 50% of snaps hit 65%. A regular = first on the depth
    // chart and 40%+ of snaps this season, or 50%+ of snaps in 80%+ of his games (4+ games). No role data (other sports) = allowed.
    function regular(p) { var R = p.role; if (!R || !/^(QB|RB|FB|WR|TE)$/.test(R.pos || "") || R.gp == null) return true;
      if (R.gp === 0) return false;
      if (R.st) return R.sa == null || R.sa >= 0.4;
      return R.gp >= 4 && R.g50 != null && R.g50 / R.gp >= 0.8; }
    // (2) Apps agree: when FanDuel and DraftKings are 4+ points apart on the same favorite it hit 51% with both prices near 67%
    // (225 picks; 46% in the first half of the sample, 57% in the second). Usually news one price hasn't caught up with.
    function appsAgree(r) { var x = r.px || {}, f = x.fanduel, d = x.draftkings; if (f === undefined || d === undefined) return true; return Math.abs(1 / dec(f) - 1 / dec(d)) < 0.04; }
    function solid(p, r) { return regular(p) && appsAgree(r); }

    // ---------- presets ----------
    function favSide(g) { return g.legs["ml-h"].a <= g.legs["ml-a"].a ? "h" : "a"; }
    function gamePresets() {
      // Skip moneylines so lopsided they barely pay (common in college)
      var GU = G.filter(up), GL = G.filter(liveGame);
      var fav = GU.map(function (g) { var s = favSide(g); return { g: g, s: s, ml: g.legs["ml-" + s].a }; })
        .concat(GL.map(function (g) { var s = liveSide(g); return { g: g, s: s, ml: liveInfo(g, s).a, live: true }; })) // started games: the live leader, at its live chance
        .filter(function (f) { return f.ml >= -1000; }).sort(function (a, b) { return a.ml - b.ml; });
      var favSP = fav.filter(function (f) { return !f.live; }); // spreads are pre-game numbers, so never for a started game
      var low = GU.slice().sort(function (a, b) { return a.total - b.total; }), out = [];
      function add(n, d, l, need) { if (l.length >= need) out.push({ n: n, d: d, l: l }); }
      add("The Safe 3", "Three biggest moneyline favorites", fav.slice(0, 3).map(function (f) { return gameLeg(f.g, "ml-" + f.s); }), 3);
      add("Favorites Trio", "Next tier of moneyline favorites", fav.slice(3, 6).map(function (f) { return gameLeg(f.g, "ml-" + f.s); }), 3);
      add("Spread Trio", "Favorites laying points", favSP.slice(6, 9).map(function (f) { return gameLeg(f.g, "sp-" + f.s); }), 3);
      add("Unders Special", "Three lowest game totals", low.slice(0, 3).map(function (g) { return gameLeg(g, "un"); }), 3);
      add("Longshot 4-Leg", "Closer lines, bigger payout", fav.slice(9, 13).map(function (f) { return gameLeg(f.g, "ml-" + f.s); }), 4);
      return out;
    }
    function playerPresets() {
      var c = []; P.forEach(function (p) { if (p.healthy && up(p.g)) p.rungs.forEach(function (r) { if (r.p !== undefined) c.push({ p: p, r: r }); }); });
      function pickN(arr, n) {
        var used = {}, games = {}, out = [];
        arr.forEach(function (x) { if (out.length < n && !used[x.p.player] && !games[x.p.ev]) { used[x.p.player] = 1; games[x.p.ev] = 1; out.push(propLeg(x.p, x.r)); } });
        arr.forEach(function (x) { if (out.length < n && !used[x.p.player]) { used[x.p.player] = 1; out.push(propLeg(x.p, x.r)); } });
        return out;
      }
      var out = []; function add(n, d, l, need) { if (l.length >= need) out.push({ n: n, d: d, l: l }); }
      add("High-Floor 3", "Highest hit % at a fair price", pickN(c.filter(function (x) { return solid(x.p, x.r) && x.r.a <= -120 && x.r.a >= -350 && !x.p.td; }).sort(function (a, b) { return b.r.p - a.r.p; }), 3), 3);
      add("Best Value 3", "Our estimate beats the price most", pickN(c.filter(function (x) { return solid(x.p, x.r) && x.r.p >= 0.5 && x.r.n >= 6 && x.r.a <= 150; }).sort(function (a, b) { return b.r.ev - a.r.ev; }), 3), 3);
      add("TD Trio", "Likeliest anytime TD scorers", pickN(c.filter(function (x) { return solid(x.p, x.r) && x.p.td && x.r.n >= 6; }).sort(function (a, b) { return b.r.p - a.r.p; }), 3), 3);
      add("Yardage 4-Leg", "Solid hit rates, plus-ish prices", pickN(c.filter(function (x) { return solid(x.p, x.r) && !x.p.td && x.r.p >= 0.5 && x.r.n >= 6 && x.r.a >= -200 && x.r.a <= 130; }).sort(function (a, b) { return b.r.ev - a.r.ev; }), 4), 4);
      return out;
    }

    // ---------- mixed slips (game lines + props) ----------
    // Each candidate: {leg, who (one leg per player / per game market), ev, ...}
    function poolFor(ids, team) {
      var set = {}; ids.forEach(function (i) { set[i] = 1; });
      var props = []; P.forEach(function (p) {
        if (!set[p.ev] || (team && p.team !== team) || !p.healthy || !up(p.g)) return;
        p.rungs.forEach(function (r) { if (r.p !== undefined && r.n >= 6) props.push({ leg: propLeg(p, r), who: p.player, ev: p.ev, p: r.p, a: r.a, e: r.ev, td: p.td, ok: solid(p, r) }); });
      });
      var gs = G.filter(function (g) { return set[g.id] && up(g); }), gsL = G.filter(function (g) { return set[g.id] && liveGame(g); });
      function gl(g, t) { var L = gameLeg(g, t); return { leg: L, who: "G|" + g.id + "|" + (t === "ov" || t === "un" ? "tot" : "side"), ev: g.id, a: L.a, p: L.p }; }
      var by = function (f) { return function (a, b) { return f(b) - f(a); }; };
      function sideOf(g, abbr) { var m = data && data.games[g.id]; return m && m.home === abbr ? "h" : "a"; }
      return {
        floors: props.filter(function (x) { return x.ok && !x.td && x.a <= -120 && x.a >= -350; }).sort(by(function (x) { return x.p; })),
        value: props.filter(function (x) { return x.ok && x.p >= 0.45 && x.a <= 150; }).sort(by(function (x) { return x.e; })),
        plus: props.filter(function (x) { return x.ok && x.p >= 0.4 && x.a >= 100 && x.a <= 180; }).sort(by(function (x) { return x.e; })),
        tds: props.filter(function (x) { return x.ok && x.td; }).sort(by(function (x) { return x.p; })),
        mid: props.filter(function (x) { return x.ok && !x.td && x.p >= 0.55 && x.p <= 0.8 && x.a >= -250; }).sort(by(function (x) { return x.e; })),
        favML: gs.map(function (g) { return gl(g, "ml-" + favSide(g)); }).concat(gsL.map(function (g) { return gl(g, "ml-" + liveSide(g)); })).sort(function (a, b) { return a.a - b.a; }),
        favSP: gs.map(function (g) { return gl(g, "sp-" + favSide(g)); }).sort(function (a, b) { return a.leg.a - b.leg.a; }),
        over: gs.map(function (g) { return gl(g, "ov"); }),
        side: function (g, abbr) { var s = sideOf(g, abbr); return gl(g, (favSide(g) === s ? "ml-" : "sp-") + s); },
        teamSP: function (g, abbr) { return gl(g, "sp-" + sideOf(g, abbr)); }
      };
    }
    // parts: [[candidates, count], ...]. oneGame: no two legs from the same game
    function mkSlip(n, d, parts, oneGame) {
      var who = {}, evs = {}, legs = [];
      for (var i = 0; i < parts.length; i++) {
        var c = parts[i][0], need = parts[i][1], got = 0;
        for (var j = 0; j < c.length && got < need; j++) { var x = c[j]; if (who[x.who] || (oneGame && evs[x.ev])) continue; who[x.who] = 1; evs[x.ev] = 1; legs.push(x.leg); got++; }
        if (got < need) return null;
      }
      return { n: n, d: d, l: legs };
    }
    function slateSlips(ids) {
      var Q = poolFor(ids), out = [];
      function add(s) { if (s) out.push(s); }
      if (ids.length >= 4) {
        add(mkSlip("Safe 4", "Biggest favorite plus three high-floor props", [[Q.favML, 1], [Q.floors, 3]], true));
        add(mkSlip("Favorites + Floors 5", "Three favorites, two high-floor props", [[Q.favML, 3], [Q.floors, 2]], true));
        add(mkSlip("Value 3", "Props where our estimate beats the price most", [[Q.value, 3]], true));
        add(mkSlip("TDs + Spreads", "Two likely TD scorers, two favorites to cover", [[Q.tds, 2], [Q.favSP, 2]], true));
        add(mkSlip("Longshot 5", "Plus-money props and favorites to cover", [[Q.plus, 3], [Q.favSP, 2]], true));
      } else {
        add(mkSlip("Favorite Control", "Favorite wins, plus a TD and a high-floor prop", [[Q.favML, 1], [Q.tds, 1], [Q.floors, 1]], false));
        add(mkSlip("High Floor", "Three props with the best hit rates", [[Q.floors, 3]], false));
        add(mkSlip("Value", "Best-value props in this game", [[Q.value, 3]], false));
        add(mkSlip("Shootout", "Over plus three yardage overs", [[Q.over, 1], [Q.mid, 3]], false));
      }
      return out;
    }
    function teamSlips(abbr, gid) {
      // gid picks one of the team's games (college teams can have two in the window); default is the next one
      var mine = G.filter(function (x) { var m = data && data.games[x.id]; return m && (m.home === abbr || m.away === abbr); });
      var g = (gid && mine.filter(function (x) { return x.id === gid; })[0]) || mine.filter(up)[0] || mine[0];
      var myIds = {}; mine.forEach(function (x) { myIds[x.id] = 1; });
      if (!g) return { g: null, l: [] };
      if (!up(g)) return { g: g, l: [] }; // already kicked off: nothing to bet pre-game
      var Q = poolFor([g.id], abbr), out = [], nm = g[data.games[g.id].home === abbr ? "home" : "away"];
      function add(s) { if (s) out.push(s); }
      var safeTD = Q.tds.filter(function (x) { return x.a <= -110; });
      if (safeTD.length) add(mkSlip(nm + " Safe", "Win or cover, a likely TD and two high-floor props", [[[Q.side(g, abbr)], 1], [safeTD, 1], [Q.floors, 2]], false));
      else add(mkSlip(nm + " Safe", "Win or cover plus three high-floor " + nm + " props", [[[Q.side(g, abbr)], 1], [Q.floors, 3]], false));
      add(mkSlip(nm + " Shootout", "Game over plus three " + nm + " stat overs", [[Q.over, 1], [Q.mid, 3]], false));
      add(mkSlip(nm + " Long Shot", "Cover plus three plus-money " + nm + " props", [[[Q.teamSP(g, abbr)], 1], [Q.plus, 3]], false));
      // No player props (college): pair the team with the best game lines from other games
      if (!out.length) {
        var A = poolFor(G.map(function (x) { return x.id; }));
        var others = function (arr) { return arr.filter(function (x) { return !myIds[x.ev] && x.a >= -600; }); };
        add(mkSlip(nm + " + Favorites", nm + " plus the two safest favorites on the board", [[[Q.side(g, abbr)], 1], [others(A.favML), 2]], true));
        add(mkSlip(nm + " Cover + Total", nm + " to cover and the game total, same game", [[[Q.teamSP(g, abbr)], 1], [Q.over, 1]], false));
        add(mkSlip(nm + " Long Shot", nm + " to cover plus three other favorites to cover", [[[Q.teamSP(g, abbr)], 1], [others(A.favSP), 3]], true));
      }
      return { g: g, l: out };
    }
    function slates() {
      var groups = [], idx = {};
      G.forEach(function (g) {
        var k = opts.slate === "date" ? dateName(g.t) : opts.slate === "cfb" ? cfbSlate(g.t) : slateName(g.t);
        // College: games more than 7 days out get their date in the name so they don't merge with this week's slot
        if ((opts.slate === "cfb" ? +new Date(g.t) - now > 7 * 864e5 : opts.slate !== "date" && +new Date(g.t) - now > 5 * 864e5)) k += " " + new Date(g.t).toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "America/New_York" });
        if (!(k in idx)) { idx[k] = groups.length; groups.push({ k: k, g: [] }); } groups[idx[k]].g.push(g); });
      // soonest first, so anything a week or more away ends up at the end
      groups.forEach(function (x) { x.g.sort(function (a, b) { return new Date(a.t) - new Date(b.t); }); });
      groups.sort(function (a, b) { return new Date(a.g[0].t) - new Date(b.g[0].t); });
      return groups;
    }
    // ---------- most likely to hit ----------
    // Every healthy rated prop rung and every game side, with our win chance. One leg per game.
    function likelyPool() {
      var c = [];
      P.forEach(function (p) { if (!p.healthy || !up(p.g)) return; p.rungs.forEach(function (r) { if (r.p !== undefined && r.n >= 6 && r.a >= -400 && r.a <= 200 && solid(p, r)) c.push({ leg: propLeg(p, r), who: p.player, ev: p.ev, p: r.p, a: r.a }); }); });
      G.forEach(function (g) {
        if (up(g)) ["ml-a", "ml-h", "sp-a", "sp-h", "ov", "un"].forEach(function (t) { var a = g.legs[t].a; if (a >= -400 && a <= 200) c.push({ leg: gameLeg(g, t), who: "G|" + g.id, ev: g.id, p: g.p[t], a: a }); });
        else ["ml-a", "ml-h"].forEach(function (t) { if (!liveOK(g, t === "ml-a" ? "a" : "h")) return; var L = gameLeg(g, t); if (L.a >= -400 && L.a <= 200) c.push({ leg: L, who: "G|" + g.id, ev: g.id, p: L.p, a: L.a }); }); // started: live moneyline only
      });
      return c;
    }
    // Search small combinations for the slip with the highest chance that still pays at least `target` (decimal odds).
    // minK (optional, default 2): fewest picks a card may have. The site always uses 2; backtest/cost-test.js also tries 1.
    function bestCombo(c, target, maxK, sameGame, minK) {
      // Candidates: the 25 likeliest legs plus the 25 that add the most payout per unit of risk
      var eff = function (x) { return -Math.log(x.p) / Math.log(dec(x.a)); };
      var byP = c.slice().sort(function (x, y) { return y.p - x.p; }).slice(0, 25);
      var byE = c.filter(function (x) { return dec(x.a) > 1.3; }).sort(function (x, y) { return eff(x) - eff(y); }).slice(0, 25);
      var pool = [], seenL = {}; byP.concat(byE).forEach(function (x) { var k = x.leg.k + "|" + x.leg.t + "|" + x.leg.line; if (!seenL[k]) { seenL[k] = 1; pool.push(x); } });
      pool.sort(function (x, y) { return y.p - x.p; });
      var best = null, bestP = 0;
      function ok(sel) { var who = {}, evs = {}; for (var i = 0; i < sel.length; i++) { if (who[sel[i].who] || (!sameGame && evs[sel[i].ev])) return false; who[sel[i].who] = 1; evs[sel[i].ev] = 1; } return true; }
      function rec(start, sel, p, d) {
        if (sel.length >= (minK || 2) && d >= target) { if (p > bestP && ok(sel)) { bestP = p; best = sel.slice(); } return; }
        if (sel.length === maxK || p <= bestP) return;
        for (var i = start; i < pool.length; i++) { sel.push(pool[i]); rec(i + 1, sel, p * pool[i].p, d * dec(pool[i].a)); sel.pop(); }
      }
      rec(0, [], 1, 1);
      return best ? best.map(function (x) { return x.leg; }) : null;
    }
    function topN(c, n, sameGame) {
      var sorted = c.filter(function (x) { return x.a >= -300; }).sort(function (x, y) { return y.p - x.p; });
      var who = {}, evs = {}, legs = [];
      for (var i = 0; i < sorted.length && legs.length < n; i++) { var x = sorted[i]; if (who[x.who] || (!sameGame && evs[x.ev])) continue; who[x.who] = 1; evs[x.ev] = 1; legs.push(x.leg); }
      return legs.length === n ? legs : null;
    }
    // Big weekly parlays: one pick per game first, then a second (different player) from the likeliest games if there aren't enough games
    function topBig(c, n) {
      var sorted = c.filter(function (x) { return x.a >= -300; }).sort(function (x, y) { return y.p - x.p; });
      var who = {}, evs = {}, legs = [];
      sorted.forEach(function (x) { if (legs.length < n && !who[x.who] && !evs[x.ev]) { who[x.who] = 1; evs[x.ev] = 1; legs.push(x.leg); } });
      sorted.forEach(function (x) { if (legs.length < n && !who[x.who] && x.who.indexOf("G|") !== 0) { who[x.who] = 1; legs.push(x.leg); } });
      return legs.length === n ? legs : null;
    }
    function likelySlips(ids, week) {
      var set = {}; ids.forEach(function (i) { set[i] = 1; });
      var c = likelyPool().filter(function (x) { return set[x.ev]; }), out = [], sg = ids.length === 1;
      var seen = {}, c0 = c, used = {};
      // Dec 11 review: week 13 went 26-81 mostly because a few picks sat in many parlays (Bengals ML in 6, Goff 275+ in 6).
      // Tested a limit on how many of this group's payout cards one player or game side can be in. On the 2023-25 replay it cost
      // win rate (these card types: no limit -9.2% per $1, limit 2 -10.4%, limit 1 -11.2%), because later cards get weaker picks.
      // So the default is NO limit (each card stays the best build at its payout) and the site's "Shared pick" note warns instead.
      // PL_CAP=n (Node) turns the limit on for tests. The Lock and the 10/15-pick weekly parlays never use up a spot.
      var CAP = typeof process !== "undefined" && process.env && process.env.PL_CAP ? +process.env.PL_CAP : Infinity;
      function free() { return c0.filter(function (x) { return (used[x.who] || 0) < CAP; }); }
      function add(n, d, l, keep) { if (!l) return; var k = l.map(function (x) { return x.k + x.line; }).sort().join(); if (seen[k]) return; seen[k] = 1; out.push({ n: n, d: d, l: l });
        if (!keep) l.forEach(function (x) { var w = x.kind === "g" ? "G|" + x.ev : x.player; used[w] = (used[w] || 0) + 1; }); } // same keys as likelyPool's "who"
      function build(f) { return f(free()) || f(c0); }
      var c50 = build(function (q) { return bestCombo(q, 1.475, 3, sg); }), c100 = build(function (q) { return bestCombo(q, 2, 4, sg); });
      // Dec 11 test (backtest/cost-test-results.md): at small payouts one pick beats two, because it pays the book's cut once.
      // Out of sample (2024, 2025, 2026 live): a one-pick +50 card won 63.8% vs 53.6% for the two-pick card at the same payout,
      // +100 won 49.3% vs 43.3%, ahead in all three seasons. Added NEXT TO the parlay cards (owner: keep options, add more), and
      // only when the single pick is likelier than that payout's parlay. Scans every pick directly (bestCombo's shortlist can miss one).
      function single(n, d, target, card) { var s = c0.filter(function (x) { return dec(x.a) >= target; }).sort(function (x, y) { return y.p - x.p; })[0]; if (!s) return;
        var ch = card ? chance(card) : 0; if (ch === null || s.p > ch) add(n, d, [s.leg], true); }
      add("Safest Shot at +50", "Highest chance to win about $5 (at least $4.75) on a $10 bet", c50);
      single("One-Pick Shot at +50", "One pick that pays about $5 on $10: likelier than any parlay at this payout", 1.475, c50);
      add("Safest Shot at +25", "Highest chance to win about $2.50 on a $10 bet", build(function (q) { return bestCombo(q, 1.25, 3, sg); }));
      // Lock: only when the likeliest pick is 70%+ (a 56% spread was showing as "Closest to a Lock" on a slate with no props yet)
      (function () { var s = c0.filter(function (x) { return x.a >= -400; }).sort(function (x, y) { return y.p - x.p; })[0]; if (s && s.p >= 0.7) add("Closest to a Lock", "The single pick we rate most likely to win", [s.leg], true); })();
      add("Best 2-Leg", "The two legs we rate most likely to hit", build(function (q) { return topN(q, 2, sg); }));
      add("Best 3-Leg", "The three legs we rate most likely to hit", build(function (q) { return topN(q, 3, sg); }));
      add("Best Shot at +100", "Highest chance to double your money", c100);
      single("One-Pick Shot at +100", "One pick that doubles your money: likelier than any parlay at this payout", 2, c100);
      add("Best Shot at +300", "Highest chance to pay 3 to 1 or better", build(function (q) { return bestCombo(q, 4, 4, sg); }));
      if (!sg) add("Best Shot at +600", "Highest chance to pay 6 to 1 or better", build(function (q) { return bestCombo(q, 7, 5, sg); }));
      if (week) {
        add("Best 10-Leg of the Week", "The ten likeliest picks on the board, one per game where possible", topBig(c0, 10), true);
        add("Best 15-Leg of the Week", "The fifteen likeliest picks on the board, one per game where possible", topBig(c0, 15), true);
      }
      return out;
    }

    // Every auto-built slip on the Parlays page, grouped
    function allParlays() {
      var out = [{ group: "Most likely to hit", slips: likelySlips(G.map(function (g) { return g.id; }), !opts.noWeek) }];
      if (!opts.noWeek) out.push({ group: "Best of the week", slips: slateSlips(G.map(function (g) { return g.id; })) });
      slates().forEach(function (s) { var ids = s.g.map(function (g) { return g.id; }); out.push({ group: s.k, slips: likelySlips(ids).concat(slateSlips(ids)) }); });
      if (opts.featured) { var ft = teamSlips(opts.featured); if (ft.g && ft.l.length) out.push({ group: opts.featuredName + " parlays", slips: ft.l }); }
      out.push({ group: "Player props only", slips: playerPresets() });
      out.push({ group: "Game lines only", slips: gamePresets() });
      return out;
    }
    return { G: G, P: P, gkey: gkey, gameLeg: gameLeg, propLeg: propLeg, underLeg: underLeg, rungName: rungName, liveOK: liveOK, liveSide: liveSide, liveInfo: liveInfo, gamePresets: gamePresets, playerPresets: playerPresets,
      slateSlips: slateSlips, teamSlips: teamSlips, slates: slates, allParlays: allParlays, likelySlips: likelySlips, likelyPool: likelyPool, bestCombo: bestCombo };
  }

  // ---------- same-game correlation ----------
  // Legs from the same game don't hit independently (a QB's yards and his receiver's yards rise together).
  // backtest/replay.js measures, for each kind of pair, how strongly their results moved together over past seasons
  // (a correlation from -1 to 1) and saves it in backtest/corr.json. Here we turn that into a corrected chance.
  function propGroup(label, td) { if (td) return "td"; return { "Passing yards": "pass", "Passing TDs": "pass", "Rushing yards": "rush", "Receiving yards": "rec", "Receptions": "rec", "Rush + rec yards": "rec",
    "Pass attempts": "pass", "Completions": "pass", "Pass + rush + rec yards": "pass", "Interceptions thrown": "int", "Rush attempts": "rush", "Rushing TDs": "td", "Receiving TDs": "td", "Rush + rec TDs": "td",
    "Sacks": "def", "Solo tackles": "def", "Tackles + assists": "def", "Tackle assists": "def", "Def interceptions": "def", "Field goals": "kick", "Kicking points": "kick" }[label] || String(label || "").toLowerCase(); }
  // What a leg is, for pairing: role, team, and whether it's a side or a total. meta = {away, home} abbreviations of its game.
  function legInfo(l, meta) {
    meta = meta || {};
    if (l.kind === "g") { var t = l.t.replace(/^1/, ""), side = t.slice(0, 2) === "ml" || t.slice(0, 2) === "sp";
      return { ev: l.ev, p: l.p, g: true, h1: l.t.charAt(0) === "1", side: side, team: side ? (/-a$/.test(t) ? meta.away : meta.home) : null,
        role: side ? "side-" + ((t.slice(0, 2) === "ml" ? l.a < 0 : l.pt < 0) ? "fav" : "dog") : (t === "ov" ? "tot-o" : "tot-u") }; }
    return { ev: l.ev, p: l.p, g: false, team: l.team || null, player: l.player, role: propGroup(l.label, l.td) + (l.side === "under" ? "-u" : "-o") };
  }
  function pairKey(A, B) {
    if (A.ev !== B.ev) return null;
    if (A.g && B.g) { if (A.h1 !== B.h1 || A.side === B.side) return null; var s = A.side ? A : B, o = A.side ? B : A; return s.role + "+" + o.role; }
    if (A.g || B.g) { var gl = A.g ? A : B, pr = A.g ? B : A; if (gl.side) return "side+" + pr.role + "|" + (gl.team && gl.team === pr.team ? "for" : "vs"); return gl.role + "+" + pr.role; }
    if (A.player && A.player === B.player) return null;
    var r = [A.role, B.role].sort(); return r[0] + "+" + r[1] + "|" + (A.team && A.team === B.team ? "same" : "opp");
  }
  // Chance both hit, from each one's chance and the pair's correlation, kept inside what's possible
  function joint(pa, pb, rho) { var j = pa * pb + rho * Math.sqrt(pa * (1 - pa) * pb * (1 - pb)); return Math.max(Math.max(0, pa + pb - 1) + 1e-4, Math.min(Math.min(pa, pb), j)); }
  // Correlation for a pair, shrunk toward zero when we have few past examples
  function pairRho(key, corr) { var c = key && corr && corr.pairs && corr.pairs[key]; if (!c || c.n < 100) return 0; return c.rho * c.n / (c.n + 400); }
  // Multiplier on the independent chance for a set of legs; also returns the pairs that moved it
  function corrAdj(legs, metaOf, corr) {
    var f = 1, out = [], I = legs.map(function (l) { return legInfo(l, metaOf ? metaOf(l.ev) : null); });
    for (var i = 0; i < I.length; i++) for (var j = i + 1; j < I.length; j++) {
      var a = I[i], b = I[j]; if (a.ev !== b.ev || a.p == null || b.p == null) continue;
      var k = pairKey(a, b), rho = pairRho(k, corr); if (!rho) continue;
      var m = joint(a.p, b.p, rho) / (a.p * b.p); f *= m; out.push({ i: i, j: j, key: k, rho: rho, m: m });
    }
    var mn = 1; I.forEach(function (x) { if (x.p != null && x.p < mn) mn = x.p; });
    var base = chance(legs); if (base) f = Math.min(f, mn / base); // never more likely than the weakest leg alone
    return { f: f, pairs: out };
  }

  var Engine = { make: make, liveA: liveA, LIVE_MIN: LIVE_MIN, LIVE_MAX_AGE: LIVE_MAX_AGE, edgeSigns: edgeSigns, edgeTotal: edgeTotal, EDGE_CAP: EDGE_CAP, HIST_K: HIST_K, cfbSlate: cfbSlate, NFL_STAT: NFL_STAT, MARKET_GROUPS: MARKET_GROUPS, marketGroup: marketGroup, legInfo: legInfo, pairKey: pairKey, corrAdj: corrAdj, joint: joint, pairRho: pairRho, propGroup: propGroup, betslipLink: betslipLink, legLink: legLink, nameKey: nameKey, category: category, bucket: bucket, dec: dec, amFromDec: amFromDec, slateName: slateName, dateName: dateName, chance: chance, unit: unit, BOOK_NAMES: BOOK_NAMES, OPTS: OPTS };
  if (typeof module !== "undefined" && module.exports) module.exports = Engine; else root.Engine = Engine;
})(this);
