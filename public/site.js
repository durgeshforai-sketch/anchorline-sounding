// Small helpers only. Every page works without this file.
for (const f of document.querySelectorAll("[data-ask]")) {
  const out = f.querySelector("output"), input = f.querySelector("input"), button = f.querySelector("button");
  const ask = async () => {
    if (!input.value.trim()) return input.focus();
    out.hidden = false; out.textContent = "Looking through the records."; button.disabled = true;
    try { const r = await fetch("/ask", { method: "POST", headers: { accept: "application/json" }, body: new URLSearchParams({ q: input.value }) }); out.textContent = (await r.json()).answer; }
    catch { out.textContent = "The question did not go through. Check the connection and try again."; }
    button.disabled = false;
  };
  f.addEventListener("submit", (e) => { e.preventDefault(); ask(); });
  for (const b of f.querySelectorAll("[data-q]")) b.addEventListener("click", () => { input.value = b.dataset.q; ask(); });
}
for (const bar of document.querySelectorAll("[data-filters]")) {
  const rows = [...document.querySelectorAll("[data-filterable] tbody tr")], find = bar.querySelector("[data-find]"), state = bar.querySelector("[data-state]"), count = bar.querySelector("[data-count]");
  const run = () => { let n = 0; for (const r of rows) { const show = (!state.value || r.dataset.state === state.value) && r.textContent.toLowerCase().includes(find.value.trim().toLowerCase()); r.hidden = !show; if (show) n++; } count.textContent = n === rows.length ? `${n} trades` : `${n} of ${rows.length} trades`; };
  find.addEventListener("input", run); state.addEventListener("change", run); run();
}
for (const svg of document.querySelectorAll("[data-chart]")) {
  const pts = JSON.parse(svg.dataset.chart), tip = svg.parentElement.querySelector(".tip"), cur = svg.querySelector(".cursor"); if (!pts.length) continue;
  const hide = () => { tip.hidden = true; cur.setAttribute("hidden", ""); };
  svg.addEventListener("pointermove", (e) => {
    const box = svg.getBoundingClientRect(), k = svg.viewBox.baseVal.width / box.width, x = (e.clientX - box.left) * k; let best = pts[0];
    for (const p of pts) if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p;
    if (Math.abs(best[0] - x) > 60) return hide();
    cur.removeAttribute("hidden"); cur.querySelector("line").setAttribute("x1", best[0]); cur.querySelector("line").setAttribute("x2", best[0]); cur.querySelector("circle").setAttribute("cx", best[0]); cur.querySelector("circle").setAttribute("cy", best[1]);
    tip.hidden = false; tip.replaceChildren(Object.assign(document.createElement("b"), { textContent: best[3] }), best[2]); tip.style.left = `${Math.min(box.width - 95, Math.max(95, best[0] / k))}px`;
  });
  svg.addEventListener("pointerleave", hide);
}
document.querySelector("[data-print]")?.addEventListener("click", () => print());
