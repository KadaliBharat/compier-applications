import React, { useMemo, useState } from "react";
import { BarChart3, Calendar, Flame, Trophy, Zap } from "lucide-react";
import { CodingActivitySummary, CodingPeriod } from "../types";
import { SurfaceCard } from "./ui/Primitives";

interface CodingHeatmapProps {
  activity: CodingActivitySummary;
  onChangePeriod: (period: CodingPeriod) => void;
  loading?: boolean;
}

const PERIOD_OPTIONS: { id: CodingPeriod; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Weekly" },
  { id: "30d", label: "Monthly" },
  { id: "1y", label: "Yearly" },
  { id: "all", label: "All Time" },
];

function levelClass(count: number): string {
  if (count <= 0) return "bg-white/[0.05] border-white/[0.04]";
  if (count <= 2) return "bg-emerald-950/90 border-emerald-700/40";
  if (count <= 5) return "bg-emerald-700/80 border-emerald-500/40";
  if (count <= 10) return "bg-emerald-500 border-emerald-400/50";
  return "bg-emerald-300 border-emerald-200/80 shadow-[0_0_8px_rgba(110,231,183,0.45)]";
}

function formatLongDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export const CodingHeatmap: React.FC<CodingHeatmapProps> = ({
  activity,
  onChangePeriod,
  loading = false,
}) => {
  const [selectedDay, setSelectedDay] = useState<{ date: string; count: number } | null>(null);

  const maxBucket = useMemo(
    () => Math.max(1, ...activity.buckets.map((b) => b.count)),
    [activity.buckets]
  );

  // Build Sunday..Saturday columns for the 53-week LeetCode contribution grid
  const calendarGrid = useMemo(() => {
    const days = activity.heatmap_days;
    if (!days || days.length === 0) return { weeks: [] as Array<Array<{ date: string; count: number } | null>>, monthLabels: [] as { col: number; label: string }[] };

    const first = days[0];
    const [fy, fm, fd] = first.date.split("-").map(Number);
    const startDow = new Date(Date.UTC(fy, fm - 1, fd)).getUTCDay(); // 0=Sun..6=Sat

    const cells: Array<{ date: string; count: number } | null> = [];
    for (let p = 0; p < startDow; p++) cells.push(null);
    for (const d of days) cells.push(d);
    while (cells.length % 7 !== 0) cells.push(null);

    const weeks: Array<Array<{ date: string; count: number } | null>> = [];
    for (let i = 0; i < cells.length; i += 7) {
      weeks.push(cells.slice(i, i + 7));
    }

    const monthLabels: { col: number; label: string }[] = [];
    let prevMonth = -1;
    weeks.forEach((wk, colIdx) => {
      const firstReal = wk.find((c) => c !== null);
      if (!firstReal) return;
      const [y, m, d] = firstReal.date.split("-").map(Number);
      if (m !== prevMonth) {
        const dt = new Date(Date.UTC(y, m - 1, d));
        const lbl = dt.toLocaleDateString("en-US", { timeZone: "UTC", month: "short" });
        // Avoid overlapping label if right on the very last narrow column
        if (monthLabels.length === 0 || colIdx - monthLabels[monthLabels.length - 1].col >= 2) {
          monthLabels.push({ col: colIdx, label: lbl });
        }
        prevMonth = m;
      }
    });

    return { weeks, monthLabels };
  }, [activity.heatmap_days]);

  const activeTooltipText = selectedDay
    ? `${formatLongDate(selectedDay.date)} — ${selectedDay.count} code ${selectedDay.count === 1 ? "run" : "runs"}`
    : "Hover or click a day square to inspect daily runs";

  return (
    <SurfaceCard className="p-5 space-y-5">
      {/* Header & Period Switcher */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white">Coding Activity</h2>
            <span className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[10px] text-slate-400">
              {activity.date_range_label}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Tracks your Python and Java code executions ({activity.timezone})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1 text-xs">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={loading}
              onClick={() => onChangePeriod(opt.id)}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                activity.period === opt.id
                  ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4 Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Total Code Runs</span>
            <Zap className="h-3.5 w-3.5 text-cyan-400" />
          </div>
          <div className="text-xl font-bold text-white mt-1 tabular-nums">{activity.total_runs}</div>
          <div className="text-[10px] text-slate-500">
            {activity.period === "all" ? "All recorded runs" : `${activity.all_time_runs} all-time`}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Active Coding Days</span>
            <Calendar className="h-3.5 w-3.5 text-indigo-400" />
          </div>
          <div className="text-xl font-bold text-white mt-1 tabular-nums">
            {activity.active_days_in_period}
          </div>
          <div className="text-[10px] text-slate-500">{activity.total_active_days} days total</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Current Streak</span>
            <Flame className="h-3.5 w-3.5 text-amber-400" />
          </div>
          <div className="text-xl font-bold text-amber-300 mt-1 tabular-nums">
            {activity.current_streak} {activity.current_streak === 1 ? "day" : "days"}
          </div>
          <div className="text-[10px] text-slate-500">Consecutive active days</div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Longest Streak</span>
            <Trophy className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="text-xl font-bold text-emerald-300 mt-1 tabular-nums">
            {activity.longest_streak} {activity.longest_streak === 1 ? "day" : "days"}
          </div>
          <div className="text-[10px] text-slate-500">Best coding streak</div>
        </div>
      </div>

      {/* Period Bar Chart */}
      <div>
        <div className="h-28 flex items-end justify-between gap-1 sm:gap-1.5 pt-3">
          {activity.buckets.map((b) => {
            const pct = b.count === 0 ? 6 : Math.max(14, Math.round((b.count / maxBucket) * 100));
            return (
              <div key={b.key} className="flex-1 min-w-0 flex flex-col items-center gap-1 h-full justify-end">
                <span className="text-[9px] text-slate-400 tabular-nums h-3">
                  {b.count > 0 ? b.count : ""}
                </span>
                <div className="w-full max-w-[30px] flex-1 flex items-end">
                  <div
                    style={{ height: `${pct}%` }}
                    title={`${b.key}: ${b.count} runs (Python ${b.python_count}, Java ${b.java_count})`}
                    className={`w-full rounded-t-md transition-all duration-300 ${
                      b.count > 0
                        ? "bg-gradient-to-t from-indigo-600 to-cyan-400 shadow-glow"
                        : "bg-white/[0.06]"
                    }`}
                  />
                </div>
                <span className="text-[9px] text-slate-500 truncate max-w-full">{b.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* LeetCode-Style 365-Day Contribution Calendar */}
      <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <span className="font-medium text-slate-200">{activeTooltipText}</span>
          <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
            <span>Less</span>
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-white/[0.05] border-white/[0.04]" title="0 runs" />
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-emerald-950/90 border-emerald-700/40" title="1–2 runs" />
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-emerald-700/80 border-emerald-500/40" title="3–5 runs" />
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-emerald-500 border-emerald-400/50" title="6–10 runs" />
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-emerald-300 border-emerald-200/80" title="> 10 runs" />
            <span>More</span>
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="inline-block min-w-full">
            {/* Month Labels Row */}
            <div className="flex items-center pl-7 mb-1 text-[10px] text-slate-400 relative h-4">
              {calendarGrid.monthLabels.map((m) => (
                <span
                  key={`${m.col}-${m.label}`}
                  style={{ left: `${28 + m.col * 14}px` }}
                  className="absolute whitespace-nowrap"
                >
                  {m.label}
                </span>
              ))}
            </div>

            <div className="flex items-start gap-1.5">
              {/* Weekday Labels */}
              <div className="grid grid-rows-7 gap-[3px] text-[9px] text-slate-500 w-5 shrink-0 py-[1px]">
                <span className="h-[11px] leading-[11px]" />
                <span className="h-[11px] leading-[11px]">Mon</span>
                <span className="h-[11px] leading-[11px]" />
                <span className="h-[11px] leading-[11px]">Wed</span>
                <span className="h-[11px] leading-[11px]" />
                <span className="h-[11px] leading-[11px]">Fri</span>
                <span className="h-[11px] leading-[11px]" />
              </div>

              {/* Week Columns */}
              <div className="flex gap-[3px]">
                {calendarGrid.weeks.map((week, wIdx) => (
                  <div key={wIdx} className="grid grid-rows-7 gap-[3px]">
                    {week.map((cell, dIdx) =>
                      cell ? (
                        <button
                          key={cell.date}
                          type="button"
                          onMouseEnter={() => setSelectedDay(cell)}
                          onClick={() => setSelectedDay(cell)}
                          title={`${formatLongDate(cell.date)} — ${cell.count} code ${cell.count === 1 ? "run" : "runs"}`}
                          aria-label={`${formatLongDate(cell.date)} — ${cell.count} code ${cell.count === 1 ? "run" : "runs"}`}
                          className={`h-[11px] w-[11px] rounded-[2px] border transition hover:ring-1 hover:ring-white/60 ${levelClass(
                            cell.count
                          )}`}
                        />
                      ) : (
                        <span key={`empty-${wIdx}-${dIdx}`} className="h-[11px] w-[11px]" />
                      )
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </SurfaceCard>
  );
};
