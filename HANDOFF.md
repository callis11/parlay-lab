# ParlayLabs: handoff notes for a new Claude chat

**Starting a new chat?** Paste: *"Let's keep working on my ParlayLabs site. Read HANDOFF.md in my GitHub repo callis11/parlay-lab first."* Claude should then attach the repo, read this file and ask what's next. Keep each chat to one feature or one evening; start a fresh chat after that.

Read this first, then `README.md`. Everything lives in this repo (github.com/callis11/parlay-lab, branch `main`); the site is GitHub Pages: https://parlaylabs.net (`?nba`, `?cfb`, `?cbb` for other sports).

## UX improvements (Dec 15, 2026 — in progress on branch `ux-improvements`)
Owner asked for the review changes to be made. Branch `ux-improvements` was created. Intended changes (push the full patched `index.html` to finish):
- **Use defaults** button on the first-run setup panel (`#favDefaults`) so a new user can skip straight to FanDuel + $10 and close the panel.
- `setupDone()` always hides `#favs` and sets `localStorage.setup1=done` (Skip / Use defaults both call it).
- Clearer loading text: Games → "Building today’s lines…", Props → "Loading player props…".
- Mobile (≤640px): payout cards (`.qtrack` / `.qc`) stack vertically instead of horizontal scroll.
- Always update this HANDOFF.md when making changes.

**Next:** confirm the full `index.html` is on the branch (earlier push left a placeholder), then open/merge the PR.

