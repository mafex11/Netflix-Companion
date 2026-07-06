// netflix-auto-skip/pip.js
// Owns the captioned Picture-in-Picture path: opens a Document PiP window,
// relocates Netflix's <video> element into it, and mirrors Netflix's caption
// DOM into a caption band underneath. Fallback (Firefox, Safari, old Chrome)
// leaves behavior identical to plain video.requestPictureInPicture().

// Module-scope state — set on open, cleared on close.
let pipWindow = null;
let placeholder = null;
let mirrorObserver = null;

function hasDocumentPipSupport() {
  return typeof window !== "undefined" && "documentPictureInPicture" in window;
}

function isCaptionedPipOpen() {
  return !!(pipWindow && !pipWindow.closed);
}

// Build the PiP document body: a black flex column with a video slot on top and
// a caption band pinned to the bottom. Inline styles only — the PiP window
// doesn't inherit the main page's stylesheet, and we want zero extra requests.
function buildPipDom(pipDoc) {
  const body = pipDoc.body;
  body.style.cssText =
    "margin:0;background:#000;color:#fff;font-family:'Netflix Sans','Helvetica Neue',Helvetica,Arial,sans-serif;" +
    "height:100vh;display:flex;flex-direction:column;overflow:hidden;";

  const videoSlot = pipDoc.createElement("div");
  videoSlot.id = "nf-pip-video-slot";
  videoSlot.style.cssText =
    "flex:1;min-height:0;display:flex;align-items:center;justify-content:center;background:#000;";
  body.appendChild(videoSlot);

  const captionBand = pipDoc.createElement("div");
  captionBand.id = "nf-pip-captions";
  captionBand.style.cssText =
    "flex:0 0 auto;min-height:36px;padding:6px 10px;background:rgba(0,0,0,0.7);" +
    "color:#fff;text-align:center;font-weight:600;line-height:1.25;" +
    "text-shadow:0 0 4px rgba(0,0,0,0.9);";
  // Font size scales with window width; resize listener refreshes it.
  function updateFont() {
    const w = pipDoc.defaultView.innerWidth;
    captionBand.style.fontSize = Math.max(12, Math.round(w * 0.032)) + "px";
  }
  updateFont();
  pipDoc.defaultView.addEventListener("resize", updateFont);

  return { videoSlot, captionBand };
}

// Style the <video> element for the PiP window (fills the slot, keeps aspect).
function fitVideoIntoSlot(video) {
  video.style.width = "100%";
  video.style.height = "100%";
  video.style.objectFit = "contain";
  video.style.background = "#000";
}

async function openCaptionedPip(video) {
  if (!video) return;
  if (isCaptionedPipOpen()) return;

  if (!hasDocumentPipSupport()) {
    await video.requestPictureInPicture();
    return;
  }

  // Size the request window to the video's aspect ratio; fall back to 16:9.
  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const width = 480;
  const height = Math.round((width * vh) / vw);

  pipWindow = await window.documentPictureInPicture.requestWindow({ width, height });

  const { videoSlot } = buildPipDom(pipWindow.document);

  // Leave a placeholder in the main document so we can restore the video's
  // exact original position on close. Netflix's player engine drives the same
  // <video> object regardless of which document it lives in.
  placeholder = document.createComment("nf-companion-pip-placeholder");
  video.parentNode.insertBefore(placeholder, video);
  videoSlot.appendChild(video);
  fitVideoIntoSlot(video);

  // Any user or programmatic close routes through the same teardown path.
  pipWindow.addEventListener("pagehide", () => {
    closeCaptionedPip();
  });
}

async function closeCaptionedPip() {
  // Move the video back to its placeholder before closing the window, so the
  // element is safely re-parented while the PiP document still exists.
  if (placeholder && placeholder.parentNode) {
    const currentVideo = pipWindow && pipWindow.document.querySelector("video");
    if (currentVideo) {
      // Clear the sizing we added so Netflix's CSS resumes control.
      currentVideo.style.width = "";
      currentVideo.style.height = "";
      currentVideo.style.objectFit = "";
      currentVideo.style.background = "";
      placeholder.parentNode.insertBefore(currentVideo, placeholder);
    }
    placeholder.remove();
  }
  placeholder = null;

  if (pipWindow && !pipWindow.closed) {
    pipWindow.close();
  }
  pipWindow = null;

  if (document.pictureInPictureElement) {
    // If a native PiP is somehow open (fallback path), close it too.
    try {
      await document.exitPictureInPicture();
    } catch (_) {}
  }
}
