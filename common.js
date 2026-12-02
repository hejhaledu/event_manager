// ---- společné pro Admin i Team
const VERSION = "__VERSION__";
const PREFIX = window.EM_APP + ":";

const Log = {
  key: PREFIX + "log",
  rows: [],
  init() { try { this.rows = JSON.parse(localStorage.getItem(this.key) || "[]"); } catch (e) { this.rows = []; } },
  add(area, msg, err) {
    const d = new Date();
    const t = d.toLocaleDateString("cs-CZ") + " " + d.toLocaleTimeString("cs-CZ");
    this.rows.unshift({ t, a: area, m: String(msg).slice(0, 500), e: !!err });
    this.rows = this.rows.slice(0, 200);
    try { localStorage.setItem(this.key, JSON.stringify(this.rows)); } catch (e) {}
    document.querySelectorAll("[data-log]").forEach((el) => Log.render(el));
  },
  text() { return this.rows.map((r) => `${r.t} · ${r.a} · ${r.m}`).join("\n"); },
  render(el) { el.innerHTML = this.rows.map((r) => `<div class="${r.e ? "e" : ""}">${esc(r.t)} · ${esc(r.a)} · ${esc(r.m)}</div>`).join("") || '<span class="faint">Log je prázdný.</span>'; },
  clear() { this.rows = []; try { localStorage.removeItem(this.key); } catch (e) {} document.querySelectorAll("[data-log]").forEach((el) => Log.render(el)); },
};
Log.init();
window.addEventListener("error", (e) => Log.add("chyba", (e.message || "neznámá chyba") + (e.lineno ? " @" + e.lineno : ""), true));
window.addEventListener("unhandledrejection", (e) => Log.add("chyba", "nezachycená: " + ((e.reason && e.reason.message) || e.reason), true));
window.addEventListener("online", () => Log.add("síť", "online"));
window.addEventListener("offline", () => Log.add("síť", "offline", true));

function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); }
// telefon: žádné přiblížení ani posun stránky do strany
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("gesturechange", (e) => e.preventDefault());
document.addEventListener("touchmove", (e) => { if (e.touches && e.touches.length > 1) e.preventDefault(); }, { passive: false });
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));

const ICON = {
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  person: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>',
  people: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14.5c2.6 0 4.5 1.6 4.5 4.5"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  logout: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>',
};

class ApiError extends Error { constructor(status, data) { super((data && data.message) || "Chyba " + status); this.status = status; this.data = data || {}; } }
async function api(method, path, body, opt) {
  opt = opt || {};
  const retries = opt.retries == null ? 2 : opt.retries;
  for (let attempt = 0; ; attempt++) {
    const t0 = performance.now();
    let res;
    try {
      const init = { method, credentials: "same-origin", headers: {} };
      if (body !== undefined) { init.body = JSON.stringify(body); init.headers["content-type"] = "application/json"; }
      res = await fetch(path, init);
    } catch (e) {
      Log.add("api", `${method} ${path} – síť nedostupná (${e.message})`, true);
      if (attempt < retries) { await sleep(600 * (attempt + 1)); continue; }
      throw new ApiError(0, { message: "Bez připojení. Akce se neuložila." });
    }
    let data = null;
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("application/json")) { try { data = await res.json(); } catch (e) { data = null; } }
    else if (!res.ok || ct.includes("text/html")) {
      // Cloudflare Access při vypršení přihlášení vrací přihlašovací stránku
      if (res.redirected || ct.includes("text/html")) { Log.add("api", `${method} ${path} → přihlášení vypršelo`, true); throw new ApiError(401, { error: "expired", message: "Přihlášení vypršelo. Obnovte stránku." }); }
    }
    const ms = Math.round(performance.now() - t0);
    if (res.status >= 500 && attempt < retries) { Log.add("api", `${method} ${path} → ${res.status}, opakuji`, true); await sleep(600 * (attempt + 1)); continue; }
    if (res.status === 401 && window.onAuthLost && !/\/(login|setup|me)$/.test(path)) setTimeout(() => window.onAuthLost(), 0);
    if (!res.ok) { Log.add("api", `${method} ${path} → ${res.status} ${(data && data.error) || ""} (${ms} ms)`, res.status >= 500); throw new ApiError(res.status, data); }
    Log.add("api", `${method} ${path} → ${res.status} (${ms} ms)`);
    return data;
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(msg, type, ms, action) {
  let box = $("#toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
  const el = document.createElement("div");
  el.className = "toast " + (type || "");
  el.innerHTML = `<div class="msg">${esc(msg)}</div>${action ? `<button class="btn small">${esc(action.label)}</button>` : ""}`;
  box.appendChild(el);
  const close = () => el.remove();
  if (action) $("button", el).onclick = () => { close(); action.fn(); };
  setTimeout(close, ms || (type === "err" ? 6000 : 3000));
  return close;
}
function modal(html, onMount) {
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  const close = () => { bg.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  bg.addEventListener("click", (e) => { if (e.target === bg || e.target.closest("[data-close]")) close(); });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(bg);
  if (onMount) onMount(bg.firstElementChild, close);
  return close;
}

// nebezpečná / nevratná akce: první klepnutí obrní tlačítko, druhé provede
function armed(btn, label, fn) {
  if (btn.classList.contains("armed")) { btn.classList.remove("armed"); clearTimeout(btn._t); btn.textContent = btn._label; fn(); return; }
  btn._label = btn.textContent; btn.classList.add("armed"); btn.textContent = label;
  btn._t = setTimeout(() => { btn.classList.remove("armed"); btn.textContent = btn._label; }, 3500);
}

// po klepnutí myší/prstem bez zůstávajícího fokusu
document.addEventListener("click", (e) => { const b = e.target.closest && e.target.closest("button"); if (b && e.detail > 0) setTimeout(() => b.blur(), 0); }, true);

function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso); const n = new Date();
  const time = d.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === n.toDateString()) return "dnes " + time;
  return `${d.getDate()}. ${d.getMonth() + 1}. ${time}`;
}
function fmtDue(v) {
  if (!v) return "";
  const [d, t] = v.split("T"); const p = d.split("-");
  const days = ["ne", "po", "út", "st", "čt", "pá", "so"];
  const wd = days[new Date(+p[0], +p[1] - 1, +p[2]).getDay()];
  return `${wd} ${+p[2]}. ${+p[1]}.${t ? " " + t : ""}`;
}
function plural(n, one, few, many) { return n === 1 ? one : n >= 2 && n <= 4 ? few : many; }

// přetahování (myš i prst) za úchyt
function sortable(container, itemSel, handleSel, onEnd) {
  container.addEventListener("pointerdown", (e) => {
    const h = e.target.closest(handleSel); if (!h || !container.contains(h)) return;
    const item = h.closest(itemSel); if (!item || item.parentElement !== container) return;
    e.preventDefault();
    const before = $$(":scope > " + itemSel, container).map((x) => x.dataset.id).join();
    item.classList.add("dragging");
    h.setPointerCapture(e.pointerId);
    const grid = getComputedStyle(container).display === "grid" && getComputedStyle(container).gridTemplateColumns.split(" ").length > 1;
    const move = (ev) => {
      if (grid) {
        item.style.pointerEvents = "none";
        const under = document.elementFromPoint(ev.clientX, ev.clientY);
        item.style.pointerEvents = "";
        const target = under && under.closest(itemSel);
        if (!target || target === item || target.parentElement !== container) return;
        const r = target.getBoundingClientRect();
        if (ev.clientX < r.left + r.width / 2) container.insertBefore(item, target); else target.after(item);
        return;
      }
      const sibs = $$(":scope > " + itemSel + ":not(.dragging)", container);
      let placed = false;
      for (const s of sibs) { const r = s.getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { container.insertBefore(item, s); placed = true; break; } }
      if (!placed && sibs.length) sibs[sibs.length - 1].after(item);
    };
    const up = () => {
      h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
      item.classList.remove("dragging");
      const ids = $$(":scope > " + itemSel, container).map((x) => x.dataset.id);
      if (ids.join() !== before) onEnd(ids);
    };
    h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
  });
}

// hlídané spuštění
const Boot = {
  step: "",
  timer: null,
  start() {
    Log.add("start", `${window.EM_APP} v${VERSION} · ${navigator.userAgent.slice(0, 120)} · ${matchMedia("(display-mode: standalone)").matches ? "plocha" : "prohlížeč"} · ${navigator.onLine ? "online" : "offline"}`);
    this.timer = setTimeout(() => this.fail(new Error("Aplikace se do 10 s nespustila.")), 10000);
  },
  async run(name, fn, critical) {
    this.step = name; const t0 = performance.now();
    try { const r = await fn(); Log.add("start", `${name} OK (${Math.round(performance.now() - t0)} ms)`); return r; }
    catch (e) { Log.add("start", `${name} selhalo: ${e.message}`, true); if (critical) throw e; }
  },
  done() { clearTimeout(this.timer); const b = $("#boot"); if (b) b.remove(); },
  fail(e) {
    clearTimeout(this.timer);
    let b = $("#boot");
    if (!b) { b = document.createElement("div"); b.id = "boot"; document.body.appendChild(b); }
    b.innerHTML = `<div class="box"><h2>Aplikace se nespustila</h2><p class="muted">Krok: ${esc(this.step)} – ${esc(e.message)}</p>
      <div class="row" style="justify-content:center"><button class="btn primary" id="bootRetry">Zkusit znovu</button><button class="btn" id="bootCopy">Kopírovat log</button></div>
      <div class="log" data-log></div></div>`;
    Log.render($("[data-log]", b));
    $("#bootRetry").onclick = () => location.reload();
    $("#bootCopy").onclick = () => copyText(Log.text());
  },
};
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast("Zkopírováno"); }
  catch (e) { const ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); toast("Zkopírováno"); }
}
function logCard() {
  return `<div class="card"><div class="card-head"><h3 class="title">Log</h3>
    <button class="btn small" data-act="log-copy">Kopírovat</button><button class="btn small" data-act="log-clear">Vymazat</button></div>
    <div class="log" data-log style="margin-top:12px"></div></div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-act^=log-]"); if (!b) return;
  if (b.dataset.act === "log-copy") copyText(Log.text()); else Log.clear();
});
function download(name, text, type) {
  const blob = new Blob([text], { type: type || "application/octet-stream" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function pickFile(accept) {
  return new Promise((resolve) => {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = accept; inp.style.cssText = "position:fixed;left:-1000px;opacity:0";
    document.body.appendChild(inp);
    const done = (f) => { inp.remove(); resolve(f); };
    inp.addEventListener("change", () => done(inp.files && inp.files[0] ? inp.files[0] : null));
    inp.addEventListener("cancel", () => done(null));
    inp.click();
  });
}
