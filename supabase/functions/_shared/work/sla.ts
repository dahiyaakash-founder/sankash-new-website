// Working-hours and response-time rules for Ops work. Pure: no network, clock or runtime APIs.
export type Tier = "critical" | "urgent" | "callback" | "regular" | "support" | "info";
export const TIERS: Tier[] = ["critical", "urgent", "callback", "regular", "support", "info"];
export const tierRank = (t: Tier) => TIERS.indexOf(t);
export type Hours = {
  start: string; end: string; days: number[]; // ISO weekdays, 1 = Monday. Times are IST.
  sla: Record<Tier, [number, number, number | "eod"]>; // first response, supervisor, management (working minutes)
};
// Proposed defaults. Configurable in work_settings.
export const DEFAULT_HOURS: Hours = {
  start: "09:30", end: "18:30", days: [1, 2, 3, 4, 5, 6],
  sla: { critical: [5, 15, 30], urgent: [10, 20, 30], callback: [10, 30, 60], regular: [15, 30, 60], support: [30, 60, 120], info: [60, 120, "eod"] },
};
const IST = 330 * 60000, DAY = 86400000, MIN = 60000;
const mins = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
// "Wall" values are IST clock times held in a UTC Date.
const wall = (t: Date) => new Date(t.getTime() + IST);
const unwall = (w: number) => new Date(w - IST);
const dayStart = (w: Date) => Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate());
const isoDay = (ms: number) => { const d = new Date(ms).getUTCDay(); return d === 0 ? 7 : d; };

export function isWorking(h: Hours, t: Date): boolean {
  const w = wall(t), d0 = dayStart(w), m = (w.getTime() - d0) / MIN;
  return h.days.includes(isoDay(d0)) && m >= mins(h.start) && m < mins(h.end);
}
// The current working window if inside one, else the next one. Returns wall-clock ms.
function windowAt(h: Hours, t: Date): { from: number; to: number } {
  if (!h.days.length) throw new Error("no_working_days");
  const w = wall(t).getTime();
  for (let d0 = dayStart(wall(t)), i = 0; i < 15; d0 += DAY, i++) {
    if (!h.days.includes(isoDay(d0))) continue;
    const from = d0 + mins(h.start) * MIN, to = d0 + mins(h.end) * MIN;
    if (w < to) return { from: Math.max(from, w), to };
  }
  throw new Error("no_working_window");
}
export function addWorkingMinutes(h: Hours, from: Date, minutes: number): Date {
  let left = minutes * MIN, cur = from;
  for (let i = 0; i < 400; i++) {
    const win = windowAt(h, cur);
    if (left <= win.to - win.from) return unwall(win.from + left);
    left -= win.to - win.from;
    cur = unwall(win.to);
  }
  throw new Error("sla_out_of_range");
}
export const endOfWorkingDay = (h: Hours, from: Date) => unwall(windowAt(h, from).to);
export function deadlines(h: Hours, tier: Tier, from: Date) {
  const [a, b, c] = h.sla[tier];
  return {
    first: addWorkingMinutes(h, from, a), supervisor: addWorkingMinutes(h, from, b),
    management: c === "eod" ? endOfWorkingDay(h, from) : addWorkingMinutes(h, from, c),
    outOfHours: !isWorking(h, from),
  };
}
export const formatIST = (t: Date | string) => new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
}).format(new Date(t)) + " IST";
// "at 4 pm", "by 5:30pm", "tomorrow 11 am", "in 30 minutes", "in 2 hours". Returns an exact instant or null.
export function parseDueTime(text: string, now: Date): Date | null {
  const s = text.toLowerCase();
  const rel = /\bin\s+(\d{1,3})\s*(min|mins|minutes|hour|hours|hr|hrs)\b/.exec(s);
  if (rel) return new Date(now.getTime() + Number(rel[1]) * (rel[2].startsWith("m") ? MIN : 60 * MIN));
  const m = /\b(?:(tomorrow|today)\s+)?(?:at|by|around|before)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b(?:\s+(tomorrow|today))?/.exec(s)
    ?? /\b(?:(tomorrow|today)\s+)?(?:at|by)\s+(\d{1,2}):(\d{2})()\b(?:\s+(tomorrow|today))?/.exec(s);
  if (!m) return null;
  let hour = Number(m[2]); const minute = Number(m[3] ?? 0);
  if (m[4] === "pm" && hour < 12) hour += 12;
  if (m[4] === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  const day = m[1] ?? m[5];
  let w = dayStart(wall(now)) + (hour * 60 + minute) * MIN + (day === "tomorrow" ? DAY : 0);
  if (!day && unwall(w).getTime() <= now.getTime()) w += DAY;
  return unwall(w);
}
