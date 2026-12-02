import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Table2, Loader2, Sparkles, Clock, CheckCircle2, AlertTriangle, RefreshCw, History, Layers,
} from 'lucide-react';
import {
  useCreateLedgerRunMutation,
  useGetReportRunQuery,
  useGetReportRunDataQuery,
  useListReportRunsQuery,
} from '../../../store/api/reportApi';
import LedgerMatrix from './LedgerMatrix';
import { monthLabel, taka } from './ledgerUtils';

const POLL_MS = 3000;
const STORE_KEY = 'reports.ledger.activeRun';

const timeAgo = (iso, lang) => {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  const rtf = new Intl.RelativeTimeFormat(lang?.startsWith('bn') ? 'bn-BD-u-nu-latn' : 'en', { numeric: 'auto' });
  if (s < 60) return rtf.format(-s, 'second');
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  return rtf.format(-Math.round(s / 86400), 'day');
};

const errText = (e) => String(e?.data?.message || e?.message || '').split('||')[0];

const readStored = () => {
  try { return sessionStorage.getItem(STORE_KEY) || null; } catch { return null; }
};
const writeStored = (id) => {
  try {
    if (id) sessionStorage.setItem(STORE_KEY, id);
    else sessionStorage.removeItem(STORE_KEY);
  } catch { /* storage may be blocked; the run is still listed under recent ledgers */ }
};

/**
 * The rent ledger tab. Nothing heavy happens on page load: the ledger is built only when
 * asked for, on the server's background queue, while this panel shows where it is. A ledger
 * someone already built from the same data comes back at once.
 *
 * `scope` is what the page's filters say: { houseId, ownerId, startMonth, endMonth, label }.
 */
const LedgerPanel = ({ scope }) => {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;

  const [runId, setRunId] = useState(readStored);
  const [createRun, { isLoading: creating, error: createError, reset: resetCreate }] = useCreateLedgerRunMutation();
  const { data: recent = [], refetch: refetchRecent } = useListReportRunsQuery();

  const runQuery = useGetReportRunQuery(runId, { skip: !runId });
  // A run that no longer exists (expired, or someone else's id left in storage) is ignored.
  const lost = runQuery.error?.status === 404;
  const run = lost ? undefined : runQuery.data;
  const pending = run && (run.status === 'queued' || run.status === 'running');

  // Poll only while the ledger is being built, and stop the moment it is not.
  const { refetch: refetchRun } = runQuery;
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(() => refetchRun(), POLL_MS);
    return () => clearInterval(timer);
  }, [pending, refetchRun]);

  useEffect(() => {
    if (run && !pending) refetchRecent();
  }, [run?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (lost) writeStored(null);
  }, [lost]);

  const ready = run?.status === 'ready';
  const dataQuery = useGetReportRunDataQuery(runId, { skip: !ready });
  const ledger = dataQuery.data;

  const months = useMemo(() => {
    const [sy, sm] = scope.startMonth.split('-').map(Number);
    const [ey, em] = scope.endMonth.split('-').map(Number);
    return Math.abs((ey - sy) * 12 + (em - sm)) + 1;
  }, [scope.startMonth, scope.endMonth]);
  const tooLong = months > 36;

  const open = (id) => {
    resetCreate();
    writeStored(id);
    setRunId(id);
  };

  const generate = async () => {
    try {
      const res = await createRun({
        houseId: scope.houseId || undefined,
        ownerId: !scope.houseId && scope.ownerId ? scope.ownerId : undefined,
        startMonth: scope.startMonth,
        endMonth: scope.endMonth,
      }).unwrap();
      open(res.data.id);
    } catch { /* shown from createError */ }
  };

  // Does the open ledger answer the question the filters are asking right now?
  const matchesFilters = run
    && run.start_month === (scope.startMonth < scope.endMonth ? scope.startMonth : scope.endMonth)
    && run.end_month === (scope.startMonth < scope.endMonth ? scope.endMonth : scope.startMonth)
    && String(run.house_id ?? '') === String(scope.houseId || '')
    && (scope.houseId || String(run.owner_id ?? '') === String(scope.ownerId || ''));

  const periodText = (r) => `${monthLabel(r.start_month, lang, { month: 'short', year: 'numeric' })} – ${monthLabel(r.end_month, lang, { month: 'short', year: 'numeric' })}`;

  return (
    <div className="space-y-4">
      {/* Generate */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 md:p-5 flex flex-col md:flex-row md:items-center gap-4">
        <div className="w-11 h-11 rounded-xl bg-orange-50 text-orange-500 flex items-center justify-center shrink-0">
          <Table2 size={22} />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="font-bold text-gray-800">{t('lg_title')}</h3>
          <p className="text-sm text-gray-500 mt-0.5">
            {t('lg_generate_desc', { scope: scope.label, months })}
          </p>
          {tooLong && (
            <p className="text-xs text-amber-700 mt-1 flex items-center gap-1"><AlertTriangle size={12} /> {t('lg_too_long')}</p>
          )}
        </div>
        <button
          type="button"
          onClick={generate}
          disabled={creating || tooLong || (pending && matchesFilters)}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-primary text-white font-semibold text-sm shadow-sm hover:opacity-90 disabled:opacity-50 shrink-0"
        >
          {creating ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
          {ready && matchesFilters ? t('lg_regenerate') : t('lg_generate')}
        </button>
      </div>

      {createError && (
        <Notice tone="red" icon={AlertTriangle}>{errText(createError) || t('lg_error_generic')}</Notice>
      )}

      {/* In progress */}
      {pending && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
          <div className="flex items-start gap-3">
            {run.status === 'queued'
              ? <Clock size={20} className="text-sky-500 shrink-0 mt-0.5" />
              : <Loader2 size={20} className="text-orange-500 animate-spin shrink-0 mt-0.5" />}
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-gray-800">
                {run.status === 'queued' ? t('lg_queued') : t('lg_running', { progress: run.progress })}
              </p>
              <p className="text-sm text-gray-500 mt-0.5">
                {run.status === 'queued' ? t('lg_queued_hint') : t('lg_running_hint')}
              </p>
              <div className="mt-3 h-2 bg-gray-100 rounded-full overflow-hidden" role="progressbar" aria-valuenow={run.progress} aria-valuemin={0} aria-valuemax={100}>
                <div
                  className={`h-full rounded-full transition-all duration-700 ${run.status === 'queued' ? 'bg-sky-300 w-1/12 animate-pulse' : 'bg-orange-500'}`}
                  style={run.status === 'running' ? { width: `${Math.max(4, run.progress)}%` } : undefined}
                />
              </div>
              <p className="text-xs text-gray-400 mt-2">{periodText(run)} · {t('lg_houses_count', { count: run.house_count })}</p>
            </div>
          </div>
        </div>
      )}

      {run?.status === 'failed' && (
        <Notice tone="red" icon={AlertTriangle}>
          {t('lg_failed')} {run.error ? `(${run.error})` : ''}
        </Notice>
      )}

      {/* Ready */}
      {ready && run.is_current === false && (
        <Notice tone="amber" icon={RefreshCw}>
          <span>{t('lg_stale')}</span>
          <button type="button" onClick={generate} className="ml-2 underline font-semibold">{t('lg_regenerate')}</button>
        </Notice>
      )}
      {ready && !matchesFilters && (
        <Notice tone="sky" icon={Layers}>{t('lg_other_scope', { period: periodText(run) })}</Notice>
      )}

      {ready && dataQuery.isFetching && !ledger && (
        <div className="h-64 bg-gray-100 rounded-xl animate-pulse" />
      )}
      {ready && dataQuery.error && (
        <Notice tone="red" icon={AlertTriangle}>{errText(dataQuery.error) || t('lg_error_generic')}</Notice>
      )}

      {ready && ledger && (
        <>
          <Summary ledger={ledger} t={t} run={run} />
          {ledger.rows.length === 0
            ? <div className="bg-white rounded-xl border border-gray-100 p-10 text-center text-sm text-gray-500">{t('lg_empty')}</div>
            : (
              <LedgerMatrix
                ledger={ledger}
                onExportName={`Rent_Ledger_${ledger.period.start_month}_${ledger.period.end_month}`}
                // The names on the PDF come from the filters only when this ledger is the one
                // they describe; an older ledger is named from its own houses.
                docMeta={matchesFilters
                  ? { ownerLabel: scope.ownerLabel, scopeLabel: scope.scopeLabel }
                  : { scopeLabel: ledger.houses.length <= 3 ? ledger.houses.map((h) => h.name).join(', ') : t('lg_houses_count', { count: ledger.houses.length }) }}
              />
            )}
        </>
      )}

      {/* Recent */}
      {recent.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-100 shadow-sm">
          <div className="px-4 py-2.5 border-b border-gray-100 flex items-center gap-2 text-sm font-bold text-gray-700">
            <History size={15} className="text-gray-400" /> {t('lg_recent')}
          </div>
          <ul className="divide-y divide-gray-50">
            {recent.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => open(r.id)}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-gray-50 ${r.id === runId ? 'bg-orange-50/60' : ''}`}
                >
                  <StatusIcon status={r.status} />
                  <span className="font-medium text-gray-800">{periodText(r)}</span>
                  <span className="text-gray-500 truncate">
                    · {t('lg_houses_count', { count: r.house_count })}
                    {r.meta?.flats != null && ` · ${t('lg_flats_count', { count: r.meta.flats })}`}
                  </span>
                  <span className="ml-auto text-xs text-gray-400 whitespace-nowrap">{timeAgo(r.finished_at || r.created_at, lang)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

const Summary = ({ ledger, t, run }) => {
  const tt = ledger.totals;
  const rate = tt.charged > 0 ? Math.round((tt.paid / tt.charged) * 100) : 0;
  const cards = [
    { label: t('lg_sum_billed'), value: `৳${taka(tt.charged)}`, sub: t('lg_bills_count', { count: tt.billed }) },
    { label: t('lg_sum_collected'), value: `৳${taka(tt.paid)}`, sub: t('lg_rate', { rate }), tone: 'text-emerald-700' },
    { label: t('lg_sum_due'), value: `৳${taka(tt.due)}`, sub: t('lg_overdue_bills', { count: tt.overdue }), tone: tt.due > 0 ? 'text-red-600' : 'text-gray-400' },
    { label: t('lg_sum_net'), value: `৳${taka(tt.net)}`, sub: t('lg_after_expenses', { amount: taka(tt.expenses) }), tone: tt.net < 0 ? 'text-red-600' : 'text-gray-900' },
  ];
  return (
    <div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map((c) => (
          <div key={c.label} className="bg-white p-3 lg:p-4 rounded-xl border border-gray-100 shadow-sm">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">{c.label}</p>
            <p className={`text-lg lg:text-2xl font-bold mt-1 tabular-nums ${c.tone || 'text-gray-900'}`}>{c.value}</p>
            <p className="text-[11px] text-gray-400 mt-0.5">{c.sub}</p>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-gray-400 mt-2 flex items-center gap-1.5">
        <CheckCircle2 size={12} className="text-emerald-500" />
        {t('lg_generated_meta', { flats: tt.flats, houses: tt.houses, months: ledger.months.length })}
        {run.is_current === true && ` · ${t('lg_up_to_date')}`}
      </p>
    </div>
  );
};

const StatusIcon = ({ status }) => {
  if (status === 'ready') return <CheckCircle2 size={15} className="text-emerald-500 shrink-0" />;
  if (status === 'failed') return <AlertTriangle size={15} className="text-red-500 shrink-0" />;
  if (status === 'running') return <Loader2 size={15} className="text-orange-500 animate-spin shrink-0" />;
  return <Clock size={15} className="text-sky-500 shrink-0" />;
};

const NOTICE = {
  red: 'bg-red-50 border-red-200 text-red-800',
  amber: 'bg-amber-50 border-amber-200 text-amber-800',
  sky: 'bg-sky-50 border-sky-200 text-sky-800',
};
const Notice = ({ tone, icon: Icon, children }) => (
  <div className={`rounded-lg border px-3 py-2.5 text-sm flex items-start gap-2 ${NOTICE[tone]}`}>
    <Icon size={15} className="shrink-0 mt-0.5" />
    <div>{children}</div>
  </div>
);

export default LedgerPanel;
