# CLAUDE_STATE.md — Boga VR Tour (SCORM Package)

> Continuity document for any Claude instance (or human developer) picking up this
> project cold. Read this fully before touching code. It was written by inspecting
> the actual files in this directory at build **v31**, not just recalled from
> conversation history, so it should be trustworthy as a snapshot of ground truth
> — but always prefer the real code over this doc if the two ever disagree, and
> please update this file (or ask the user if you should) after any change that
> makes a section below stale.

---

## 1. What this project is

A **SCORM 1.2-compliant 360° VR tour** used to train restaurant staff, built for a
**Pepper Lunch** outlet (confirmed from the actual panorama photo content — signage,
counters, kitchen line, etc.). Learners view it via **Google Cardboard-style VR
headsets** on their own Android or iOS smartphones, delivered through a **Moodle
LMS**. It has never been renamed away from its original placeholder titles —
`data.js`'s `name` field is still `"Project Title"`, and the HTML `<title>`/main
menu heading is `"Draft VG BG"`. The working project name used in conversation has
been "Boga VR".

There are **two halves** to this codebase:

1. **The tour itself** (`index.html` + supporting files) — what learners see and
   interact with. SCORM entry point.
2. **An admin CMS** (`cms.html` + `cms.js`) — a separate, self-contained visual
   editor for non-technical content editors to add/edit scenes, hotspots (materi,
   video, quiz, link), and export a new `data.js` without touching code. Reached
   from the main menu's small "i" icon (top-right), gated by a hardcoded
   `ADMIN_ID`/`ADMIN_PASSWORD` login (see §6, this is weak and known-about).

The CMS is **architecturally independent** from the tour — it has its own
Marzipano viewer, its own hotspot/marker rendering, and shares no JS code with
`index.js`. Changes to `index.js`/`style.css` generally cannot break the CMS and
vice versa (they only share `data.js`'s schema as a contract).

---

## 2. Current status (as of build v31)

- The tour is **fully functional** end-to-end: main menu → gaze-driven tour with
  Split Screen VR (barrel-distorted stereo view for a real Cardboard headset) →
  materi/video/quiz content per scene → SCORM completion tracking.
- **5 real scenes** are populated with placeholder-but-structurally-complete
  learning content (see §6 — text/quiz/video are examples, not real client SOP).
- **Android**: thoroughly tested throughout development via Playwright driving a
  Chromium sandbox (software/swiftshader WebGL rendering, Android Chrome user
  agent, simulated `deviceorientation` events). Every single change in this
  project's history was regression-tested this way before shipping.
- **iOS Safari**: a compatibility pass has been done (playsinline video, dynamic
  viewport sizing, safe-area padding, a best-effort gyro-direction fix, a manual
  gyro-flip escape hatch), but **this environment has no way to run real iOS
  Safari/WebKit** — every iOS-specific fix is reasoned from documented browser
  behavior, never empirically verified before shipping. The user tests on their
  own physical iPhone and reports back; that is the only verification loop that
  exists for iOS-specific behavior. As of this writing the user has reported two
  iOS bugs (black screen; gyro direction inverted) against build v30, and v31
  contains fixes for both — **not yet confirmed working by the user**.

---

## 3. Completed work — how we got here (condensed history)

Chronological, high-level only; see git-style "why" reasoning in §7 for the
decisions that matter most going forward.

1. **v17–v22** (prior session, before this file existed): Core VR tour built from
   a Marzipano Tool export. CSS `transform: rotate(90deg)` trick to fake landscape
   while the phone is physically held portrait. Gaze-dwell interaction (gyro →
   crosshair → dwell → click). SCORM `learning-engine.js` gating (materi + video
   must be viewed before a scene's quiz unlocks; forward navigation blocked until
   quiz passed). In-scene Settings hotspot (gear icon, placed 180° behind the
   scene's initial view) added because fixed-position screen overlays can't be
   gaze-targeted (the crosshair is always screen-center; the camera moves, not
   the crosshair) — this pattern (gaze-only controls must be pano-attached
   hotspots, not CSS-fixed overlays) recurs throughout the project.
2. **CMS crash fix**: `renderMarkerPositions()` in `cms.js` called
   `view.coordinatesToScreen()` and only checked `pos.x == null` — but Marzipano
   returns `null` outright (not `{x: null}`) for a hotspot outside the camera
   frustum, which is the *normal* case for most hotspots most of the time. This
   threw inside an un-try-caught `requestAnimationFrame` loop, permanently killing
   the CMS's marker overlay on nearly every load. Fixed with a proper `!pos ||
   pos.x == null` guard plus a defensive try/catch around the whole render loop.
3. **Real content swap**: the placeholder Marzipano demo scenes (fireplace,
   christmas_photo_studio, ballroom, veranda — Marzipano's own sample tour) were
   replaced with the real Pepper Lunch outlet photography (5 scenes: Outlet
   Entrance, Entrance Lobby, Cashier, Kitchen, Dining Area), supplied by the user
   as a Marzipano Tool export zip.
4. **Google Cardboard stereo, v1 (v24–v26)**: built **two independent Marzipano
   viewers** (one per eye) with fully duplicated scenes/hotspots/gaze-detection,
   plus a WebGL barrel-distortion shader (Cardboard v1 reference coefficients).
   This is the point where native-landscape orientation replaced the CSS
   force-landscape rotation trick entirely (a physical Cardboard viewer needs the
   phone genuinely landscape). **This approach was later abandoned** (see #6) —
   it doubled GPU/texture memory and WebGL context usage, and a black-screen bug
   was traced to unguarded distortion setup throwing partway through `initTour()`
   on real Android hardware, silently aborting all the scene/hotspot/gyro setup
   code that came after it. Fixed at the time by wrapping distortion setup in
   try/catch with a plain-canvas fallback — that defensive pattern survived the
   later rewrite and is still how distortion is guarded today.
5. **Content authoring (v26)**: added Materi/Video/"Next Scene" link
   hotspots to all 5 scenes plus a 5-question final quiz on the last scene
   (Dining Area), all as example placeholder content. Found two real bugs while
   testing this: (a) file-type video hotspots only called
   `LearningEngine.markVideoViewed()` on the `<video>` `ended` event — if the
   file is missing (as all placeholders are), that event never fires, permanently
   deadlocking the scene's quiz with no way to proceed; fixed by also marking
   "viewed" on the video's `error` event. (b) Gate-toast messages ("finish the
   quiz first", etc.) were centered on the full document width, landing exactly
   on the seam between the two stereo panels and appearing split in half through
   a real headset.
6. **Single-viewer rewrite (v27)** — **the current architecture**. The user
   explicitly asked to stop running two independent viewers ("buat screen lalu di
   mirror aja... jadi inputnya dari 1 tempat") after the v24–26 approach proved
   heavy/crash-prone. Reverted to **one** Marzipano viewer with **one** set of
   scenes/hotspots/gaze logic (much closer to the original pre-stereo v22 shape),
   and added a **"mirror panel"** for the second eye that is *purely visual*:
   - Canvas pixels are copied via a WebGL texture-copy pass (see §7 for the later
     iOS fix to this).
   - Hotspot pins are lightweight "ghost" clones whose position/visibility is
     synced every frame by copying `style.cssText` off the real hotspot element
     (Marzipano already computes that positioning internally — no need to
     duplicate the math).
   - Open popups are DOM-cloned into the mirror panel and kept content-synced via
     `MutationObserver`, position-synced the same `style.cssText`-copy way.
   - **No independent interaction logic exists in the mirror panel at all** — all
     gaze detection, dwell timing, and clicking happens only against the real
     `#pano` viewer's hotspots.
   
   Also discovered during this rewrite: **Marzipano's `viewer.updateSize()` is
   only auto-triggered by a native `window.resize` event**, never by a CSS-only
   size change. Toggling Split Screen VR resizes `#pano` via a CSS class, which
   silently broke all gaze hit-testing (stale internal projection math) until an
   explicit `viewer.updateSize()` call was added right after the class toggle.
7. **v28**: added a deliberate scale-down factor to the barrel distortion
   (`DISTORTION_SCALE`) so the warped image doesn't fill each panel edge-to-edge
   — the user shared a reference-app screenshot showing a visibly smaller image
   with black margin, and this was tuned by eye to visually match that.
8. **v29**: Split Screen VR changed to **auto-activate on "Mulai"** (previously an
   opt-in toggle) per explicit user request. The manual toggle in Settings still
   exists for anyone testing without a headset.
9. **v30**: iOS Safari compatibility pass — see §7 for the specific changes and
   why each was judged safe/non-breaking for Android.
10. **v31 (current)**: fixed two bugs the user found testing v30 on a real
    iPhone. Full detail in §7 and §5.

---

## 4. Current task

The user is **actively testing build v31 on a real iPhone** — this is the
live, ongoing feedback loop for the two iOS bugs fixed in v31 (see §5). Creating
this file was an out-of-band documentation request that interrupts that loop; it
made **no code changes**, only added this file.

---

## 5. Exact next action

**Wait for the user's test results on v31**, specifically:

1. **Black screen fix** — did switching to a 2D-canvas snapshot intermediate
   (instead of feeding the live WebGL canvas straight into `texImage2D`) actually
   resolve it? If not, the next things to suspect, roughly in order of
   likelihood: (a) Marzipano's own tile loading/texture setup failing on iOS for
   an unrelated reason (check Safari's remote Web Inspector console if the user
   can plug into a Mac — this project has no way to get real console output
   otherwise); (b) a WebGL context limit being hit on iOS specifically (there are
   now up to 3 WebGL contexts alive at once: Marzipano's own, plus
   `distortionCanvasMain` and `distortionCanvasMirror` — iOS Safari has
   historically had tighter context limits than desktop/Android Chrome).
2. **Gyro direction** — is it now correct? The v31 fix was a **best-effort,
   unverified guess** (flip the sign of `screenAngle` on iOS only, isolated via
   `isIOSSafari()`). If it's still wrong:
   - First, have the user try the **"Balik Arah Gyro"** toggle in the in-tour
     Settings popup — it flips pitch immediately, no rebuild needed, and may
     already solve it as a stopgap.
   - Do **not** guess again blindly. Ask the user the same kind of precise
     question that successfully diagnosed the earlier Android pitch bug: *which
     direction, exactly* — "left/right OK but up/down inverted", "up/down OK but
     left/right inverted", "both swapped with each other", etc. A vague "still
     backwards" report isn't enough to make another confident, isolated fix.
   - If even the manual flip doesn't fix it, the bug is probably **not** in the
     `screenAngle`/`orient` term at all (that's the only thing the v31 guess
     touched) — more likely something in how iOS reports `beta`/`gamma` during
     the axis mapping itself. That would need a different, more careful
     investigation (e.g. a temporary on-screen debug readout of raw
     `alpha`/`beta`/`gamma` + computed yaw/pitch, since further guessing isn't
     advisable — see §7's "no blind guessing" principle).
3. Whatever the outcome, **re-verify Android is still unaffected** before
   shipping any follow-up fix — this has been a hard requirement on every change
   in this project, and the standard verification pattern (§9) should be run
   every time.

---

## 6. Known issues / outstanding items

- **All learning content is placeholder**, authored by Claude as structurally-
  complete examples, not real client material:
  - Materi text (bullet points on cleanliness/service SOPs per scene) —
    plausible-sounding but invented.
  - The 5-question final quiz — invented questions/answers matching the
    placeholder materi.
  - **All video files are missing** — every video hotspot points to
    `videos/<scene-id>.mp4`, which doesn't exist. `videos/README.txt` explains
    how to replace them (upload a same-named file, or repoint the URL via CMS).
    A video-loading `error` event is caught and still marks the video "viewed" so
    a missing file can never permanently deadlock a scene's quiz (see §3.5).
  - The client needs to replace all of this via the CMS before real deployment.
- **iOS fixes in v31 are unconfirmed on real hardware** as of this writing (see
  §5 — this is the live open loop).
- **Weak, hardcoded admin credentials**: `ADMIN_ID = 'admin'`, `ADMIN_PASSWORD =
  'admin'`, in plaintext in `index.js` (client-side — visible to anyone via
  browser dev tools / view-source). This is a real security weakness, acceptable
  only because the CMS is a convenience tool for trusted internal editors, not a
  security boundary protecting sensitive data. Worth flagging to the client
  before wider rollout; nobody has asked for this to be hardened yet.
- **No backward navigation between scenes.** Link hotspots only go forward
  (Outlet Entrance → Lobby → Cashier → Kitchen → Dining Area); the last scene has
  a quiz instead of a link. A learner can't jump back to an earlier room via an
  in-scene hotspot. (They can back out to the main menu and hit "Mulai" again,
  which resumes via SCORM `cmi.suspend_data` — the exact resume-to-which-scene
  behavior hasn't been explicitly re-verified recently and would be worth
  checking if this becomes a real complaint.)
- **Barrel distortion tuning is approximate, not calibrated to a specific
  headset.** `DISTORTION_K1`/`DISTORTION_K2` are the published Cardboard v1
  reference-viewer coefficients (a generic default); `DISTORTION_SCALE` (0.78)
  was eyeballed against one reference screenshot the user shared. Different
  physical Cardboard viewers have different real lens characteristics — if the
  client settles on a specific commercial viewer, these three constants are the
  place to retune (all three are plain `var` constants near the top of
  `initTour()` in `index.js`, easy to find and adjust).
- **`imsmanifest.xml`'s `<file>` list is incomplete** — it only lists the
  core HTML/CSS/JS entry files actually referenced from `index.html`'s
  `<script>`/`<link>` tags, not `tiles/`, `img/`, `videos/`, `fonts/`,
  `cms.html`/`cms.js`, `equirect-to-cubemap.js`, or `vendor/jszip.min.js`. This
  has worked fine on Moodle/InfinityFree throughout testing (most SCORM players
  don't strictly cross-check the manifest against the zip's actual contents),
  but a strict SCORM validator or a different LMS could in principle object.
  Deliberately not "fixed" preemptively — SCORM manifests are easy to break
  carelessly, and there's no evidence yet that this is actually a problem in
  practice for the LMS this targets.
- **The CMS has not been freshly re-tested since the v27 single-viewer
  rewrite** of `index.js`/`style.css`. It's architecturally independent (own
  Marzipano viewer, no shared code) and untouched by that rewrite, so it *should*
  be unaffected — but that's inference from the last time it actually was tested
  (build v26-era), not a fresh direct re-verification post-rewrite. Worth an
  explicit smoke test if the CMS becomes relevant to a task again.
- **No true binocular parallax.** Both eyes in Split Screen VR render the
  identical mono equirectangular image — there's no stereo-captured source
  photography, so there's no real depth parallax between the two eyes. This is
  standard/expected for a tour built from ordinary 360° photos, not a bug, but
  worth knowing if it comes up ("why doesn't it look 3D").

---

## 7. Important decisions & rationale

*(So a future instance doesn't accidentally re-litigate or reverse these without
realizing why they're the way they are.)*

- **Single Marzipano viewer + visual-only mirror panel, not two independent
  viewers.** Explicit, direct user instruction after the dual-viewer approach
  (v24–26) proved heavy and crash-prone on real Android hardware. Don't revert to
  a dual-viewer design without a strong reason and the user's explicit sign-off.
- **The CSS force-landscape rotation trick is gone for good** (removed in the
  v24 stereo rewrite). A couple of stale comments elsewhere in the codebase still
  reference it historically (search for `isForceLandscapeRotationActive` — the
  function is kept as a permanently-`false`-returning guard/hook rather than
  deleted, in case a portrait-simulating feature is ever wanted again) — these
  are deliberate, not bugs.
- **Split Screen VR auto-starts on "Mulai"** (since v29), but stays toggle-able
  off from the in-tour Settings popup — someone testing on a monitor/without a
  headset can still get a plain, undistorted, full-screen view.
- **Every WebGL/distortion code path is defensively wrapped** (try/catch at
  setup *and* per-frame) with automatic fallback to the plain undistorted canvas.
  This exists because a real crash was traced to unguarded distortion setup once
  (§3.4) — the house style since then is "a missing visual nicety is fine, a
  black or broken screen is not." Extend this pattern to any new WebGL/canvas
  code rather than assuming it'll just work everywhere.
- **`gl.readPixels()` is expensive — never call it every frame.** Confirmed by
  direct measurement during the v31 work: calling it every 20 frames
  indefinitely cut the whole app's frame rate from ~60fps to ~11fps (it forces a
  full GPU pipeline stall). The black-frame safety-net check now runs a handful
  of times right after distortion starts, then stops permanently for the rest of
  the session — enough to catch a silent setup failure (which would show up
  immediately) without an ongoing cost.
- **Any code change is regression-tested for Android before shipping, even when
  the fix is iOS-specific.** Explicit, repeated user requirement ("Pastikan
  ketika ngebuild tidak merusak/menghilangkan kompatibilitas di android"). See
  §9 for the standard test pattern used throughout this project's history.
- **iOS-specific behavior is always isolated behind a reliable iOS-only
  detection check** — `typeof DeviceOrientationEvent.requestPermission ===
  'function'` (no other browser implements this; it's iOS Safari 13+
  exclusive) — rather than changing shared code paths, specifically so a wrong
  guess about iOS behavior can never affect Android. See `isIOSSafari()` in
  `index.js`.
- **When something can't be verified without real hardware this environment
  doesn't have, ship a best-effort automatic fix *plus* a user-facing manual
  override as a safety net**, rather than guessing once and hoping. Example:
  the "Balik Arah Gyro" Settings toggle alongside the automatic iOS
  screenAngle-sign guess. This project has no access to real iOS/WebKit at all —
  treat that as a hard constraint, not a gap to paper over with confidence the
  reasoning doesn't actually support.
- **Video autoplay is deliberately *not* forced via `muted=true`**, even
  though that would make autoplay reliably succeed on iOS. Explicit user
  instruction: let genuinely unsupported things (autoplay-with-sound on iOS,
  Fullscreen API on iPhone Safari) degrade gracefully (existing `controls=true`
  lets the learner tap play manually) rather than work around them in ways that
  would silently strip audio from training content by default.
- **Fullscreen not working on iPhone Safari is accepted, not worked around** —
  iPhone Safari has no Fullscreen API support for arbitrary elements at all (only
  `<video>` gets one); this is a real platform limitation with no in-page
  workaround. `dvh`/`dvw` sizing and safe-area padding were added to make the
  best use of whatever space Safari's address bar leaves visible instead.

---

## 8. File map

```
index.html              SCORM entry point / the tour itself. Main menu, rotate
                         prompt, #viewport (real Marzipano panorama + distortion
                         canvas + crosshair), #mirrorPanel (visual-only second
                         eye), fixed UI (back button, scene name, autorotate/
                         gyro toggles), admin login overlay.
index.js                All tour logic (~3,170 lines). See §9 function map below
                         for orientation — it's one big IIFE, not modules.
style.css                All tour styling (~1,680 lines). Design tokens are in
                         design-tokens.css, loaded first.
design-tokens.css        Color/spacing/typography variables used throughout.
fonts.css / fonts/       Inter font, vendored locally for offline SCORM use.
data.js                  var APP_DATA = {...} — all scene/hotspot content. This
                         IS the "database" for the tour; edited by hand or via
                         CMS export. Schema: scenes[] each with materiHotspots,
                         videoHotspots, linkHotspots, quizHotspots, infoHotspots
                         (legacy/unused by current content), initialViewParameters,
                         levels/faceSize (Marzipano cube geometry).
learning-engine.js       SCORM-agnostic progress-tracking logic: materi/video
                         "viewed" state, quiz answer/scoring state, scene
                         prerequisite gating. Talks to scorm-api.js to persist.
scorm-api.js             Thin wrapper around the SCORM 1.2 JS API
                         (window.API / API_1484_11) that the LMS iframe provides.
                         No localStorage/cookie usage — all persistence goes
                         through real SCORM calls.
imsmanifest.xml          SCORM 1.2 manifest. See §6 for the known-incomplete
                         <file> list caveat.
cms.html / cms.js        Standalone admin CMS. Own Marzipano viewer instance,
                         own hotspot-marker rendering, own scene-list/editor UI.
                         Exports a new data.js. Independent of index.js.
equirect-to-cubemap.js   Converts an uploaded equirectangular JPEG into 6 cube
                         faces client-side, used by the CMS's "add scene"/
                         "replace image" flow.
tiles/<scene-id>/        Cube-face tile pyramids per scene (Marzipano's expected
                         {z}/{f}/{y}/{x}.jpg layout + a preview.jpg). ~1.3MB each,
                         5 scenes, real Pepper Lunch outlet photography.
videos/                  Empty except README.txt — see §6.
img/                     UI icon PNGs (play, pause, left, close, etc.) — also
                         used by cms.html.
vendor/                  Marzipano, bowser (UA parsing), screenfull (Fullscreen
                         API wrapper), a CSS reset, jszip (CMS's "download tiles
                         as zip" feature only).
```

---

## 9. Function map (`index.js`) — orientation for a big single-IIFE file

Rough groupings by where they live in the file, since there's no module
structure to navigate by:

- **Top-level (outside `initTour()`), run at page load**: mobile/desktop
  classification (`matchMedia`-based, not user-agent sniffing), fullscreen
  gesture wiring, `isIOSSafari()`, `getScreenAngle()`, the quaternion math
  (`GYRO_Q1`, `deviceOrientationToLookDirection`, ported from three.js's
  `DeviceOrientationControls`), the **main-menu gaze system** (calibration,
  `handleMenuDeviceOrientation`, `menuGazeLoop`, `findMenuGazedElement`) — this
  is a *separate* gaze system from the in-tour one, single-view, used only while
  `body.menu-active`. Also: guide popup, exit-fallback message, admin
  login/CMS-launch, `enterFullscreenAutomatically()`,
  `requestDeviceOrientationPermissionIfNeeded()`.
- **`initTour()`** (called exactly once, on the first "Mulai" click — later
  clicks just toggle the `menu-active` CSS class, instant resume, no
  re-init): everything below is a closure inside this one function.
  - Viewer/scene/hotspot setup (single Marzipano viewer, one
    `addHotspot()`/`gazeHotspots` per scene).
  - Barrel distortion (`createDistortionRenderer`, `ensureDistortionRenderers`,
    `distortionLoop` — the 2D-canvas-snapshot + black-frame-safety-net logic
    added in v31 lives here).
  - In-tour gyro (`currentSceneView`, `GYRO_SENSITIVITY`,
    `handleDeviceOrientation`, `enableGyro`/`disableGyro`/`toggleGyro`,
    `gyroDirectionInverted` manual override).
  - Settings popup (`openSettingsPopup`, `createSettingsHotspotElement`) — the
    4(now 5, with "Balik Arah Gyro")-row gaze-accessible menu.
  - In-tour gaze system (`findGazedHotspot`, `findGazedPopupElement`,
    `gazeLoop`) — separate from, but structurally similar to, the main-menu one.
  - Hotspot builders: `createLinkHotspotElement`, `createInfoHotspotElement`
    (legacy/unused), `createMateriHotspotElement`/`openMateriPopup`,
    `createVideoHotspotElement`/`openVideoPopup`,
    `createQuizHotspotElement`/`renderQuizModal`. All popups go through the
    shared `openHotspotModal()`.
  - Scene switching (`switchScene`, `startAutorotate`/`stopAutorotate`).
  - **Split Screen VR mirror system** (near the bottom of the file):
    `buildGhostPinsForActiveScene`, `mirrorSyncFrame`, `setSplitScreenActive` —
    this is the v27 rewrite's core addition, see §3.6.
  - Boot sequence at the very end: `setSplitScreenActive(true)` (auto-on, v29),
    `switchScene(scenes[0])`, then auto-`enableGyro()` if permission's already
    granted.

---

## 10. Key runtime constants (quick reference — all in `index.js` unless noted)

| Constant | Value | Meaning |
|---|---|---|
| `GAZE_DWELL_MS` / `MENU_GAZE_DWELL_MS` | 3000 | ms of dwell before a gaze target activates |
| `GAZE_RADIUS_PX` / `MENU_GAZE_RADIUS_PX` | 70 | px radius for "close enough" gaze hit-testing |
| `GYRO_SENSITIVITY` | 1.25 | gain on head-turn → camera-turn (>1 = snappier than real 1:1) |
| `DISTORTION_K1` / `DISTORTION_K2` | 0.441 / 0.156 | Cardboard v1 reference barrel-distortion coefficients |
| `DISTORTION_SCALE` | 0.78 | shrinks the warped image within its panel (visual-margin match to a reference app) |
| `ADMIN_ID` / `ADMIN_PASSWORD` | `admin` / `admin` | ⚠ hardcoded, weak — see §6 |

---

## 11. How to test this project

- **No real iOS device access exists in this environment.** Android/Chrome
  behavior is simulated via **Playwright driving a headless Chromium** with
  `--use-gl=swiftshader` (software WebGL rendering), an Android Chrome user
  agent, `isMobile`/`hasTouch` context flags, and synthetic
  `window.dispatchEvent(new DeviceOrientationEvent(...))` calls to simulate
  gyro. Any iOS-specific change can only be reasoned about technically here —
  label it clearly as unverified until the user confirms on real hardware, and
  don't claim more confidence than that reasoning actually supports.
- **Local server**: `python3 -m http.server 8791` from this project root, then
  point Playwright at `http://localhost:8791/index.html` (or `/cms.html` for the
  CMS). Kill/restart the server between test runs if requests start failing —
  `pkill -f "http.server 8791"` then relaunch.
- **Clear SCORM resume state between test runs** if a clean "first visit" is
  needed: `localStorage.clear(); sessionStorage.clear();` then reload — old
  `cmi.suspend_data`-driven state (e.g. which scene to resume into) can
  otherwise leak between separate Playwright browser contexts hitting the same
  local server and produce confusing results.
- **Gotcha**: `GYRO_SENSITIVITY = 1.25` means a simulated `alpha` sweep
  written to reach some *virtual* yaw target must use a *physical* sweep
  divided by 1.25 (e.g. sweep `alpha` by 144° to reach 180° virtual rotation,
  not 180°). This has caused confusing "gaze doesn't work" false alarms in
  testing more than once — before concluding a real bug, double check the test
  script's angle math against this.
- **Gotcha**: `gl.readPixels()` (or anything else that forces a GPU
  pipeline stall) can make the whole page's frame rate crater in the
  swiftshader sandbox specifically (measured: ~60fps → ~11fps from one such
  call running every 20 frames) — if gaze/dwell suddenly seems broken after a
  change, checking frame rate (`requestAnimationFrame` call rate over a couple
  of seconds) is a fast way to tell "actually broken" from "just very slow"
  before spending time on the wrong diagnosis.
- **Standard smoke-test coverage** used throughout this project's history, worth
  re-running after any nontrivial change: main menu loads with 0 errors → click
  Mulai → Split Screen VR state correct → gaze-dwell opens a materi/video/quiz
  popup (and, if split screen is on, is visually mirrored) → link-hotspot
  navigation between scenes works → Settings popup opens with all expected rows
  → toggling Settings options works and persists within the session → 0 JS
  errors the entire way through. A screenshot compare (before/after) is cheap
  insurance against unintended visual/layout drift.

---

## 12. Deployment notes

- **Target LMS**: Moodle, SCORM 1.2.
- **Testing host used during development**: InfinityFree (a free host used
  purely for manual/real-device testing outside this sandbox). That host is
  known to aggressively cache — old files must be deleted before re-upload,
  which is exactly why the visible `#buildVersionBadge` ("build vNN") exists: to
  let a human confirm which build is actually live after an upload.
- **The `videos/` folder ships with only a `README.txt`** — no real `.mp4`
  files are included. See §6.
