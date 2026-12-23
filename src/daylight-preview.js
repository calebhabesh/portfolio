// Development only: a slider for the hour, shown when the URL has ?hour=.
export function initDaylightPreview(setHour) {
  const url = new URL(location.href);
  if (!url.searchParams.has("hour")) return () => {};
  const panel = document.createElement("label");
  panel.style.cssText = "position:fixed;z-index:9999;left:16px;bottom:16px;display:flex;gap:10px;align-items:center;"
    + "padding:8px 12px;border-radius:8px;background:#111613;color:#f7f6f2;font:13px/1 monospace";
  const slider = Object.assign(document.createElement("input"), { type: "range", min: 0, max: 23.95, step: 0.05 });
  slider.style.width = "240px";
  slider.setAttribute("aria-label", "Toronto hour");
  const readout = document.createElement("output");
  panel.append(slider, readout);
  document.body.append(panel);

  function show() {
    const hour = Number(slider.value);
    const { day, golden, night } = setHour(hour);
    const minutes = String(Math.floor((hour % 1) * 60 + 1e-6)).padStart(2, "0");
    const percent = (value) => Math.round(value * 100);
    readout.textContent = `${String(Math.floor(hour)).padStart(2, "0")}:${minutes} `
      + `day ${percent(day)} golden ${percent(golden)} night ${percent(night)}`;
  }
  slider.addEventListener("input", show);
  // Keep the hour across reloads without adding history entries.
  slider.addEventListener("change", () => {
    url.searchParams.set("hour", slider.value);
    history.replaceState(history.state, "", url);
  });
  slider.value = url.searchParams.get("hour") || "12";
  show();
  return () => panel.remove();
}
