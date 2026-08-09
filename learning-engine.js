/*
 * learning-engine.js
 * Tracks learning-flow progress across the whole tour: which materi
 * hotspots have been opened, which video hotspots have been watched,
 * and the result of every quiz attempt. Also exposes the gating rules
 * used elsewhere in index.js:
 *
 *   - A quiz hotspot cannot be opened until every materi and video
 *     hotspot in the same scene has been opened at least once.
 *   - A link hotspot (navigation to another scene) cannot be used until
 *     every quiz hotspot in the current scene has been passed.
 *
 * Progress is mirrored into SCORM's suspend_data (via scorm-api.js) so a
 * learner who leaves and comes back doesn't lose progress, and the
 * combined quiz score is reported to Moodle's gradebook as it changes.
 */
'use strict';

var LearningEngine = (function() {

  // materiId/videoId -> true once opened/watched.
  var viewedMateri = {};
  var viewedVideo = {};

  // quizId -> { answers: {questionId: choiceIndex}, correctCount, totalCount, passed, attempts }
  var quizState = {};

  function restore() {
    var saved = ScormAPI.getSuspendData();
    if (saved) {
      viewedMateri = saved.viewedMateri || {};
      viewedVideo = saved.viewedVideo || {};
      quizState = saved.quizState || {};
    }
  }

  function persist() {
    ScormAPI.setSuspendData({
      viewedMateri: viewedMateri,
      viewedVideo: viewedVideo,
      quizState: quizState
    });
    reportOverallScore();
  }

  // ---------------------------------------------------------------------
  // Materi / video view tracking
  // ---------------------------------------------------------------------

  function markMateriViewed(materiId) {
    if (!viewedMateri[materiId]) {
      viewedMateri[materiId] = true;
      persist();
    }
  }

  function markVideoViewed(videoId) {
    if (!viewedVideo[videoId]) {
      viewedVideo[videoId] = true;
      persist();
    }
  }

  function isMateriViewed(materiId) {
    return !!viewedMateri[materiId];
  }

  function isVideoViewed(videoId) {
    return !!viewedVideo[videoId];
  }

  // Whether every materi and video hotspot in a scene has been opened.
  // sceneData is a scene entry from APP_DATA.scenes (has materiHotspots
  // and videoHotspots arrays).
  function isScenePrerequisiteComplete(sceneData) {
    var materiOk = (sceneData.materiHotspots || []).every(function(m) {
      return isMateriViewed(m.id);
    });
    var videoOk = (sceneData.videoHotspots || []).every(function(v) {
      return isVideoViewed(v.id);
    });
    return materiOk && videoOk;
  }

  // Returns { materiRemaining, videoRemaining } counts, for messaging.
  function getScenePrerequisiteStatus(sceneData) {
    var materiRemaining = (sceneData.materiHotspots || []).filter(function(m) {
      return !isMateriViewed(m.id);
    }).length;
    var videoRemaining = (sceneData.videoHotspots || []).filter(function(v) {
      return !isVideoViewed(v.id);
    }).length;
    return { materiRemaining: materiRemaining, videoRemaining: videoRemaining };
  }

  // ---------------------------------------------------------------------
  // Quiz tracking
  // ---------------------------------------------------------------------

  function getQuizState(quizId) {
    if (!quizState[quizId]) {
      quizState[quizId] = { answers: {}, correctCount: 0, totalCount: 0, passed: false, attempts: 0 };
    }
    return quizState[quizId];
  }

  function submitAnswer(quizId, questionId, choiceIndex, correctIndex) {
    var qs = getQuizState(quizId);
    qs.answers[questionId] = choiceIndex;
    return choiceIndex === correctIndex;
  }

  // Finalize a quiz attempt: score it, mark passed/failed against
  // passMark (percent, default 70), and persist.
  function completeQuiz(quizId, questions, passMark) {
    passMark = passMark || 70;
    var qs = getQuizState(quizId);
    var correct = 0;
    questions.forEach(function(q) {
      if (qs.answers[q.id] === q.correctIndex) correct++;
    });
    var percent = questions.length > 0 ? (correct / questions.length) * 100 : 0;

    qs.correctCount = correct;
    qs.totalCount = questions.length;
    qs.passed = percent >= passMark;
    qs.attempts += 1;
    persist();

    return { correct: correct, total: questions.length, percent: percent, passed: qs.passed };
  }

  // Clear a quiz's answers so it can be retaken from question 1. Does not
  // clear correctCount/passed history until the retake is completed.
  function resetQuizAnswers(quizId) {
    var qs = getQuizState(quizId);
    qs.answers = {};
    persist();
  }

  function isQuizPassed(quizId) {
    return !!(quizState[quizId] && quizState[quizId].passed);
  }

  function getQuizResult(quizId) {
    var qs = quizState[quizId];
    if (!qs) return null;
    return { correct: qs.correctCount, total: qs.totalCount, passed: qs.passed, attempts: qs.attempts };
  }

  // Whether every quiz hotspot in a scene has been passed — this is what
  // gates the scene's link hotspots (navigation to other scenes).
  function isSceneQuizComplete(sceneData) {
    return (sceneData.quizHotspots || []).every(function(q) {
      return isQuizPassed(q.id);
    });
  }

  function getSceneQuizStatus(sceneData) {
    var remaining = (sceneData.quizHotspots || []).filter(function(q) {
      return !isQuizPassed(q.id);
    }).length;
    return { quizRemaining: remaining };
  }

  // Aggregate every attempted quiz into one overall percentage score and
  // report it to Moodle's gradebook.
  function reportOverallScore() {
    var totalCorrect = 0;
    var totalQuestions = 0;
    var anyAttempted = false;
    var allPassed = true;
    var anyQuiz = false;

    Object.keys(quizState).forEach(function(quizId) {
      var qs = quizState[quizId];
      anyQuiz = true;
      if (qs.totalCount > 0) {
        anyAttempted = true;
        totalCorrect += qs.correctCount;
        totalQuestions += qs.totalCount;
      }
      if (!qs.passed) allPassed = false;
    });

    if (!anyAttempted || totalQuestions === 0) return;

    var percent = (totalCorrect / totalQuestions) * 100;
    ScormAPI.reportQuizScore(percent, anyQuiz && allPassed);
  }

  // Have every quiz hotspot across the whole tour been passed? Used to
  // mark the SCORM activity itself as "completed".
  function allQuizzesPassed(allQuizIds) {
    return allQuizIds.length > 0 && allQuizIds.every(function(id) {
      return isQuizPassed(id);
    });
  }

  restore();

  return {
    // materi / video
    markMateriViewed: markMateriViewed,
    markVideoViewed: markVideoViewed,
    isMateriViewed: isMateriViewed,
    isVideoViewed: isVideoViewed,
    isScenePrerequisiteComplete: isScenePrerequisiteComplete,
    getScenePrerequisiteStatus: getScenePrerequisiteStatus,
    // quiz
    submitAnswer: submitAnswer,
    completeQuiz: completeQuiz,
    resetQuizAnswers: resetQuizAnswers,
    isQuizPassed: isQuizPassed,
    getQuizResult: getQuizResult,
    isSceneQuizComplete: isSceneQuizComplete,
    getSceneQuizStatus: getSceneQuizStatus,
    allQuizzesPassed: allQuizzesPassed,
    _state: function() { return { viewedMateri: viewedMateri, viewedVideo: viewedVideo, quizState: quizState }; }
  };

})();
