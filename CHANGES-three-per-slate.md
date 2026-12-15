# three-per-slate branch — what changed (Dec 15, 2026)

Owner: implement all three; add only to HANDOFF; keep on a separate branch for review before main.

## 1. 3 curated parlays per NFL window
In `index.html`, before `renderParlays`:

```js
function curatedThree(raw){
  var L=dedupe((raw||[]).filter(function(s){return s&&!(s.l||[]).some(legStarted)})).map(slipInfo).map(pApplyEdit).filter(function(x){return x.ch!==null&&x.ch>=0.08});
  if(!L.length)return [];
  L.sort(function(a,b){return (b.ch||0)-(a.ch||0)});
  var safest=L[0], used={};
  used[safest.s.n+safest.d]=1;
  var value=null;
  L.forEach(function(x){if(used[x.s.n+x.d])return;var sc=evBook(x);if(!value||sc>evBook(value))value=x});
  if(value)used[value.s.n+value.d]=1;
  function shares(a,b){if(!a||!b)return 0;var k={};(a.s.l||[]).forEach(function(l){k[l.k]=1});var n=0;(b.s.l||[]).forEach(function(l){if(k[l.k])n++});return n}
  var diff=null,bestSc=-1e9;
  L.forEach(function(x){if(used[x.s.n+x.d])return;var sh=shares(safest,x)+(value?shares(value,x):0);if(sh>1)return;var sc=evBook(x);if(sc>bestSc){bestSc=sc;diff=x}});
  var out=[];
  if(safest){safest.tag="safe";out.push(safest)}
  if(value){value.tag="value";out.push(value)}
  if(diff){diff.tag="diff";out.push(diff)}
  return out;
}
```

In `block()` inside `renderParlays`, the lines that build `pay` and `L` become:

```js
var raw=sl.list(),tv=PVIEW==="table";
var useThree=SPORT==="nfl"&&PST.mode==="top"&&!sl.team;
var pay=useThree?"":(sl.team?"":(tv?payLadder(raw):payCards(raw))),rest=pay?raw.filter(function(s){return!isPay(s)}):raw;
var L=useThree?curatedThree(raw):(PST.mode==="top"&&pay)?rankSlips(rest).filter(function(x){return x.tag==="value"}):rankSlips(rest)
```

And the top-mode note text includes the NFL wording when `SPORT==="nfl"`.

Result: NFL Top picks shows Safest / Best value / Different per window. Show all still shows everything. Other sports unchanged.

## 2. Short “how” on the card face
After `faceNames`:

```js
function howShort(x){var parts=["Book price","recent games"];if(x.sg)parts.push("same-game adjustment");return'<div class="howshort" style="font-size:12px;color:var(--muted);margin-top:2px">'+parts.join(" + ")+'</div>'}
```

In `slipCard`, the summary includes `+faceNames(p.l)+howShort(x)+`.

## 3. FanDuel links outside the site
`tools/slate-links.js` is already on this branch. Run:

```
node tools/slate-links.js
```

or with a window name. Prints the three parlays + combined FanDuel links for each group.

## Review checklist
- Size: index.html grows by ~1.5 KB (additions only).
- Nothing removed.
- Open Parlays tab on NFL: three cards per window, short how line visible, Show all works.
- Other sports look the same.
- Script runs and prints links (needs odds.json + data.json + engine.js).
