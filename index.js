/*
 * Copyright 2016 Google Inc. All rights reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
'use strict';

(function() {
  var Marzipano = window.Marzipano;
  var bowser = window.bowser;
  var screenfull = window.screenfull;
  var data = window.APP_DATA;

  // Enable the on-screen gaze debug readout by visiting the tour with
  // ?gazedebug=1 in the URL (e.g. index.html?gazedebug=1) — no DevTools
  // or USB connection needed, useful for troubleshooting gaze-to-click
  // directly on a phone.
  if (/[?&]gazedebug=1/.test(window.location.search)) {
    window.GAZE_DEBUG = true;
  }

  // ---------------------------------------------------------------------
  // Device-orientation -> look-direction conversion.
  //
  // This is a direct port of THREE.DeviceOrientationControls's official
  // algorithm (by the W3C Device Orientation spec's own authors, richt
  // and WestLangley — see three.js's examples/jsm/controls/
  // DeviceOrientationControls.js), reimplemented in plain quaternion math
  // with no dependency on three.js itself. Earlier attempts at this
  // (reading beta directly as pitch, or a hand-rolled rotation matrix)
  // only produced correct motion for one specific way of holding the
  // phone; this quaternion approach is the field-tested reference
  // implementation and handles every physical orientation correctly,
  // including the screen-angle correction needed because this tour
  // forces landscape via CSS transform rather than native OS rotation.
  //
  // Declared at the top level (outside initTour()) rather than nested
  // inside it because both the in-tour 3D gyro camera control AND the
  // main-menu 2D gaze cursor (below) need this same math — the main
  // menu has no panorama yet, but the learner still needs to be able to
  // aim a cursor with head/phone tilt to trigger "Mulai" etc. before the
  // tour (and initTour()) has even started, e.g. for Cardboard-style
  // headsets with no touchscreen access at all once inserted.
  // ---------------------------------------------------------------------

  // Mobile-vs-desktop and touch-vs-no-touch classification. Historically
  // this lived inside initTour() (i.e. only ran after "Mulai" was
  // clicked), which meant the main menu itself — including the guide
  // popup opened from it — always rendered with desktop styling even on
  // a phone: bigger card padding, larger title font, generous popup
  // margins, oversized close button hitbox, etc. All the .mobile-*
  // overrides in style.css apply *conditionally* on <body> carrying the
  // mobile class, so they never activated at the moment they were most
  // needed. Move it out here so the classification is set before the
  // very first paint of the main menu.
  if (window.matchMedia) {
    var __setModeMql = window.matchMedia("(max-width: 500px), (max-height: 500px)");
    var __applyMode = function() {
      if (__setModeMql.matches) {
        document.body.classList.remove('desktop');
        document.body.classList.add('mobile');
      } else {
        document.body.classList.remove('mobile');
        document.body.classList.add('desktop');
      }
    };
    __applyMode();
    if (__setModeMql.addEventListener) {
      __setModeMql.addEventListener('change', __applyMode);
    } else if (__setModeMql.addListener) {
      __setModeMql.addListener(__applyMode); // Safari < 14 fallback
    }
  } else {
    document.body.classList.add('desktop');
  }
  document.body.classList.add('no-touch');
  window.addEventListener('touchstart', function __markTouch() {
    document.body.classList.remove('no-touch');
    document.body.classList.add('touch');
  }, { once: true });

  // ---------------------------------------------------------------------
  // Force fullscreen as early as the browser will allow, so the
  // address/search bar doesn't stay on screen and eat into the limited
  // space available through a Cardboard viewer.
  //
  // Browsers only grant the Fullscreen API inside a direct user gesture
  // (tap/click/key press) — there is no way to enter fullscreen the
  // instant the page merely loads, with zero interaction, on any modern
  // browser; this is a security restriction enforced by the browser
  // itself; it can't be worked around from page script. "Mulai" already
  // requests fullscreen (see enterFullscreenAutomatically()), but that
  // means the address bar is still visible for however long the learner
  // looks at the main menu before tapping it. This listener additionally
  // requests fullscreen on the very first tap/click ANYWHERE on the
  // page — including taps that land on "Panduan", "Keluar", or empty
  // space — so it engages at the earliest possible moment the browser
  // permits, then removes itself after firing once.
  // ---------------------------------------------------------------------
  function __requestFullscreenFromGesture() {
    if (window.screenfull && screenfull.enabled && !screenfull.isFullscreen) {
      var request = screenfull.request();
      if (request && typeof request.catch === 'function') {
        request.catch(function() { /* rejected — nothing more to do here */ });
      }
    }
  }
  ['touchend', 'mousedown', 'keydown'].forEach(function(evtName) {
    document.addEventListener(evtName, __requestFullscreenFromGesture, { once: true, passive: true });
  });

  // Best-effort fallback for browsers where the address bar hides on
  // scroll (common on older/some Android WebViews) — this needs no
  // gesture at all, but also isn't guaranteed to do anything on modern
  // Chrome, which is why the gesture-based fullscreen above is the
  // primary mechanism. Only meaningful before the CSS force-landscape
  // rotation takes over the layout with position:fixed (see the media
  // query in style.css), so this is skipped whenever that's active —
  // there's nothing to scroll in that state anyway.
  function __tryScrollHideAddressBar() {
    if (isForceLandscapeRotationActive()) return;
    window.scrollTo(0, 1);
  }
  window.addEventListener('load', function() {
    setTimeout(__tryScrollHideAddressBar, 0);
  });
  window.addEventListener('orientationchange', function() {
    setTimeout(__tryScrollHideAddressBar, 100);
  });

  // Reliable iOS Safari 13+ signal (already used elsewhere in this file
  // for the gyro permission prompt) — no other browser implements
  // DeviceOrientationEvent.requestPermission, so this can't misfire on
  // Android.
  function isIOSSafari() {
    return typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function';
  }

  // Manual escape hatch for gyro direction, toggleable from the
  // Settings popup ("Balik Arah Gyro"). Exists because the iOS-specific
  // correction below is a best-effort guess that couldn't be verified
  // on real hardware before shipping — if it turns out to be wrong (or
  // right for some iOS/Safari versions and wrong for others), this lets
  // it be corrected immediately on-device without waiting on another
  // build. Persisted only for the current session (resets on reload),
  // same as every other in-tour setting.
  var gyroDirectionInverted = false;

  function getScreenAngle() {
    // Different phones/browsers are inconsistent about screen angle
    // reporting for the physically same landscape pose, and support two
    // different APIs for it — prefer the modern one, fall back to the
    // legacy one where that's all that's available.
    //
    // screen.orientation.angle is the modern standard, supported by
    // Chrome/Android throughout, and by Safari only since 15.4 (iOS
    // 16.4) — before that, and still today as a fallback, Safari only
    // exposes the older window.orientation. isForceLandscapeRotationActive()
    // is a leftover guard from an earlier version of this project that
    // faked landscape via a CSS rotate(90deg) on <html> while the phone
    // was physically held portrait — that trick was removed entirely
    // when the app moved to native-landscape Split Screen VR, so this
    // check always returns false now and this function always falls
    // through to reading the real angle below. Left in place rather
    // than deleted so a future portrait-simulating feature (if one is
    // ever added again) has an obvious hook to reactivate rather than
    // needing this angle-detection logic rebuilt from scratch.
    if (isForceLandscapeRotationActive()) {
      return 0;
    }
    var angle = 0;
    if (screen.orientation && typeof screen.orientation.angle === 'number') {
      angle = screen.orientation.angle;
    } else if (typeof window.orientation === 'number') {
      angle = window.orientation;
    }
    // Best-effort iOS correction: the quaternion math this angle feeds
    // into (GYRO_Q1 etc. below) is a port of three.js's
    // DeviceOrientationControls, whose reference implementation reads
    // window.orientation specifically and was never verified against
    // screen.orientation.angle's convention on Safari — real-device
    // testing reported gyro movement still backwards on iOS after the
    // Android-specific pitch fix, which points at this angle term
    // rather than the pitch/yaw math itself (that part is spec-defined
    // identically on both platforms and already confirmed correct on
    // Android). Flipping the sign here, isolated to iOS only, is the
    // single most likely fix given that reasoning — but it's a
    // best-effort guess, not a confirmed one. If it's wrong, "Balik
    // Arah Gyro" in Settings flips it back without needing a new build.
    if (isIOSSafari()) {
      angle = -angle;
    }
    return angle;
  }

  // Minimal quaternion helpers (x, y, z, w order), just enough to port
  // the three.js algorithm without pulling in the whole library.
  function quatMultiply(a, b) {
    var ax = a[0], ay = a[1], az = a[2], aw = a[3];
    var bx = b[0], by = b[1], bz = b[2], bw = b[3];
    return [
      ax * bw + aw * bx + ay * bz - az * by,
      ay * bw + aw * by + az * bx - ax * bz,
      az * bw + aw * bz + ax * by - ay * bx,
      aw * bw - ax * bx - ay * by - az * bz
    ];
  }

  function quatFromAxisAngle(axis, angle) {
    var s = Math.sin(angle / 2);
    return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
  }

  // Port of THREE.Euler -> THREE.Quaternion conversion for order 'YXZ'
  // (rotation order x, then y, then z applied as: q = qy * qx * qz).
  function quatFromEulerYXZ(x, y, z) {
    var c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
    var s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
    return [
      s1 * c2 * c3 + c1 * s2 * s3,
      c1 * s2 * c3 - s1 * c2 * s3,
      c1 * c2 * s3 - s1 * s2 * c3,
      c1 * c2 * c3 + s1 * s2 * s3
    ];
  }

  function rotateVectorByQuat(v, q) {
    var qv = [v[0], v[1], v[2], 0];
    var qConj = [-q[0], -q[1], -q[2], q[3]];
    var result = quatMultiply(quatMultiply(q, qv), qConj);
    return [result[0], result[1], result[2]];
  }

  // -PI/2 rotation around the X axis: camera looks out the back of the
  // device (out of the screen) rather than out the top edge.
  var GYRO_Q1 = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  var GYRO_ZEE_AXIS = [0, 0, 1];

  function deviceOrientationToLookDirection(alphaDeg, betaDeg, gammaDeg, screenAngleDeg) {
    var d2r = Math.PI / 180;
    var alpha = alphaDeg * d2r;
    var beta = betaDeg * d2r;
    var gamma = gammaDeg * d2r;
    var orient = screenAngleDeg * d2r;

    // 'ZXY' for the device's own reference frame, but expressed as 'YXZ'
    // Euler order for our purposes (x=beta, y=alpha, z=-gamma) — this
    // ordering is exactly what the reference implementation uses.
    var q = quatFromEulerYXZ(beta, alpha, -gamma);
    q = quatMultiply(q, GYRO_Q1);
    q = quatMultiply(q, quatFromAxisAngle(GYRO_ZEE_AXIS, -orient));

    // The camera looks down its local -Z axis by convention.
    return rotateVectorByQuat([0, 0, -1], q);
  }

  // ---------------------------------------------------------------------
  // Main-menu gaze-to-click: lets someone using a Cardboard-style
  // headset (no touchscreen access at all once the phone is in the
  // headset) start the tour, open the guide, etc. purely by tilting
  // their head/phone — the same gaze-dwell interaction used for hotspots
  // inside the tour, but driven by raw device tilt instead of a 3D
  // panorama projection (there's no panorama yet at this point). Only
  // engages where deviceorientation actually fires without a permission
  // prompt (Android Chrome); iOS requires a tap to grant motion-sensor
  // access, so there's no way to avoid an initial touch there anyway.
  var menuGazeCursorElement = document.querySelector('#menuGazeCursorEl');
  var MENU_GAZE_DWELL_MS = 3000;
  var MENU_GAZE_RADIUS_PX = 70;
  var MENU_GAZE_SENSITIVITY = 11; // px of cursor movement per degree of yaw/pitch change
  var MENU_GAZE_SMOOTHING = 0.18; // 0-1: lower = smoother/slower to follow, higher = snappier/twitchier

  var menuGazeSmoothedX = null;
  var menuGazeSmoothedY = null;

  var menuGazePointerX = null;
  var menuGazePointerY = null;
  var menuGazeBaseYaw = null;
  var menuGazeBasePitch = null;
  var menuGazeCurrentTarget = null;
  var menuGazeDwellStart = null;
  var menuGazeActive = false;

  // ---------------------------------------------------------------------
  // Startup calibration: rather than locking the "center" reference
  // (menuGazeBaseYaw/basePitch) to whichever single sensor sample happens
  // to arrive first — which could be mid-motion, e.g. the instant right
  // after the page loads and before the learner has actually settled the
  // phone into a steady landscape/eye-level pose ready for Cardboard —
  // collect samples and only lock once the signal looks genuinely
  // settled. This is what makes the crosshair's starting point reliable:
  // whatever pose the phone is ACTUALLY steady in becomes "forward",
  // instead of an arbitrary transient reading. See
  // tryLockMenuGazeCalibration() below for the exact stability check.
  // ---------------------------------------------------------------------
  var MENU_GAZE_CALIBRATION_STABLE_WINDOW_MS = 120; // only look at the most recent slice of samples
  var MENU_GAZE_CALIBRATION_STABLE_MIN_SAMPLES = 4;  // need at least this many readings inside that slice
  var MENU_GAZE_CALIBRATION_STABLE_THRESHOLD_DEG = 2; // max spread allowed within the slice to call it "settled"
  var MENU_GAZE_CALIBRATION_MAX_MS = 2500; // hard cap — average whatever we have rather than never locking

  var menuGazeCalibrating = true;
  var menuGazeCalibrationSamples = []; // [{ t, yaw, pitch }, ...]
  var menuGazeCalibrationStartTime = null;

  // ---------------------------------------------------------------------
  // Single-tick spike rejection: real head/phone motion can't cover more
  // than a few degrees between two consecutive deviceorientation ticks
  // (these fire many times a second), so a jump bigger than
  // MENU_GAZE_MAX_DEG_PER_TICK in one tick is almost always a sensor
  // glitch (compass re-acquiring, momentary magnetometer interference,
  // an alpha wraparound edge case) rather than genuine motion. Dropping
  // just that one sample and waiting for the next tick to confirm
  // filters these out without adding perceptible lag. Capped at
  // MENU_GAZE_MAX_REJECTED_TICKS in a row so a real fast motion (or
  // resuming after the tab was backgrounded) can never leave the cursor
  // permanently stuck.
  // ---------------------------------------------------------------------
  var MENU_GAZE_MAX_DEG_PER_TICK = 25;
  var MENU_GAZE_MAX_REJECTED_TICKS = 2;
  var menuGazeLastRawYaw = null;
  var menuGazeLastRawPitch = null;
  var menuGazeRejectedTicks = 0;

  var MENU_GAZE_SELECTOR = '#startTourBtn, #guideBtn, #exitBtn, #adminEditBtn, .popup-close, #adminLoginSubmit, .gaze-scroll-zone';
  var GAZE_SCROLL_SPEED_PX_PER_FRAME = 6; // shared by both the main-menu and in-tour gaze-scroll zones

  // Wrap-aware absolute angular difference in degrees (handles the
  // -180/180 seam so e.g. 179 vs -179 correctly reads as 2, not 358).
  function angularDiffDeg(a, b) {
    var d = a - b;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    return Math.abs(d);
  }

  // Mean of a set of angles in degrees, wrap-aware (a plain arithmetic
  // mean breaks near the -180/180 seam, e.g. averaging 179 and -179
  // naively gives ~0, which is 180 degrees away from the right answer).
  function circularMeanDeg(values) {
    var sinSum = 0, cosSum = 0;
    for (var i = 0; i < values.length; i++) {
      sinSum += Math.sin(values[i] * Math.PI / 180);
      cosSum += Math.cos(values[i] * Math.PI / 180);
    }
    return Math.atan2(sinSum, cosSum) * 180 / Math.PI;
  }

  function resetMenuGazeCalibration() {
    menuGazeCalibrating = true;
    menuGazeCalibrationSamples = [];
    menuGazeCalibrationStartTime = null;
    menuGazeBaseYaw = null;
    menuGazeBasePitch = null;
    menuGazeLastRawYaw = null;
    menuGazeLastRawPitch = null;
    menuGazeRejectedTicks = 0;
  }

  function finalizeMenuGazeCalibration(baseYaw, basePitch) {
    menuGazeBaseYaw = baseYaw;
    // Pitch (up/down tilt) has an absolute physical reference that yaw
    // doesn't: gravity. deviceOrientationToLookDirection() is built so
    // that pitch=0 corresponds exactly to "phone held vertically
    // upright, screen facing the learner, level with the horizon" —
    // i.e. standing straight and looking forward at eye level (see the
    // GYRO_Q1 comment near the top of this file). Pinning the reference
    // there — instead of to whatever pitch the phone actually happened
    // to settle at during calibration — means the crosshair's center
    // always corresponds to true eye level, even if the learner wasn't
    // holding the phone quite level yet when gyro first turned on (e.g.
    // still tilted down while they were reading the menu, before
    // raising it to Cardboard position): once they do bring it level,
    // the crosshair lands dead center as expected, rather than at
    // whatever off-level pose calibration happened to lock onto.
    // Yaw has no equivalent absolute reference — compass heading is
    // only meaningful relative to whichever way the learner happens to
    // be facing — so it still uses the settled/averaged value from
    // calibration, exactly as before.
    menuGazeBasePitch = 0;
    menuGazeCalibrating = false;
    menuGazeCalibrationSamples = [];
    menuGazePointerX = window.innerWidth / 2;
    menuGazePointerY = window.innerHeight / 2;
    menuGazeSmoothedX = menuGazePointerX;
    menuGazeSmoothedY = menuGazePointerY;
  }

  // Checks whether the most recent slice of calibration samples is
  // "settled" (low spread) and, if so, locks the baseline to its
  // average and returns true. Also force-locks (using the average of
  // everything collected so far) once MENU_GAZE_CALIBRATION_MAX_MS has
  // elapsed, so the cursor can never get stuck waiting forever for
  // stillness that never comes.
  function tryLockMenuGazeCalibration(nowMs) {
    var samples = menuGazeCalibrationSamples;
    var windowStart = nowMs - MENU_GAZE_CALIBRATION_STABLE_WINDOW_MS;
    var recent = [];
    for (var i = samples.length - 1; i >= 0; i--) {
      if (samples[i].t < windowStart) break;
      recent.unshift(samples[i]);
    }

    if (recent.length >= MENU_GAZE_CALIBRATION_STABLE_MIN_SAMPLES) {
      var yawVals = [], pitchVals = [];
      for (var r = 0; r < recent.length; r++) {
        yawVals.push(recent[r].yaw);
        pitchVals.push(recent[r].pitch);
      }
      var yawMean = circularMeanDeg(yawVals);
      var pitchSum = 0;
      for (var p = 0; p < pitchVals.length; p++) pitchSum += pitchVals[p];
      var pitchMean = pitchSum / pitchVals.length;

      var yawSpread = 0;
      for (var y = 0; y < yawVals.length; y++) {
        var yd = angularDiffDeg(yawVals[y], yawMean);
        if (yd > yawSpread) yawSpread = yd;
      }
      var pitchSpread = 0;
      for (var q = 0; q < pitchVals.length; q++) {
        var pd = Math.abs(pitchVals[q] - pitchMean);
        if (pd > pitchSpread) pitchSpread = pd;
      }

      if (yawSpread <= MENU_GAZE_CALIBRATION_STABLE_THRESHOLD_DEG &&
          pitchSpread <= MENU_GAZE_CALIBRATION_STABLE_THRESHOLD_DEG) {
        finalizeMenuGazeCalibration(yawMean, pitchMean);
        return true;
      }
    }

    if (menuGazeCalibrationStartTime !== null &&
        nowMs - menuGazeCalibrationStartTime >= MENU_GAZE_CALIBRATION_MAX_MS) {
      var allYaw = [], allPitch = [];
      for (var s = 0; s < samples.length; s++) {
        allYaw.push(samples[s].yaw);
        allPitch.push(samples[s].pitch);
      }
      var fallbackPitchSum = 0;
      for (var fp = 0; fp < allPitch.length; fp++) fallbackPitchSum += allPitch[fp];
      finalizeMenuGazeCalibration(circularMeanDeg(allYaw), allPitch.length ? fallbackPitchSum / allPitch.length : 0);
      return true;
    }

    return false;
  }

  function handleMenuDeviceOrientation(event) {
    if (!menuGazeActive) return;
    if (event.alpha == null || event.beta == null || event.gamma == null) return;

    // Reuse the same field-tested quaternion conversion the in-tour
    // camera uses (see the top of this file) rather than reading
    // alpha/beta directly — raw alpha/beta only behaves sensibly for one
    // specific way of holding the phone and ignores gamma and the
    // screen-angle correction entirely, which is what made the cursor
    // feel inverted / erratic / overly twitchy depending on how the
    // phone was actually being held.
    var screenAngle = getScreenAngle();
    var dir = deviceOrientationToLookDirection(event.alpha, event.beta, event.gamma, screenAngle);
    var yaw = Math.atan2(dir[0], -dir[2]) * 180 / Math.PI;
    var pitch = Math.asin(Math.max(-1, Math.min(1, dir[1]))) * 180 / Math.PI;

    // Startup calibration — see tryLockMenuGazeCalibration() above. The
    // crosshair stays pinned dead-center (set in startMenuGaze()) the
    // entire time this is true, so there's nothing to update yet; just
    // keep feeding samples in until the signal settles (or times out).
    if (menuGazeCalibrating) {
      var nowMs = performance.now();
      if (menuGazeCalibrationStartTime === null) menuGazeCalibrationStartTime = nowMs;
      menuGazeCalibrationSamples.push({ t: nowMs, yaw: yaw, pitch: pitch });
      if (!tryLockMenuGazeCalibration(nowMs)) return;
      // Calibration locked (using data that includes this very sample),
      // so this frame's delta would be ~0 anyway — let the next tick
      // pick up live tracking rather than duplicating that math here.
      menuGazeLastRawYaw = yaw;
      menuGazeLastRawPitch = pitch;
      return;
    }

    // Single-tick spike rejection — see the constants/comment above.
    // Runs on the live raw signal only, after calibration has locked.
    if (menuGazeLastRawYaw !== null && menuGazeRejectedTicks < MENU_GAZE_MAX_REJECTED_TICKS) {
      var jumpYaw = angularDiffDeg(yaw, menuGazeLastRawYaw);
      var jumpPitch = Math.abs(pitch - menuGazeLastRawPitch);
      if (jumpYaw > MENU_GAZE_MAX_DEG_PER_TICK || jumpPitch > MENU_GAZE_MAX_DEG_PER_TICK) {
        menuGazeRejectedTicks++;
        return; // treat as a sensor glitch; wait for the next tick to confirm
      }
    }
    menuGazeRejectedTicks = 0;
    menuGazeLastRawYaw = yaw;
    menuGazeLastRawPitch = pitch;

    // yaw wraps at -180/180 — normalize the delta to the shortest signed
    // distance so the cursor doesn't jump when crossing that seam.
    var deltaYaw = yaw - menuGazeBaseYaw;
    if (deltaYaw > 180) deltaYaw -= 360;
    if (deltaYaw < -180) deltaYaw += 360;
    var deltaPitch = pitch - menuGazeBasePitch;

    menuGazePointerX = window.innerWidth / 2 - deltaYaw * MENU_GAZE_SENSITIVITY;
    menuGazePointerY = window.innerHeight / 2 + deltaPitch * MENU_GAZE_SENSITIVITY;

    // When the CSS force-landscape rotation is active, the user is
    // holding the phone in physical portrait but perceiving the content
    // as landscape (because <html> is rotated 90° visually — see the
    // media query in style.css). What the user *perceives* as horizontal
    // (their left/right) corresponds to the phone's physical vertical
    // axis, and their perceived vertical corresponds to the phone's
    // physical horizontal axis: the two are swapped by exactly the
    // 90° CSS rotation.
    //
    // The yaw/pitch computed above are in the phone's own physical
    // frame — head-turn-left/right around the world's vertical axis
    // produces "yaw" (which the code previously mapped to physical-X,
    // i.e. horizontal on the portrait screen). But that horizontal on
    // the portrait screen is the user's perceived vertical after the
    // CSS rotation, which is why left/right head motion was showing up
    // as up/down cursor motion, and vice versa. Swap yaw↔pitch (and
    // adjust signs to keep the perceived motion direction correct)
    // whenever the rotation is active. The menuGazePointerX/Y values
    // stay in physical-portrait pixels either way, so findMenuGazedElement
    // (which compares against getBoundingClientRect, also in physical-
    // portrait pixels) doesn't need to change.
    if (isForceLandscapeRotationActive()) {
      menuGazePointerX = window.innerWidth / 2 + deltaPitch * MENU_GAZE_SENSITIVITY;
      menuGazePointerY = window.innerHeight / 2 - deltaYaw * MENU_GAZE_SENSITIVITY;
    }

    menuGazePointerX = Math.max(0, Math.min(window.innerWidth, menuGazePointerX));
    menuGazePointerY = Math.max(0, Math.min(window.innerHeight, menuGazePointerY));

    // Smooth the raw sensor-driven position with an exponential moving
    // average rather than snapping the cursor straight to it — sensor
    // noise (natural hand tremor, tiny orientation jitter) otherwise
    // reads as a jerky/shaky cursor even when the phone is held fairly
    // still. A lower MENU_GAZE_SMOOTHING value trails further behind the
    // raw signal (smoother but slightly laggier); a higher one tracks
    // more immediately (snappier but noisier).
    if (menuGazeSmoothedX === null) {
      menuGazeSmoothedX = menuGazePointerX;
      menuGazeSmoothedY = menuGazePointerY;
    } else {
      menuGazeSmoothedX += (menuGazePointerX - menuGazeSmoothedX) * MENU_GAZE_SMOOTHING;
      menuGazeSmoothedY += (menuGazePointerY - menuGazeSmoothedY) * MENU_GAZE_SMOOTHING;
    }

    updateMenuGazeCursorPosition();
  }

  function updateMenuGazeCursorPosition() {
    if (menuGazeSmoothedX == null) return;
    // Keep #gazeCursor's base position exactly as the stylesheet defines
    // it (left:50%; top:50%, i.e. dead-center) and shift it purely via a
    // pixel-based transform relative to that center point, rather than
    // computing an absolute left/top percentage by hand.
    //
    // That hand-computed-percentage approach was tried and measured
    // wrong: this tour force-rotates <html> via a CSS transform on
    // phones (see the force-landscape rule in style.css), and neither
    // window.innerWidth/innerHeight nor document.documentElement's
    // client/offset dimensions reliably matched the actual containing
    // block percentages resolve against in every browser tested — the
    // numbers came out inconsistent and occasionally exceeded 100%,
    // placing the cursor off-screen entirely.
    //
    // left:50%/top:50% is proven correct by construction (it's exactly
    // how #gazeCursor already behaves everywhere else in this tour, and
    // was directly measured to land at the true visual screen center
    // regardless of rotation). Offsetting from there with a plain
    // translate(dx, dy) — ordinary pixel deltas — sidesteps the
    // percentage/containing-block ambiguity entirely, since
    // window.innerWidth/innerHeight (used to compute deltaX/deltaY
    // below) are always the physical, correctly-oriented visual
    // viewport regardless of any CSS transform applied elsewhere.
    var deltaX = menuGazeSmoothedX - window.innerWidth / 2;
    var deltaY = menuGazeSmoothedY - window.innerHeight / 2;
    menuGazeCursorElement.style.left = '50%';
    menuGazeCursorElement.style.top = '50%';
    menuGazeCursorElement.style.marginLeft = '-20px';
    menuGazeCursorElement.style.marginTop = '-20px';
    // Whenever the force-landscape rotation is active (see that rule in
    // style.css — <html> gets a 90deg rotate() transform on narrow
    // phone-sized viewports), #gazeCursor inherits that rotation, so a
    // plain CSS transform on it composes with the ancestor's: translateX
    // ends up moving the element visually along the screen's *vertical*
    // axis and translateY along the horizontal, with a sign flip on one
    // axis. This was verified empirically against a known on-screen
    // element's actual rendered position (not derived analytically —
    // the exact composition of nested transforms was unreliable to
    // reason about from CSS transform math alone). When the rotation
    // isn't active (desktop/tablet, or a landscape phone wide enough to
    // skip the media query), no compensation is needed at all.
    if (isForceLandscapeRotationActive()) {
      menuGazeCursorElement.style.transform = 'translate(' + deltaY + 'px, ' + (-deltaX) + 'px)';
    } else {
      menuGazeCursorElement.style.transform = 'translate(' + deltaX + 'px, ' + deltaY + 'px)';
    }
  }

  function isForceLandscapeRotationActive() {
    return window.getComputedStyle(document.documentElement).transform !== 'none';
  }

  function isElementVisible(el) {
    if (el.offsetParent === null) return false; // display:none (or a display:none ancestor)
    var style = window.getComputedStyle(el);
    if (style.visibility === 'hidden') return false;
    if (parseFloat(style.opacity) === 0) return false;
    // Walk up looking for a hidden/zero-opacity ancestor too — e.g.
    // #adminLoginOverlay hides itself (and everything inside it, like
    // its close button) via opacity:0 + visibility:hidden rather than
    // display:none, which offsetParent alone doesn't catch, so a hidden
    // modal's buttons were still being treated as gaze-able "phantom"
    // targets sitting wherever that modal happens to be centered.
    var ancestor = el.parentElement;
    while (ancestor && ancestor !== document.body) {
      var ancestorStyle = window.getComputedStyle(ancestor);
      if (ancestorStyle.visibility === 'hidden') return false;
      if (parseFloat(ancestorStyle.opacity) === 0) return false;
      ancestor = ancestor.parentElement;
    }
    return true;
  }

  // Beyond just "not hidden", a gaze candidate must also not be visually
  // covered by something else stacked on top of it — e.g. a panorama
  // hotspot sitting underneath the main menu overlay, or a button behind
  // an open popup. Checking computed style alone (isElementVisible)
  // can't catch this, since the covered element is still technically
  // "visible" by every one of those properties; it's just painted behind
  // something else. document.elementFromPoint() returns whatever
  // element is topmost at a given screen point, which is exactly what's
  // needed here: sample a few points across the candidate's own
  // bounding box and confirm at least one of them actually resolves back
  // to the candidate (or one of its descendants, e.g. an icon inside a
  // button) rather than to whatever's stacked above it.
  function isElementTopmostAt(el, rect) {
    var points = [
      { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, // center
      { x: rect.left + 2, y: rect.top + 2 },                             // corners, in case
      { x: rect.right - 2, y: rect.top + 2 },                            // the center itself
      { x: rect.left + 2, y: rect.bottom - 2 },                          // happens to be
      { x: rect.right - 2, y: rect.bottom - 2 }                          // covered oddly
    ];
    for (var i = 0; i < points.length; i++) {
      var pt = points[i];
      if (pt.x < 0 || pt.y < 0 || pt.x > window.innerWidth || pt.y > window.innerHeight) continue;
      var topElement = document.elementFromPoint(pt.x, pt.y);
      if (topElement && (topElement === el || el.contains(topElement))) {
        return true;
      }
    }
    return false;
  }

  function findMenuGazedElement() {
    if (menuGazeSmoothedX == null) return null;
    var candidates = document.querySelectorAll(MENU_GAZE_SELECTOR);
    var closest = null;
    var closestDist = MENU_GAZE_RADIUS_PX;
    var GAZE_BOX_PADDING = 12; // extends a button's clickable area slightly past its visual edges

    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (!isElementVisible(el)) continue;
      var rect = el.getBoundingClientRect();
      if (!isElementTopmostAt(el, rect)) continue; // covered by something else (e.g. a panorama hotspot behind the menu overlay)

      // Anywhere inside the button's own bounding box (plus a small
      // padding margin) counts as gazing at it — not just points near
      // its exact center. Rectangular buttons like "Mulai"/"Panduan"
      // are wide, so a pure center-distance radius left dead zones near
      // their left/right edges that didn't register at all.
      var insideBox =
        menuGazeSmoothedX >= rect.left - GAZE_BOX_PADDING &&
        menuGazeSmoothedX <= rect.right + GAZE_BOX_PADDING &&
        menuGazeSmoothedY >= rect.top - GAZE_BOX_PADDING &&
        menuGazeSmoothedY <= rect.bottom + GAZE_BOX_PADDING;

      if (insideBox) {
        // Being inside the box always wins over a center-distance match
        // elsewhere, and ties between multiple overlapping boxes are
        // broken by whichever center is nearest, same as before.
        var elCenterX = rect.left + rect.width / 2;
        var elCenterY = rect.top + rect.height / 2;
        var dx = elCenterX - menuGazeSmoothedX;
        var dy = elCenterY - menuGazeSmoothedY;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (closest === null || dist < closestDist) {
          closestDist = dist;
          closest = el;
        }
      }
    }
    if (closest) return closest;

    // Fall back to the original center-distance radius check for small/
    // round targets (e.g. the × close icon) where "inside the box" is
    // too strict a requirement to feel natural.
    closestDist = MENU_GAZE_RADIUS_PX;
    for (var j = 0; j < candidates.length; j++) {
      var el2 = candidates[j];
      if (!isElementVisible(el2)) continue;
      var rect2 = el2.getBoundingClientRect();
      if (!isElementTopmostAt(el2, rect2)) continue;
      var elCenterX2 = rect2.left + rect2.width / 2;
      var elCenterY2 = rect2.top + rect2.height / 2;
      var dx2 = elCenterX2 - menuGazeSmoothedX;
      var dy2 = elCenterY2 - menuGazeSmoothedY;
      var dist2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
      if (dist2 < closestDist) {
        closestDist = dist2;
        closest = el2;
      }
    }
    return closest;
  }

  var menuGazeActiveScrollZone = null;
  var menuGazeRafHandle = null;
  function menuGazeLoop() {
    if (!menuGazeActive) {
      menuGazeRafHandle = null;
      return;
    }

    var target = findMenuGazedElement();
    var isScrollZone = target && target.classList.contains('gaze-scroll-zone');

    // Scroll zones act immediately and continuously while gazed at — no
    // 5-second dwell-to-confirm, since scrolling isn't a destructive
    // one-shot action the way opening a hotspot or submitting a quiz
    // answer is. See applyGazeScroll() below.
    if (menuGazeActiveScrollZone && menuGazeActiveScrollZone !== target) {
      menuGazeActiveScrollZone.classList.remove('gaze-active');
      menuGazeActiveScrollZone = null;
    }
    if (isScrollZone) {
      applyGazeScroll(target);
      target.classList.add('gaze-active');
      menuGazeActiveScrollZone = target;
      if (target !== menuGazeCurrentTarget) {
        menuGazeCurrentTarget = target;
        menuGazeCursorElement.classList.remove('gaze-active');
        setMenuGazeProgress(0);
      }
      menuGazeRafHandle = window.requestAnimationFrame(menuGazeLoop);
      return;
    }

    if (target !== menuGazeCurrentTarget) {
      menuGazeCurrentTarget = target;
      menuGazeDwellStart = target ? performance.now() : null;
      menuGazeCursorElement.classList.toggle('gaze-active', !!target);
      setMenuGazeProgress(0);
    } else if (target) {
      var elapsed = performance.now() - menuGazeDwellStart;
      var progress = Math.min(elapsed / MENU_GAZE_DWELL_MS, 1);
      setMenuGazeProgress(progress);

      if (progress >= 1) {
        target.click();
        menuGazeCurrentTarget = null;
        menuGazeDwellStart = null;
        menuGazeCursorElement.classList.remove('gaze-active');
        setMenuGazeProgress(0);
      }
    }

    menuGazeRafHandle = window.requestAnimationFrame(menuGazeLoop);
  }

  // Scrolls the nearest scrollable ancestor (the popup's content box) up
  // or down by a small fixed amount each frame, for as long as the
  // crosshair keeps dwelling on the zone.
  function applyGazeScroll(zoneElement) {
    var scrollable = zoneElement.parentElement
      ? zoneElement.parentElement.querySelector('.scrollable-popup-content')
      : null;
    if (!scrollable) return;
    var direction = zoneElement.dataset.gazeScrollDirection === 'up' ? -1 : 1;
    scrollable.scrollTop += direction * GAZE_SCROLL_SPEED_PX_PER_FRAME;
  }


  function setMenuGazeProgress(fraction) {
    var progressEl = menuGazeCursorElement.querySelector('.gaze-progress');
    if (!progressEl) return;
    var circumference = 113.1;
    progressEl.style.strokeDashoffset = String(circumference * (1 - fraction));
  }

  function startMenuGaze() {
    if (menuGazeActive) return;
    menuGazeActive = true;
    resetMenuGazeCalibration();
    menuGazeSmoothedX = null;
    menuGazeSmoothedY = null;
    menuGazeCursorElement.classList.add('visible');
    menuGazeCursorElement.classList.add('menu-context');
    menuGazeCursorElement.style.position = 'absolute';
    // Pin the crosshair to dead-center immediately and keep it there for
    // the whole calibration window (see tryLockMenuGazeCalibration()) —
    // this is the "titik awal jelas" (clear starting point) behavior:
    // whatever pose the phone actually settles into becomes the
    // reference "forward" direction once calibration locks, and the
    // crosshair visibly does not drift anywhere before that happens, so
    // a Cardboard user always has an unambiguous, motionless center to
    // start from.
    menuGazeCursorElement.style.left = '50%';
    menuGazeCursorElement.style.top = '50%';
    menuGazeCursorElement.style.marginLeft = '-20px';
    menuGazeCursorElement.style.marginTop = '-20px';
    menuGazeCursorElement.style.transform = 'translate(0px, 0px)';
    window.addEventListener('deviceorientation', handleMenuDeviceOrientation);
    if (menuGazeRafHandle == null) {
      menuGazeRafHandle = window.requestAnimationFrame(menuGazeLoop);
    }
  }

  function stopMenuGaze() {
    menuGazeActive = false;
    menuGazeCalibrating = false;
    menuGazeCursorElement.classList.remove('visible');
    menuGazeCursorElement.classList.remove('gaze-active');
    menuGazeCursorElement.classList.remove('menu-context');
    menuGazeCursorElement.style.position = '';
    menuGazeCursorElement.style.left = '';
    menuGazeCursorElement.style.top = '';
    menuGazeCursorElement.style.marginLeft = '';
    menuGazeCursorElement.style.marginTop = '';
    menuGazeCursorElement.style.transform = '';
    window.removeEventListener('deviceorientation', handleMenuDeviceOrientation);
    if (menuGazeRafHandle != null) {
      window.cancelAnimationFrame(menuGazeRafHandle);
      menuGazeRafHandle = null;
    }
  }

  // Only worth starting if deviceorientation actually fires without a
  // permission prompt — otherwise this silently does nothing on iOS,
  // which is expected (see the comment block above).
  if (window.DeviceOrientationEvent && !(typeof DeviceOrientationEvent.requestPermission === 'function')) {
    startMenuGaze();
  }

  // Show the main menu first and wait for the learner to click "Mulai"
  // before initializing the viewer and loading any panorama tiles.
  var mainMenuElement = document.querySelector('#mainMenu');
  var startTourBtnElement = document.querySelector('#startTourBtn');
  var guideBtnElement = document.querySelector('#guideBtn');
  var backToMenuBtnElement = document.querySelector('#backToMenuBtn');
  var tourStarted = false; // becomes true after the viewer has been created once

  startTourBtnElement.addEventListener('click', function() {
    mainMenuElement.classList.add('hidden');
    stopMenuGaze();
    enterFullscreenAutomatically();
    requestDeviceOrientationPermissionIfNeeded();
    if (tourStarted) {
      // Returning from the main menu to an already-running tour: just
      // reveal the pano UI again rather than re-creating the viewer.
      document.body.classList.remove('menu-active');
    } else {
      tourStarted = true;
      document.body.classList.remove('menu-active');
      initTour();
    }
  });

  // "Kembali ke Menu Utama" — pause the tour and show the main menu again
  // without tearing down the Marzipano viewer, so resuming is instant.
  if (backToMenuBtnElement) {
    backToMenuBtnElement.addEventListener('click', function() {
      mainMenuElement.classList.remove('hidden');
      document.body.classList.add('menu-active');
      if (window.pauseTourForMenu) window.pauseTourForMenu();
      startMenuGaze();
    });
  }

  // "Panduan" — shows a popup explaining the controls and hotspot icons.
  // Available directly from the main menu, before the tour has even
  // started, so it doesn't depend on initTour() having run yet.
  if (guideBtnElement) {
    guideBtnElement.addEventListener('click', function() {
      showGuidePopup();
    });
  }

  function showGuidePopup() {
    var overlay = document.createElement('div');
    overlay.classList.add('popup-overlay');
    overlay.classList.add('guide-popup');

    var box = document.createElement('div');
    box.classList.add('popup-box');
    box.classList.add('scrollable-popup-box');

    var closeBtn = document.createElement('div');
    closeBtn.classList.add('popup-close');
    closeBtn.innerHTML = '&times;';
    closeBtn.addEventListener('click', function() {
      document.body.removeChild(overlay);
    });

    var scrollContent = document.createElement('div');
    scrollContent.classList.add('scrollable-popup-content');
    scrollContent.innerHTML =
      '<h2 class="popup-title">Panduan Penggunaan</h2>' +
      '<div class="guide-section">' +
        '<h3>Kontrol Tampilan</h3>' +
        '<ul>' +
          '<li><strong>Geser layar (drag)</strong> — putar arah pandang dengan menyeret layar menggunakan jari atau mouse.</li>' +
          '<li><strong>Gyroscope</strong> — tombol di kanan atas, aktifkan untuk mengarahkan pandangan hanya dengan menggerakkan HP secara fisik. Pegang HP dengan posisi tegak normal (jangan diputar miring) — layar akan otomatis tampil landscape.</li>' +
          '<li><strong>Auto-rotate</strong> — tombol di kanan atas, membuat kamera berputar otomatis saat tidak ada interaksi.</li>' +
        '</ul>' +
      '</div>' +
      '<div class="guide-section">' +
        '<h3>Arti Ikon Hotspot</h3>' +
        '<ul class="guide-icon-list">' +
          '<li><span class="guide-icon-swatch materi-swatch"></span><strong>Materi</strong> — buka konten pembelajaran (teks &amp; gambar).</li>' +
          '<li><span class="guide-icon-swatch video-swatch"></span><strong>Video</strong> — putar video terkait ruangan tersebut.</li>' +
          '<li><span class="guide-icon-swatch quiz-swatch"></span><strong>Quiz</strong> — kerjakan pertanyaan singkat; hasilnya tercatat otomatis.</li>' +
          '<li><span class="guide-icon-swatch link-swatch"></span><strong>Panah navigasi</strong> — pindah ke ruangan/scene lain.</li>' +
        '</ul>' +
      '</div>' +
      '<div class="guide-section">' +
        '<h3>Gaze-to-Open (saat gyro aktif)</h3>' +
        '<p>Arahkan crosshair di tengah layar ke sebuah hotspot dan tahan selama 3 detik — hotspot akan terbuka otomatis tanpa perlu disentuh. Cara yang sama juga berlaku di dalam popup materi/video/quiz untuk memilih jawaban atau menutup popup. Arahkan crosshair ke pinggir atas/bawah popup ini untuk scroll baca konten lebih lanjut.</p>' +
      '</div>';

    box.appendChild(closeBtn);
    box.appendChild(scrollContent);
    box.appendChild(createScrollZoneElement('up'));
    box.appendChild(createScrollZoneElement('down'));

    overlay.appendChild(box);
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) {
        document.body.removeChild(overlay);
      }
    });
    document.body.appendChild(overlay);
  }

  // ---------------------------------------------------------------------
  // Gaze-scroll zones: thin strips pinned to the top/bottom edge of a
  // scrollable popup box. Dwelling the crosshair on one continuously
  // scrolls the popup's content in that direction — a hands-free
  // equivalent of dragging a scrollbar, needed because a Cardboard-style
  // user has no touchscreen access to scroll normally. These are picked
  // up automatically by both the main-menu gaze system and the in-tour
  // popup gaze system (see MENU_GAZE_SELECTOR / GAZE_POPUP_SELECTOR),
  // since both already gaze-select against a shared element list — the
  // only special handling needed is *what happens* on dwell, done here
  // via a continuous scroll rather than a one-shot .click().
  // ---------------------------------------------------------------------

  function createScrollZoneElement(direction) {
    var zone = document.createElement('div');
    zone.classList.add('gaze-scroll-zone');
    zone.classList.add('gaze-scroll-zone-' + direction);
    zone.dataset.gazeScrollDirection = direction;
    return zone;
  }

  // "Keluar" — ends the SCORM session (so Moodle records the attempt as
  // finished) and, where possible, closes the browser tab/window. Most
  // browsers only allow window.close() on windows that were opened by
  // script (e.g. a popup launched from Moodle's course page), so this
  // falls back to a friendly on-screen message asking the learner to
  // close the tab themselves.
  var exitBtnElement = document.querySelector('#exitBtn');
  if (exitBtnElement) {
    exitBtnElement.addEventListener('click', function() {
      if (!confirm('Keluar dari tur VR ini sekarang?')) return;
      if (window.ScormAPI) ScormAPI.terminate();
      window.close();
      // If window.close() was silently ignored (most browsers block it
      // for tabs not opened by script), let the learner know what to do.
      setTimeout(function() {
        showExitFallbackMessage();
      }, 300);
    });
  }

  function showExitFallbackMessage() {
    if (document.querySelector('.exit-fallback-overlay')) return;
    var overlay = document.createElement('div');
    overlay.classList.add('popup-overlay', 'exit-fallback-overlay');
    var box = document.createElement('div');
    box.classList.add('popup-box');
    box.innerHTML =
      '<h2 class="popup-title">Sesi Selesai</h2>' +
      '<p>Progres Anda sudah tersimpan. Anda bisa menutup tab/jendela browser ini sekarang, atau kembali ke Moodle secara manual.</p>';
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }

  // "Masuk sebagai Admin" — simple client-side login (id/password checked
  // in JavaScript) gating access to cms.html. This is NOT real security:
  // the credentials and check are visible to anyone who reads this file's
  // source. It only exists to prevent casual/accidental clicks into the
  // CMS from someone browsing the tour, not to protect it from anyone
  // determined to bypass it.
  var ADMIN_ID = 'admin';
  var ADMIN_PASSWORD = 'admin';

  var adminEditBtnElement = document.querySelector('#adminEditBtn');
  var adminLoginOverlay = document.querySelector('#adminLoginOverlay');
  var adminLoginClose = document.querySelector('#adminLoginClose');
  var adminLoginId = document.querySelector('#adminLoginId');
  var adminLoginPassword = document.querySelector('#adminLoginPassword');
  var adminLoginError = document.querySelector('#adminLoginError');
  var adminLoginSubmit = document.querySelector('#adminLoginSubmit');

  if (adminEditBtnElement) {
    adminEditBtnElement.addEventListener('click', function() {
      adminLoginId.value = '';
      adminLoginPassword.value = '';
      adminLoginError.textContent = '';
      adminLoginOverlay.classList.add('visible');
      adminLoginId.focus();
    });
  }

  function closeAdminLogin() {
    adminLoginOverlay.classList.remove('visible');
  }

  if (adminLoginClose) {
    adminLoginClose.addEventListener('click', closeAdminLogin);
  }
  if (adminLoginOverlay) {
    adminLoginOverlay.addEventListener('click', function(e) {
      if (e.target === adminLoginOverlay) closeAdminLogin();
    });
  }

  function attemptAdminLogin() {
    var id = adminLoginId.value.trim();
    var password = adminLoginPassword.value;
    if (id === ADMIN_ID && password === ADMIN_PASSWORD) {
      window.location.href = 'cms.html';
    } else {
      adminLoginError.textContent = 'ID atau password salah.';
      adminLoginPassword.value = '';
      adminLoginPassword.focus();
    }
  }

  if (adminLoginSubmit) {
    adminLoginSubmit.addEventListener('click', attemptAdminLogin);
  }
  if (adminLoginPassword) {
    adminLoginPassword.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') attemptAdminLogin();
    });
  }
  if (adminLoginId) {
    adminLoginId.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') adminLoginPassword.focus();
    });
  }

  // Automatically enter fullscreen as part of a user gesture (fullscreen
  // requests are rejected outside a direct user gesture, so this must
  // run synchronously from a click/touch handler — see the
  // document-wide "first interaction" listener below for where this
  // also gets triggered as early as possible, not just on "Mulai").
  //
  // Deliberately does NOT attempt screen.orientation.lock('landscape')
  // (removed — see git history / prior version's comment here for why):
  // depending on the device and exactly how it's being held at the
  // moment the lock call fires, a bare 'landscape' lock can resolve to
  // either landscape-primary or landscape-secondary, and once it
  // succeeds the viewport becomes genuinely native landscape — the CSS
  // "orientation: portrait" media query that drives the force-landscape
  // rotation trick in style.css then stops matching entirely, silently
  // switching the app onto a second, differently-behaved code path.
  // That inconsistency (which of the two landscape orientations a given
  // Android phone/browser happens to lock to) was the source of gyro
  // and layout sometimes coming out mirrored/rotated on some devices
  // and not others despite identical phone handling. The guide popup
  // already instructs the learner to keep the phone physically portrait
  // ("jangan diputar miring") the whole time, so there's never a
  // legitimate reason to rotate the OS-level orientation — relying on
  // the CSS trick alone, for every device, removes that inconsistency.
  function enterFullscreenAutomatically() {
    // iPhone Safari has no Fullscreen API support at all for arbitrary
    // elements (only <video> gets a native fullscreen player) — on that
    // browser specifically, screenfull.enabled is false and this is a
    // silent no-op every time, by design; there's no in-page workaround
    // for a real platform limitation. iPad Safari and every other
    // supported browser (Android Chrome, desktop) do support it
    // normally. See the dvh/dvw sizing in style.css for how the app
    // still makes the best use of whatever screen space iOS leaves
    // visible around its address bar when this can't run.
    if (window.screenfull && screenfull.enabled && !screenfull.isFullscreen) {
      var request = screenfull.request();
      if (request && typeof request.catch === 'function') {
        request.catch(function() {
          // Fullscreen request rejected (e.g. no active user gesture,
          // or an unsupported browser) — nothing else to fall back to.
        });
      }
    }
  }

  // iOS 13+ requires an explicit user-gesture-triggered permission prompt
  // before deviceorientation events will fire. Request it immediately on
  // the "Mulai" tap so it's ready if the learner later turns gyro on.
  var deviceOrientationPermissionGranted = !(
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission === 'function'
  );
  function requestDeviceOrientationPermissionIfNeeded() {
    if (deviceOrientationPermissionGranted) return;
    DeviceOrientationEvent.requestPermission().then(function(response) {
      deviceOrientationPermissionGranted = (response === 'granted');
    }).catch(function() {
      deviceOrientationPermissionGranted = false;
    });
  }

  function initTour() {

  // Initialize SCORM/LMS connection as early as possible so quiz progress
  // (restored from cmi.suspend_data) is available before hotspots render.
  ScormAPI.init();

  // Grab elements from DOM.
  var panoElement = document.querySelector('#pano');
  var sceneNameElement = document.querySelector('#titleBar .sceneName');
  var autorotateToggleElement = document.querySelector('#autorotateToggle');

  // Mobile/desktop and touch/no-touch classification has already been
  // done at startup (outside initTour(), near the top of this file) so
  // the pre-tour main menu and Panduan popup can also render with the
  // right styles.

  // Use tooltip fallback mode on IE < 11.
  if (bowser.msie && parseFloat(bowser.version) < 11) {
    document.body.classList.add('tooltip-fallback');
  }

  // Viewer options.
  var viewerOpts = {
    controls: {
      mouseViewMode: data.settings.mouseViewMode
    }
  };

  // ---------------------------------------------------------------------
  // A single, real Marzipano viewer — one set of scenes, one set of
  // hotspots, one gaze/interaction system. This is the only source of
  // truth for input; everything else (Split Screen VR's mirror panel)
  // is a purely visual copy of what this viewer renders, built in
  // initMirrorPanel() further down. An earlier version of this ran TWO
  // independent viewers (one per eye) with every hotspot duplicated and
  // click-synced between twins — it worked, but doubled texture/GPU
  // memory and WebGL context usage for every scene, which turned out to
  // be a real stability risk on real Android devices (see the
  // distortion try/catch below for the kind of failure that caused).
  // Rendering once and mirroring the pixels is both simpler and lighter.
  // ---------------------------------------------------------------------
  var viewer = new Marzipano.Viewer(panoElement, viewerOpts);

  // ---------------------------------------------------------------------
  // Barrel (pre-)distortion — a Cardboard viewer's lenses apply pincushion
  // distortion (magnification increasing toward the edges); pre-warping
  // the rendered image the opposite way (barrel) cancels this out so the
  // scene looks correct to the eye. Implemented as a simple WebGL
  // post-process: Marzipano renders normally into its own canvas (left
  // completely unmodified), and every frame that ONE canvas is used as a
  // texture input to two small WebGL programs — one drawing into the
  // main view's own distortion canvas (left "eye"), the other into the
  // mirror panel's distortion canvas (right "eye") — both sampling the
  // exact same source pixels, since there's only one real render to
  // mirror. Both only run while Split Screen VR is switched on (see
  // setSplitScreenActive() below); in normal mode the plain Marzipano
  // canvas is shown directly with no distortion, same as any regular
  // mobile 360 viewer.
  //
  // K1/K2 are the published reference coefficients for the official
  // Cardboard v1 viewer (k1=0.441, k2=0.156) — a reasonable default for
  // generic Cardboard-style viewers, though any specific commercial
  // viewer's own lenses may look subtly better or worse with different
  // values. There's no in-app calibration UI for this (yet) — someone
  // with a specific viewer's known k1/k2 could hand-edit these two
  // constants.
  //
  // DISTORTION_SCALE shrinks the warped image within its panel (leaving
  // a black margin on all sides) rather than letting it fill the panel
  // edge-to-edge — matching how reference Cardboard viewer apps
  // typically render (the usable, clearly-visible area through a
  // physical lens is smaller than the full rectangular screen region
  // allocated to that eye, so those apps pad it down rather than
  // stretching content into the corners). 1.0 = no shrinking (fills the
  // panel, the old behavior); smaller = smaller image, more margin.
  // ---------------------------------------------------------------------
  var DISTORTION_K1 = 0.441;
  var DISTORTION_K2 = 0.156;
  var DISTORTION_SCALE = 0.78;

  function createDistortionRenderer(targetCanvas) {
    var gl = targetCanvas.getContext('webgl') || targetCanvas.getContext('experimental-webgl');
    if (!gl) return null;

    var vsSource = [
      'attribute vec2 aPosition;',
      'varying vec2 vUv;',
      'void main() {',
      '  vUv = aPosition * 0.5 + 0.5;',
      '  gl_Position = vec4(aPosition, 0.0, 1.0);',
      '}'
    ].join('\n');

    var fsSource = [
      'precision mediump float;',
      'uniform sampler2D uTexture;',
      'uniform float uAspect;', // eye panel width/height, keeps the warp circular rather than elliptical
      'uniform float uK1;',
      'uniform float uK2;',
      'uniform float uScale;', // <1 shrinks the visible warped image within the panel, padding it with black margin
      'varying vec2 vUv;',
      'void main() {',
      '  vec2 d = vUv - 0.5;',
      '  d.x *= uAspect;',
      '  d /= uScale;',
      '  float r2 = dot(d, d);',
      '  float factor = 1.0 + uK1 * r2 + uK2 * r2 * r2;',
      '  vec2 warped = d * factor;',
      '  warped.x /= uAspect;',
      '  vec2 srcUv = warped + 0.5;',
      '  if (srcUv.x < 0.0 || srcUv.x > 1.0 || srcUv.y < 0.0 || srcUv.y > 1.0) {',
      '    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);',
      '  } else {',
      '    gl_FragColor = texture2D(uTexture, srcUv);',
      '  }',
      '}'
    ].join('\n');

    function compileShader(type, source) {
      var shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('Distortion shader compile error:', gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    }

    var vs = compileShader(gl.VERTEX_SHADER, vsSource);
    var fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return null;

    var program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('Distortion program link error:', gl.getProgramInfoLog(program));
      return null;
    }

    var positionLoc = gl.getAttribLocation(program, 'aPosition');
    var textureLoc = gl.getUniformLocation(program, 'uTexture');
    var aspectLoc = gl.getUniformLocation(program, 'uAspect');
    var k1Loc = gl.getUniformLocation(program, 'uK1');
    var k2Loc = gl.getUniformLocation(program, 'uK2');
    var scaleLoc = gl.getUniformLocation(program, 'uScale');

    var quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    var texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    var lastW = -1, lastH = -1;
    function resizeIfNeeded() {
      var w = targetCanvas.clientWidth;
      var h = targetCanvas.clientHeight;
      var dpr = Math.min(window.devicePixelRatio || 1, 2); // cap DPR: this renders twice (main + mirror) every frame already
      var pixelW = Math.max(1, Math.round(w * dpr));
      var pixelH = Math.max(1, Math.round(h * dpr));
      if (pixelW !== lastW || pixelH !== lastH) {
        targetCanvas.width = pixelW;
        targetCanvas.height = pixelH;
        lastW = pixelW;
        lastH = pixelH;
      }
      gl.viewport(0, 0, targetCanvas.width, targetCanvas.height);
    }

    // Safety net for silent failures: some browsers (notably Safari/
    // WebKit — see the drawImage() snapshot step in distortionLoop()
    // for the main fix this backstops) can produce a blank/black result
    // from texImage2D-ing a WebGL canvas without throwing any
    // exception, so the try/catch below can't detect it.
    //
    // IMPORTANT: gl.readPixels() forces a full GPU pipeline stall (CPU
    // waits for the GPU to finish and hand back real pixel data) —
    // confirmed by measurement to cut the whole app's frame rate from
    // ~60fps to ~11.5fps when this ran every 20 frames for the entire
    // session, which throttled the separate gaze/dwell-click
    // requestAnimationFrame loop badly enough that dwelling on a
    // hotspot barely progressed. A silent setup failure (the actual
    // thing this needs to catch) would already be visible in the very
    // first frames, so there's no need to keep checking indefinitely —
    // a handful of checks right after distortion starts, then stopping
    // for good, keeps the safety net for what it's actually for without
    // the ongoing cost.
    var blackCheckCount = 0;
    var consecutiveBlackChecks = 0;
    var BLACK_CHECK_EVERY_N_FRAMES = 15;
    var BLACK_CHECKS_BEFORE_GIVING_UP = 3;
    var MAX_TOTAL_BLACK_CHECKS = 6; // stop checking for good after this many (~6 * 15 frames ≈ a couple seconds at 60fps)
    var framesSinceBlackCheck = 0;
    function checkForBlackFrame() {
      if (blackCheckCount >= MAX_TOTAL_BLACK_CHECKS) return;
      framesSinceBlackCheck++;
      if (framesSinceBlackCheck < BLACK_CHECK_EVERY_N_FRAMES) return;
      framesSinceBlackCheck = 0;
      blackCheckCount++;
      var pixel = new Uint8Array(4);
      try {
        gl.readPixels(Math.floor(targetCanvas.width / 2), Math.floor(targetCanvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      } catch (e) {
        return; // can't read back on this device/browser — don't penalize for that alone
      }
      if (pixel[0] === 0 && pixel[1] === 0 && pixel[2] === 0) {
        consecutiveBlackChecks++;
      } else {
        consecutiveBlackChecks = 0;
      }
    }

    function render(sourceCanvas) {
      if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) return;
      resizeIfNeeded();
      if (targetCanvas.width === 0 || targetCanvas.height === 0) return;

      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.enableVertexAttribArray(positionLoc);
      gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
      } catch (e) {
        return; // source canvas not ready this frame; try again next frame
      }
      gl.uniform1i(textureLoc, 0);
      gl.uniform1f(aspectLoc, targetCanvas.width / targetCanvas.height);
      gl.uniform1f(k1Loc, DISTORTION_K1);
      gl.uniform1f(k2Loc, DISTORTION_K2);
      gl.uniform1f(scaleLoc, DISTORTION_SCALE);

      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      checkForBlackFrame();
    }

    return {
      render: render,
      isPersistentlyBlack: function() { return consecutiveBlackChecks >= BLACK_CHECKS_BEFORE_GIVING_UP; }
    };
  }

  var distortionCanvasMain = document.querySelector('#distortionCanvasMain');
  var distortionCanvasMirror = document.querySelector('#distortionCanvasMirror');
  var distortionRendererMain = null;
  var distortionRendererMirror = null;
  var distortionActive = false;

  // IMPORTANT: this whole block is defensive on purpose. Barrel
  // distortion is a nice-to-have visual correction, not something the
  // tour can't function without — but WebGL context creation/shader
  // compilation can fail in ways this code can't fully predict on every
  // real Android GPU/driver combination out there (context limits,
  // precision-qualifier quirks, low GPU memory, etc.), none of which
  // surfaced in software-rendered testing. Without this try/catch, any
  // such failure here would throw partway through initTour() and
  // silently abort ALL of the code after it — scenes, hotspots, and
  // gyro setup included. Falling back to the plain undistorted canvas
  // instead means the tour still works even when this optional visual
  // polish can't. Only actually created when Split Screen VR is first
  // turned on (see setSplitScreenActive()) — no need to spend a WebGL
  // context on this at all for someone who never uses split mode.
  function ensureDistortionRenderers() {
    if (distortionRendererMain || distortionRendererMirror) return; // already set up (or already tried)
    try {
      distortionRendererMain = createDistortionRenderer(distortionCanvasMain);
      distortionRendererMirror = createDistortionRenderer(distortionCanvasMirror);
    } catch (distortionSetupError) {
      console.error('Barrel distortion unavailable, falling back to undistorted view:', distortionSetupError);
      distortionRendererMain = null;
      distortionRendererMirror = null;
    }
    distortionActive = !!(distortionRendererMain && distortionRendererMirror);
    document.body.classList.toggle('distortion-active', distortionActive);
    document.body.classList.toggle('distortion-unavailable', !distortionActive);
  }

  // Intermediate 2D snapshot of the Marzipano canvas, refreshed once per
  // frame and shared by both distortion renderers below. Using a WebGL
  // canvas directly as a texImage2D source (which is what this used to
  // do) is a known cross-browser trouble spot — Safari/WebKit in
  // particular has been observed to silently hand back a blank/black
  // texture from that without throwing any exception, which is
  // invisible to a try/catch and was the leading suspect for real-device
  // reports of the whole panorama appearing solid black once Split
  // Screen VR turned on. drawImage()-ing a WebGL canvas onto an
  // ordinary 2D canvas, then sourcing the texture from *that* instead,
  // is the standard, broadly-reliable way to snapshot WebGL content
  // across browsers (this is how most cross-browser canvas-capture
  // libraries do it) — one extra CPU-side blit per frame, shared across
  // both the main and mirror distortion passes so it only happens once.
  var snapshotCanvas = document.createElement('canvas');
  var snapshotCtx = snapshotCanvas.getContext('2d');

  // Copies the single Marzipano canvas (post-warp) into both the main
  // view's and the mirror panel's distortion canvases every animation
  // frame. Marzipano's own render loop (internal) keeps panoElement's
  // canvas updated on its own schedule; this separate rAF loop just
  // re-samples whatever it currently shows, so it doesn't need to hook
  // into Marzipano's internals at all. Wrapped in try/catch per-frame
  // too (not just at setup) so a runtime WebGL hiccup (e.g. context
  // loss) degrades to "distortion stops updating" rather than crashing
  // the loop and everything after it. Only runs while Split Screen VR
  // is active (see setSplitScreenActive()) — no point re-sampling a
  // canvas nobody's compositing when the mirror panel is hidden anyway.
  var distortionRafHandle = null;
  function distortionLoop() {
    try {
      var marzipanoCanvas = panoElement.querySelector('canvas');
      if (marzipanoCanvas && marzipanoCanvas.width > 0 && marzipanoCanvas.height > 0) {
        if (snapshotCanvas.width !== marzipanoCanvas.width || snapshotCanvas.height !== marzipanoCanvas.height) {
          snapshotCanvas.width = marzipanoCanvas.width;
          snapshotCanvas.height = marzipanoCanvas.height;
        }
        snapshotCtx.drawImage(marzipanoCanvas, 0, 0);
        if (distortionRendererMain) distortionRendererMain.render(snapshotCanvas);
        if (distortionRendererMirror) distortionRendererMirror.render(snapshotCanvas);
      }

      // Safety net: if the distortion output has been confirmed solid
      // black for several seconds running (checked inside render()
      // above), something is silently wrong in a way no exception
      // caught — fall back to the plain undistorted canvas rather than
      // leaving the learner stuck looking at black indefinitely.
      var stuckBlack =
        (distortionRendererMain && distortionRendererMain.isPersistentlyBlack()) ||
        (distortionRendererMirror && distortionRendererMirror.isPersistentlyBlack());
      if (stuckBlack) {
        console.error('Barrel distortion producing solid black output for several seconds, disabling and falling back to undistorted view.');
        distortionRendererMain = null;
        distortionRendererMirror = null;
        document.body.classList.remove('distortion-active');
        document.body.classList.add('distortion-unavailable');
      }
    } catch (distortionRenderError) {
      console.error('Barrel distortion render failed, stopping distortion (undistorted view still works):', distortionRenderError);
      distortionRendererMain = null;
      distortionRendererMirror = null;
      document.body.classList.remove('distortion-active');
      document.body.classList.add('distortion-unavailable');
    }
    if (splitScreenActive) {
      distortionRafHandle = window.requestAnimationFrame(distortionLoop);
    } else {
      distortionRafHandle = null;
    }
  }

  // Collected across every scene's link hotspots so their locked/unlocked
  // visual state can be refreshed in one pass whenever a quiz is passed
  // (see maybeMarkTourCompleted, called after every quiz submission).
  var allLinkHotspotRefreshers = [];

  var scenes = data.scenes.map(function(sceneData) {
    var urlPrefix = "tiles";
    var source = Marzipano.ImageUrlSource.fromString(
      urlPrefix + "/" + sceneData.id + "/{z}/{f}/{y}/{x}.jpg",
      { cubeMapPreviewUrl: urlPrefix + "/" + sceneData.id + "/preview.jpg" });
    var geometry = new Marzipano.CubeGeometry(sceneData.levels);
    var limiter = Marzipano.RectilinearView.limit.traditional(sceneData.faceSize, 100*Math.PI/180, 120*Math.PI/180);
    var view = new Marzipano.RectilinearView(sceneData.initialViewParameters, limiter);
    var scene = viewer.createScene({
      source: source,
      geometry: geometry,
      view: view,
      pinFirstLevel: true
    });

    // All gaze-activatable hotspots in this scene (yaw/pitch + the DOM
    // element to "click" once the gaze dwell timer completes, and once
    // Split Screen VR is on, the ghost pin mirrored alongside it — see
    // initMirrorPanel()). Populated below as each hotspot type is created.
    var gazeHotspots = [];

    function addHotspot(yaw, pitch, buildFn) {
      var element = buildFn(scene);
      scene.hotspotContainer().createHotspot(element, { yaw: yaw, pitch: pitch });
      gazeHotspots.push({ yaw: yaw, pitch: pitch, element: element });
      return element;
    }

    // Create link hotspots.
    sceneData.linkHotspots.forEach(function(hotspot) {
      addHotspot(hotspot.yaw, hotspot.pitch, function() {
        return createLinkHotspotElement(hotspot, sceneData);
      });
    });

    // Create info hotspots.
    sceneData.infoHotspots.forEach(function(hotspot) {
      addHotspot(hotspot.yaw, hotspot.pitch, function() {
        return createInfoHotspotElement(hotspot);
      });
    });

    // Create materi (learning content) hotspots.
    (sceneData.materiHotspots || []).forEach(function(hotspot) {
      addHotspot(hotspot.yaw, hotspot.pitch, function(sceneObj) {
        return createMateriHotspotElement(hotspot, sceneObj);
      });
    });

    // Create video hotspots.
    (sceneData.videoHotspots || []).forEach(function(hotspot) {
      addHotspot(hotspot.yaw, hotspot.pitch, function(sceneObj) {
        return createVideoHotspotElement(hotspot, sceneObj);
      });
    });

    // Create quiz hotspots.
    (sceneData.quizHotspots || []).forEach(function(hotspot) {
      addHotspot(hotspot.yaw, hotspot.pitch, function(sceneObj) {
        return createQuizHotspotElement(hotspot, sceneData, sceneObj);
      });
    });

    // Create the Settings hotspot — see openSettingsPopup()/
    // createSettingsHotspotElement() above for why this has to be a
    // pano-anchored hotspot rather than a fixed screen overlay. Placed
    // 180° behind whichever direction this scene initially faces (yaw
    // wraps naturally in Marzipano, so no need to normalize into a
    // particular range), pitch level with the horizon.
    var settingsYaw = sceneData.initialViewParameters.yaw + Math.PI;
    var settingsPitch = 0;
    addHotspot(settingsYaw, settingsPitch, function(sceneObj) {
      return createSettingsHotspotElement(sceneObj, settingsYaw, settingsPitch);
    });

    return {
      data: sceneData,
      scene: scene,
      view: view,
      gazeHotspots: gazeHotspots
    };
  });

  // Set up autorotate, if enabled.
  var autorotate = Marzipano.autorotate({
    yawSpeed: 0.03,
    targetPitch: 0,
    targetFov: Math.PI/2
  });
  if (data.settings.autorotateEnabled) {
    autorotateToggleElement.classList.add('enabled');
  }

  // Set handler for autorotate toggle.
  autorotateToggleElement.addEventListener('click', toggleAutorotate);

  // Fullscreen is entered automatically (triggered from the "Mulai"
  // button's user gesture in enterFullscreenAutomatically(), before
  // initTour() runs) rather than via a manual toggle button. Track class
  // state so existing CSS spacing rules (which key off fullscreen-enabled
  // vs fullscreen-disabled) keep working without a visible button.
  if (screenfull.enabled) {
    document.body.classList.add('fullscreen-enabled');
    screenfull.on('change', function() {
      if (!screenfull.isFullscreen) {
        document.body.classList.remove('fullscreen-enabled');
        document.body.classList.add('fullscreen-disabled');
      }
    });
  } else {
    document.body.classList.add('fullscreen-disabled');
  }

  // DOM elements for view controls (movement arrows). These buttons have
  // been removed from the UI — navigation is drag/gyro-only now — but the
  // registration code is kept guarded behind an existence check in case
  // the buttons are ever reintroduced in index.html.
  var viewUpElement = document.querySelector('#viewUp');
  var viewDownElement = document.querySelector('#viewDown');
  var viewLeftElement = document.querySelector('#viewLeft');
  var viewRightElement = document.querySelector('#viewRight');
  var viewInElement = document.querySelector('#viewIn');
  var viewOutElement = document.querySelector('#viewOut');

  // Dynamic parameters for controls.
  var velocity = 0.7;
  var friction = 3;

  // Associate view controls with elements, only if present in the DOM
  // (viewControlButtons is false in data.settings, so these are
  // typically absent — kept for compatibility with older data.js files
  // that might still reference them).
  var controls = viewer.controls();
  if (viewUpElement)    controls.registerMethod('upElement',    new Marzipano.ElementPressControlMethod(viewUpElement,     'y', -velocity, friction), true);
  if (viewDownElement)  controls.registerMethod('downElement',  new Marzipano.ElementPressControlMethod(viewDownElement,   'y',  velocity, friction), true);
  if (viewLeftElement)  controls.registerMethod('leftElement',  new Marzipano.ElementPressControlMethod(viewLeftElement,   'x', -velocity, friction), true);
  if (viewRightElement) controls.registerMethod('rightElement', new Marzipano.ElementPressControlMethod(viewRightElement,  'x',  velocity, friction), true);
  if (viewInElement)    controls.registerMethod('inElement',    new Marzipano.ElementPressControlMethod(viewInElement,  'zoom', -velocity, friction), true);
  if (viewOutElement)   controls.registerMethod('outElement',   new Marzipano.ElementPressControlMethod(viewOutElement, 'zoom',  velocity, friction), true);

  // ---------------------------------------------------------------------
  // Gyroscope (device orientation) control.
  //
  // Marzipano's control-method system is built around applying continuous
  // velocity to a view parameter, which doesn't fit gyro well (gyro gives
  // an absolute device attitude, not a velocity). Instead we read the raw
  // deviceorientation event and set the *currently active* scene's view
  // parameters directly, gated by a toggle button. Tracking the active
  // view (rather than a single view captured at startup) is what makes
  // this behave correctly across scene switches.
  // ---------------------------------------------------------------------
  var gyroToggleElement = document.querySelector('#gyroToggle');
  var gyroEnabled = false;
  var gyroActiveScene = scenes[0];
  var gyroBaseViewYaw = null;   // view.yaw captured when gyro is (re)calibrated,
  var gyroBaseDeviceYaw = null; // and the raw device yaw at that same instant —
                                 // together these let handleDeviceOrientation scale
                                 // the *delta* since calibration (see GYRO_SENSITIVITY)
                                 // while still preserving the view direction at the
                                 // exact moment gyro turns on, instead of snapping.
  var gyroLastDeviceYaw = null;

  function currentSceneView() {
    return gyroActiveScene ? gyroActiveScene.view : null;
  }

  // Gain applied on top of the raw 1:1 device-orientation mapping so a
  // given head turn moves the camera further — makes look-around feel
  // snappier/more responsive, and means less physical head rotation is
  // needed to see around the full 360° space (also more comfortable for
  // extended Cardboard use, since your neck's real rotation range is
  // limited). Applied to the *delta* from wherever gyro was calibrated,
  // not the absolute device reading, so "preserve the current view when
  // gyro turns on" still holds exactly. 1.0 would be strict 1:1;
  // kept modest (not larger) to avoid feeling twitchy/uncomfortable.
  var GYRO_SENSITIVITY = 1.25;

  function handleDeviceOrientation(event) {
    if (!gyroEnabled) return;
    if (event.alpha == null || event.beta == null || event.gamma == null) return;

    var view = currentSceneView();
    if (!view) return;

    var screenAngle = getScreenAngle();
    var dir = deviceOrientationToLookDirection(event.alpha, event.beta, event.gamma, screenAngle);

    // dir is in a Y-up, right-handed world (three.js convention), which
    // matches Marzipano's own spherical convention closely enough that
    // yaw = atan2(x, -z) and pitch = asin(y) (see RectilinearView's
    // screenToCoordinates in vendor/marzipano.js for the equivalent math
    // Marzipano itself uses).
    //
    // Pitch is negated: confirmed by real-device Cardboard testing that
    // tilting your head up moved the view down and vice versa (yaw/
    // left-right was already correct) — this branch of the quaternion
    // math had never actually run with a real nonzero screenAngle
    // before now (the old CSS-force-landscape design always fed
    // screenAngle=0 into this same function, so a sign issue specific
    // to true landscape orientation was never exercised until real
    // Cardboard testing this build).
    var deviceYaw = Math.atan2(dir[0], -dir[2]);
    var devicePitch = -Math.asin(Math.max(-1, Math.min(1, dir[1])));
    // Manual escape hatch (see gyroDirectionInverted declaration above)
    // in case the best-effort iOS screenAngle correction above doesn't
    // fully fix real-device gyro direction — pitch specifically, since
    // that's the axis already found inverted once before (on Android).
    if (gyroDirectionInverted) {
      devicePitch = -devicePitch;
    }

    if (gyroBaseViewYaw === null) {
      // Capture both the view direction and the raw device yaw at the
      // moment gyro turns on, so the *delta* from here can be scaled by
      // GYRO_SENSITIVITY while still preserving the current view
      // direction at this exact instant (rather than snapping).
      var current = view.parameters();
      gyroBaseViewYaw = current.yaw;
      gyroBaseDeviceYaw = deviceYaw;
    }

    var deltaYaw = deviceYaw - gyroBaseDeviceYaw;
    // Normalize to the shortest signed distance so a wrap across the
    // -180/180 seam doesn't produce a huge jump.
    if (deltaYaw > Math.PI) deltaYaw -= 2 * Math.PI;
    if (deltaYaw < -Math.PI) deltaYaw += 2 * Math.PI;

    var newYaw = gyroBaseViewYaw + deltaYaw * GYRO_SENSITIVITY;
    // Pitch has an absolute physical reference (level with the horizon,
    // i.e. phone held vertically upright — see the pitch=0 discussion
    // near GYRO_Q1 above), so the gain applies directly around that
    // fixed zero point rather than needing a calibration delta the way
    // yaw does.
    var newPitch = Math.max(-Math.PI/2, Math.min(Math.PI/2, devicePitch * GYRO_SENSITIVITY));

    view.setParameters({ yaw: newYaw, pitch: newPitch });

    gyroLastDeviceYaw = deviceYaw;
  }

  window.addEventListener('deviceorientation', handleDeviceOrientation);

  function enableGyro() {
    gyroEnabled = true;
    gyroBaseViewYaw = null; // recompute calibration relative to current view
    gyroBaseDeviceYaw = null;
    gyroToggleElement.classList.add('enabled');
    // Gyro and autorotate/drag would otherwise fight for control of
    // yaw/pitch. Clearing the 'enabled' class here too (not just
    // stopping the actual movement) keeps the button's own state
    // truthful — autorotateEnabled defaults to true in data.js, so
    // without this the button still displayed/reported "on" the whole
    // time gyro was overriding it, which both looked wrong and made
    // toggleAutorotate() branch on stale state the first time it was
    // pressed afterward.
    stopAutorotate();
    autorotateToggleElement.classList.remove('enabled');
    controls.disableMethod('mouseViewDrag');
    startGazeLoop();
  }

  function disableGyro() {
    gyroEnabled = false;
    gyroToggleElement.classList.remove('enabled');
    controls.enableMethod('mouseViewDrag');
    stopGazeLoop();
  }

  function toggleGyro() {
    if (!deviceOrientationPermissionGranted) {
      // Permission was requested on the "Mulai" tap but may not have
      // resolved yet, or the device/browser doesn't support gyro at all.
      requestDeviceOrientationPermissionIfNeeded();
      return;
    }
    if (gyroEnabled) {
      disableGyro();
    } else {
      enableGyro();
    }
  }

  gyroToggleElement.addEventListener('click', toggleGyro);

  // Only show the gyro button where deviceorientation is actually
  // available (i.e. essentially just mobile devices).
  if (window.DeviceOrientationEvent) {
    document.body.classList.add('gyro-available');
  }

  // ---------------------------------------------------------------------
  // "Settings" hotspot — gives a Cardboard-style user (no touchscreen
  // access once the phone is in the headset) a gaze-reachable way to
  // trigger the same three things that otherwise only exist as
  // touch-only fixed-position buttons: "Menu Utama" (top-left),
  // Auto-Rotate, and Gyroscope (both top-right). Those three buttons
  // themselves are untouched and keep working exactly as before for
  // touch/desktop use; this hotspot/popup just exposes the same actions
  // to gaze-dwell as well.
  //
  // This has to be a pano-anchored hotspot (via openHotspotModal, same
  // as materi/video/quiz), NOT a fixed-position screen overlay: the
  // in-tour crosshair always sits at the exact center of the screen —
  // it's the *camera* that moves when the learner turns their head, via
  // view.setParameters() in handleDeviceOrientation() above — so a
  // screen-fixed element (anchored to the viewport, not the panorama)
  // could never end up under it no matter which way anyone looked. An
  // earlier version of this got that backwards and was gaze-unreachable
  // as a result. Anchoring it to the panorama instead means turning to
  // look at it moves it toward screen-center exactly like every other
  // hotspot.
  //
  // Placed at initialViewParameters.yaw + 180° in whichever scene is
  // loaded (see the scene-building loop below), pitch ~0 — i.e. directly
  // behind the direction the learner is already facing when a scene
  // loads, so it never blocks the main view but is easy to find by
  // turning around, similar to a "menu behind you" convention common in
  // other VR apps.
  //
  // IMPORTANT caveat: choosing to turn OFF Gyroscope here ends gaze
  // interaction entirely (disableGyro() stops the gaze loop — see its
  // definition above), and choosing Auto-Rotate while gyro is on does
  // the same thing as a side effect of toggleAutorotate()'s conflict
  // fix just above. Both are deliberate — the alternative would be
  // silently preventing an action the button plainly offers — but it
  // does mean a learner who reaches either of those from inside a
  // Cardboard headset has no gaze-based way back afterward, only touch.
  // "Menu Utama" and turning Gyroscope/Auto-Rotate *on* have no such
  // issue.
  // ---------------------------------------------------------------------
  function openSettingsPopup(sceneObj, yaw, pitch) {
    var content = document.createElement('div');

    var title = document.createElement('h2');
    title.classList.add('popup-title');
    title.textContent = 'Pengaturan';
    content.appendChild(title);

    var popup = openHotspotModal(sceneObj, yaw, pitch, content, 'settings-popup');

    var menuBtn = document.createElement('a');
    menuBtn.href = 'javascript:void(0)';
    menuBtn.classList.add('settings-action-btn');
    menuBtn.innerHTML =
      '<img class="settings-action-icon icon-img" src="img/left.png" alt="">' +
      '<span class="settings-action-label">Menu Utama</span>';
    menuBtn.addEventListener('click', function() {
      popup.close();
      // Reuse the exact same handler as the existing top-left button
      // rather than duplicating its logic here.
      if (backToMenuBtnElement) backToMenuBtnElement.click();
    });
    content.appendChild(menuBtn);

    var autoBtn = document.createElement('a');
    autoBtn.href = 'javascript:void(0)';
    autoBtn.classList.add('settings-action-btn');
    var autoOn = autorotateToggleElement.classList.contains('enabled');
    autoBtn.classList.toggle('settings-action-on', autoOn);
    autoBtn.innerHTML =
      '<img class="settings-action-icon icon-img" src="img/' + (autoOn ? 'pause' : 'play') + '.png" alt="">' +
      '<span class="settings-action-label">Auto-Rotate</span>' +
      '<span class="settings-action-status">' + (autoOn ? 'Aktif' : 'Nonaktif') + '</span>';
    autoBtn.addEventListener('click', function() {
      toggleAutorotate();
      popup.close();
    });
    content.appendChild(autoBtn);

    var gyroBtn = document.createElement('a');
    gyroBtn.href = 'javascript:void(0)';
    gyroBtn.classList.add('settings-action-btn');
    var gyroOn = gyroEnabled;
    gyroBtn.classList.toggle('settings-action-on', gyroOn);
    gyroBtn.innerHTML =
      '<img class="settings-action-icon icon-img" src="img/' + (gyroOn ? 'pause' : 'play') + '.png" alt="">' +
      '<span class="settings-action-label">Gyroscope</span>' +
      '<span class="settings-action-status">' + (gyroOn ? 'Aktif' : 'Nonaktif') + '</span>';
    gyroBtn.addEventListener('click', function() {
      toggleGyro();
      popup.close();
    });
    content.appendChild(gyroBtn);

    var splitBtn = document.createElement('a');
    splitBtn.href = 'javascript:void(0)';
    splitBtn.classList.add('settings-action-btn');
    var splitOn = splitScreenActive;
    splitBtn.classList.toggle('settings-action-on', splitOn);
    splitBtn.innerHTML =
      '<img class="settings-action-icon icon-img" src="img/' + (splitOn ? 'collapse' : 'expand') + '.png" alt="">' +
      '<span class="settings-action-label">Split Screen VR</span>' +
      '<span class="settings-action-status">' + (splitOn ? 'Aktif' : 'Nonaktif') + '</span>';
    splitBtn.addEventListener('click', function() {
      setSplitScreenActive(!splitScreenActive);
      popup.close();
    });
    content.appendChild(splitBtn);

    // Manual escape hatch for gyro direction (see gyroDirectionInverted
    // declaration near getScreenAngle() above) — flips pitch immediately,
    // no reload or recalibration needed. Exists mainly for iOS, where
    // the automatic correction above is a best-effort guess that
    // couldn't be verified on real hardware before shipping.
    var flipBtn = document.createElement('a');
    flipBtn.href = 'javascript:void(0)';
    flipBtn.classList.add('settings-action-btn');
    flipBtn.classList.toggle('settings-action-on', gyroDirectionInverted);
    flipBtn.innerHTML =
      '<img class="settings-action-icon icon-img" src="img/up.png" alt="">' +
      '<span class="settings-action-label">Balik Arah Gyro</span>' +
      '<span class="settings-action-status">' + (gyroDirectionInverted ? 'Aktif' : 'Nonaktif') + '</span>';
    flipBtn.addEventListener('click', function() {
      gyroDirectionInverted = !gyroDirectionInverted;
      popup.close();
    });
    content.appendChild(flipBtn);
  }

  function createSettingsHotspotElement(sceneObj, yaw, pitch) {
    var wrapper = document.createElement('div');
    wrapper.classList.add('hotspot');
    wrapper.classList.add('settings-hotspot');

    wrapper.innerHTML =
      '<div class="settings-hotspot-icon">' +
        '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
          '<circle cx="12" cy="12" r="3"></circle>' +
          '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>' +
        '</svg>' +
      '</div>';

    var tooltip = document.createElement('div');
    tooltip.classList.add('hotspot-tooltip');
    tooltip.innerHTML = 'Pengaturan';
    wrapper.appendChild(tooltip);

    wrapper.addEventListener('click', function() {
      openSettingsPopup(sceneObj, yaw, pitch);
    });

    stopTouchAndScrollEventPropagation(wrapper);
    return wrapper;
  }

  // ---------------------------------------------------------------------
  // Gaze cursor + dwell-to-activate hotspots.
  //
  // While gyro is active, a crosshair is shown at the center of the
  // screen. Each animation frame, every hotspot in the current scene is
  // projected to screen coordinates via view.coordinatesToScreen({yaw,
  // pitch}) and checked against a small radius around the crosshair. If
  // the gaze stays on the same hotspot for GAZE_DWELL_MS, that hotspot's
  // element is programmatically clicked (opening its popup) just as if
  // the learner had tapped it.
  // ---------------------------------------------------------------------
  var GAZE_DWELL_MS = 3000;
  var GAZE_RADIUS_PX = 70; // how close a hotspot's screen position must be to the crosshair
                            // (hotspot chips themselves are ~48-56px wide, so this needs to
                            // comfortably exceed that radius or the gaze essentially never lands)

  var gazeCursorElement = document.querySelector('#gazeCursor');
  var gazeProgressElement = document.querySelector('#gazeCursor .gaze-progress');
  var gazeRafHandle = null;
  var gazeCurrentTarget = null;   // the gazeHotspot object currently being dwelled on
  var gazeDwellStart = null;

  function findGazedHotspot() {
    // While any popup/modal is open (quiz, materi, video, guide, admin
    // login, settings, etc.), prioritize gaze-selecting whatever 2D HTML
    // element is directly under the crosshair — e.g. a quiz answer
    // button — over the 3D panorama hotspot projection used the rest of
    // the time. This is what lets "look at an answer, dwell to select"
    // work inside popups.
    var popupTarget = findGazedPopupElement();
    if (popupTarget) {
      updateGazeDebugOverlay('popup element: ' + popupTarget.element.className);
      return popupTarget;
    }

    var view = currentSceneView();
    var hotspots = gyroActiveScene ? gyroActiveScene.gazeHotspots : null;
    if (!view || !hotspots || hotspots.length === 0) {
      updateGazeDebugOverlay('no view or no hotspots in this scene (count: ' + (hotspots ? hotspots.length : 'n/a') + ')');
      return null;
    }

    var centerX = panoElement.clientWidth / 2;
    var centerY = panoElement.clientHeight / 2;
    var closest = null;
    var closestDist = GAZE_RADIUS_PX;
    var debugLines = ['center: ' + centerX.toFixed(0) + ',' + centerY.toFixed(0) + ' (pano ' + panoElement.clientWidth + 'x' + panoElement.clientHeight + ')'];

    for (var i = 0; i < hotspots.length; i++) {
      var hs = hotspots[i];
      var screenPos = view.coordinatesToScreen({ yaw: hs.yaw, pitch: hs.pitch });
      if (!screenPos || screenPos.x == null || screenPos.y == null) {
        debugLines.push('#' + i + ': behind camera');
        continue;
      }

      // Confirm the hotspot's own element is actually what's painted at
      // its projected screen point — if a popup happens to be open and
      // stacked on top, this correctly excludes the hotspot rather than
      // letting an invisible/covered 3D hotspot still register as
      // gaze-able.
      //
      // The cover check has to be done in *viewport* coordinates,
      // because document.elementFromPoint uses the viewport coord space,
      // which getBoundingClientRect() also returns (with the browser
      // already accounting for the element's on-screen position).
      var elementRect = hs.element.getBoundingClientRect();
      if (elementRect.width === 0 && elementRect.height === 0) {
        debugLines.push('#' + i + ': zero-size (hidden by marzipano)');
        continue;
      }
      var elementCenterVX = elementRect.left + elementRect.width / 2;
      var elementCenterVY = elementRect.top + elementRect.height / 2;
      var topElement = document.elementFromPoint(elementCenterVX, elementCenterVY);
      if (!topElement || !(topElement === hs.element || hs.element.contains(topElement))) {
        debugLines.push('#' + i + ': covered by another element');
        continue;
      }

      var dx = screenPos.x - centerX;
      var dy = screenPos.y - centerY;
      var dist = Math.sqrt(dx * dx + dy * dy);
      debugLines.push('#' + i + ': (' + screenPos.x.toFixed(0) + ',' + screenPos.y.toFixed(0) + ') dist=' + dist.toFixed(0));

      if (dist < closestDist) {
        closestDist = dist;
        closest = hs;
      }
    }
    debugLines.push('CLOSEST: ' + (closest ? closestDist.toFixed(0) + 'px (within ' + GAZE_RADIUS_PX + 'px radius)' : 'none within ' + GAZE_RADIUS_PX + 'px'));
    updateGazeDebugOverlay(debugLines.join('\n'));

    if (!closest) return null;
    return { element: closest.element, isScrollZone: false };
  }

  // On-screen debug readout for gaze detection — shows live hotspot
  // screen-projection coordinates and distances without needing a
  // connected DevTools session. Enable via ?gazedebug=1 in the URL.
  //
  // This reuses the scene-name chip (#titleBar .sceneName) — an element
  // already proven visible in every screenshot so far — rather than
  // creating a new element, since prior attempts at a dedicated overlay
  // element weren't showing up for reasons not yet diagnosed (possibly
  // related to the force-landscape CSS transform, possibly something
  // else). Piggybacking on a known-good element removes that variable
  // entirely so we can see whether findGazedHotspot() is even running.
  function updateGazeDebugOverlay(text) {
    if (!window.GAZE_DEBUG) return;
    sceneNameElement.textContent = '[GAZE] ' + text.replace(/\n/g, ' | ');
    sceneNameElement.style.maxWidth = '90vw';
    sceneNameElement.style.whiteSpace = 'normal';
  }

  // Selectable elements inside popups that gaze-dwell should be able to
  // "click": quiz answer choices, retry buttons, and the close button —
  // basically anything the learner would otherwise tap.
  var GAZE_POPUP_SELECTOR = '.quiz-choice-btn:not(.disabled), .popup-close, .gaze-scroll-zone, .settings-action-btn';

  function findGazedPopupElement() {
    // Popups now come in two shapes: materi/video/quiz/settings are
    // Popups now come in two shapes: materi/video/quiz/settings are
    // Marzipano hotspots (a bare .popup-box, no .popup-overlay wrapper,
    // positioned in 3D space so it pans with the panorama); guide/
    // exit-fallback still use the older full-screen .popup-overlay
    // wrapper and are only ever opened from the main menu. Checking
    // inside #viewport for .popup-box covers the tour case; the guide/
    // login overlays live outside #viewport entirely and are handled by
    // the separate main-menu gaze system, not this one.
    var viewportEl = document.querySelector('#viewport');
    var openBox = viewportEl ? viewportEl.querySelector('.popup-box') : document.querySelector('.popup-box');
    if (!openBox) return null;

    var viewportRect = viewportEl ? viewportEl.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    var centerX = viewportRect.left + viewportRect.width / 2;
    var centerY = viewportRect.top + viewportRect.height / 2;

    // Rather than only checking whatever element sits exactly under the
    // crosshair's center point (document.elementFromPoint), find the
    // *closest* selectable element within GAZE_RADIUS_PX — the same
    // radius-based approach used for 3D panorama hotspots. This matters
    // because popup buttons like "Tutup" or the close (×) icon usually
    // sit away from the popup's visual center (bottom or top-right
    // corner), so a learner dwelling on them wouldn't have the screen's
    // exact center point land on the button otherwise.
    var candidates = openBox.querySelectorAll(GAZE_POPUP_SELECTOR);
    var closest = null;
    var closestIsBoxMatch = false;
    var closestDist = GAZE_RADIUS_PX;
    var GAZE_BOX_PADDING = 12; // extends a button's clickable area slightly past its visual edges

    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (!isElementVisible(el)) continue;
      var rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue; // not actually visible
      if (!isElementTopmostAt(el, rect)) continue; // covered by something else stacked above it

      // Anywhere inside the element's own bounding box (plus a small
      // padding margin) counts as a match, same rationale as
      // findMenuGazedElement(): wide rectangular buttons otherwise have
      // dead zones near their edges under a pure center-distance check.
      var insideBox =
        centerX >= rect.left - GAZE_BOX_PADDING &&
        centerX <= rect.right + GAZE_BOX_PADDING &&
        centerY >= rect.top - GAZE_BOX_PADDING &&
        centerY <= rect.bottom + GAZE_BOX_PADDING;

      var elCenterX = rect.left + rect.width / 2;
      var elCenterY = rect.top + rect.height / 2;
      var dx = elCenterX - centerX;
      var dy = elCenterY - centerY;
      var dist = Math.sqrt(dx * dx + dy * dy);

      if (insideBox) {
        // A box match always outranks a radius-only match, and among box
        // matches the nearest center wins.
        if (!closestIsBoxMatch || dist < closestDist) {
          closestDist = dist;
          closest = el;
          closestIsBoxMatch = true;
        }
      } else if (!closestIsBoxMatch && dist < closestDist) {
        closestDist = dist;
        closest = el;
      }
    }

    if (!closest) return null;
    return {
      element: closest,
      isScrollZone: closest.classList.contains('gaze-scroll-zone')
    };
  }

  var gazeActiveScrollZone = null;
  function gazeLoop() {
    if (!gyroEnabled) {
      gazeRafHandle = null;
      return;
    }

    var target = findGazedHotspot();
    var targetElement = target ? target.element : null;
    var currentElement = gazeCurrentTarget ? gazeCurrentTarget.element : null;
    var isScrollZone = !!(target && target.isScrollZone);

    // Scroll zones act immediately and continuously while gazed at — see
    // the matching logic and comment in menuGazeLoop() for why this
    // skips the normal dwell-to-click flow.
    if (gazeActiveScrollZone && gazeActiveScrollZone !== targetElement) {
      gazeActiveScrollZone.classList.remove('gaze-active');
      gazeActiveScrollZone = null;
    }
    if (isScrollZone) {
      applyGazeScroll(targetElement);
      targetElement.classList.add('gaze-active');
      gazeActiveScrollZone = targetElement;
      if (targetElement !== currentElement) {
        gazeCurrentTarget = target;
        gazeCursorElement.classList.remove('gaze-active');
        setGazeProgress(0);
      }
      gazeRafHandle = window.requestAnimationFrame(gazeLoop);
      return;
    }

    if (targetElement !== currentElement) {
      // Gaze moved to a different hotspot/element (or to empty space) —
      // reset dwell. Compared by .element rather than object identity,
      // since findGazedPopupElement() builds a fresh wrapper object each
      // call even when the learner is still looking at the same button.
      gazeCurrentTarget = target;
      gazeDwellStart = target ? performance.now() : null;
      gazeCursorElement.classList.toggle('gaze-active', !!target);
      setGazeProgress(0);
    } else if (target) {
      var elapsed = performance.now() - gazeDwellStart;
      var progress = Math.min(elapsed / GAZE_DWELL_MS, 1);
      setGazeProgress(progress);

      if (progress >= 1) {
        // Dwell complete — activate the hotspot, then reset so the same
        // hotspot needs a fresh dwell before it can trigger again.
        target.element.click();
        gazeCurrentTarget = null;
        gazeDwellStart = null;
        gazeCursorElement.classList.remove('gaze-active');
        setGazeProgress(0);
      }
    }

    gazeRafHandle = window.requestAnimationFrame(gazeLoop);
  }

  function setGazeProgress(fraction) {
    // Animate the ring via stroke-dashoffset: fully offset (empty) at 0,
    // fully drawn (full ring) at 1. Circumference matches the SVG circle
    // defined in index.html (r=18 -> circumference ~113.1).
    var circumference = 113.1;
    gazeProgressElement.style.strokeDashoffset = String(circumference * (1 - fraction));
  }

  function startGazeLoop() {
    gazeCursorElement.classList.add('visible');
    gazeCurrentTarget = null;
    gazeDwellStart = null;
    setGazeProgress(0);
    if (gazeRafHandle == null) {
      gazeRafHandle = window.requestAnimationFrame(gazeLoop);
    }
  }

  function stopGazeLoop() {
    gazeCursorElement.classList.remove('visible');
    gazeCursorElement.classList.remove('gaze-active');
    gazeCurrentTarget = null;
    gazeDwellStart = null;
    setGazeProgress(0);
    if (gazeRafHandle != null) {
      window.cancelAnimationFrame(gazeRafHandle);
      gazeRafHandle = null;
    }
  }

  function sanitize(s) {
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;');
  }

  function switchScene(scene) {
    stopAutorotate();
    scene.view.setParameters(scene.data.initialViewParameters);
    scene.scene.switchTo();
    startAutorotate();
    updateSceneName(scene);
    gyroActiveScene = scene;
    gyroBaseViewYaw = null; // recompute calibration against the new scene's view
    gyroBaseDeviceYaw = null;
    buildGhostPinsForActiveScene();
  }

  function updateSceneName(scene) {
    sceneNameElement.innerHTML = sanitize(scene.data.name);
  }

  function startAutorotate() {
    if (!autorotateToggleElement.classList.contains('enabled')) {
      return;
    }
    viewer.startMovement(autorotate);
    viewer.setIdleMovement(3000, autorotate);
  }

  function stopAutorotate() {
    viewer.stopMovement();
    viewer.setIdleMovement(Infinity);
  }

  // Exposed so the "Kembali ke Menu Utama" button (wired up outside
  // initTour(), since it must also work before the tour has started) can
  // pause all background activity without tearing down the viewer.
  window.pauseTourForMenu = function() {
    stopAutorotate();
    if (gyroEnabled) {
      disableGyro();
    }
  };

  function toggleAutorotate() {
    if (autorotateToggleElement.classList.contains('enabled')) {
      autorotateToggleElement.classList.remove('enabled');
      stopAutorotate();
    } else {
      // Gyro and autorotate both drive view.setParameters() every frame
      // (gyro via handleDeviceOrientation, autorotate via its own
      // movement loop) — running both at once means they fight for
      // control and the view jitters unpredictably. enableGyro() already
      // stops autorotate when gyro turns on; this is the same rule in
      // the other direction, and matters more now that autorotate is
      // reachable via the gaze-based settings popup as well as touch —
      // previously that combination was only reachable by touching the
      // autorotate button while gyro was already on, i.e. never, in a
      // real Cardboard session with no touchscreen access.
      if (gyroEnabled) {
        disableGyro();
      }
      autorotateToggleElement.classList.add('enabled');
      startAutorotate();
    }
  }

  function createLinkHotspotElement(hotspot, sourceSceneData) {

    // Create wrapper element to hold icon and tooltip.
    var wrapper = document.createElement('div');
    wrapper.classList.add('hotspot');
    wrapper.classList.add('link-hotspot');

    // Create image element.
    var icon = document.createElement('img');
    icon.src = 'img/link.png';
    icon.classList.add('link-hotspot-icon');

    // Set rotation transform.
    var transformProperties = [ '-ms-transform', '-webkit-transform', 'transform' ];
    for (var i = 0; i < transformProperties.length; i++) {
      var property = transformProperties[i];
      icon.style[property] = 'rotate(' + hotspot.rotation + 'rad)';
    }

    // Add click event handler. Moving forward (to a scene later in the
    // tour's scene order) is gated on every quiz in the *current* scene
    // having been passed. Moving backward (to an earlier scene) is always
    // allowed, so learners can freely revisit rooms they've already done.
    var isMovingForward = getSceneOrderIndex(hotspot.target) > getSceneOrderIndex(sourceSceneData.id);
    function refreshLockedState() {
      if (isMovingForward && !LearningEngine.isSceneQuizComplete(sourceSceneData)) {
        wrapper.classList.add('link-hotspot-locked');
      } else {
        wrapper.classList.remove('link-hotspot-locked');
      }
    }
    refreshLockedState();
    allLinkHotspotRefreshers.push(refreshLockedState);

    wrapper.addEventListener('click', function() {
      refreshLockedState(); // re-check in case a quiz was just passed
      if (isMovingForward && !LearningEngine.isSceneQuizComplete(sourceSceneData)) {
        showQuizGateMessage();
        return;
      }
      switchScene(findSceneById(hotspot.target));
    });

    // Prevent touch and scroll events from reaching the parent element.
    // This prevents the view control logic from interfering with the hotspot.
    stopTouchAndScrollEventPropagation(wrapper);

    // Create tooltip element.
    var tooltip = document.createElement('div');
    tooltip.classList.add('hotspot-tooltip');
    tooltip.classList.add('link-hotspot-tooltip');
    tooltip.innerHTML = findSceneDataById(hotspot.target).name;

    wrapper.appendChild(icon);
    wrapper.appendChild(tooltip);

    return wrapper;
  }

  // Brief toast telling the learner they must pass the scene's quiz(zes)
  // before they can move on, shown when a gated link hotspot is clicked.
  //
  // Always shown inside #viewport (the one real, interactive layer).
  // When Split Screen VR is on, also cloned into #mirrorPanel so it's
  // readable through both lenses of a real Cardboard viewer — a single
  // toast centered on the full document.body width would otherwise land
  // exactly on the seam between the two panels and appear split in half
  // (unreadable through either lens). The clone is static (no live sync
  // needed) since a toast's content never changes after it's created.
  function showGateToast(message) {
    if (document.querySelector('.gate-toast')) return; // avoid stacking multiple toasts

    var containers = [document.querySelector('#viewport')];
    if (document.body.classList.contains('split-screen-active')) {
      containers.push(document.querySelector('#mirrorPanel'));
    }

    var toasts = containers.map(function(container) {
      if (!container) return null;
      var toast = document.createElement('div');
      toast.classList.add('gate-toast');
      toast.innerHTML = message;
      container.appendChild(toast);
      return toast;
    }).filter(Boolean);

    if (toasts.length === 0) return;

    setTimeout(function() {
      toasts.forEach(function(t) { t.classList.add('visible'); });
    }, 10);

    setTimeout(function() {
      toasts.forEach(function(t) { t.classList.remove('visible'); });
      setTimeout(function() {
        toasts.forEach(function(t) { if (t.parentNode) t.parentNode.removeChild(t); });
      }, 300);
    }, 3000);
  }

  function showQuizGateMessage() {
    showGateToast('Selesaikan quiz di ruangan ini dengan benar sebelum lanjut ke ruangan berikutnya.');
  }

  // Toast used when materi/video prerequisites for a quiz aren't done yet.
  function showPrerequisiteGateMessage(status) {
    var parts = [];
    if (status.materiRemaining > 0) {
      parts.push(status.materiRemaining + ' materi');
    }
    if (status.videoRemaining > 0) {
      parts.push(status.videoRemaining + ' video');
    }
    showGateToast('Baca/tonton dulu ' + parts.join(' dan ') + ' di ruangan ini sebelum mengerjakan quiz.');
  }

  function createInfoHotspotElement(hotspot) {

    // Create wrapper element to hold icon and tooltip.
    var wrapper = document.createElement('div');
    wrapper.classList.add('hotspot');
    wrapper.classList.add('info-hotspot');

    // Create hotspot/tooltip header.
    var header = document.createElement('div');
    header.classList.add('info-hotspot-header');

    // Create image element.
    var iconWrapper = document.createElement('div');
    iconWrapper.classList.add('info-hotspot-icon-wrapper');
    var icon = document.createElement('img');
    icon.src = 'img/info.png';
    icon.classList.add('info-hotspot-icon');
    iconWrapper.appendChild(icon);

    // Create title element.
    var titleWrapper = document.createElement('div');
    titleWrapper.classList.add('info-hotspot-title-wrapper');
    var title = document.createElement('div');
    title.classList.add('info-hotspot-title');
    title.innerHTML = hotspot.title;
    titleWrapper.appendChild(title);

    // Create close element.
    var closeWrapper = document.createElement('div');
    closeWrapper.classList.add('info-hotspot-close-wrapper');
    var closeIcon = document.createElement('img');
    closeIcon.src = 'img/close.png';
    closeIcon.classList.add('info-hotspot-close-icon');
    closeWrapper.appendChild(closeIcon);

    // Construct header element.
    header.appendChild(iconWrapper);
    header.appendChild(titleWrapper);
    header.appendChild(closeWrapper);

    // Create text element.
    var text = document.createElement('div');
    text.classList.add('info-hotspot-text');
    text.innerHTML = hotspot.text;

    // Place header and text into wrapper element.
    wrapper.appendChild(header);
    wrapper.appendChild(text);

    // Create a modal for the hotspot content to appear on mobile mode.
    var modal = document.createElement('div');
    modal.innerHTML = wrapper.innerHTML;
    modal.classList.add('info-hotspot-modal');
    document.body.appendChild(modal);

    var toggle = function() {
      wrapper.classList.toggle('visible');
      modal.classList.toggle('visible');
    };

    // Show content when hotspot is clicked.
    wrapper.querySelector('.info-hotspot-header').addEventListener('click', toggle);

    // Hide content when close icon is clicked.
    modal.querySelector('.info-hotspot-close-wrapper').addEventListener('click', toggle);

    // Prevent touch and scroll events from reaching the parent element.
    // This prevents the view control logic from interfering with the hotspot.
    stopTouchAndScrollEventPropagation(wrapper);

    return wrapper;
  }

  // ---------------------------------------------------------------------
  // Shared modal overlay helper used by materi, video and quiz hotspots.
  // Creates a full-screen overlay containing whatever contentElement is
  // passed in, with a close button and backdrop-click-to-close behavior.
  // ---------------------------------------------------------------------
  // Opens a popup that behaves like a hotspot itself: it's created via
  // scene.hotspotContainer().createHotspot() at the same yaw/pitch as the
  // triggering hotspot, so it's part of the 3D panorama scene rather than
  // a fixed 2D screen overlay. Panning/rotating the view (drag or gyro)
  // moves the popup along with everything else in the scene, and it can
  // be covered by / cover other hotspots, exactly like the original
  // request called for. No backdrop is used — the live panorama stays
  // visible and interactive everywhere outside the popup box itself.
  function openHotspotModal(sceneObj, yaw, pitch, contentElement, extraClass) {
    var box = document.createElement('div');
    box.classList.add('popup-box');
    box.classList.add('hotspot-popup-box');
    // Same scrollable structure showGuidePopup() uses: the box itself
    // doesn't scroll (overflow:hidden via .scrollable-popup-box), a
    // .scrollable-popup-content wrapper around the real content does,
    // and two edge strips let gaze-dwell scroll it. Materi text, a long
    // quiz question list, or a video's description can all end up
    // taller than the popup, and this used to have no gaze-scroll
    // affordance at all — a Cardboard user with no touch access simply
    // couldn't reach anything below the fold in these three popup
    // types, only in the separate guide popup.
    box.classList.add('scrollable-popup-box');
    if (extraClass) box.classList.add(extraClass);

    var closeBtn = document.createElement('div');
    closeBtn.classList.add('popup-close');
    closeBtn.innerHTML = '&times;';

    var scrollContent = document.createElement('div');
    scrollContent.classList.add('scrollable-popup-content');
    scrollContent.appendChild(contentElement);

    box.appendChild(closeBtn);
    box.appendChild(scrollContent);
    box.appendChild(createScrollZoneElement('up'));
    box.appendChild(createScrollZoneElement('down'));

    var hotspotInstance = sceneObj.hotspotContainer().createHotspot(box, { yaw: yaw, pitch: pitch });

    function close() {
      sceneObj.hotspotContainer().destroyHotspot(hotspotInstance);
    }
    closeBtn.addEventListener('click', close);

    // Popups opened this way don't stop drag-to-look or gyro panning
    // (unlike the old full-screen overlay, there's no backdrop to
    // capture those gestures), so the learner can still look around
    // freely with the popup open — including panning the popup itself
    // out of view and back, since it's pinned to the panorama.
    stopTouchAndScrollEventPropagation(box);

    return { element: box, close: close };
  }

  // ---------------------------------------------------------------------
  // Materi (learning content) hotspot: a pin that, when clicked, opens a
  // popup with a title, optional image, and rich text content.
  // ---------------------------------------------------------------------
  function openMateriPopup(sceneObj, hotspot, wrapperEl) {
    var content = document.createElement('div');
    content.classList.add('materi-popup-content');

    var titleEl = document.createElement('h2');
    titleEl.classList.add('popup-title');
    titleEl.innerHTML = hotspot.title || 'Materi';
    content.appendChild(titleEl);

    if (hotspot.image) {
      var img = document.createElement('img');
      img.src = hotspot.image;
      img.classList.add('materi-popup-image');
      img.onerror = function() { img.style.display = 'none'; };
      content.appendChild(img);
    }

    var textEl = document.createElement('div');
    textEl.classList.add('materi-popup-text');
    textEl.innerHTML = hotspot.text || '';
    content.appendChild(textEl);

    openHotspotModal(sceneObj, hotspot.yaw, hotspot.pitch, content, 'materi-popup');

    // Opening the popup counts as "having read" the materi — this is
    // what unblocks the scene's quiz once every materi/video is done.
    LearningEngine.markMateriViewed(hotspot.id);
    if (wrapperEl) wrapperEl.classList.add('prereq-viewed');
  }

  function createMateriHotspotElement(hotspot, sceneObj) {
    var wrapper = document.createElement('div');
    wrapper.classList.add('hotspot');
    wrapper.classList.add('materi-hotspot');

    var icon = document.createElement('img');
    icon.src = 'img/info.png';
    icon.classList.add('materi-hotspot-icon');
    wrapper.appendChild(icon);

    var tooltip = document.createElement('div');
    tooltip.classList.add('hotspot-tooltip');
    tooltip.innerHTML = hotspot.title || 'Materi';
    wrapper.appendChild(tooltip);

    if (LearningEngine.isMateriViewed(hotspot.id)) {
      wrapper.classList.add('prereq-viewed');
    }

    wrapper.addEventListener('click', function() {
      openMateriPopup(sceneObj, hotspot, wrapper);
    });

    stopTouchAndScrollEventPropagation(wrapper);
    return wrapper;
  }

  // ---------------------------------------------------------------------
  // Video hotspot: a pin that opens a popup with an embedded video
  // (YouTube/Vimeo iframe embed, or a direct mp4 file via <video>).
  // ---------------------------------------------------------------------
  function openVideoPopup(sceneObj, hotspot, wrapperEl) {
    var content = document.createElement('div');
    content.classList.add('video-popup-content');

    var titleEl = document.createElement('h2');
    titleEl.classList.add('popup-title');
    titleEl.innerHTML = hotspot.title || 'Video';
    content.appendChild(titleEl);

    var videoWrapper = document.createElement('div');
    videoWrapper.classList.add('video-embed-wrapper');

    if (hotspot.videoType === 'file') {
      var video = document.createElement('video');
      video.src = hotspot.videoUrl;
      video.controls = true;
      video.autoplay = true;
      // iOS Safari otherwise hijacks <video autoplay> into its native
      // fullscreen player the moment it starts, which would yank the
      // learner completely out of the VR/stereo view. playsinline (plus
      // the older webkit-prefixed attribute some iOS versions still
      // check) keeps it embedded in the popup instead, matching how it
      // already behaves on Android/Chrome (a no-op there either way, so
      // this doesn't change Android behavior at all).
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      // Deliberately not forcing muted=true to work around iOS's
      // unmuted-autoplay block — that would silently strip audio from
      // every training video on iOS by default, which is worse than
      // just letting autoplay fail there. When iOS blocks it, the
      // learner sees the same controls=true play button as anyone
      // whose browser blocks autoplay for any other reason; nothing
      // else about the popup depends on autoplay having actually
      // started.
      video.classList.add('video-embed');
      video.addEventListener('ended', function() {
        LearningEngine.markVideoViewed(hotspot.id);
        if (wrapperEl) wrapperEl.classList.add('prereq-viewed');
      });
      // If the file is missing, the wrong path, or otherwise fails to
      // load, 'ended' will never fire — without this fallback the
      // scene's quiz (and every "next scene" link gated behind it)
      // would be permanently unreachable with no way to proceed. This
      // also matters beyond placeholder content: the same deadlock
      // would happen in production if a video file is accidentally
      // missing or mistyped, so opening the popup still counts as
      // "watched" here too, same as the embed/iframe case below.
      video.addEventListener('error', function() {
        LearningEngine.markVideoViewed(hotspot.id);
        if (wrapperEl) wrapperEl.classList.add('prereq-viewed');
      });
      videoWrapper.appendChild(video);
    } else {
      // Default: treat as an embeddable iframe URL (YouTube/Vimeo embed link).
      var iframe = document.createElement('iframe');
      iframe.src = hotspot.videoUrl;
      iframe.classList.add('video-embed');
      iframe.setAttribute('frameborder', '0');
      iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture');
      iframe.setAttribute('allowfullscreen', '');
      videoWrapper.appendChild(iframe);
    }

    content.appendChild(videoWrapper);

    if (hotspot.description) {
      var descEl = document.createElement('div');
      descEl.classList.add('video-popup-description');
      descEl.innerHTML = hotspot.description;
      content.appendChild(descEl);
    }

    openHotspotModal(sceneObj, hotspot.yaw, hotspot.pitch, content, 'video-popup');

    // For embedded iframes (YouTube/Vimeo) we can't reliably detect
    // playback completion without that platform's JS API, so opening
    // the video counts as "watched" — same rule as materi hotspots.
    // File videos (video.src) additionally get marked on natural end,
    // above, but marking here too means a re-open still counts even
    // if the learner already watched to completion in a prior session.
    if (hotspot.videoType !== 'file') {
      LearningEngine.markVideoViewed(hotspot.id);
      if (wrapperEl) wrapperEl.classList.add('prereq-viewed');
    }
  }

  function createVideoHotspotElement(hotspot, sceneObj) {
    var wrapper = document.createElement('div');
    wrapper.classList.add('hotspot');
    wrapper.classList.add('video-hotspot');

    var icon = document.createElement('img');
    icon.src = 'img/play.png';
    icon.classList.add('video-hotspot-icon');
    wrapper.appendChild(icon);

    var tooltip = document.createElement('div');
    tooltip.classList.add('hotspot-tooltip');
    tooltip.innerHTML = hotspot.title || 'Video';
    wrapper.appendChild(tooltip);

    if (LearningEngine.isVideoViewed(hotspot.id)) {
      wrapper.classList.add('prereq-viewed');
    }

    wrapper.addEventListener('click', function() {
      openVideoPopup(sceneObj, hotspot, wrapper);
    });

    stopTouchAndScrollEventPropagation(wrapper);
    return wrapper;
  }

  // ---------------------------------------------------------------------
  // Quiz hotspot: a pin that opens a popup quiz, gated on every materi
  // and video hotspot in the same scene having been opened first.
  // Answers are tracked via LearningEngine (learning-engine.js), which
  // persists progress and reports the combined score back to Moodle via
  // ScormAPI (scorm-api.js).
  // ---------------------------------------------------------------------
  function createQuizHotspotElement(hotspot, sceneData, sceneObj) {
    var wrapper = document.createElement('div');
    wrapper.classList.add('hotspot');
    wrapper.classList.add('quiz-hotspot');

    var icon = document.createElement('img');
    icon.src = 'img/info.png';
    icon.classList.add('quiz-hotspot-icon');
    wrapper.appendChild(icon);

    var badge = document.createElement('div');
    badge.classList.add('quiz-hotspot-badge');
    badge.innerHTML = 'Q';
    wrapper.appendChild(badge);

    var tooltip = document.createElement('div');
    tooltip.classList.add('hotspot-tooltip');
    tooltip.innerHTML = hotspot.title || 'Quiz';
    wrapper.appendChild(tooltip);

    function refreshCompletedState() {
      if (LearningEngine.isQuizPassed(hotspot.id)) {
        wrapper.classList.add('quiz-completed');
      } else {
        wrapper.classList.remove('quiz-completed');
      }
      if (LearningEngine.isScenePrerequisiteComplete(sceneData)) {
        wrapper.classList.remove('quiz-locked');
      } else {
        wrapper.classList.add('quiz-locked');
      }
    }
    refreshCompletedState();

    wrapper.addEventListener('click', function() {
      if (!LearningEngine.isScenePrerequisiteComplete(sceneData)) {
        showPrerequisiteGateMessage(LearningEngine.getScenePrerequisiteStatus(sceneData));
        return;
      }
      renderQuizModal(sceneObj, hotspot, sceneData, refreshCompletedState);
    });

    stopTouchAndScrollEventPropagation(wrapper);
    return wrapper;
  }

  // Renders the interactive quiz popup: one question at a time, with
  // immediate right/wrong feedback, then a results screen at the end.
  // On failure, the results screen offers "Coba Lagi" (retry the quiz),
  // "Baca Lagi" (reopen a materi from this scene), and "Tonton Lagi"
  // (reopen a video from this scene) so the learner can review before
  // attempting again.
  function renderQuizModal(sceneObj, hotspot, sceneData, onComplete) {
    var questions = hotspot.questions || [];
    var currentIndex = 0;
    var content = document.createElement('div');
    content.classList.add('quiz-popup-content');

    var modal = openHotspotModal(sceneObj, hotspot.yaw, hotspot.pitch, content, 'quiz-popup');

    function renderQuestion(index) {
      content.innerHTML = '';

      var titleEl = document.createElement('h2');
      titleEl.classList.add('popup-title');
      titleEl.innerHTML = hotspot.title || 'Quiz';
      content.appendChild(titleEl);

      var progressEl = document.createElement('div');
      progressEl.classList.add('quiz-progress');
      progressEl.innerHTML = 'Pertanyaan ' + (index + 1) + ' dari ' + questions.length;
      content.appendChild(progressEl);

      var q = questions[index];
      var qText = document.createElement('div');
      qText.classList.add('quiz-question-text');
      qText.innerHTML = q.text;
      content.appendChild(qText);

      var choicesEl = document.createElement('div');
      choicesEl.classList.add('quiz-choices');

      var answered = false;

      q.choices.forEach(function(choiceText, choiceIndex) {
        var choiceBtn = document.createElement('button');
        choiceBtn.classList.add('quiz-choice-btn');
        choiceBtn.innerHTML = choiceText;

        choiceBtn.addEventListener('click', function() {
          if (answered) return;
          answered = true;

          var isCorrect = LearningEngine.submitAnswer(hotspot.id, q.id, choiceIndex, q.correctIndex);

          // Visual feedback on all choices.
          var allBtns = choicesEl.querySelectorAll('.quiz-choice-btn');
          allBtns.forEach(function(btn, i) {
            btn.classList.add('disabled');
            if (i === q.correctIndex) {
              btn.classList.add('correct');
            } else if (i === choiceIndex && !isCorrect) {
              btn.classList.add('incorrect');
            }
          });

          // Move to next question (or results) after a short pause.
          setTimeout(function() {
            if (index + 1 < questions.length) {
              currentIndex = index + 1;
              renderQuestion(currentIndex);
            } else {
              renderResults();
            }
          }, 900);
        });

        choicesEl.appendChild(choiceBtn);
      });

      content.appendChild(choicesEl);
    }

    function renderResults() {
      var result = LearningEngine.completeQuiz(hotspot.id, questions, hotspot.passMark);
      content.innerHTML = '';

      var titleEl = document.createElement('h2');
      titleEl.classList.add('popup-title');
      titleEl.innerHTML = result.passed ? 'Selamat, Anda Lulus!' : 'Belum Lulus';
      content.appendChild(titleEl);

      var scoreEl = document.createElement('div');
      scoreEl.classList.add('quiz-result-score');
      scoreEl.innerHTML = result.correct + ' / ' + result.total + ' benar';
      content.appendChild(scoreEl);

      var pct = Math.round(result.percent);
      var pctEl = document.createElement('div');
      pctEl.classList.add('quiz-result-percent');
      pctEl.classList.add(result.passed ? 'passed' : 'failed');
      pctEl.innerHTML = pct + '%';
      content.appendChild(pctEl);

      if (!result.passed) {
        var passMarkEl = document.createElement('div');
        passMarkEl.classList.add('quiz-result-passmark');
        passMarkEl.innerHTML = 'Nilai minimum untuk lulus: ' + (hotspot.passMark || 70) + '%';
        content.appendChild(passMarkEl);

        var retryButtons = document.createElement('div');
        retryButtons.classList.add('quiz-retry-buttons');

        var materiList = sceneData.materiHotspots || [];
        var videoList = sceneData.videoHotspots || [];

        if (materiList.length > 0) {
          var readAgainBtn = document.createElement('button');
          readAgainBtn.classList.add('quiz-choice-btn');
          readAgainBtn.classList.add('quiz-retry-btn');
          readAgainBtn.innerHTML = 'Baca Lagi';
          readAgainBtn.addEventListener('click', function() {
            modal.close();
            openMateriPopup(sceneObj, materiList[0]);
          });
          retryButtons.appendChild(readAgainBtn);
        }

        if (videoList.length > 0) {
          var watchAgainBtn = document.createElement('button');
          watchAgainBtn.classList.add('quiz-choice-btn');
          watchAgainBtn.classList.add('quiz-retry-btn');
          watchAgainBtn.innerHTML = 'Tonton Lagi';
          watchAgainBtn.addEventListener('click', function() {
            modal.close();
            openVideoPopup(sceneObj, videoList[0]);
          });
          retryButtons.appendChild(watchAgainBtn);
        }

        var tryAgainBtn = document.createElement('button');
        tryAgainBtn.classList.add('quiz-choice-btn');
        tryAgainBtn.classList.add('quiz-retry-btn');
        tryAgainBtn.classList.add('quiz-retry-btn-primary');
        tryAgainBtn.innerHTML = 'Coba Lagi';
        tryAgainBtn.addEventListener('click', function() {
          LearningEngine.resetQuizAnswers(hotspot.id);
          currentIndex = 0;
          renderQuestion(0);
        });
        retryButtons.appendChild(tryAgainBtn);

        content.appendChild(retryButtons);
      }

      var closeBtn = document.createElement('button');
      closeBtn.classList.add('quiz-choice-btn');
      closeBtn.classList.add('quiz-result-close-btn');
      closeBtn.innerHTML = 'Tutup';
      closeBtn.addEventListener('click', function() {
        modal.close();
      });
      content.appendChild(closeBtn);

      if (typeof onComplete === 'function') onComplete();
      maybeMarkTourCompleted();
    }

    if (questions.length === 0) {
      content.innerHTML = '<p>Belum ada pertanyaan untuk quiz ini.</p>';
      return;
    }

    renderQuestion(currentIndex);
  }

  // If every quiz hotspot across the whole tour has now been passed,
  // mark the SCORM activity as completed (in addition to the score-based
  // passed/failed status already reported per quiz). Also refresh every
  // link hotspot's locked/unlocked visual state, since passing this quiz
  // may have just unlocked forward navigation out of the current scene.
  function maybeMarkTourCompleted() {
    allLinkHotspotRefreshers.forEach(function(refresh) { refresh(); });

    var allQuizIds = [];
    data.scenes.forEach(function(sceneData) {
      (sceneData.quizHotspots || []).forEach(function(q) {
        allQuizIds.push(q.id);
      });
    });
    if (allQuizIds.length > 0 && LearningEngine.allQuizzesPassed(allQuizIds)) {
      ScormAPI.reportCompleted();
    }
  }

  // Prevent touch and scroll events from reaching the parent element.
  function stopTouchAndScrollEventPropagation(element, eventList) {
    var eventList = [ 'touchstart', 'touchmove', 'touchend', 'touchcancel',
                      'wheel', 'mousewheel' ];
    for (var i = 0; i < eventList.length; i++) {
      element.addEventListener(eventList[i], function(event) {
        event.stopPropagation();
      });
    }
  }

  function findSceneById(id) {
    for (var i = 0; i < scenes.length; i++) {
      if (scenes[i].data.id === id) {
        return scenes[i];
      }
    }
    return null;
  }

  function findSceneDataById(id) {
    for (var i = 0; i < data.scenes.length; i++) {
      if (data.scenes[i].id === id) {
        return data.scenes[i];
      }
    }
    return null;
  }

  // Position of a scene within data.scenes (the authored tour order, e.g.
  // as arranged in the CMS's drag-to-reorder list). Used to tell forward
  // navigation (gated on quiz completion) apart from backward navigation
  // (always allowed, so learners can freely revisit earlier rooms).
  function getSceneOrderIndex(id) {
    for (var i = 0; i < data.scenes.length; i++) {
      if (data.scenes[i].id === id) return i;
    }
    return -1;
  }

  // ---------------------------------------------------------------------
  // Split Screen VR — purely visual mirror of the single real #pano
  // viewport, for viewing through a physical Cardboard headset. There's
  // no second Marzipano instance and no independent hotspot/gaze logic;
  // all real input (gaze, dwell, clicking) happens only against #pano's
  // own hotspots. What appears in #mirrorPanel is built by copying:
  //   1. Canvas pixels — via the distortion renderers set up earlier in
  //      this function, both sampling the one real Marzipano canvas.
  //   2. Hotspot pin positions — Marzipano already positions each real
  //      hotspot element via inline style (left/top/transform/display),
  //      recalculated every frame internally. Rather than recompute
  //      that ourselves with a second coordinatesToScreen() call, a
  //      lightweight "ghost" clone of each hotspot simply copies the
  //      REAL element's style.cssText every frame — same position,
  //      same visibility, zero extra math, always exactly in sync.
  //   3. Open popups — same style.cssText copy for position, plus a
  //      MutationObserver so the clone's content (quiz answer
  //      highlighting, etc.) mirrors the real popup as it changes.
  // ---------------------------------------------------------------------
  var splitScreenActive = false;
  var mirrorHotspotLayer = document.querySelector('#mirrorHotspotLayer');
  var mirrorCrosshairEl = document.querySelector('#mirrorPanel .gazeCursor');
  var mirrorProgressEl = document.querySelector('#mirrorPanel .mirror-progress');
  var mirrorGhostPins = []; // { hotspot, el } — rebuilt whenever the active scene changes
  var mirrorPopupClone = null;
  var mirrorPopupObserver = null;
  var mirrorRafHandle = null;

  function buildGhostPinsForActiveScene() {
    mirrorGhostPins.forEach(function(g) {
      if (g.el.parentNode) g.el.parentNode.removeChild(g.el);
    });
    mirrorGhostPins = [];
    if (!mirrorHotspotLayer || !gyroActiveScene) return;
    gyroActiveScene.gazeHotspots.forEach(function(hs) {
      var ghost = hs.element.cloneNode(true);
      ghost.removeAttribute('id');
      mirrorHotspotLayer.appendChild(ghost);
      mirrorGhostPins.push({ hotspot: hs, el: ghost });
    });
  }

  function mirrorSyncFrame() {
    if (!splitScreenActive) {
      mirrorRafHandle = null;
      return;
    }

    // Hotspot pins: copy whatever inline position/visibility Marzipano
    // already computed on the real element this frame.
    mirrorGhostPins.forEach(function(g) {
      g.el.style.cssText = g.hotspot.element.style.cssText;
    });

    // Popup: create/destroy the clone to match whether one is open in
    // #pano right now, keep its content synced via MutationObserver
    // (set up once per open popup), and copy its position every frame
    // the same way as hotspot pins above. Every popup-opening code path
    // closes whatever's currently open before opening the next one, so
    // this always sees a "no popup" frame between two different popups
    // — no need to detect "a different popup replaced this one".
    var realPopup = panoElement.querySelector('.popup-box');
    if (realPopup && !mirrorPopupClone) {
      mirrorPopupClone = realPopup.cloneNode(true);
      mirrorPopupClone.removeAttribute('id');
      mirrorHotspotLayer.appendChild(mirrorPopupClone);
      mirrorPopupObserver = new MutationObserver(function() {
        if (mirrorPopupClone) mirrorPopupClone.innerHTML = realPopup.innerHTML;
      });
      mirrorPopupObserver.observe(realPopup, { childList: true, subtree: true, attributes: true, characterData: true });
    } else if (!realPopup && mirrorPopupClone) {
      if (mirrorPopupObserver) { mirrorPopupObserver.disconnect(); mirrorPopupObserver = null; }
      if (mirrorPopupClone.parentNode) mirrorPopupClone.parentNode.removeChild(mirrorPopupClone);
      mirrorPopupClone = null;
    }
    if (realPopup && mirrorPopupClone) {
      mirrorPopupClone.style.cssText = realPopup.style.cssText;
    }

    // Crosshair: purely cosmetic sync of dwell progress/active state so
    // both lenses show matching feedback.
    if (mirrorCrosshairEl) {
      mirrorCrosshairEl.classList.toggle('gaze-active', gazeCursorElement.classList.contains('gaze-active'));
    }
    if (mirrorProgressEl && gazeProgressElement) {
      mirrorProgressEl.style.strokeDashoffset = gazeProgressElement.style.strokeDashoffset;
    }

    mirrorRafHandle = window.requestAnimationFrame(mirrorSyncFrame);
  }

  function setSplitScreenActive(active) {
    splitScreenActive = active;
    document.body.classList.toggle('split-screen-active', active);

    // #pano's width just changed (100% <-> 50%) via the CSS class
    // toggle above, but Marzipano's Viewer only recalculates its
    // internal size (and therefore every coordinatesToScreen()
    // projection — i.e. every hotspot's screen position, and gaze
    // hit-testing along with it) in response to a real window 'resize'
    // event. A CSS-only size change like this never fires one, so
    // without an explicit updateSize() call here Marzipano keeps
    // measuring against the pre-toggle width — this is exactly what
    // silently broke gaze-to-click on every hotspot the first time this
    // toggle was tested. Reading clientWidth/clientHeight inside
    // updateSize() forces the browser to complete the pending layout
    // reflow from the class toggle first, so no extra delay is needed.
    viewer.updateSize();

    if (active) {
      ensureDistortionRenderers();
      buildGhostPinsForActiveScene();
      if (distortionRafHandle == null && (distortionRendererMain || distortionRendererMirror)) {
        distortionRafHandle = window.requestAnimationFrame(distortionLoop);
      }
      if (mirrorRafHandle == null) {
        mirrorRafHandle = window.requestAnimationFrame(mirrorSyncFrame);
      }
    } else {
      // Tear down the mirror's DOM copies so nothing stale lingers if
      // split screen is turned back on later (buildGhostPinsForActiveScene()
      // rebuilds pins fresh on re-activation and on every scene switch).
      mirrorGhostPins.forEach(function(g) {
        if (g.el.parentNode) g.el.parentNode.removeChild(g.el);
      });
      mirrorGhostPins = [];
      if (mirrorPopupObserver) { mirrorPopupObserver.disconnect(); mirrorPopupObserver = null; }
      if (mirrorPopupClone && mirrorPopupClone.parentNode) mirrorPopupClone.parentNode.removeChild(mirrorPopupClone);
      mirrorPopupClone = null;
    }
  }

  // Split Screen VR now starts on automatically when the tour begins —
  // called before switchScene() so #pano is already correctly sized
  // (via the updateSize() call inside setSplitScreenActive()) before the
  // first scene renders, avoiding a brief full-width-then-shrink flash.
  // Still fully toggle-able afterward from the Settings popup for anyone
  // who wants the plain, non-split view instead (e.g. testing without a
  // headset).
  setSplitScreenActive(true);

  // Display the initial scene.
  switchScene(scenes[0]);

  // Auto-enable gyro on entry so a Cardboard-style user (no touchscreen
  // access once the phone is in the headset) isn't stuck needing to tap
  // the gyro toggle button to get gaze-to-click working in the first
  // place — gazeLoop() only runs while gyro is enabled, so without this
  // there was no way to turn gyro on except by touching it directly.
  // Only auto-starts where deviceorientation is actually usable (Android
  // Chrome fires it with no permission prompt; iOS requires the tap on
  // "Mulai" to have already granted permission, which
  // deviceOrientationPermissionGranted reflects).
  if (window.DeviceOrientationEvent && deviceOrientationPermissionGranted) {
    enableGyro();
  }

  } // end initTour()

})();
