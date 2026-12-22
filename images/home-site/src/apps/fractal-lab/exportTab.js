// Exports open in a tab of their own (2D and 3D share this).

/**
 * A tab for an export that takes a while, opened NOW (in the click, so no
 * popup blocker stops it); show(canvas) puts the finished JPG in it.
 */
export function exportTab(title, w, h) {
  const win = window.open("", "_blank");
  win?.document.write(
    `<title>${title}</title><body style="margin:0;background:#020617;color:#e2e8f0;` +
      `font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh">` +
      `${w}×${h}…</body>`,
  );
  return {
    show(canvas, done) {
      canvas.toBlob(
        (blob) => {
          const url = URL.createObjectURL(blob);
          if (win) win.location = url;
          else window.open(url, "_blank");
          setTimeout(() => URL.revokeObjectURL(url), 60000);
          done?.();
        },
        "image/jpeg",
        0.92,
      );
    },
  };
}

/**
 * Calls step() until it returns true, each call a task of its own. An
 * export runs while its tab is in front, and a page left behind gets its
 * animation frames and timers throttled to about one a second (or none at
 * all), while messages keep coming.
 */
export function runTasks(step) {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    if (step()) channel.port1.close();
    else channel.port2.postMessage(null);
  };
  channel.port2.postMessage(null);
}
