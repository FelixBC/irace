import React, { useMemo } from 'react';
import { subDays, format, startOfDay } from 'date-fns';
import { useTranslation } from 'react-i18next';
import { HeatmapCell } from '../../types';

/**
 * Per-activity detail is a transient cache the retention job clears after a week, so the
 * window is fixed rather than selectable. Offering 12-week / 6-month / 1-year ranges over
 * data that cannot exist would render mostly-empty grids that read as "this athlete did
 * nothing" instead of "we no longer hold that".
 */
const WINDOW_DAYS = 7;

function intensityClass(distance: number): string {
  if (distance <= 0) return 'bg-gray-100 dark:bg-gray-800';
  if (distance < 5) return 'bg-brand/25';
  if (distance < 15) return 'bg-brand/50';
  if (distance < 30) return 'bg-brand/75';
  return 'bg-brand';
}

interface ActivityHeatmapProps {
  cells?: HeatmapCell[];
}

const ActivityHeatmap: React.FC<ActivityHeatmapProps> = ({ cells = [] }) => {
  const { t } = useTranslation();

  const days = useMemo(() => {
    const today = startOfDay(new Date());
    const cellMap = new Map(cells.map((c) => [c.date, c]));
    return Array.from({ length: WINDOW_DAYS }, (_, i) => {
      const d = subDays(today, WINDOW_DAYS - 1 - i);
      const key = format(d, 'yyyy-MM-dd');
      const cell = cellMap.get(key);
      return {
        key,
        label: format(d, 'MMM d'),
        weekday: format(d, 'EEEEE'),
        distance: cell?.distance ?? 0,
        count: cell?.count ?? 0,
      };
    });
  }, [cells]);

  const tooltip = (cell: { label: string; distance: number; count: number }) => {
    if (cell.distance <= 0) return `${cell.label}: ${t('profile.heatmap.noActivity')}`;
    const label =
      cell.count === 1 ? t('profile.heatmap.activity_one') : t('profile.heatmap.activity_other');
    return t('profile.heatmap.tooltip', {
      date: cell.label,
      distance: cell.distance.toFixed(1),
      count: cell.count,
      label,
    });
  };

  return (
    <section aria-label={t('profile.heatmap.title')}>
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">
            {t('profile.heatmap.title')}
          </h2>
          <span className="text-xs text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded-full">
            {t('profile.heatmap.windowLabel', { days: WINDOW_DAYS })}
          </span>
        </div>

        <div className="flex gap-2 mb-3">
          {days.map((cell) => (
            <div key={cell.key} className="flex-1 flex flex-col items-center gap-1.5">
              <div
                title={tooltip(cell)}
                className={`w-full h-10 rounded-md ${intensityClass(cell.distance)} transition-colors cursor-default`}
              />
              <span className="text-[10px] text-gray-400 dark:text-gray-600">{cell.weekday}</span>
            </div>
          ))}
        </div>

        <p className="text-xs text-gray-400 dark:text-gray-500">{t('profile.heatmap.hint')}</p>

        <div className="flex items-center gap-1.5 mt-3 justify-end">
          <span className="text-[9px] text-gray-400 dark:text-gray-600">
            {t('profile.heatmap.less')}
          </span>
          {['bg-gray-100 dark:bg-gray-800', 'bg-brand/25', 'bg-brand/50', 'bg-brand/75', 'bg-brand'].map(
            (cls, i) => (
              <div key={i} className={`w-3 h-3 rounded-sm ${cls}`} />
            )
          )}
          <span className="text-[9px] text-gray-400 dark:text-gray-600">
            {t('profile.heatmap.more')}
          </span>
        </div>
      </div>
    </section>
  );
};

export default ActivityHeatmap;
