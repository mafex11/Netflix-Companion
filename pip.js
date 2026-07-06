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

// Task 1 stub: forward to plain PiP. Later tasks replace this body with the
// full Document-PiP open flow.
async function openCaptionedPip(video) {
  if (!video) return;
  if (!hasDocumentPipSupport()) {
    await video.requestPictureInPicture();
    return;
  }
  // Filled in by later tasks. For now, still fall back so the button works.
  await video.requestPictureInPicture();
}

async function closeCaptionedPip() {
  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
  }
}
