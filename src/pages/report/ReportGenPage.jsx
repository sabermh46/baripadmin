import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useGetProfitReportQuery } from '../../store/api/reportApi';
import { useGetHousesQuery } from '../../store/api/houseApi';
import { useAuth } from '../../hooks';
import Table from '../../components/common/Table';
import {
  FileText, Calculator, User, Loader2, ChevronDown, Check, Building2,
  TrendingUp, TrendingDown, Wallet, AlertTriangle, Download, Info, LayoutDashboard, Table2,
} from 'lucide-react';
import { Combobox, ComboboxButton, ComboboxInput, ComboboxOption, ComboboxOptions } from '@headlessui/react';

import useOwnerOptions from '../../hooks/useOwnerOptions';
// One definition of each, shared by the screen, the CSV and the PDF so the three can never
// disagree about a figure. See utils/financialReportPdf.js for why the locale is pinned.
import {
  fmt,
  financialReportFileName,
  generateFinancialReportPdf,
} from '../../utils/financialReportPdf';
import LedgerPanel from './ledger/LedgerPanel';
import { monthLabel, BOM } from './ledger/ledgerUtils';

const BRAND_HEX = '#f9873c';
const TAB_KEY = 'reports.tab';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Presets are computed from today, never written down. A hardcoded year is a date that stops
 * being true, and every report generated in another year silently covers the wrong period.
 */
const buildPresets = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  return {
    this_month: { start: iso(new Date(y, m, 1)), end: iso(new Date(y, m + 1, 0)) },
    last_month: { start: iso(new Date(y, m - 1, 1)), end: iso(new Date(y, m, 0)) },
    last_6: { start: iso(new Date(y, m - 5, 1)), end: iso(new Date(y, m + 1, 0)) },
    last_12: { start: iso(new Date(y, m - 11, 1)), end: iso(new Date(y, m + 1, 0)) },
    ytd: { start: iso(new Date(y, 0, 1)), end: iso(new Date(y, m + 1, 0)) },
    last_year: { start: iso(new Date(y - 1, 0, 1)), end: iso(new Date(y - 1, 11, 31)), year: y - 1 },
  };
};

const readTab = () => {
  try { return sessionStorage.getItem(TAB_KEY) === 'ledger' ? 'ledger' : 'overview'; } catch { return 'overview'; }
};

/**
 * Reports. Two views over the same filters:
 *
 *  - Overview: the profit report (income, expenses, net, by month and by property). Small
 *    aggregate queries, answered in the request.
 *  - Rent ledger: every flat × every month. Heavy, so it is built on the server's background
 *    queue only when asked for, and the page follows its progress (ledger/LedgerPanel).
 */
export const ReportGenPage = () => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { user, isHouseOwner, isCaretaker, isStaff, isWebOwner, isDeveloper } = useAuth();

  const presets = useMemo(() => buildPresets(), []);

  const [tab, setTab] = useState(readTab);
  useEffect(() => {
    try { sessionStorage.setItem(TAB_KEY, tab); } catch { /* a convenience only */ }
  }, [tab]);

  const [preset, setPreset] = useState('ytd');
  const [filters, setFilters] = useState(() => ({
    ownerId: '',
    houseId: '',
    startDate: presets.ytd.start,
    endDate: presets.ytd.end,
  }));

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);
  const [ownerSearch, setOwnerSearch] = useState('');
  const [selectedOwner, setSelectedOwner] = useState(null);

  /**
   * Who gets the owner picker. Not caretakers: they are scoped to the houses assigned to
   * them, and a directory of every owner showed names they have no relationship with.
   */
  const canSeeAllOwners = isWebOwner || isDeveloper || isStaff;

  const { owners: ownersList = [], isLoading: ownersLoading } = useOwnerOptions({
    search: ownerSearch,
    skip: !canSeeAllOwners,
  });

  const effectiveOwnerId = isHouseOwner ? (user?.id ?? '') : filters.ownerId;
  const effectiveOwner = isHouseOwner ? user : selectedOwner;

  // Houses are role-scoped by the server; `ownerId` only narrows.
  const { data: housesResponse, isFetching: housesLoading } = useGetHousesQuery({
    ownerId: effectiveOwnerId || undefined,
    limit: 100,
  });
  const houses = useMemo(() => housesResponse?.data ?? [], [housesResponse]);

  // The overview is only asked for while it is on screen.
  const { data, isLoading, isFetching, isError, error, refetch } = useGetProfitReportQuery({
    houseId: filters.houseId || undefined,
    ownerId: !filters.houseId && effectiveOwnerId ? effectiveOwnerId : undefined,
    startDate: filters.startDate,
    endDate: filters.endDate,
  }, { skip: tab !== 'overview' });

  const report = data?.data;
  const totals = report?.totals;
  const rows = report?.monthly_breakdown || [];
  const byHouse = useMemo(() => report?.by_house ?? [], [report]);
  const categories = report?.expenses_by_category || [];

  const scopeLabel = useMemo(() => {
    if (filters.houseId) {
      return houses.find((h) => String(h.id) === String(filters.houseId))?.name || t('rp_property');
    }
    if (houses.length === 1) return houses[0].name;
    return t('rp_all_properties_n', { count: houses.length });
  }, [filters.houseId, houses, t]);

  const ownerLabel = effectiveOwner?.name || (canSeeAllOwners ? t('rp_all_owners') : user?.name) || '—';
  const ml = (ym) => monthLabel(ym, lang, { month: 'short', year: 'numeric' });
  const startMonth = filters.startDate.slice(0, 7);
  const endMonth = filters.endDate.slice(0, 7);
  const periodLabel = `${ml(startMonth <= endMonth ? startMonth : endMonth)} – ${ml(startMonth <= endMonth ? endMonth : startMonth)}`;

  const applyPreset = useCallback((key) => {
    setPreset(key);
    if (key === 'custom') return;
    const p = presets[key];
    if (p) setFilters((prev) => ({ ...prev, startDate: p.start, endDate: p.end }));
  }, [presets]);

  const setDate = (field) => (e) => {
    if (!e.target.value) return;
    setPreset('custom');
    setFilters((prev) => ({ ...prev, [field]: e.target.value }));
  };

  // ── Exports (overview) ─────────────────────────────────────────────────────
  const handleExportPDF = async () => {
    if (!report) return;
    try {
      setExportError(null);
      setExporting(true);
      const surface = await generateFinancialReportPdf({
        ownerLabel,
        ownerEmail: effectiveOwner?.email,
        scopeLabel,
        periodLabel,
        totals,
        monthly: rows,
        byHouse,
      });
      await surface.save(financialReportFileName({ scopeLabel, period: report.period }));
    } catch (err) {
      console.error('Financial report export failed', err);
      setExportError(t('rp_pdf_failed'));
    } finally {
      setExporting(false);
    }
  };

  const handleExportCSV = () => {
    if (!report) return;
    const head = [t('rp_month'), t('rp_rent_charged'), t('rp_rent_collected'), t('rp_outstanding'), t('rp_advance_received'),
      t('rp_advance_applied'), t('rp_advance_net'), t('rp_total_income'), t('rp_expenses'), t('rp_net_profit')];
    const line = (a) => a.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',');
    const body = rows.map((r) => line([
      r.month, r.rent_charged, r.rent_collected, r.rent_outstanding, r.advance_received,
      r.advance_applied, r.advance_net, r.total_income, r.expenses, r.net_profit,
    ]));
    const foot = line([t('rp_total'), totals.rent_charged, totals.rent_collected, totals.rent_outstanding,
      totals.advance_received, totals.advance_applied, totals.advance_net,
      totals.total_income, totals.expenses, totals.net_profit]);

    const csv = [line(head), ...body, foot].join('\r\n');
    const url = URL.createObjectURL(new Blob([`${BOM}${csv}`], { type: 'text/csv;charset=utf-8;' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `Financial_Report_${report.period.start_month}_${report.period.end_month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ── Table columns ──────────────────────────────────────────────────────────
  const monthColumns = [
    { title: t('rp_month'), dataIndex: 'month', render: (r) => <span className="font-medium">{ml(r.month)}</span> },
    { title: t('rp_rent_collected'), dataIndex: 'rent_collected', className: 'text-right', render: (r) => <span className="tabular-nums">{fmt(r.rent_collected)}</span> },
    {
      title: t('rp_advance_net'), dataIndex: 'advance_net', className: 'text-right',
      render: (r) => (
        <span className={`tabular-nums ${r.advance_net < 0 ? 'text-amber-600' : ''}`} title={r.advance_applied > 0 ? t('rp_advance_net_tip', { received: fmt(r.advance_received), applied: fmt(r.advance_applied) }) : undefined}>
          {fmt(r.advance_net)}
        </span>
      ),
    },
    { title: t('rp_total_income'), dataIndex: 'total_income', className: 'text-right', render: (r) => <span className="tabular-nums font-semibold">{fmt(r.total_income)}</span> },
    { title: t('rp_expenses'), dataIndex: 'expenses', className: 'text-right', render: (r) => <span className="tabular-nums text-red-500">{fmt(r.expenses)}</span> },
    { title: t('rp_outstanding'), dataIndex: 'rent_outstanding', className: 'text-right', render: (r) => <span className={`tabular-nums ${r.rent_outstanding > 0 ? 'text-amber-600' : 'text-gray-400'}`}>{fmt(r.rent_outstanding)}</span> },
    { title: t('rp_net_profit'), dataIndex: 'net_profit', className: 'text-right', render: (r) => <span className={`tabular-nums font-bold ${r.net_profit < 0 ? 'text-red-600' : 'text-green-600'}`}>{fmt(r.net_profit)}</span> },
  ];

  const houseColumns = [
    { title: t('rp_property'), dataIndex: 'house_name', render: (r) => <span className="font-medium">{r.house_name}</span> },
    { title: t('rp_income'), dataIndex: 'total_income', className: 'text-right', render: (r) => <span className="tabular-nums">{fmt(r.total_income)}</span> },
    { title: t('rp_expenses'), dataIndex: 'expenses', className: 'text-right', render: (r) => <span className="tabular-nums text-red-500">{fmt(r.expenses)}</span> },
    { title: t('rp_outstanding'), dataIndex: 'rent_outstanding', className: 'text-right', render: (r) => <span className={`tabular-nums ${r.rent_outstanding > 0 ? 'text-amber-600' : 'text-gray-400'}`}>{fmt(r.rent_outstanding)}</span> },
    { title: t('rp_net_profit'), dataIndex: 'net_profit', className: 'text-right', render: (r) => <span className={`tabular-nums font-bold ${r.net_profit < 0 ? 'text-red-600' : 'text-green-600'}`}>{fmt(r.net_profit)}</span> },
  ];

  const hasRows = rows.length > 0;
  const labelCls = 'block text-[11px] font-bold text-gray-400 mb-1.5 uppercase tracking-wider';

  const ledgerScope = useMemo(() => ({
    houseId: filters.houseId,
    ownerId: effectiveOwnerId,
    startMonth,
    endMonth,
    label: `${scopeLabel} · ${periodLabel}`,
    scopeLabel,
    ownerLabel,
  }), [filters.houseId, effectiveOwnerId, startMonth, endMonth, scopeLabel, periodLabel, ownerLabel]);

  return (
    <div className="min-h-screen pb-10">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4 mb-5">
        <div className="min-w-0">
          <h1 className="text-xl md:text-2xl font-bold text-gray-800 flex items-center gap-2">
            <Calculator style={{ color: BRAND_HEX }} size={22} /> {t('rp_title')}
          </h1>
          <p className="text-xs text-gray-500 mt-1 truncate">
            {ownerLabel} · {scopeLabel} · {periodLabel}
          </p>
        </div>

        {/* Tabs */}
        <div className="inline-flex p-1 bg-gray-100 rounded-xl" role="tablist" aria-label={t('rp_title')}>
          {[
            { key: 'overview', icon: LayoutDashboard, label: t('rp_tab_overview') },
            { key: 'ledger', icon: Table2, label: t('rp_tab_ledger') },
          ].map(({ key, icon: Icon, label }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${tab === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
            >
              <Icon size={16} className={tab === key ? 'text-orange-500' : ''} /> {label}
            </button>
          ))}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-4 md:p-5 rounded-xl shadow-sm border border-gray-100 mb-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          {canSeeAllOwners ? (
            <div>
              <label className={labelCls}>{t('rp_house_owner')}</label>
              <Combobox
                value={effectiveOwner}
                onChange={(owner) => {
                  setSelectedOwner(owner);
                  setFilters((prev) => ({ ...prev, ownerId: owner?.id || '', houseId: '' }));
                }}
              >
                <div className="relative">
                  <ComboboxInput
                    className="w-full p-2.5 bg-gray-100 rounded-lg outline-none focus:ring-2 focus:ring-orange-200 text-sm"
                    placeholder={t('rp_all_owners')}
                    displayValue={(o) => o?.name || ''}
                    onChange={(e) => setOwnerSearch(e.target.value)}
                  />
                  <ComboboxButton className="absolute right-2 top-2.5">
                    <ChevronDown className="h-5 w-5 text-gray-400" />
                  </ComboboxButton>
                  <ComboboxOptions className="absolute z-50 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl max-h-60 overflow-auto">
                    <ComboboxOption value={null} className={({ active }) => `px-4 py-2 text-sm cursor-pointer ${active ? 'bg-orange-50 text-orange-700' : 'text-gray-600'}`}>
                      {t('rp_all_owners')}
                    </ComboboxOption>
                    {ownersLoading ? (
                      <div className="px-4 py-3 text-center"><Loader2 className="animate-spin h-4 w-4 mx-auto text-gray-400" /></div>
                    ) : ownersList.length === 0 ? (
                      <div className="px-4 py-3 text-center text-gray-500 text-sm">{t('rp_no_owners')}</div>
                    ) : (
                      ownersList.map((o) => (
                        <ComboboxOption key={o.id} value={o} className={({ active }) => `px-4 py-2 text-sm cursor-pointer ${active ? 'bg-orange-50 text-orange-700' : 'text-gray-900'}`}>
                          {({ selected }) => (
                            <div className="flex justify-between items-center">
                              <span className={selected ? 'font-bold' : ''}>{o.name}</span>
                              {selected && <Check className="h-4 w-4" />}
                            </div>
                          )}
                        </ComboboxOption>
                      ))
                    )}
                  </ComboboxOptions>
                </div>
              </Combobox>
            </div>
          ) : (
            <div>
              <label className={labelCls}>{isCaretaker ? t('rp_caretaker') : t('rp_house_owner')}</label>
              <div className="p-2.5 bg-gray-50 rounded-lg text-sm font-medium text-gray-700 border border-gray-100 flex items-center gap-2 truncate">
                <User size={14} className="text-orange-500 shrink-0" /> {user?.name}
              </div>
            </div>
          )}

          <div>
            <label className={labelCls}>{t('rp_property')}</label>
            <div className="relative">
              <select
                className="w-full p-2.5 bg-gray-100 rounded-lg outline-none appearance-none text-sm disabled:opacity-50"
                value={filters.houseId}
                disabled={housesLoading}
                onChange={(e) => setFilters((prev) => ({ ...prev, houseId: e.target.value }))}
              >
                <option value="">{t('rp_all_properties_n', { count: houses.length })}</option>
                {houses.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
              {housesLoading
                ? <Loader2 className="absolute right-3 top-3 animate-spin text-gray-400" size={16} />
                : <ChevronDown className="absolute right-2.5 top-3 text-gray-400 pointer-events-none" size={16} />}
            </div>
          </div>

          <div>
            <label className={labelCls}>{t('rp_period')}</label>
            <div className="relative">
              <select
                className="w-full p-2.5 bg-gray-100 rounded-lg outline-none appearance-none text-sm"
                value={preset}
                onChange={(e) => applyPreset(e.target.value)}
              >
                {Object.entries(presets).map(([k, p]) => (
                  <option key={k} value={k}>{t(`rp_preset_${k}`, { year: p.year })}</option>
                ))}
                <option value="custom">{t('rp_preset_custom')}</option>
              </select>
              <ChevronDown className="absolute right-2.5 top-3 text-gray-400 pointer-events-none" size={16} />
            </div>
          </div>

          <div>
            <label className={labelCls}>{t('rp_from')}</label>
            <input type="date" className="w-full p-2.5 bg-gray-100 rounded-lg outline-none text-sm" value={filters.startDate} onChange={setDate('startDate')} />
          </div>

          <div>
            <label className={labelCls}>{t('rp_to')}</label>
            <input type="date" className="w-full p-2.5 bg-gray-100 rounded-lg outline-none text-sm" value={filters.endDate} onChange={setDate('endDate')} />
          </div>
        </div>

        <p className="mt-3 text-[11px] text-gray-400 flex items-center gap-1.5">
          <Info size={12} className="shrink-0" />
          {t('rp_whole_months', { period: periodLabel })}
        </p>
      </div>

      {tab === 'ledger' && <LedgerPanel scope={ledgerScope} />}

      {tab === 'overview' && (
        <>
          <div className="flex justify-end gap-2 mb-4">
            <button type="button" onClick={handleExportCSV} disabled={!hasRows} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 disabled:opacity-40">
              <Download size={16} /> CSV
            </button>
            <button type="button" onClick={handleExportPDF} disabled={!hasRows || exporting} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-gray-900 hover:bg-black text-white disabled:opacity-40">
              {exporting ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />} PDF
            </button>
          </div>

          {exportError && (
            <p className="mb-4 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              {exportError}
            </p>
          )}

          {isError && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-5 flex items-start gap-3">
              <AlertTriangle className="text-red-500 shrink-0 mt-0.5" size={18} />
              <div className="text-sm">
                <p className="font-semibold text-red-900">{t('rp_load_failed')}</p>
                <p className="text-red-700 mt-0.5">
                  {String(error?.data?.message || error?.message || t('rp_try_again')).split('||')[0]}
                </p>
                <button type="button" onClick={refetch} className="mt-2 text-red-700 underline font-medium">{t('rp_retry')}</button>
              </div>
            </div>
          )}

          {!isError && isLoading && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 bg-gray-100 rounded-xl animate-pulse" />)}
              </div>
              <div className="h-64 bg-gray-100 rounded-xl animate-pulse" />
            </div>
          )}

          {!isError && !isLoading && report && !hasRows && (
            <div className="bg-white border border-gray-100 rounded-xl p-12 text-center shadow-sm">
              <Building2 className="mx-auto text-gray-300 mb-3" size={40} />
              <p className="font-semibold text-gray-700">{t('rp_empty_title')}</p>
              <p className="text-sm text-gray-500 mt-1 max-w-md mx-auto">
                {report.house_count === 0 ? t('rp_empty_no_access') : t('rp_empty_desc', { period: periodLabel, scope: scopeLabel })}
              </p>
            </div>
          )}

          {!isError && !isLoading && hasRows && (
            <div className={`space-y-5 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <StatCard label={t('rp_total_income')} value={totals.total_income} icon={TrendingUp} tone="neutral" />
                <StatCard label={t('rp_expenses')} value={totals.expenses} icon={TrendingDown} tone="expense" />
                <StatCard
                  label={t('rp_net_profit')} value={totals.net_profit} icon={Wallet}
                  tone={totals.net_profit < 0 ? 'expense' : 'profit'}
                  sub={t('rp_margin', { pct: totals.margin_pct })}
                />
                <StatCard
                  label={t('rp_rent_outstanding')} value={totals.rent_outstanding} icon={AlertTriangle}
                  tone={totals.rent_outstanding > 0 ? 'warn' : 'muted'}
                  sub={t('rp_invoices', { count: totals.invoice_count })}
                />
              </div>

              {/* The reconciliation: the two income lines and the deduction that keeps
                  advance money from being counted twice, so the total can be checked by eye. */}
              <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 md:p-5">
                <h3 className="font-bold text-gray-700 text-sm mb-3">{t('rp_income_made_up')}</h3>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-3 text-sm">
                  <Term label={t('rp_rent_collected')} value={totals.rent_collected} />
                  <Op>+</Op>
                  <Term label={t('rp_advance_received')} value={totals.advance_received} />
                  <Op>−</Op>
                  <Term label={t('rp_advance_applied')} value={totals.advance_applied} muted />
                  <Op>=</Op>
                  <Term label={t('rp_total_income')} value={totals.total_income} strong />
                </div>
                {totals.advance_applied > 0 && (
                  <p className="mt-3 text-xs text-gray-500 leading-relaxed border-t border-gray-100 pt-3">
                    {t('rp_advance_explain', { applied: fmt(totals.advance_applied), cash: fmt(totals.rent_cash) })}
                  </p>
                )}
              </div>

              <Section title={t('rp_monthly_breakdown')}>
                <Table columns={monthColumns} data={rows} hoverable className="mt-0" />
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 px-4 py-3 bg-gray-50 border-t border-gray-200 text-sm">
                  <Total label={t('rp_rent')} value={totals.rent_collected} />
                  <Total label={t('rp_income')} value={totals.total_income} />
                  <Total label={t('rp_expenses')} value={totals.expenses} tone="text-red-600" />
                  <Total label={t('rp_net_profit')} value={totals.net_profit} tone={totals.net_profit < 0 ? 'text-red-600' : 'text-green-600'} />
                </div>
              </Section>

              {byHouse.length > 1 && (
                <Section title={t('rp_by_property', { count: byHouse.length })}>
                  <Table columns={houseColumns} data={byHouse} rowKey="house_id" hoverable className="mt-0" />
                </Section>
              )}

              {categories.length > 0 && (
                <Section title={t('rp_expenses_by_category')}>
                  <div className="p-4 space-y-2">
                    {categories.map((c) => {
                      const pct = totals.expenses > 0 ? (c.total / totals.expenses) * 100 : 0;
                      return (
                        <div key={c.category} className="flex items-center gap-3">
                          <span className="w-28 shrink-0 text-sm capitalize text-gray-700">{t(c.category, { defaultValue: c.category })}</span>
                          <div className="flex-1 h-2.5 bg-gray-100 rounded-full overflow-hidden">
                            <div className="h-full rounded-full" style={{ width: `${Math.max(pct, 1.5)}%`, backgroundColor: BRAND_HEX }} />
                          </div>
                          <span className="w-14 shrink-0 text-right text-xs text-gray-400 tabular-nums">{pct.toFixed(0)}%</span>
                          <span className="w-28 shrink-0 text-right text-sm font-medium tabular-nums">৳{fmt(c.total)}</span>
                        </div>
                      );
                    })}
                  </div>
                </Section>
              )}

              <button type="button" onClick={() => setTab('ledger')} className="w-full flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-orange-200 bg-orange-50/40 py-4 text-sm font-semibold text-orange-700 hover:bg-orange-50">
                <Table2 size={16} /> {t('rp_see_ledger')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

const Section = ({ title, children }) => (
  <div className="bg-white rounded-xl border border-gray-100 shadow-sm overflow-hidden">
    <div className="px-4 md:px-5 py-3 border-b border-gray-100">
      <h3 className="font-bold text-gray-700 text-sm">{title}</h3>
    </div>
    {children}
  </div>
);

const TONES = {
  neutral: 'text-gray-900',
  expense: 'text-red-500',
  profit: 'text-green-600',
  warn: 'text-amber-600',
  muted: 'text-gray-400',
};

const StatCard = ({ label, value, icon: Icon, tone = 'neutral', sub }) => (
  <div className="bg-white p-3 lg:p-4 rounded-xl border border-gray-100 shadow-sm">
    <div className="flex items-start justify-between gap-2">
      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">{label}</p>
      {Icon && <Icon size={15} className={TONES[tone]} />}
    </div>
    <p className={`text-lg lg:text-2xl font-bold mt-1 tabular-nums ${TONES[tone]}`}>৳{fmt(value)}</p>
    {sub && <p className="text-[11px] text-gray-400 mt-0.5">{sub}</p>}
  </div>
);

const Term = ({ label, value, strong, muted }) => (
  <div className={`px-3 py-2 rounded-lg ${strong ? 'bg-orange-50 border border-orange-200' : 'bg-gray-50'}`}>
    <p className="text-[10px] uppercase tracking-wide text-gray-400 font-semibold">{label}</p>
    <p className={`tabular-nums ${strong ? 'font-bold text-gray-900' : muted ? 'text-gray-500' : 'text-gray-800'}`}>
      ৳{fmt(value)}
    </p>
  </div>
);

const Op = ({ children }) => <span className="text-gray-400 font-semibold px-0.5">{children}</span>;

const Total = ({ label, value, tone = 'text-gray-900' }) => (
  <div>
    <p className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">{label}</p>
    <p className={`font-bold tabular-nums ${tone}`}>৳{fmt(value)}</p>
  </div>
);

export default ReportGenPage;
