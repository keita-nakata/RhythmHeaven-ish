'use strict';

// ═══════════════════════════════════════════════════════════════
//  CONSTANTS
// ═══════════════════════════════════════════════════════════════
const BPM         = 120;
const BEAT        = 60 / BPM;          // 0.5 s per beat
const JUMP_DUR    = 0.42;              // jump animation length (s)
const STUMBLE_DUR = 0.38;             // stumble animation length (s)
const WIN_PERFECT = 0.075;            // ± perfect window (s)
const WIN_GOOD    = 0.150;            // ± good window (s)
const WIN_AUTO    = 0.220;            // auto-miss if unjudged past this (s after note.time)
const SONG_BEATS  = 80;               // 20 measures

const MELODY_HZ = [523.25,659.25,783.99,659.25,880.00,783.99,659.25,523.25];

// Arm/leg defaults (degrees)
const ARM_DEF = { L: 22, R: -22 };
const LEG_DEF = { L: -14, R: 14 };

// ═══════════════════════════════════════════════════════════════
//  CHART
//  type 1 = 1-beat charge → 1 jump
//  type 2 = 2-beat charge → 1 jump
//  type 3 = 2-beat charge → 3 consecutive jumps
// ═══════════════════════════════════════════════════════════════
const CHART_EVENTS = [
  // A — Pattern 1 warm-up (measures 1-4, beats 0-15)
  {t:1,c:0},{t:1,c:2},{t:1,c:4},{t:1,c:6},
  {t:1,c:8},{t:1,c:10},{t:1,c:12},{t:1,c:14},
  // B — Pattern 2 slow charge (measures 5-8)
  {t:2,c:16},{t:2,c:20},{t:2,c:24},{t:2,c:28},
  // C — Pattern 3 triple jump (measures 9-12)
  {t:3,c:32},{t:3,c:38},{t:3,c:44},
  // D — Mix (measures 13-20)
  {t:1,c:50},{t:1,c:52},
  {t:2,c:54},
  {t:3,c:58},
  {t:1,c:64},{t:2,c:66},{t:3,c:70},
];

// Demo chart — shows each pattern once (auto-played by the game)
const DEMO_EVENTS = [
  {t:1,c:0},{t:1,c:2},   // two quick P1 jumps
  {t:2,c:5},              // one P2 slow charge
  {t:3,c:9},              // one P3 triple
];
const DEMO_BEATS = 16;   // demo music length

// Expand chart events into note objects.
// Each note: {cueTime, time, chargeDur, style, judged, result, hitTime}
// style: 1=quick, 2=slow, 3a=slow(first), 3b=quick(follow-up)
function expandEvents(evts, musicStart) {
  const notes = [];
  for (const ev of evts) {
    const cueTime = musicStart + ev.c * BEAT;
    if (ev.t === 1) {
      notes.push(makeNote(cueTime, cueTime + BEAT, BEAT, 1));
    } else if (ev.t === 2) {
      notes.push(makeNote(cueTime, cueTime + 2*BEAT, 2*BEAT, 2));
    } else { // type 3
      const t1 = cueTime + 2*BEAT;
      notes.push(makeNote(cueTime,  t1,          2*BEAT, '3a'));
      notes.push(makeNote(t1,       t1 + BEAT,   BEAT,   '3b'));
      notes.push(makeNote(t1+BEAT,  t1 + 2*BEAT, BEAT,   '3b'));
    }
  }
  return notes;
}
function makeNote(cueTime, time, chargeDur, style) {
  return { cueTime, time, chargeDur, style, judged:false, result:null, hitTime:null, missTime:null };
}

// ═══════════════════════════════════════════════════════════════
//  AUDIO ENGINE
// ═══════════════════════════════════════════════════════════════
let ctx = null, noiseBuf = null;

function initAudio() {
  if (ctx) return;
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  const rate = ctx.sampleRate;
  noiseBuf = ctx.createBuffer(1, rate, rate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random()*2-1;
}

function osc(type, freq, t, dur, vol, freqEnd) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (freqEnd !== undefined) o.frequency.exponentialRampToValueAtTime(freqEnd, t+dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t+dur);
  o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t+dur+.01);
}
function ns(t, dur, vol, ftype, ffreq, fq) {
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; s.loop = true; f.type = ftype; f.frequency.value = ffreq;
  if (fq !== undefined) f.Q.value = fq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t+dur);
  s.connect(f); f.connect(g); g.connect(ctx.destination); s.start(t); s.stop(t+dur+.01);
}

function playKick(t)       { osc('sine', 150, t, .15, .85, 30); }
function playSnare(t)      { ns(t,.11,.48,'bandpass',1800,.8); osc('triangle',180,t,.08,.28); }
function playHihat(t)      { ns(t,.04,.20,'highpass',7000); }
function playClick(t,hi)   { osc('square', hi?1500:1000, t, .06, .28); }
function playBass(t,hi)    { osc('triangle', hi?130.81:98.0, t, .38, .22); }
function playMelody(t,b)   { osc('triangle', MELODY_HZ[Math.floor(b)%MELODY_HZ.length], t, .42, .10); }
function playCue(t,style)  {
  // Different cue sounds per pattern so player hears which pattern is coming
  if (style===1||style==='3b')    { osc('square',880,t,.06,.32); }
  else if (style===2||style==='3a'){ osc('square',660,t,.05,.28); osc('square',880,t+.07,.05,.28); }
}
function playLand(t)       { [0,.009,.018].forEach((o,i)=>ns(t+o,.075,[.55,.38,.24][i],'bandpass',1200,1.5)); }
function playSparkle(t)    { osc('triangle',1568,t,.14,.18,2093); }
function playMiss(t)       { osc('sawtooth',110,t,.14,.22); }
function playJingle(good) {
  const t = ctx.currentTime+.1;
  if (good) [523.25,659.25,783.99,1046.50].forEach((f,i)=>osc('square',f,t+i*.12,.18,.18));
  else      [523.25,440.00,349.23].forEach((f,i)=>osc('triangle',f,t+i*.18,.22,.16));
}

// Backing track event builder
function addBacking(evts, startTime, numBeats) {
  for (let b=0; b<numBeats; b++) {
    const t = startTime + b*BEAT, bm = b%4;
    evts.push({time:t, fn:playHihat});
    evts.push({time:t+BEAT*.5, fn:playHihat});
    evts.push({time:t, fn: bm%2===0 ? playKick : playSnare});
    if (bm===0) evts.push({time:t, fn:(t)=>playBass(t,true)});
    if (bm===2) evts.push({time:t, fn:(t)=>playBass(t,false)});
    evts.push({time:t, fn:(t)=>playMelody(t,b)});
  }
}

// ═══════════════════════════════════════════════════════════════
//  SCHEDULER (Chris Wilson lookahead, audio-clock-precise)
// ═══════════════════════════════════════════════════════════════
let schedEvts = [], schedIdx = 0, schedTimer = null;
const LOOKAHEAD = 0.10;

function schedulerTick() {
  if (!ctx) return;
  const horizon = ctx.currentTime + LOOKAHEAD;
  while (schedIdx < schedEvts.length && schedEvts[schedIdx].time < horizon) {
    const ev = schedEvts[schedIdx++];
    if (ev.time > ctx.currentTime - .005) ev.fn(ev.time);
  }
}

function buildSchedule(startTime, numBeats, notes) {
  schedEvts = []; schedIdx = 0;
  addBacking(schedEvts, startTime, numBeats);
  // cue sounds from note schedule
  for (const n of notes) {
    const style = n.style;
    schedEvts.push({time: n.cueTime, fn:(t)=>playCue(t,style)});
  }
  schedEvts.sort((a,b)=>a.time-b.time);
}

// ═══════════════════════════════════════════════════════════════
//  FROG ANIMATION  — 100% driven by audioCtx.currentTime
//  No CSS transitions or animations on the game frog.
// ═══════════════════════════════════════════════════════════════
const fi      = document.getElementById('fi');
const armL    = document.getElementById('arm-l');
const armR    = document.getElementById('arm-r');
const legL    = document.getElementById('leg-l');
const legR    = document.getElementById('leg-r');
const fbb     = document.getElementById('fbb');
const fshadow = document.getElementById('fshadow');
const fmouth  = document.getElementById('fmouth');

const lerp = (a,b,t) => a+(b-a)*t;
const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
const easeOut  = t => t*(2-t);
const easeIn   = t => t*t;
const easeIO   = t => t<.5 ? 2*t*t : -1+(4-2*t)*t;

// Target charge transforms per style
const CHARGE_TARGET = {
  1:   {ty:11, sy:.79, sx:1.09, la:-30, ra:30, ll:-33, rl:33, rot:0},
  2:   {ty:16, sy:.70, sx:1.14, la:-94, ra:94, ll:-44, rl:44, rot:0},
  '3a':{ty:16, sy:.70, sx:1.14, la:-94, ra:94, ll:-44, rl:44, rot:-4},
  '3b':{ty: 9, sy:.86, sx:1.07, la:-28, ra:28, ll:-27, rl:27, rot:0},
};

function computeCharge(progress, style) {
  const tgt = CHARGE_TARGET[style];
  const squatProgress = clamp(progress / .18, 0, 1);  // reach full squat in first 18% of window
  const sq = easeOut(squatProgress);
  // coil tighter in last 10%
  const coil = Math.max(0, (progress-.90)/.10) * (style===1||style==='3b' ? .03 : .05);
  return {
    ty:  lerp(0, tgt.ty, sq),
    sy:  1 - sq*(1-tgt.sy) - coil,
    sx:  lerp(1, tgt.sx, sq),
    rot: lerp(0, tgt.rot, sq),
    la:  lerp(ARM_DEF.L, tgt.la, sq),
    ra:  lerp(ARM_DEF.R, tgt.ra, sq),
    ll:  lerp(LEG_DEF.L, tgt.ll, sq),
    rl:  lerp(LEG_DEF.R, tgt.rl, sq),
    shx: lerp(1, 1+.4*(tgt.ty/16), sq),
    shy: lerp(1, 1+.8*(tgt.ty/16), sq),
  };
}

function computeJump(progress) {
  let ty, sy, sx, la, ra, ll, rl, shx, shy;
  // phase: launch 0-22%, peak 22-55%, fall 55-80%, land 80-92%, settle 92-100%
  if (progress < .22) {
    const t = easeOut(progress/.22);
    ty = lerp(12,-62,t); sy = lerp(.79,1.13,t); sx = lerp(1.09,.86,t);
    la = lerp(-30,-108,t); ra = lerp(30,108,t); ll = lerp(-33,-54,t); rl = lerp(33,54,t);
    shx = lerp(1.35,.38,t); shy = lerp(1.65,.42,t);
  } else if (progress < .55) {
    ty=-62; sy=1.13; sx=.86; la=-108; ra=108; ll=-54; rl=54; shx=.38; shy=.42;
  } else if (progress < .80) {
    const t = easeIn((progress-.55)/.25);
    ty=lerp(-62,8,t); sy=lerp(1.13,.76,t); sx=lerp(.86,1.14,t);
    la=lerp(-108,-30,t); ra=lerp(108,30,t); ll=lerp(-54,-33,t); rl=lerp(54,33,t);
    shx=lerp(.38,1.32,t); shy=lerp(.42,1.55,t);
  } else if (progress < .92) {
    const t = (progress-.80)/.12;
    ty=lerp(8,-3,t); sy=lerp(.76,1.03,t); sx=lerp(1.14,.98,t);
    la=ARM_DEF.L; ra=ARM_DEF.R; ll=LEG_DEF.L; rl=LEG_DEF.R; shx=lerp(1.32,1,t); shy=lerp(1.55,1,t);
  } else {
    const t = (progress-.92)/.08;
    ty=lerp(-3,0,t); sy=lerp(1.03,1,t); sx=1;
    la=ARM_DEF.L; ra=ARM_DEF.R; ll=LEG_DEF.L; rl=LEG_DEF.R; shx=1; shy=1;
  }
  return {ty,sy,sx,rot:0,la,ra,ll,rl,shx,shy};
}

function computeStumble(progress) {
  const ty = lerp(12,0,progress);
  const rot = Math.sin(progress*Math.PI*3)*10*(1-progress);
  const sy = lerp(.79,1,easeOut(progress));
  const sx = lerp(1.09,1,easeOut(progress));
  return {ty,sy,sx,rot,la:ARM_DEF.L,ra:ARM_DEF.R,ll:LEG_DEF.L,rl:LEG_DEF.R,shx:1,shy:1};
}

function computeIdle(now) {
  const ty = -Math.abs(Math.sin(now*Math.PI*2))*4;
  const sway = Math.sin(now*Math.PI*1.5)*3;
  return {ty,sy:1,sx:1,rot:0,la:ARM_DEF.L+sway,ra:ARM_DEF.R-sway,
          ll:LEG_DEF.L,rl:LEG_DEF.R,shx:1,shy:1};
}

function applyPose(p) {
  fi.style.transform        = `translateY(${p.ty}px) scaleY(${p.sy}) scaleX(${p.sx}) rotate(${p.rot}deg)`;
  armL.style.transform      = `rotate(${p.la}deg)`;
  armR.style.transform      = `rotate(${p.ra}deg)`;
  legL.style.transform      = `rotate(${p.ll}deg)`;
  legR.style.transform      = `rotate(${p.rl}deg)`;
  fshadow.style.transform   = `scaleX(${p.shx}) scaleY(${p.shy})`;
}

// Find what animation phase the game frog is in right now.
// Priority: jump/stumble (from recent judged note) > charge (from upcoming note)
function getFrogState(now, notes, ni) {
  // Check recent judged notes for active jump/stumble
  for (let i=Math.max(0,ni-4); i<Math.min(notes.length,ni+2); i++) {
    const n = notes[i];
    if ((n.result==='perfect'||n.result==='good') && n.hitTime!==null) {
      const p = (now-n.hitTime)/JUMP_DUR;
      if (p>=0 && p<1) return {phase:'jump', progress:p, style:n.style};
    }
    if (n.result==='miss' && n.missTime!==null) {
      const p = (now-n.missTime)/STUMBLE_DUR;
      if (p>=0 && p<1) return {phase:'stumble', progress:p, style:n.style};
    }
  }
  // Check upcoming unjudged notes for charge phase
  for (let i=ni; i<Math.min(notes.length,ni+4); i++) {
    const n = notes[i];
    if (n.judged) continue;
    if (now >= n.cueTime && now < n.time + WIN_AUTO) {
      const progress = clamp((now-n.cueTime)/n.chargeDur, 0, 1);
      return {phase:'charge', progress, style:n.style};
    }
    if (now < n.cueTime) break;
  }
  return {phase:'idle'};
}

function renderFrog(now, notes, ni) {
  const state = getFrogState(now, notes, ni);
  let p;
  if      (state.phase==='jump')    p = computeJump(state.progress);
  else if (state.phase==='stumble') p = computeStumble(state.progress);
  else if (state.phase==='charge')  p = computeCharge(state.progress, state.style);
  else                              p = computeIdle(now);
  applyPose(p);

  // face
  fbb.classList.toggle('miss-face', state.phase==='stumble');
  const happy = state.phase==='jump';
  fbb.querySelectorAll('.cheek').forEach(c=>c.style.opacity= happy?'1':'0');
  fmouth.style.width = happy?'.48em':'.40em';
  if (!state.phase || state.phase==='idle'||state.phase==='charge') {
    fmouth.style.borderBottom='3px solid #2e7a2e';
    fmouth.style.borderTop='none';
    fmouth.style.borderRadius='0 0 50% 50%';
    fmouth.style.bottom='.12em';
  }
}

// ═══════════════════════════════════════════════════════════════
//  GAME STATE
// ═══════════════════════════════════════════════════════════════
let state='TITLE';  // TITLE|DEMO|YOUR_TURN|COUNTIN|PLAYING|RESULT
let rafId=null;
let musicStart=0, countStart=0, demoStart=0;
let notes=[], demoNotes=[], noteIndex=0;
let score=0, combo=0, maxCombo=0, counts={perfect:0,good:0,miss:0};
let lastBeatFlash=-1;
let demoEnding=false;

// DOM
const scrTitle  = document.getElementById('screen-title');
const scrGame   = document.getElementById('screen-game');
const scrResult = document.getElementById('screen-result');
const beatBg    = document.getElementById('beat-bg');
const countinEl = document.getElementById('countin');
const demoEl    = document.getElementById('demo-banner');
const demoDesc  = document.getElementById('demo-desc');
const ytEl      = document.getElementById('your-turn');
const judgeEl   = document.getElementById('judge');
const scoreVal  = document.getElementById('score-val');
const comboBox  = document.getElementById('combo-box');
const comboVal  = document.getElementById('combo-val');
const resultFrog= document.getElementById('result-frog');

// ═══════════════════════════════════════════════════════════════
//  GAME LOGIC
// ═══════════════════════════════════════════════════════════════
function showJudge(text, cls) {
  judgeEl.className='';
  void judgeEl.offsetWidth;
  judgeEl.textContent=text;
  judgeEl.className=cls+' show';
}

function registerJudge(idx, result) {
  const n = notes[idx];
  n.judged=true; n.result=result; counts[result]++;
  const t = ctx.currentTime;
  if (result==='perfect') {
    score+=100; combo++; if(combo>maxCombo)maxCombo=combo;
    showJudge('PERFECT!','pf');
    n.hitTime=t; playLand(t+.26); playSparkle(t+.02);
    const spark=document.getElementById('spark');
    spark.classList.remove('hidden','pop'); void spark.offsetWidth; spark.classList.add('pop');
  } else if (result==='good') {
    score+=60; combo++; if(combo>maxCombo)maxCombo=combo;
    showJudge('GOOD','gd'); n.hitTime=t; playLand(t+.26);
  } else {
    combo=0; showJudge('MISS','ms');
    n.missTime=t; playMiss(t);
  }
  scoreVal.textContent=score;
  if (combo>=5) { comboBox.classList.remove('hidden'); comboVal.textContent=combo; }
  else comboBox.classList.add('hidden');
  while (noteIndex<notes.length && notes[noteIndex].judged) noteIndex++;
}

function handleInput() {
  if (!ctx || state!=='PLAYING') return;
  ctx.resume();
  const now = ctx.currentTime;
  let bestIdx=-1, bestDelta=Infinity;
  for (let i=noteIndex; i<notes.length; i++) {
    if (notes[i].judged) continue;
    if (notes[i].time > now+WIN_AUTO) break;
    const delta=Math.abs(now-notes[i].time);
    if (delta<=WIN_AUTO && delta<bestDelta) { bestDelta=delta; bestIdx=i; }
  }
  if (bestIdx===-1) { playLand(now); return; }
  const result = bestDelta<=WIN_PERFECT?'perfect': bestDelta<=WIN_GOOD?'good':'miss';
  registerJudge(bestIdx, result);
}

// ═══════════════════════════════════════════════════════════════
//  rAF MAIN LOOP
// ═══════════════════════════════════════════════════════════════
function rafLoop() {
  rafId = requestAnimationFrame(rafLoop);
  if (!ctx) return;
  const now = ctx.currentTime;

  // ── DEMO ──
  if (state==='DEMO') {
    // Auto-perfect-judge demo notes at press time
    for (const n of demoNotes) {
      if (!n.judged && now>=n.time) {
        n.judged=true; n.result='perfect'; n.hitTime=n.time;
        playLand(n.time+.26);
      }
    }
    // render using demo notes
    renderFrog(now, demoNotes, 0);

    // Demo section labels
    const elapsed = now - demoStart;
    if (elapsed >= 0 && elapsed < 4*BEAT)        demoDesc.textContent='Watch! Pattern 1 — one beat';
    else if (elapsed < (5+2)*BEAT)               demoDesc.textContent='Watch! Pattern 2 — two beats';
    else                                          demoDesc.textContent='Watch! Pattern 3 — triple jump!';

    if (!demoEnding && now > demoStart + DEMO_BEATS*BEAT) {
      demoEnding=true;
      clearInterval(schedTimer); schedTimer=null;
      demoEl.classList.add('hidden');
      ytEl.classList.remove('hidden');
      state='YOUR_TURN';
      setTimeout(()=>{ ytEl.classList.add('hidden'); beginCountin(); }, 950);
    }
  }

  // ── COUNTIN ──
  if (state==='COUNTIN') {
    renderFrog(now, [], 0); // idle during count-in
    const elapsed = now-countStart;
    const bn = Math.floor(elapsed/BEAT);
    if (bn>=0 && bn<4) {
      const num=bn+1;
      if (countinEl.dataset.last!==String(num)) {
        countinEl.dataset.last=String(num);
        countinEl.textContent=num;
        countinEl.classList.remove('hidden','pop');
        void countinEl.offsetWidth;
        countinEl.classList.add('pop');
      }
    }
    if (now>=musicStart) { state='PLAYING'; countinEl.classList.add('hidden'); }
  }

  // ── PLAYING ──
  if (state==='PLAYING') {
    renderFrog(now, notes, noteIndex);

    // Beat pulse
    const beat = Math.floor((now-musicStart)/BEAT);
    if (beat!==lastBeatFlash && beat>=0) {
      lastBeatFlash=beat;
      beatBg.classList.remove('pulse'); void beatBg.offsetWidth; beatBg.classList.add('pulse');
    }

    // Auto-miss
    while (noteIndex<notes.length && now>notes[noteIndex].time+WIN_AUTO) {
      if (!notes[noteIndex].judged) {
        notes[noteIndex].missTime=notes[noteIndex].time+WIN_AUTO;
        registerJudge(noteIndex,'miss');
      }
      noteIndex++;
    }

    // Song end
    if (now > musicStart + SONG_BEATS*BEAT + 1.5) endSong();
  }
}

// ═══════════════════════════════════════════════════════════════
//  FLOW
// ═══════════════════════════════════════════════════════════════
function startGame() {
  initAudio(); ctx.resume(); resetData();
  scrTitle.classList.add('hidden');
  scrResult.classList.add('hidden');
  scrGame.classList.remove('hidden');

  // Build demo
  demoStart = ctx.currentTime + 0.12;
  demoNotes = expandEvents(DEMO_EVENTS, demoStart);
  buildSchedule(demoStart, DEMO_BEATS, demoNotes);
  schedTimer = setInterval(schedulerTick, 25);

  demoEl.classList.remove('hidden');
  state='DEMO';
  if (rafId) cancelAnimationFrame(rafId);
  rafLoop();
}

function beginCountin() {
  countStart = ctx.currentTime + 0.12;
  musicStart = countStart + 4*BEAT;
  notes = expandEvents(CHART_EVENTS, musicStart);
  noteIndex=0;

  // Schedule count-in clicks + full game backing + cues
  const clickEvts = [];
  for (let i=0;i<4;i++) clickEvts.push({time:countStart+i*BEAT, fn:(t)=>playClick(t,i===3)});
  buildSchedule(musicStart, SONG_BEATS, notes);
  schedEvts = [...clickEvts, ...schedEvts].sort((a,b)=>a.time-b.time);
  schedIdx=0;
  schedTimer = setInterval(schedulerTick, 25);
  state='COUNTIN';
  countinEl.dataset.last='';
}

function endSong() {
  state='RESULT';
  clearInterval(schedTimer); schedTimer=null;
  cancelAnimationFrame(rafId); rafId=null;
  // auto-miss remaining
  notes.forEach((n,i)=>{ if(!n.judged){n.missTime=n.time+WIN_AUTO; registerJudge(i,'miss');} });
  scrGame.classList.add('hidden');
  scrResult.classList.remove('hidden');
  document.getElementById('r-score').textContent=score;
  document.getElementById('r-perf').textContent=counts.perfect;
  document.getElementById('r-good').textContent=counts.good;
  document.getElementById('r-miss').textContent=counts.miss;
  document.getElementById('r-combo').textContent=maxCombo;
  const total=notes.length, ratio=total?score/(total*100):0;
  let grade,msg,gc;
  if (counts.perfect===total)          { grade='S';msg='Frog Master!';gc='gs'; }
  else if (ratio>=.90)                 { grade='A';msg='Awesome!';gc='ga'; }
  else if (ratio>=.75)                 { grade='B';msg='Nice job!';gc='gb'; }
  else if (ratio>=.55)                 { grade='C';msg='Keep trying!';gc='gc'; }
  else                                 { grade='D';msg="Don't give up!";gc='gd'; }
  document.getElementById('grade-letter').textContent=grade;
  document.getElementById('grade-msg').textContent=msg;
  document.getElementById('grade-box').className=gc;
  const happy=ratio>=.55;
  resultFrog.className='frog-static '+(happy?'happy':'sad');
  playJingle(happy);
}

function restart() {
  clearInterval(schedTimer); schedTimer=null;
  if(rafId){cancelAnimationFrame(rafId);rafId=null;}
  scrResult.classList.add('hidden');
  document.getElementById('grade-box').className='';
  resultFrog.className='frog-static';
  startGame();
}

function resetData() {
  score=0; combo=0; maxCombo=0; counts={perfect:0,good:0,miss:0};
  lastBeatFlash=-1; demoEnding=false;
  scoreVal.textContent='0'; comboBox.classList.add('hidden');
  judgeEl.className=''; judgeEl.textContent='';
  countinEl.classList.add('hidden'); countinEl.dataset.last='';
  demoEl.classList.add('hidden'); ytEl.classList.add('hidden');
  beatBg.classList.remove('pulse');
  // reset game frog to idle pose
  applyPose(computeIdle(0)); fbb.className='bb'; fmouth.style.cssText='';
  fbb.querySelectorAll('.cheek').forEach(c=>c.style.opacity='0');
}

// ═══════════════════════════════════════════════════════════════
//  INPUT
// ═══════════════════════════════════════════════════════════════
document.addEventListener('keydown', e=>{
  if (e.repeat) return;
  if (e.code!=='Space' && e.key!==' ') return;
  e.preventDefault();
  if (state==='TITLE')  { startGame(); return; }
  if (state==='RESULT') { restart();   return; }
  handleInput();
});
document.getElementById('screen-game').addEventListener('pointerdown', e=>{
  e.preventDefault(); handleInput();
});
document.getElementById('screen-title').addEventListener('pointerdown', e=>{
  e.preventDefault(); if(state==='TITLE') startGame();
});
document.getElementById('retry-btn').addEventListener('pointerdown', e=>{
  e.preventDefault(); restart();
});
