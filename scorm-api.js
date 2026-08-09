/*
 * scorm-api.js
 * Lightweight SCORM 1.2 wrapper for connecting this VR tour to Moodle's
 * SCORM player. Finds the LMS API object injected by Moodle in a parent/
 * opener frame, initializes the session, and exposes simple helper
 * functions used by index.js and the quiz engine to report progress,
 * quiz scores, and completion status back to the Moodle gradebook.
 *
 * If no LMS API is found (e.g. previewing the file directly in a browser),
 * everything degrades gracefully to console logging so the tour still
 * works standalone during development.
 */
'use strict';

var ScormAPI = (function() {

  var api = null;
  var initialized = false;
  var standalone = false;

  // Walk up parent/opener windows (max 10 levels, as Moodle's SCORM
  // player usually nests the content a couple of frames deep) looking
  // for the SCORM 1.2 API object window.API.
  function findAPI(win) {
    var attempts = 0;
    while (win.API == null && win.parent != null && win.parent != win) {
      attempts++;
      if (attempts > 10) return null;
      win = win.parent;
    }
    return win.API || null;
  }

  function locateAPI() {
    var theAPI = findAPI(window);
    if (!theAPI && window.opener != null) {
      theAPI = findAPI(window.opener);
    }
    return theAPI;
  }

  function init() {
    api = locateAPI();

    if (!api) {
      standalone = true;
      console.warn('[SCORM] No LMS API found. Running in standalone/preview mode — progress will not be saved to Moodle.');
      return false;
    }

    var result = api.LMSInitialize('');
    if (result === 'true' || result === true) {
      initialized = true;
      // Mark as incomplete on first entry unless already completed,
      // so Moodle shows the activity as "in progress".
      var status = api.LMSGetValue('cmi.core.lesson_status');
      if (!status || status === 'not attempted') {
        api.LMSSetValue('cmi.core.lesson_status', 'incomplete');
        api.LMSCommit('');
      }
      console.log('[SCORM] LMS session initialized.');
      return true;
    } else {
      console.warn('[SCORM] LMSInitialize failed.');
      return false;
    }
  }

  function setValue(key, value) {
    if (standalone || !initialized) {
      console.log('[SCORM:standalone] setValue', key, value);
      return;
    }
    api.LMSSetValue(key, String(value));
    api.LMSCommit('');
  }

  function getValue(key) {
    if (standalone || !initialized) return '';
    return api.LMSGetValue(key);
  }

  // Report a single quiz attempt's score (0-100) and pass/fail status.
  // Also nudges cmi.core.lesson_status so Moodle's completion tracking
  // picks it up if the activity is configured to complete on score/status.
  function reportQuizScore(scorePercent, passed) {
    setValue('cmi.core.score.raw', Math.round(scorePercent));
    setValue('cmi.core.score.min', 0);
    setValue('cmi.core.score.max', 100);
    setValue('cmi.core.lesson_status', passed ? 'passed' : 'failed');
  }

  // Mark the whole VR tour as completed (e.g. once every quiz hotspot
  // has been attempted, or the learner explicitly finishes the tour).
  function reportCompleted() {
    var currentStatus = getValue('cmi.core.lesson_status');
    // Don't downgrade a passed/failed status that already came from a quiz.
    if (currentStatus !== 'passed' && currentStatus !== 'failed') {
      setValue('cmi.core.lesson_status', 'completed');
    }
  }

  function setSuspendData(dataObj) {
    try {
      setValue('cmi.suspend_data', JSON.stringify(dataObj));
    } catch (e) {
      console.warn('[SCORM] Could not serialize suspend_data', e);
    }
  }

  function getSuspendData() {
    var raw = getValue('cmi.suspend_data');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function terminate() {
    if (standalone || !initialized) return;
    api.LMSCommit('');
    api.LMSFinish('');
  }

  // Commit on page unload so nothing gets lost if the learner closes
  // the tab instead of navigating back to Moodle normally.
  window.addEventListener('beforeunload', function() {
    terminate();
  });

  return {
    init: init,
    setValue: setValue,
    getValue: getValue,
    reportQuizScore: reportQuizScore,
    reportCompleted: reportCompleted,
    setSuspendData: setSuspendData,
    getSuspendData: getSuspendData,
    terminate: terminate,
    isStandalone: function() { return standalone; }
  };

})();
