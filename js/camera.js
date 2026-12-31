/**
 * Camera access helpers with clear, actionable error messages when blocked or unavailable.
 */

export class UserFacingError extends Error {
  /**
   * @param {string} title
   * @param {string} message
   * @param {string[]} tips
   * @param {unknown} [cause]
   */
  constructor(title, message, tips = [], cause = undefined) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "UserFacingError";
    this.title = title;
    this.tips = tips;
  }
}

export function classifyCameraError(error) {
  const errName = error?.name ?? "";

  if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
    return new UserFacingError(
      "Camera access blocked",
      "Permission to use your camera was denied, so fingertip tracking cannot start.",
      [
        "Click the camera or lock icon in your browser's address bar and set Camera to Allow.",
        "If you blocked it at the OS level, check your system Privacy settings for your browser.",
        "Reload or click Try Again once permission is enabled.",
      ],
      error,
    );
  }

  if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
    return new UserFacingError(
      "No camera found",
      "We could not detect a webcam connected to this device.",
      [
        "Plug in or enable a webcam and open any hardware camera privacy shutter.",
        "Make sure your browser can see the camera in its site settings.",
      ],
      error,
    );
  }

  if (errName === "NotReadableError" || errName === "TrackStartError") {
    return new UserFacingError(
      "Camera is busy",
      "Your camera could not be opened because another app or browser tab may be using it.",
      [
        "Close video-calling apps (Zoom, Meet, Teams) or other camera tabs.",
        "Click Try Again once the camera is free.",
      ],
      error,
    );
  }

  if (errName === "OverconstrainedError") {
    return new UserFacingError(
      "Camera settings unsupported",
      "Your camera did not match the requested video constraints.",
      ["Try reconnecting the camera or switching to a different webcam in browser settings."],
      error,
    );
  }

  if (errName === "SecurityError") {
    return new UserFacingError(
      "Secure connection required",
      "Browsers only allow webcam access on https:// pages or http://localhost.",
      [
        "Open this app via http://localhost or an https:// URL (such as GitHub Pages).",
        "Do not open index.html directly via a file:// path.",
      ],
      error,
    );
  }

  return new UserFacingError(
    "Unable to start camera",
    error?.message || "An unexpected error occurred while accessing your camera.",
    [
      "Check that your camera is plugged in and permitted for this site.",
      "Click Try Again or reload the page.",
    ],
    error,
  );
}

/**
 * Request the user-facing webcam stream and bind it to `videoElement`.
 *
 * @param {HTMLVideoElement} videoElement
 * @returns {Promise<MediaStream>}
 */
export async function startWebcam(videoElement) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw classifyCameraError(new DOMException("Insecure context or unsupported browser", "SecurityError"));
  }

  const preferredConstraints = {
    audio: false,
    video: {
      facingMode: "user",
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  };

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(preferredConstraints);
  } catch (err) {
    // Fallback to relaxed constraints only for OverconstrainedError.
    if (err?.name === "OverconstrainedError") {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      } catch (fallbackErr) {
        throw classifyCameraError(fallbackErr);
      }
    } else {
      throw classifyCameraError(err);
    }
  }

  videoElement.srcObject = stream;
  try {
    await waitForVideoReady(videoElement);
    await videoElement.play();
  } catch (err) {
    stopWebcam(videoElement, stream);
    throw classifyCameraError(err);
  }

  return stream;
}

function waitForVideoReady(videoElement) {
  if (videoElement.readyState >= 1 && videoElement.videoWidth > 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = (event) => {
      cleanup();
      reject(event?.error || new Error("Video metadata failed to load."));
    };
    const cleanup = () => {
      videoElement.removeEventListener("loadedmetadata", onLoaded);
      videoElement.removeEventListener("error", onError);
    };
    videoElement.addEventListener("loadedmetadata", onLoaded, { once: true });
    videoElement.addEventListener("error", onError, { once: true });
  });
}

/**
 * Stop all active tracks on a stream and detach it from the video element.
 *
 * @param {HTMLVideoElement} videoElement
 * @param {MediaStream | null} stream
 */
export function stopWebcam(videoElement, stream) {
  const targetStream = stream ?? videoElement?.srcObject;
  if (targetStream && typeof targetStream.getTracks === "function") {
    for (const track of targetStream.getTracks()) {
      track.stop();
    }
  }
  if (videoElement) {
    videoElement.srcObject = null;
  }
}
