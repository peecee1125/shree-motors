// Date, size and id helpers shared by the app, Admin, reports and backups.

// A database id from the address ("12" -> 12); anything else -> null.
export const parseId = (s) => (/^\d{1,15}$/.test(String(s)) ? Number(s) : null);

// "YYYY-MM-DD" for today in the workshop's time zone.
export const todayIn = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

// A real calendar date in YYYY-MM-DD form (Date.parse alone accepts e.g. 2026-02-31).
export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function partsIn(timeZone, date, withSeconds) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    ...(withSeconds && { second: '2-digit' }), hourCycle: 'h23',
  }).formatToParts(date).map((x) => [x.type, x.value]));
}

// "YYYYMMDD-HHMMSS" in the workshop's time zone, for backup file names.
export function stamp(timeZone, date = new Date()) {
  const p = partsIn(timeZone, date, true);
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
}

// "2026-12-27T08:30:00.000Z" -> "2026-12-27 14:00" in the workshop's time zone (sorts well in Excel).
export function localTime(iso, timeZone) {
  if (!iso) return '';
  const p = partsIn(timeZone, new Date(iso), false);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

export function fmtBytes(n) {
  if (n == null) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  return `${Math.ceil(n / 1e3)} KB`;
}
