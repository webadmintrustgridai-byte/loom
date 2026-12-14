/**
 * Captures a compact JPEG poster thumbnail from a local object URL without blocking UI flow.
 */
export async function captureVideoThumbnail(videoUrl: string): Promise<string | undefined> {
  if (typeof document === "undefined" || !videoUrl) return undefined;
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    let settled = false;

    const finish = (value?: string) => {
      if (settled) return;
      settled = true;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      resolve(value);
    };

    const drawFrame = () => {
      try {
        const w = Math.min(320, video.videoWidth || 320);
        const h = Math.min(180, video.videoHeight || 180);
        if (w <= 0 || h <= 0) {
          finish(undefined);
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          finish(undefined);
          return;
        }
        ctx.drawImage(video, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
        finish(dataUrl.length <= 160_000 ? dataUrl : undefined);
      } catch {
        finish(undefined);
      }
    };

    const timer = window.setTimeout(() => finish(undefined), 2500);
    video.onloadeddata = () => {
      try {
        if (Number.isFinite(video.duration) && video.duration > 1) {
          video.currentTime = Math.min(1, video.duration / 4);
        } else {
          window.clearTimeout(timer);
          drawFrame();
        }
      } catch {
        window.clearTimeout(timer);
        drawFrame();
      }
    };
    video.onseeked = () => {
      window.clearTimeout(timer);
      drawFrame();
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      finish(undefined);
    };
    video.src = videoUrl;
  });
}
