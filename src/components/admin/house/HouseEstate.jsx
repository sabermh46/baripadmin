import React, { Suspense, lazy, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ChevronLeft, ChevronRight, MapPin, Pencil, Plus, RefreshCw } from 'lucide-react';
import { useGetHouseDetailsQuery } from '../../../store/api/houseApi';
import { useAuth } from '../../../hooks';
import HouseEditModal from './HouseEditModal';

// Its own chunk: only an owner's houses page downloads the buildings.
const HouseBuilding3D = lazy(() => import('./HouseBuilding3D'));

/**
 * The house owner's houses page: their estate. Every house is drawn as its building, side by
 * side, with its name on a signboard on the roof; every window is a flat and can be tapped.
 * Nothing is behind a tab, so the whole estate reads at a glance: lit windows are let, dark
 * ones vacant, a dot is rent owed.
 *
 * Above them one summary bar (houses, flats, occupancy, vacant) from the list response, so it
 * shows at once. Each building then loads its own flats (the house details request), one
 * request per house on the page.
 */

const LotSkeleton = () => (
  <div className="rounded-3xl border border-gray-200 bg-white p-4 sm:p-5">
    <div className="h-5 w-40 rounded bg-gray-100 animate-pulse" />
    <div className="mt-2 h-3 w-56 rounded bg-gray-100 animate-pulse" />
    <div className="mt-4 h-80 rounded-2xl bg-linear-to-b from-sky-50 to-stone-100 animate-pulse" />
  </div>
);

const IconLink = ({ icon: Icon, label, onClick }) => (
  <button type="button" onClick={onClick} aria-label={label} title={label}
    className="rounded-lg border border-gray-200 bg-white p-1.5 text-gray-500 transition-colors hover:border-primary-200 hover:text-primary-600">
    <Icon className="h-4 w-4" />
  </button>
);

// Full width, so the edit button sits at the card's right edge and the building's counts
// wrap onto their own line below.
const LotHeading = ({ house, navigate, t, onEdit }) => (
  <div className="flex w-full items-start justify-between gap-3">
    <div className="min-w-0">
      <button type="button" onClick={() => navigate(`/houses/${house.id}`)}
        className="block max-w-full truncate text-left text-lg font-bold text-gray-900 hover:text-primary-600">
        {house.name}
      </button>
      {house.address && (
        <p className="mt-0.5 flex items-start gap-1 text-xs text-gray-500">
          <MapPin className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="line-clamp-1">{house.address}</span>
        </p>
      )}
    </div>
    {onEdit && <IconLink icon={Pencil} label={t('edit')} onClick={() => onEdit(house.id)} />}
  </div>
);

/** A house with no flats yet: an empty plot with its name board, and the way to start. */
const EmptyPlot = ({ house, navigate, t, onEdit }) => (
  <div className="rounded-3xl border border-gray-200 bg-white p-4 sm:p-5">
    <LotHeading house={house} navigate={navigate} t={t} onEdit={onEdit} />
    <div className="relative mt-3 flex h-72 flex-col items-center justify-end overflow-hidden rounded-2xl bg-linear-to-b from-[#e6effa] via-[#f3f6fa] to-[#f7f4ee] pb-6">
      {/* The plot: a sign on two posts over bare ground. */}
      <div className="relative mb-2 flex flex-col items-center">
        <div className="max-w-[16rem] truncate rounded-md border-t-[3px] border-primary-500 bg-linear-to-b from-[#0f6870] to-[#0a4b52] px-4 py-2 text-sm font-bold text-white shadow-lg">
          {house.name}
        </div>
        <div className="flex w-32 justify-between px-5"><span className="h-10 w-1 bg-gray-500" /><span className="h-10 w-1 bg-gray-500" /></div>
      </div>
      <div className="absolute bottom-0 h-16 w-[85%] rounded-[50%] bg-[#e3dccd]" aria-hidden />
      <div className="relative text-center">
        <p className="text-sm font-medium text-gray-700">{t('estate_no_flats_title')}</p>
        <button type="button" onClick={() => navigate(`/houses/${house.id}`)}
          className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-primary-600">
          <Plus className="h-4 w-4" aria-hidden /> {t('add_flat')}
        </button>
      </div>
    </div>
  </div>
);

const HouseLot = ({ house, onEdit }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { hasPermission, user } = useAuth();
  const hasFlats = (house?.stats?.flats ?? 0) > 0;
  const { data, isLoading } = useGetHouseDetailsQuery(house.id, { skip: !hasFlats });
  const full = data?.data;

  const canEdit = hasPermission('houses.edit') || (house.owner?.id === user?.id && hasPermission('houses.edit.own'));

  const edit = canEdit ? onEdit : null;

  if (!hasFlats) return <EmptyPlot house={house} navigate={navigate} t={t} onEdit={edit} />;
  if (isLoading || !full) return <LotSkeleton />;

  return (
    <div className="rounded-3xl border border-gray-200 bg-white p-4 sm:p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-shadow hover:shadow-lg hover:shadow-slate-900/5">
      <Suspense fallback={<div className="h-80 rounded-2xl bg-slate-100 animate-pulse" />}>
        <HouseBuilding3D
          house={full}
          canCustomize={canEdit}
          embedded
          maxStageHeight={440}
          heading={<LotHeading house={house} navigate={navigate} t={t} onEdit={edit} />}
        />
      </Suspense>
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={() => navigate(`/houses/${house.id}`)}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-600 hover:text-primary-700">
          {t('b3d_open_house')} <ArrowRight className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
};

const AddHouseLot = ({ onClick, t }) => (
  <button type="button" onClick={onClick}
    className="group flex min-h-72 flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-gray-300 bg-white/50 p-6 text-center transition-colors hover:border-primary-300 hover:bg-primary-50/40">
    <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-100/70 text-primary-600 transition-transform group-hover:scale-105">
      <Plus className="h-7 w-7" aria-hidden />
    </span>
    <span className="text-base font-semibold text-gray-800">{t('add_house')}</span>
    <span className="max-w-[16rem] text-xs text-gray-500">{t('estate_add_house_hint')}</span>
  </button>
);

const Summary = ({ houses, totals, t }) => {
  const flats = totals?.flats ?? houses.reduce((n, h) => n + (h.stats?.flats ?? 0), 0);
  const vacant = houses.reduce((n, h) => n + (h.stats?.vacantFlats ?? 0), 0);
  const occupied = Math.max(0, flats - vacant);
  const rate = flats ? Math.round((occupied / flats) * 100) : 0;
  const cell = 'flex flex-col justify-center px-4 py-3 sm:px-5';
  return (
    <div className="grid grid-cols-2 divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white sm:grid-cols-4 sm:divide-x max-sm:[&>*:nth-child(-n+2)]:border-b max-sm:[&>*:nth-child(odd)]:border-r max-sm:[&>*]:border-gray-100">
      <div className={cell}>
        <span className="text-xs text-gray-500">{t('total_properties')}</span>
        <span className="text-2xl font-bold text-gray-900 tabular-nums">{totals?.total ?? houses.length}</span>
      </div>
      <div className={cell}>
        <span className="text-xs text-gray-500">{t('total_flats')}</span>
        <span className="text-2xl font-bold text-gray-900 tabular-nums">{flats}</span>
      </div>
      <div className={cell}>
        <span className="flex items-baseline justify-between gap-2 text-xs text-gray-500">
          {t('occupancy')} <span className="text-gray-700 tabular-nums">{occupied}/{flats}</span>
        </span>
        <span className="text-2xl font-bold text-gray-900 tabular-nums">{rate}%</span>
        <span className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-100">
          <span className="block h-full rounded-full bg-linear-to-r from-amber-300 to-amber-500" style={{ width: `${rate}%` }} />
        </span>
      </div>
      <div className={cell}>
        <span className="text-xs text-gray-500">{t('vacant')}</span>
        <span className={`text-2xl font-bold tabular-nums ${vacant ? 'text-slate-700' : 'text-gray-900'}`}>{vacant}</span>
      </div>
    </div>
  );
};

const HouseEstate = ({ houses, totals, loading, isFetching, onRefresh, canCreate, pagination, page, onPage }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pages = pagination?.pages ?? 1;
  const [editingId, setEditingId] = useState(null);

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">{t('estate_title')}</h1>
          <p className="mt-1 text-sm text-gray-500">{t('estate_subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onRefresh} aria-label={t('refresh')} title={t('refresh')}
            className="rounded-xl border border-gray-200 bg-white p-2.5 text-gray-500 transition-colors hover:text-primary-600">
            <RefreshCw className={`h-5 w-5 ${isFetching ? 'animate-spin' : ''}`} />
          </button>
          {canCreate && (
            <button type="button" onClick={() => navigate('/houses/create')}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 font-semibold text-white shadow-lg shadow-primary/20 transition-colors hover:bg-primary-600">
              <Plus className="h-5 w-5" aria-hidden /> {t('add_house')}
            </button>
          )}
        </div>
      </div>

      {!loading && houses.length > 0 && <Summary houses={houses} totals={totals} t={t} />}

      <div className={`grid items-start gap-5 ${houses.length > 1 || canCreate ? 'lg:grid-cols-2' : ''}`}>
        {loading
          ? [0, 1].map((i) => <LotSkeleton key={i} />)
          : houses.map((house) => <HouseLot key={house.id} house={house} onEdit={setEditingId} />)}
        {!loading && canCreate && <AddHouseLot onClick={() => navigate('/houses/create')} t={t} />}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t('previous')}
            className="rounded-lg border border-gray-200 bg-white p-2 text-gray-600 disabled:opacity-40">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-sm tabular-nums text-gray-600">{page} / {pages}</span>
          <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t('next')}
            className="rounded-lg border border-gray-200 bg-white p-2 text-gray-600 disabled:opacity-40">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

      <HouseEditModal houseId={editingId} onClose={() => setEditingId(null)} />
    </div>
  );
};

export default HouseEstate;
