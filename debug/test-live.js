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
  // Issue #6: this whole walk-through runs as a phone whose browser cannot listen (the test browser ships a
  // SpeechRecognition of its own), so every check below also proves the app is unchanged without it.
  await ctx.addInitScript(()=>{delete window.SpeechRecognition;delete window.webkitSpeechRecognition;});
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
  // rule fixes from Rod's tests on 14 Dec (issue #6)
  await vcheck('Rod un cinco dos putts',4,{p1:sc(5,2,null,null)},[],'"un cinco" is "a five": Rod 5 strokes, 2 putts, nothing left over');
  await vcheck('Rod una cinco Jon cuatro un putt Max un Leo una',4,{p1:sc(5,null,null,null),p2:sc(4,1,null,null),p3:sc(1,null,null,null),p4:sc(1,null,null,null)},[],'"un putt" is still 1 putt, and "un" / "una" alone is still strokes 1');
  ok(await pg.evaluate(()=>['zero putts','cero putts','0 putts','no putts'].every(t=>{const r=parseVoiceScores('Rod four '+t+' green',[{id:'p1',name:'Rod'}],4);return r.scores.p1.strokes===4&&r.scores.p1.putts===0&&r.scores.p1.gir===true&&r.unused.length===0;})),'voice: zero putts, cero putts, 0 putts and no putts all give putts 0');
  await vcheck('Rod zero Jon 0 Max cero',4,{p1:sc(null,null,null,null),p2:sc(null,null,null,null),p3:sc(null,null,null,null)},['zero','0','cero'],'strokes still accept only 1–15: zero is not a score');
  await vcheck('Rod cinco con dos putts, no fairway, green in regulation',4,{p1:sc(5,2,false,true)},[],'"Rod cinco con dos putts, no fairway, green in regulation" → Rod 5/2/missed/hit, nothing left over');
  ok(await pg.evaluate(()=>['con','with','and','y','in','en','regulation','hit','made','had','the','el','la','de','strokes','golpes','tiros','um','uh'].every(w=>{const r=parseVoiceScores('Rod five '+w+' two putts '+w+' green',[{id:'p1',name:'Rod'}],4);return JSON.stringify(r)===JSON.stringify({scores:{p1:{strokes:5,putts:2,fir:null,gir:true}},unused:[]});})),'voice: small words (con, with, and, y, in, en, regulation, hit, made, had, the, el, la, de, strokes, golpes, tiros, um, uh) are skipped and the rest of the player\'s part is kept');
  await vcheck('Rod made a five, missed the fairway, falló el green',4,{p1:sc(5,null,false,false)},[],'"missed the fairway" and "falló el green": an article between the miss word and what was missed still means missed');
  // a miss word next to "and" / "y" / "con" / "with" could belong to either side: neither is assigned (reviewer, issue #6)
  await vcheck('Rod cinco dos putts calle no y green',4,{p1:sc(5,2,true,null)},['no y green'],'"calle no y green" → the green is not guessed (unknown) and "no y green" is reported');
  await vcheck('Rod five two putts fairway missed and green',4,{p1:sc(5,2,true,null)},['missed and green'],'"fairway missed and green" → the green is not guessed (unknown) and "missed and green" is reported');
  ok(await pg.evaluate(()=>['con','with','and','y','e','in','en','hit','made','had','de','um','uh'].every(w=>['missed','no','falló','sin'].every(m=>{const r=parseVoiceScores('Rod five '+m+' '+w+' green '+m+' '+w+' the fairway',[{id:'p1',name:'Rod'}],4);return r.scores.p1.strokes===5&&r.scores.p1.gir===null&&r.scores.p1.fir===null&&r.unused.length===1;}))),'voice: a miss word never reaches over a small word other than the / el / la to mark a fairway or green missed, or hit');
  await vcheck('Rod five two the putts Jon four made the putt Max six no the putts',4,{p1:sc(5,null,null,null),p2:sc(4,null,null,null),p3:sc(6,null,null,null)},['two the putts','putt','no the putts'],'putts need the number right before the putt word: a small word in between gives no putts, and the strokes are kept');
  await vcheck('Rod six two putts on the green',4,{p1:sc(6,2,null,null)},['on the green'],'"two putts on the green" is not a green hit ("on" is not a skipped word)');
  await vcheck('And Rod five Bob and six two putts',4,{p1:sc(5,null,null,null)},['Bob and six two putts'],'a small word does not hide a name that is not in the round: his scores still go to nobody');
  await vcheck('Rod five for two putts',4,{p1:sc(5,null,null,null)},['for two putts'],'"for" is not skipped (it is how a phone often hears "four")');
  ok(same(await voice('de la Cruz cinco y dos putts el green',4,[{id:'a',name:'De la Cruz'}]),{scores:{a:sc(5,2,null,true)},unused:[]}),'voice: a player whose name starts with a small word is still found by name');
  // pure and silent: nothing on the page changes and nothing is fetched
  ok(pureBefore===await pg.evaluate(()=>JSON.stringify([state,{...localStorage},document.body.innerHTML]))&&same(VP,[{id:'p1',name:'Rod'},{id:'p2',name:'Jon'},{id:'p3',name:'Max'},{id:'p4',name:'Leo'}]),'voice: parsing changes nothing in the round, on the phone storage or on the screen');
  pg.off('request',onReq);
  ok(reqs.length===0,'voice: parsing makes no network call'+(reqs.length?': '+reqs.join(', '):''));
  // (Until issue #6 a check here said the parser was not called from any screen. Issue #6 makes the confirm panel
  // call it, so Rod agreed on 14 Dec to replace that check with "voice panel: the heard text is read by the parser" below.)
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
  ok(await pg.evaluate(()=>window.SpeechRecognition===undefined&&window.webkitSpeechRecognition===undefined&&!voiceSR()&&!document.getElementById('voiceBar')&&!document.querySelector('#liveWrap .voice-btn, #liveWrap .voice-lang')&&!document.getElementById('liveWrap').textContent.includes('Speak scores')),'voice: with speech recognition unavailable, the Speak scores button and the EN / ES switch are absent from the live hole');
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

  // ===== Voice scoring 2 of 2 (issue #6): Speak scores button, EN / ES switch and the confirm panel =====
  // A second phone with a stand-in SpeechRecognition (the real one cannot run headless). Like iPhone Safari it
  // sends results but no "end" unless told to. say() = words heard, late() = an event that was already on its way.
  const ctx2=await br.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await ctx2.addInitScript(()=>{
    window.__recs=[];window.__sr={throwNext:0,noAudio:false,endOnStop:false,endOnAbort:false};
    class FakeSR{
      constructor(){this.started=0;this.stopped=0;this.aborted=0;this.threw=0;window.__recs.push(this);}
      start(){if(window.__sr.throwNext>0){window.__sr.throwNext--;this.threw++;const e=new Error('recognition has already started');e.name='InvalidStateError';throw e;}
        this.started++;this.h={result:this.onresult,end:this.onend,error:this.onerror};
        if(!window.__sr.noAudio&&this.onaudiostart)this.onaudiostart();}
      stop(){this.stopped++;if(window.__sr.endOnStop){const f=this.onend;setTimeout(()=>{if(f)f();},0);}}
      abort(){this.aborted++;if(window.__sr.endOnAbort){const f=this.onend;setTimeout(()=>{if(f)f();},0);}}
      say(text,final){if(this.onresult)this.onresult({results:[Object.assign([{transcript:text}],{isFinal:final!==false})]});}
      fail(code){if(this.onerror)this.onerror({error:code});if(this.onend)this.onend();}
      end(){if(this.onend)this.onend();}
      late(text){this.h.error({error:'network'});this.h.result({results:[Object.assign([{transcript:text}],{isFinal:true})]});this.h.end();}
    }
    window.SpeechRecognition=FakeSR;window.webkitSpeechRecognition=FakeSR;
  });
  const p2=await ctx2.newPage();
  p2.on('pageerror',e=>{console.log('PAGEERROR (voice page)',e.message);fails++;});
  const reqs2=[];p2.on('request',r=>reqs2.push(r.url()));
  await p2.goto('http://localhost:8765/');
  const setup2=()=>p2.evaluate(()=>{state.players=[{id:'p1',name:'Rod',handicap:14},{id:'p2',name:'Jon',handicap:5},{id:'p3',name:'Max',handicap:21},{id:'p4',name:'Leo',handicap:11}];init();});
  await setup2();
  ok(await p2.evaluate(()=>!state.live&&!document.getElementById('voiceBar')),'voice: no Speak scores button before the round starts');
  await p2.click('#liveWrap .bar button:not(.ghost)');
  ok(await p2.evaluate(()=>{const b=document.querySelector('#liveWrap .voice-btn'),l=[...document.querySelectorAll('#liveWrap .voice-lang button')];
    return state.live.hole===0&&state.holes[0].par===4&&!!b&&b.textContent==='🎤 Speak scores'&&b.getBoundingClientRect().height>=44&&l.map(x=>x.textContent).join()==='EN,ES'&&l[0].classList.contains('on')&&!l[1].classList.contains('on')&&localStorage.getItem('gbVoiceLang')===null;}),'voice: with speech recognition available, the live hole shows "🎤 Speak scores" and the EN / ES switch (EN to start with)');
  ok(await p2.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'voice: no horizontal overflow at 390px with the button and switch showing');
  const FULL='Rod five two putts fairway green Jon four one putt missed fairway green Max six three putts fairway missed green Leo five two putts missed fairway missed green';
  const FULLROWS=[['Rod','5','2','✓ hit','✓ hit'],['Jon','4','1','✗ miss','✓ hit'],['Max','6','3','✓ hit','✗ miss'],['Leo','5','2','✗ miss','✗ miss']];
  const FULLSAVED=[[5,2,true,true],[4,1,false,true],[6,3,true,false],[5,2,false,false]];
  const hole2=hi=>p2.evaluate(hi=>state.players.map(p=>{const s=state.scores[p.id][hi];return[s.strokes,s.putts,s.fir,s.gir];}),hi);
  const NONE=[0,1,2,3].map(()=>[null,null,false,false]); // a hole nobody has a score on
  const panel=()=>p2.evaluate(()=>{const el=document.querySelector('#voicePanel .sheet-panel');if(!el||getComputedStyle(document.getElementById('voicePanel')).display==='none')return null;
    const trs=[...el.querySelectorAll('tbody tr')];
    return{heard:el.querySelector('.vp-heard').textContent,rows:trs.map(tr=>[...tr.children].map(td=>td.textContent.trim())),q:trs.map(tr=>tr.querySelectorAll('.vp-q').length),off:trs.map(tr=>tr.classList.contains('vp-off')),
      unused:(el.querySelector('.vp-unused')||{textContent:''}).textContent,status:el.querySelector('.voice-msg').textContent,save:el.querySelector('#vpSave').textContent,saveOff:el.querySelector('#vpSave').disabled,
      buttons:[...el.querySelectorAll('.vp-bar button')].map(b=>b.textContent.replace(/Saving in \d…/,'Save')).join()};});
  const bar=()=>p2.evaluate(()=>{const b=document.querySelector('#liveWrap .voice-btn');return{on:b.classList.contains('on'),txt:b.textContent,msg:document.querySelector('#voiceBar .voice-msg').textContent,recs:window.__recs.length};});
  const clear2=()=>p2.evaluate(()=>{state.players.forEach(p=>liveClear(p.id));});
  const fast=()=>p2.evaluate(()=>{VOICE_FINAL_MS=60;VOICE_RETRY_MS=60;});
  await fast();

  // every tap records again: three taps in a row, the recognizer sends a final result and never "end"
  await p2.click('#liveWrap .voice-btn');
  let b2=await bar();
  ok(b2.recs===1&&b2.on&&b2.txt.includes('Listening')&&b2.msg.includes('Listening')&&await p2.evaluate(()=>window.__recs[0].started===1&&window.__recs[0].lang==='en-US'),'voice: one tap starts listening in English and the button shows it is listening');
  await p2.evaluate(()=>window.__recs[0].say('Rod five two putts fairway green'));
  await p2.waitForTimeout(250);
  let pn=await panel();b2=await bar();
  ok(!!pn&&pn.heard.includes('“Rod five two putts fairway green”')&&!b2.on&&pn.buttons==='Save,Try again,Cancel','voice: tap 1 — the final result closes the session with no "end" event and the panel shows the text heard, with Save, Try again and Cancel');
  ok(pn.save==='Saving in 4…','voice: a clean hole shows the 4-second countdown on the Save button ("Saving in 4…")');
  await p2.click('#vpAgain');
  b2=await bar();
  ok(b2.recs===2&&b2.on&&(await panel())===null&&await p2.evaluate(()=>window.__recs[1]!==window.__recs[0]&&window.__recs[1].started===1&&window.__recs[0].started===1),'voice: tap 2 (Try again) makes a new recognizer and listens again');
  await p2.evaluate(()=>window.__recs[1].say('Jon four one putt'));
  await p2.waitForTimeout(250);
  pn=await panel();
  ok(!!pn&&pn.heard.includes('“Jon four one putt”')&&!pn.heard.includes('Rod'),'voice: tap 2 — records and shows its own heard text');
  await p2.evaluate(()=>{window.__recs[0].late('Max nine');window.__recs[1].late('Leo nine');});
  await p2.waitForTimeout(250);
  pn=await panel();
  ok(!!pn&&pn.heard.includes('“Jon four one putt”')&&!pn.heard.includes('nine')&&same(pn.rows[1],['Jon','4','1','?','?']),'voice: a late event from an old recognizer does not change the screen');
  await p2.click('#vpCancel');
  ok((await panel())===null&&(await bar()).msg.includes('Nothing was saved'),'voice: Cancel closes the panel and says nothing was saved');
  await p2.click('#liveWrap .voice-btn');
  await p2.evaluate(()=>window.__recs[2].say('Max six three putts'));
  await p2.waitForTimeout(250);
  pn=await panel();
  ok((await bar()).recs===3&&!!pn&&pn.heard.includes('“Max six three putts”')&&await p2.evaluate(()=>window.__recs.every(r=>r.started===1)),'voice: tap 3 — a third recognizer records and shows its own heard text');
  await p2.click('#vpCancel');
  ok(same(await hole2(0),NONE),'voice: three recordings looked at and cancelled → no score was saved');
  // start() throws because the old recognizer is still busy → abort and start again, once
  await p2.evaluate(()=>{window.__sr.throwNext=1;window.__sr.endOnAbort=true;});
  await p2.click('#liveWrap .voice-btn');
  await p2.waitForTimeout(200);
  ok(await p2.evaluate(()=>{const r=window.__recs[3];return window.__recs.length===4&&r.threw===1&&r.aborted>=1&&r.started===1;})&&(await bar()).on,'voice: if start() throws because the old recognizer is still busy, it is aborted and started again once (an "end" sent by that abort does not close the new session)');
  await p2.evaluate(()=>{window.__sr.endOnAbort=false;});
  await p2.evaluate(()=>window.__recs[3].say('Leo five'));
  await p2.waitForTimeout(250);
  ok(((await panel())||{heard:''}).heard.includes('“Leo five”'),'voice: the restarted recognizer records');
  await p2.click('#vpCancel');
  // tapping the button again stops listening and uses what was heard so far
  await p2.evaluate(()=>{window.__sr.endOnStop=true;});
  await p2.click('#liveWrap .voice-btn');
  await p2.evaluate(()=>window.__recs[4].say('Rod five',false));
  ok((await bar()).msg==='Rod five'&&(await panel())===null,'voice: words show under the button while listening');
  await p2.click('#liveWrap .voice-btn');
  await p2.waitForTimeout(150);
  ok(await p2.evaluate(()=>window.__recs.length===5&&window.__recs[4].stopped===1)&&((await panel())||{heard:''}).heard.includes('“Rod five”')&&!(await bar()).on,'voice: tapping the button again stops listening (no new recognizer) and shows what was heard');
  await p2.click('#vpCancel');
  // tapping a score in, leaving the Play tab or ending the round stops the microphone, and what it hears afterwards is dropped
  await p2.click('#liveWrap .voice-btn');
  await p2.click('.prow:nth-child(2) .addscore');
  ok(await p2.evaluate(()=>!voiceSes&&!!document.querySelector('#sheet .sheet-panel')&&!document.querySelector('#liveWrap .voice-btn').classList.contains('on')),'voice: opening a player\'s tap sheet stops listening');
  await p2.evaluate(()=>{window.__recs[window.__recs.length-1].late('Jon nine');closeSheet();});
  await p2.click('#liveWrap .voice-btn');
  await p2.evaluate(()=>{showTab('saved');});
  ok(await p2.evaluate(()=>!voiceSes),'voice: leaving the Play tab stops listening');
  await p2.evaluate(()=>{window.__recs[window.__recs.length-1].late('Jon nine');showTab('live');});
  await p2.waitForTimeout(150);
  ok((await panel())===null&&same(await hole2(0),NONE)&&!(await bar()).on,'voice: words that arrive after listening was stopped open no panel and save nothing');
  // refused, silent, no signal: a message says which, and nothing is saved
  const failCase=async(setup,act,want,label)=>{
    await p2.evaluate(setup);await p2.click('#liveWrap .voice-btn');await p2.evaluate(act);await p2.waitForTimeout(150);
    const b=await bar();ok(!b.on&&b.msg.includes(want)&&b.msg.includes('Nothing was saved')&&(await panel())===null&&same(await hole2(0),NONE),'voice: '+label+' → "'+want+'…", nothing saved'+(b.msg.includes(want)?'':' — got "'+b.msg+'"'));};
  await failCase(()=>{window.__sr.noAudio=true;},()=>window.__recs[window.__recs.length-1].fail('not-allowed'),'not allowed','microphone refused');
  await failCase(()=>{window.__sr.noAudio=true;},()=>window.__recs[window.__recs.length-1].end(),'never turned on','the microphone never turned on');
  await failCase(()=>{window.__sr.noAudio=false;},()=>window.__recs[window.__recs.length-1].end(),'was on but no words came through','microphone on but no words');
  await failCase(()=>{window.__sr.noAudio=false;},()=>window.__recs[window.__recs.length-1].fail('network'),'No signal','no signal');
  await failCase(()=>{window.__sr.noAudio=false;},()=>{const r=window.__recs[window.__recs.length-1];r.say('Rod five',false);r.fail('network');},'No signal','recognition failing after a few words');
  await failCase(()=>{window.__sr.noAudio=false;VOICE_QUIET_MS=80;},()=>{},'was on but no words came through','no words for the whole quiet limit (10 seconds on the phone): it stops listening by itself');
  ok(await p2.evaluate(()=>{const r=window.__recs[window.__recs.length-1];const ok=r.stopped===1;VOICE_QUIET_MS=10000;window.__sr.endOnStop=false;return ok;}),'voice: after the quiet limit the recognizer was told to stop');
  // words, then silence, and the phone never says it is done (no final result, no "end")
  await p2.evaluate(()=>{VOICE_IDLE_MS=80;window.__sr.endOnStop=true;});
  await p2.click('#liveWrap .voice-btn');
  await p2.evaluate(()=>window.__recs[window.__recs.length-1].say('Jon four',false));
  await p2.waitForTimeout(300);
  ok(((await panel())||{heard:''}).heard.includes('“Jon four”')&&!(await bar()).on,'voice: words then silence with no final result → listening still stops by itself and shows what was heard');
  await p2.click('#vpCancel');
  await p2.evaluate(()=>{VOICE_IDLE_MS=5000;window.__sr.endOnStop=false;});

  // the confirm panel, from the heard text (voiceHeard is where listening hands over)
  ok(await p2.evaluate(()=>{const real=parseVoiceScores,calls=[];window.parseVoiceScores=function(...a){calls.push(a);return real(...a);};
    voiceHeard('Rod five');window.parseVoiceScores=real;voiceCancel();
    return calls.length===1&&calls[0][0]==='Rod five'&&calls[0][1]===state.players&&calls[0][2]===state.holes[state.live.hole].par;}),'voice panel: the heard text is read by the parser, with the round\'s players and the current hole\'s par');
  await p2.evaluate(t=>voiceHeard(t),FULL);
  pn=await panel();
  ok(!!pn&&pn.heard.includes(FULL)&&same(pn.rows,FULLROWS)&&pn.q.every(n=>n===0)&&pn.unused===''&&pn.save==='Saving in 4…','voice panel: hole 1 par 4, the full English sentence → four rows: Rod 5/2/hit/hit, Jon 4/1/miss/hit, Max 6/3/hit/miss, Leo 5/2/miss/miss');
  ok(same(await hole2(0),NONE)&&await p2.evaluate(()=>!holeComplete(0)&&playedHoleCount()===0),'voice panel: before Save no score exists for hole 1');
  ok(await p2.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth&&[...document.querySelectorAll('#voicePanel .sheet-panel, #voicePanel table, #voicePanel .vp-bar')].every(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=window.innerWidth+0.5&&el.scrollWidth<=el.clientWidth+1;})),'voice panel: no horizontal overflow at 390px with the confirm panel open');
  await p2.evaluate(()=>{state.scores.p1[0].dots=2;setFlag('p1',0,'strokes',true);setFlag('p1',0,'putts',true);});
  await p2.click('#vpSave');
  ok((await panel())===null&&same(await hole2(0),FULLSAVED),'voice panel: after Save the four players have strokes 5, 4, 6, 5 and putts 2, 1, 3, 2 on hole 1 (fairway and green as said)');
  ok(await p2.evaluate(()=>{const t=document.getElementById('liveWrap').textContent,r=document.getElementById('resultsWrap').textContent,s=document.querySelector('.prow:nth-child(1) .psum').textContent;
    return holeComplete(0)&&t.includes('Through hole 1')&&r.includes('through hole 1')&&s.includes('5')&&s.includes('2 putts')&&s.includes('FW ✓')&&s.includes('GR ✓')&&document.querySelector('#scorecardWrap table.sc')!==null&&t.includes('Saved by voice: Rod 5, Jon 4, Max 6, Leo 5.');}),'voice panel: after Save the player rows, the standings and the results update');
  ok(await p2.evaluate(()=>state.scores.p1[0].dots===2&&!isFlagged('p1',0,'strokes')&&!isFlagged('p1',0,'putts')&&state.scores.p1[0].firDir===null&&Object.keys(state.ctpWinners).length===0),'voice panel: Save keeps the dots already on the hole and clears the same flags the tap sheet clears');
  ok(await p2.evaluate(()=>{const l=JSON.parse(localStorage.getItem('gbLive'));return l.state.scores.p3[0].strokes===6&&l.state.scores.p3[0].putts===3;}),'voice panel: a voice save is written to the phone like a tapped score (saveLive)');
  // saves by itself when the countdown ends, with no tap at all
  await clear2();
  await p2.evaluate(()=>{VOICE_SAVE_MS=600;});
  await p2.evaluate(t=>voiceHeard(t),FULL);
  pn=await panel();
  ok(!!pn&&pn.save==='Saving in 1…'&&pn.status.includes('Saving by itself')&&same(await hole2(0),NONE),'voice panel: the same sentence starts the countdown, and nothing is saved while it runs');
  await p2.waitForTimeout(1100);
  ok((await panel())===null&&same(await hole2(0),FULLSAVED),'voice panel: with no tap at all, the four scores are saved when the countdown ends');
  // Cancel and Try again during the countdown save nothing
  await clear2();
  await p2.evaluate(t=>voiceHeard(t),FULL);await p2.click('#vpCancel');await p2.waitForTimeout(1000);
  ok((await panel())===null&&same(await hole2(0),NONE),'voice panel: Cancel during the countdown saves nothing');
  await p2.evaluate(t=>voiceHeard(t),FULL);await p2.click('#vpAgain');await p2.waitForTimeout(1000);
  ok((await panel())===null&&same(await hole2(0),NONE)&&(await bar()).on,'voice panel: Try again during the countdown saves nothing (and listens again)');
  await p2.evaluate(()=>voiceEnd(voiceSes,true));
  ok(!(await bar()).on,'voice: listening dropped');
  // text not understood → no countdown, waits for Save
  await p2.evaluate(()=>voiceHeard('Rod five two putts Bob'));
  pn=await panel();
  ok(!!pn&&pn.save==='Save'&&!pn.saveOff&&pn.unused.includes('Bob')&&pn.status.includes('nothing is saved until you tap Save')&&await p2.evaluate(()=>voicePend.left===null&&voicePend.timer===null),'voice panel: "Rod five two putts Bob" → "Bob" shown as not understood, no countdown');
  await p2.waitForTimeout(1000);
  ok(!!(await panel())&&same(await hole2(0),NONE),'voice panel: text not understood → nothing is saved while it waits');
  await p2.click('#vpSave');
  ok(same(await hole2(0),[[5,2,null,null],[null,null,false,false],[null,null,false,false],[null,null,false,false]]),'voice panel: after tapping Save, Rod has 5 strokes and 2 putts, and nobody else has a score');
  // partial: only strokes heard for two players
  await p2.evaluate(()=>voiceHeard('Rod five Jon four'));
  pn=await panel();
  ok(!!pn&&same(pn.rows,[['Rod','5 was 5','?was 2','?','?'],['Jon','4','?','?','?'],['Max','—','—','—','—'],['Leo','—','—','—','—']])&&same(pn.q,[3,3,0,0])&&same(pn.off,[false,false,true,true]),'voice panel: "Rod five Jon four" → Rod and Jon with "?" for putts, fairway and green, no values for Max and Leo, and Rod\'s old strokes beside the new');
  ok(pn.save==='Save'&&pn.status.includes('erase values already recorded')&&await p2.evaluate(()=>voicePend.left===null),'voice panel: Rod already had 2 putts and they were not said again → "was 2" is shown and there is no countdown');
  await p2.click('#vpSave');
  ok(same(await hole2(0),[[5,null,null,null],[4,null,null,null],[null,null,false,false],[null,null,false,false]]),'voice panel: Save stores strokes for Rod and Jon only; putts, fairway and green are not recorded (null), never a default');
  ok(await p2.evaluate(()=>{const a=document.querySelector('.prow:nth-child(1) .psum').textContent,c=document.querySelector('.prow:nth-child(3)');return a.includes('putts?')&&a.includes('FW ?')&&a.includes('GR ?')&&!c.classList.contains('done');}),'voice panel: values that were not said show as "?" on the player row, not as a miss');
  // nothing understood
  await p2.evaluate(()=>voiceHeard('Bob five'));
  pn=await panel();
  ok(!!pn&&pn.saveOff&&pn.save==='Save'&&pn.status.includes('Nothing was understood')&&pn.unused.includes('Bob five')&&pn.off.every(x=>x),'voice panel: "Bob five" → the panel says nothing was understood and Save is disabled');
  await p2.evaluate(()=>voiceSave());
  ok(!!(await panel())&&same(await hole2(0),[[5,null,null,null],[4,null,null,null],[null,null,false,false],[null,null,false,false]]),'voice panel: with nothing understood, even a forced Save changes nothing');
  await p2.click('#vpCancel');
  await p2.evaluate(()=>voiceHeard('Max two putts'));
  pn=await panel();
  ok(!!pn&&pn.saveOff&&pn.status.includes('No strokes were heard')&&pn.rows[2][0].includes('not saved')&&pn.q[2]===3,'voice panel: a name with putts but no strokes → nothing to save, Save disabled');
  await p2.click('#voicePanel .sheet-back',{position:{x:5,y:5}});
  ok((await panel())===null&&await p2.evaluate(()=>state.scores.p3[0].strokes===null&&state.scores.p3[0].putts===null),'voice panel: tapping outside the panel cancels and saves nothing');
  // a long sentence with a very long word still fits
  await p2.evaluate(()=>voiceHeard('Rod five two putts fairway green '+'supercalifragilisticoespialidoso'.repeat(3)+' and then a lot more words that nobody in the group understood at all on this hole'));
  ok(await p2.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth&&[...document.querySelectorAll('#voicePanel .sheet-panel, #voicePanel .vp-heard, #voicePanel .vp-unused')].every(el=>el.getBoundingClientRect().right<=window.innerWidth+0.5&&el.scrollWidth<=el.clientWidth+1)),'voice panel: no horizontal overflow at 390px with a long heard text');
  await p2.click('#vpCancel');
  // par 3: fairway is not applicable, the Closest to the pin winner stays as tapped
  await p2.evaluate(()=>{liveGo(2);liveCtp('p2');});
  await p2.evaluate(()=>voiceHeard('Rod three two putts fairway green'));
  pn=await panel();
  ok(!!pn&&same(pn.rows[0],['Rod','3','2','—','✓ hit']),'voice panel: on a par 3 the fairway column shows "—"');
  await p2.click('#vpSave');
  ok(same((await hole2(2))[0],[3,2,null,true])&&await p2.evaluate(()=>state.ctpWinners[2]==='p2'),'voice panel: par 3 saved with fairway not applicable, and the Closest to the pin winner is not touched');
  // a spoken correction replaces the player's score; when that wipes recorded values it waits for Save (Rod, 14 Dec)
  await p2.evaluate(t=>{liveGo(1);voiceHeard(t);voiceSave();},FULL);
  ok(same(await hole2(1),FULLSAVED),'voice panel: hole 2 saved in full by voice');
  await p2.evaluate(()=>voiceHeard('Rod six'));
  pn=await panel();
  ok(!!pn&&same(pn.rows[0],['Rod','6 was 5','?was 2','?was ✓ hit','?was ✓ hit'])&&pn.save==='Save'&&!pn.saveOff&&pn.status.includes('erase values already recorded')&&await p2.evaluate(()=>voicePend.left===null&&voicePend.timer===null),'voice panel: "Rod six" on a hole where Rod has a full score → shows what would be lost and does not count down');
  await p2.waitForTimeout(1000);
  ok(!!(await panel())&&same(await hole2(1),FULLSAVED),'voice panel: a correction that would erase recorded values saves nothing by itself');
  await p2.click('#vpSave');
  ok(same((await hole2(1))[0],[6,null,null,null])&&same((await hole2(1)).slice(1),FULLSAVED.slice(1)),'voice panel: after tapping Save, Rod has 6 strokes and the values not said are not recorded; the others are untouched');
  await p2.evaluate(()=>voiceHeard('Jon five two putts fairway no green'));
  pn=await panel();
  ok(!!pn&&same(pn.rows[1],['Jon','5 was 4','2','✓ hit','✗ miss'])&&pn.save.startsWith('Saving in')&&await p2.evaluate(()=>voicePend.left!==null),'voice panel: a correction that says everything again loses nothing, so it still saves by itself');
  await p2.click('#vpCancel');
  // the tap sheet keeps "not recorded" unless the value is tapped (reviewer, issue #6; Rod chose this on 14 Dec)
  await p2.click('.prow:nth-child(1) .addscore');
  ok(await p2.evaluate(()=>{const t=document.querySelector('#sheet .sheet-panel');return !!t&&t.querySelector('.vstep:nth-child(1) .vval').textContent.trim()==='6'&&t.querySelector('.vstep:nth-child(2) .vval').textContent.trim()==='?'&&t.textContent.includes('fairway not recorded')&&t.textContent.includes('Green in reg ?')&&!t.querySelector('.hit-big.on')&&!t.querySelector('.tee-arrow.on');}),'tap sheet: a spoken score with putts, fairway and green not said opens showing "?" for them');
  await p2.click('#sheet .dots-chip button:last-child');
  await p2.click('#sheet .enter-btn');
  ok(same((await hole2(1))[0],[6,null,null,null])&&await p2.evaluate(()=>state.scores.p1[1].dots===1&&!document.querySelector('#sheet .sheet-panel')&&document.querySelector('.prow:nth-child(1) .psum').textContent.includes('FW ?')),'tap sheet: adding a dot and tapping Enter keeps putts, fairway and green not recorded (no 2 putts / missed / missed made up)');
  const robinSkip=await p2.evaluate(()=>computeAll(buildRound()).robin.skipped);
  ok(robinSkip.fir>=1&&robinSkip.gir>=1&&robinSkip.putts>=1&&(await p2.textContent('#liveWrap')).includes('skipped'),'tap sheet: Robin still skips and flags the values that were never said: '+JSON.stringify(robinSkip));
  await p2.click('.prow:nth-child(1) .addscore');
  await p2.click('#sheet .vstep:nth-child(2) .vcol button:first-child'); // putts +
  ok((await p2.textContent('#sheet .vstep:nth-child(2) .vval')).trim()==='2','tap sheet: the first tap on putts "?" shows the usual 2');
  await p2.click('#sheet .vstep:nth-child(2) .vcol button:last-child');  // putts −
  await p2.click('#sheet .hit-big');                                      // fairway hit
  await p2.click('#sheet .chip:not(.dots-chip)');                          // green: ? → hit
  ok((await p2.textContent('#sheet .chip:not(.dots-chip)')).includes('✓'),'tap sheet: one tap on "Green in reg ?" records a green hit');
  await p2.click('#sheet .enter-btn');
  ok(same((await hole2(1))[0],[6,1,true,true])&&await p2.evaluate(()=>state.scores.p1[1].dots===1),'tap sheet: values tapped on the sheet are recorded (6 strokes, 1 putt, fairway hit, green hit)');
  await p2.evaluate(()=>{voiceHeard('Jon five');voiceSave();});
  await p2.click('.prow:nth-child(2) .addscore');
  await p2.click('#sheet .chip:not(.dots-chip)');await p2.click('#sheet .chip:not(.dots-chip)'); // green: ? → hit → missed
  await p2.click('#sheet .tee-arrow.e');
  await p2.click('#sheet .enter-btn');
  ok(same((await hole2(1))[1],[5,null,false,false])&&await p2.evaluate(()=>state.scores.p2[1].firDir==='R'),'tap sheet: a second tap on the green records a miss; fairway missed right is recorded; putts stay not recorded');
  await p2.evaluate(()=>{liveGo(2);voiceHeard('Jon three');voiceSave();});
  await p2.click('.prow:nth-child(2) .addscore');
  ok((await p2.textContent('#sheet .sheet-panel')).includes('green not recorded'),'tap sheet: on a par 3 the sheet says the green is not recorded');
  await p2.click('#sheet .enter-btn');
  ok(same((await hole2(2))[1],[3,null,null,null])&&await p2.evaluate(()=>state.ctpWinners[2]==='p2'&&(closeSheet(),true)),'tap sheet: par 3, Enter without tapping the green keeps it not recorded');
  // the countdown only runs while the page is on screen
  await p2.evaluate(()=>{window.__hidden=true;Object.defineProperty(document,'hidden',{get:()=>window.__hidden,configurable:true});liveGo(4);});
  await p2.evaluate(t=>voiceHeard(t),FULL);
  await p2.waitForTimeout(1200);
  ok(!!(await panel())&&same(await hole2(4),NONE),'voice panel: while the phone is locked or the page is in the background, the countdown does not run and nothing is saved');
  await p2.evaluate(()=>{window.__hidden=false;});
  await p2.waitForTimeout(1100);
  ok((await panel())===null&&same(await hole2(4),FULLSAVED),'voice panel: back on screen, the countdown runs and the hole is saved');
  await p2.evaluate(()=>{delete document.hidden;state.players.forEach(p=>liveClear(p.id));liveGo(2);});
  // moving to another hole drops a panel that belongs to the hole before
  await p2.evaluate(()=>{voiceHeard('Max three');liveGo(3);});
  ok((await panel())===null&&await p2.evaluate(()=>state.scores.p3[2].strokes===null&&state.scores.p3[3].strokes===null),'voice panel: a panel for one hole is never saved onto another');
  // ES is remembered under its own key; the round keys keep their shape
  await p2.evaluate(()=>liveGo(0));
  await p2.click('#liveWrap .voice-lang button[data-lang="es-MX"]');
  ok(await p2.evaluate(()=>localStorage.getItem('gbVoiceLang')==='es-MX'&&document.querySelector('.voice-lang button[data-lang="es-MX"]').classList.contains('on')&&!document.querySelector('.voice-lang button[data-lang="en-US"]').classList.contains('on')),'voice: choosing ES is stored under the new key gbVoiceLang');
  const before2=await p2.evaluate(()=>JSON.stringify(state.scores));
  await p2.reload();await fast();
  ok(await p2.evaluate(()=>!!state.live&&document.querySelector('.voice-lang button[data-lang="es-MX"]').classList.contains('on')&&!document.querySelector('.voice-lang button[data-lang="en-US"]').classList.contains('on')),'voice: after a reload the live hole still shows ES selected');
  ok(before2===await p2.evaluate(()=>JSON.stringify(state.scores))&&same((await hole2(0)).slice(0,2),[[5,null,null,null],[4,null,null,null]]),'voice: scores saved by voice are still there after reloading the page');
  await p2.click('#liveWrap .voice-btn');
  ok(await p2.evaluate(()=>window.__recs.length===1&&window.__recs[0].lang==='es-MX'),'voice: with ES selected the phone listens in Spanish (es-MX)');
  await p2.evaluate(()=>window.__recs[0].say('Max seis tres putts calle falló green'));
  await p2.waitForTimeout(250);
  pn=await panel();
  ok(!!pn&&same(pn.rows[2],['Max','6','3','✓ hit','✗ miss']),'voice: a Spanish sentence through the microphone reaches the panel');
  await p2.click('#vpCancel');
  await p2.click('#liveWrap .voice-lang button[data-lang="en-US"]');
  ok(await p2.evaluate(()=>localStorage.getItem('gbVoiceLang')==='en-US'),'voice: switching back to EN is stored too');

  // a whole round: `voiceHoles` are spoken, the rest tapped. Live = final, zero-sum, and the stored shapes.
  const playRound=voiceHoles=>p2.evaluate(voiceHoles=>{
    startLive();startLive();
    for(let hi=0;hi<18;hi++){
      liveGo(hi);const par=state.holes[hi].par;
      if(voiceHoles.includes(hi)){
        // every third spoken hole leaves the green out for everybody: not recorded, so Robin skips it
        voiceHeard(state.players.map((p,k)=>`${p.name} ${par+((hi+k)%3)-1}, ${1+((hi+2*k)%3)} putts${par===3?'':((hi+k)%2?', fairway':', missed fairway')}${hi%3===0?'':((hi+k)%3?', green':', no green')}`).join('. '));
        voiceSave();
      }else if(hi===1){ // one hole through the tap sheet itself
        state.players.forEach((p,k)=>{openSheet(p.id);sheetAdj('strokes',k%2);sheetTee(k%2?'hit':'L');if(k===0)sheetToggle('gir');sheetEnter();});closeSheet();
      }else state.players.forEach((p,k)=>{liveSet(p.id,'strokes','tap');for(let n=0;n<(hi+k)%3;n++)liveSet(p.id,'strokes',1);liveSet(p.id,'putts','tap');if((hi+k)%2&&par!==3)liveSet(p.id,'fir');if((hi+k)%3===0)liveSet(p.id,'gir');});
      if((hi+1)%4===0)liveSet('p3','dots');
      if(par===3&&hi!==6)liveCtp(state.players[hi%4].id);
    }
    const sig=o=>Object.keys(o).sort().join();
    const live=JSON.parse(localStorage.getItem('gbLive'));
    const r=computeAll(buildRound());const add=o=>Math.round(Object.values(o).reduce((a,b)=>a+b,0)*100)/100;
    const cells=Object.values(state.scores).flat();
    return{total:r.total,sums:{robin:add(r.robinPay.net),medal:add(r.medal.net),ctp:add(r.ctp.net),total:add(r.total)},moved:Object.values(r.total).some(v=>v!==0),
      skipped:r.robin.skipped,complete:state.holes.every((h,i)=>holeComplete(i)),
      liveShape:[sig(live),sig(live.state),sig(live.ui),sig(live.state.live)].join(' | '),
      cellKeys:[...new Set(cells.flatMap(c=>Object.keys(c)))].sort().join(),
      cellsOk:cells.every(c=>Number.isInteger(c.strokes)&&(c.putts===null||Number.isInteger(c.putts))&&Number.isInteger(c.dots)&&[true,false,null].includes(c.fir)&&[true,false,null].includes(c.gir)),
      nullGir:cells.filter(c=>c.gir===null).length};
  },voiceHoles);
  const finish=name=>p2.evaluate(name=>{endLive();const total=computeAll(buildRound()).total;document.getElementById('roundName').value=name;saveRound(true);
    const sig=o=>Object.keys(o).sort().join();const r=loadStore()[0];
    return{total,name:r.name,shape:[sig(r),sig(r.state),sig(r.ui)].join(' | '),summary:r.summary};},name);
  const tapped=await playRound([]);const tappedSaved=await finish('Tapped round');
  const mixed=await playRound([0,2,3,6,9,10,13,17]);
  ok(mixed.complete&&mixed.moved&&mixed.nullGir===16&&mixed.skipped.gir>0&&tapped.nullGir===0,'voice round: 8 holes spoken and 10 tapped, every hole complete; greens left unsaid are not recorded and Robin reports them as skipped');
  ok(same(mixed.sums,{robin:0,medal:0,ctp:0,total:0}),'voice round: totals are zero-sum for every game and overall after voice entry: '+JSON.stringify(mixed.sums));
  ok(mixed.liveShape===tapped.liveShape&&mixed.cellKeys===tapped.cellKeys&&mixed.cellKeys==='dots,fir,firDir,gir,putts,strokes'&&mixed.cellsOk&&tapped.cellsOk,'voice round: gbLive is stored in the same shape as a tapped round: '+mixed.liveShape);
  await p2.reload();
  const reloaded=await p2.evaluate(()=>({live:!!state.live,total:computeAll(buildRound()).total}));
  ok(reloaded.live&&same(reloaded.total,mixed.total),'voice round: same totals after reloading the page: '+JSON.stringify(reloaded.total));
  const mixedSaved=await finish('Voice round');
  ok(same(mixedSaved.total,mixed.total)&&Math.abs(Object.values(mixedSaved.total).reduce((a,b)=>a+b,0))<0.005,'voice round: live totals = final totals for a round entered partly by voice and partly by tapping');
  ok(mixedSaved.shape===tappedSaved.shape&&mixedSaved.name==='Voice round'&&tappedSaved.name==='Tapped round','voice round: gbRounds is stored in the same shape as a tapped round: '+mixedSaved.shape);
  ok(await p2.evaluate(()=>Object.keys(localStorage).sort().join()==='gbRounds,gbTab,gbVoiceLang'&&!localStorage.getItem('gbRounds').includes('gbVoiceLang')&&!localStorage.getItem('gbRounds').includes('en-US')),'voice round: the only new key on the phone is gbVoiceLang, and the language is not written into the rounds');
  await p2.reload();
  await p2.click('#tab-saved');
  ok(await p2.evaluate(()=>loadStore().length===2&&document.querySelectorAll('#savedList .seg').length===2),'voice round: both saved rounds load after a reload');
  await p2.evaluate(()=>viewSaved(loadStore().find(r=>r.name==='Voice round').id));
  const openV=await p2.evaluate(()=>{const o={};document.querySelectorAll('#savedList .totals-table tbody tr').forEach(tr=>{o[tr.firstElementChild.textContent]=parseFloat(tr.lastElementChild.textContent.replace(/[+$]/g,'').replace('−','-'));});return o;});
  ok(same(Object.entries(openV).sort(),[['Rod',mixed.total.p1],['Jon',mixed.total.p2],['Max',mixed.total.p3],['Leo',mixed.total.p4]].sort()),'voice round: opening the saved voice round shows the same totals: '+JSON.stringify(openV));
  ok(await p2.evaluate(()=>!state.live&&!document.getElementById('voiceBar')&&(voiceHeard('Rod five'),!voicePend)),'voice: with no live round there is no button and heard text opens nothing');
  // big groups and small phones: a hole only saves by itself when every row is on screen to be seen (reviewer, issue #6)
  await p2.click('#tab-live');
  const NAMES=['Rod','Jon','Max','Leo','Ana','Beto','Caro','Dani','Edu'];
  const fit=async(w,h,n)=>{await p2.setViewportSize({width:w,height:h});
    await p2.evaluate(([names])=>{VOICE_SAVE_MS=700;state.players=names.map((x,i)=>({id:'p'+(i+1),name:x,handicap:i}));state.nextId=names.length+1;init();startLive();startLive();
      voiceHeard(state.players.map(p=>p.name+' five two putts missed fairway no green').join(' '));},[NAMES.slice(0,n)]);
    await p2.waitForTimeout(300); // let the slide-up finish before measuring
    const r=await p2.evaluate(()=>{const box=document.querySelector('#voicePanel .vp-rows').getBoundingClientRect(),inside=x=>{const r=x.getBoundingClientRect();return r.top>=box.top-0.5&&r.bottom<=box.bottom+0.5&&r.top>=0&&r.bottom<=window.innerHeight&&r.left>=0&&r.right<=window.innerWidth;};
      const pnl=document.querySelector('#voicePanel .sheet-panel');
      return{rows:document.querySelectorAll('#voicePanel tbody tr').length,seen:[...document.querySelectorAll('#voicePanel tbody tr')].filter(inside).length,counting:voicePend.left!==null&&voicePend.timer!==null,
        buttons:[...document.querySelectorAll('#voicePanel .vp-bar button')].every(inside2=>{const r=inside2.getBoundingClientRect();return r.top>=0&&r.bottom<=window.innerHeight&&r.left>=0&&r.right<=window.innerWidth;}),
        more:!!document.querySelector('#voicePanel .vp-more'),status:document.querySelector('#voicePanel .voice-msg').textContent,save:document.getElementById('vpSave').textContent,
        wide:document.documentElement.scrollWidth<=window.innerWidth&&pnl.scrollWidth<=pnl.clientWidth+1,noScore:state.players.every(p=>state.scores[p.id][0].strokes===null)};});
    return r;};
  const sizes=[[390,844],[390,664],[375,553],[360,640]],fits=[];
  for(const [w,h] of sizes)for(const n of [4,5,6,8,9]){const r=await fit(w,h,n);fits.push({w,h,n,...r});await p2.evaluate(()=>voiceCancel());}
  const bad=fits.filter(r=>r.rows!==r.n||!r.buttons||!r.wide||!r.noScore||(r.counting?(r.seen!==r.n||r.more||!r.save.startsWith('Saving in')):(!r.more||r.save!=='Save'||!r.status.includes('Not every player fits'))));
  ok(bad.length===0,'voice panel: on 4 phone sizes with 4 to 9 players, the countdown only runs when every player\'s row is on screen; otherwise the panel says to scroll and waits for Save. Buttons always in view, nothing overflows sideways'+(bad.length?' — '+JSON.stringify(bad):''));
  ok(fits.filter(r=>r.n===4).every(r=>r.counting&&r.seen===4),'voice panel: a foursome fits and counts down on every phone size tried (390×844, 390×664, 375×553, 360×640)');
  ok(fits.some(r=>!r.counting)&&fits.filter(r=>r.w===390&&r.h===844).every(r=>r.counting===(r.seen===r.n)),'voice panel: big groups on small phones do not count down: '+fits.filter(r=>!r.counting).map(r=>r.n+' players at '+r.w+'×'+r.h).join(', '));
  let nine=await fit(375,553,9);
  await p2.waitForTimeout(1200);
  ok(!nine.counting&&nine.more&&nine.seen<9&&await p2.evaluate(()=>!!voicePend&&state.players.every(p=>state.scores[p.id][0].strokes===null)),'voice panel: nine players at 375×553 — only '+nine.seen+' rows fit, so nothing is saved by itself');
  await p2.evaluate(()=>{const b=document.querySelector('#voicePanel .vp-rows');b.scrollTop=b.scrollHeight;});
  ok(await p2.evaluate(()=>{const box=document.querySelector('#voicePanel .vp-rows').getBoundingClientRect(),last=document.querySelector('#voicePanel tbody tr:last-child').getBoundingClientRect();return last.bottom<=box.bottom+0.5&&last.top>=box.top-0.5;}),'voice panel: the list of players scrolls to the last row');
  await p2.click('#vpSave');
  ok(await p2.evaluate(()=>state.players.every(p=>{const c=state.scores[p.id][0];return c.strokes===5&&c.putts===2&&c.fir===false&&c.gir===false;})&&holeComplete(0)),'voice panel: nine players saved from one sentence after tapping Save');
  const urls=[...new Set(html.toString().match(/https?:\/\/[^"'` )<]+/g)||[])];
  ok(reqs2.length>0&&reqs2.every(u=>u.startsWith('http://localhost:8765/'))&&same(urls,['https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.1.1/tesseract.min.js']),'voice: no new dependency — the voice page loaded nothing but the app itself, and tesseract.js is still the only outside address in index.html');
  await ctx2.close();
  await br.close();srv.close();
  console.log(fails?`\n${fails} FAILED`:'\nALL PASSED');process.exit(fails?1:0);
})();
