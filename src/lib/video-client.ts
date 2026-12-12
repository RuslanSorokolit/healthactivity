// Video helpers. withFirstFrame is safe on the server too; videoPoster needs a browser.

/**
 * Adds a media fragment so iPhone Safari draws the first frame instead of a black box
 * (it ignores preload="metadata" for the picture). The fragment never reaches the server.
 */
export function withFirstFrame(url: string): string {
  return url.includes("#") ? url : `${url}#t=0.001`;
}

/**
 * The first frame of a video as a JPEG data URL, for the `poster` of a preview.
 * Best effort: resolves null when the browser can't decode the video in time (e.g. an iPhone
 * HEVC .mov in desktop Chrome), and the player then simply shows its own picture.
 */
export function videoPoster(url: string, maxSide = 720, timeoutMs = 6000): Promise<string | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    let done = false;
    let nudge: ReturnType<typeof setTimeout> | undefined;

    const finish = (out: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(nudge);
      v.pause();
      v.removeAttribute("src");
      v.load();
      resolve(out);
    };

    const grab = () => {
      if (done || !v.videoWidth || !v.videoHeight) return;
      try {
        const scale = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return finish(null);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        // Some browsers hand over an all-black frame before decoding; a black poster is no better.
        if (isBlank(ctx, canvas.width, canvas.height)) return finish(null);
        finish(canvas.toDataURL("image/jpeg", 0.8));
      } catch {
        finish(null);
      }
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.setAttribute("muted", "");
    v.setAttribute("playsinline", "");
    v.addEventListener("error", () => finish(null));
    v.addEventListener("seeked", grab);
    v.addEventListener("loadedmetadata", () => {
      // A tenth of a second in: the very first frame of a phone video is sometimes black.
      v.currentTime = Math.min(0.1, (v.duration || 0.2) / 2);
      // iPhone Safari may not fetch picture data for a seek alone; a muted inline play makes it.
      nudge = setTimeout(() => {
        if (done) return;
        v.addEventListener("timeupdate", grab, { once: true });
        v.play().catch(() => {});
      }, 1500);
    });
    v.src = url;
    v.load();
  });
}

function isBlank(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const { data } = ctx.getImageData(0, 0, w, h);
  const step = Math.max(4, Math.floor(data.length / 4 / 400) * 4); // ~400 sampled pixels
  for (let i = 0; i < data.length; i += step) {
    if (data[i] + data[i + 1] + data[i + 2] > 30) return false;
  }
  return true;
}
