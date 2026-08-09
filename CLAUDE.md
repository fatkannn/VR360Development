# CLAUDE.md — Boga VR 360 Development

Persistent working rules for this project. Read this before making **any**
change. This file is about **how to work here** — architecture patterns, hard
constraints, and pitfalls already paid for the hard way. It should stay
accurate for a long time and rarely needs editing.

For **current status** (what's done, what's in progress, exact next action,
open bugs) see **`CLAUDE_STATE.md`** instead — that file changes often and
should be read alongside this one, not in place of it.

Every rule below exists because of something that actually happened in this
project, not generic best practice. Where useful, the reason is included so a
future change doesn't accidentally re-break what it fixed.

---

## 1. What this project is (one paragraph)

A SCORM 1.2 360° VR training tour (Marzipano-based) for a Pepper Lunch outlet,
viewed through Google Cardboard-style headsets on the learner's own Android or
iOS phone, delivered via a Moodle LMS. It ships as two independent pieces: the
learner-facing tour (`index.html`/`index.js`/`style.css`) and a standalone admin
CMS (`cms.html`/`cms.js`) for editing scene/hotspot content without touching
code. Full architecture history and file map are in `CLAUDE_STATE.md` §3, §8, §9
— don't duplicate that here.

---

## 2. Non-negotiable architecture rules

1. **One Marzipano viewer only. Never reintroduce a second, independent
   viewer for stereo/split-screen.** An earlier version of this project ran
   two full Marzipano viewers (one per eye) with duplicated scenes, hotspots,
   and gaze logic. It worked, but doubled GPU/texture memory and WebGL context
   usage, and was directly responsible for a real black-screen crash on
   Android hardware. The user explicitly asked for this to be undone in favor
   of one real viewer plus a **visual-only** mirror panel (canvas texture copy
   + position-synced "ghost" DOM clones, no independent interaction logic at
   all). Do not walk this back without the user explicitly asking for it
   again, and if they do, remind them of this history before proceeding.

2. **Any control that must be reachable via gaze (no touchscreen access once
   the phone is in a headset) must be a pano-attached Marzipano hotspot,
   never a fixed-position CSS overlay.** The gaze crosshair is always
   screen-center; only the camera moves. A fixed overlay can never be "looked
   at" by turning your head. This is why the in-tour Settings menu is a
   hotspot placed 180° behind each scene's initial view
   (`sceneData.initialViewParameters.yaw + Math.PI` — see `settingsYaw` in
   `index.js`), not a corner button. Follow this pattern for any new
   gaze-only control.

3. **The CMS (`cms.html`/`cms.js`) and the tour (`index.js`) are
   architecturally independent — keep them that way.** They share only
   `data.js`'s schema as a contract. Don't introduce direct code dependencies
   between them; a change to one should essentially never require touching the
   other.

4. **Guard every `view.coordinatesToScreen({yaw, pitch})` call with `!pos ||
   pos.x == null`, not just `pos.x == null`.** Marzipano returns `null`
   *outright* (not `{x: null}`) for a point outside the camera frustum — which
   is the normal case for most hotspots most of the time. A missing `!pos`
   check here once threw inside an un-try-caught `requestAnimationFrame` loop
   in the CMS and permanently killed its marker overlay on nearly every load.

---

## 3. Cross-platform compatibility rules

5. **Test every change against the Android-simulation setup (§7) before
   shipping — even changes made specifically for iOS.** This is an explicit,
   repeated user requirement. There is no exception for "it's a small change"
   or "it's iOS-only in intent."

6. **Any code path that behaves differently on iOS must be isolated behind a
   reliable, iOS-only detection check — never applied to shared code that
   also runs on Android.** Use `isIOSSafari()` in `index.js`:
   ```js
   typeof DeviceOrientationEvent !== 'undefined' &&
     typeof DeviceOrientationEvent.requestPermission === 'function'
   ```
   No other browser implements `requestPermission` on `DeviceOrientationEvent`,
   so this can't misfire on Android. This exists specifically so an unverified
   guess about iOS behavior (see rule 9) can never regress Android.

7. **New CSS/JS compatibility additions must be purely additive** — feature
   detection, `calc(Npx + env(safe-area-inset-*, 0px))`, `dvh`/`dvw` layered on
   top of existing `%`/`vh` rules, etc. — so that a browser without support for
   the new feature renders **identically** to before the change. This is how
   the iOS safe-area padding, dynamic-viewport sizing, and `playsinline` video
   attributes were all added without any Android visual/behavioral diff
   (verified via screenshot comparison each time).

8. **Don't work around a genuinely unsupported platform feature by silently
   degrading content — let it fail gracefully instead.** Two concrete
   examples to keep matching: video `autoplay` is not forced via `muted=true`
   just to make it work on iOS (that would silently strip audio from training
   videos by default — `controls=true` already lets the learner tap play
   manually). Fullscreen is not worked around on iPhone Safari, which has no
   Fullscreen API support for arbitrary elements at all — `dvh`/safe-area
   sizing just makes the best of whatever space is left instead. If the user
   explicitly says "let X degrade gracefully, don't force it," take that as a
   durable instruction, not a one-time answer.

---

## 4. Defensive-programming rules

9. **When something can't be verified without hardware this environment
   doesn't have (there is no real iOS/WebKit access here — see §7), ship a
   best-effort automatic fix *plus* a user-facing manual override as a
   safety net.** Don't guess once and just hope. Example: the iOS
   gyro-direction fix is an educated guess (flip `screenAngle`'s sign, isolated
   via rule 6); the "Balik Arah Gyro" toggle in the in-tour Settings popup lets
   the user correct it live on-device if the guess is wrong, with no rebuild
   needed.

10. **Don't guess blindly at a vague, directionally-ambiguous bug report.**
    If a user reports something like "gyro is backwards" without saying
    *which* axis or direction, ask — don't pattern-match to the last similar
    bug and assume it's the same one. The Android pitch-inversion bug was
    fixed correctly and quickly *because* the user gave a precise report
    ("left/right is correct, up/down is inverted"), which allowed a single,
    surgical, high-confidence change. A vague report deserves a clarifying
    question, not a speculative fix that might waste the user's next physical
    test cycle or, worse, regress something else while chasing the wrong
    axis.

11. **All WebGL/canvas code must be wrapped in try/catch at both setup time
    and every frame, with automatic fallback to a simpler, already-working
    state.** House rule since a real crash was traced to unguarded distortion
    setup throwing partway through `initTour()` on Android hardware, silently
    aborting all the scene/hotspot/gyro setup code that ran after it. The
    standing philosophy: **a missing visual nicety (barrel distortion,
    mirroring) is fine; a black or broken screen is not.** Apply this to any
    new WebGL/canvas feature, not just the existing distortion pipeline.

12. **Never call `gl.readPixels()` (or anything else that forces a GPU
    pipeline stall) on an ongoing/per-frame basis.** Measured directly:
    running it every 20 frames indefinitely cut the whole app's frame rate
    from ~60fps to ~11fps, which throttled the separate gaze/dwell-click loop
    badly enough that dwelling on a hotspot barely progressed. If you need a
    one-time sanity check (e.g. "did this render actually produce non-black
    output"), cap it to a handful of checks right after the thing starts, then
    stop checking for good — see the black-frame safety net in
    `createDistortionRenderer()` for the pattern.

13. **After changing a Marzipano container's size via CSS only (no native
    `window resize` event), call `viewer.updateSize()` manually.** Marzipano
    only auto-recalculates its internal projection math (which drives every
    hotspot's screen position *and* gaze hit-testing) in response to a real
    `window` `resize` event — a CSS class toggle that changes `#pano`'s width
    (e.g. the Split Screen VR toggle) never fires one. Skipping this silently
    breaks every hotspot position and all gaze detection until the next real
    resize.

---

## 5. Process rules

14. **Read `CLAUDE_STATE.md` before starting any task** — it has current
    status, the exact next action, and open bugs. This file (`CLAUDE.md`) is
    the rulebook; that one is the map of where things stand right now.

15. **Read the relevant `SKILL.md` before creating or editing any document
    file** (docx/pptx/xlsx/pdf), per the general Claude environment rules —
    still applies on this project like any other.

16. **Update `CLAUDE_STATE.md`'s "current task" / "exact next action" /
    "known issues" sections after any nontrivial change**, so the next
    session (Claude or human) doesn't have to reconstruct context from
    conversation history that may not be available to them.

---

## 6. Content rules

17. **Treat everything in `data.js` (materi text, quiz questions, video
    URLs) as placeholder/example content, not final client material,
    unless told otherwise.** It was authored by Claude to be structurally
    complete and plausible-sounding, not sourced from the client's real SOPs.
    Don't "fix" a video hotspot pointing at a nonexistent file by deleting it
    — that's intentional (see `videos/README.txt`); the `error`-event fallback
    in `openVideoPopup()` exists specifically so a missing video file can
    never permanently deadlock a scene's quiz.

18. **Don't harden the admin login (`ADMIN_ID`/`ADMIN_PASSWORD` in
    `index.js`, currently `admin`/`admin`) unprompted** — it's a known,
    accepted weakness (client-side, plaintext, convenience-only, not a real
    security boundary), already flagged to the user in `CLAUDE_STATE.md`. If
    asked to improve it, that's a real task; don't quietly change credentials
    as a side effect of unrelated work.

---

## 7. Testing protocol

No real iOS device exists in this environment — Android/Chrome behavior is
simulated; iOS-specific reasoning is never empirically verified before
shipping, only reasoned from documented browser behavior. Say so plainly when
describing confidence in an iOS-specific fix — don't imply more certainty than
the testing setup can actually back up.

**Local server** (from the project root):
```
python3 -m http.server 8791
```
Then drive `http://localhost:8791/index.html` (tour) or `/cms.html` (CMS) with
Playwright: headless Chromium, `--use-gl=swiftshader`, Android Chrome user
agent, `isMobile`/`hasTouch` context flags, and synthetic
`window.dispatchEvent(new DeviceOrientationEvent({alpha, beta, gamma}))` calls
to simulate gyro.

**Clear SCORM resume state between test runs** when a clean first-visit is
needed: `localStorage.clear(); sessionStorage.clear();` then reload — stale
`cmi.suspend_data` state can otherwise leak between test runs on the same local
server and produce confusing results.

**Two measured gotchas, worth checking before concluding "gaze/gyro is
broken":**
- `GYRO_SENSITIVITY = 1.25` means a simulated `alpha` sweep must be
  *physically* smaller than the *virtual* rotation you're trying to reach —
  divide by 1.25 (e.g. sweep 144° to reach a 180° virtual turn). Test scripts
  that assume 1:1 will "fail" against perfectly correct code.
- Anything that stalls the GPU pipeline (rule 12) can crater the sandbox's
  frame rate specifically (measured ~60fps → ~11fps). If gaze/dwell suddenly
  seems broken after a change, check actual `requestAnimationFrame` rate over
  a couple of seconds before concluding there's a logic bug.

**Minimum smoke test before shipping any nontrivial change:** main menu loads
(0 console errors) → click Mulai → Split Screen VR state is correct → gaze-dwell
opens a materi/video/quiz popup (and is visually mirrored, if split screen is
on) → link-hotspot scene navigation works → Settings popup opens with all
expected rows and toggles persist within the session → 0 JS errors throughout.
A before/after screenshot is cheap insurance against unintended visual drift.

---

## 8. Code style

- **Single IIFE per file, not ES modules.** `index.js`, `cms.js`,
  `learning-engine.js`, `scorm-api.js` are each one big closure. Match this —
  don't introduce a module system or bundler for a small addition.
- **Comment the *why*, especially for anything non-obvious or defensive.**
  The existing codebase explains reasoning at length (see any `try/catch`
  block or cross-platform branch) specifically so a future session doesn't
  "simplify" away a fix whose necessity isn't visible from the code alone.
  Keep doing this.
- **User-facing text (UI strings, learner content) is Indonesian. Code
  comments and project documentation are English.** Keep this split
  consistent — don't translate one into the other.
- **Constants that were tuned by feel or by a specific bug fix (gaze timing,
  gyro sensitivity, distortion coefficients) are plain `var`s near where
  they're used, with a comment explaining what tuned them.** Keep new tunables
  the same way rather than burying them in a config object — they're meant to
  be easy to find and adjust by hand.

---

## 9. Where to look for more detail

- **Current status, open bugs, exact next action:** `CLAUDE_STATE.md` §4–§6
- **Full file map:** `CLAUDE_STATE.md` §8
- **Function-by-function map of `index.js`:** `CLAUDE_STATE.md` §9
- **Key runtime constants (dwell time, sensitivity, distortion coefficients,
  admin credentials):** `CLAUDE_STATE.md` §10
- **Deployment target/host notes:** `CLAUDE_STATE.md` §12
