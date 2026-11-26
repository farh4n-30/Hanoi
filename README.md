# Pukur

*Pukur* is Bangla for "pond". It is a small, quiet web toy: a moonlit pond with three stones, where glowing rings of light hop from stone to stone. Every hop is a note and a ripple. The rings follow the rules of the **Tower of Hanoi**, and the music is generated live from that recursive process.

> A lullaby that takes 585 billion years to finish.

(The number in the app is computed in code from 2^64 − 1 seconds, not typed in.)

---

## The idea

The legend goes that monks are moving 64 golden disks between three stones, and when they finish, the world ends. (It is a 19th-century story attached to the puzzle, not real history.) Tonight, you can hear a small part of it.

The Tower of Hanoi is a classic recursive function:

```
hanoi(n, from, to, via):
    hanoi(n - 1, from, via, to)
    move disk n from → to
    hanoi(n - 1, via, to, from)
```

### Why Hanoi is musical

- **Self-similar rhythm.** Disk *k* moves every 2^k moves. The smallest disk gives a steady pulse, and each larger disk gives a slower, deeper layer. No randomness is needed for this.
- **One deep note.** The largest disk moves exactly once, at the exact middle move (move 2^(n−1)). The whole piece is a long exhale around that one note.
- **Length from maths.** The total number of moves is 2^n − 1, so the piece length is set by the number of disks and the tempo.

---

## How the recursion becomes music

Everything is synthesized in your browser with the Web Audio API. There are no audio files, no libraries, and no network use after the page has loaded.

| Recursion | Music |
|---|---|
| Disk size | Register (bigger disk = deeper note) |
| Destination stone | Scale degree inside that register |
| Stone position | Stereo pan (A left, B centre, C right) |
| Each move | One soft water-drop-like tone and one ripple |
| Largest disk's single move | Deep bass note with a long decay |
| Recursion depth | Key shifts by scale *degrees* (so it stays in key) |
| Stone holding the most disks | Ambient pad follows it |
| Stretch before the midpoint | A very quiet low drone slowly swells |

**Scales** are pentatonic and *raga-inspired* (Bhoopali-style, Durga-style, Malkauns-style). They are chosen so notes do not clash. This is an inspiration, not a claim of ritual or traditional authenticity.

**Variation modes** change how the recursion maps to music, never the order of moves:

- **Classic**: no variation.
- **Rotate by depth**: the disk-to-degree mapping rotates with recursion depth.
- **Seeded ornaments**: soft echo or grace notes.

**Determinism.** One seeded random generator is used everywhere (no `Math.random`). The same settings and seed always give the same piece, live and exported.

---

## Mapping to the challenge deliverables

| # | Deliverable | Where it lives |
|---|---|---|
| 1 | Configurable recursive algorithm | `hanoi()` in `js/core.js` (disks, start and target stone) |
| 2 | Interactive simulation / visualization | Canvas pond in `js/pond.js`, step mode, call-stack readout, move counter |
| 3 | Procedural music driven by recursion | Score in `js/core.js`, synthesis in `js/audio.js` |
| 4 | UI with parameter controls and playback | Play / pause / stop / step, presets, Explore panel (`index.html`, `js/app.js`) |
| 5 | Audio export | 44.1 kHz 16-bit stereo WAV via `OfflineAudioContext`, using the same render function as live playback |
| 6 | Relaxing, accessible experience | Slow tempo, soft timbre, limiter, no flashing, sleep timer, keyboard control, ARIA, reduced-motion support |

### Against the judging criteria

- **Relaxation and UX (35%)**: no autoplay, a single big Begin and Play button, soft sounds with slow attacks, a gentle low-pass filter, a limiter, a sleep timer with a long fade-out, and no sudden or loud sounds.
- **Musical quality (25%)**: pentatonic scales, procedural reverb, soft feedback delay, humanized timing, and recursion-driven harmony and structure.
- **Creative use of recursion (15%)**: the Tower of Hanoi (not a fractal tree), where the recursion tree *is* the rhythm and the structure of the piece.
- **Visual design (10%)**: a night pond with a moon, lily-pad stones, rings of light, and ripples, using a soft palette and no flashing.
- **Interaction and usability (10%)**: simple mode first, an Explore panel for details, large tap targets, and keyboard shortcuts.
- **Technical execution (5%)**: static site, vanilla JavaScript, a lookahead audio scheduler, deterministic output, and built-in self-checks.

---

## Using the app

**Simple mode:** press **Begin**, then **Play**. Pick a preset if you like.

**Presets**

- **Calm Pond**: the default (8 disks, about 45 moves per minute, about 5.5 minutes).
- **Moonlit Night**: sparse, very slow, sleep-friendly.
- **Deep Water**: low and layered.
- **Surprise me**: a new seed.

**Explore panel:** how many disks (1 to 10), slowness, scale, root note, reverb amount, ambience volume, seed, disk names, and variation mode.

**Disk names.** You can name the disks. The largest might be a grandparent, the smallest "me". The names appear on the rings and also feed the seed.

**Gift this.** This makes a link that contains your settings and names (in the part of the URL after `#`). Whoever opens it hears the same piece. Nothing is uploaded anywhere.

**Sleep timer.** Gently fades the sound out after the time you choose.

**Export.** Renders the whole piece to a WAV file and downloads it, with a progress indicator. Very long pieces are large (a 20-minute stereo render is hundreds of megabytes of memory), so the app warns above a safe length.

**Keyboard**

| Key | Action |
|---|---|
| Space | Play / pause |
| Left / Right arrow | Step backward / forward |

A status line announces moves to screen readers (throttled so it does not spam).

---

## Run it locally

No install and no build step are needed.

1. Download or clone this folder.
2. Double-click `index.html`. It opens in your browser.
3. Press Begin, then Play.

The scripts are classic `<script>` tags (not ES modules) and nothing uses `fetch()`, so this works straight from a file.

## Tuning by ear

Every adjustable number lives in **`js/config.js`**, each with a comment explaining what raising or lowering it does. Examples of the kind of names to look for: `MASTER_GAIN`, `PAD_LEVEL`, `LOWPASS_HZ`, `REVERB_SECONDS`, `HUMANIZE_MS`. The presets are also defined there. If something sounds too harsh, too busy, or too flat, find the matching constant in that file and change it.

## Deploy to GitHub Pages

1. Create a free account at <https://github.com> if you do not have one.
2. Click **New repository**. Name it `pukur`. Set it to **Public**. Click **Create repository**.
3. Click **uploading an existing file**. Drag in `index.html`, `styles.css`, `README.md`, and the `js` folder (with its four files). Click **Commit changes**.
4. Go to **Settings → Pages**.
5. Under **Build and deployment**, set **Source** to *Deploy from a branch*. Choose branch `main` and folder `/ (root)`. Click **Save**.
6. Wait one to two minutes, then refresh the Pages screen. Your link will look like `https://YOUR-USERNAME.github.io/pukur/`.
7. Open the link on your phone and test it.

---

## File structure

```
pukur/
  index.html      Landing, canvas, controls, Explore panel, How it works dialog
  styles.css      Theme, layout, focus styles, reduced-motion rules
  README.md       This file
  js/
    config.js     Every tunable constant, scale tables, presets
    core.js       RNG, scales, recursive hanoi, score, self-checks
    audio.js      Synth voices, effects chain, scheduler, WAV export
    pond.js       Canvas drawing and call-stack readout
    app.js        State, UI wiring, keyboard, share link, sleep timer
```

---

## Honest limitations

- **Not tested everywhere.** Audio behaviour depends on the browser and device. The least certain areas are iPhone/Safari audio (silent mode can mute web audio), and `OfflineAudioContext` differences on older Safari. If you hear nothing on iPhone, turn off silent mode.
- **Weak phones.** Reverb length and frame rate are capped and configurable, but very old devices may still struggle with long reverbs or large exports.
- **Export size.** WAV files are uncompressed. Long pieces make large files, so the app limits and warns about export length.
- **Needs the page loaded first.** The app is a single small static site that needs no network after it has loaded. There is no service worker, so it does not work offline from a cold start.
- **Raga-inspired, not raga.** The scales borrow the shape of a few pentatonic ragas. The app does not follow raga rules (ascent/descent, ornaments, time-of-day tradition) and makes no claim of authenticity.
- **Slow by design.** Large towers (many disks) take a very long time to finish. The 64-disk figure is computed for the story, not played.
- **Audio is subjective.** Defaults are chosen by ear and may not suit everyone. Change them in `js/config.js`.

## Credits

- Tower of Hanoi: puzzle introduced by Édouard Lucas in 1883, with the "monks and golden disks" legend attached to it.
- Scales: inspired by Indian classical pentatonic ragas (Bhoopali, Durga, Malkauns).
- Random numbers: the small public-domain `mulberry32` generator.
- Sound: synthesized live with the browser's Web Audio API. No samples, libraries, or copyrighted tunes are used.
- Built for a developers' community challenge: "Can you turn a recursive function into a relaxing musical experience?"
