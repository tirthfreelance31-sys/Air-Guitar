/**
 * Pure coordinate helpers that mirror CSS `object-fit: cover; object-position: center;`
 * and horizontal mirroring (`transform: scaleX(-1)`).
 */

/**
 * Compute the rendered rectangle of a video inside a viewport when using
 * `object-fit: cover` centered both horizontally and vertically.
 *
 * @param {number} viewWidth  Container/canvas width in CSS pixels.
 * @param {number} viewHeight Container/canvas height in CSS pixels.
 * @param {number} videoWidth Intrinsic video width in pixels.
 * @param {number} videoHeight Intrinsic video height in pixels.
 * @returns {{scale: number, renderedWidth: number, renderedHeight: number, offsetX: number, offsetY: number} | null}
 */
export function computeCoverTransform(viewWidth, viewHeight, videoWidth, videoHeight) {
  if (viewWidth <= 0 || viewHeight <= 0 || videoWidth <= 0 || videoHeight <= 0) {
    return null;
  }

  const scale = Math.max(viewWidth / videoWidth, viewHeight / videoHeight);
  const renderedWidth = videoWidth * scale;
  const renderedHeight = videoHeight * scale;

  return {
    scale,
    renderedWidth,
    renderedHeight,
    offsetX: (viewWidth - renderedWidth) / 2,
    offsetY: (viewHeight - renderedHeight) / 2,
  };
}

/**
 * Mirror a raw MediaPipe normalized landmark (x in [0, 1]) into mirrored video space.
 * @param {{x: number, y: number}} landmark
 * @returns {{x: number, y: number}}
 */
export function mirrorNormalizedPoint(landmark) {
  return {
    x: 1 - landmark.x,
    y: landmark.y,
  };
}

/**
 * Project a normalized point onto canvas CSS pixel coordinates using a cover transform.
 *
 * @param {{x: number, y: number}} point Normalized point (already mirrored if mirrored=false).
 * @param {{renderedWidth: number, renderedHeight: number, offsetX: number, offsetY: number}} transform
 * @param {boolean} [applyMirror=false] Flip horizontally inside the projection if point is raw.
 * @returns {{x: number, y: number}}
 */
export function mapPointToCanvas(point, transform, applyMirror = false) {
  const xNorm = applyMirror ? 1 - point.x : point.x;
  return {
    x: transform.offsetX + xNorm * transform.renderedWidth,
    y: transform.offsetY + point.y * transform.renderedHeight,
  };
}

/**
 * Inverse of mapPointToCanvas (with mirrored normalized coordinates).
 * Converts CSS canvas pixels back into normalized mirrored video coordinates.
 *
 * @param {{x: number, y: number}} pointPx
 * @param {{renderedWidth: number, renderedHeight: number, offsetX: number, offsetY: number}} transform
 * @returns {{x: number, y: number}}
 */
export function unprojectCanvasToNorm(pointPx, transform) {
  return {
    x: (pointPx.x - transform.offsetX) / transform.renderedWidth,
    y: (pointPx.y - transform.offsetY) / transform.renderedHeight,
  };
}
