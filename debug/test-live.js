// Run from the repo: node debug/test-live.js  (needs: npm i playwright; set PW_CHROME to a chromium/headless-shell binary if Playwright's own isn't installed)
// Headless test of the v16 live-round mode. Serves index.html locally (tesseract CDN is
// not needed for live mode) and drives the UI via clicks + the page's own functions.
const {chromium}=require('playwright');
const http=require('http');const fs=require('fs');const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'));
const srv=http.createServer((q,r)=>{r.writeHead(200,{'content-type':'text/html'});r.end(html);}).listen(8765);
let fails=0;const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++;};
(async()=>{
  const br=await chromium.launch(process.env.PW_CHROME?{executablePath:process.env.PW_CHROME}:{});
  const ctx=await br.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const pg=await ctx.newPage();
  pg.on('pageerror',e=>{console.log('PAGEERROR',e.message);fails++;});
  pg.on('console',m=>{if(m.type()==='error')console.log('CONSOLE',m.text());});
  await pg.goto('http://localhost:8765/');
  // setup players
  await pg.evaluate(()=>{
    state.players=[{id:'p1',name:'Rod',handicap:14},{id:'p2',name:'Jon',handicap:5},{id:'p3',name:'Max',handicap:21},{id:'p4',name:'Leo',handicap:11}];
    init();
  });
  // Closest to the pin, straight on the engine (issue #2). Rod's rule: if nobody wins a par 3, everyone
  // gets their bet back. 4 active players, $5 each, 60/40 split; par 3s are holes 3, 7, 11 and 15.
  const ctpCase=(winners,extra)=>pg.evaluate(([winners,extra])=>{
    const players=['A','B','C','D'].map((n,k)=>({id:n,name:n,handicap:[9,0,14,5][k]}));
    const holes=DEFAULT_PARS.map((par,i)=>({number:i+1,par}));
    const scores={};
    players.forEach((p,k)=>{scores[p.id]=holes.map((h,i)=>({strokes:h.par+((i+k)%3)-1+(k===2?1:0),putts:1+((i+2*k)%3),dots:0,fir:h.par===3?null:(i+k)%2===0,gir:(i+k)%3===0}));});
    if(extra){players.push({id:'E',name:'E',handicap:7});scores.E=holes.map(()=>({strokes:null,putts:null,dots:0,fir:false,gir:false}));}
    const round={holes,players,scores,segments:defaultSegments(['A','B','C','D'],18),ctpWinners:winners,
      bets:{medalPerPlayer:10,ctpPerPlayer:5,robinPerPoint:1},
      payoutSplits:{small:[0.6,0.4],large:[0.6,0.3,0.1],largeThreshold:9},
      robinVars:{fir:true,gir:true,low:true,combined:true,putts:true}};
    const r=computeAll(round);
    const add=o=>Math.round(Object.values(o).reduce((a,b)=>a+b,0)*100)/100;
    return{net:r.ctp.net,pool:r.ctp.pool,sums:{robin:add(r.robinPay.net),medal:add(r.medal.net),ctp:add(r.ctp.net),total:add(r.total)},
      medalMoved:Object.values(r.medal.net).some(v=>v!==0),robinMoved:Object.values(r.robinPay.net).some(v=>v!==0)};
  },[winners,!!extra]);
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const none=await ctpCase({});
  ok(same(none.net,{A:0,B:0,C:0,D:0}),'CTP with no par 3 winner: every bet is returned, net $0 each: '+JSON.stringify(none.net));
  ok(none.medalMoved&&none.robinMoved&&same(none.sums,{robin:0,medal:0,ctp:0,total:0}),'CTP with no winner: every game and the overall total add to $0: '+JSON.stringify(none.sums));
  ok(same((await ctpCase({2:'A',6:'A',10:'B'})).net,{A:7,B:3,C:-5,D:-5}),'CTP: A wins two par 3s, B one → A +$7, B +$3, C −$5, D −$5');
  ok(same((await ctpCase({14:'C'})).net,{A:-5,B:-5,C:15,D:-5}),'CTP: only C wins a par 3 → C +$15, the others −$5');
  ok(same((await ctpCase({2:'A',6:'B'})).net,{A:5,B:5,C:-5,D:-5}),'CTP: A and B win one each → +$5 each, C and D −$5');
  const noneE=await ctpCase({},true),wonE=await ctpCase({14:'C'},true);
  ok(noneE.net.E===0&&wonE.net.E===0&&same(noneE.net,{A:0,B:0,C:0,D:0,E:0})&&same(wonE.net,{A:-5,B:-5,C:15,D:-5,E:0})&&wonE.pool===20,'CTP: a player with no scores shows $0, with or without a winner');
  // same rule whatever the group size (3 and 5 use the 60/40 split, 9 the 60/30/10 one)
  ok(await pg.evaluate(()=>[3,5,9].every(n=>{
    const players=Array.from({length:n},(_,k)=>({id:'q'+k,name:'Q'+k,handicap:k}));
    const holes=DEFAULT_PARS.map((par,i)=>({number:i+1,par}));const scores={};
    players.forEach(p=>{scores[p.id]=holes.map(h=>({strokes:h.par,putts:2,dots:0,fir:false,gir:false}));});
    const c=computeCTP({holes,players,scores,ctpWinners:{},bets:{ctpPerPlayer:5},payoutSplits:{small:[0.6,0.4],large:[0.6,0.3,0.1],largeThreshold:9}});
    return c.pool===5*n&&Object.keys(c.net).length===n&&Object.values(c.net).every(v=>v===0);})),'CTP with no winner: $0 each for 3, 5 and 9 players');
  const wonSums=(await ctpCase({2:'A',6:'A',10:'B'})).sums;
  ok(same(wonSums,{robin:0,medal:0,ctp:0,total:0}),'CTP with winners: every game and the overall total still add to $0: '+JSON.stringify(wonSums));
  // Voice scoring 1 of 2 (issue #5): the text heard for one hole → scores per player, straight on the pure parser.
  // Players in the round: Rod (p1), Jon (p2), Max (p3), Leo (p4). fir/gir: true = hit, false = missed, null = not said / not applicable.
  const reqs=[];const onReq=r=>reqs.push(r.url());pg.on('request',onReq);
  const pureBefore=await pg.evaluate(()=>JSON.stringify([state,{...localStorage},document.body.innerHTML]));
  const VP=[{id:'p1',name:'Rod'},{id:'p2',name:'Jon'},{id:'p3',name:'Max'},{id:'p4',name:'Leo'}];
  const voice=(text,par,players)=>pg.evaluate(([text,par,players])=>parseVoiceScores(text,players,par),[text,par,players||VP]);
  const sc=(strokes,putts,fir,gir)=>({strokes,putts,fir,gir});
  const vcheck=async(text,par,scores,unused,label)=>{const r=await voice(text,par);
    ok(same(r,{scores,unused}),'voice: '+label+(same(r,{scores,unused})?'':' — got '+JSON.stringify(r)));};
  const four={p1:sc(5,2,true,true),p2:sc(4,1,false,true),p3:sc(6,3,true,false),p4:sc(5,2,false,false)};
  await vcheck('Rod five two putts fairway green Jon four one putt missed fairway green Max six three putts fairway missed green Leo five two putts missed fairway missed green',4,four,[],'par 4 in English → Rod 5/2/hit/hit, Jon 4/1/missed/hit, Max 6/3/hit/missed, Leo 5/2/missed/missed, nothing left over');
  await vcheck('Rod cinco dos putts fairway green Jon cuatro un putt falló fairway green Max seis tres putts calle falló green Leo cinco dos putts sin fairway sin green',4,four,[],'par 4 in Spanish → the same four results, nothing left over');
  await vcheck('ROD, Cinco. dos PUTTS; fairway, green',4,{p1:sc(5,2,true,true)},[],'mixed languages, capitals and punctuation → Rod 5/2/hit/hit');
  await vcheck('Rod 5 2 putts fairway green',4,{p1:sc(5,2,true,true)},[],'digits → Rod 5/2/hit/hit');
  ok(same(await voice('Jon cuatro un putt fallo fairway fallo green',4),await voice('Jon cuatro un putt falló fairway falló green',4))&&same((await voice('Jon cuatro un putt fallo fairway fallo green',4)),{scores:{p2:sc(4,1,false,false)},unused:[]}),'voice: "fallo" without the accent works the same as "falló" (missed)');
  await vcheck('Rod five Jon four',4,{p1:sc(5,null,null,null),p2:sc(4,null,null,null)},[],'partial → strokes only for Rod and Jon, the rest unknown, Max and Leo absent');
  await vcheck('Rod three two putts fairway green',3,{p1:sc(3,2,null,true)},[],'par 3 → Rod 3/2, fairway not applicable, green hit');
  await vcheck('Rod three two putts missed fairway missed green',3,{p1:sc(3,2,null,false)},[],'par 3 → "missed fairway" is ignored too, missed green still counts');
  await vcheck('Rod five two',4,{p1:sc(5,null,null,null)},['two'],'stray number → Rod strokes 5, putts unknown, "two" not understood');
  await vcheck('Bob five two putts',4,{},['Bob five two putts'],'name not in the round → nobody gets a score, the text is not understood');
  ok(same(await voice('',4),{scores:{},unused:[]})&&same(await voice('   ',4),{scores:{},unused:[]})&&same(await voice(null,4),{scores:{},unused:[]})&&same(await voice(undefined,4),{scores:{},unused:[]}),'voice: empty text → empty result, no error');
  await vcheck('five two putts fairway green',4,{},['five two putts fairway green'],'text with no player name → nobody gets a score');
  // never guess: the cases the examples above do not reach
  ok(await pg.evaluate(()=>{const P=[{id:'p1',name:'Rod'}];
    const en=['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen'];
    const es=['uno','dos','tres','cuatro','cinco','seis','siete','ocho','nueve','diez','once','doce','trece','catorce','quince'];
    const s=t=>parseVoiceScores('Rod '+t,P,4).scores.p1.strokes;
    return en.every((w,i)=>s(w)===i+1)&&es.every((w,i)=>s(w)===i+1)&&en.every((w,i)=>s(String(i+1))===i+1)&&s('un')===1&&s('una')===1;}),'voice: strokes as words one–fifteen, uno/un/una–quince and as digits 1–15');
  ok(await pg.evaluate(()=>['putt','putts','put','puts','pat','pats'].every(w=>{const r=parseVoiceScores('Rod five two '+w,[{id:'p1',name:'Rod'}],4);return r.scores.p1.putts===2&&r.scores.p1.strokes===5&&r.unused.length===0;})),'voice: putt, putts, put, puts, pat and pats all count as the putt word');
  ok(await pg.evaluate(()=>['missed','miss','no','falló','fallo','sin'].every(w=>{const r=parseVoiceScores('Rod five '+w+' fairway '+w+' green',[{id:'p1',name:'Rod'}],4);return r.scores.p1.fir===false&&r.scores.p1.gir===false&&r.unused.length===0;})
    &&['missed','miss','no','falló','fallo','sin'].every(w=>parseVoiceScores('Rod five '+w+' calle',[{id:'p1',name:'Rod'}],4).scores.p1.fir===false)),'voice: missed, miss, no, falló, fallo and sin before fairway/calle/green mean missed');
  await vcheck('Rod five green missed fairway one putt',4,{p1:sc(5,1,false,true)},[],'after the strokes the items can come in any order');
  await vcheck('Rod sixteen',4,{p1:sc(null,null,null,null)},['sixteen'],'a number outside one–fifteen is not strokes');
  await vcheck('Rod 52 putts 5',4,{p1:sc(null,null,null,null)},['52 putts 5'],'"5 2" heard as "52" → nothing is assumed, all of it not understood');
  await vcheck('Rod two putts five',4,{p1:sc(null,2,null,null)},['five'],'a number that is not the first one after the name is not taken as strokes');
  await vcheck('Rod five missed two putts',4,{p1:sc(5,2,null,null)},['missed'],'"missed" with no fairway or green after it is reported, and nothing is marked missed');
  await vcheck('Rod five putts',4,{p1:sc(null,5,null,null)},[],'a number directly followed by a putt word is putts, not strokes (strokes stay unknown)');
  await vcheck('Rod five fairway putts',4,{p1:sc(5,null,true,null)},['putts'],'a putt word with no number right before it is reported, and no putts are made up');
  await vcheck('Rod five Bob six two putts fairway Jon four',4,{p1:sc(5,null,null,null),p2:sc(4,null,null,null)},['Bob six two putts fairway'],'a name not in the round in the middle → his scores do not go to the player before him');
  await vcheck('Rod five two putts three putts fairway missed fairway green',4,{p1:sc(5,null,null,true)},['two putts three putts fairway missed fairway'],'the same thing said twice with different values → unknown, both reported');
  await vcheck('Rod five two putts Jon four Rod two putts green',4,{p1:sc(5,2,null,true),p2:sc(4,null,null,null)},[],'a player named twice: the second part adds to the first, repeating the same value is fine');
  await vcheck('Rod five Jon four Rod six',4,{p1:sc(null,null,null,null),p2:sc(4,null,null,null)},['five','six'],'a player named twice with two different strokes → strokes unknown, both reported');
  ok(same(await voice('José María cinco dos putts jose cuatro',4,[{id:'a',name:'José'},{id:'b',name:'José María'}]),{scores:{b:sc(5,2,null,null),a:sc(4,null,null,null)},unused:[]}),'voice: names match without accents or capitals, and the longest name wins');
  ok(same(await voice('Rod five two putts',4,[{id:'a',name:'Rod'},{id:'b',name:'rod'},{id:'c',name:''}]),{scores:{},unused:['Rod five two putts']}),'voice: two players with the same name cannot be told apart → nobody gets a score');
  // pure, unused and silent: nothing on the page changes, nothing is fetched, and no screen calls it yet
  ok(pureBefore===await pg.evaluate(()=>JSON.stringify([state,{...localStorage},document.body.innerHTML]))&&same(VP,[{id:'p1',name:'Rod'},{id:'p2',name:'Jon'},{id:'p3',name:'Max'},{id:'p4',name:'Leo'}]),'voice: parsing changes nothing in the round, on the phone storage or on the screen');
  pg.off('request',onReq);
  ok(reqs.length===0,'voice: parsing makes no network call'+(reqs.length?': '+reqs.join(', '):''));
  ok(html.toString().split('parseVoiceScores(').length-1===2,'voice: the parser is not called from any screen yet (only its definition and the example in its comment)');
  // tabs
  ok(await pg.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no horizontal overflow at phone width (page fits 390px)');
  ok(await pg.evaluate(()=>getComputedStyle(document.getElementById('importCard')).display==='none'&&getComputedStyle(document.getElementById('liveCard')).display!=='none'),'live tab shown by default, import hidden');
  await pg.click('#tab-import');
  ok(await pg.evaluate(()=>getComputedStyle(document.getElementById('importCard')).display!=='none'&&getComputedStyle(document.getElementById('liveCard')).display==='none'),'import tab switches panes');
  await pg.click('#tab-saved');
  ok(await pg.evaluate(()=>getComputedStyle(document.getElementById('savedCard')).display!=='none'&&document.getElementById('savedList').textContent.includes('No saved rounds yet')),'saved tab shows empty state');
  await pg.click('#tab-live');
  // in-tab player editor
  ok((await pg.$$('#liveWrap .ped input[type=text]')).length===4,'player editor shows 4 name inputs');
  await pg.fill('#liveWrap .ped input[type=text] >> nth=0','Rodrigo');
  await pg.press('#liveWrap .ped input[type=text] >> nth=0','Tab');
  ok(await pg.evaluate(()=>state.players[0].name==='Rodrigo'),'rename in live tab updates state');
  // single tap moves focus to another field even though the previous one fires onchange
  await pg.fill('#liveWrap .ped input[type=text] >> nth=0','Rodri');
  await pg.click('#liveWrap .ped input[type=text] >> nth=1');
  ok(await pg.evaluate(()=>state.players[0].name==='Rodri'&&document.activeElement===document.querySelectorAll('#liveWrap .ped input[type=text]')[1]),'one tap focuses the next name field after an edit');
  await pg.fill('#liveWrap .ped input[data-hcp] >> nth=0','12');
  await pg.click('#liveWrap .ped input[data-hcp] >> nth=1');
  ok(await pg.evaluate(()=>state.players[0].handicap===12&&document.activeElement===document.querySelectorAll('#liveWrap .ped input[data-hcp]')[1]),'handicap field: one tap to the next one');
  ok(await pg.evaluate(()=>!document.getElementById('playerGrid')&&getComputedStyle(document.getElementById('importPed')).display==='none'),'only one player list on the Play tab (import copy hidden until a card is read)');
  // games drive the setup fields
  await pg.uncheck('#g-medal');await pg.uncheck('#g-ctp');
  ok(await pg.evaluate(()=>getComputedStyle(document.getElementById('poolBlock')).display==='none'&&getComputedStyle(document.getElementById('robinBlock')).display!=='none'&&getComputedStyle(document.getElementById('cardPairings')).display!=='none'),'Robin only: pool/prize split hidden, Robin settings + pairings shown');
  await pg.check('#g-medal');await pg.uncheck('#g-robin');
  ok(await pg.evaluate(()=>getComputedStyle(document.getElementById('poolBlock')).display!=='none'&&getComputedStyle(document.getElementById('betCtpWrap')).display==='none'&&getComputedStyle(document.getElementById('robinBlock')).display==='none'&&getComputedStyle(document.getElementById('cardPairings')).display==='none'&&document.getElementById('poolTitle').textContent==='Medal'),'Medal only: pool shown without CTP bet, Robin settings + pairings hidden');
  await pg.check('#g-robin');await pg.check('#g-ctp');
  await pg.evaluate(()=>{state.players[0].name='Rodrigo';init();});
  await pg.click('#liveWrap .bar button.ghost'); // + Add player
  ok(await pg.evaluate(()=>state.players.length===5),'add player from live tab');
  await pg.click('#liveWrap .ped .del >> nth=4');
  ok(await pg.evaluate(()=>state.players.length===4),'remove player from live tab');
  await pg.evaluate(()=>{state.players[0].name='Rod';init();});
  ok(await pg.$('#liveWrap button'),'start button rendered');
  await pg.click('#liveWrap .bar button:not(.ghost)');
  ok(await pg.evaluate(()=>state.live&&state.live.hole===0),'live started at hole 1');
  ok((await pg.textContent('.live-title b')).replace(/\s/g,'')==='1st','title shows 1st');
  // Grint-style flow: player rows + Add Score sheet
  ok((await pg.$$('.prow')).length===4,'4 player rows');
  // mid-round player editor
  await pg.click('text=✎ Players');
  ok((await pg.$$('#liveWrap .ped input[type=text]')).length===4,'mid-round editor opens');
  await pg.click('text=Done');
  await pg.click('.prow:nth-child(1) .addscore');
  ok(await pg.$('#sheet .sheet-panel'),'sheet opens');
  ok((await pg.textContent('#sheet .sheet-name')).startsWith('Rod'),'sheet is for Rod');
  ok((await pg.textContent('#sheet .vstep:nth-child(1) .vval')).trim()===String(await pg.evaluate(()=>state.holes[0].par)),'score defaults to par');
  await pg.click('#sheet .vstep:nth-child(1) .vcol button:first-child'); // score +
  await pg.click('#sheet .vstep:nth-child(2) .vcol button:last-child');  // putts -
  await pg.click('#sheet .hit-big');                                      // fairway hit
  await pg.click('#sheet .chip:not(.dots-chip)');                          // GIR
  await pg.click('#sheet .dots-chip button:last-child');                   // dots +
  await pg.click('#sheet .enter-btn');
  ok(await pg.evaluate(()=>{const s=state.scores.p1[0];return s.strokes===state.holes[0].par+1&&s.putts===1&&s.fir===true&&s.gir===true&&s.dots===1;}),'Enter commits score/putts/FW/GR/dots');
  // dots off the lowest handicap: Rod 14, Jon 5, Max 21, Leo 11 -> expected 9 / 0 / 16 / 6
  ok(await pg.evaluate(()=>{const m=Math.min(...state.players.map(p=>p.handicap));return state.players.every(p=>dotsExpected(p.id)===p.handicap-m)&&dotsExpected('p2')===0;}),'expected dots = handicap − lowest handicap (low man 0)');
  ok((await pg.textContent('.prow:nth-child(1) .dotsb')).includes('1/'+await pg.evaluate(()=>dotsExpected('p1'))),'row badge shows dots used/expected');
  ok((await pg.textContent('#sheet .sheet-name')).startsWith('Jon'),'Enter advances to next player (Jon)');
  await pg.click('#sheet .tee-arrow.w');
  await pg.click('#sheet .enter-btn');
  ok(await pg.evaluate(()=>{const s=state.scores.p2[0];return s.strokes===state.holes[0].par&&s.putts===2&&s.fir===false&&s.firDir==='L';}),'missed-left arrow stores fir=false + direction');
  // Jon (lowest hcp) takes a dot -> over -> alert
  await pg.evaluate(()=>{state.scores.p2[0].dots=1;renderResults();});
  ok(await pg.evaluate(()=>document.querySelector('.prow:nth-child(2) .dotsb').classList.contains('over')&&document.getElementById('liveWrap').textContent.includes('Too many dots: Jon 1/0')),'too many dots → red badge + warning naming the low handicap');
  await pg.evaluate(()=>{state.scores.p2[0].dots=0;renderResults();});
  ok(await pg.evaluate(()=>!document.getElementById('liveWrap').textContent.includes('Too many dots')),'warning clears when fixed');
  await pg.click('#sheet .enter-btn');await pg.click('#sheet .enter-btn');
  ok(!(await pg.$('#sheet .sheet-panel')),'sheet closes after last player');
  ok(await pg.evaluate(()=>holeComplete(0)),'hole 1 complete');
  ok((await pg.textContent('.prow:nth-child(1) .topar')).trim()==='+1','row shows +1 to par for Rod');
  // live round, hole 1 done and no par 3 winner entered yet: nobody shows a Closest to the pin loss (issue #2)
  const ctpCol=sel=>pg.evaluate(sel=>{const t=document.querySelector(sel);const i=[...t.querySelectorAll('thead th')].findIndex(th=>th.textContent==='CTP');
    return [...t.querySelectorAll('tbody tr')].map(tr=>({txt:tr.children[i].textContent,neg:!!tr.children[i].querySelector('.money-neg')}));},sel);
  const liveCtp0=await ctpCol('.live-stand table');
  ok(liveCtp0.length===4&&liveCtp0.every(c=>c.txt.startsWith('$0')&&!c.neg)&&await pg.evaluate(()=>Object.values(computeAll(buildRound()).ctp.net).every(v=>v===0)),'live, no par 3 winner yet: standings show $0 Closest to the pin for everyone');
  const resCtp0=await ctpCol('#resultsWrap .totals-table');
  ok(resCtp0.length===4&&resCtp0.every(c=>c.txt==='$0'&&!c.neg)&&(await pg.textContent('#resultsWrap')).includes('bets are returned'),'live, no par 3 winner yet: Results show $0 and say the bets are returned');
  // par 3: sheet shows green button + CTP chip
  await pg.evaluate(()=>liveGo(2));
  await pg.click('.prow:nth-child(1) .addscore');
  ok(await pg.$('#sheet .tee-wrap > .hit-big')&&!(await pg.$('#sheet .tee-pad')),'par 3 sheet: no tee pad, green button instead');
  await pg.click('#sheet .tee-wrap > .hit-big');
  await pg.click('#sheet .chip:last-child'); // CTP
  await pg.click('#sheet .enter-btn');
  ok(await pg.evaluate(()=>state.scores.p1[2].gir===true&&state.scores.p1[2].fir===null&&state.ctpWinners[2]==='p1'),'par 3: green + CTP winner saved');
  await pg.evaluate(()=>closeSheet());
  ok(await pg.evaluate(()=>getComputedStyle(document.getElementById('cardCtp')).display==='none'),'CTP picker section hidden during a live round (winner comes from the sheet)');
  ok(await pg.evaluate(()=>{const n=computeAll(buildRound()).ctp.net,b=getBets().ctpPerPlayer;return b>0&&n.p1===3*b&&n.p2===-b&&n.p3===-b&&n.p4===-b;})&&!(await pg.textContent('#resultsWrap')).includes('returned'),'live, first par 3 winner entered: he takes the pool, the others pay the bet, no "returned" note');
  await pg.uncheck('#g-ctp');
  await pg.click('.prow:nth-child(2) .addscore');
  ok(!(await pg.$('#sheet .chip:last-child:has-text("Closest")')),'no CTP chip on the sheet when CTP is not played');
  await pg.evaluate(()=>closeSheet());await pg.check('#g-ctp');
  // read-only scorecard summary
  ok(await pg.evaluate(()=>{const t=document.querySelector('#scorecardWrap table.sc');return !!t&&t.textContent.includes('OUT')&&t.textContent.includes('IN')&&!t.querySelector('input');}),'scorecard is a read-only Grint-style summary');
  await pg.click('#scToggle');
  ok(await pg.evaluate(()=>!!document.querySelector('#scorecardWrap input.score-in')),'"Fix a cell" switches to the editable grid');
  await pg.click('#scToggle');
  ok(await pg.evaluate(()=>!document.querySelector('#scorecardWrap input')&&[...document.querySelectorAll('main > section.card')].map(s=>s.id).indexOf('cardScorecard')>[...document.querySelectorAll('main > section.card')].map(s=>s.id).indexOf('cardResults')),'back to summary; scorecard sits below Results');
  // fill a whole 18-hole round deterministically through liveSet and compare with a direct engine run
  await pg.evaluate(()=>{
    const rng=mulberry32(7);
    state.players.forEach(p=>{state.scores[p.id]=state.holes.map(()=>({strokes:null,putts:null,dots:0,fir:false,gir:false}));});
    for(let hi=0;hi<18;hi++){
      state.live.hole=hi;
      state.players.forEach(p=>{
        liveSet(p.id,'strokes','tap');
        const d=Math.floor(rng()*4)-1;for(let k=0;k<Math.abs(d);k++)liveSet(p.id,'strokes',d>0?1:-1);
        liveSet(p.id,'putts','tap');if(rng()>0.6)liveSet(p.id,'putts',1);
        if(rng()>0.5)liveSet(p.id,'dots');
        if(state.holes[hi].par!==3&&rng()>0.5)liveSet(p.id,'fir');
        if(rng()>0.5)liveSet(p.id,'gir');
      });
      if(state.holes[hi].par===3&&rng()>0.3)liveCtp(state.players[Math.floor(rng()*4)].id);
    }
  });
  const through=await pg.textContent('.live-stand h3');
  ok(through.includes('Through hole 18'),'standings through hole 18: '+through);
  const liveTot=await pg.evaluate(()=>{const r=computeAll(buildRound());return r.total;});
  // reload -> resumed from localStorage
  await pg.reload();
  ok(await pg.evaluate(()=>!!state.live&&state.live.hole===17&&state.scores.p1[17].strokes!=null),'resumed after reload with data intact');
  const resumedTot=await pg.evaluate(()=>computeAll(buildRound()).total);
  ok(JSON.stringify(liveTot)===JSON.stringify(resumedTot),'totals identical after reload');
  // finish -> normal results with full segments must equal the live totals (all 18 played)
  await pg.evaluate(()=>endLive());
  ok(await pg.evaluate(()=>!state.live&&localStorage.getItem('gbLive')==null),'endLive clears live state + storage');
  const finalTot=await pg.evaluate(()=>computeAll(buildRound()).total);
  ok(JSON.stringify(liveTot)===JSON.stringify(finalTot),'live totals == final totals: '+JSON.stringify(finalTot));
  const z=Object.values(finalTot).reduce((a,b)=>a+b,0);
  ok(Math.abs(z)<0.01,'zero-sum ('+z.toFixed(2)+')');
  // partial round: 7 holes -> no "skipped entirely" warnings in live standings
  await pg.evaluate(()=>{startLive();startLive();});
  await pg.evaluate(()=>{for(let hi=0;hi<7;hi++){state.live.hole=hi;state.players.forEach(p=>{liveSet(p.id,'strokes','tap');liveSet(p.id,'putts','tap');});}});
  const txt=await pg.textContent('#liveWrap');
  ok(txt.includes('Through hole 7')&&!txt.includes('not scored for everyone'),'partial round: through 7, no skipped-hole warning');
  const res=await pg.textContent('#resultsWrap');
  ok(res.includes('through hole 7')&&!res.includes('skipped entirely'),'results section says live through hole 7');
  // sample / import paths still work and clear live
  await pg.evaluate(()=>loadSample());
  ok(await pg.evaluate(()=>!state.live&&localStorage.getItem('gbLive')==null),'loadSample clears live');
  const sampleRes=await pg.textContent('#resultsWrap');
  ok(sampleRes.includes('Who owes what')&&!sampleRes.includes('Live —'),'sample results render normally');
  ok(await pg.evaluate(()=>getComputedStyle(document.getElementById('importPed')).display!=='none'&&document.querySelectorAll('#importPed input[data-name]').length===4&&getComputedStyle(document.getElementById('cardCtp')).display!=='none'),'imported/sample round: player editor + CTP picker shown on the Import side');
  // finished round where nobody won a par 3 (issue #2): the pool line says the bets were returned and the table adds to $0
  const keptCtp=await pg.evaluate(()=>{const k=state.ctpWinners;state.ctpWinners={};renderResults();return k;});
  const finCtp=await ctpCol('#resultsWrap .totals-table');
  const finRes=await pg.textContent('#resultsWrap');
  ok(finCtp.length===4&&finCtp.every(c=>c.txt==='$0'&&!c.neg)&&/Closest to the pin — pool \$\d+/.test(finRes)&&finRes.includes('bets returned'),'no par 3 winner in a finished round: Results say the bets were returned, CTP $0 for everyone');
  ok(await pg.evaluate(()=>{const r=computeAll(buildRound());const add=o=>Math.abs(Object.values(o).reduce((a,b)=>a+b,0))<0.005;return add(r.robinPay.net)&&add(r.medal.net)&&add(r.ctp.net)&&add(r.total)&&Object.values(r.medal.net).some(v=>v!==0);}),'no par 3 winner in a finished round: every game and the overall total add to $0');
  ok(await pg.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'no horizontal overflow with the "bets returned" note showing');
  await pg.evaluate(k=>{state.ctpWinners=k;renderResults();},keptCtp);
  ok(Object.keys(keptCtp).length>0&&!(await pg.textContent('#resultsWrap')).includes('returned'),'sample round winners restored: no "returned" note when somebody won');
  await pg.evaluate(()=>saveRound(false));
  ok((await pg.textContent('#tab-saved')).includes('(1)')&&(await pg.$$('#savedList .seg')).length===1,'saved round appears in the Saved tab with a count');
  await pg.click('#tab-saved');
  ok(await pg.evaluate(()=>['setup','cardPairings','cardCtp','cardResults','cardScorecard'].every(id=>getComputedStyle(document.getElementById(id)).display==='none')),'Saved tab hides the working sections');
  await pg.click('#savedList button.small');
  ok(await pg.evaluate(()=>{const l=document.getElementById('savedList').textContent;return l.includes('Who owes what')&&!!document.querySelector('#savedList table.sc')&&!document.querySelector('#savedList input')&&l.includes('All rounds');}),'opening a saved round shows read-only results + scorecard');
  const savedTot=await pg.evaluate(()=>[...document.querySelectorAll('#savedList .totals-table tbody tr')].map(tr=>tr.lastElementChild.textContent).join(','));
  await pg.click('text=‹ All rounds');
  ok((await pg.$$('#savedList .seg')).length===1&&!(await pg.$('#savedList table.sc')),'back to the list');
  await pg.click('#savedList button.small');await pg.click('text=Edit in Play tab');
  ok(await pg.evaluate(()=>curTab==='live'&&loadedId!=null&&getComputedStyle(document.getElementById('cardResults')).display!=='none'),'Edit in Play tab loads the round into the working sections');
  const workTot=await pg.evaluate(()=>[...document.querySelectorAll('#resultsWrap .totals-table tbody tr')].map(tr=>tr.lastElementChild.textContent).join(','));
  ok(savedTot===workTot&&savedTot.length>0,'viewer totals match the working results: '+workTot);
  // saving a second round keeps the first; backup restore merges without duplicates
  await pg.evaluate(()=>{document.getElementById('roundName').value='Second round';saveRound(true);});
  ok(await pg.evaluate(()=>loadStore().length===2),'saving a second round keeps both');
  const backup=await pg.evaluate(()=>JSON.stringify({app:'golf-betting',rounds:loadStore()}));
  await pg.evaluate(()=>{localStorage.removeItem('gbRounds');renderSaved();});
  ok(await pg.evaluate(()=>loadStore().length===0),'(simulated wipe) archive empty');
  await pg.evaluate(b=>{restoreRounds(new File([b],'b.json',{type:'application/json'}));},backup);
  await pg.waitForTimeout(200);
  ok(await pg.evaluate(()=>loadStore().length===2),'restore brings both rounds back');
  await pg.evaluate(b=>{restoreRounds(new File([b],'b.json',{type:'application/json'}));},backup);
  await pg.waitForTimeout(200);
  ok(await pg.evaluate(()=>loadStore().length===2),'restoring again does not duplicate');
  // a round saved before v17.3 with Closest to the pin on and no winner: its stored summary still carries the old
  // charge (everyone down the bet). The Saved list must show the same money as the opened round, adding to $0.
  const oldBet=await pg.evaluate(()=>{
    const arr=loadStore();const r=JSON.parse(JSON.stringify(arr[0]));
    r.id='old-no-winner';r.name='Old no-winner round';r.state.ctpWinners={};r.ui.games.ctp=true;
    const st=r.state,u=r.ui,ids=st.players.map(p=>p.id);
    const c=computeAll({holes:st.holes,players:st.players,scores:st.scores,segments:st.segments,ctpWinners:{},bets:u.bets,payoutSplits:{small:[0.6,0.4],large:[0.6,0.3,0.1],largeThreshold:9},robinVars:u.robinVars});
    r.summary={};st.players.forEach(p=>{r.summary[p.name]=round2((u.games.robin?c.robinPay.net[p.id]:0)+(u.games.medal?c.medal.net[p.id]:0)-u.bets.ctpPerPlayer);}); // what v17.2 stored
    const before=JSON.stringify(r);arr.unshift(r);saveStore(arr);savedOpenId=null;renderSaved();
    window.__oldRound=before;return u.bets.ctpPerPlayer;});
  await pg.click('#tab-saved');
  const listTot=await pg.evaluate(()=>{const row=[...document.querySelectorAll('#savedList .seg')].find(x=>x.textContent.includes('Old no-winner round'));
    const o={};(row.querySelector('br').nextElementSibling.textContent.match(/\S+ [+−]?\$[\d.]+/g)||[]).forEach(t=>{const m=t.match(/^(\S+) ([+−]?)\$([\d.]+)$/);o[m[1]]=(m[2]==='−'?-1:1)*parseFloat(m[3]);});return o;});
  await pg.evaluate(()=>viewSaved('old-no-winner'));
  const openTot=await pg.evaluate(()=>{const o={};document.querySelectorAll('#savedList .totals-table tbody tr').forEach(tr=>{o[tr.firstElementChild.textContent]=parseFloat(tr.lastElementChild.textContent.replace(/[+$]/g,''));});return o;});
  const sortd=o=>JSON.stringify(Object.entries(o).sort());
  ok(oldBet>0&&Object.keys(listTot).length===4&&sortd(listTot)===sortd(openTot)&&Math.abs(Object.values(listTot).reduce((a,b)=>a+b,0))<0.005,'round saved before v17.3 with no par 3 winner: Saved list shows the same totals as the opened round, adding to $0: '+JSON.stringify(listTot));
  ok((await pg.textContent('#savedList')).includes('bets returned'),'opened saved round with no par 3 winner says the bets were returned');
  ok(await pg.evaluate(()=>JSON.stringify(loadStore().find(r=>r.id==='old-no-winner'))===window.__oldRound),'showing an old saved round does not rewrite what is stored');
  await pg.evaluate(()=>closeSavedView());
  ok(await pg.evaluate(()=>{localStorage.setItem('gbRounds',JSON.stringify([{id:'broken',name:'Broken old round',savedAt:1,state:{players:null},summary:{Rod:5,Jon:-5}}].concat(loadStore())));renderSaved();
    const row=[...document.querySelectorAll('#savedList .seg')].find(x=>x.textContent.includes('Broken old round'));return !!row&&row.textContent.includes('Rod +$5')&&row.textContent.includes('Jon −$5')&&document.querySelectorAll('#savedList .seg').length===loadStore().length;}),'a stored round that cannot be rebuilt still lists, with its stored summary');
  await pg.evaluate(()=>{saveStore(loadStore().filter(r=>r.id!=='broken'&&r.id!=='old-no-winner'));renderSaved();});
  await pg.click('#tab-live');
  await pg.screenshot({path:'live-shot.png',fullPage:false});
  // screenshot of the live panel for a visual check
  await pg.evaluate(()=>{startLive();startLive();state.live.hole=0;liveSet('p1','strokes','tap');liveSet('p1','putts','tap');liveSet('p1','fir');liveSet('p2','strokes','tap');});
  await pg.evaluate(()=>document.getElementById('liveCard').scrollIntoView());
  await pg.screenshot({path:'live-list.png',fullPage:false});
  await pg.evaluate(()=>openSheet('p3'));
  await pg.waitForTimeout(300);
  await pg.screenshot({path:'live-sheet.png',fullPage:false});
  await br.close();srv.close();
  console.log(fails?`\n${fails} FAILED`:'\nALL PASSED');process.exit(fails?1:0);
})();
