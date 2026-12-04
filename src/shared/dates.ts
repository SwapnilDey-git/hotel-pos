/** Calendar dates are plain "YYYY-MM-DD" strings; timestamps are local "YYYY-MM-DD HH:mm". */
export type ISODate = string;
export type Stamp = string;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isISODate(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value;
}

function toUTCms(date: ISODate): number {
  if (!isISODate(date)) throw new Error(`Invalid date: ${date}`);
  return Date.parse(`${date}T00:00:00Z`);
}

const pad = (n: number): string => n.toString().padStart(2, '0');

export function localDate(now: Date): ISODate {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function localStamp(now: Date): Stamp {
  return `${localDate(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export function addDays(date: ISODate, days: number): ISODate {
  return new Date(toUTCms(date) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole calendar days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((toUTCms(to) - toUTCms(from)) / 86_400_000);
}

/** "04 Dec 2026" */
export function formatDate(date: ISODate): string {
  const m = DATE_RE.exec(date);
  if (!m) return date;
  return `${m[3]} ${MONTHS[Number(m[2]) - 1] ?? ''} ${m[1]}`;
}

/** "04 Dec 2026, 2:05 pm" */
export function formatStamp(stamp: Stamp): string {
  const [date = '', time = ''] = stamp.split(' ');
  const [hh = '0', mm = '00'] = time.split(':');
  const h = Number(hh);
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return time ? `${formatDate(date)}, ${h12}:${mm} ${suffix}` : formatDate(date);
}
