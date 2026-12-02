import React, { useMemo, useState, Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, ChevronLeft, ChevronRight, Building2, Download, ArrowDownWideNarrow, FileText, Loader2 } from 'lucide-react';
import Modal from '../../../components/common/Modal';
import { taka, monthLabel, flatLabel, stateGroup, houseMonthly, ledgerCsv, download } from './ledgerUtils';
import { generateLedgerPdf } from './ledgerPdf';

const PAGE_SIZE = 50;

/**
 * Cell colours by state. Colour is never the only signal: the legend names each state, every
 * cell carries it in its tooltip and in the detail dialog, and overdue amounts are also bold.
 */
const CELL_TONE = {
  paid: 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100',
  partial: 'bg-amber-50 text-amber-900 hover:bg-amber-100',
  due: 'bg-sky-50 text-sky-800 hover:bg-sky-100',
  overdue: 'bg-red-50 text-red-700 font-semibold hover:bg-red-100',
};
const DOT = {
  paid: 'bg-emerald-500',
  partial: 'bg-amber-500',
  due: 'bg-sky-500',
  overdue: 'bg-red-500',
};

const FILTERS = ['all', 'dues', 'overdue', 'settled'];

/**
 * The ledger itself: flats down the side (grouped by house), months across the top, one cell
 * per bill. Paged client-side, so a ledger of a thousand flats renders 50 rows at a time.
 */
const LedgerMatrix = ({ ledger, onExportName, docMeta = {} }) => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { months, houses, renters } = ledger;
  const slots = months.length;

  const [query, setQuery] = useState('');
  const [houseId, setHouseId] = useState('');
  const [filter, setFilter] = useState('all');
  const [show, setShow] = useState('paid'); // what the number in a cell is: paid | due | billed
  const [sortByDue, setSortByDue] = useState(false);
  // Months nobody was billed for, and flats with no bill in the whole range (vacant all
  // along), are hidden by default: on a long range they are most of the grid.
  const [hideEmpty, setHideEmpty] = useState(true);
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState(null); // { row, i }

  const houseById = useMemo(() => Object.fromEntries(houses.map((h) => [h.id, h])), [houses]);
  const houseOrder = useMemo(() => Object.fromEntries(houses.map((h, i) => [h.id, i])), [houses]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = ledger.rows.filter((r) => {
      if (houseId && String(r.house_id) !== String(houseId)) return false;
      if (hideEmpty && r.totals.billed === 0) return false;
      if (filter === 'dues' && r.totals.due <= 0) return false;
      if (filter === 'overdue' && !r.cells.some((c) => c && stateGroup(c.state) === 'overdue')) return false;
      if (filter === 'settled' && (r.totals.due > 0 || r.totals.billed === 0)) return false;
      if (q) {
        const hay = [flatLabel(r), renters[r.renter_id]?.name, renters[r.renter_id]?.phone,
          ...r.cells.map((c) => c?.renter_id && renters[c.renter_id]?.name)].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    if (sortByDue) {
      out = [...out].sort((a, b) => b.totals.due - a.totals.due);
    } else {
      // Already grouped by house in name order by the server; keep it stable.
      out = [...out].sort((a, b) => (houseOrder[a.house_id] ?? 0) - (houseOrder[b.house_id] ?? 0));
    }
    return out;
  }, [ledger.rows, query, houseId, filter, sortByDue, hideEmpty, renters, houseOrder]);

  // The month columns on show (indexes into `months`).
  const cols = useMemo(() => {
    const all = months.map((_, i) => i);
    if (!hideEmpty) return all;
    const m = ledger.monthly;
    const used = all.filter((i) => m.billed[i] > 0 || m.expenses[i] > 0 || m.advance_received[i] > 0);
    return used.length ? used : all;
  }, [months, hideEmpty, ledger.monthly]);
  const hiddenMonths = months.length - cols.length;

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const pageRows = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  // Per-house figures for the house footer, over ALL of that house's flats (not just the
  // filtered ones): expenses and net belong to the house, not to a search result.
  const houseFigures = useMemo(() => {
    const byHouse = {};
    for (const r of ledger.rows) (byHouse[r.house_id] ||= []).push(r);
    return Object.fromEntries(houses.map((h) => [h.id, houseMonthly(h, byHouse[h.id] || [], slots)]));
  }, [ledger.rows, houses, slots]);

  // Where each house's last row sits in the current filtered list, so its footer is drawn once,
  // under its last flat, on whichever page that lands.
  const lastIndexOfHouse = useMemo(() => {
    const m = {};
    rows.forEach((r, i) => { m[r.house_id] = i; });
    return m;
  }, [rows]);

  const filteredTotals = useMemo(() => {
    const paid = Array(slots).fill(0);
    const due = Array(slots).fill(0);
    for (const r of rows) r.cells.forEach((c, i) => {
      if (!c) return;
      paid[i] += c.paid;
      due[i] += Math.max(0, c.charged - c.paid);
    });
    return { paid, due };
  }, [rows, slots]);

  const isFiltered = Boolean(query || houseId || filter !== 'all');
  const groupedByHouse = !sortByDue;

  const cellValue = (c) => {
    if (show === 'due') return Math.max(0, c.charged - c.paid);
    if (show === 'billed') return c.charged;
    return c.paid;
  };

  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState(false);

  // What the PDF is filtered by, said in words on the document itself.
  const filterNote = [
    houseId && houseById[houseId]?.name,
    filter !== 'all' && t(`lg_filter_${filter}`),
    query && `"${query}"`,
  ].filter(Boolean).join(' · ');

  const exportPdf = async () => {
    setPdfBusy(true);
    setPdfError(false);
    try {
      const period = `${monthLabel(months[0], lang, { month: 'short', year: 'numeric' })} – ${monthLabel(months[slots - 1], lang, { month: 'short', year: 'numeric' })}`;
      const surface = await generateLedgerPdf({
        ledger,
        rows,
        cols,
        filtered: isFiltered,
        lang,
        meta: { ...docMeta, periodLabel: period, filterNote },
        labels: {
          docType: t('lg_pdf_title'),
          owner: t('lg_pdf_owner'),
          scope: t('lg_pdf_scope'),
          generated: t('lg_pdf_generated'),
          filter: t('lg_filter'),
          billed: t('lg_sum_billed'),
          collected: t('lg_sum_collected'),
          due: t('lg_sum_due'),
          net: t('lg_sum_net'),
          netAll: t('lg_pdf_net_all'),
          expenses: t('lg_house_expenses'),
          netFiltered: t('lg_pdf_net_filtered'),
          billsCount: (count) => t('lg_bills_count', { count }),
          rate: (rate) => t('lg_rate', { rate }),
          overdueCount: (count) => t('lg_overdue_bills', { count }),
          afterExpenses: (amount) => t('lg_after_expenses', { amount }),
          flatsCount: (count) => t('lg_flats_count', { count }),
          band: (n, total, from, to) => t('lg_pdf_band', { n, total, from, to }),
          state: {
            paid: t('lg_state_paid'), partial: t('lg_state_partial'), due: t('lg_state_due'),
            overdue: t('lg_state_overdue'), none: t('lg_state_none'),
          },
          cellHint: t('lg_pdf_cell_hint'),
          flatRenter: `${t('lg_col_flat')} / ${t('lg_col_renter')}`,
          totalPaid: t('lg_total_paid'),
          totalDue: t('lg_total_due'),
          dueShort: t('lg_due_short'),
          vacant: t('lg_vacant'),
          removed: t('lg_removed_flat'),
          cont: t('lg_pdf_cont'),
          empty: t('lg_no_match'),
        },
      });
      await surface.save(`${onExportName || 'Rent_Ledger'}.pdf`);
    } catch (err) {
      console.error('Rent ledger PDF failed', err);
      setPdfError(true);
    } finally {
      setPdfBusy(false);
    }
  };

  const exportCsv = () => {
    const csv = ledgerCsv(ledger, rows, {
      lang,
      labels: {
        house: t('lg_col_house'), flat: t('lg_col_flat'), renter: t('lg_col_renter'), rent: t('lg_col_rent'),
        paid: t('lg_paid'), due: t('lg_due_short'), totalBilled: t('lg_total_billed'),
        totalPaid: t('lg_total_paid'), totalDue: t('lg_total_due'),
      },
    });
    download(csv, `${onExportName || 'Rent_Ledger'}.csv`);
  };

  const resetPage = (fn) => (v) => { fn(v); setPage(1); };

  const colCount = cols.length + 3;
  const stickyCol = 'sticky left-0 z-10 bg-white border-r border-gray-200';

  return (
    <div className="bg-white rounded-xl border border-gray-100 shadow-sm">
      {/* Toolbar */}
      <div className="p-3 md:p-4 border-b border-gray-100 flex flex-col gap-3">
        <div className="flex flex-col lg:flex-row gap-2 lg:items-center">
          <div className="relative flex-1 min-w-0">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={query}
              onChange={(e) => resetPage(setQuery)(e.target.value)}
              placeholder={t('lg_search_placeholder')}
              className="w-full pl-9 pr-3 py-2 bg-gray-100 rounded-lg text-sm outline-none focus:ring-2 focus:ring-orange-200"
            />
          </div>
          {houses.length > 1 && (
            <select
              value={houseId}
              onChange={(e) => resetPage(setHouseId)(e.target.value)}
              className="py-2 px-3 bg-gray-100 rounded-lg text-sm outline-none lg:w-56"
              aria-label={t('lg_col_house')}
            >
              <option value="">{t('lg_all_houses', { count: houses.length })}</option>
              {houses.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => resetPage(setSortByDue)(!sortByDue)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border ${sortByDue ? 'bg-orange-50 border-orange-200 text-orange-700' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`}
              aria-pressed={sortByDue}
            >
              <ArrowDownWideNarrow size={15} /> {t('lg_sort_due')}
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={rows.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-gray-900 text-white hover:bg-black disabled:opacity-40"
            >
              <Download size={15} /> CSV
            </button>
            <button
              type="button"
              onClick={exportPdf}
              disabled={rows.length === 0 || pdfBusy}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-primary text-white hover:opacity-90 disabled:opacity-40"
            >
              {pdfBusy ? <Loader2 size={15} className="animate-spin" /> : <FileText size={15} />} PDF
            </button>
          </div>
        </div>

        {pdfError && (
          <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{t('rp_pdf_failed')}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('lg_filter')}>
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => resetPage(setFilter)(f)}
                className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${filter === f ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400'}`}
                aria-pressed={filter === f}
              >
                {t(`lg_filter_${f}`)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1 text-xs bg-gray-100 rounded-lg p-0.5" role="group" aria-label={t('lg_show')}>
            <span className="px-2 text-gray-500">{t('lg_show')}</span>
            {['paid', 'due', 'billed'].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setShow(s)}
                className={`px-2.5 py-1 rounded-md font-semibold ${show === s ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}
                aria-pressed={show === s}
              >
                {t(`lg_show_${s}`)}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
            <input type="checkbox" checked={hideEmpty} onChange={(e) => resetPage(setHideEmpty)(e.target.checked)} className="accent-orange-500 w-3.5 h-3.5" />
            {t('lg_hide_empty')}
            {hideEmpty && hiddenMonths > 0 && <span className="text-gray-400">({t('lg_months_hidden', { count: hiddenMonths })})</span>}
          </label>
          <Legend t={t} />
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="p-10 text-center text-sm text-gray-500">{t('lg_no_match')}</div>
      ) : (
        <div className="overflow-auto max-h-[70vh] overscroll-contain">
          <table className="border-separate border-spacing-0 text-xs w-max min-w-full">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-30 bg-gray-50 border-b border-r border-gray-200 px-3 py-2 text-left font-semibold text-gray-600 min-w-32 sm:min-w-[180px]">
                  {t('lg_col_flat')} / {t('lg_col_renter')}
                </th>
                {cols.map((ci) => months[ci]).map((m) => (
                  <th key={m} scope="col" className="sticky top-0 z-20 bg-gray-50 border-b border-gray-200 px-2 py-2 text-center font-semibold text-gray-600 min-w-[76px] whitespace-nowrap">
                    {monthLabel(m, lang)}
                  </th>
                ))}
                <th className="sticky top-0 z-20 bg-gray-100 border-b border-l border-gray-200 px-3 py-2 text-right font-semibold text-gray-700 whitespace-nowrap">{t('lg_total_paid')}</th>
                <th className="sticky top-0 z-20 bg-gray-100 border-b border-gray-200 px-3 py-2 text-right font-semibold text-gray-700 whitespace-nowrap">{t('lg_total_due')}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row, idx) => {
                const globalIdx = (current - 1) * PAGE_SIZE + idx;
                const prev = rows[globalIdx - 1];
                const startsHouse = groupedByHouse && (!prev || prev.house_id !== row.house_id);
                const endsHouse = groupedByHouse && !isFiltered && lastIndexOfHouse[row.house_id] === globalIdx;
                const house = houseById[row.house_id];
                const renter = renters[row.renter_id];
                return (
                  <Fragment key={row.id}>
                    {startsHouse && (
                      <tr>
                        <td colSpan={colCount} className="bg-orange-50/70 border-y border-orange-100 p-0">
                          <div className="sticky left-0 inline-flex items-center gap-2 px-3 py-1.5 font-bold text-gray-800 text-[13px]">
                            <Building2 size={14} className="text-orange-500" />
                            {house?.name}
                            <span className="font-normal text-gray-500 text-xs">· {t('lg_flats_count', { count: house?.flat_count ?? 0 })}</span>
                          </div>
                        </td>
                      </tr>
                    )}
                    <tr className="group">
                      <th scope="row" className={`${stickyCol} border-b border-gray-100 px-3 py-1.5 text-left font-normal group-hover:bg-gray-50`}>
                        <div className="font-semibold text-gray-800 whitespace-nowrap">
                          {flatLabel(row)}
                          {row.removed && <span className="ml-1.5 text-[10px] font-medium text-gray-400">({t('lg_removed_flat')})</span>}
                          {!groupedByHouse && <span className="ml-1.5 text-[10px] font-normal text-gray-400">{house?.name}</span>}
                        </div>
                        <div className="text-[11px] text-gray-500 truncate max-w-[110px] sm:max-w-[200px]">
                          {renter?.name || <span className="italic text-gray-400">{t('lg_vacant')}</span>}
                        </div>
                      </th>
                      {cols.map((i) => [row.cells[i], i]).map(([c, i]) => (
                        <td key={months[i]} className="border-b border-gray-100 p-0.5">
                          {c ? (
                            <button
                              type="button"
                              onClick={() => setDetail({ row, i })}
                              title={`${t(`lg_state_${c.state}`)} · ${t('lg_billed')} ৳${taka(c.charged)} · ${t('lg_paid')} ৳${taka(c.paid)}`}
                              className={`relative w-full rounded-md px-1.5 py-1.5 text-right tabular-nums transition-colors ${CELL_TONE[stateGroup(c.state)]}`}
                            >
                              {taka(cellValue(c))}
                              {c.state.startsWith('partial') && c.charged > 0 && (
                                <span className="absolute left-1 right-1 bottom-0.5 h-0.5 rounded-full bg-black/10 overflow-hidden" aria-hidden>
                                  <span className="block h-full bg-current opacity-60" style={{ width: `${Math.min(100, (c.paid / c.charged) * 100)}%` }} />
                                </span>
                              )}
                            </button>
                          ) : (
                            <span className="block text-center text-gray-300 py-1.5" aria-label={t('lg_state_none')}>·</span>
                          )}
                        </td>
                      ))}
                      <td className="border-b border-l border-gray-100 px-3 py-1.5 text-right tabular-nums font-semibold text-gray-800 bg-gray-50/60">{taka(row.totals.paid)}</td>
                      <td className={`border-b border-gray-100 px-3 py-1.5 text-right tabular-nums font-semibold bg-gray-50/60 ${row.totals.due > 0 ? 'text-red-600' : 'text-gray-400'}`}>{taka(row.totals.due)}</td>
                    </tr>
                    {endsHouse && house && (
                      <HouseFooter house={house} fig={houseFigures[house.id]} cols={cols} stickyCol={stickyCol} t={t} />
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th className="sticky bottom-0 left-0 z-30 bg-gray-900 text-white px-3 py-2 text-left font-semibold whitespace-nowrap">
                  {isFiltered ? t('lg_total_filtered', { count: rows.length }) : t('lg_total_collected')}
                </th>
                {cols.map((i) => (
                  <td key={months[i]} className={`sticky bottom-0 z-20 bg-gray-900 px-2 py-2 text-right tabular-nums font-semibold ${filteredTotals.paid[i] ? 'text-white' : 'text-gray-500'}`}>
                    {filteredTotals.paid[i] ? taka(filteredTotals.paid[i]) : '·'}
                  </td>
                ))}
                <td className="sticky bottom-0 z-20 bg-gray-900 text-white px-3 py-2 text-right tabular-nums font-bold">{taka(filteredTotals.paid.reduce((a, b) => a + b, 0))}</td>
                <td className="sticky bottom-0 z-20 bg-gray-900 text-red-300 px-3 py-2 text-right tabular-nums font-bold">{taka(filteredTotals.due.reduce((a, b) => a + b, 0))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Pager */}
      <div className="flex items-center justify-between gap-3 px-3 md:px-4 py-2.5 border-t border-gray-100 text-xs text-gray-500">
        <span>
          {rows.length > 0
            ? t('lg_showing', { from: (current - 1) * PAGE_SIZE + 1, to: Math.min(current * PAGE_SIZE, rows.length), total: rows.length })
            : ''}
        </span>
        {pages > 1 && (
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setPage(current - 1)} disabled={current <= 1} className="p-1.5 rounded-md hover:bg-gray-100 disabled:opacity-30" aria-label={t('lg_prev')}>
              <ChevronLeft size={16} />
            </button>
            <span className="tabular-nums px-1">{current} / {pages}</span>
            <button type="button" onClick={() => setPage(current + 1)} disabled={current >= pages} className="p-1.5 rounded-md hover:bg-gray-100 disabled:opacity-30" aria-label={t('lg_next')}>
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>

      <CellDetail detail={detail} ledger={ledger} onClose={() => setDetail(null)} lang={lang} t={t} />
    </div>
  );
};

const HouseFooter = ({ house, fig, cols, stickyCol, t }) => {
  const lines = [
    { key: 'exp', label: t('lg_house_expenses'), values: house.expenses, tone: () => 'text-red-500' },
    { key: 'net', label: t('lg_house_net'), values: fig.net, tone: (v) => (v < 0 ? 'text-red-600 font-bold' : 'text-emerald-700 font-bold') },
  ];
  return lines.map((l) => (
    <tr key={l.key} className="bg-gray-50">
      <th scope="row" className={`${stickyCol} bg-gray-50! border-b border-gray-200 px-3 py-1.5 text-left text-[11px] font-semibold text-gray-500 whitespace-nowrap`}>
        {house.name} · {l.label}
      </th>
      {cols.map((i) => [l.values[i], i]).map(([v, i]) => (
        <td key={i} className={`border-b border-gray-200 px-2 py-1.5 text-right tabular-nums text-[11px] ${v ? l.tone(v) : 'text-gray-300'}`}>
          {v ? taka(v) : '·'}
        </td>
      ))}
      <td className={`border-b border-l border-gray-200 px-3 py-1.5 text-right tabular-nums text-[11px] ${l.tone(l.values.reduce((a, b) => a + b, 0))}`}>
        {taka(l.values.reduce((a, b) => a + b, 0))}
      </td>
      <td className="border-b border-gray-200" />
    </tr>
  ));
};

const Legend = ({ t }) => (
  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-500 lg:ml-auto">
    {['paid', 'partial', 'due', 'overdue'].map((s) => (
      <span key={s} className="inline-flex items-center gap-1.5">
        <span className={`w-2.5 h-2.5 rounded-sm ${DOT[s]}`} aria-hidden />
        {t(`lg_state_${s}`)}
      </span>
    ))}
    <span className="inline-flex items-center gap-1.5"><span className="text-gray-300 font-bold" aria-hidden>·</span>{t('lg_state_none')}</span>
  </div>
);

const CellDetail = ({ detail, ledger, onClose, lang, t }) => {
  const open = Boolean(detail);
  const row = detail?.row;
  const c = row?.cells[detail.i];
  const month = detail ? ledger.months[detail.i] : null;
  const renter = c?.renter_id ? ledger.renters[c.renter_id] : null;
  const house = row ? ledger.houses.find((h) => h.id === row.house_id) : null;

  return (
    <Modal
      isOpen={open}
      onClose={onClose}
      size="sm"
      title={row ? `${flatLabel(row)} · ${monthLabel(month, lang, { month: 'long', year: 'numeric' })}` : ''}
      subtitle={house?.name}
    >
      {c && (
        <div className="space-y-3 text-sm">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${CELL_TONE[stateGroup(c.state)]}`}>
            <span className={`w-2 h-2 rounded-full ${DOT[stateGroup(c.state)]}`} /> {t(`lg_state_${c.state}`)}
          </span>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <Item label={t('lg_billed')} value={`৳${taka(c.charged)}`} />
            <Item label={t('lg_paid')} value={`৳${taka(c.paid)}`} />
            <Item label={t('lg_still_due')} value={`৳${taka(Math.max(0, c.charged - c.paid))}`} strong={c.charged > c.paid} />
            <Item label={t('lg_from_advance')} value={`৳${taka(c.advance)}`} />
            {c.late_fee > 0 && <Item label={t('lg_late_fee')} value={`৳${taka(c.late_fee)}`} />}
            <Item label={t('lg_due_date')} value={c.due_date || '—'} />
            <Item label={t('lg_paid_date')} value={c.paid_date || '—'} />
            <Item label={t('lg_col_renter')} value={renter ? `${renter.name}${renter.phone ? ` · ${renter.phone}` : ''}` : '—'} wide />
          </dl>
        </div>
      )}
    </Modal>
  );
};

const Item = ({ label, value, strong, wide }) => (
  <div className={wide ? 'col-span-2' : ''}>
    <dt className="text-[11px] uppercase tracking-wide text-gray-400 font-semibold">{label}</dt>
    <dd className={`tabular-nums ${strong ? 'font-bold text-red-600' : 'text-gray-800'}`}>{value}</dd>
  </div>
);

export default LedgerMatrix;
