import {
  COLORS, TYPE, createSurface, documentHeader, factRow, pageFooter,
} from '../../../utils/pdf';
import { taka, monthLabel, flatLabel, stateGroup, houseMonthly } from './ledgerUtils';

/**
 * The rent ledger as a PDF: landscape A4, flats down the side grouped by house, one column
 * per month, every cell showing what was paid and what is still due, coloured by state.
 *
 * Exports exactly what the screen is showing: the same filtered rows and the same month
 * columns (`rows`, `cols`), so "With dues, Proshanti only" prints as that.
 *
 * Wider than twelve months does not fit a page legibly, so the months are split into bands
 * of at most MAX_MONTHS_PER_BAND; each band prints the full set of flats for its months.
 * The header row repeats on every page, and a house that runs over a page break gets its
 * name repeated with "(cont.)".
 *
 * Built on utils/pdf, so Bengali house and renter names (and Bengali labels when the app is
 * in Bengali) are shaped properly rather than coming out as boxes.
 */

const MAX_MONTHS_PER_BAND = 12;
const FLAT_W = 44;
const TOTAL_W = 18;
const MAX_MONTH_W = 30;

const ROW_H = 8.4;
const HOUSE_H = 6.6;
const SUB_H = 6;
const HEAD_H = 7;

const FILL = { paid: COLORS.successBg, partial: COLORS.warnBg, due: '#e8f2fc', overdue: COLORS.dangerBg };
const INK = { paid: COLORS.successInk, partial: COLORS.warnInk, due: '#1d5e98', overdue: COLORS.dangerInk };

const sum = (a) => a.reduce((x, y) => x + y, 0);

/**
 * @param {object}   p
 * @param {object}   p.ledger     the ledger file (see ledgerUtils)
 * @param {Array}    p.rows       the flat rows to print, in order
 * @param {number[]} p.cols       month indexes to print
 * @param {boolean}  p.filtered   rows are a subset (search / filter): house and whole-ledger
 *                                net rows are left out, since they describe all flats
 * @param {string}   p.lang
 * @param {object}   p.labels     translated strings
 * @param {object}   p.meta       { ownerLabel, scopeLabel, periodLabel, filterNote }
 */
export async function generateLedgerPdf({ ledger, rows, cols, filtered, lang, labels: L, meta }) {
  const { months, renters } = ledger;
  const houseById = Object.fromEntries(ledger.houses.map((h) => [h.id, h]));
  const ml = (i) => monthLabel(months[i], lang);

  const surface = await createSurface({
    landscape: true,
    // Scanned for Bengali so the font is only fetched when something needs it.
    content: {
      L, meta,
      months: cols.map(ml),
      houses: ledger.houses.map((h) => h.name),
      renters: rows.map((r) => renters[r.renter_id]?.name),
    },
  });
  const G = surface.geometry;
  const left = G.marginX;
  const width = G.width - G.marginX * 2;

  // ── Title block ─────────────────────────────────────────────────────────
  const header = documentHeader(surface, { documentType: L.docType, meta: meta.periodLabel });
  const facts = factRow(surface, {
    x: left,
    y: header.endY + 6,
    width,
    facts: [
      { label: L.owner, values: [meta.ownerLabel || '—'] },
      { label: L.scope, values: [meta.scopeLabel] },
      { label: L.generated, values: [new Date().toLocaleDateString('en-GB')] },
      ...(meta.filterNote ? [{ label: L.filter, values: [meta.filterNote] }] : []),
    ],
  });

  // ── Summary ─────────────────────────────────────────────────────────────
  // Over the printed rows, so a filtered export's figures add up to its own table.
  let billed = 0; let paid = 0; let due = 0; let bills = 0; let overdue = 0;
  for (const r of rows) {
    for (const i of cols) {
      const c = r.cells[i];
      if (!c) continue;
      billed += c.charged;
      paid += c.paid;
      due += Math.max(0, c.charged - c.paid);
      bills += 1;
      if (stateGroup(c.state) === 'overdue') overdue += 1;
    }
  }
  const net = filtered ? null : sum(cols.map((i) => ledger.monthly.net[i]));
  const expenses = sum(cols.map((i) => ledger.monthly.expenses[i]));
  const cards = [
    { label: L.billed, value: `৳${taka(billed)}`, sub: L.billsCount(bills), ink: COLORS.ink },
    { label: L.collected, value: `৳${taka(paid)}`, sub: L.rate(billed > 0 ? Math.round((paid / billed) * 100) : 0), ink: COLORS.successInk },
    { label: L.due, value: `৳${taka(due)}`, sub: L.overdueCount(overdue), ink: due > 0 ? COLORS.dangerInk : COLORS.muted },
    { label: L.net, value: net == null ? '—' : `৳${taka(net)}`, sub: net == null ? L.netFiltered : L.afterExpenses(taka(expenses)), ink: net != null && net < 0 ? COLORS.dangerInk : COLORS.ink },
  ];
  const cardGap = 4;
  const cardW = (width - cardGap * 3) / 4;
  const cardY = facts.endY + 5;
  cards.forEach((c, k) => {
    const x = left + k * (cardW + cardGap);
    surface.rect(x, cardY, cardW, 16, { fill: COLORS.panel, border: COLORS.line });
    surface.text(c.label, x + 4, cardY + 4.8, { size: TYPE.label, weight: 'bold', color: COLORS.muted, maxWidth: cardW - 8 });
    surface.text(c.value, x + 4, cardY + 10.6, { size: 12, weight: 'bold', color: c.ink, maxWidth: cardW - 8 });
    surface.text(c.sub, x + 4, cardY + 14.2, { size: TYPE.micro - 0.5, color: COLORS.muted, maxWidth: cardW - 8 });
  });

  // Legend
  let lx = left;
  const legendY = cardY + 22;
  for (const s of ['paid', 'partial', 'due', 'overdue']) {
    surface.rect(lx, legendY - 2.6, 3.2, 3.2, { fill: FILL[s], border: INK[s], borderWidth: 0.2, radius: 0.6 });
    surface.text(L.state[s], lx + 4.4, legendY, { size: TYPE.micro, color: COLORS.body });
    lx += 6 + surface.measure(L.state[s], { size: TYPE.micro }) + 4;
  }
  surface.text(`·  ${L.state.none}`, lx, legendY, { size: TYPE.micro, color: COLORS.muted });
  surface.text(L.cellHint, left + width, legendY, { size: TYPE.micro, color: COLORS.muted, align: 'right' });

  let y = legendY + 4;

  // ── Matrix, in bands of months ──────────────────────────────────────────
  const bands = [];
  for (let k = 0; k < cols.length; k += MAX_MONTHS_PER_BAND) bands.push(cols.slice(k, k + MAX_MONTHS_PER_BAND));
  if (bands.length === 0) bands.push([]);

  bands.forEach((band, b) => {
    // Months share the width; with only a few of them, the flat column takes what is left
    // rather than the cells growing absurdly wide.
    const monthW = Math.min(MAX_MONTH_W, (width - FLAT_W - TOTAL_W * 2) / Math.max(1, band.length));
    const flatW = width - monthW * band.length - TOTAL_W * 2;
    const tableW = width;
    const xMonth = (j) => left + flatW + j * monthW;
    const xTotals = left + flatW + monthW * band.length;

    if (b > 0) {
      surface.addPage();
      y = G.marginTop;
    }
    if (bands.length > 1) {
      surface.text(L.band(b + 1, bands.length, ml(band[0]), ml(band[band.length - 1])), left, y + 3, {
        size: TYPE.caption, weight: 'bold', color: COLORS.brandDeep,
      });
      y += 5.5;
    }

    const drawHead = () => {
      surface.rect(left, y, tableW, HEAD_H, { fill: COLORS.ink, radius: 0 });
      const base = y + 4.6;
      surface.text(L.flatRenter, left + 2.5, base, { size: TYPE.micro, weight: 'bold', color: COLORS.white, maxWidth: flatW - 4 });
      band.forEach((i, j) => {
        surface.text(ml(i), xMonth(j) + monthW / 2, base, { size: TYPE.micro, weight: 'bold', color: COLORS.white, align: 'center', maxWidth: monthW - 1 });
      });
      surface.text(L.totalPaid, xTotals + TOTAL_W - 2, base, { size: TYPE.micro, weight: 'bold', color: COLORS.white, align: 'right' });
      surface.text(L.totalDue, xTotals + TOTAL_W * 2 - 2, base, { size: TYPE.micro, weight: 'bold', color: COLORS.white, align: 'right' });
      y += HEAD_H;
    };

    // Breaks the page if `h` does not fit; returns true when it did.
    const ensure = (h) => {
      if (y + h <= G.contentBottom) return false;
      surface.addPage();
      y = G.marginTop;
      drawHead();
      return true;
    };

    const houseRow = (house, cont) => {
      surface.rect(left, y, tableW, HOUSE_H, { fill: COLORS.tint, radius: 0 });
      surface.line(left, y + HOUSE_H, left + tableW, y + HOUSE_H, { color: COLORS.tintBorder, width: 0.2 });
      const label = `${house?.name ?? ''}${cont ? ` ${L.cont}` : ''}`;
      surface.text(label, left + 2.5, y + 4.4, { size: TYPE.bodySmall, weight: 'bold', color: COLORS.ink, maxWidth: tableW / 2 });
      const nameW = surface.measure(label, { size: TYPE.bodySmall, weight: 'bold' });
      surface.text(`·  ${L.flatsCount(house?.flat_count ?? 0)}`, left + 4.5 + Math.min(nameW, tableW / 2), y + 4.4, { size: TYPE.micro, color: COLORS.muted });
      y += HOUSE_H;
    };

    const subRow = (label, values, total, { fill = COLORS.panel, ink, bold = false } = {}) => {
      ensure(SUB_H);
      surface.rect(left, y, tableW, SUB_H, { fill, radius: 0 });
      const base = y + 4;
      const text = typeof ink === 'string' ? ink : COLORS.body;
      surface.text(label, left + 2.5, base, { size: TYPE.micro, weight: 'bold', color: text, maxWidth: flatW - 4 });
      band.forEach((i, j) => {
        const v = values[i];
        const color = typeof ink === 'function' ? ink(v) : text;
        surface.text(v ? taka(v) : '·', xMonth(j) + monthW - 1.8, base, {
          size: TYPE.micro, weight: bold ? 'bold' : 'normal', color: v ? color : COLORS.muted, align: 'right',
        });
      });
      if (total != null) {
        const color = typeof ink === 'function' ? ink(total) : text;
        surface.text(taka(total), xTotals + TOTAL_W - 2, base, { size: TYPE.micro, weight: 'bold', color, align: 'right' });
      }
      y += SUB_H;
    };

    drawHead();

    const byHouse = {};
    for (const r of ledger.rows) (byHouse[r.house_id] ||= []).push(r);

    rows.forEach((row, idx) => {
      const prev = rows[idx - 1];
      const next = rows[idx + 1];
      const house = houseById[row.house_id];
      const startsHouse = !prev || prev.house_id !== row.house_id;

      // Keep a house heading together with its first flat.
      if (startsHouse) {
        ensure(HOUSE_H + ROW_H);
        houseRow(house, false);
      } else if (ensure(ROW_H)) {
        houseRow(house, true);
      }

      // Flat label
      const base = y + 3.6;
      surface.text(flatLabel(row) + (row.removed ? ` (${L.removed})` : ''), left + 2.5, base, {
        size: TYPE.micro + 0.3, weight: 'bold', color: COLORS.ink, maxWidth: flatW - 4,
      });
      surface.text(renters[row.renter_id]?.name || L.vacant, left + 2.5, base + 3.4, {
        size: TYPE.micro - 0.8, color: COLORS.muted, maxWidth: flatW - 4,
      });

      // Cells: what was paid, and underneath, what is still due.
      band.forEach((i, j) => {
        const c = row.cells[i];
        const cx = xMonth(j);
        if (!c) {
          surface.text('·', cx + monthW / 2, y + 5, { size: TYPE.micro, color: COLORS.line, align: 'center' });
          return;
        }
        const g = stateGroup(c.state);
        surface.rect(cx + 0.5, y + 0.6, monthW - 1, ROW_H - 1.2, { fill: FILL[g], radius: 1 });
        const owed = Math.max(0, c.charged - c.paid);
        surface.text(taka(c.paid), cx + monthW - 1.8, owed > 0 ? y + 3.7 : y + 5.2, {
          size: TYPE.micro, weight: 'bold', color: INK[g], align: 'right',
        });
        if (owed > 0) {
          surface.text(`${L.dueShort} ${taka(owed)}`, cx + monthW - 1.8, y + 6.9, {
            size: TYPE.micro - 1.4, color: COLORS.dangerInk, align: 'right', maxWidth: monthW - 2,
          });
        }
      });

      // Row totals, over the whole ledger range.
      surface.rect(xTotals, y, TOTAL_W * 2, ROW_H, { fill: COLORS.panel, radius: 0 });
      surface.text(taka(row.totals.paid), xTotals + TOTAL_W - 2, y + 5.2, { size: TYPE.micro, weight: 'bold', color: COLORS.ink, align: 'right' });
      surface.text(taka(row.totals.due), xTotals + TOTAL_W * 2 - 2, y + 5.2, {
        size: TYPE.micro, weight: 'bold', color: row.totals.due > 0 ? COLORS.dangerInk : COLORS.muted, align: 'right',
      });

      y += ROW_H;
      surface.line(left, y, left + tableW, y, { color: COLORS.line, width: 0.15 });

      // House footer: its expenses and net, under its last flat. Only for an unfiltered
      // export: a house's net is about all of its flats, not the ones a search left.
      const endsHouse = !next || next.house_id !== row.house_id;
      if (endsHouse && !filtered && house) {
        const fig = houseMonthly(house, byHouse[house.id] || [], months.length);
        subRow(`${L.expenses}`, house.expenses, sum(band.map((i) => house.expenses[i])), { ink: COLORS.dangerInk });
        subRow(`${L.net}`, fig.net, sum(band.map((i) => fig.net[i])), {
          ink: (v) => (v < 0 ? COLORS.dangerInk : COLORS.successInk), bold: true,
        });
      }
    });

    // Grand totals for the printed rows.
    const paidBy = Array(months.length).fill(0);
    const dueBy = Array(months.length).fill(0);
    for (const r of rows) r.cells.forEach((c, i) => {
      if (!c) return;
      paidBy[i] += c.paid;
      dueBy[i] += Math.max(0, c.charged - c.paid);
    });
    ensure(SUB_H * (filtered ? 2 : 4) + 2);
    y += 1;
    subRow(L.collected, paidBy, sum(band.map((i) => paidBy[i])), { fill: COLORS.ink, ink: COLORS.white, bold: true });
    subRow(L.due, dueBy, sum(band.map((i) => dueBy[i])), { fill: '#2a313d', ink: '#ffb4ad', bold: true });
    if (!filtered) {
      subRow(L.expenses, ledger.monthly.expenses, sum(band.map((i) => ledger.monthly.expenses[i])), { ink: COLORS.dangerInk });
      subRow(L.netAll, ledger.monthly.net, sum(band.map((i) => ledger.monthly.net[i])), {
        fill: COLORS.tint, ink: (v) => (v < 0 ? COLORS.dangerInk : COLORS.successInk), bold: true,
      });
    }
  });

  if (rows.length === 0) {
    surface.text(L.empty, left, y + 8, { size: TYPE.body, color: COLORS.muted });
  }

  pageFooter(surface, {
    caption: [meta.ownerLabel, meta.scopeLabel, meta.periodLabel].filter(Boolean).join(' — '),
  });

  return surface;
}
