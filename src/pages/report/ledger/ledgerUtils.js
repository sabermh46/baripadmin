/**
 * Helpers for the rent ledger (every flat × every month). The ledger file's shape is written
 * by RentLedgerService::assemble() on the server:
 *
 *   months[]            'YYYY-MM', oldest first
 *   houses[]            { id, name, flat_count, expenses[], advance_received[], expenses_by_category{} }
 *   renters{}           id -> { name, phone }
 *   rows[]              one per flat: { id, house_id, name, number, floor, renter_id, rent,
 *                       removed, cells[], totals{} }, grouped by house, houses in name order
 *   cells[i]            null (no bill that month) or { charged, paid, advance, late_fee, state,
 *                       due_date, paid_date, renter_id }
 *   monthly{}           per-month arrays for the whole ledger (charged, paid, due, net, ...)
 *   totals{}            the same, summed
 */

// Byte-order mark: lets Excel open a UTF-8 CSV with Bengali names intact.
export const BOM = String.fromCharCode(0xfeff);

export const STATES = ['paid', 'partial', 'due', 'overdue'];

/** partial_overdue counts as overdue for filtering and colour, as partial in the label. */
export const stateGroup = (state) => (state === 'partial_overdue' ? 'overdue' : state);

/** Whole taka, grouped. The ledger is about who paid what, paisa only add noise in a grid. */
export const taka = (v) => Math.round(Number(v || 0)).toLocaleString('en-US');

/** Short month for column headers, in the page's language but with Latin digits. */
export const monthLabel = (ym, lang, opts = { month: 'short', year: '2-digit' }) => {
  const [y, m] = String(ym).split('-').map(Number);
  if (!y || !m) return ym;
  const locale = lang?.startsWith('bn') ? 'bn-BD-u-nu-latn' : 'en-US';
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(locale, { ...opts, timeZone: 'UTC' });
};

/** 'YYYY-MM-DD' -> 'YYYY-MM' */
export const toMonth = (date) => String(date || '').slice(0, 7);

export const flatLabel = (row) => {
  if (row.removed) return `#${row.id}`;
  return row.number && row.name && row.number !== row.name ? `${row.number} · ${row.name}` : (row.number || row.name || `#${row.id}`);
};

/**
 * Per-house monthly figures from the flat rows on that house, plus the house's own expenses
 * and advances. net = paid + advance received − advance applied − expenses, the same rule
 * as the overview report.
 */
export const houseMonthly = (house, rows, slots) => {
  const paid = Array(slots).fill(0);
  const charged = Array(slots).fill(0);
  const applied = Array(slots).fill(0);
  for (const row of rows) {
    row.cells.forEach((c, i) => {
      if (!c) return;
      paid[i] += c.paid;
      charged[i] += c.charged;
      applied[i] += c.advance;
    });
  }
  const net = paid.map((p, i) => p + (house.advance_received[i] || 0) - applied[i] - (house.expenses[i] || 0));
  return { paid, charged, applied, net };
};

/**
 * The ledger as a spreadsheet: one line per flat, two columns per month (paid and still
 * due), then the flat's totals. UTF-8 with a BOM so Excel shows Bengali names correctly.
 */
export const ledgerCsv = (ledger, rows, { lang, labels }) => {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const line = (a) => a.map(q).join(',');
  const houseName = Object.fromEntries(ledger.houses.map((h) => [h.id, h.name]));

  const head = [labels.house, labels.flat, labels.renter, labels.rent];
  ledger.months.forEach((m) => {
    const ml = monthLabel(m, lang, { month: 'short', year: 'numeric' });
    head.push(`${ml} ${labels.paid}`, `${ml} ${labels.due}`);
  });
  head.push(labels.totalBilled, labels.totalPaid, labels.totalDue);

  const body = rows.map((r) => {
    const out = [houseName[r.house_id], flatLabel(r), ledger.renters[r.renter_id]?.name || '', r.rent];
    r.cells.forEach((c) => {
      if (!c) out.push('', '');
      else out.push(c.paid, Math.max(0, c.charged - c.paid));
    });
    out.push(r.totals.charged, r.totals.paid, r.totals.due);
    return line(out);
  });

  return `${BOM}${[line(head), ...body].join('\r\n')}`;
};

export const download = (text, filename, type = 'text/csv;charset=utf-8;') => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
