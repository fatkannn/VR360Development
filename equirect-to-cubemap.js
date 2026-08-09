/*
 * equirect-to-cubemap.js
 * Converts a single equirectangular (2:1 aspect) panorama image into the
 * 6 cube faces Marzipano's CubeGeometry expects (front/back/left/right/
 * up/down), entirely in the browser using the Canvas 2D API. No server,
 * no upload — everything happens locally in memory.
 *
 * Used by cms.js's "add scene" / "replace scene image" workflow. Output
 * is a single square tile per face (one-level cube geometry) rather than
 * the multi-resolution tile pyramid the original Marzipano Tool export
 * produces — simpler to generate client-side, at some cost to progressive
 * loading quality for very large panoramas.
 */
'use strict';

var EquirectToCubemap = (function() {

  // Face definitions: for each output pixel (u, v) in [-1, 1] range on
  // the cube face, compute the 3D direction vector, then convert that to
  // (longitude, latitude) to sample from the equirectangular source.
  // This mirrors the standard equirect->cubemap remap math.
  var FACES = [
    { name: 'f', dir: function(u, v) { return [ u,  v, -1]; } }, // front  (-Z)
    { name: 'b', dir: function(u, v) { return [-u,  v,  1]; } }, // back   (+Z)
    { name: 'l', dir: function(u, v) { return [-1,  v, -u]; } }, // left   (-X)
    { name: 'r', dir: function(u, v) { return [ 1,  v,  u]; } }, // right  (+X)
    { name: 'u', dir: function(u, v) { return [ u,  1,  v]; } }, // up     (+Y)
    { name: 'd', dir: function(u, v) { return [ u, -1, -v]; } }  // down   (-Y)
  ];

  // Renders one cube face at faceSize x faceSize into a new canvas,
  // sampling from the source equirectangular image via nearest-neighbor
  // (fast; adequate for tour panoramas, which are usually viewed at
  // less than 1:1 pixel scale anyway).
  function renderFace(sourceCtx, sourceWidth, sourceHeight, faceDef, faceSize) {
    var canvas = document.createElement('canvas');
    canvas.width = faceSize;
    canvas.height = faceSize;
    var ctx = canvas.getContext('2d');
    var outImageData = ctx.createImageData(faceSize, faceSize);
    var srcImageData = sourceCtx.getImageData(0, 0, sourceWidth, sourceHeight);
    var srcData = srcImageData.data;
    var outData = outImageData.data;

    for (var py = 0; py < faceSize; py++) {
      var v = (py / (faceSize - 1)) * 2 - 1;
      for (var px = 0; px < faceSize; px++) {
        var u = (px / (faceSize - 1)) * 2 - 1;
        var dir = faceDef.dir(u, v);
        var x = dir[0], y = dir[1], z = dir[2];
        var len = Math.sqrt(x * x + y * y + z * z);
        x /= len; y /= len; z /= len;

        var lon = Math.atan2(x, -z);        // -PI..PI
        var lat = Math.asin(Math.max(-1, Math.min(1, y))); // -PI/2..PI/2

        var sx = Math.floor(((lon / Math.PI) * 0.5 + 0.5) * sourceWidth);
        var sy = Math.floor((0.5 - (lat / Math.PI)) * sourceHeight);
        sx = Math.max(0, Math.min(sourceWidth - 1, sx));
        sy = Math.max(0, Math.min(sourceHeight - 1, sy));

        var srcIdx = (sy * sourceWidth + sx) * 4;
        var outIdx = (py * faceSize + px) * 4;
        outData[outIdx] = srcData[srcIdx];
        outData[outIdx + 1] = srcData[srcIdx + 1];
        outData[outIdx + 2] = srcData[srcIdx + 2];
        outData[outIdx + 3] = 255;
      }
    }

    ctx.putImageData(outImageData, 0, 0);
    return canvas;
  }

  // Convert an already-loaded <img> (equirectangular, ideally 2:1 aspect)
  // into 6 face canvases. Returns { f, b, l, r, u, d } -> canvas.
  // faceSize defaults to a size derived from the source resolution
  // (capped for performance) if not specified.
  function convert(imgEl, faceSize, onProgress) {
    return new Promise(function(resolve, reject) {
      try {
        var sourceCanvas = document.createElement('canvas');
        sourceCanvas.width = imgEl.naturalWidth;
        sourceCanvas.height = imgEl.naturalHeight;
        var sourceCtx = sourceCanvas.getContext('2d');
        sourceCtx.drawImage(imgEl, 0, 0);

        if (!faceSize) {
          // A reasonable default: half the source height, clamped to a
          // sane range so very large uploads don't hang the browser and
          // very small ones aren't upscaled uselessly.
          faceSize = Math.max(512, Math.min(2048, Math.round(imgEl.naturalHeight / 2)));
        }

        var result = {};
        var total = FACES.length;
        FACES.forEach(function(faceDef, i) {
          result[faceDef.name] = renderFace(sourceCtx, sourceCanvas.width, sourceCanvas.height, faceDef, faceSize);
          if (onProgress) onProgress((i + 1) / total);
        });

        resolve({ faces: result, faceSize: faceSize });
      } catch (err) {
        reject(err);
      }
    });
  }

  function canvasToBlob(canvas, quality) {
    return new Promise(function(resolve) {
      canvas.toBlob(function(blob) { resolve(blob); }, 'image/jpeg', quality || 0.88);
    });
  }

  return {
    convert: convert,
    canvasToBlob: canvasToBlob
  };

})();
