# Cost-ranked parlay test and "is any edge real" test: rules written BEFORE the results

Written Dec 11, 2026, before any of these comparisons were run. Results go in `backtest/cost-test-results.md`. If a rule below turns out to be impossible to follow, the results file must say so and say what was done instead.

What I had already seen when writing this (from the Dec 11 review): the average cost of each pick type this season and in the 2023-25 replay, a test of steadier learning settings, and a two-app formula that did not help. I had not seen any comparison of parlay cards built two different ways.

## Question 1: does building each payout card to lose the least per $1 beat today's cards?

**Today's cards (baseline).** The site's own builder, unchanged: for each payout level it picks the 2+ picks with the highest combined "our %" that pay at least the target. Pool: healthy regular players' overs and game lines priced -400 to +200.

**Cost-ranked cards (challenger).** The same builder and the same rules, with two differences:
1. The pool also has main-line unders (healthy player, 6+ games of history, price -400 to +200, FanDuel and DraftKings within 4 points).
2. Each pick's chance is not our %. It is the price's own chance with that pick type's usual cost taken out: `(1 - cost of its type) / decimal price`, capped at 97%. A type is the site's existing category (market, over or under, price range). Its cost is the average loss per $1 on that type in earlier data, pulled toward its group's average (overs, unders, anytime TD, game lines) with a weight of 300 picks.

Because every pick multiplies in its own cost, this builder prefers cheap types and fewer picks by itself.

**Payout levels.** +25 (up to 3 picks), +50 (up to 3), +100 (up to 4), +300 (up to 4), +600 (up to 5, only when the slate has 2+ games). At least 2 picks per card.

**Out of sample.** Nothing is tested on the data it learned from.
- 2023 replay: learning and debugging only. Its results do not count.
- 2024 replay: corrections and costs learned from 2023 only.
- 2025 replay: learned from 2023-24 only.
- 2026 live (Nov 5 to Dec 10): each kickoff window is rebuilt from the last board the site saved before its first kickoff. Learned from the 2023-25 replay (at the site's weights) plus 2026 weeks before that one.
- Both builders learn from exactly the same data. Today's cards use today's learning rule (K=200, cap 15%).

**Slates.** Replay: each week's all-games group and each kickoff window, as the site groups them. 2026: each kickoff window, plus the rest-of-week group at the Sunday 1 PM board. The verdict uses slates with 2+ games, because a same-game parlay's real payout is set by the app and we cannot see it. One-game windows are reported separately.

**Cards counted.** For each slate and payout level, each builder's 3 best cards that share no player or game side. The same card in two groups of one week counts once. $1 on every card; a card wins when no pick loses (voids and pushes drop out).

**PASS (change the site's builder) only if all four hold:**
1. Money: across the held-out seasons, the cost-ranked cards lose at least 3 cents less per $1 than today's cards, and when the weeks are resampled 10,000 times the cost-ranked cards come out ahead at least 95% of the time.
2. Shown cards: the single best card per slate and level (what the site would show) also does better, by any amount.
3. Wins: the cost-ranked cards' win rate is not more than 1 point lower.
4. Seasons: cost-ranked is ahead in at least 2 of the 3 held-out seasons (2024, 2025, 2026).

**FAIL (drop the idea):** cost-ranked is not ahead on money, or it wins more than 1 point less often without being ahead on money.

**Anything else is NOT PROVEN:** no site change. Say which way it leans and what would settle it.

**Reported, but they do not decide:**
- Today's % with unders added to the pool (is it the unders?).
- Cost ranking without unders (is it the ranking?).
- Cost-ranked with one-pick cards allowed (a single pick that pays the target). If this one clears the same four rules it is reported as a recommendation, and the owner decides, because it changes what a payout card is.
- Each payout level and each season by itself, one-game windows, what each builder said vs how often it won, and the cost of the picks each one chose.

## Question 2: is our % or any edge sign really better than the sportsbook's price?

Player props only (game lines have no history blend and no signs). Healthy players, priced -400 to +250, 6+ games of history. Same held-out seasons as above.

Three versions of each pick's chance, all learned the same way from earlier data:
- **Book:** the price with the book's cut removed (both sides of the line when there are two prices, otherwise price / 1.045), corrected by pick type.
- **Ours, no signs:** the same, with the player's own record blended in before the correction (the site's % before edge signs).
- **Ours, shown:** plus the edge signs.

**"Really better" means:** lower Brier score than Book on the held-out picks, ahead in at least 95% of 10,000 week resamples, and ahead in at least 2 of the 3 seasons. Also reported: whether the gap between ours and the book predicts results at all (a slope test; a slope near zero means our changes to the book's number carry no information).

**Edge signs.** The 15 signs fixed on Nov 3 (HANDOFF, "Signal study") were found on 2023-25. This season's games were not used to pick them, so 2026 is their fair test. For each sign: how often its picks hit this season minus the % without signs. A sign counts as **real** only if it points the way the study said and clears a one-sided 5% test after correcting for 15 tries (Holm), with picks grouped by game. Also reported: how many of the 15 point the right way (about half would by luck). The signs were re-tuned on this season's data on Dec 2 and Dec 7, so the signs switched on today have no clean test yet; that is said in the results.

## Sharp-book pull

Report the credit cost and what it would prove before spending anything. No credits are spent in this test.
