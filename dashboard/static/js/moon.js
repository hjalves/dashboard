/* The moon from MET Norway's sunrise API (via /api/weather): phase angle (0 new, 90 first
   quarter, 180 full, 270 last quarter), % lit, and rise/set times for today and tomorrow. */
import { hhmm } from "./core.js";

const PHASES = ["new", "waxing-crescent", "first-quarter", "waxing-gibbous", "full", "waning-gibbous", "last-quarter", "waning-crescent"];

/* Phase angle now: MET reports one value per day (start of day), so interpolate between today's
   and tomorrow's; the moon moves about 12.2° a day, almost evenly. */
function phaseNow(m) {
  const ps = (m.phases || []).map((p) => ({ t: new Date(p.time).getTime(), a: p.phase })).sort((x, y) => x.t - y.t);
  if (!ps.length) return m.phase;
  const now = Date.now();
  let i = ps.findIndex((p, k) => k + 1 < ps.length && p.t <= now && now < ps[k + 1].t);
  if (i < 0) i = now < ps[0].t ? 0 : ps.length - 1;
  const p0 = ps[i], p1 = ps[i + 1];
  const rate = p1 ? (((p1.a - p0.a) % 360) + 360) % 360 / (p1.t - p0.t) : 12.19 / 86400e3;
  return (((p0.a + rate * (now - p0.t)) % 360) + 360) % 360;
}

export function moonInfo(m) {
  if (!m || m.phase == null) return null;
  const angle = phaseNow(m);
  const lit = Math.round((1 - Math.cos((angle * Math.PI) / 180)) / 2 * 100);
  const phase = PHASES[Math.round(angle / 45) % 8];
  const now = Date.now(), events = m.events || [];
  const next = events.find((e) => new Date(e.time).getTime() > now);
  const fmt = (e) => {
    const past = new Date(e.time).getTime() <= now;
    return `${e.kind === "set" ? (past ? "set" : "sets") : (past ? "rose" : "rises")} ${hhmm(e.time)}`;
  };
  return {
    phase,
    name: phase.replace("-", " ") + (phase === "new" || phase === "full" ? " moon" : ""),
    lit,
    icon: `/static/icons/moon-${phase}.svg`,
    when: next ? fmt(next) : "",
    tip: [phase.replace("-", " "), `${lit}% lit`, ...events.filter((e) => new Date(e.time).getTime() > now - 12 * 3600e3).slice(0, 3).map(fmt)].join(" · "),
  };
}
