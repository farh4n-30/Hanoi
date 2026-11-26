/* =====================================================================
   pond.js  -  PUKUR's moonlit pond (canvas visuals + call-stack readout)
   =====================================================================
   WHAT THIS FILE DOES
   - Draws the night pond: sky, moon, stars, water shimmer, three lily-pad
     stones (A, B, C) and glowing rings of light (the Tower of Hanoi disks).
   - Animates each move as a smooth hop and spawns concentric ripples
     where the ring lands.
   - Fills a small "call stack" panel and a "Move 12 of 127" counter.
   - It only DRAWS. It never makes sound and never decides the music.

   HOW IT STAYS IN SYNC WITH THE AUDIO
   You give it a function getTime() that returns "seconds into the piece".
   Every frame it asks "what time is it?" and shows the matching picture.
   So pause / resume / stop / restart automatically look right.

   WHAT YOU MUST PASS IN (the "contract" with the other files)
   Pukur.Pond.init({
     canvas,                // the <canvas id="pond"> element (needs a CSS size!)
     stackEl,               // optional: <ol id="callstack"> (or any element)
     counterEl,             // optional: element for "Move 12 of 127"
     getTime,               // function returning seconds into the piece,
                            //   or null when nothing is playing
     onLand,                // optional: function(move, index) after each landing
     reducedMotion          // optional: true/false to force; default = follow OS
   });

   Pukur.Pond.load({
     moves,                 // array from hanoi.js, one object per move:
                            //   { disk: 1..n   (1 = smallest),
                            //     from: 0..2, to: 0..2   (0=A, 1=B, 2=C),
                            //     depth: number,
                            //     stack: [ ... ] optional, outermost call first.
                            //       Each item is a string like "hanoi(3, A, C, B)"
                            //       or an object {n, from, to, via} }
     landTimes,             // array of seconds (same length as moves) = the moment
                            //   each ring touches the water. Must never go down.
     diskCount,             // n
     names,                 // optional: names[0] = smallest disk ("me") ...
     startStone,            // 0..2  (default 0)
     targetStone            // 0..2  (default 2)
   });

   OTHER CALLS
   Pukur.Pond.reset()            back to the start picture (call on Stop)
   Pukur.Pond.setNames(array)    change disk names without reloading
   Pukur.Pond.stepBy(+1 / -1)    step mode: one move forward (animated) or back
   Pukur.Pond.followClock()      leave step mode, follow getTime() again
   Pukur.Pond.setActive(bool)    false = stop drawing (e.g. audio-only mode)
   Pukur.Pond.setReducedMotion(bool)
   Pukur.Pond.getStatus()        { completed, total, moveNumber, text }

   TUNABLES
   Every number is read from Pukur.Config.visual if it exists (so you can
   keep all tuning in config.js). If it does not exist, the DEFAULTS just
   below are used, so this file also works on its own.

   PHOTOSENSITIVITY: nothing flashes. Every fade is smooth and slow, the
   brightest change is a ring glow that fades over about 0.7 seconds.
   ===================================================================== */

(function () {
  'use strict';

  var Pukur = (window.Pukur = window.Pukur || {});

  /* ------------------------------------------------------------------
     DEFAULT SETTINGS (copy this block into config.js as "visual: {...}")
     ------------------------------------------------------------------ */
  var DEFAULTS = {
    maxPixelRatio: 2,        // Cap on canvas sharpness. Lower (1.5 or 1) = lighter on weak phones, softer picture.
    maxFps: 30,              // Frame-rate cap. Lower = saves battery, looks a little less smooth.
    reducedMotionFps: 8,     // Frame rate used when "reduce motion" is on.
    hopSeconds: 0.7,         // How long a ring takes to hop. Higher = floatier, lower = snappier.
    stepHopSeconds: 0.9,     // Hop time in step-through mode (no music to match).
    rippleSeconds: 3.0,      // How long ripples take to fade. Higher = longer, calmer ripples.
    maxRipples: 18,          // Safety cap on ripples at once. Lower = lighter on weak phones.
    starCount: 45,           // Number of stars. 0 = no stars.
    shimmerLines: 16,        // Number of moon-reflection streaks on the water.
    landGlowSeconds: 0.7,    // How long a ring glows after landing. Keep above 0.4 so it never looks like a flash.
    glowFollowRate: 2.5,     // How quickly the fullest stone's glow fades in/out. Higher = quicker.
    showLabels: true,        // Draw disk names on the rings (if they fit).
    labelMinFont: 9,         // Smallest name size in pixels; names that don't fit at this size are hidden.
    labelMaxFont: 13,        // Largest name size in pixels.
    maxNameChars: 14         // Names longer than this are shortened with "...".
  };

  /* ------------------------------------------------------------------
     SMALL HELPERS
     ------------------------------------------------------------------ */
  var TAU = Math.PI * 2;
  var STONE_LETTERS = ['A', 'B', 'C'];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function hsla(h, s, l, a) {
    return 'hsla(' + Math.round(h) + ',' + s + '%,' + l + '%,' + a.toFixed(3) + ')';
  }
  function nowSeconds() { return performance.now() / 1000; }

  // A tiny private random generator, ONLY for decoration (star positions).
  // It is separate from the music's seeded generator so visuals can never
  // change the music.
  function makeLcg(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // How many numbers in a sorted array are <= t (binary search).
  function countAtOrBelow(arr, t) {
    var lo = 0, hi = arr.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid] <= t) { lo = mid + 1; } else { hi = mid; }
    }
    return lo;
  }

  /* ------------------------------------------------------------------
     STATE (everything the pond remembers)
     ------------------------------------------------------------------ */
  var C = {};                 // merged settings
  var canvas = null, ctx = null;
  var stackEl = null, counterEl = null;
  var getTime = null, onLand = null;

  var W = 0, H = 0, dpr = 1;  // canvas size in CSS pixels, and pixel ratio
  var bg = null;              // pre-painted background (sky, water, moon)
  var padGradient = null;     // reusable lily-pad colour gradient
  var layout = {};            // where everything sits

  var reduced = false;        // reduce-motion flag
  var reducedForced = false;  // true if the app forced it (ignore OS changes)
  var mql = null;
  var active = false;
  var rafId = 0;
  var lastDraw = 0;
  var needResize = true;
  var dirty = true;
  var resizeObserver = null;

  var data = { moves: [], landTimes: [], n: 0, names: [], start: 0, target: 2 };
  var stacks = [[], [], []];  // disks on each stone, bottom to top (size numbers)
  var completed = 0;          // how many moves have fully landed
  var flight = null;          // the ring currently hopping, or null
  var manual = false;         // step mode (ignore getTime)
  var ripples = [];
  var lastLand = null;        // {stone, level, disk, at} for the landing glow
  var padGlow = [0, 0, 0];    // glow strength 0..1 per stone
  var stars = [];
  var lastStatusKey = '';
  var widthCache = {};        // text-width cache for names

  /* ------------------------------------------------------------------
     COLOUR PER DISK SIZE
     Smallest disk = soft lavender, middle = aqua, biggest = golden
     (the legend says the monks move GOLDEN disks).
     ------------------------------------------------------------------ */
  function hueFor(k) {
    var n = data.n;
    if (n <= 1) { return 45; }
    var t = (k - 1) / (n - 1);               // 0 = smallest, 1 = biggest
    if (t < 0.5) { return 260 + (185 - 260) * (t / 0.5); }
    return 185 + (45 - 185) * ((t - 0.5) / 0.5);
  }

  // Ring half-width (in pixels) for disk k. Bigger disk = wider ring.
  function ringRx(k) {
    var n = data.n;
    var f = n <= 1 ? 1 : 0.26 + 0.74 * ((k - 1) / (n - 1));
    return layout.stoneW * 0.46 * f;
  }

  function levelY(level) {
    return layout.baseY - level * layout.lh - layout.lh * 0.35;
  }

  function displayName(k) {
    var raw = data.names[k - 1];
    if (typeof raw !== 'string') { return ''; }
    raw = raw.replace(/^\s+|\s+$/g, '');
    if (raw.length > C.maxNameChars) { raw = raw.slice(0, C.maxNameChars - 1) + '\u2026'; }
    return raw;
  }

  /* ------------------------------------------------------------------
     LAYOUT + BACKGROUND (rebuilt only when the size changes)
     ------------------------------------------------------------------ */
  function computeLayout() {
    layout.horizon = H * 0.36;
    layout.stoneW = Math.min(W * 0.29, H * 0.46);
    layout.xs = [W * 0.17, W * 0.5, W * 0.83];
    layout.baseY = H * 0.76;
    layout.lh = clamp(layout.stoneW * 0.075, 5, 16);   // height of one ring layer
    layout.padRx = layout.stoneW * 0.56;
    layout.padRy = layout.padRx * 0.3;
    layout.padY = layout.baseY + layout.padRy * 0.2;
    layout.moonX = W * 0.7;
    layout.moonY = H * 0.15;
    layout.moonR = clamp(Math.min(W, H) * 0.055, 14, 40);

    // Lily pad colour (one gradient, reused under translate/scale).
    padGradient = ctx.createRadialGradient(0, 0, 0, 0, 0, layout.padRx);
    padGradient.addColorStop(0, '#2f7a5e');
    padGradient.addColorStop(0.75, '#1c5443');
    padGradient.addColorStop(1, '#0f3329');

    // Hide stars that would sit on top of the moon.
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var dx = s.x * W - layout.moonX;
      var dy = s.y * layout.horizon - layout.moonY;
      s.skip = Math.sqrt(dx * dx + dy * dy) < layout.moonR * 3;
    }
  }

  function makeStars() {
    stars = [];
    var rnd = makeLcg(20260611);
    for (var i = 0; i < C.starCount; i++) {
      stars.push({
        x: rnd(),
        y: Math.pow(rnd(), 1.3) * 0.9,
        r: 0.6 + rnd() * 1.1,
        a: 0.35 + rnd() * 0.5,
        phase: rnd() * TAU,
        speed: 0.3 + rnd() * 0.7,      // radians per second: very slow twinkle
        skip: false
      });
    }
  }

  function buildBackground() {
    bg = document.createElement('canvas');
    bg.width = canvas.width;
    bg.height = canvas.height;
    var c = bg.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    var hz = layout.horizon;

    // Sky
    var sky = c.createLinearGradient(0, 0, 0, hz);
    sky.addColorStop(0, '#050816');
    sky.addColorStop(0.7, '#0c1630');
    sky.addColorStop(1, '#16253f');
    c.fillStyle = sky;
    c.fillRect(0, 0, W, hz + 1);

    // Water
    var water = c.createLinearGradient(0, hz, 0, H);
    water.addColorStop(0, '#0d2230');
    water.addColorStop(0.5, '#07141d');
    water.addColorStop(1, '#040a10');
    c.fillStyle = water;
    c.fillRect(0, hz, W, H - hz);

    // Soft haze along the far shore
    var haze = c.createLinearGradient(0, hz - 12, 0, hz + 14);
    haze.addColorStop(0, 'rgba(120,150,200,0)');
    haze.addColorStop(0.5, 'rgba(120,150,200,0.10)');
    haze.addColorStop(1, 'rgba(120,150,200,0)');
    c.fillStyle = haze;
    c.fillRect(0, hz - 12, W, 26);

    // Distant hills (a gentle silhouette)
    c.fillStyle = '#060b16';
    c.beginPath();
    c.moveTo(0, hz);
    for (var x = 0; x <= W + 8; x += 8) {
      var hh = 5 + 8 * (0.5 + 0.5 * Math.sin(x * 0.011 + 1.1)) +
               4 * (0.5 + 0.5 * Math.sin(x * 0.031 + 4.2));
      c.lineTo(x, hz - hh);
    }
    c.lineTo(W, hz);
    c.closePath();
    c.fill();

    // Moon glow
    var mx = layout.moonX, my = layout.moonY, mr = layout.moonR;
    var halo = c.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * 7);
    halo.addColorStop(0, 'rgba(190,210,255,0.28)');
    halo.addColorStop(0.35, 'rgba(150,175,235,0.08)');
    halo.addColorStop(1, 'rgba(150,175,235,0)');
    c.fillStyle = halo;
    c.fillRect(0, 0, W, H);

    // Moon disc
    var disc = c.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, mr * 0.1, mx, my, mr);
    disc.addColorStop(0, '#fbfcff');
    disc.addColorStop(1, '#d3dcf2');
    c.fillStyle = disc;
    c.beginPath();
    c.arc(mx, my, mr, 0, TAU);
    c.fill();
    c.fillStyle = 'rgba(143,160,200,0.08)';
    c.beginPath(); c.arc(mx - mr * 0.3, my + mr * 0.2, mr * 0.28, 0, TAU); c.fill();
    c.beginPath(); c.arc(mx + mr * 0.35, my - mr * 0.25, mr * 0.18, 0, TAU); c.fill();
    c.beginPath(); c.arc(mx + mr * 0.1, my + mr * 0.5, mr * 0.14, 0, TAU); c.fill();

    // Soft dark edges so the eye settles in the middle
    var vig = c.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.35,
                                     W / 2, H * 0.55, Math.max(W, H) * 0.8);
    vig.addColorStop(0, 'rgba(2,5,10,0)');
    vig.addColorStop(1, 'rgba(2,5,10,0.45)');
    c.fillStyle = vig;
    c.fillRect(0, 0, W, H);
  }

  function resize() {
    needResize = false;
    var rect = canvas.getBoundingClientRect();
    var w = Math.max(1, Math.floor(rect.width));
    var h = Math.floor(rect.height);
    if (h < 10) {
      // The page gave the canvas no height. Pick a friendly shape.
      h = Math.round(w * 0.75);
      canvas.style.height = h + 'px';
    }
    var ratio = Math.min(window.devicePixelRatio || 1, C.maxPixelRatio);
    if (w === W && h === H && ratio === dpr && bg) { return; }
    W = w; H = h; dpr = ratio;
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    computeLayout();
    buildBackground();
    dirty = true;
  }

  /* ------------------------------------------------------------------
     STACK BOOKKEEPING
     ------------------------------------------------------------------ */
  function resetStacks() {
    stacks = [[], [], []];
    for (var k = data.n; k >= 1; k--) { stacks[data.start].push(k); }
  }

  function applyMove(m) {
    stacks[m.from].pop();
    stacks[m.to].push(m.disk);
  }

  // Jump straight to the picture after `count` moves (no ripples, no hop).
  function rebuild(count) {
    count = clamp(count, 0, data.moves.length);
    resetStacks();
    for (var i = 0; i < count; i++) { applyMove(data.moves[i]); }
    completed = count;
    flight = null;
    dirty = true;
    if (reduced) { snapPadGlow(); }
  }

  function snapPadGlow() {
    var f = fullestStone();
    for (var i = 0; i < 3; i++) { padGlow[i] = (i === f) ? 1 : 0; }
  }

  function fullestStone() {
    var best = 0;
    for (var i = 1; i < 3; i++) {
      if (stacks[i].length > stacks[best].length) { best = i; }
    }
    return best;
  }

  /* ------------------------------------------------------------------
     RIPPLES + LANDING
     ------------------------------------------------------------------ */
  function spawnRipple(m, now) {
    if (reduced) { return; }
    if (ripples.length >= C.maxRipples) { ripples.shift(); }
    var frac = data.n > 0 ? m.disk / data.n : 1;     // 0..1, bigger disk = bigger ripple
    ripples.push({
      x: layout.xs[m.to],
      y: layout.padY + layout.padRy * 0.1,
      rMax: layout.stoneW * (0.55 + 0.9 * frac * frac),
      dur: C.rippleSeconds * (0.8 + 0.6 * frac),
      t0: now,
      hue: hueFor(m.disk),
      strength: 0.55 + 0.45 * frac,
      rings: frac >= 0.95 ? 3 : 2                     // the biggest disk makes 3 rings
    });
  }

  // Apply every move up to `target` and trigger landing effects.
  function advanceTo(target, now) {
    var from = completed;
    for (var i = from; i < target; i++) { applyMove(data.moves[i]); }
    completed = target;
    var first = Math.max(from, target - 3);          // after a big jump, only show the last few ripples
    for (var k = first; k < target; k++) { spawnRipple(data.moves[k], now); }
    var last = data.moves[target - 1];
    lastLand = { stone: last.to, level: stacks[last.to].length - 1, disk: last.disk, at: now };
    dirty = true;
    if (typeof onLand === 'function') {
      try { onLand(last, target - 1); } catch (e) { /* never let a callback break drawing */ }
    }
  }

  // Hop time for move j: normal hop, but shorter if moves come quickly.
  function hopFor(j) {
    var gap = j > 0 ? data.landTimes[j] - data.landTimes[j - 1] : C.hopSeconds * 2;
    return Math.max(Math.min(C.hopSeconds, gap * 0.9), 0.08);
  }

  function startFlight(j, t0, t1, isManual) {
    var m = data.moves[j];
    var srcLevel = stacks[m.from].length - 1;
    var dstLevel = stacks[m.to].length;
    var ySrc = levelY(srcLevel);
    var yDst = levelY(dstLevel);
    var maxCount = Math.max(stacks[0].length, stacks[1].length, stacks[2].length);
    // Arc high enough to clear the tallest stack (it may pass over stone B).
    var peakY = layout.baseY - (maxCount + 2.5) * layout.lh - H * 0.02;
    var midLine = (ySrc + yDst) / 2;
    flight = {
      index: j, move: m, t0: t0, t1: t1, u: 0, manual: !!isManual,
      ySrc: ySrc, yDst: yDst,
      arcH: Math.max(layout.lh * 3, midLine - peakY)
    };
    dirty = true;
  }

  /* ------------------------------------------------------------------
     PER-FRAME UPDATE
     ------------------------------------------------------------------ */
  function updateAuto(now) {
    var t = getTime ? getTime() : null;
    if (t === null || t === undefined || t !== t) { return; }   // nothing playing: keep the picture
    var total = data.moves.length;
    if (!total) { return; }
    var lt = data.landTimes;

    var target = countAtOrBelow(lt, t);
    if (target < completed) {            // time went backwards (restart or seek)
      rebuild(target);
      ripples.length = 0;
      lastLand = null;
    } else if (target > completed) {
      advanceTo(target, now);
    }

    if (!reduced && completed < total) {
      var j = completed;
      var hop = hopFor(j);
      var t1 = lt[j];
      var t0 = t1 - hop;
      if (t >= t0) {
        if (!flight || flight.index !== j) { startFlight(j, t0, t1, false); }
        flight.u = clamp((t - t0) / hop, 0, 1);
      } else {
        flight = null;
      }
    } else {
      flight = null;
    }
  }

  function updateManual(now) {
    if (flight && flight.manual) {
      var u = (now - flight.t0) / (flight.t1 - flight.t0);
      if (u >= 1) {
        var idx = flight.index;
        flight = null;
        advanceTo(idx + 1, now);
      } else {
        flight.u = clamp(u, 0, 1);
      }
    }
  }

  function updateGlow(dt) {
    var f = fullestStone();
    var k = reduced ? 1 : (1 - Math.exp(-C.glowFollowRate * dt));
    for (var i = 0; i < 3; i++) {
      var target = (i === f) ? 1 : 0;
      padGlow[i] += (target - padGlow[i]) * k;
      if (Math.abs(target - padGlow[i]) < 0.002) { padGlow[i] = target; }
    }
  }

  function update(now, dt) {
    if (manual) { updateManual(now); } else { updateAuto(now); }
    updateGlow(dt);

    // forget old ripples
    for (var i = ripples.length - 1; i >= 0; i--) {
      if (now - ripples[i].t0 > ripples[i].dur * 1.3) { ripples.splice(i, 1); }
    }
    updateReadout();
  }

  /* ------------------------------------------------------------------
     DRAWING
     ------------------------------------------------------------------ */
  function drawStars(now) {
    ctx.fillStyle = '#dfe8ff';
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      if (s.skip) { continue; }
      var a = reduced ? s.a * 0.8 : s.a * (0.65 + 0.35 * Math.sin(now * s.speed + s.phase));
      ctx.globalAlpha = a;
      ctx.fillRect(s.x * W, s.y * layout.horizon, s.r * 1.6, s.r * 1.6);
    }
    ctx.globalAlpha = 1;
  }

  // Moon reflection: short horizontal streaks that drift slowly.
  function drawShimmer(now) {
    var n = C.shimmerLines;
    var span = H - layout.horizon;
    for (var i = 0; i < n; i++) {
      var frac = (i + 0.5) / n;
      var y = layout.horizon + span * Math.pow(frac, 1.6) * 0.95;
      var w = layout.moonR * (1.2 + 3 * frac);
      var alpha, dx;
      if (reduced) {
        alpha = 0.10 * (1 - frac * 0.7);
        dx = 0;
      } else {
        alpha = 0.22 * (1 - frac * 0.7) * (0.55 + 0.45 * Math.sin(now * 0.9 + i * 1.9));
        dx = Math.sin(now * 0.6 + i * 2.3) * (3 + frac * 6);
      }
      ctx.fillStyle = 'rgba(205,222,255,' + alpha.toFixed(3) + ')';
      ctx.fillRect(layout.moonX - w / 2 + dx, y, w, 1.5 + frac * 1.2);
    }
  }

  var NOTCH = [0.28 * Math.PI, 0.62 * Math.PI, 0.40 * Math.PI];   // each pad's little V-cut

  function drawPads() {
    var rx = layout.padRx, ry = layout.padRy;
    for (var i = 0; i < 3; i++) {
      var x = layout.xs[i];

      // golden glow under the stone holding the most disks
      if (padGlow[i] > 0.01) {
        ctx.save();
        ctx.translate(x, layout.padY);
        ctx.scale(1, 0.3);
        ctx.globalCompositeOperation = 'lighter';
        var g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx * 1.5);
        g.addColorStop(0, 'hsla(45,85%,62%,' + (0.32 * padGlow[i]).toFixed(3) + ')');
        g.addColorStop(1, 'hsla(45,85%,62%,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, rx * 1.5, 0, TAU);
        ctx.fill();
        ctx.restore();
      }

      // the pad itself (a circle squashed into an ellipse, with a V notch)
      ctx.save();
      ctx.translate(x, layout.padY);
      ctx.scale(1, ry / rx);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, rx, NOTCH[i] + 0.16, NOTCH[i] - 0.16 + TAU);
      ctx.closePath();
      ctx.fillStyle = padGradient;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(160,230,200,0.22)';
      ctx.stroke();
      ctx.restore();

      // stone letter under the pad
      ctx.font = '600 13px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = 'rgba(205,220,235,0.8)';
      ctx.fillText(STONE_LETTERS[i], x, layout.padY + ry * 1.0 + 16);
    }
  }

  function drawRipples(now) {
    if (reduced) { return; }
    for (var i = 0; i < ripples.length; i++) {
      var r = ripples[i];
      for (var k = 0; k < r.rings; k++) {
        var age = (now - r.t0) / r.dur - k * 0.18;
        if (age <= 0 || age >= 1) { continue; }
        var e = 1 - (1 - age) * (1 - age);                // eases out: fast, then slow
        var rx = r.rMax * e + 4;
        var alpha = (1 - age) * (1 - age) * r.strength * 0.5;
        ctx.strokeStyle = hsla(r.hue, 60, 75, alpha);
        ctx.lineWidth = r.rings === 3 ? 2 : 1.5;
        ctx.beginPath();
        ctx.ellipse(r.x, r.y, rx, rx * 0.3, 0, 0, TAU);
        ctx.stroke();
      }
    }
  }

  function textWidth(text, fontPx) {
    var key = fontPx + '|' + text;
    var w = widthCache[key];
    if (w === undefined) {
      ctx.font = '600 ' + fontPx + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
      w = ctx.measureText(text).width;
      widthCache[key] = w;
    }
    return w;
  }

  function drawLabel(text, x, y, fontPx, alpha) {
    ctx.font = '600 ' + fontPx + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(4,10,20,' + (0.7 * alpha).toFixed(3) + ')';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = 'rgba(240,246,255,' + (0.9 * alpha).toFixed(3) + ')';
    ctx.fillText(text, x, y);
  }

  // One glowing ring. `boost` (0..1) brightens it briefly after landing.
  function drawRing(cx, cy, k, scale, alpha, boost) {
    var rx = ringRx(k) * scale;
    var ry = rx * 0.3;
    var hue = hueFor(k);
    var lw = clamp(rx * 0.1, 2, 5);

    // soft translucent disc + outer glow (added light)
    ctx.fillStyle = hsla(hue, 70, 70, 0.05 * alpha);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.fill();

    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = hsla(hue, 70, 60, (0.10 + 0.18 * boost) * alpha);
    ctx.lineWidth = lw * 3.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';

    // back half dimmer, front half bright = a hint of 3D
    ctx.lineWidth = lw;
    ctx.strokeStyle = hsla(hue, 70, 72, 0.45 * alpha);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = hsla(hue, 75, 78 + 10 * boost, Math.min(1, (0.95 + 0.05 * boost) * alpha));
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI);
    ctx.stroke();
    return { rx: rx, ry: ry };
  }

  function drawStacks(now) {
    for (var s = 0; s < 3; s++) {
      var st = stacks[s];
      var x = layout.xs[s];
      for (var lv = 0; lv < st.length; lv++) {
        if (flight && flight.move.from === s && lv === st.length - 1) { continue; }  // this one is in the air
        var k = st[lv];
        var cy = levelY(lv);

        var boost = 0;
        if (lastLand && lastLand.stone === s && lastLand.level === lv && lastLand.disk === k) {
          var b = clamp(1 - (now - lastLand.at) / C.landGlowSeconds, 0, 1);
          boost = b * b;
        }
        var dims = drawRing(x, cy, k, 1, 1, boost);

        if (C.showLabels) {
          var name = displayName(k);
          if (name) {
            var fs = clamp(layout.lh * 1.0, C.labelMinFont, C.labelMaxFont);
            if (textWidth(name, fs) <= dims.rx * 1.5 && layout.lh >= fs * 0.75) {
              drawLabel(name, x, cy + dims.ry * 0.9, fs, 1);
            }
          }
        }
      }
    }
  }

  function drawFlight(now) {
    if (!flight) { return; }
    var f = flight;
    var u = f.u;
    var e = u * u * (3 - 2 * u);                       // smooth start and stop
    var xs = layout.xs[f.move.from];
    var xd = layout.xs[f.move.to];

    function posAt(uu) {
      var ee = uu * uu * (3 - 2 * uu);
      return {
        x: xs + (xd - xs) * ee,
        y: f.ySrc + (f.yDst - f.ySrc) * ee - f.arcH * Math.sin(Math.PI * uu)
      };
    }

    // a faint fading trail
    for (var g = 3; g >= 1; g--) {
      var uu = u - g * 0.07;
      if (uu <= 0) { continue; }
      var gp = posAt(uu);
      drawRing(gp.x, gp.y, f.move.disk, 1, 0.16 / g, 0);
    }

    var p = posAt(u);
    var lift = 1 + 0.12 * Math.sin(Math.PI * u);       // ring grows a little as it rises
    var dims = drawRing(p.x, p.y, f.move.disk, lift, 1, 0.6);

    if (C.showLabels) {
      var name = displayName(f.move.disk);
      if (name) {
        drawLabel(name, p.x, p.y - dims.ry - 10, C.labelMaxFont, 1);
      }
    }
  }

  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(bg, 0, 0, W, H);
    drawStars(now);
    drawShimmer(now);
    drawPads();
    drawRipples(now);
    drawStacks(now);
    drawFlight(now);
  }

  /* ------------------------------------------------------------------
     CALL-STACK PANEL + COUNTER
     ------------------------------------------------------------------ */
  function frameToString(f) {
    if (typeof f === 'string') { return f; }
    if (f && typeof f === 'object') {
      return 'hanoi(' + f.n + ', ' + STONE_LETTERS[f.from] + ', ' +
             STONE_LETTERS[f.to] + ', ' + STONE_LETTERS[f.via] + ')';
    }
    return '';
  }

  function describeMove(m) {
    var name = displayName(m.disk);
    return 'disk ' + m.disk + (name ? ' (' + name + ')' : '') +
           ' from stone ' + STONE_LETTERS[m.from] + ' to stone ' + STONE_LETTERS[m.to];
  }

  function currentIndex() {
    return flight ? flight.index : completed - 1;
  }

  function updateReadout() {
    var idx = currentIndex();
    var total = data.moves.length;
    var key = (flight ? 'f' : 'l') + idx + '|' + completed + '|' + total;
    if (key === lastStatusKey) { return; }
    lastStatusKey = key;

    var shown = flight ? flight.index + 1 : completed;
    if (counterEl) {
      counterEl.textContent = 'Move ' + shown + ' of ' + total;
    }
    if (!stackEl) { return; }

    var lines = [];
    var currentLine = -1;
    var moveLine = '';
    if (idx < 0 || !data.moves[idx]) {
      var via = 3 - data.start - data.target;
      lines.push('hanoi(' + data.n + ', ' + STONE_LETTERS[data.start] + ', ' +
                 STONE_LETTERS[data.target] + ', ' + STONE_LETTERS[via] + ')');
      moveLine = 'waiting to begin';
    } else {
      var m = data.moves[idx];
      if (m.stack && m.stack.length) {
        for (var i = 0; i < m.stack.length; i++) { lines.push(frameToString(m.stack[i])); }
      } else {
        lines.push('recursion depth ' + m.depth);
      }
      moveLine = 'move ' + describeMove(m);
    }
    currentLine = lines.length - 1;

    var childTag = (stackEl.tagName === 'OL' || stackEl.tagName === 'UL') ? 'li' : 'div';
    while (stackEl.firstChild) { stackEl.removeChild(stackEl.firstChild); }
    for (var j = 0; j < lines.length; j++) {
      var el = document.createElement(childTag);
      el.className = 'pukur-frame' + (j === currentLine ? ' is-current' : '');
      el.textContent = lines[j];
      el.style.paddingLeft = (Math.min(j, 10) * 0.6) + 'rem';
      stackEl.appendChild(el);
    }
    var mv = document.createElement(childTag);
    mv.className = 'pukur-frame pukur-frame-move';
    mv.textContent = moveLine;
    mv.style.paddingLeft = (Math.min(lines.length, 10) * 0.6) + 'rem';
    stackEl.appendChild(mv);
  }

  /* ------------------------------------------------------------------
     MAIN LOOP
     ------------------------------------------------------------------ */
  function frame(ts) {
    rafId = requestAnimationFrame(frame);
    var minInterval = 1000 / (reduced ? C.reducedMotionFps : C.maxFps);
    if (ts - lastDraw < minInterval - 1) { return; }
    var dt = Math.min((ts - lastDraw) / 1000, 0.25);
    lastDraw = ts;
    var now = ts / 1000;

    if (needResize) { resize(); }
    update(now, dt);

    if (reduced) {
      // In reduced-motion mode only redraw when something actually changed.
      var glowing = lastLand && (now - lastLand.at) < C.landGlowSeconds + 0.2;
      if (!dirty && !glowing) { return; }
    }
    dirty = false;
    draw(now);
  }

  function markResize() { needResize = true; }

  /* ------------------------------------------------------------------
     PUBLIC API
     ------------------------------------------------------------------ */
  var Pond = {};

  Pond.init = function (opts) {
    opts = opts || {};
    canvas = opts.canvas;
    if (!canvas) { throw new Error('Pukur.Pond.init needs a canvas.'); }
    ctx = canvas.getContext('2d');
    stackEl = opts.stackEl || null;
    counterEl = opts.counterEl || null;
    getTime = opts.getTime || null;
    onLand = opts.onLand || null;

    // merge settings
    var fromConfig = (Pukur.Config && Pukur.Config.visual) || {};
    C = {};
    for (var key in DEFAULTS) {
      C[key] = (fromConfig[key] !== undefined) ? fromConfig[key] : DEFAULTS[key];
    }

    // accessibility: the canvas is a picture, the live text lives elsewhere
    if (!canvas.getAttribute('role')) { canvas.setAttribute('role', 'img'); }
    if (!canvas.getAttribute('aria-label')) {
      canvas.setAttribute('aria-label',
        'A moonlit pond with three lily-pad stones and glowing rings of light hopping between them.');
    }

    // reduced motion: follow the device setting unless the app forces it
    if (typeof opts.reducedMotion === 'boolean') {
      reduced = opts.reducedMotion;
      reducedForced = true;
    } else if (window.matchMedia) {
      mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      reduced = mql.matches;
      var onChange = function (e) { if (!reducedForced) { Pond.setReducedMotion(e.matches); } };
      if (mql.addEventListener) { mql.addEventListener('change', onChange); }
      else if (mql.addListener) { mql.addListener(onChange); }
    }

    makeStars();

    if (window.ResizeObserver) {
      resizeObserver = new ResizeObserver(markResize);
      resizeObserver.observe(canvas);
    }
    window.addEventListener('resize', markResize);
    window.addEventListener('orientationchange', markResize);

    resize();
    Pond.load({ moves: [], landTimes: [], diskCount: 3 });
    Pond.setActive(true);
  };

  Pond.load = function (opts) {
    opts = opts || {};
    var moves = Array.isArray(opts.moves) ? opts.moves : [];
    var n = opts.diskCount | 0;
    if (!n) {
      for (var i = 0; i < moves.length; i++) { if (moves[i].disk > n) { n = moves[i].disk; } }
    }
    data.moves = moves;
    data.landTimes = Array.isArray(opts.landTimes) ? opts.landTimes : [];
    data.n = Math.max(1, n);
    data.names = Array.isArray(opts.names) ? opts.names.slice() : [];
    data.start = clamp(opts.startStone | 0, 0, 2);
    data.target = (opts.targetStone === undefined) ? (data.start === 2 ? 0 : 2) : clamp(opts.targetStone | 0, 0, 2);
    widthCache = {};
    manual = false;
    ripples.length = 0;
    lastLand = null;
    lastStatusKey = '';
    rebuild(0);
    snapPadGlow();
    if (canvas) {
      canvas.setAttribute('aria-label',
        'A moonlit pond with three lily-pad stones. ' + data.n +
        ' glowing rings of light hop between them, one move at a time.');
    }
    updateReadout();
    dirty = true;
  };

  Pond.reset = function () {
    manual = false;
    ripples.length = 0;
    lastLand = null;
    rebuild(0);
    lastStatusKey = '';
    updateReadout();
    dirty = true;
  };

  Pond.setNames = function (names) {
    data.names = Array.isArray(names) ? names.slice() : [];
    widthCache = {};
    lastStatusKey = '';
    dirty = true;
  };

  // Step mode. +1 = one animated hop forward, -1 = jump one move back.
  Pond.stepBy = function (delta) {
    var now = nowSeconds();
    manual = true;
    // If a hop is still in the air, land it first so the next step starts clean.
    if (flight && flight.manual) {
      var idx = flight.index;
      flight = null;
      advanceTo(idx + 1, now);
    } else {
      flight = null;
    }
    var total = data.moves.length;
    var target = clamp(completed + delta, 0, total);
    if (target === completed) { return; }
    if (delta === 1 && !reduced) {
      startFlight(completed, now, now + C.stepHopSeconds, true);
    } else if (target === completed + 1) {
      advanceTo(target, now);
    } else {
      rebuild(target);
      ripples.length = 0;
      lastLand = null;
    }
    dirty = true;
  };

  Pond.followClock = function () {
    manual = false;
    flight = null;
    dirty = true;
  };

  Pond.setActive = function (on) {
    on = !!on;
    if (on === active) { return; }
    active = on;
    if (on) {
      needResize = true;
      dirty = true;
      lastDraw = 0;
      rafId = requestAnimationFrame(frame);
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  Pond.setReducedMotion = function (on) {
    reduced = !!on;
    reducedForced = true;
    if (reduced) {
      ripples.length = 0;
      if (flight) {
        if (flight.manual) {
          var idx = flight.index;
          flight = null;
          advanceTo(idx + 1, nowSeconds());
        } else {
          flight = null;
        }
      }
      snapPadGlow();
    }
    dirty = true;
  };

  Pond.getStatus = function () {
    var idx = currentIndex();
    var total = data.moves.length;
    var shown = flight ? flight.index + 1 : completed;
    var text = 'Move ' + shown + ' of ' + total;
    if (idx >= 0 && data.moves[idx]) { text += ': ' + describeMove(data.moves[idx]); }
    return { completed: completed, total: total, moveNumber: shown, text: text };
  };

  Pond.destroy = function () {
    Pond.setActive(false);
    window.removeEventListener('resize', markResize);
    window.removeEventListener('orientationchange', markResize);
    if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
  };

  Pukur.Pond = Pond;
})();
