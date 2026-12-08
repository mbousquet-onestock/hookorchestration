// Schedules: execution days and times in a time zone. Pure code, shared by the browser (next run shown
// in the list) and the server (scheduled runs, api/cron.ts).
/** Execution days (0 = Sunday … 6 = Saturday) and times (HH:MM) in a time zone. */
export interface Schedule {
  enabled: boolean;
  days: number[];
  times: string[];
  timezone: string;
}

const DAY = 86_400_000;

/** Year, month, day, hours, minutes and weekday of a time in a time zone. */
export function localParts(at: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return {
    y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour) % 24, mi: Number(p.minute),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday),
  };
}

/** UTC time of a local date and time in a time zone. */
function toUtc(y: number, m: number, d: number, h: number, mi: number, timeZone: string): Date {
  const wanted = Date.UTC(y, m - 1, d, h, mi);
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(guess), timeZone);
    guess += wanted - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
  }
  return new Date(guess);
}

/** Scheduled times between two dates (from excluded, to included), with a key unique per slot. */
export function slotsBetween(s: Schedule, from: Date, to: Date): { at: Date; key: string }[] {
  if (!s.enabled || !s.days.length || !s.times.length) return [];
  const out: { at: Date; key: string }[] = [];
  for (let t = from.getTime() - DAY; t <= to.getTime() + DAY; t += DAY) {
    const p = localParts(new Date(t), s.timezone);
    const weekday = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
    if (!s.days.includes(weekday)) continue;
    for (const time of s.times) {
      const [h, mi] = time.split(':').map(Number);
      const at = toUtc(p.y, p.m, p.d, h, mi, s.timezone);
      const key = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')} ${time}`;
      if (at > from && at <= to && !out.some((x) => x.key === key)) out.push({ at, key });
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Next scheduled run after a date, within 8 days. */
export function nextRun(s: Schedule | undefined, now = new Date()): Date | undefined {
  return s ? slotsBetween(s, now, new Date(now.getTime() + 8 * DAY))[0]?.at : undefined;
}

export const browserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris';
  } catch {
    return 'Europe/Paris';
  }
};
