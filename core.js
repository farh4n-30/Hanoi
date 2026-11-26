/* =====================================================================
   js/core.js  --  PUKUR : the "brain" (no sound is made in this file)
   ---------------------------------------------------------------------
   Four small parts:
     1. Pukur.rng    seeded random numbers (same seed = same piece)
     2. Pukur.scales raga-inspired scales, note-number to frequency
     3. Pukur.hanoi  THE RECURSIVE FUNCTION (Tower of Hanoi)
     4. Pukur.score  turns Hanoi moves into musical events
   Load order in index.html:  config.js  ->  core.js  ->  audio.js ...
   ===================================================================== */
(function () {
  "use strict";

  var P = window.Pukur;
  var cfg = P.config;

  // Small helper: keep a number between lo and hi.
  function clamp(v, lo, hi) {
    v = Number(v);
    if (isNaN(v)) v = lo;
    return Math.min(hi, Math.max(lo, v));
  }

  /* ===================================================================
     1. SEEDED RANDOM NUMBERS
     "mulberry32" is a tiny, well-known generator. Give it the same seed
     and it produces the same stream of numbers every time. That is what
     makes the live piece and the exported file identical.
     =================================================================== */
  function hashString(str) {
    // FNV-1a: turns any text into one whole number.
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296; // number from 0 up to (not including) 1
    };
  }

  // Mixes the seed number with the disk names, so typing different
  // names gives a different piece.
  function makeSeed(seed, names) {
    var s = (Number(seed) || 0) >>> 0;
    var clean = [];
    if (names && names.length) {
      for (var i = 0; i < names.length; i++) {
        var nm = String(names[i] || "").trim();
        if (nm) clean.push(nm);
      }
    }
    if (clean.length) {
      s = (Math.imul(s ^ hashString(clean.join("|")), 2654435761)) >>> 0;
    }
    return s;
  }

  P.rng = {
    hashString: hashString,
    create: mulberry32,
    makeSeed: makeSeed
  };

  /* ===================================================================
     2. SCALES
     A "scale degree" is a step number: 0 = root, 1 = next note of the
     scale, 5 = the root one octave higher (pentatonic = 5 notes per
     octave). Negative numbers go below the root.
     =================================================================== */
  function midiToFreq(m) {
    return 440 * Math.pow(2, (m - 69) / 12);
  }

  // Which scale to use at this time of day (when scale is "auto").
  function autoKey(date) {
    var h = (date || new Date()).getHours();
    var t = cfg.timeOfDay;
    if (h >= t.nightFrom || h < t.morningFrom) return "malkauns";
    if (h < t.daytimeFrom) return "bhoopali";
    return "durga";
  }

  function degreeToMidi(scaleKey, rootMidi, degree) {
    var steps = (cfg.scales[scaleKey] || cfg.scales.durga).steps;
    var n = steps.length;
    var octave = Math.floor(degree / n);
    var index = degree - octave * n; // always 0..n-1, even for negative degrees
    return rootMidi + 12 * octave + steps[index];
  }

  function degreeToFreq(scaleKey, rootMidi, degree) {
    return midiToFreq(degreeToMidi(scaleKey, rootMidi, degree));
  }

  P.scales = {
    midiToFreq: midiToFreq,
    autoKey: autoKey,
    degreeToMidi: degreeToMidi,
    degreeToFreq: degreeToFreq
  };

  /* ===================================================================
     3. THE RECURSIVE FUNCTION: TOWER OF HANOI
     hanoi(n, from, to, via):
        hanoi(n-1, from, via, to)     <- move the smaller tower out of the way
        move disk n  from -> to       <- the one real move
        hanoi(n-1, via, to, from)     <- put the smaller tower back on top
     Disks are numbered 1 (smallest) to n (largest). Stones are 0, 1, 2
     (A, B, C).

     For every move we remember:
       depth  = how deep in the recursion the move happened
                (note: depth is always  n - disk,  so it tells us the disk)
       branch = how many times the path took the SECOND recursive call.
                This changes as the piece goes on, so we use it to move
                the harmony (depth alone could not).
       stack  = the live list of calls (for the call-stack panel)
       counts = how many disks sit on each stone AFTER the move
     =================================================================== */
  function generate(n, startStone, targetStone) {
    n = Math.floor(clamp(n, cfg.limits.minDisks, cfg.limits.maxDisks));
    startStone = Math.floor(clamp(startStone, 0, 2));
    targetStone = Math.floor(clamp(targetStone, 0, 2));
    if (targetStone === startStone) targetStone = (startStone + 2) % 3; // must differ
    var viaStone = 3 - startStone - targetStone;

    var moves = [];
    var stack = []; // the live call stack while recursing

    // ---- THE RECURSIVE FUNCTION ----
    function hanoi(k, from, to, via, depth, branch) {
      if (k < 1) return; // base case: no disks, nothing to do

      stack.push({ n: k, from: from, to: to, via: via }); // enter this call

      hanoi(k - 1, from, via, to, depth + 1, branch);      // first sub-tower

      moves.push({                                          // the move itself
        disk: k, from: from, to: to,
        depth: depth, branch: branch,
        stack: stack.slice()   // copy of the stack at this moment
      });

      hanoi(k - 1, via, to, from, depth + 1, branch + 1);  // second sub-tower

      stack.pop(); // leave this call
    }
    // ---- end of recursive function ----

    hanoi(n, startStone, targetStone, viaStone, 0, 0);

    // Replay the moves on three stacks: record counts and check the rules.
    var pegs = [[], [], []];
    for (var d = n; d >= 1; d--) pegs[startStone].push(d);
    var valid = (moves.length === Math.pow(2, n) - 1);

    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      var fromPeg = pegs[m.from];
      var toPeg = pegs[m.to];
      if (fromPeg[fromPeg.length - 1] !== m.disk) valid = false;                 // wrong disk on top
      if (toPeg.length && toPeg[toPeg.length - 1] < m.disk) valid = false;       // big on small
      fromPeg.pop();
      toPeg.push(m.disk);
      m.index = i;
      m.counts = [pegs[0].length, pegs[1].length, pegs[2].length];
    }
    if (pegs[targetStone].length !== n) valid = false;

    return {
      disks: n, start: startStone, target: targetStone, via: viaStone,
      moves: moves, total: moves.length, valid: valid
    };
  }

  // The legend: 64 disks, one move per second. How many years?
  function legendYears() {
    var moves = Math.pow(2, cfg.legend.disks) - 1;
    return moves * cfg.legend.secondsPerMove / (365.25 * 24 * 3600);
  }

  // Turns a big number of years into friendly words, e.g. "585 billion years".
  function formatYears(years) {
    if (years >= 1e12) return Math.round(years / 1e12) + " trillion years";
    if (years >= 1e9) return Math.round(years / 1e9) + " billion years";
    if (years >= 1e6) return Math.round(years / 1e6) + " million years";
    return Math.round(years).toLocaleString("en-US") + " years";
  }

  P.hanoi = {
    generate: generate,
    legendYears: legendYears,
    formatYears: formatYears
  };

  /* ===================================================================
     4. THE SCORE
     Turns Hanoi moves into a list of musical events. It is "pure":
     the same settings always give the same list, and it never touches
     audio. The audio engine plays the list; the exporter renders it.

     Each event is a plain object:
       time (sec), duration (sec), instrument ("drop","bass","pad",
       "drone","ambience"), freq (Hz) or freqs (list, for pad),
       pan (-1..1), velocity (0..1), plus disk / moveIndex for drops.
     =================================================================== */

  // Fills in missing settings and keeps every value in a safe range.
  function normalize(user) {
    var s = Object.assign({}, cfg.defaults, user || {});
    var L = cfg.limits;
    s.disks = Math.floor(clamp(s.disks, L.minDisks, L.maxDisks));
    s.movesPerMinute = clamp(s.movesPerMinute, L.minMovesPerMinute, L.maxMovesPerMinute);
    s.rootMidi = Math.round(clamp(s.rootMidi, L.minRootMidi, L.maxRootMidi));
    s.pitchSpanOctaves = clamp(s.pitchSpanOctaves, 1, 5);
    s.lowestOctaveShift = Math.round(clamp(s.lowestOctaveShift, -3, 3));
    s.keyShiftPerDepth = Math.round(clamp(s.keyShiftPerDepth, 0, 4));
    s.humanize = clamp(s.humanize, 0, 1);
    s.reverb = clamp(s.reverb, 0, 1);
    s.ambience = clamp(s.ambience, 0, 1);
    s.pad = clamp(s.pad, 0, 1);
    s.drone = clamp(s.drone, 0, 1);
    s.seed = Math.floor(Number(s.seed) || 0);
    s.startStone = Math.floor(clamp(s.startStone, 0, 2));
    s.targetStone = Math.floor(clamp(s.targetStone, 0, 2));
    if (s.targetStone === s.startStone) s.targetStone = (s.startStone + 2) % 3;
    if (["classic", "rotate", "ornament"].indexOf(s.variation) < 0) s.variation = "classic";
    if (!cfg.audio.timbres[s.timbre]) s.timbre = "soft";
    if (s.scale !== "auto" && !cfg.scales[s.scale]) s.scale = "durga";
    if (!Array.isArray(s.diskNames)) s.diskNames = [];
    return s;
  }

  // Name of a disk (1 = smallest). Uses the user's names if given,
  // otherwise spreads the default names so the biggest disk is an elder.
  function diskName(settings, disk, totalDisks) {
    var custom = settings.diskNames && settings.diskNames[disk - 1];
    if (custom && String(custom).trim()) return String(custom).trim();
    var list = cfg.text.defaultDiskNames;
    var idx = totalDisks <= 1 ? 0 : Math.round((disk - 1) * (list.length - 1) / (totalDisks - 1));
    return list[Math.min(list.length - 1, idx)];
  }

  function build(userSettings) {
    var s = normalize(userSettings);
    var scaleKey = (s.scale === "auto") ? autoKey(new Date()) : s.scale;
    var h = generate(s.disks, s.startStone, s.targetStone);
    var n = h.disks;
    var rng = mulberry32(makeSeed(s.seed, s.diskNames));

    var T = cfg.timing;
    var V = cfg.variation;
    var A = cfg.audio;
    var timbre = A.timbres[s.timbre];
    var interval = 60 / s.movesPerMinute;     // seconds between moves
    var events = [];

    // ---- Pitch layout (in scale degrees) ----
    var cycle = V.keyShiftCycle || 4;                              // key shifts wrap after this many degrees
    var stoneOffsets = cfg.stones.melodyDegreeOffset || [0, 1, 2]; // destination stone nudges the note
    var maxStoneOffset = Math.max.apply(null, stoneOffsets);
    var totalDegrees = Math.round(s.pitchSpanOctaves * 5);
    // Space left for the disk-size mapping after reserving room for shifts:
    var maxBase = Math.max(0, totalDegrees - cycle - maxStoneOffset);
    var lowestDegree = 5 * s.lowestOctaveShift;
    var padMinHold = A.pad.minHoldMoves || 4;
    var padBaseDegree = lowestDegree + 5; // pad sits one octave above the lowest note

    // ---- Pad bookkeeping (follows the stone holding most disks) ----
    var padSegments = [];
    var padStone = h.start;
    var padLastChange = -padMinHold;
    padSegments.push({ stone: padStone, time: 0.3, shift: 0 });

    var lastMoveTime = 0;

    for (var i = 0; i < h.moves.length; i++) {
      var m = h.moves[i];

      // Always draw the same four random numbers per move, in the same
      // order, so changing the variation mode never changes the timing.
      var r1 = rng(), r2 = rng(), r3 = rng(), r4 = rng();

      var nominal = T.startDelaySec + i * interval;
      m.time = nominal; // the pond uses this to animate in sync
      var jitter = (r1 * 2 - 1) * (T.humanizeMs / 1000) * s.humanize;
      var time = Math.max(0.02, nominal + jitter);
      lastMoveTime = nominal;

      // Disk -> rank (0 = smallest). "rotate" mode shifts the mapping
      // as the recursion moves through its branches.
      var rank = m.disk - 1;
      if (s.variation === "rotate") {
        rank = (rank + V.rotatePerDepth * m.branch) % n;
      }

      // Bigger disk = lower note. Smallest = top of the range.
      var frac = (n === 1) ? 0.5 : 1 - rank / (n - 1);
      var base = Math.round(frac * maxBase);

      // Harmony: key shifts by scale degrees, always in key.
      var keyShift = (s.keyShiftPerDepth * m.branch) % cycle;

      var degree = lowestDegree + base + keyShift + (stoneOffsets[m.to] || 0);
      var freq = degreeToFreq(scaleKey, s.rootMidi, degree);

      // Loudness: small disks move often, so they are a little softer.
      var vel = 0.55 + 0.35 * (n === 1 ? 1 : (m.disk - 1) / (n - 1));
      vel *= 1 + (r2 * 2 - 1) * T.humanizeVelocity * s.humanize;
      vel = clamp(vel, 0.15, 1);

      var pan = cfg.stones.pan[m.to];
      var dur = A.drop.minDurationSec + 1.5 * (n === 1 ? 1 : (m.disk - 1) / (n - 1));

      // The main water-drop note.
      events.push({
        time: time, duration: dur, instrument: "drop", freq: freq,
        pan: pan, velocity: vel, disk: m.disk, moveIndex: i
      });

      // The largest disk: one deep, long note (the "exhale").
      if (m.disk === n) {
        events.push({
          time: time, duration: 2, instrument: "bass",
          freq: degreeToFreq(scaleKey, s.rootMidi, degree + 5 * A.bass.octaveShift),
          pan: 0, velocity: 0.9, disk: m.disk, moveIndex: i
        });
      }

      // Variation: seeded ornaments (not on the largest disk).
      if (s.variation === "ornament" && m.disk !== n && r3 < V.ornamentChance) {
        if (r4 < 0.5) {
          // grace note: a quick note just BEFORE the main one
          events.push({
            time: Math.max(0.01, time - V.graceOffsetSec), duration: 0.6,
            instrument: "drop", freq: degreeToFreq(scaleKey, s.rootMidi, degree + 1),
            pan: pan, velocity: vel * V.graceGain, disk: m.disk, moveIndex: i
          });
        } else {
          // soft echo: a quieter note just AFTER, a little higher
          events.push({
            time: time + V.echoDelaySec, duration: 1.0,
            instrument: "drop", freq: degreeToFreq(scaleKey, s.rootMidi, degree + 2),
            pan: pan, velocity: vel * V.echoGain, disk: m.disk, moveIndex: i
          });
        }
      }

      // Pad: follows the stone with the most disks (with a minimum hold
      // so it does not flip back and forth).
      var counts = m.counts;
      var best = 0;
      for (var st = 1; st < 3; st++) if (counts[st] > counts[best]) best = st;
      if (best !== padStone && counts[best] > counts[padStone] && (i - padLastChange) >= padMinHold) {
        padStone = best;
        padLastChange = i;
        padSegments.push({ stone: padStone, time: nominal, shift: keyShift });
      }
    }

    // ---- Timeline end ----
    var endTime = lastMoveTime + T.tailSec;       // end of the ringing tail
    var totalSec = endTime + T.endFadeSec;        // end of the final fade

    // ---- Pad events (one chord per segment) ----
    if (s.pad > 0) {
      for (var p = 0; p < padSegments.length; p++) {
        var seg = padSegments[p];
        var segEnd = (p + 1 < padSegments.length) ? padSegments[p + 1].time : endTime;
        var rootDeg = padBaseDegree + (cfg.stones.padDegreeOffset[seg.stone] || 0) + seg.shift;
        var freqs = [];
        for (var c = 0; c < A.pad.chordDegrees.length; c++) {
          freqs.push(degreeToFreq(scaleKey, s.rootMidi, rootDeg + A.pad.chordDegrees[c]));
        }
        events.push({
          time: seg.time, duration: Math.max(1, segEnd - seg.time), instrument: "pad",
          freq: freqs[0], freqs: freqs, pan: cfg.stones.pan[seg.stone] * 0.5,
          velocity: s.pad, disk: 0, moveIndex: -1
        });
      }
    }

    // ---- Drone: one long quiet low note ----
    if (s.drone > 0) {
      events.push({
        time: 0.2, duration: endTime, instrument: "drone",
        freq: midiToFreq(s.rootMidi - 12 * A.drone.octaveBelowRoot),
        pan: 0, velocity: s.drone, disk: 0, moveIndex: -1
      });
    }

    // ---- Ambience: soft noise bed for the whole piece ----
    if (s.ambience > 0) {
      events.push({
        time: 0, duration: endTime, instrument: "ambience", freq: 0,
        pan: 0, velocity: s.ambience, disk: 0, moveIndex: -1
      });
    }

    // Sort by time so the lookahead scheduler can walk the list in order.
    events.sort(function (a, b) { return a.time - b.time; });

    var names = [];
    for (var k = 1; k <= n; k++) names.push(diskName(s, k, n));

    return {
      settings: s,
      resolvedScale: scaleKey,   // "auto" turned into a real scale (save THIS when sharing)
      timbre: timbre,
      moves: h.moves,
      totalMoves: h.total,
      valid: h.valid,
      startStone: h.start,
      targetStone: h.target,
      diskCount: n,
      diskNames: names,
      intervalSec: interval,
      events: events,
      endTime: endTime,          // last ringing note ends here
      totalSec: totalSec         // whole piece, including the fade
    };
  }

  P.score = {
    normalize: normalize,
    build: build,
    diskName: diskName
  };

})();