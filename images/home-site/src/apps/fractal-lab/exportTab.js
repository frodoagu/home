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
