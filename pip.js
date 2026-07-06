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

// Find Netflix's live caption container in the MAIN document. Netflix keeps
// writing captions here even after we move the <video> away, because the
// subtitle engine listens to `timeupdate` on the video, not to DOM parentage.
function findTimedTextEl() {
  return document.querySelector(".player-timedtext");
}

// Copy a fresh clone of the source subtree into destEl. cloneNode(true)
// preserves Netflix's positioning spans and inline styles so text and any
// image-based subtitle nodes render the same as they do in the main window.
function syncCaptionsInto(destEl, sourceEl) {
  while (destEl.firstChild) destEl.removeChild(destEl.firstChild);
  if (!sourceEl) return;
  for (const child of sourceEl.childNodes) {
    destEl.appendChild(child.cloneNode(true));
  }
}

// Start observing the timedtext container. If Netflix rebuilds the container
// (subtitle-track switch), rebindIfDetached picks up the new element on the
// next mutation tick.
function startCaptionMirror(destEl) {
  if (mirrorObserver) stopCaptionMirror();
  let currentSource = findTimedTextEl();

  function rebindIfDetached() {
    if (!currentSource || !document.contains(currentSource)) {
      currentSource = findTimedTextEl();
      if (mirrorObserver) mirrorObserver.disconnect();
      if (currentSource && mirrorObserver) {
        mirrorObserver.observe(currentSource, {
          childList: true, subtree: true, characterData: true,
        });
        // Sync now so a freshly-bound source (e.g. after a language switch)
        // shows immediately rather than waiting for its next mutation.
        syncCaptionsInto(destEl, currentSource);
      }
    }
  }

  syncCaptionsInto(destEl, currentSource);

  mirrorObserver = new MutationObserver(() => {
    rebindIfDetached();
    syncCaptionsInto(destEl, currentSource);
  });

  if (currentSource) {
    mirrorObserver.observe(currentSource, {
      childList: true, subtree: true, characterData: true,
    });
  }

  // Also observe the main <body> subtree for the case where .player-timedtext
  // appears AFTER PiP opens (e.g. user turns subtitles on later). Netflix builds
  // that element deep in the player tree, not as a direct body child, so this
  // must watch the subtree — otherwise the late-subtitle case never fires.
  const bodyObserver = new MutationObserver(() => rebindIfDetached());
  bodyObserver.observe(document.body, { childList: true, subtree: true });
  // Stash on the observer instance so stopCaptionMirror can disconnect it.
  mirrorObserver._body = bodyObserver;
}

function stopCaptionMirror() {
  if (mirrorObserver) {
    mirrorObserver.disconnect();
    if (mirrorObserver._body) mirrorObserver._body.disconnect();
  }
  mirrorObserver = null;
}

async function openCaptionedPip(video) {
  if (!video) return;
  if (isCaptionedPipOpen()) return;

  if (!hasDocumentPipSupport()) {
    await video.requestPictureInPicture();
    return;
  }

  const vw = video.videoWidth || 1280;
  const vh = video.videoHeight || 720;
  const width = 480;
  const height = Math.round((width * vh) / vw);

  try {
    pipWindow = await window.documentPictureInPicture.requestWindow({ width, height });
  } catch (err) {
    // Some Chrome policies (enterprise, some Linux configs) allow the feature
    // detection to succeed but reject the actual request. Fall through to plain
    // PiP so the user still gets *some* PiP.
    console.log("[netflix-companion] Document PiP unavailable, using native PiP", err);
    pipWindow = null;
    await video.requestPictureInPicture();
    return;
  }

  // Video could have been torn down between click and window open (Netflix
  // navigates between titles, etc.). Bail cleanly.
  if (!video.isConnected) {
    pipWindow.close();
    pipWindow = null;
    return;
  }

  const { videoSlot, captionBand } = buildPipDom(pipWindow.document);

  placeholder = document.createComment("nf-companion-pip-placeholder");
  video.parentNode.insertBefore(placeholder, video);
  videoSlot.appendChild(video);
  fitVideoIntoSlot(video);

  pipWindow.addEventListener("pagehide", () => {
    closeCaptionedPip();
  });

  startCaptionMirror(captionBand);
}

async function closeCaptionedPip() {
  stopCaptionMirror();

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
      // Only drop the placeholder once the video is back in its spot. If the
      // video wasn't found, keep the placeholder as the restore anchor rather
      // than orphaning the element.
      placeholder.remove();
    }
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
