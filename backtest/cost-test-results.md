# Cost-ranked parlay test and "is any edge real" test: results (Dec 11, 2026)

The rules were written and pushed first (`backtest/cost-test-plan.md`, commit `fb7d280`). Nothing below was tested on data it learned from. No credits were spent and the site's parlays are unchanged.

## Verdicts

1. **Cost-ranked cards: FAIL.** Building each payout card from the cheapest pick types did not beat today's cards in any of the three seasons. The site's builder stays as it is.
2. **Is our % or any edge sign better than the book's price: not proven.** The player's own record adds nothing. The edge signs lean real but none clears the bar, and our picks have not beaten the closing line.
3. **A finding I did not plan for:** at small payouts, one pick beats two. A single pick that pays about +50 won 64% of the time; today's two-pick card at the same payout won 54%. I added this check after seeing the first results, so it is a recommendation for you to decide, not a change I made.

## Question 1: cost-ranked cards vs today's cards

Slates with 2+ games, 45 held-out weeks (2024 and 2025 replays, this season Nov 5 to Dec 10), $1 on every card. "Ahead" is how often the builder beat today's cards when the 45 weeks were reshuffled 10,000 times; 95% was the bar.

| Builder | Cards | Won | Lost per $1 | vs today | Ahead | Result |
|---|---|---|---|---|---|---|
| Today's cards | 1,932 | 37.0% | 12.7 cents | | | |
| **Cost-ranked (the planned challenger)** | 1,944 | 34.7% | 19.3 cents | 6.6 cents worse | 10% | **FAIL** |
| Today's % with unders added | 1,935 | 37.2% | 10.9 cents | 1.8 better | 66% | Not proven |
| Cost ranking without unders | 1,932 | 35.0% | 17.5 cents | 4.8 worse | 18% | Fail |
| Cost-ranked, one pick allowed | 1,854 | 40.2% | 13.3 cents | 0.6 worse | 46% | Fail |

- The planned challenger was behind in all three seasons: 1.2 cents in 2024, 3.1 in 2025, 43.3 in 2026 (only 210 cards, and today's long shots ran lucky this season).
- The gap is within what luck can produce (90% range: 15.3 cents worse to 1.8 better). It fails because it was never ahead, not because it was proven worse.
- The result holds counted other ways: each card once a week, replays only, small payouts only.
- One-game windows (not part of the verdict, because the app sets a same-game parlay's payout): cost-ranked lost 10.8 cents per $1 vs 15.2 for today's cards.

### Why it lost

- **Pick-type costs drift from season to season.** Types that were cheap one year were only loosely cheap the next (correlation about 0.4 to 0.5). Big-favorite receiving-yards overs cost 3 cents per $1 in 2023 and 2024, then 9 cents in 2025.
- **Type alone picks worse than our %.** The picks in today's cards cost 3.4 cents per $1 in this test; the cost-ranked picks cost 9.8. Example: cost-ranking chose 561 rushing-yards unders and they hit 46.9% (price said 52.6%). Today's % chose 298 from the same type and they hit 58.7%.
- **Today's builder already leans on cheap types,** because the learned correction for each type is inside our %. Its most-used pick type was plus-money passing-yards overs (353 picks, which made 3.5 cents per $1).
- This corrects the Dec 11 review, which said the builders mostly use expensive picks. In the cards themselves, that did not hold.

## The unplanned finding: one pick beats two at small payouts

Added after the first results, so it does not count as a pass under the rules. Same site builder and the same %, with one-pick cards allowed.

| Payout | Today's card (2+ picks) | One pick allowed |
|---|---|---|
| About +25 | No such card: two picks from the pool always pay +56 or more, so the +25 builder always repeats the +50 card | Won 76.5%, said 76.4%, lost 3.5 cents per $1 (319 cards) |
| +50 | Won 53.6%, said 57.4%, lost 14.2 cents (394) | Won 63.8%, said 62.3%, about even (334) |
| +100 | Won 43.3%, said 46.6%, lost 10.6 cents (388) | Won 49.3%, said 48.0%, about even (373) |
| +300 and +600 | Unchanged | Same cards |

- Overall: 7.2 cents better per $1 (90% range 3.8 to 10.6), ahead in every one of the 10,000 reshuffles, and ahead in all three seasons (7.6, 6.5 and 10.1 cents).
- Why: one pick pays the book's cut once instead of twice. At +50 the single pick was usually a moneyline favorite near -175.
- "About even" will not last. Expect a single pick to cost 3 to 5 cents per $1 over time. The gap to two picks is the dependable part.
- The site's "Closest to a Lock" card is already the +25 version of this.

## Question 2: is our % or any edge sign better than the book's price?

83,964 held-out player picks. Brier score is the average squared miss; lower is better.

| Version of the % | 2024 | 2025 | 2026 | All |
|---|---|---|---|---|
| Book's price, cut removed, corrected by pick type | 0.23637 | 0.23510 | 0.23533 | 0.23559 |
| Plus the player's own record | 0.23658 | 0.23514 | 0.23527 | 0.23568 |
| Plus edge signs (what the site shows) | 0.23673 | 0.23451 | 0.23502 | 0.23538 |

- **What the site shows vs the book:** better in 2 of 3 seasons and in about 93% of reshuffles. The bar was 95%, so not proven. The gain is tiny either way.
- **The player's own record adds nothing.** Its slope is -0.02, where 1 would mean our change to the book's number is fully right and 0 means it carries no information.
- **The edge signs are where any gain comes from,** and their evidence is mixed:
  - The 15 signs fixed on Nov 3 were found on 2023-25. On this season's 73 games, 10 of the 13 with enough picks pointed the right way (luck gives about 6.5). None passed by itself after correcting for 15 tries.
  - Six pointed the same way in 2024-25 and again this season: underdog overs -2.2 points, underdog unders +2.1, light-wind passing overs -2.3, pass-heavy teams -6.1, star receivers -1.5, home overs +1.6.
  - Three pointed the wrong way: tough-defense unders, soft-defense overs and rest. All three are already switched off.
  - Taken as one set with their Nov 3 point values, the signs added nothing this season (slope 0.08; 95% range -0.57 to 0.81).
  - The signs switched on today were re-tuned on this season's games on Dec 2 and Dec 7, so they have no clean test yet.
- **The signs look most useful for avoiding picks.** Picks we rated 3+ points below the book hit 46.0% when the book said 48.4% (9,226 picks). The tenth of picks our % liked most cost 4 cents or less per $1 in each season; the tenth it liked least cost 8 to 15. Part of that is fitted, because the signs were chosen on these seasons.
- **Closing line:** on 907 of this season's parlay picks, the price moved against us by 0.27 points on average before kickoff (82 got better, 114 worse, 711 the same). Picks with a real edge usually see the price move their way.

Bottom line: nothing we add to the book's number is proven to beat it, and nothing comes close to covering the book's cut (about 8 cents per $1 on the average pick).

## Sharp-book pull: cost and what it would prove

- **Going forward: about 0 extra credits.** The Odds API charges per market for each group of up to 10 named sportsbooks. The site names 4. Adding Pinnacle (`pinnacle`) and Circa (`circasports`, paid plans only) to the same pulls stays inside one group.
- **Unknown:** whether those two post NFL player props through this API. The docs do not say. Adding them to one normal pull shows it at no extra cost.
- **History costs credits:** 10 credits per market per game. One past season at kickoff, 7 main prop markets: 285 games x 70 = about 20,000. This season so far: about 14,500. A 10 to 70 credit test call on one old game would first confirm the prices were saved.
- **Budget:** 35,214 credits left, about 25,300 needed for normal pulls through Dec 31. A history pull should wait for the Jan 1 reset.
- **What it would prove:** (1) whether a FanDuel price that is more generous than the sharp price hits more often than its price implies, which is the one edge of this kind with a long record; (2) whether our signs add anything once the sharp price is known; (3) a truer book % for every pick.
- **What it would not do:** make parlays profitable by itself. Those gaps are small and show up on a minority of picks.

## What changed in the repo

- No change to any parlay, pick or % on the site.
- `engine.js` now exposes its pool and builder functions (`likelyPool`, `bestCombo`) so tests use the real ones. The test confirmed its copy of today's builder made the same card as the site 1,040 times out of 1,040.
- `backtest/replay.js` grades anytime TDs with the engine's stat, the same as live grading since Dec 11. Its saved outputs were not rerun.
- New: `backtest/cost-test.js` (about 17 minutes) and `backtest/cost-report.js`.

## Next, in order

1. **Your call:** add one-pick payout cards at +50 and +100 alongside today's cards. If yes, write the live rule first, then judge it over the rest of the season.
2. **Free sharp-book check:** add Pinnacle and Circa to one pull and see what comes back.
3. **Sign freeze:** today's signs stay exactly as they are and get judged only on games after Dec 11.
