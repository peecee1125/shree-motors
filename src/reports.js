// Admin reports: each is one SQL query, shown as a table and downloadable as CSV for Excel.
import { formatReg } from './reg.js';
import { SORT_DATE } from './db.js';
import { todayIn, isIsoDate, localTime } from './format.js';

export const REPORTS = [
  {
    id: 'bills-per-month',
    title: 'Bills per month',
    description: 'How many bills, cars and pages were added each month (by bill date, or upload date when there is none).',
    columns: [['month', 'Month'], ['bills', 'Bills'], ['cars', 'Cars'], ['pages', 'Pages']],
    run: (db) => db.prepare(`SELECT substr(${SORT_DATE}, 1, 7) AS month, COUNT(*) AS bills,
        COUNT(DISTINCT b.car_id) AS cars,
        SUM((SELECT COUNT(*) FROM photos p WHERE p.bill_id = b.id)) AS pages
      FROM bills b WHERE b.deleted_at IS NULL GROUP BY month ORDER BY month DESC`).all(),
  },
  {
    id: 'cars',
    title: 'All cars',
    description: 'Every car with its number of visits, first and last visit. Newest visit first.',
    columns: [['car', 'Car number'], ['visits', 'Visits'], ['first_visit', 'First visit'], ['last_visit', 'Last visit']],
    run: (db) => db.prepare(`SELECT c.reg_no, COUNT(*) AS visits, MIN(${SORT_DATE}) AS first_visit,
        MAX(${SORT_DATE}) AS last_visit
      FROM bills b JOIN cars c ON c.id = b.car_id WHERE b.deleted_at IS NULL
      GROUP BY c.id ORDER BY last_visit DESC, c.reg_no`).all().map((r) => ({ ...r, car: formatReg(r.reg_no) })),
  },
  {
    id: 'per-device',
    title: 'Bills added per phone',
    description: 'Which phone or browser added how many bills. Bills from before phones were recorded show as "Not recorded".',
    columns: [['device', 'Phone'], ['bills', 'Bills added'], ['last_added', 'Last added']],
    run: (db, { timeZone }) => db.prepare(`SELECT d.label, COUNT(*) AS bills, MAX(b.created_at) AS last_added
      FROM bills b LEFT JOIN devices d ON d.id = b.created_by WHERE b.deleted_at IS NULL
      GROUP BY b.created_by ORDER BY bills DESC`).all()
      .map((r) => ({ device: r.label ?? 'Not recorded', bills: r.bills, last_added: localTime(r.last_added, timeZone) })),
  },
  {
    id: 'bill-list',
    title: 'Bill list for dates',
    description: 'Every bill between two dates (by bill date, or upload date when there is none), with a link to it.',
    params: [['from', 'From'], ['to', 'To']],
    defaults: ({ timeZone }) => ({ from: `${todayIn(timeZone).slice(0, 8)}01`, to: todayIn(timeZone) }),
    columns: [['id', 'Bill'], ['car', 'Car number'], ['date', 'Date'], ['bill_date', 'Bill date'],
      ['upload_date', 'Uploaded'], ['pages', 'Pages'], ['added_by', 'Added by'], ['link', 'Link']],
    run: (db, { timeZone, baseUrl, params }) => db.prepare(`SELECT b.id, c.reg_no, ${SORT_DATE} AS date, b.bill_date,
        b.upload_date, (SELECT COUNT(*) FROM photos p WHERE p.bill_id = b.id) AS pages, d.label AS added_by
      FROM bills b JOIN cars c ON c.id = b.car_id LEFT JOIN devices d ON d.id = b.created_by
      WHERE b.deleted_at IS NULL AND ${SORT_DATE} BETWEEN ? AND ?
      ORDER BY date, b.id`).all(params.from, params.to)
      .map((r) => ({ ...r, car: formatReg(r.reg_no), bill_date: r.bill_date ?? '', added_by: r.added_by ?? '',
        link: `${baseUrl}/bills/${r.id}` })),
  },
];

export const findReport = (id) => REPORTS.find((r) => r.id === id);

// Reads the report's parameters from the query string; dates must be YYYY-MM-DD, and from <= to.
export function reportParams(report, query, ctx) {
  const params = { ...(report.defaults?.(ctx) ?? {}) };
  for (const [key] of report.params ?? []) {
    const v = String(query[key] ?? '');
    if (isIsoDate(v)) params[key] = v;
  }
  if (params.from && params.to && params.from > params.to) [params.from, params.to] = [params.to, params.from];
  return params;
}

// Excel-friendly CSV: UTF-8 with BOM, CRLF lines. Cells starting with = + - @ are prefixed with ' so a
// phone name like "=HYPERLINK(...)" is shown as text instead of being run as a formula.
export function toCsv(columns, rows) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(([, label]) => cell(label)).join(',')];
  for (const row of rows) lines.push(columns.map(([key]) => cell(row[key])).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
