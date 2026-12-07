/* Live TV tile (hls.js, global from vendor/hls.min.js). Click toggles sound.
   Leaving the scene stops a muted channel (saves CPU); with sound on it keeps playing.
   Off (from the back): no channel at all until one is picked again. The tile shows what's on each
   channel instead; a click on one tunes to it, anywhere else turns the tile over. */
import { $, esc, getJSON, postJSON, hhmm, poll, MIN } from "../core.js";
import { showBack, hideBack, isBack, onRightClick } from "../backs.js";

export const tv = {
  hls: null, url: null, epg: [], lastTime: 0, stuckSince: 0, shownTitle: null, hideTimer: 0, suspended: false,

  start(url) {
    const v = $("tv-video");
    this.url = url;
    this.stop();
    this.suspended = false;
    $("tv-status").textContent = "tuning…";
    if (window.Hls && Hls.isSupported()) {
      const h = new Hls({ capLevelToPlayerSize: true, liveSyncDurationCount: 3, maxBufferLength: 20, backBufferLength: 10 });
      this.hls = h;
      h.on(Hls.Events.ERROR, (_, d) => {
        if (!d.fatal) return;
        console.warn("hls fatal", d.type, d.details);
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
        else setTimeout(() => this.restart(d.details), 8000);
      });
      h.loadSource(url);
      h.attachMedia(v);
    } else {
      v.src = url;
    }
    v.play().catch(() => {});
  },
  stop() {
    if (this.hls) { this.hls.destroy(); this.hls = null; }
    const v = $("tv-video"); v.removeAttribute("src"); v.load();
  },
  restart(why) {
    if (!this.url || this.suspended) return;
    console.warn("tv restart:", why);
    this.start(this.url);
  },
  suspend() {
    if (!this.url || !$("tv-video").muted) return;  // sound on: keep playing in the background
    this.suspended = true;
    this.stop();
  },
  off() {
    this.stop();
    this.url = null;
    this.suspended = false;
    this.epg = [];
    this.shownTitle = null;
    const v = $("tv-video");
    v.muted = true;
    $("tv-mute").classList.remove("on");
    $("tv-status").textContent = "tv off";
  },
  resume() {
    if (this.suspended) this.start(this.url);  // rejoins the live edge
  },
  watchdog() {
    const v = $("tv-video");
    if (!this.url || this.suspended) return;
    if (v.currentTime !== this.lastTime) { this.lastTime = v.currentTime; this.stuckSince = 0; $("tv-status").textContent = ""; return; }
    if (!this.stuckSince) this.stuckSince = Date.now();
    else if (Date.now() - this.stuckSince > 25000) { this.stuckSince = 0; this.restart("stalled"); }
  },
};

let lineup = [];
let isOff = false;

async function loadTv() {
  applyTv(await getJSON("/api/tv"));
}

function applyTv(r) {
  lineup = r.lineup || [];
  isOff = !!r.off;
  $("tv").classList.toggle("off", isOff);
  for (const c of lineup) c.progs = (c.guide || []).map((p) => ({ ...p, s: new Date(p.start).getTime(), e: new Date(p.stop).getTime() }));
  renderGuide();
  if (isOff) { if (tv.url || $("tv-status").textContent !== "tv off") tv.off(); return; }
  const ch = r.channel.data;
  if (!ch) { $("tv-status").textContent = "channel unavailable"; return; }
  $("tv-channel").textContent = ch.name;
  // Each channel has its own guide: forget the shown title so the overlay comes up for the new one.
  if (ch.url !== tv.url) tv.shownTitle = null;
  if (ch.url !== tv.url && !tv.suspended) tv.start(ch.url);
  else if (ch.url !== tv.url) tv.url = ch.url;
  tv.epg = (r.epg.data || []).map((p) => ({ ...p, s: new Date(p.start).getTime(), e: new Date(p.stop).getTime() }));
  renderEpg();
}

function showOverlay(ms) {
  const o = $("tv-overlay");
  o.classList.remove("hidden");
  clearTimeout(tv.hideTimer);
  tv.hideTimer = setTimeout(() => o.classList.add("hidden"), ms);
}

function renderEpg() {
  const now = Date.now();
  const i = tv.epg.findIndex((p) => p.s <= now && now < p.e);
  const cur = tv.epg[i], next = i >= 0 ? tv.epg[i + 1] : tv.epg.find((p) => p.s > now);
  $("tv-prog").textContent = cur ? cur.title : "";
  $("tv-bar").style.width = cur ? ((now - cur.s) / (cur.e - cur.s)) * 100 + "%" : "0";
  $("tv-next").textContent = next ? `next ${hhmm(next.s)} ${next.title}` : "";
  const title = cur ? cur.title + cur.s : null;
  if (title !== tv.shownTitle) { tv.shownTitle = title; showOverlay(20000); }
}

/* Does a logo fill its square (solid) or have a transparent background (clear)? Checked once per
   logo by reading a corner pixel (the logo host allows cross-origin reads); unknown until loaded. */
const logoKinds = new Map();
function logoKind(url) {
  if (!url) return "";
  if (logoKinds.has(url)) return logoKinds.get(url);
  logoKinds.set(url, "");
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => {
    try {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const corner = g.getImageData(2, 2, 1, 1).data[3];
      logoKinds.set(url, corner < 128 ? "clear" : "solid");
    } catch (e) { logoKinds.set(url, "clear"); }
    renderGuide();
  };
  img.onerror = () => logoKinds.set(url, "clear");
  img.src = url;
  return "";
}

/* While off: each channel's logo, what's on now (with how far along it is) and what's next. */
function renderGuide() {
  const g = $("tv-guide");
  const shown = isOff && lineup.length > 0;
  g.hidden = !shown;
  $("tv-status").style.visibility = shown ? "hidden" : "";
  if (!shown) { g.innerHTML = ""; return; }
  const now = Date.now();
  g.innerHTML = `<div class="tg-head"><span class="label">what's on</span><span class="tg-off">tv off</span></div>` +
    lineup.map((c) => {
      const progs = (c.progs || []).filter((p) => p.e > now);
      const cur = progs.find((p) => p.s <= now), next = progs.find((p) => p.s > now);
      const pct = cur ? ((now - cur.s) / (cur.e - cur.s)) * 100 : 0;
      const logo = c.logo ? ` style="background-image:url('${esc(c.logo)}')"` : "";
      return `<div class="tg-row" data-name="${esc(c.name)}"><div class="tg-logo ${logoKind(c.logo)}"${logo}></div><div class="tg-body">
        <div class="tg-top"><span>${esc(c.name)}</span><span>${cur ? `${hhmm(cur.s)}–${hhmm(cur.e)}` : ""}</span></div>
        <div class="tg-prog">${esc(cur ? cur.title : "no guide")}</div>
        <div class="tg-bar"><div style="width:${pct.toFixed(1)}%"></div></div>
        <div class="tg-next">${next ? `next ${hhmm(next.s)} ${esc(next.title)}` : ""}</div></div></div>`;
    }).join("");
}

async function tune(name) {
  const r = await postJSON("/api/tv/channel", { name });
  hideBack();
  applyTv(r);
  return r;
}

/* Back of the tile: the channels, each with what's on now; a click switches and turns it back. */
function renderChannels() {
  $("ch-off").hidden = isOff;
  $("ch-grid").innerHTML = lineup.map((c) => `<div class="ch${c.current ? " on" : ""}" data-name="${esc(c.name)}">
    <div class="ch-name">${esc(c.name)}</div><div class="ch-now">${esc(c.now || "")}</div></div>`).join("");
}

export function initTv(scene, onSceneChange) {
  const flip = async () => {
    $("ch-msg").textContent = "";
    renderChannels();
    showBack($("tv"));
    try { applyTv(await getJSON("/api/tv")); renderChannels(); } catch (e) { /* keep what we have */ }
  };
  onRightClick($("tv"), flip);
  $("ch-off").addEventListener("click", async (e) => {
    e.stopPropagation();
    $("ch-msg").textContent = "turning off…";
    try {
      const r = await postJSON("/api/tv/channel", { off: true });
      hideBack();
      applyTv(r);
    } catch (err) {
      $("ch-msg").textContent = "not changed: " + err.message;
    }
  });
  $("ch-grid").addEventListener("click", async (e) => {
    e.stopPropagation();
    const c = e.target.closest("[data-name]");
    if (!c) return;
    $("ch-msg").textContent = "tuning…";
    try {
      await tune(c.dataset.name);
    } catch (err) {
      $("ch-msg").textContent = "not changed: " + err.message;
    }
  });
  $("ch-cancel").addEventListener("click", (e) => { e.stopPropagation(); hideBack(); });
  $("tv").addEventListener("click", (e) => {
    if (isBack($("tv"))) return;  // clicks on the back choose a channel, not sound
    if (isOff) {  // nothing to unmute: a channel in the guide tunes to it, anywhere else turns the tile over
      const row = e.target.closest(".tg-row");
      if (row) tune(row.dataset.name).catch((err) => console.warn("tune failed", err));
      else flip();
      return;
    }
    const v = $("tv-video");
    v.muted = !v.muted;
    $("tv-mute").classList.toggle("on", !v.muted);
    showOverlay(8000);
  });
  onSceneChange((name, entering) => {
    if (name !== scene) return;
    if (entering) tv.resume(); else tv.suspend();
  });
  poll(loadTv, 15 * MIN, scene);
  setInterval(() => { renderEpg(); renderGuide(); }, 30000);
  setInterval(() => tv.watchdog(), 5000);
  setInterval(() => showOverlay(10000), 10 * MIN);
}
