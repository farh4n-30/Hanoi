/* =====================================================================
   js/audio.js  --  PUKUR : everything that makes sound
   ---------------------------------------------------------------------
   Parts of this file:
     1. Small helpers
     2. The effects chain (reverb, delay, limiter, volume)
     3. The voices (drop, bass, pad, drone, ambience)
     4. renderEvents  <- the ONE function used by live play AND export
     5. The live engine (play, pause, stop, scheduler, sleep fade)
     6. WAV export (OfflineAudioContext + 16-bit encoder + download)
   Needs: config.js and core.js loaded first.
   ===================================================================== */
(function () {
  "use strict";

  var P = window.Pukur;
  var cfg = P.config;
  var A = cfg.audio;

  /* ===================================================================
     1. SMALL HELPERS
     =================================================================== */
  function clamp(v, lo, hi) {
    v = Number(v);
    if (isNaN(v)) v = lo;
    return Math.min(hi, Math.max(lo, v));
  }

  // Makes a stereo panner if the browser has one, otherwise a plain gain.
  function makePanner(ctx, pan) {
    if (ctx.createStereoPanner) {
      var p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      return p;
    }
    return ctx.createGain();
  }

  // One oscillator, started and stopped at exact times.
  function makeOsc(ctx, type, freq, when, stopAt) {
    var o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.start(when);
    o.stop(stopAt);
    return o;
  }

  /* ===================================================================
     2. THE EFFECTS CHAIN
     voices -> input -> (dry + reverb + delay) -> sum -> fade -> sleep
            -> kill -> user volume -> master -> compressor -> speakers
     =================================================================== */

  // Reverb "room": a burst of noise that fades away. Seeded, so the live
  // piece and the exported file get the exact same room.
  function makeImpulse(ctx) {
    var R = A.reverb;
    var rate = ctx.sampleRate;
    var len = Math.max(1, Math.floor(rate * R.lengthSec));
    var pre = Math.floor(rate * R.preDelaySec);
    var buf = ctx.createBuffer(2, len, rate);
    var rand = P.rng.create(9001);
    for (var ch = 0; ch < 2; ch++) {
      var data = buf.getChannelData(ch);
      var lp = 0;
      for (var i = 0; i < len; i++) {
        if (i < pre) { data[i] = 0; continue; }
        var t = (i - pre) / (len - pre);                    // 0 at start, 1 at the end
        lp = lp + 0.5 * ((rand() * 2 - 1) - lp);            // soften the noise so the tail is not hissy
        data[i] = lp * Math.pow(1 - t, R.decay);
      }
    }
    return buf;
  }

  function createChain(ctx, settings, volume) {
    var c = {};
    var vol = (volume === undefined) ? 1 : volume;

    c.input = ctx.createGain();   // every voice plugs in here
    c.sum = ctx.createGain();     // everything meets here
    c.fade = ctx.createGain();    // fade in / out of each tower
    c.fade.gain.value = 0;
    c.sleep = ctx.createGain();   // used by the sleep timer
    c.kill = ctx.createGain();    // used when stopping / restarting
    c.user = ctx.createGain();    // the volume slider
    c.user.gain.value = clamp(vol, 0, 1);
    c.master = ctx.createGain();  // fixed safety level
    c.master.gain.value = Math.min(A.masterGain, A.masterGainCap);

    c.comp = ctx.createDynamicsCompressor();  // the limiter: nothing can get loud
    c.comp.threshold.value = A.compressor.threshold;
    c.comp.knee.value = A.compressor.knee;
    c.comp.ratio.value = A.compressor.ratio;
    c.comp.attack.value = A.compressor.attack;
    c.comp.release.value = A.compressor.release;

    // Dry sound
    c.input.connect(c.sum);

    // Reverb
    c.reverbSend = ctx.createGain();
    c.reverbSend.gain.value = clamp(settings.reverb, 0, 1) * A.reverb.wetMax;
    c.convolver = ctx.createConvolver();
    c.convolver.buffer = makeImpulse(ctx);
    c.input.connect(c.reverbSend);
    c.reverbSend.connect(c.convolver);
    c.convolver.connect(c.sum);

    // Soft feedback delay
    c.delaySend = ctx.createGain();
    c.delaySend.gain.value = A.delay.mix;
    c.delay = ctx.createDelay(2);
    c.delay.delayTime.value = A.delay.timeSec;
    c.delayFilter = ctx.createBiquadFilter();
    c.delayFilter.type = "lowpass";
    c.delayFilter.frequency.value = A.delay.lowpassHz;
    c.delayFeedback = ctx.createGain();
    c.delayFeedback.gain.value = Math.min(A.delay.feedback, 0.6);   // never runaway
    c.input.connect(c.delaySend);
    c.delaySend.connect(c.delay);
    c.delay.connect(c.delayFilter);
    c.delayFilter.connect(c.delayFeedback);
    c.delayFeedback.connect(c.delay);
    c.delayFilter.connect(c.sum);

    // Output path
    c.sum.connect(c.fade);
    c.fade.connect(c.sleep);
    c.sleep.connect(c.kill);
    c.kill.connect(c.user);
    c.user.connect(c.master);
    c.master.connect(c.comp);
    c.comp.connect(ctx.destination);

    c.noiseBuf = null;  // created the first time ambience is needed
    return c;
  }

  // Fade the whole tower in at the start and out at the end.
  function applyPieceFade(chain, score, startAt) {
    var g = chain.fade.gain;
    g.setValueAtTime(0, startAt);
    g.linearRampToValueAtTime(1, startAt + 1.0);
    g.setValueAtTime(1, startAt + score.endTime);
    g.linearRampToValueAtTime(0, startAt + score.totalSec);
  }

  /* ===================================================================
     3. THE VOICES
     Each voice builds a few oscillators, shapes their loudness with an
     envelope (slow attack, long release = no clicks), and plugs them
     into the chain. Gains never jump: they always ramp.
     =================================================================== */

  // ---- DROP: the soft water-drop note, one per move ----
  function playDrop(ctx, chain, ev, when, tb) {
    var peak = ev.velocity * A.drop.gain;
    var attack = tb.attackSec;
    var hold = Math.max(ev.duration, attack + 0.1);
    var rel = tb.releaseSec;
    var end = when + hold + rel;

    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + attack);
    env.gain.exponentialRampToValueAtTime(peak * 0.4, when + hold);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = tb.lowpassHz;
    filter.Q.value = tb.lowpassQ;

    var pan = makePanner(ctx, ev.pan);
    env.connect(filter);
    filter.connect(pan);
    pan.connect(chain.input);

    // [wave, harmonic number, strength]
    var tm = tb.triangleMix;
    var parts = [
      ["sine", 1, (1 - tm) * tb.partials[0]],
      ["triangle", 1, tm * tb.partials[0]],
      ["sine", 2, tb.partials[1]],
      ["sine", 3, tb.partials[2]]
    ];
    var total = 0, i;
    for (i = 0; i < parts.length; i++) total += parts[i][2];
    if (total <= 0) total = 1;

    var last = null;
    for (i = 0; i < parts.length; i++) {
      if (parts[i][2] <= 0) continue;
      var f = ev.freq * parts[i][1];
      var o = makeOsc(ctx, parts[i][0], f, when, end + 0.05);
      // tiny downward slide = the "water drop" feel
      if (tb.dropPitchBend > 0) {
        o.frequency.setValueAtTime(f * (1 + tb.dropPitchBend), when);
        o.frequency.exponentialRampToValueAtTime(f, when + 0.18);
      }
      var g = ctx.createGain();
      g.gain.value = parts[i][2] / total;
      o.connect(g);
      g.connect(env);
      last = o;
    }
    if (last) last.onended = function () { env.disconnect(); filter.disconnect(); pan.disconnect(); };
  }

  // ---- BASS: the largest disk's single, deep, long note ----
  function playBass(ctx, chain, ev, when) {
    var B = A.bass;
    var peak = ev.velocity * B.gain;
    var hold = Math.max(ev.duration, B.attackSec + 0.1);
    var end = when + hold + B.releaseSec;

    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + B.attackSec);
    env.gain.exponentialRampToValueAtTime(peak * 0.7, when + hold);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = B.lowpassHz;
    filter.Q.value = 0.4;

    env.connect(filter);
    filter.connect(chain.input);

    var o1 = makeOsc(ctx, "sine", ev.freq, when, end + 0.05);
    var o2 = makeOsc(ctx, "triangle", ev.freq, when, end + 0.05);
    var g1 = ctx.createGain(); g1.gain.value = 0.8;
    var g2 = ctx.createGain(); g2.gain.value = 0.25;   // a little triangle so small speakers can hear it
    o1.connect(g1); g1.connect(env);
    o2.connect(g2); g2.connect(env);
    o2.onended = function () { env.disconnect(); filter.disconnect(); };
  }

  // ---- PAD: a slow, soft chord (two gently detuned voices per note) ----
  function playPad(ctx, chain, ev, when) {
    var Pd = A.pad;
    var freqs = ev.freqs || [ev.freq];
    var peak = ev.velocity * Pd.gain;
    var hold = Math.max(ev.duration, Pd.attackSec + 0.1);
    var end = when + hold + Pd.releaseSec;

    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + Pd.attackSec);
    env.gain.setValueAtTime(peak, when + hold);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = Pd.lowpassHz;
    filter.Q.value = 0.3;

    var pan = makePanner(ctx, ev.pan);
    env.connect(filter);
    filter.connect(pan);
    pan.connect(chain.input);

    var each = 1 / (freqs.length * 2);
    var last = null;
    for (var i = 0; i < freqs.length; i++) {
      var o1 = makeOsc(ctx, "triangle", freqs[i], when, end + 0.05);
      var o2 = makeOsc(ctx, "sine", freqs[i], when, end + 0.05);
      o1.detune.value = Pd.detuneCents;
      o2.detune.value = -Pd.detuneCents;
      var g1 = ctx.createGain(); g1.gain.value = each;
      var g2 = ctx.createGain(); g2.gain.value = each;
      o1.connect(g1); g1.connect(env);
      o2.connect(g2); g2.connect(env);
      last = o2;
    }
    if (last) last.onended = function () { env.disconnect(); filter.disconnect(); pan.disconnect(); };
  }

  // ---- DRONE: one very quiet low note under everything ----
  function playDrone(ctx, chain, ev, when) {
    var D = A.drone;
    var peak = ev.velocity * D.gain;
    var relSec = 4;
    var hold = Math.max(ev.duration, D.fadeInSec + 0.1);
    var end = when + hold + relSec;

    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(peak, when + D.fadeInSec);
    env.gain.setValueAtTime(peak, when + hold);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    var filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = D.lowpassHz;
    filter.Q.value = 0.3;

    env.connect(filter);
    filter.connect(chain.input);

    var o1 = makeOsc(ctx, "sine", ev.freq, when, end + 0.05);
    var o2 = makeOsc(ctx, "triangle", ev.freq * 2, when, end + 0.05);
    var g1 = ctx.createGain(); g1.gain.value = 0.8;
    var g2 = ctx.createGain(); g2.gain.value = 0.15;
    o1.connect(g1); g1.connect(env);
    o2.connect(g2); g2.connect(env);
    o2.onended = function () { env.disconnect(); filter.disconnect(); };
  }

  // ---- AMBIENCE: filtered noise that slowly swells (wind / soft rain) ----
  function getNoiseBuffer(ctx, chain) {
    if (chain.noiseBuf) return chain.noiseBuf;
    var rate = ctx.sampleRate;
    var len = Math.floor(rate * A.ambience.noiseSec);
    var buf = ctx.createBuffer(1, len, rate);
    var data = buf.getChannelData(0);
    var rand = P.rng.create(777);
    for (var i = 0; i < len; i++) data[i] = (rand() * 2 - 1) * 0.5;
    chain.noiseBuf = buf;
    return buf;
  }

  function playAmbience(ctx, chain, ev, when) {
    var M = A.ambience;
    var level = ev.velocity * M.gain;
    var dur = ev.duration;
    var fadeIn = Math.min(4, dur / 3);
    var fadeOut = Math.min(6, dur / 3);
    var end = when + dur;

    var src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx, chain);
    src.loop = true;

    var hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = M.highpassHz;
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = M.lowpassHz;

    // envelope: slow fade in and out
    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(1, when + fadeIn);
    env.gain.setValueAtTime(1, end - fadeOut);
    env.gain.linearRampToValueAtTime(0.0001, end);

    // swell: a very slow wave that nudges the volume up and down
    var swell = ctx.createGain();
    swell.gain.value = level * (1 - 0.5 * M.lfoDepth);
    var lfo = makeOsc(ctx, "sine", M.lfoHz, when, end + 0.1);
    var lfoDepth = ctx.createGain();
    lfoDepth.gain.value = level * 0.5 * M.lfoDepth;
    lfo.connect(lfoDepth);
    lfoDepth.connect(swell.gain);

    src.connect(hp);
    hp.connect(lp);
    lp.connect(env);
    env.connect(swell);
    swell.connect(chain.sum);   // straight to the mix (no echo on the noise)

    src.start(when);
    src.stop(end + 0.1);
    src.onended = function () { swell.disconnect(); env.disconnect(); };
  }

  // Plays ONE event at an exact audio-clock time.
  function playEvent(ctx, chain, ev, when, timbre) {
    var now = ctx.currentTime;
    if (when < now) when = now;   // if we are a little late, play right away
    switch (ev.instrument) {
      case "drop":     playDrop(ctx, chain, ev, when, timbre); break;
      case "bass":     playBass(ctx, chain, ev, when); break;
      case "pad":      playPad(ctx, chain, ev, when); break;
      case "drone":    playDrone(ctx, chain, ev, when); break;
      case "ambience": playAmbience(ctx, chain, ev, when); break;
    }
  }

  /* ===================================================================
     4. renderEvents  --  THE SHARED FUNCTION
     Plays every event from "cursor" onward whose score-time is at or
     before untilTime. startAt = the audio-clock time where score-time 0
     sits. Returns the new cursor. Live playback calls this on a timer;
     export calls it while rendering. Same code = same sound.
     =================================================================== */
  function renderEvents(ctx, chain, events, cursor, untilTime, startAt, timbre) {
    while (cursor < events.length && events[cursor].time <= untilTime) {
      playEvent(ctx, chain, events[cursor], startAt + events[cursor].time, timbre);
      cursor++;
    }
    return cursor;
  }

  /* ===================================================================
     5. THE LIVE ENGINE
     =================================================================== */
  var session = null;        // the current playback: {ctx, chain, score, start, cursor, timer, ...}
  var unlockedCtx = null;    // an AudioContext created on the first tap
  var state = "idle";        // "idle", "playing" or "paused"
  var volume = 0.8;          // the volume slider value, 0 to 1
  var handlers = {};         // event listeners: state, tower, end, sleep

  function on(name, fn) {
    (handlers[name] = handlers[name] || []).push(fn);
  }
  function emit(name, data) {
    var list = handlers[name] || [];
    for (var i = 0; i < list.length; i++) {
      try { list[i](data); } catch (e) { if (window.console) console.error(e); }
    }
  }
  function setState(s) {
    if (state !== s) { state = s; emit("state", s); }
  }

  function newContext() {
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) throw new Error("This browser does not support Web Audio.");
    try { return new Ctor({ latencyHint: "playback" }); }
    catch (e) { return new Ctor(); }
  }

  function takeContext() {
    var c = unlockedCtx;
    unlockedCtx = null;
    if (c && c.state !== "closed") return c;
    return newContext();
  }

  // Call this inside the first tap (the "Begin" button). iOS Safari
  // only allows sound after a tap, so this wakes the audio up.
  function unlock() {
    try {
      if (session && session.ctx) { session.ctx.resume(); return; }
      if (!unlockedCtx || unlockedCtx.state === "closed") unlockedCtx = newContext();
      unlockedCtx.resume();
      var b = unlockedCtx.createBuffer(1, 1, 22050);
      var s = unlockedCtx.createBufferSource();
      s.buffer = b;
      s.connect(unlockedCtx.destination);
      s.start(0);
    } catch (e) { if (window.console) console.warn("Audio unlock failed:", e); }
  }

  // Fades a session out and then closes its AudioContext.
  function retire(s, fadeSec) {
    if (!s) return;
    clearInterval(s.timer);
    clearTimeout(s.fadeTimer);
    var ctx = s.ctx;
    try {
      if (ctx.state === "suspended") ctx.resume();
      var g = s.chain.kill.gain;
      var now = ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + fadeSec);
    } catch (e) { /* ignore */ }
    setTimeout(function () { try { ctx.close(); } catch (e) { /* ignore */ } }, fadeSec * 1000 + 150);
  }

  // The scheduler: wakes up often, queues notes that fall inside the
  // "lookahead" window. Notes are timed on the audio clock, so a late
  // timer wake-up does not make the music late.
  function tick() {
    var s = session;
    if (!s || s.stepOnly) return;
    var ctx = s.ctx;
    var now = ctx.currentTime;
    var horizon = now + A.lookaheadSec;
    s.cursor = renderEvents(ctx, s.chain, s.score.events, s.cursor, horizon - s.start, s.start, s.score.timbre);

    if (now >= s.start + s.score.totalSec) finishTower(s);
  }

  function finishTower(s) {
    if (s.score.settings.keepGoing) {
      // Next tower: same settings, seed + 1.
      var next = Object.assign({}, s.score.settings, { seed: s.score.settings.seed + 1 });
      var nextScore = P.score.build(next);
      s.score = nextScore;
      s.start = s.ctx.currentTime + cfg.timing.keepGoingGapSec;
      s.cursor = 0;
      applyPieceFade(s.chain, nextScore, s.start);
      emit("tower", nextScore);
    } else {
      stop();
      emit("end");
    }
  }

  // Start playing a score (from P.score.build). Call from a tap.
  function play(score) {
    var old = session;
    session = null;
    retire(old, 0.25);

    var ctx = takeContext();
    var chain = createChain(ctx, score.settings, volume);
    var start = ctx.currentTime + 0.15;

    session = {
      ctx: ctx, chain: chain, score: score,
      start: start, cursor: 0, timer: null, fadeTimer: null, stepOnly: false
    };
    applyPieceFade(chain, score, start);
    try { ctx.resume(); } catch (e) { /* ignore */ }

    session.timer = setInterval(tick, A.tickMs);
    tick();
    setState("playing");
    emit("tower", score);
  }

  function pause() {
    if (!session || session.stepOnly || state !== "playing") return;
    try { session.ctx.suspend(); } catch (e) { /* ignore */ }
    setState("paused");
  }

  function resume() {
    if (!session || session.stepOnly || state !== "paused") return;
    try { session.ctx.resume(); } catch (e) { /* ignore */ }
    setState("playing");
  }

  function stop() {
    var old = session;
    session = null;
    retire(old, 0.4);
    setState("idle");
  }

  // Score-time in seconds (negative = before the first moment).
  // The pond reads this every frame to stay in sync with the sound.
  function getTime() {
    if (!session || session.stepOnly) return 0;
    return session.ctx.currentTime - session.start;
  }

  function getScore() { return session ? session.score : null; }
  function getState() { return state; }

  function setVolume(v) {
    volume = clamp(v, 0, 1);
    if (session) {
      try { session.chain.user.gain.setTargetAtTime(volume, session.ctx.currentTime, 0.05); }
      catch (e) { session.chain.user.gain.value = volume; }
    }
  }
  function getVolume() { return volume; }

  // Sleep timer: fade to silence over "sec" seconds, then stop.
  function fadeOutAndStop(sec) {
    var s = session;
    if (!s || s.stepOnly) return;
    var now = s.ctx.currentTime;
    var g = s.chain.sleep.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + sec);
    clearTimeout(s.fadeTimer);
    s.fadeTimer = setTimeout(function () {
      if (session === s) { stop(); emit("sleep"); }
    }, sec * 1000 + 200);
  }

  function cancelFade() {
    var s = session;
    if (!s) return;
    clearTimeout(s.fadeTimer);
    var now = s.ctx.currentTime;
    var g = s.chain.sleep.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(1, now + 0.5);
  }

  // Step mode: hear just the notes of one move (no music running).
  function stepSound(score, moveIndex) {
    if (session && !session.stepOnly) return;           // music is playing: stay quiet
    if (session && session.score !== score) {           // new score: start a fresh step session
      retire(session, 0.1);
      session = null;
    }
    if (!session) {
      var ctx = takeContext();
      var chain = createChain(ctx, score.settings, volume);
      chain.fade.gain.value = 1;
      session = { ctx: ctx, chain: chain, score: score, start: 0, cursor: 0, timer: null, fadeTimer: null, stepOnly: true };
    }
    var s = session;
    try { s.ctx.resume(); } catch (e) { /* ignore */ }
    var m = score.moves[moveIndex];
    if (!m) return;
    var base = s.ctx.currentTime + 0.2;
    for (var i = 0; i < score.events.length; i++) {
      var ev = score.events[i];
      if (ev.moveIndex === moveIndex && (ev.instrument === "drop" || ev.instrument === "bass")) {
        playEvent(s.ctx, s.chain, ev, base + (ev.time - m.time), score.timbre);
      }
    }
  }

  /* ===================================================================
     6. WAV EXPORT
     Renders the whole piece faster than real time into memory using an
     OfflineAudioContext, then writes a 16-bit stereo 44.1 kHz WAV.
     Uses the SAME createChain / applyPieceFade / renderEvents as live.
     =================================================================== */
  function exportInfo(score) {
    var minutes = score.totalSec / 60;
    return {
      minutes: minutes,
      warn: minutes > cfg.export.warnMinutes,
      tooLong: minutes > cfg.export.maxMinutes
    };
  }

  // Different browsers name the offline context differently.
  function createOffline(channels, length, rate) {
    var Ctor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Ctor) throw new Error("This browser cannot export audio.");
    return new Ctor(channels, length, rate);
  }

  // Old browsers return nothing from startRendering(); new ones a promise.
  function startRender(octx) {
    return new Promise(function (resolve, reject) {
      octx.oncomplete = function (e) { resolve(e.renderedBuffer); };
      var p;
      try { p = octx.startRendering(); } catch (e) { reject(e); return; }
      if (p && typeof p.then === "function") p.then(resolve, reject);
    });
  }

  // Turns rendered audio into a WAV file (done in small slices so the
  // page does not freeze).
  function encodeWav(buffer, onProgress) {
    return new Promise(function (resolve) {
      var rate = buffer.sampleRate;
      var frames = buffer.length;
      var left = buffer.getChannelData(0);
      var right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
      var dataBytes = frames * 4;                  // 2 channels x 2 bytes

      var header = new ArrayBuffer(44);
      var dv = new DataView(header);
      function str(off, text) { for (var i = 0; i < text.length; i++) dv.setUint8(off + i, text.charCodeAt(i)); }
      str(0, "RIFF");
      dv.setUint32(4, 36 + dataBytes, true);
      str(8, "WAVE");
      str(12, "fmt ");
      dv.setUint32(16, 16, true);                  // size of this block
      dv.setUint16(20, 1, true);                   // 1 = plain PCM
      dv.setUint16(22, 2, true);                   // 2 channels
      dv.setUint32(24, rate, true);
      dv.setUint32(28, rate * 4, true);            // bytes per second
      dv.setUint16(32, 4, true);                   // bytes per frame
      dv.setUint16(34, 16, true);                  // 16 bits
      str(36, "data");
      dv.setUint32(40, dataBytes, true);

      var pcm = new Int16Array(frames * 2);
      var pos = 0;
      var slice = 500000;

      function step() {
        var stop = Math.min(frames, pos + slice);
        for (var i = pos; i < stop; i++) {
          var l = Math.max(-1, Math.min(1, left[i]));
          var r = Math.max(-1, Math.min(1, right[i]));
          pcm[2 * i] = l < 0 ? l * 32768 : l * 32767;
          pcm[2 * i + 1] = r < 0 ? r * 32768 : r * 32767;
        }
        pos = stop;
        if (onProgress) onProgress(pos / frames);
        if (pos < frames) setTimeout(step, 0);
        else resolve(new Blob([header, pcm.buffer], { type: "audio/wav" }));
      }
      step();
    });
  }

  // File name from the seed and any custom names. No spaces.
  function makeFileName(score) {
    var parts = ["pukur", "seed" + score.settings.seed];
    var names = score.settings.diskNames || [];
    for (var i = 0; i < names.length; i++) {
      var slug = String(names[i] || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      if (slug) parts.push(slug);
    }
    var name = parts.join("-");
    if (name.length > 60) name = name.slice(0, 60);
    return name.replace(/-+$/, "") + ".wav";
  }

  // Render + encode. Returns a Promise of { blob, fileName, seconds }.
  // opts.onProgress(fraction 0..1, "label") is called along the way.
  function exportWav(score, opts) {
    opts = opts || {};
    var progress = opts.onProgress || function () {};
    var E = cfg.export;
    var rate = E.sampleRate;
    var info = exportInfo(score);

    if (info.tooLong) {
      return Promise.reject(new Error("This piece is longer than " + E.maxMinutes + " minutes. Use fewer disks or a faster tempo to export."));
    }

    return new Promise(function (resolve, reject) {
      var octx;
      try {
        octx = createOffline(E.channels, Math.ceil((score.totalSec + 1) * rate), rate);
      } catch (e) { reject(e); return; }

      var chain = createChain(octx, score.settings, 1);   // export always at full "user" volume
      applyPieceFade(chain, score, 0);

      var events = score.events;
      var cursor = 0;
      function scheduleUntil(limit) {
        cursor = renderEvents(octx, chain, events, cursor, limit, 0, score.timbre);
      }

      // Schedule the music in chunks (keeps memory low and gives us
      // progress updates). Falls back to "all at once" if the browser
      // cannot pause an offline render.
      var chunk = 15;
      var total = score.totalSec + 1;
      var chunked = (typeof octx.suspend === "function");

      if (chunked) {
        scheduleUntil(chunk * 2);
        var ok = true;
        for (var i = 1; i * chunk < score.totalSec; i++) {
          (function (n) {
            var t = n * chunk;
            var p;
            try { p = octx.suspend(t); } catch (e) { ok = false; return; }
            if (p && typeof p.then === "function") {
              p.then(function () {
                scheduleUntil((n + 2) * chunk);
                progress(0.05 + 0.8 * (t / total), "Rendering the pond…");
                octx.resume();
              });
            } else { ok = false; }
          })(i);
        }
        if (!ok) scheduleUntil(Infinity);
      } else {
        scheduleUntil(Infinity);
      }

      progress(0.02, "Starting…");
      startRender(octx).then(function (buffer) {
        progress(0.88, "Writing the file…");
        return encodeWav(buffer, function (f) { progress(0.88 + 0.12 * f, "Writing the file…"); });
      }).then(function (blob) {
        progress(1, "Done");
        resolve({ blob: blob, fileName: makeFileName(score), seconds: score.totalSec });
      }).catch(reject);
    });
  }

  // Saves a file to the user's computer / phone.
  function downloadBlob(blob, fileName) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 10000);
  }

  /* ===================================================================
     PUBLIC API (what ui.js / main.js will call)
     =================================================================== */
  P.audio = {
    on: on,
    unlock: unlock,
    play: play,
    pause: pause,
    resume: resume,
    stop: stop,
    getState: getState,
    getTime: getTime,
    getScore: getScore,
    setVolume: setVolume,
    getVolume: getVolume,
    fadeOutAndStop: fadeOutAndStop,
    cancelFade: cancelFade,
    stepSound: stepSound,
    exportInfo: exportInfo,
    exportWav: exportWav,
    downloadBlob: downloadBlob,
    makeFileName: makeFileName,
    // shared building blocks (also used by export):
    createChain: createChain,
    applyPieceFade: applyPieceFade,
    renderEvents: renderEvents
  };

})();