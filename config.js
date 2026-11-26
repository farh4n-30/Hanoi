/* =====================================================================
   js/config.js  --  PUKUR : every tunable number lives here
   ---------------------------------------------------------------------
   HOW TO USE THIS FILE
   - Each setting has a comment saying what raising or lowering it does.
   - If something sounds wrong, change ONE number, save, refresh the page.
   - This file must be loaded FIRST in index.html (before all other .js).
   ===================================================================== */

// One global "namespace" so all files can share things without modules.
window.Pukur = window.Pukur || {};

Pukur.config = {

  /* -------------------------------------------------------------------
     1. LIMITS  (what the sliders in the Explore panel can reach)
     ------------------------------------------------------------------- */
  limits: {
    minDisks: 1,
    maxDisks: 10,          // 10 disks = 1023 moves. More = very long piece.
    minMovesPerMinute: 15, // lowest tempo (very slow, sleepy)
    maxMovesPerMinute: 90, // highest tempo (still gentle)
    minRootMidi: 45,       // lowest allowed root note (MIDI 45 = A2)
    maxRootMidi: 69        // highest allowed root note (MIDI 69 = A4)
  },

  /* -------------------------------------------------------------------
     2. DEFAULT SETTINGS (used when the app first opens, and as the base
        that every preset below overrides)
     ------------------------------------------------------------------- */
  defaults: {
    disks: 8,              // 8 disks = 255 moves
    movesPerMinute: 45,    // 255 moves / 45 = about 5.7 minutes
    scale: "durga",        // "bhoopali", "durga", "malkauns" or "auto" (time of day)
    rootMidi: 57,          // root note as a MIDI number. 57 = A3. +1 = one semitone higher
    pitchSpanOctaves: 3,   // how far apart the biggest and smallest disk sound. Higher = wider
    lowestOctaveShift: -1, // shifts the whole range. -1 = one octave lower, +1 = higher
    keyShiftPerDepth: 1,   // scale DEGREES the key moves per recursion depth. 0 = no harmony change
    variation: "classic",  // "classic", "rotate" or "ornament"
    humanize: 0.5,         // 0 = robotic timing, 1 = loosest. Scales the ms offsets below
    reverb: 0.55,          // 0 = dry, 1 = very washy (mix amount)
    ambience: 0.25,        // volume of the soft wind/rain noise. 0 = off
    pad: 0.5,              // volume of the slow pad that follows the fullest stone
    drone: 0.35,           // volume of the quiet low drone. 0 = off
    timbre: "soft",        // which entry of "timbres" below to use
    seed: 108,             // same settings + same seed = identical piece
    startStone: 0,         // 0 = A, 1 = B, 2 = C
    targetStone: 2,        // must differ from startStone
    keepGoing: false,      // true = after the end, start next tower with seed+1
    diskNames: []          // e.g. ["Grandma","Dad","Me"]; empty = default names
  },

  /* -------------------------------------------------------------------
     3. SCALES  (semitones above the root note; pentatonic = 5 notes)
        These are "raga-inspired", not authentic ragas.
     ------------------------------------------------------------------- */
  scales: {
    bhoopali: { label: "Bhoopali-style (morning, bright)", steps: [0, 2, 4, 7, 9] },
    durga:    { label: "Durga-style (daytime, open)",      steps: [0, 2, 5, 7, 9] },
    malkauns: { label: "Malkauns-style (night, deep)",     steps: [0, 3, 5, 8, 10] }
  },

  // When scale is "auto": which scale at which hour (0-23, local time).
  timeOfDay: {
    morningFrom: 5,   // from this hour: bhoopali
    daytimeFrom: 11,  // from this hour: durga
    nightFrom: 21     // from this hour until morningFrom: malkauns
  },

  /* -------------------------------------------------------------------
     4. THE THREE STONES
     ------------------------------------------------------------------- */
  stones: {
    names: ["A", "B", "C"],
    pan: [-0.6, 0, 0.6],        // stereo position: -1 = full left, +1 = full right
    padDegreeOffset: [0, 2, 4]  // each stone gives the pad a different chord root (in scale degrees)
  },

  /* -------------------------------------------------------------------
     5. TIMING
     ------------------------------------------------------------------- */
  timing: {
    startDelaySec: 1.2,       // quiet gap before the first note. Raise for a gentler start
    humanizeMs: 30,           // max timing wobble at humanize = 1 (about +/- this many ms)
    humanizeVelocity: 0.15,   // max loudness wobble at humanize = 1 (0.15 = +/-15%)
    tailSec: 20,              // ringing time after the last move before fade
    endFadeSec: 6,            // length of the final fade-out
    keepGoingGapSec: 3        // silence between towers when "keep going" is on
  },

  /* -------------------------------------------------------------------
     6. VARIATION MODES (change the mapping, never the move order)
     ------------------------------------------------------------------- */
  variation: {
    rotatePerDepth: 1,        // "rotate": degrees the disk mapping rotates per depth level
    ornamentChance: 0.22,     // "ornament": chance (0-1) that a move gets an extra note. Higher = busier
    graceOffsetSec: 0.09,     // how long BEFORE the main note a grace note plays
    echoDelaySec: 0.42,       // how long AFTER the main note a soft echo plays
    echoGain: 0.35,           // echo note loudness relative to the main note
    graceGain: 0.5            // grace note loudness relative to the main note
  },

  /* -------------------------------------------------------------------
     7. SOUND DESIGN
     ------------------------------------------------------------------- */
  audio: {
    // ---- Safety (keep these low; nothing should ever be loud) ----
    masterGain: 0.7,          // overall volume before the limiter. Lower = quieter
    masterGainCap: 0.85,      // absolute maximum the volume slider can reach
    rampSec: 0.05,            // gain ramp time to avoid clicks. Raise if you hear clicks
    compressor: {
      threshold: -18,         // dB. Lower = squashes loud parts sooner
      knee: 20,
      ratio: 6,               // higher = harder limiting
      attack: 0.01,
      release: 0.35
    },

    // ---- Lookahead scheduler ----
    lookaheadSec: 2.5,        // how far ahead notes are queued on the audio clock
    tickMs: 150,              // how often the scheduler wakes up. Raise for less CPU

    // ---- Timbres: three candidates, pick one by ear ----
    timbres: {
      soft: {                 // warm and rounded
        partials: [1, 0.30, 0.10],    // strength of harmonic 1, 2, 3 (sine/triangle mix)
        triangleMix: 0.35,            // 0 = pure sine, 1 = all triangle. Higher = brighter
        attackSec: 0.06,              // slow = softer start (allowed range 0.03 - 0.12)
        releaseSec: 2.4,              // how long a note rings out
        lowpassHz: 1800,              // lower = darker/duller, higher = brighter
        lowpassQ: 0.5,
        dropPitchBend: 0.012          // tiny downward pitch slide (the "water drop" feel). 0 = none
      },
      glass: {                // brighter, bell-like
        partials: [1, 0.45, 0.22],
        triangleMix: 0.2,
        attackSec: 0.035,
        releaseSec: 3.2,
        lowpassHz: 3200,
        lowpassQ: 0.7,
        dropPitchBend: 0.02
      },
      warm: {                 // dark and mellow
        partials: [1, 0.18, 0.05],
        triangleMix: 0.5,
        attackSec: 0.11,
        releaseSec: 2.8,
        lowpassHz: 1100,
        lowpassQ: 0.4,
        dropPitchBend: 0.006
      }
    },

    // ---- Drop (the note for every move) ----
    drop: {
      gain: 0.22,             // loudness of each move note. Lower if notes feel too present
      minDurationSec: 1.2     // shortest ring time
    },

    // ---- Bass (the largest disk's single deep move) ----
    bass: {
      gain: 0.45,             // loudness of the deep note. Lower if it feels too heavy
      octaveShift: -1,        // octaves below that disk's normal pitch
      attackSec: 0.35,        // slow swell
      releaseSec: 9,          // very long decay (the "long exhale")
      lowpassHz: 420
    },

    // ---- Pad (slow chord that follows the stone holding most disks) ----
    pad: {
      gain: 0.10,
      attackSec: 2.5,         // how slowly the pad fades in when the stone changes
      releaseSec: 4,
      lowpassHz: 900,
      detuneCents: 6,         // gentle chorus effect between pad voices. 0 = none
      chordDegrees: [0, 2, 4] // pad notes as scale degrees from the stone's pad root
    },

    // ---- Drone (very quiet constant low note) ----
    drone: {
      gain: 0.07,
      octaveBelowRoot: 1,     // how many octaves under the root it sits
      lowpassHz: 300,
      fadeInSec: 6
    },

    // ---- Ambience (filtered noise: wind / soft rain) ----
    ambience: {
      gain: 0.05,
      lowpassHz: 1400,        // lower = more like distant wind, higher = more like rain
      highpassHz: 200,
      lfoHz: 0.07,            // speed of the slow swelling (0.07 = one swell per ~14 s)
      lfoDepth: 0.5,          // how much the volume swells (0 = steady)
      noiseSec: 4             // length of the looped noise buffer
    },

    // ---- Reverb (generated, no audio files) ----
    reverb: {
      lengthSec: 3.2,         // tail length. Longer = bigger room but more CPU on weak phones
      decay: 2.6,             // higher = tail fades faster
      preDelaySec: 0.02,
      wetMax: 0.9             // reverb amount 1.0 on the slider maps to this wet level
    },

    // ---- Delay (soft echo) ----
    delay: {
      timeSec: 0.46,
      feedback: 0.32,         // 0 = single echo, 0.5+ = many repeats (keep below 0.6!)
      mix: 0.18,
      lowpassHz: 1500         // darkens each repeat
    }
  },

  /* -------------------------------------------------------------------
     8. VISUALS
     ------------------------------------------------------------------- */
  visuals: {
    maxPixelRatio: 2,         // caps canvas sharpness. Lower = lighter on weak phones
    maxFps: 30,               // caps animation speed. Lower = lighter on battery
    hopArcHeight: 0.18,       // how high a disk jumps (fraction of canvas height)
    hopFraction: 0.85,        // fraction of a move interval spent hopping (rest is landing)
    rippleSeconds: 3.5,       // how long a ripple lasts
    rippleMaxRadius: 0.16,    // ripple size (fraction of canvas width)
    shimmerAmount: 0.35,      // water sparkle strength. 0 = none
    // Soft colours for disks, from smallest (first) to largest (last). Repeats if more disks.
    diskColors: [
      "#ffd9a0", "#ffb3c1", "#b8c7ff", "#a8f0d8",
      "#f5c6ff", "#ffe08a", "#9fd8ff", "#ffc9a8",
      "#c9ffb8", "#e0d0ff"
    ],
    background: { top: "#060b1a", bottom: "#0d1f2d" },
    moonColor: "#fff3d6",
    stoneColor: "#27483f"
  },

  /* -------------------------------------------------------------------
     9. EXPORT (WAV)
     ------------------------------------------------------------------- */
  export: {
    sampleRate: 44100,        // standard CD quality
    channels: 2,              // stereo
    warnMinutes: 20,          // warn the user above this length
    maxMinutes: 40            // refuse above this length (protects weak devices)
  },

  /* -------------------------------------------------------------------
     10. SLEEP TIMER
     ------------------------------------------------------------------- */
  sleepTimer: {
    optionsMinutes: [10, 20, 30, 60],
    fadeOutSec: 30            // gentle fade at the end of the timer
  },

  /* -------------------------------------------------------------------
     11. THE LEGEND (shown on the landing screen)
         Computed in code: (2^64 - 1) moves at secondsPerMove each.
     ------------------------------------------------------------------- */
  legend: {
    disks: 64,
    secondsPerMove: 1
  },

  /* -------------------------------------------------------------------
     12. TEXT (edit wording here)
         {years} is replaced by the computed number of years.
     ------------------------------------------------------------------- */
  text: {
    title: "Pukur",
    taglineTemplate: "A lullaby that takes {years} to finish.",
    storyLines: [
      "Monks are moving 64 golden disks between three stones.",
      "When they finish, the world ends.",
      "Tonight, you can hear a small part of it."
    ],
    storyLineDelayMs: 2600,   // time between story lines. Raise for a slower reveal
    legendNote: "The legend goes... it is a 19th-century story, not history.",
    defaultDiskNames: ["Me", "Friend", "Sibling", "Parent", "Aunt or Uncle",
                       "Grandparent", "Elder", "Ancestor", "Old Tree", "The River"]
  },

  /* -------------------------------------------------------------------
     13. PRESETS (one tap each). Only list what differs from "defaults".
         Edit these by ear; no other file needs to change.
     ------------------------------------------------------------------- */
  presets: {
    calmPond: {
      label: "Calm Pond",
      description: "Gentle and steady. The default lullaby.",
      settings: {
        disks: 8, movesPerMinute: 45, scale: "durga", rootMidi: 57,
        variation: "classic", reverb: 0.55, ambience: 0.25, pad: 0.5,
        drone: 0.35, timbre: "soft", seed: 108
      }
    },
    moonlitNight: {
      label: "Moonlit Night",
      description: "Sparse and very slow. Made for sleep.",
      settings: {
        disks: 6, movesPerMinute: 22, scale: "malkauns", rootMidi: 52,
        variation: "ornament", reverb: 0.75, ambience: 0.35, pad: 0.6,
        drone: 0.45, humanize: 0.7, timbre: "warm", seed: 2024
      }
    },
    deepWater: {
      label: "Deep Water",
      description: "Low and layered, with deeper harmony shifts.",
      settings: {
        disks: 9, movesPerMinute: 36, scale: "malkauns", rootMidi: 48,
        keyShiftPerDepth: 2, variation: "rotate", reverb: 0.7,
        ambience: 0.3, pad: 0.7, drone: 0.5, timbre: "warm", seed: 7
      }
    }
  }
};