/* =====================================================================
   js/app.js  --  PUKUR : bootstrap, state, UI wiring
   ---------------------------------------------------------------------
   Load this file LAST in index.html (after config, core, audio, pond).
   It does not make sound or draw by itself: it connects the buttons and
   sliders to Pukur.score (the music), Pukur.audio (the sound) and
   Pukur.Pond (the picture).

   Parts:
     1. Helpers
     2. State
     3. Gift link (encode / decode)
     4. Pond helpers + preview
     5. Controls (build, read, sync)
     6. Playing, stepping, stopping
     7. Sleep timer
     8. Story, landing, Begin
     9. Export
    10. Keyboard
    11. Self-checks
    12. Start-up
   ===================================================================== */
(function () {
  "use strict";

  var P = window.Pukur;
  var cfg = P.config;
  var audio = P.audio;
  var Pond = P.Pond;

  /* ===================================================================
     1. HELPERS
     =================================================================== */
  function $(id) { return document.getElementById(id); }

  function clamp(v, lo, hi) {
    v = Number(v);
    if (isNaN(v)) v = lo;
    return Math.min(hi, Math.max(lo, v));
  }

  var STONES = ["A", "B", "C"];
  var NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  // 57 -> "A3"
  function midiLabel(m) {
    return NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  // Remove all children of an element.
  function clearEl(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function addOption(select, value, text) {
    var o = document.createElement("option");
    o.value = String(value);
    o.textContent = text;
    select.appendChild(o);
  }

  /* ===================================================================
     2. STATE
     =================================================================== */
  var settings = null;          // the current settings object (what the controls show)
  var activePreset = "calmPond";
  var previewScore = null;      // score for the current controls (used by the pond + stepping)
  var shownScore = null;        // score the pond is currently showing
  var previewTimer = 0;
  var started = false;          // true after the Begin tap
  var lastAnnounce = 0;
  var sleepMinutes = 0;
  var sleepTimerId = 0;
  var exporting = false;

  // Settings for a preset = defaults + preset. The user's own names and
  // "keep going" choice survive a preset change.
  function fromPreset(key) {
    var pr = cfg.presets[key];
    var s = Object.assign({}, cfg.defaults, pr ? pr.settings : {});
    s.diskNames = settings ? settings.diskNames.slice() : cfg.defaults.diskNames.slice();
    s.keepGoing = settings ? !!settings.keepGoing : !!cfg.defaults.keepGoing;
    return s;
  }

  /* ===================================================================
     3. GIFT LINK
     Settings -> short keys -> JSON -> base64 (URL-safe) -> location.hash
     =================================================================== */
  var GIFT_KEYS = {
    d: "disks", m: "movesPerMinute", c: "scale", r: "rootMidi",
    w: "pitchSpanOctaves", o: "lowestOctaveShift", k: "keyShiftPerDepth",
    v: "variation", h: "humanize", x: "reverb", a: "ambience",
    p: "pad", u: "drone", t: "timbre", e: "seed",
    s: "startStone", g: "targetStone", n: "diskNames"
  };

  function toBase64Url(text) {
    var b = btoa(unescape(encodeURIComponent(text)));   // unicode-safe (Bangla names work)
    return b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64Url(code) {
    var b = code.replace(/-/g, "+").replace(/_/g, "/");
    while (b.length % 4) b += "=";
    return decodeURIComponent(escape(atob(b)));
  }

  function encodeGift() {
    var score = P.score.build(settings);      // normalized settings, "auto" resolved
    var s = score.settings;
    var obj = {};
    for (var k in GIFT_KEYS) {
      obj[k] = s[GIFT_KEYS[k]];
    }
    obj.c = score.resolvedScale;              // save the REAL scale, not "auto"
    var names = (s.diskNames || []).map(function (x) { return String(x || "").trim(); });
    while (names.length && !names[names.length - 1]) names.pop();
    obj.n = names;
    obj.q = s.keepGoing ? 1 : 0;
    return toBase64Url(JSON.stringify(obj));
  }

  // Returns a settings object, or null if the code is not valid.
  function decodeGift(code) {
    try {
      var obj = JSON.parse(fromBase64Url(code));
      if (!obj || typeof obj !== "object") return null;
      var s = Object.assign({}, cfg.defaults);
      for (var k in GIFT_KEYS) {
        if (obj[k] !== undefined) s[GIFT_KEYS[k]] = obj[k];
      }
      if (Array.isArray(s.diskNames)) {
        s.diskNames = s.diskNames.slice(0, cfg.limits.maxDisks).map(function (x) {
          return String(x || "").slice(0, 40);
        });
      } else {
        s.diskNames = [];
      }
      s.keepGoing = obj.q === 1;
      return P.score.normalize(s);            // clamps everything into a safe range
    } catch (e) {
      return null;
    }
  }

  function makeGiftUrl() {
    var base = location.href.split("#")[0];
    return base + "#g=" + encodeGift();
  }

  /* ===================================================================
     4. POND HELPERS + PREVIEW
     =================================================================== */
  function announce(text, force) {
    var el = $("status");
    if (!el) return;
    var now = Date.now();
    if (!force && now - lastAnnounce < 4000) return;   // throttled: no spam
    lastAnnounce = now;
    el.textContent = text;
  }

  function loadPond(score) {
    shownScore = score;
    Pond.load({
      moves: score.moves,
      landTimes: score.moves.map(function (m) { return m.time; }),
      diskCount: score.diskCount,
      names: score.diskNames,
      startStone: score.startStone,
      targetStone: score.targetStone
    });
  }

  function updateInfo(score) {
    var el = $("info");
    if (!el) return;
    var minutes = Math.round(score.totalSec / 6) / 10;   // one decimal
    el.textContent = score.totalMoves + " moves, about " + minutes + " min";
  }

  // Builds a score from the controls. If nothing is playing, also shows
  // it on the pond so the picture matches the controls.
  function refreshPreview() {
    clearTimeout(previewTimer);
    previewTimer = 0;
    previewScore = P.score.build(settings);
    updateInfo(previewScore);
    if (audio.getState() === "idle") loadPond(previewScore);
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreview, 150);
  }

  function onLand(move, index) {
    var sc = shownScore;
    if (!sc) return;
    var name = sc.diskNames[move.disk - 1];
    announce("Move " + (index + 1) + " of " + sc.totalMoves + ": disk " + move.disk +
      (name ? " (" + name + ")" : "") + " from stone " + STONES[move.from] +
      " to stone " + STONES[move.to]);
  }

  /* ===================================================================
     5. CONTROLS
     =================================================================== */
  function buildSelects() {
    var sc = $("scale");
    if (sc) {
      clearEl(sc);
      addOption(sc, "auto", "Auto (by time of day)");
      for (var key in cfg.scales) addOption(sc, key, cfg.scales[key].label);
    }
    var root = $("root");
    if (root) {
      clearEl(root);
      for (var m = cfg.limits.minRootMidi; m <= cfg.limits.maxRootMidi; m++) {
        addOption(root, m, midiLabel(m));
      }
    }
    var vr = $("variation");
    if (vr) {
      clearEl(vr);
      addOption(vr, "classic", "Classic");
      addOption(vr, "rotate", "Rotate by depth");
      addOption(vr, "ornament", "Soft ornaments");
    }
    var sl = $("sleepSelect");
    if (sl) {
      clearEl(sl);
      addOption(sl, 0, "Sleep timer: off");
      cfg.sleepTimer.optionsMinutes.forEach(function (mn) {
        addOption(sl, mn, "Fade out after " + mn + " min");
      });
    }
  }

  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text;
  }

  function updateLabels() {
    setText("disksVal", settings.disks);
    setText("tempoVal", Math.round(settings.movesPerMinute) + " moves per minute");
    setText("reverbVal", Math.round(settings.reverb * 100) + "%");
    setText("ambienceVal", Math.round(settings.ambience * 100) + "%");
  }

  function setValue(id, value) {
    var el = $(id);
    if (el) el.value = String(value);
  }

  // Controls <- settings
  function syncControls() {
    var L = cfg.limits;
    setValue("disks", settings.disks);
    // Slowness slider: 0 = fastest, 100 = slowest (the opposite of moves/min).
    var span = L.maxMovesPerMinute - L.minMovesPerMinute;
    setValue("slowness", Math.round((L.maxMovesPerMinute - settings.movesPerMinute) / span * 100));
    setValue("scale", settings.scale);
    setValue("root", settings.rootMidi);
    setValue("reverb", Math.round(settings.reverb * 100));
    setValue("ambience", Math.round(settings.ambience * 100));
    setValue("seed", settings.seed);
    setValue("variation", settings.variation);
    setValue("names", (settings.diskNames || []).join(", "));
    var kg = $("keepGoing");
    if (kg) kg.checked = !!settings.keepGoing;
    updateLabels();
    highlightPreset();
  }

  // Settings <- controls
  function readControls() {
    var L = cfg.limits;
    var el;
    if ((el = $("disks"))) settings.disks = clamp(parseInt(el.value, 10), L.minDisks, L.maxDisks);
    if ((el = $("slowness"))) {
      var span = L.maxMovesPerMinute - L.minMovesPerMinute;
      settings.movesPerMinute = Math.round(L.maxMovesPerMinute - clamp(el.value, 0, 100) / 100 * span);
    }
    if ((el = $("scale")) && el.value) settings.scale = el.value;
    if ((el = $("root")) && el.value) settings.rootMidi = parseInt(el.value, 10);
    if ((el = $("reverb"))) settings.reverb = clamp(el.value, 0, 100) / 100;
    if ((el = $("ambience"))) settings.ambience = clamp(el.value, 0, 100) / 100;
    if ((el = $("seed"))) settings.seed = Math.floor(Number(el.value) || 0);
    if ((el = $("variation")) && el.value) settings.variation = el.value;
    if ((el = $("names"))) {
      settings.diskNames = el.value.split(",").map(function (x) { return x.trim().slice(0, 40); })
        .slice(0, cfg.limits.maxDisks);
    }
    if ((el = $("keepGoing"))) settings.keepGoing = !!el.checked;
    updateLabels();
  }

  function highlightPreset() {
    var box = $("presetButtons");
    if (!box) return;
    var btns = box.querySelectorAll("button[data-preset]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute("aria-pressed", btns[i].getAttribute("data-preset") === activePreset ? "true" : "false");
    }
  }

  function onControlChanged() {
    readControls();
    activePreset = null;
    highlightPreset();
    schedulePreview();
    if (audio.getState() !== "idle") {
      var rb = $("regenBtn");
      if (rb) rb.classList.add("needs-restart");
      announce("Settings changed. Press Restart to hear them.", true);
    }
  }

  function buildPresetButtons() {
    var box = $("presetButtons");
    if (!box) return;
    clearEl(box);
    Object.keys(cfg.presets).forEach(function (key) {
      var pr = cfg.presets[key];
      var b = document.createElement("button");
      b.type = "button";
      b.className = "preset";
      b.setAttribute("data-preset", key);
      b.setAttribute("aria-pressed", "false");
      b.textContent = pr.label;
      b.title = pr.description || "";
      b.addEventListener("click", function () { choosePreset(key); });
      box.appendChild(b);
    });
  }

  function choosePreset(key) {
    settings = fromPreset(key);
    activePreset = key;
    syncControls();
    refreshPreview();
    if (started) startPlay();       // one tap = hear it
  }

  function surprise() {
    settings.seed = Date.now() % 1000000;    // no Math.random anywhere
    syncControls();
    refreshPreview();
    if (started) startPlay();
  }

  function wireControls() {
    ["disks", "slowness", "reverb", "ambience", "seed", "names"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("input", onControlChanged);
    });
    ["scale", "root", "variation", "keepGoing"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("change", onControlChanged);
    });

    var vol = $("volume");
    if (vol) {
      vol.value = Math.round(audio.getVolume() * 100);
      vol.addEventListener("input", function () { audio.setVolume(clamp(vol.value, 0, 100) / 100); });
    }

    var toggle = $("exploreToggle"), panel = $("explorePanel");
    if (toggle && panel) {
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      toggle.addEventListener("click", function () {
        var open = panel.hidden;
        panel.hidden = !open;
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }

    var sl = $("sleepSelect");
    if (sl) {
      sl.addEventListener("change", function () {
        sleepMinutes = parseInt(sl.value, 10) || 0;
        if (audio.getState() === "idle") {
          clearSleep();
          if (sleepMinutes) announce("Sleep timer will start when you press Play.", true);
        } else if (sleepMinutes) {
          armSleep();
        } else {
          clearSleep();
          audio.cancelFade();
          announce("Sleep timer off.", true);
        }
      });
    }

    var b;
    if ((b = $("playBtn"))) b.addEventListener("click", togglePlay);
    if ((b = $("stopBtn"))) b.addEventListener("click", stopAll);
    if ((b = $("regenBtn"))) b.addEventListener("click", function () { audio.unlock(); startPlay(); });
    if ((b = $("surpriseBtn"))) b.addEventListener("click", function () { audio.unlock(); surprise(); });
    if ((b = $("stepBtn"))) b.addEventListener("click", function () { step(1); });
    if ((b = $("stepBackBtn"))) b.addEventListener("click", function () { step(-1); });
    if ((b = $("exportBtn"))) b.addEventListener("click", doExport);
    if ((b = $("giftBtn"))) b.addEventListener("click", doGift);

    // "How it works" dialog
    var how = $("howDialog");
    if ((b = $("howLink")) && how) {
      b.addEventListener("click", function (e) {
        e.preventDefault();
        if (typeof how.showModal === "function") how.showModal();
        else how.setAttribute("open", "");
      });
    }
    if ((b = $("howClose")) && how) {
      b.addEventListener("click", function () {
        if (typeof how.close === "function") how.close();
        else how.removeAttribute("open");
      });
    }
  }

  /* ===================================================================
     6. PLAYING, STEPPING, STOPPING
     =================================================================== */
  function updatePlayButton(state) {
    var b = $("playBtn");
    if (!b) return;
    var label = state === "playing" ? "Pause" : (state === "paused" ? "Resume" : "Play");
    b.textContent = label;
    b.setAttribute("aria-label", label);
    b.setAttribute("data-state", state);
  }

  // Start (or restart) the piece from the beginning with the current settings.
  function startPlay() {
    audio.unlock();
    clearTimeout(previewTimer);
    previewTimer = 0;
    var score = P.score.build(settings);
    previewScore = score;
    updateInfo(score);
    Pond.followClock();
    audio.play(score);                 // emits "tower" -> loadPond
    var rb = $("regenBtn");
    if (rb) rb.classList.remove("needs-restart");
    armSleep();
  }

  function togglePlay() {
    var st = audio.getState();
    if (st === "idle") { startPlay(); }
    else if (st === "playing") { audio.pause(); }
    else { audio.resume(); }
  }

  function stopAll() {
    audio.stop();
    Pond.reset();
    clearSleep();
    announce("Stopped.", true);
  }

  // Step mode: one move at a time, only while nothing is playing.
  function step(delta) {
    if (audio.getState() !== "idle") {
      announce("Press Stop first, then step one move at a time.", true);
      return;
    }
    audio.unlock();
    if (previewTimer || !previewScore) refreshPreview();
    var before = Pond.getStatus().moveNumber;
    Pond.stepBy(delta);
    var st = Pond.getStatus();
    announce(st.text, true);
    if (delta > 0 && st.moveNumber !== before) {
      try { audio.stepSound(previewScore, st.moveNumber - 1); }
      catch (e) { if (window.console) console.warn(e); }
    }
  }

  function wireAudioEvents() {
    audio.on("state", function (s) {
      updatePlayButton(s);
      if (s === "idle") { Pond.reset(); clearSleep(); }
      if (s === "playing") announce("Playing.", true);
      if (s === "paused") announce("Paused.", true);
    });
    audio.on("tower", function (score) {
      previewScore = score;
      loadPond(score);
      updateInfo(score);
      if (score.settings.seed !== settings.seed) {
        announce("Next tower, seed " + score.settings.seed + ".", true);
      }
    });
    audio.on("end", function () { announce("The tower is finished. Rest well.", true); });
    audio.on("sleep", function () {
      sleepMinutes = 0;
      setValue("sleepSelect", 0);
      announce("Sleep timer finished. Goodnight.", true);
    });
  }

  /* ===================================================================
     7. SLEEP TIMER
     Fades out over cfg.sleepTimer.fadeOutSec, finishing at the chosen time.
     =================================================================== */
  function clearSleep() {
    clearTimeout(sleepTimerId);
    sleepTimerId = 0;
  }

  function armSleep() {
    clearSleep();
    if (!sleepMinutes) return;
    var fade = cfg.sleepTimer.fadeOutSec;
    var ms = Math.max(1, sleepMinutes * 60 - fade) * 1000;
    sleepTimerId = setTimeout(function () {
      sleepTimerId = 0;
      audio.fadeOutAndStop(fade);
      announce("Sleep timer: fading out.", true);
    }, ms);
    announce("Sleep timer set for " + sleepMinutes + " minutes.", true);
  }

  /* ===================================================================
     8. STORY, LANDING, BEGIN
     The story only fades text in. It never blocks sound or buttons.
     =================================================================== */
  function runStory() {
    var box = $("story");
    if (!box) return;
    clearEl(box);
    box.hidden = false;
    box.style.opacity = "1";
    var reduced = prefersReducedMotion();
    var lines = cfg.text.storyLines;
    var gap = cfg.text.storyLineDelayMs;

    lines.forEach(function (text, i) {
      var p = document.createElement("p");
      p.className = "story-line";
      p.textContent = text;
      p.style.opacity = reduced ? "1" : "0";
      p.style.transition = reduced ? "none" : "opacity 1.8s ease";
      box.appendChild(p);
      if (!reduced) {
        setTimeout(function () { p.style.opacity = "1"; }, 700 + i * gap);
      }
    });

    // Let the lines rest for a while, then fade the whole story away.
    var total = 700 + lines.length * gap + 9000;
    setTimeout(function () {
      if (!reduced) {
        box.style.transition = "opacity 2.5s ease";
        box.style.opacity = "0";
        setTimeout(function () { box.hidden = true; }, 2700);
      } else {
        box.hidden = true;
      }
    }, total);
  }

  function begin() {
    if (started) return;
    started = true;
    audio.unlock();                    // must happen inside the tap (iOS Safari)
    document.body.classList.add("is-started");
    var landing = $("landing"), app = $("app");
    if (landing) landing.hidden = true;
    if (app) app.hidden = false;
    startPlay();                       // first sound right away
    runStory();
  }

  function setupLanding() {
    var years = P.hanoi.formatYears(P.hanoi.legendYears());
    setText("tagline", cfg.text.taglineTemplate.replace("{years}", years));
    setText("title", cfg.text.title);
    var app = $("app");
    if (app) app.hidden = true;
    var story = $("story");
    if (story) story.hidden = true;
    var b = $("beginBtn");
    if (b) b.addEventListener("click", begin);
  }

  /* ===================================================================
     9. EXPORT + GIFT
     =================================================================== */
  function setExportMsg(text) { setText("exportMsg", text); }

  function setExportBusy(busy) {
    exporting = busy;
    var b = $("exportBtn");
    if (b) { b.disabled = busy; b.setAttribute("aria-busy", busy ? "true" : "false"); }
    var pr = $("exportProgress");
    if (pr) pr.hidden = !busy;
  }

  function doExport() {
    if (exporting) return;
    var score = P.score.build(settings);     // same settings + seed = same piece as live
    var info = audio.exportInfo(score);
    if (info.tooLong) {
      setExportMsg("This piece is " + Math.round(info.minutes) + " minutes long. Export is limited to " +
        cfg.export.maxMinutes + " minutes to protect weak devices. Use fewer disks or a faster tempo.");
      return;
    }
    var mb = score.totalSec * cfg.export.sampleRate * 4 / 1048576;
    if (info.warn) {
      var ok = window.confirm("This piece is about " + Math.round(info.minutes) +
        " minutes. The file will be about " + Math.round(mb) + " MB and may take a while. Continue?");
      if (!ok) return;
    }
    setExportBusy(true);
    setExportMsg("Starting...");
    var pr = $("exportProgress");
    if (pr) { pr.max = 1; pr.value = 0; }
    audio.exportWav(score, {
      onProgress: function (f, label) {
        if (pr) pr.value = f;
        setExportMsg(label + " " + Math.round(f * 100) + "%");
      }
    }).then(function (res) {
      audio.downloadBlob(res.blob, res.fileName);
      setExportMsg("Saved " + res.fileName + " (" + (res.blob.size / 1048576).toFixed(1) + " MB).");
      setExportBusy(false);
    }).catch(function (err) {
      setExportMsg("Export failed: " + (err && err.message ? err.message : "unknown error"));
      setExportBusy(false);
    });
  }

  function doGift() {
    var url;
    try { url = makeGiftUrl(); }
    catch (e) { announce("Could not make the gift link.", true); return; }
    var box = $("giftUrl");
    if (box) { box.value = url; try { box.focus(); box.select(); } catch (e2) { /* ignore */ } }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(
        function () { announce("Gift link copied. Send it to someone.", true); },
        function () { announce("Gift link is in the box. Copy it from there.", true); }
      );
    } else {
      announce("Gift link is in the box. Copy it from there.", true);
    }
  }

  /* ===================================================================
     10. KEYBOARD
     Space = play / pause.  Right arrow = step forward.  Left = step back.
     Ignored while typing or when a control has focus.
     =================================================================== */
  function wireKeyboard() {
    document.addEventListener("keydown", function (e) {
      if (!started) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var tag = e.target && e.target.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON") return;
      if (e.key === " " || e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        step(-1);
      }
    });
  }

  /* ===================================================================
     11. SELF-CHECKS (printed in the browser console on load)
     =================================================================== */
  function selfChecks() {
    if (!window.console || !console.assert) return;
    var n, i;

    // 1. Move count = 2^n - 1, and the rules were kept (valid flag).
    var countsOk = true, validOk = true;
    for (n = 1; n <= 10; n++) {
      var h = P.hanoi.generate(n, 0, 2);
      if (h.total !== Math.pow(2, n) - 1) countsOk = false;
      if (!h.valid) validOk = false;
    }
    console.assert(countsOk, "Pukur check: move count is not 2^n - 1");
    console.assert(validOk, "Pukur check: a Hanoi run broke the rules");

    // 2. The largest disk moves once, at the exact middle move.
    var midOk = true;
    for (n = 1; n <= 10; n++) {
      var g = P.hanoi.generate(n, 0, 2);
      var hits = [];
      for (i = 0; i < g.moves.length; i++) if (g.moves[i].disk === n) hits.push(i);
      if (hits.length !== 1 || hits[0] !== Math.pow(2, n - 1) - 1) midOk = false;
    }
    console.assert(midOk, "Pukur check: the largest disk did not move once at the middle");

    // 3. Same seed = identical events (scale fixed so the clock cannot change it).
    var base = { disks: 5, scale: "durga", seed: 42, variation: "ornament" };
    var a = JSON.stringify(P.score.build(base).events);
    var b = JSON.stringify(P.score.build(base).events);
    console.assert(a === b, "Pukur check: same seed gave different music");
  }

  /* ===================================================================
     12. START-UP
     =================================================================== */
  function init() {
    // pond.js reads Pukur.Config.visual; config.js calls it Pukur.config.visuals.
    // This line connects the two so your visual tuning in config.js is used.
    P.Config = P.Config || {};
    P.Config.visual = cfg.visuals;

    var canvas = $("pond");
    if (!canvas) {
      if (window.console) console.error("Pukur: no <canvas id=\"pond\"> found.");
      return;
    }
    if (!canvas.hasAttribute("tabindex")) canvas.setAttribute("tabindex", "0");

    Pond.init({
      canvas: canvas,
      stackEl: $("callstack"),
      counterEl: $("counter"),
      // null while idle = the pond keeps its current picture
      getTime: function () { return audio.getState() === "idle" ? null : audio.getTime(); },
      onLand: onLand
    });

    // Settings: a gift link in the address bar wins, otherwise Calm Pond.
    settings = null;
    settings = fromPreset("calmPond");
    var hash = location.hash || "";
    if (hash.indexOf("#g=") === 0) {
      var gift = decodeGift(hash.slice(3));
      if (gift) {
        settings = gift;
        activePreset = null;
        var note = $("giftNote");
        if (note) {
          note.hidden = false;
          note.textContent = "A gift is waiting for you. Press Begin to hear it.";
        }
      }
    }

    buildSelects();
    buildPresetButtons();
    wireControls();
    wireAudioEvents();
    wireKeyboard();
    setupLanding();
    syncControls();
    updatePlayButton("idle");
    refreshPreview();
    selfChecks();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

})();