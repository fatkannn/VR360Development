/*
 * cms.js
 * Standalone content management UI for editing the VR tour's data.js:
 * materi / video / quiz content, scene order, and hotspot positions
 * (set by clicking directly on the live Marzipano panorama preview).
 *
 * This file is only ever loaded by cms.html, never by index.html — it
 * has no effect on the learner-facing tour.
 */
'use strict';

(function() {

  // -----------------------------------------------------------------------
  // State
  // -----------------------------------------------------------------------

  // Deep-clone APP_DATA (from data.js) so edits don't mutate the loaded
  // globals in confusing ways before an explicit export.
  var appData = JSON.parse(JSON.stringify(window.APP_DATA));

  var currentSceneIndex = 0;
  var selectedHotspot = null; // { type: 'materi'|'video'|'quiz'|'link', index: n }
  var placingMode = null;     // when set, next panorama click sets this hotspot's yaw/pitch: { type, index }

  var viewer = null;
  var marzipanoScenes = []; // parallel to appData.scenes, holds { scene, view }

  // -----------------------------------------------------------------------
  // DOM references
  // -----------------------------------------------------------------------

  var sceneListUl = document.querySelector('#sceneListUl');
  var currentSceneTitle = document.querySelector('#currentSceneTitle');
  var panoElement = document.querySelector('#cmsPano');
  var viewerHint = document.querySelector('#viewerHint');
  var editorSidebarBody = document.querySelector('#editorSidebarBody');
  var toastEl = document.querySelector('#toast');

  // -----------------------------------------------------------------------
  // Utilities
  // -----------------------------------------------------------------------

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('visible');
    setTimeout(function() {
      toastEl.classList.remove('visible');
    }, 2200);
  }

  function uid(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function getCurrentScene() {
    return appData.scenes[currentSceneIndex];
  }

  function findSceneIndexById(id) {
    for (var i = 0; i < appData.scenes.length; i++) {
      if (appData.scenes[i].id === id) return i;
    }
    return -1;
  }

  // -----------------------------------------------------------------------
  // Marzipano viewer setup — mirrors index.js's scene creation so hotspot
  // positions previewed here match the real tour exactly.
  // -----------------------------------------------------------------------

  function initViewer() {
    viewer = new Marzipano.Viewer(panoElement, {
      controls: { mouseViewMode: 'drag' }
    });

    marzipanoScenes = appData.scenes.map(function(sceneData) {
      var urlPrefix = 'tiles';
      var source = Marzipano.ImageUrlSource.fromString(
        urlPrefix + '/' + sceneData.id + '/{z}/{f}/{y}/{x}.jpg',
        { cubeMapPreviewUrl: urlPrefix + '/' + sceneData.id + '/preview.jpg' });
      var geometry = new Marzipano.CubeGeometry(sceneData.levels);
      var limiter = Marzipano.RectilinearView.limit.traditional(sceneData.faceSize, 100 * Math.PI / 180, 120 * Math.PI / 180);
      var view = new Marzipano.RectilinearView(sceneData.initialViewParameters, limiter);
      var scene = viewer.createScene({
        source: source,
        geometry: geometry,
        view: view,
        pinFirstLevel: true
      });
      return { scene: scene, view: view };
    });

    // Track drag-vs-click on the viewer wrap so a look-around drag isn't
    // misread as a click-to-place.
    var wrap = document.querySelector('#viewerWrap');
    var dragStartPos = null;
    wrap.addEventListener('mousedown', function(e) {
      dragStartPos = { x: e.clientX, y: e.clientY };
    });

    panoElement.addEventListener('click', function(e) {
      if (!placingMode) return;
      if (dragStartPos) {
        var dx = e.clientX - dragStartPos.x;
        var dy = e.clientY - dragStartPos.y;
        if (Math.sqrt(dx * dx + dy * dy) > 6) return; // was a drag, not a click
      }
      var rect = panoElement.getBoundingClientRect();
      var x = e.clientX - rect.left;
      var y = e.clientY - rect.top;
      var view = marzipanoScenes[currentSceneIndex].view;
      var coords = view.screenToCoordinates({ x: x, y: y });
      applyPlacedCoordinates(coords.yaw, coords.pitch);
    });

    // Redraw marker overlay positions every frame (camera moves = markers
    // need to move too). Wrapped in try/catch because this loop
    // re-schedules itself via requestAnimationFrame from inside its own
    // body — an uncaught exception here doesn't just skip one frame, it
    // stops the recursion and permanently kills marker-overlay updates
    // for the rest of the session (see the pos.x null-check fix in
    // renderMarkerPositions() above for a real example of exactly that).
    (function rafLoop() {
      try {
        renderMarkerPositions();
      } catch (err) {
        console.error('renderMarkerPositions failed (marker overlay may be stale until scene switch):', err);
      }
      window.requestAnimationFrame(rafLoop);
    })();

    switchToScene(currentSceneIndex);
  }

  function applyPlacedCoordinates(yaw, pitch) {
    if (!placingMode) return;
    var scene = getCurrentScene();
    var list = getHotspotList(scene, placingMode.type);
    var hotspot = list[placingMode.index];
    if (!hotspot) return;

    hotspot.yaw = yaw;
    hotspot.pitch = pitch;
    placingMode = null;
    viewerHint.classList.remove('visible');
    clearMarkerOverlay();
    renderEditorSidebar(); // refresh yaw/pitch readout in the form
    showToast('Posisi hotspot diperbarui.');
  }

  function getHotspotList(scene, type) {
    if (type === 'materi') return scene.materiHotspots;
    if (type === 'video') return scene.videoHotspots;
    if (type === 'quiz') return scene.quizHotspots;
    if (type === 'link') return scene.linkHotspots;
    return [];
  }

  function switchToScene(index) {
    currentSceneIndex = index;
    selectedHotspot = null;
    placingMode = null;
    viewerHint.classList.remove('visible');
    var entry = marzipanoScenes[index];
    if (entry) {
      entry.scene.switchTo();
    }
    currentSceneTitle.textContent = getCurrentScene().name || getCurrentScene().id;
    renderSceneList();
    renderEditorSidebar();
    clearMarkerOverlay();
  }

  // -----------------------------------------------------------------------
  // Marker overlay (colored dots drawn over the panorama for each hotspot)
  // -----------------------------------------------------------------------

  var markerElements = []; // { el, type, index }, cleared/rebuilt on scene switch or list changes

  function clearMarkerOverlay() {
    markerElements.forEach(function(entry) {
      if (entry.el.parentNode) entry.el.parentNode.removeChild(entry.el);
    });
    markerElements = [];
    buildMarkerOverlay();
  }

  function buildMarkerOverlay() {
    var scene = getCurrentScene();
    var types = ['materi', 'video', 'quiz', 'link'];
    var labels = { materi: 'M', video: 'V', quiz: 'Q', link: '\u2192' };
    var wrap = document.querySelector('#viewerWrap');

    types.forEach(function(type) {
      var list = getHotspotList(scene, type);
      list.forEach(function(hotspot, index) {
        var marker = document.createElement('div');
        marker.classList.add('cms-marker', type);
        marker.textContent = labels[type];
        marker.addEventListener('click', function(e) {
          e.stopPropagation();
          if (placingMode) return; // ignore marker clicks while placing something else
          selectHotspot(type, index);
        });
        wrap.appendChild(marker);
        markerElements.push({ el: marker, type: type, index: index });
      });
    });

    renderMarkerPositions();
  }

  function renderMarkerPositions() {
    if (!marzipanoScenes[currentSceneIndex]) return;
    var view = marzipanoScenes[currentSceneIndex].view;

    markerElements.forEach(function(entry) {
      var scene = getCurrentScene();
      var list = getHotspotList(scene, entry.type);
      var hotspot = list[entry.index];
      if (!hotspot) return;
      var pos = view.coordinatesToScreen({ yaw: hotspot.yaw, pitch: hotspot.pitch });
      // coordinatesToScreen() returns null outright (not an object with
      // x:null) when the point is behind the camera / outside the
      // current view — which happens for any hotspot the editor isn't
      // currently looking at, i.e. constantly during normal use. This
      // used to read pos.x off a null pos and throw, which — since this
      // runs inside the un-try-caught requestAnimationFrame loop in
      // initViewer() — silently killed marker-overlay updates for the
      // rest of the session the first time it happened (effectively
      // every load, since some hotspot is almost always off-screen).
      if (!pos || pos.x == null || pos.y == null) {
        entry.el.style.display = 'none';
      } else {
        entry.el.style.display = 'flex';
        entry.el.style.left = pos.x + 'px';
        entry.el.style.top = pos.y + 'px';
      }
      entry.el.classList.toggle('selected',
        !!selectedHotspot && selectedHotspot.type === entry.type && selectedHotspot.index === entry.index);
      entry.el.classList.toggle('placing',
        !!placingMode && placingMode.type === entry.type && placingMode.index === entry.index);
    });
  }

  function selectHotspot(type, index) {
    selectedHotspot = { type: type, index: index };
    renderEditorSidebar();
    renderMarkerPositions();
  }

  // -----------------------------------------------------------------------
  // Scene list (left sidebar) with drag-to-reorder
  // -----------------------------------------------------------------------

  function renderSceneList() {
    sceneListUl.innerHTML = '';
    appData.scenes.forEach(function(sceneData, index) {
      var li = document.createElement('li');
      li.classList.add('scene-li');
      if (index === currentSceneIndex) li.classList.add('active');
      li.draggable = true;
      li.dataset.index = index;

      var handle = document.createElement('span');
      handle.classList.add('drag-handle');
      handle.innerHTML = '&#8942;&#8942;';
      li.appendChild(handle);

      var info = document.createElement('div');
      info.classList.add('scene-li-info');
      var nameEl = document.createElement('div');
      nameEl.classList.add('scene-li-name');
      nameEl.textContent = (index + 1) + '. ' + (sceneData.name || sceneData.id);
      var metaEl = document.createElement('div');
      metaEl.classList.add('scene-li-meta');
      metaEl.textContent =
        (sceneData.materiHotspots || []).length + ' materi \u00b7 ' +
        (sceneData.videoHotspots || []).length + ' video \u00b7 ' +
        (sceneData.quizHotspots || []).length + ' quiz';
      info.appendChild(nameEl);
      info.appendChild(metaEl);
      li.appendChild(info);

      li.addEventListener('click', function() {
        switchToScene(index);
      });

      li.addEventListener('dragstart', function(e) {
        li.classList.add('dragging');
        e.dataTransfer.setData('text/plain', String(index));
        e.dataTransfer.effectAllowed = 'move';
      });
      li.addEventListener('dragend', function() {
        li.classList.remove('dragging');
      });
      li.addEventListener('dragover', function(e) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });
      li.addEventListener('drop', function(e) {
        e.preventDefault();
        var fromIndex = parseInt(e.dataTransfer.getData('text/plain'), 10);
        var toIndex = index;
        if (fromIndex === toIndex || isNaN(fromIndex)) return;
        reorderScene(fromIndex, toIndex);
      });

      sceneListUl.appendChild(li);
    });
  }

  function reorderScene(fromIndex, toIndex) {
    var activeId = appData.scenes[currentSceneIndex].id;
    var moved = appData.scenes.splice(fromIndex, 1)[0];
    appData.scenes.splice(toIndex, 0, moved);
    var movedViewerEntry = marzipanoScenes.splice(fromIndex, 1)[0];
    marzipanoScenes.splice(toIndex, 0, movedViewerEntry);
    currentSceneIndex = findSceneIndexById(activeId);
    showToast('Urutan scene diperbarui.');
    renderSceneList();
  }

  // -----------------------------------------------------------------------
  // Scene management: add new scene, replace a scene's panorama image,
  // and delete a scene. Adding/replacing runs the uploaded equirectangular
  // image through EquirectToCubemap (equirect-to-cubemap.js) to produce
  // 6 cube-face images entirely in the browser, previews them, and offers
  // a ZIP download of the tile files the admin must extract into
  // tiles/{sceneId}/1/ on disk before re-exporting/re-zipping the SCORM
  // package — this CMS has no server, so it cannot write files itself.
  // -----------------------------------------------------------------------

  var sceneImagePendingMode = null; // 'add' | 'replace'
  var sceneImagePendingSceneId = null; // set when mode is 'replace'
  var sceneImageResult = null; // { faces, faceSize } from the last successful conversion

  var sceneImageFileInput = document.querySelector('#sceneImageFileInput');
  var sceneImageModalOverlay = document.querySelector('#sceneImageModalOverlay');
  var sceneImageModalTitle = document.querySelector('#sceneImageModalTitle');
  var sceneImageModalInstructions = document.querySelector('#sceneImageModalInstructions');
  var sceneImageProgressBar = document.querySelector('#sceneImageProgressBar');
  var sceneImageProgressLabel = document.querySelector('#sceneImageProgressLabel');
  var sceneImagePreviewGrid = document.querySelector('#sceneImagePreviewGrid');
  var sceneImageModalCancelBtn = document.querySelector('#sceneImageModalCancelBtn');
  var sceneImageModalDownloadBtn = document.querySelector('#sceneImageModalDownloadBtn');

  document.querySelector('#addSceneBtn').addEventListener('click', function() {
    sceneImagePendingMode = 'add';
    sceneImagePendingSceneId = null;
    sceneImageFileInput.value = '';
    sceneImageFileInput.click();
  });

  document.querySelector('#replaceSceneImageBtn').addEventListener('click', function() {
    sceneImagePendingMode = 'replace';
    sceneImagePendingSceneId = getCurrentScene().id;
    sceneImageFileInput.value = '';
    sceneImageFileInput.click();
  });

  document.querySelector('#deleteSceneBtn').addEventListener('click', function() {
    if (appData.scenes.length <= 1) {
      showToast('Tidak bisa menghapus satu-satunya scene yang tersisa.');
      return;
    }
    var scene = getCurrentScene();
    var referencingLinks = [];
    appData.scenes.forEach(function(s) {
      if (s.id === scene.id) return;
      (s.linkHotspots || []).forEach(function(l) {
        if (l.target === scene.id) referencingLinks.push(s.name || s.id);
      });
    });

    var warning = 'Hapus scene "' + (scene.name || scene.id) + '"? Tindakan ini tidak bisa dibatalkan setelah Anda mengekspor data.js.';
    if (referencingLinks.length > 0) {
      warning += '\n\nPeringatan: ' + referencingLinks.length + ' scene lain (' + referencingLinks.join(', ') + ') punya hotspot navigasi yang mengarah ke scene ini. Hotspot tersebut akan mengarah ke scene yang sudah tidak ada kecuali Anda perbaiki manual.';
    }
    if (!confirm(warning)) return;

    var deletedId = scene.id;
    appData.scenes.splice(currentSceneIndex, 1);
    marzipanoScenes.splice(currentSceneIndex, 1);
    currentSceneIndex = Math.max(0, currentSceneIndex - 1);

    if (viewer) viewer.destroy();
    initViewer();
    showToast('Scene dihapus. Tiles fisiknya masih ada di folder tiles/' + deletedId + '/ — hapus manual jika perlu.');
  });

  sceneImageFileInput.addEventListener('change', function(e) {
    var file = e.target.files[0];
    if (!file) return;
    processUploadedPanorama(file);
  });

  function processUploadedPanorama(file) {
    sceneImageResult = null;
    sceneImageModalTitle.textContent = sceneImagePendingMode === 'add' ? 'Membuat Scene Baru' : 'Mengganti Gambar Scene';
    sceneImageModalInstructions.textContent = 'Memproses gambar equirectangular menjadi 6 sisi kubus panorama...';
    sceneImageProgressBar.style.width = '0%';
    sceneImageProgressLabel.textContent = 'Memuat gambar...';
    sceneImagePreviewGrid.innerHTML = '';
    sceneImageModalDownloadBtn.style.display = 'none';
    sceneImageModalOverlay.classList.add('visible');

    var img = new Image();
    var objectUrl = URL.createObjectURL(file);
    img.onload = function() {
      URL.revokeObjectURL(objectUrl);

      var aspect = img.naturalWidth / img.naturalHeight;
      if (Math.abs(aspect - 2) > 0.15) {
        sceneImageProgressLabel.textContent =
          'Peringatan: rasio gambar ini ' + aspect.toFixed(2) + ':1, idealnya 2:1 (equirectangular). Melanjutkan tetap, tapi hasil mungkin distorsi.';
      }

      sceneImageProgressLabel.textContent = 'Mengonversi ke 6 sisi kubus...';
      EquirectToCubemap.convert(img, null, function(progress) {
        sceneImageProgressBar.style.width = Math.round(progress * 100) + '%';
      }).then(function(result) {
        sceneImageResult = result;
        sceneImageProgressLabel.textContent = 'Selesai. Pratinjau 6 sisi di bawah ini.';
        renderFacePreviews(result.faces);
        sceneImageModalDownloadBtn.style.display = 'inline-block';
      }).catch(function(err) {
        sceneImageProgressLabel.textContent = 'Gagal memproses gambar: ' + err.message;
      });
    };
    img.onerror = function() {
      URL.revokeObjectURL(objectUrl);
      sceneImageProgressLabel.textContent = 'Gagal memuat file gambar. Pastikan file adalah JPEG/PNG yang valid.';
    };
    img.src = objectUrl;
  }

  function renderFacePreviews(faces) {
    sceneImagePreviewGrid.innerHTML = '';
    var order = ['f', 'u', 'b', 'l', 'd', 'r'];
    var labels = { f: 'Depan', b: 'Belakang', l: 'Kiri', r: 'Kanan', u: 'Atas', d: 'Bawah' };
    order.forEach(function(faceName) {
      var wrap = document.createElement('div');
      var thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = 120;
      thumbCanvas.height = 120;
      var ctx = thumbCanvas.getContext('2d');
      ctx.drawImage(faces[faceName], 0, 0, 120, 120);
      wrap.appendChild(thumbCanvas);
      var label = document.createElement('div');
      label.classList.add('face-label');
      label.textContent = labels[faceName];
      wrap.appendChild(label);
      sceneImagePreviewGrid.appendChild(wrap);
    });
  }

  sceneImageModalCancelBtn.addEventListener('click', function() {
    sceneImageModalOverlay.classList.remove('visible');
    sceneImageResult = null;
  });

  sceneImageModalDownloadBtn.addEventListener('click', function() {
    if (!sceneImageResult) return;
    finalizeSceneImage();
  });

  function finalizeSceneImage() {
    var sceneId;
    if (sceneImagePendingMode === 'add') {
      var newSceneName = prompt('Nama untuk scene baru ini:', 'Scene Baru');
      if (newSceneName === null || newSceneName.trim() === '') {
        showToast('Dibatalkan — nama scene diperlukan.');
        return;
      }
      sceneId = uid('scene') + '-' + newSceneName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');

      var newScene = {
        id: sceneId,
        name: newSceneName.trim(),
        // Level 0 is a required dummy fallback entry: Marzipano's
        // ImageUrlSource always serves level index 0 from
        // cubeMapPreviewUrl (preview.jpg) rather than a tile file, so
        // the actual full-resolution cube faces must live at level
        // index 1 — matching the folder layout produced by
        // downloadTilesZip() below (tiles/{sceneId}/1/{face}/0/0.jpg).
        levels: [
          { tileSize: 256, size: 256, fallbackOnly: true },
          { tileSize: sceneImageResult.faceSize, size: sceneImageResult.faceSize }
        ],
        faceSize: sceneImageResult.faceSize,
        initialViewParameters: { pitch: 0, yaw: 0, fov: 1.5707963267948966 },
        linkHotspots: [],
        infoHotspots: [],
        materiHotspots: [],
        videoHotspots: [],
        quizHotspots: []
      };
      appData.scenes.push(newScene);

      downloadTilesZip(sceneId, sceneImageResult.faces).then(function() {
        sceneImageModalOverlay.classList.remove('visible');
        if (viewer) viewer.destroy();
        initViewer();
        currentSceneIndex = appData.scenes.length - 1;
        switchToScene(currentSceneIndex);
        showToast('Scene "' + newScene.name + '" ditambahkan. Ekstrak ZIP yang terunduh ke folder tiles/' + sceneId + '/ sebelum export final.');
      });
    } else {
      // Replace mode: reuse the existing scene's id, just regenerate tiles
      // and update its faceSize/levels to match the new image. Existing
      // scenes (from the original Marzipano Tool export) use a 4-level
      // pyramid; replacing collapses that to this CMS's simpler 2-level
      // scheme (dummy fallback + one full-resolution level), same as the
      // "add" path above, and note it clearly in the completion toast
      // since the old tile files for levels 2/3 become orphaned.
      var scene = findSceneById(sceneImagePendingSceneId);
      if (!scene) return;
      sceneId = scene.id;
      scene.levels = [
        { tileSize: 256, size: 256, fallbackOnly: true },
        { tileSize: sceneImageResult.faceSize, size: sceneImageResult.faceSize }
      ];
      scene.faceSize = sceneImageResult.faceSize;

      downloadTilesZip(sceneId, sceneImageResult.faces).then(function() {
        sceneImageModalOverlay.classList.remove('visible');
        if (viewer) viewer.destroy();
        initViewer();
        currentSceneIndex = findSceneIndexById(sceneId);
        switchToScene(currentSceneIndex);
        showToast('Gambar scene "' + scene.name + '" diganti. Ekstrak ZIP ke folder tiles/' + sceneId + '/ (timpa isi folder "1/", dan hapus folder "2/" & "3/" jika ada, karena scene ini sekarang cuma 1 level resolusi) sebelum export final.');
      });
    }
  }

  // Bundles the 6 rendered face canvases into a ZIP matching the folder
  // structure Marzipano/index.js expects: tiles/{sceneId}/1/{face}/0/0.jpg,
  // plus a preview.jpg used as cubeMapPreviewUrl. Marzipano expects that
  // preview file to be a single image with all 6 faces stacked vertically
  // in "bdflru" order (each face taking exactly 1/6 of the image height)
  // — not a single face — so it's built here as its own small canvas
  // rather than reusing one face's blob directly.
  // Builds the vertical 6-face strip image Marzipano's ImageUrlSource
  // expects for cubeMapPreviewUrl: each face resized to a small square
  // and stacked in "bdflru" order (Marzipano's default cubeMapPreviewFaceOrder).
  function buildCubeMapPreviewCanvas(faces) {
    var order = ['b', 'd', 'f', 'l', 'r', 'u'];
    var facePreviewSize = 256;
    var canvas = document.createElement('canvas');
    canvas.width = facePreviewSize;
    canvas.height = facePreviewSize * order.length;
    var ctx = canvas.getContext('2d');
    order.forEach(function(faceName, i) {
      ctx.drawImage(faces[faceName], 0, i * facePreviewSize, facePreviewSize, facePreviewSize);
    });
    return canvas;
  }

  function downloadTilesZip(sceneId, faces) {
    var zip = new JSZip();
    var root = zip.folder(sceneId);
    var faceNames = ['f', 'b', 'l', 'r', 'u', 'd'];

    var quality = 0.88;
    var promises = faceNames.map(function(faceName) {
      return EquirectToCubemap.canvasToBlob(faces[faceName], quality).then(function(blob) {
        root.folder('1').folder(faceName).folder('0').file('0.jpg', blob);
      });
    });

    var previewCanvas = buildCubeMapPreviewCanvas(faces);
    var previewPromise = EquirectToCubemap.canvasToBlob(previewCanvas, 0.7).then(function(blob) {
      root.file('preview.jpg', blob);
    });
    promises.push(previewPromise);

    return Promise.all(promises).then(function() {
      return zip.generateAsync({ type: 'blob' });
    }).then(function(zipBlob) {
      var url = URL.createObjectURL(zipBlob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'tiles-' + sceneId + '.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
  }

  // -----------------------------------------------------------------------
  // Editor sidebar: lists materi/video/quiz/link for the current scene,
  // and shows a detail form when one is selected.
  // -----------------------------------------------------------------------

  function renderEditorSidebar() {
    var scene = getCurrentScene();
    editorSidebarBody.innerHTML = '';

    if (selectedHotspot) {
      renderHotspotForm(scene, selectedHotspot.type, selectedHotspot.index);
      return;
    }

    // Overview: lists of every hotspot type with add buttons.
    var addRow = document.createElement('div');
    addRow.classList.add('add-buttons-row');
    addRow.appendChild(makeAddButton('+ Materi', function() { addHotspot('materi'); }));
    addRow.appendChild(makeAddButton('+ Video', function() { addHotspot('video'); }));
    addRow.appendChild(makeAddButton('+ Quiz', function() { addHotspot('quiz'); }));
    addRow.appendChild(makeAddButton('+ Link Scene', function() { addHotspot('link'); }));
    editorSidebarBody.appendChild(addRow);

    renderHotspotTypeSection(scene, 'materi', 'Materi');
    renderHotspotTypeSection(scene, 'video', 'Video');
    renderHotspotTypeSection(scene, 'quiz', 'Quiz');
    renderHotspotTypeSection(scene, 'link', 'Navigasi Scene');
  }

  function makeAddButton(label, onClick) {
    var btn = document.createElement('button');
    btn.classList.add('btn-secondary');
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderHotspotTypeSection(scene, type, label) {
    var section = document.createElement('div');
    section.classList.add('hotspot-type-section');

    var heading = document.createElement('h3');
    heading.textContent = label;
    section.appendChild(heading);

    var list = getHotspotList(scene, type);
    if (list.length === 0) {
      var empty = document.createElement('div');
      empty.classList.add('empty-hint');
      empty.textContent = 'Belum ada.';
      section.appendChild(empty);
    } else {
      list.forEach(function(hotspot, index) {
        var row = document.createElement('div');
        row.classList.add('hotspot-item-row');

        var titleSpan = document.createElement('span');
        titleSpan.classList.add('hi-title');
        titleSpan.textContent = hotspotDisplayTitle(hotspot, type, index);
        row.appendChild(titleSpan);

        var delSpan = document.createElement('span');
        delSpan.classList.add('hi-delete');
        delSpan.innerHTML = '&times;';
        delSpan.title = 'Hapus';
        delSpan.addEventListener('click', function(e) {
          e.stopPropagation();
          if (confirm('Hapus item ini?')) {
            list.splice(index, 1);
            selectedHotspot = null;
            clearMarkerOverlay();
            renderEditorSidebar();
            renderSceneList();
          }
        });
        row.appendChild(delSpan);

        row.addEventListener('click', function() {
          selectHotspot(type, index);
        });

        section.appendChild(row);
      });
    }

    editorSidebarBody.appendChild(section);
  }

  function hotspotDisplayTitle(hotspot, type, index) {
    if (type === 'link') {
      var target = findSceneById(hotspot.target);
      return (index + 1) + '. \u2192 ' + (target ? (target.name || target.id) : '(scene tidak ditemukan)');
    }
    return (index + 1) + '. ' + (hotspot.title || '(tanpa judul)');
  }

  function findSceneById(id) {
    for (var i = 0; i < appData.scenes.length; i++) {
      if (appData.scenes[i].id === id) return appData.scenes[i];
    }
    return null;
  }

  // -----------------------------------------------------------------------
  // Add new hotspots (placed at screen center of current view by default)
  // -----------------------------------------------------------------------

  function addHotspot(type) {
    var scene = getCurrentScene();
    var view = marzipanoScenes[currentSceneIndex].view;
    var params = view.parameters();

    if (type === 'materi') {
      scene.materiHotspots.push({
        id: uid('materi-' + scene.id),
        yaw: params.yaw,
        pitch: params.pitch,
        title: 'Materi Baru',
        image: '',
        text: '<p>Tulis konten materi di sini.</p>'
      });
      selectHotspot('materi', scene.materiHotspots.length - 1);
    } else if (type === 'video') {
      scene.videoHotspots.push({
        id: uid('video-' + scene.id),
        yaw: params.yaw,
        pitch: params.pitch,
        title: 'Video Baru',
        videoType: 'youtube',
        videoUrl: '',
        description: ''
      });
      selectHotspot('video', scene.videoHotspots.length - 1);
    } else if (type === 'quiz') {
      scene.quizHotspots.push({
        id: uid('quiz-' + scene.id),
        yaw: params.yaw,
        pitch: params.pitch,
        title: 'Quiz Baru',
        passMark: 70,
        questions: []
      });
      selectHotspot('quiz', scene.quizHotspots.length - 1);
    } else if (type === 'link') {
      // Default target: the next scene in the list (or the first scene,
      // if this is the last one) — just a sane starting point to edit.
      var targetIndex = (currentSceneIndex + 1) % appData.scenes.length;
      scene.linkHotspots.push({
        yaw: params.yaw,
        pitch: params.pitch,
        rotation: 0,
        target: appData.scenes[targetIndex].id
      });
      selectHotspot('link', scene.linkHotspots.length - 1);
    }

    clearMarkerOverlay();
    renderSceneList();
  }

  // -----------------------------------------------------------------------
  // Detail form for a selected hotspot
  // -----------------------------------------------------------------------

  function renderHotspotForm(scene, type, index) {
    var list = getHotspotList(scene, type);
    var hotspot = list[index];
    if (!hotspot) { selectedHotspot = null; renderEditorSidebar(); return; }

    var backBtn = document.createElement('button');
    backBtn.classList.add('btn-secondary');
    backBtn.textContent = '\u2190 Kembali ke daftar';
    backBtn.style.marginBottom = '14px';
    backBtn.addEventListener('click', function() {
      selectedHotspot = null;
      renderEditorSidebar();
      renderMarkerPositions();
    });
    editorSidebarBody.appendChild(backBtn);

    // Position control, shared by every hotspot type.
    editorSidebarBody.appendChild(buildPositionField(type, index, hotspot));

    if (type === 'materi') {
      editorSidebarBody.appendChild(buildMateriForm(hotspot));
    } else if (type === 'video') {
      editorSidebarBody.appendChild(buildVideoForm(hotspot));
    } else if (type === 'quiz') {
      editorSidebarBody.appendChild(buildQuizForm(hotspot));
    } else if (type === 'link') {
      editorSidebarBody.appendChild(buildLinkForm(hotspot));
    }
  }

  function buildPositionField(type, index, hotspot) {
    var wrap = document.createElement('div');

    var label = document.createElement('label');
    label.classList.add('field-label');
    label.textContent = 'Posisi Hotspot';
    wrap.appendChild(label);

    var display = document.createElement('div');
    display.classList.add('yaw-pitch-display');
    var yawBox = document.createElement('div');
    yawBox.classList.add('coord-box');
    var pitchBox = document.createElement('div');
    pitchBox.classList.add('coord-box');
    function refreshCoordBoxes() {
      yawBox.textContent = 'yaw: ' + hotspot.yaw.toFixed(3);
      pitchBox.textContent = 'pitch: ' + hotspot.pitch.toFixed(3);
    }
    refreshCoordBoxes();
    display.appendChild(yawBox);
    display.appendChild(pitchBox);
    wrap.appendChild(display);

    var placeBtn = document.createElement('button');
    placeBtn.classList.add('btn-secondary', 'btn-block');
    placeBtn.style.marginTop = '8px';
    placeBtn.textContent = 'Klik di Panorama untuk Atur Posisi';
    placeBtn.addEventListener('click', function() {
      placingMode = { type: type, index: index };
      viewerHint.textContent = 'Klik di titik manapun pada panorama untuk menempatkan hotspot ini.';
      viewerHint.classList.add('visible');
      renderMarkerPositions();
    });
    wrap.appendChild(placeBtn);

    // Poll for placement completion to refresh the coordinate readout
    // (applyPlacedCoordinates already calls renderEditorSidebar, which
    // rebuilds this whole form fresh, so this is mostly a safety net).
    return wrap;
  }

  function buildMateriForm(hotspot) {
    var wrap = document.createElement('div');

    wrap.appendChild(textField('Judul', hotspot.title, function(v) { hotspot.title = v; }));
    wrap.appendChild(textField('URL Gambar (opsional)', hotspot.image, function(v) { hotspot.image = v; },
      'contoh: img/materi-1.jpg'));
    wrap.appendChild(textAreaField('Konten Materi (HTML)', hotspot.text, function(v) { hotspot.text = v; },
      'Boleh pakai tag HTML dasar: <p>, <strong>, <ul><li>, dst.'));

    wrap.appendChild(saveAndDeleteRow(function() {
      commitAndRefresh();
    }, function() {
      removeSelectedHotspot();
    }));

    return wrap;
  }

  function buildVideoForm(hotspot) {
    var wrap = document.createElement('div');

    wrap.appendChild(textField('Judul', hotspot.title, function(v) { hotspot.title = v; }));

    var typeLabel = document.createElement('label');
    typeLabel.classList.add('field-label');
    typeLabel.textContent = 'Tipe Video';
    wrap.appendChild(typeLabel);
    var typeSelect = document.createElement('select');
    ['youtube', 'file'].forEach(function(opt) {
      var o = document.createElement('option');
      o.value = opt;
      o.textContent = opt === 'youtube' ? 'YouTube / Vimeo (embed URL)' : 'File video langsung (mp4)';
      if (hotspot.videoType === opt) o.selected = true;
      typeSelect.appendChild(o);
    });
    typeSelect.addEventListener('change', function() { hotspot.videoType = typeSelect.value; });
    wrap.appendChild(typeSelect);

    wrap.appendChild(textField('URL Video', hotspot.videoUrl, function(v) { hotspot.videoUrl = v; },
      'contoh: https://www.youtube.com/embed/XXXXXXXXXXX'));
    wrap.appendChild(textAreaField('Deskripsi (opsional)', hotspot.description, function(v) { hotspot.description = v; }));

    wrap.appendChild(saveAndDeleteRow(function() {
      commitAndRefresh();
    }, function() {
      removeSelectedHotspot();
    }));

    return wrap;
  }

  function buildLinkForm(hotspot) {
    var wrap = document.createElement('div');

    var label = document.createElement('label');
    label.classList.add('field-label');
    label.textContent = 'Scene Tujuan';
    wrap.appendChild(label);
    var select = document.createElement('select');
    appData.scenes.forEach(function(s) {
      var o = document.createElement('option');
      o.value = s.id;
      o.textContent = s.name || s.id;
      if (hotspot.target === s.id) o.selected = true;
      select.appendChild(o);
    });
    select.addEventListener('change', function() { hotspot.target = select.value; });
    wrap.appendChild(select);

    wrap.appendChild(numberField('Rotasi Ikon (radian)', hotspot.rotation || 0, function(v) { hotspot.rotation = v; }));

    var note = document.createElement('div');
    note.classList.add('empty-hint');
    note.style.marginTop = '10px';
    note.textContent = 'Catatan: audience tidak bisa memakai hotspot ini untuk pindah scene sampai semua quiz di scene ini dijawab benar.';
    wrap.appendChild(note);

    wrap.appendChild(saveAndDeleteRow(function() {
      commitAndRefresh();
    }, function() {
      removeSelectedHotspot();
    }));

    return wrap;
  }

  function buildQuizForm(hotspot) {
    var wrap = document.createElement('div');

    wrap.appendChild(textField('Judul Quiz', hotspot.title, function(v) { hotspot.title = v; }));
    wrap.appendChild(numberField('Nilai Minimum Lulus (%)', hotspot.passMark != null ? hotspot.passMark : 70,
      function(v) { hotspot.passMark = v; }));

    var qHeading = document.createElement('label');
    qHeading.classList.add('field-label');
    qHeading.textContent = 'Pertanyaan';
    wrap.appendChild(qHeading);

    var questionsContainer = document.createElement('div');
    wrap.appendChild(questionsContainer);

    function renderQuestions() {
      questionsContainer.innerHTML = '';
      (hotspot.questions || []).forEach(function(q, qIndex) {
        questionsContainer.appendChild(buildQuestionBlock(hotspot, q, qIndex, renderQuestions));
      });
    }
    renderQuestions();

    var addQBtn = document.createElement('button');
    addQBtn.classList.add('btn-secondary', 'btn-block');
    addQBtn.textContent = '+ Tambah Pertanyaan';
    addQBtn.addEventListener('click', function() {
      hotspot.questions = hotspot.questions || [];
      hotspot.questions.push({
        id: uid('q'),
        text: '',
        choices: ['', ''],
        correctIndex: 0
      });
      renderQuestions();
    });
    wrap.appendChild(addQBtn);

    wrap.appendChild(saveAndDeleteRow(function() {
      commitAndRefresh();
    }, function() {
      removeSelectedHotspot();
    }));

    return wrap;
  }

  function buildQuestionBlock(hotspot, question, qIndex, onChange) {
    var block = document.createElement('div');
    block.classList.add('question-block');

    var header = document.createElement('div');
    header.classList.add('question-block-header');
    var label = document.createElement('span');
    label.textContent = 'Pertanyaan ' + (qIndex + 1);
    header.appendChild(label);
    var removeBtn = document.createElement('span');
    removeBtn.classList.add('hi-delete');
    removeBtn.innerHTML = '&times;';
    removeBtn.addEventListener('click', function() {
      hotspot.questions.splice(qIndex, 1);
      onChange();
    });
    header.appendChild(removeBtn);
    block.appendChild(header);

    var textInput = document.createElement('textarea');
    textInput.value = question.text;
    textInput.rows = 2;
    textInput.placeholder = 'Tulis pertanyaan di sini';
    textInput.style.marginBottom = '8px';
    textInput.addEventListener('input', function() { question.text = textInput.value; });
    block.appendChild(textInput);

    var choicesWrap = document.createElement('div');
    block.appendChild(choicesWrap);

    function renderChoices() {
      choicesWrap.innerHTML = '';
      question.choices.forEach(function(choiceText, cIndex) {
        var row = document.createElement('div');
        row.classList.add('choice-row');

        var radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'correct-' + question.id;
        radio.checked = question.correctIndex === cIndex;
        radio.title = 'Tandai sebagai jawaban benar';
        radio.addEventListener('change', function() {
          question.correctIndex = cIndex;
        });
        row.appendChild(radio);

        var input = document.createElement('input');
        input.type = 'text';
        input.value = choiceText;
        input.placeholder = 'Pilihan ' + (cIndex + 1);
        input.addEventListener('input', function() {
          question.choices[cIndex] = input.value;
        });
        row.appendChild(input);

        var removeChoiceBtn = document.createElement('span');
        removeChoiceBtn.classList.add('choice-remove');
        removeChoiceBtn.innerHTML = '&times;';
        removeChoiceBtn.addEventListener('click', function() {
          if (question.choices.length <= 2) {
            showToast('Minimal 2 pilihan jawaban diperlukan.');
            return;
          }
          question.choices.splice(cIndex, 1);
          if (question.correctIndex >= question.choices.length) {
            question.correctIndex = question.choices.length - 1;
          } else if (question.correctIndex > cIndex) {
            question.correctIndex -= 1;
          }
          renderChoices();
        });
        row.appendChild(removeChoiceBtn);

        choicesWrap.appendChild(row);
      });
    }
    renderChoices();

    var addChoiceBtn = document.createElement('button');
    addChoiceBtn.classList.add('btn-secondary');
    addChoiceBtn.style.fontSize = '12px';
    addChoiceBtn.style.padding = '6px 10px';
    addChoiceBtn.textContent = '+ Pilihan';
    addChoiceBtn.addEventListener('click', function() {
      question.choices.push('');
      renderChoices();
    });
    block.appendChild(addChoiceBtn);

    return block;
  }

  // -----------------------------------------------------------------------
  // Reusable form field builders
  // -----------------------------------------------------------------------

  function textField(labelText, value, onInput, placeholder) {
    var wrap = document.createElement('div');
    var label = document.createElement('label');
    label.classList.add('field-label');
    label.textContent = labelText;
    wrap.appendChild(label);
    var input = document.createElement('input');
    input.type = 'text';
    input.value = value || '';
    if (placeholder) input.placeholder = placeholder;
    input.addEventListener('input', function() { onInput(input.value); });
    wrap.appendChild(input);
    return wrap;
  }

  function textAreaField(labelText, value, onInput, placeholder) {
    var wrap = document.createElement('div');
    var label = document.createElement('label');
    label.classList.add('field-label');
    label.textContent = labelText;
    wrap.appendChild(label);
    var textarea = document.createElement('textarea');
    textarea.value = value || '';
    if (placeholder) textarea.placeholder = placeholder;
    textarea.addEventListener('input', function() { onInput(textarea.value); });
    wrap.appendChild(textarea);
    return wrap;
  }

  function numberField(labelText, value, onInput) {
    var wrap = document.createElement('div');
    var label = document.createElement('label');
    label.classList.add('field-label');
    label.textContent = labelText;
    wrap.appendChild(label);
    var input = document.createElement('input');
    input.type = 'number';
    input.value = value;
    input.step = 'any';
    input.addEventListener('input', function() {
      var n = parseFloat(input.value);
      onInput(isNaN(n) ? 0 : n);
    });
    wrap.appendChild(input);
    return wrap;
  }

  function saveAndDeleteRow(onSave, onDelete) {
    var row = document.createElement('div');
    row.classList.add('btn-row');

    var saveBtn = document.createElement('button');
    saveBtn.classList.add('btn-primary', 'btn-block');
    saveBtn.textContent = 'Simpan';
    saveBtn.addEventListener('click', onSave);
    row.appendChild(saveBtn);

    var deleteBtn = document.createElement('button');
    deleteBtn.classList.add('btn-danger');
    deleteBtn.textContent = 'Hapus';
    deleteBtn.addEventListener('click', onDelete);
    row.appendChild(deleteBtn);

    return row;
  }

  function commitAndRefresh() {
    clearMarkerOverlay();
    renderSceneList();
    showToast('Perubahan disimpan di sesi ini. Klik "Export data.js" untuk mengunduh file final.');
  }

  function removeSelectedHotspot() {
    if (!selectedHotspot) return;
    if (!confirm('Hapus item ini?')) return;
    var scene = getCurrentScene();
    var list = getHotspotList(scene, selectedHotspot.type);
    list.splice(selectedHotspot.index, 1);
    selectedHotspot = null;
    clearMarkerOverlay();
    renderSceneList();
    renderEditorSidebar();
  }

  // -----------------------------------------------------------------------
  // Scene meta editor (name/id) — simple prompt-based for now.
  // -----------------------------------------------------------------------

  document.querySelector('#editSceneMetaBtn').addEventListener('click', function() {
    var scene = getCurrentScene();
    var newName = prompt('Nama scene (ditampilkan di judul & tooltip navigasi):', scene.name || '');
    if (newName !== null && newName.trim() !== '') {
      scene.name = newName.trim();
      currentSceneTitle.textContent = scene.name;
      renderSceneList();
    }
  });

  // -----------------------------------------------------------------------
  // Export / Import
  // -----------------------------------------------------------------------

  var jsonModalOverlay = document.querySelector('#jsonModalOverlay');
  var jsonModalTitle = document.querySelector('#jsonModalTitle');
  var jsonModalInstructions = document.querySelector('#jsonModalInstructions');
  var jsonModalTextarea = document.querySelector('#jsonModalTextarea');
  var jsonModalCopyBtn = document.querySelector('#jsonModalCopyBtn');
  var jsonModalDownloadBtn = document.querySelector('#jsonModalDownloadBtn');
  var jsonModalClose = document.querySelector('#jsonModalClose');

  function buildDataJsSource() {
    // Reconstruct the settings block from the original load (preserved
    // as-is since the CMS doesn't currently edit tour-wide settings).
    var exportObj = {
      scenes: appData.scenes,
      name: appData.name,
      settings: appData.settings
    };
    return 'var APP_DATA = ' + JSON.stringify(exportObj, null, 2) + ';\n';
  }

  document.querySelector('#exportBtn').addEventListener('click', function() {
    jsonModalTitle.textContent = 'Export data.js';
    jsonModalInstructions.textContent =
      'Salin teks di bawah ini dan ganti seluruh isi file data.js pada paket tur VR Anda, lalu re-zip sebelum upload ke Moodle. Atau langsung klik "Download data.js".';
    jsonModalTextarea.value = buildDataJsSource();
    jsonModalDownloadBtn.style.display = 'inline-block';
    jsonModalCopyBtn.style.display = 'inline-block';
    jsonModalOverlay.classList.add('visible');
  });

  jsonModalDownloadBtn.addEventListener('click', function() {
    var blob = new Blob([jsonModalTextarea.value], { type: 'text/javascript' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'data.js';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('data.js diunduh.');
  });

  jsonModalCopyBtn.addEventListener('click', function() {
    jsonModalTextarea.select();
    try {
      document.execCommand('copy');
      showToast('Disalin ke clipboard.');
    } catch (e) {
      showToast('Gagal menyalin otomatis — silakan salin manual.');
    }
  });

  jsonModalClose.addEventListener('click', function() {
    jsonModalOverlay.classList.remove('visible');
  });
  jsonModalOverlay.addEventListener('click', function(e) {
    if (e.target === jsonModalOverlay) jsonModalOverlay.classList.remove('visible');
  });

  document.querySelector('#importBtn').addEventListener('click', function() {
    document.querySelector('#importFileInput').click();
  });

  document.querySelector('#importFileInput').addEventListener('change', function(e) {
    var file = e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function() {
      try {
        var text = reader.result;
        // The file is a `var APP_DATA = {...};` statement — evaluate it
        // in an isolated function scope to extract the object safely.
        var extractFn = new Function(text + '\nreturn APP_DATA;');
        var imported = extractFn();
        if (!imported || !Array.isArray(imported.scenes)) {
          throw new Error('File tidak berisi APP_DATA.scenes yang valid.');
        }
        appData = imported;
        currentSceneIndex = 0;
        selectedHotspot = null;
        placingMode = null;

        // Rebuild the Marzipano viewer entirely against the new data.
        if (viewer) {
          viewer.destroy();
        }
        initViewer();
        showToast('data.js berhasil diimpor.');
      } catch (err) {
        alert('Gagal membaca file: ' + err.message);
      }
      document.querySelector('#importFileInput').value = '';
    };
    reader.readAsText(file);
  });

  // -----------------------------------------------------------------------
  // Boot
  // -----------------------------------------------------------------------

  initViewer();

})();
