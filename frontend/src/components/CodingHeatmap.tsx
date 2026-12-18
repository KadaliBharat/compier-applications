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
  if (count <= 0) return "bg-muted/85 border-border/70";
  if (count <= 2) return "bg-success/35 border-success/40";
  if (count <= 5) return "bg-success/55 border-success/55";
  if (count <= 10) return "bg-success/80 border-success/75";
  return "bg-success border-success shadow-emerald-glow";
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

    const first = days[0]!;
    const [fy = 1970, fm = 1, fd = 1] = first.date.split("-").map(Number);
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
      const [y = 1970, m = 1, d = 1] = firstReal.date.split("-").map(Number);
      if (m !== prevMonth) {
        const dt = new Date(Date.UTC(y, m - 1, d));
        const lbl = dt.toLocaleDateString("en-US", { timeZone: "UTC", month: "short" });
        // Avoid overlapping label if right on the very last narrow column
        if (monthLabels.length === 0 || colIdx - monthLabels[monthLabels.length - 1]!.col >= 2) {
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
            <BarChart3 className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Coding Activity</h2>
            <span className="rounded-md bg-card/[0.05] px-2 py-0.5 text-[10px] text-muted-foreground">
              {activity.date_range_label}
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Tracks your Python and Java code executions ({activity.timezone})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/10 bg-card/[0.03] p-1 text-xs">
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={loading}
              onClick={() => onChangePeriod(opt.id)}
              className={`px-2.5 py-1 rounded-lg font-medium transition ${
                activity.period === opt.id
                  ? "bg-gradient-to-r from-primary to-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4 Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border/[0.07] bg-card/[0.02] p-3">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Total Code Runs</span>
            <Zap className="h-3.5 w-3.5 text-info" />
          </div>
          <div className="text-xl font-bold text-foreground mt-1 tabular-nums">{activity.total_runs}</div>
          <div className="text-[10px] text-muted-foreground">
            {activity.period === "all" ? "All recorded runs" : `${activity.all_time_runs} all-time`}
          </div>
        </div>

        <div className="rounded-xl border border-border/[0.07] bg-card/[0.02] p-3">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Active Coding Days</span>
            <Calendar className="h-3.5 w-3.5 text-primary" />
          </div>
          <div className="text-xl font-bold text-foreground mt-1 tabular-nums">
            {activity.active_days_in_period}
          </div>
          <div className="text-[10px] text-muted-foreground">{activity.total_active_days} days total</div>
        </div>

        <div className="rounded-xl border border-border/[0.07] bg-card/[0.02] p-3">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Current Streak</span>
            <Flame className="h-3.5 w-3.5 text-warning" />
          </div>
          <div className="text-xl font-bold text-warning mt-1 tabular-nums">
            {activity.current_streak} {activity.current_streak === 1 ? "day" : "days"}
          </div>
          <div className="text-[10px] text-muted-foreground">Consecutive active days</div>
        </div>

        <div className="rounded-xl border border-border/[0.07] bg-card/[0.02] p-3">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>Longest Streak</span>
            <Trophy className="h-3.5 w-3.5 text-success" />
          </div>
          <div className="text-xl font-bold text-success mt-1 tabular-nums">
            {activity.longest_streak} {activity.longest_streak === 1 ? "day" : "days"}
          </div>
          <div className="text-[10px] text-muted-foreground">Best coding streak</div>
        </div>
      </div>

      {/* Period Bar Chart */}
      <div>
        <div className="h-28 flex items-end justify-between gap-1 sm:gap-1.5 pt-3">
          {activity.buckets.map((b) => {
            const pct = b.count === 0 ? 6 : Math.max(14, Math.round((b.count / maxBucket) * 100));
            return (
              <div key={b.key} className="flex-1 min-w-0 flex flex-col items-center gap-1 h-full justify-end">
                <span className="text-[9px] text-muted-foreground tabular-nums h-3">
                  {b.count > 0 ? b.count : ""}
                </span>
                <div className="w-full max-w-[30px] flex-1 flex items-end">
                  <div
                    style={{ height: `${pct}%` }}
                    title={`${b.key}: ${b.count} runs (Python ${b.python_count}, Java ${b.java_count})`}
                    className={`w-full rounded-t-md transition-all duration-300 ${
                      b.count > 0
                        ? "bg-gradient-to-t from-primary to-info shadow-glow"
                        : "bg-muted/70"
                    }`}
                  />
                </div>
                <span className="text-[9px] text-muted-foreground truncate max-w-full">{b.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* LeetCode-Style 365-Day Contribution Calendar */}
      <div className="pt-3 border-t border-border/[0.07] space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <span className="font-medium text-foreground">{activeTooltipText}</span>
          <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
            <span>Less</span>
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-muted/85 border-border/70" title="0 runs" />
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-success/35 border-success/40" title="1–2 runs" />
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-success/55 border-success/55" title="3–5 runs" />
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-success/80 border-success/75" title="6–10 runs" />
            <span className="h-2.5 w-2.5 rounded-[2px] border bg-success border-success" title="> 10 runs" />
            <span>More</span>
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="inline-block min-w-full">
            {/* Month Labels Row */}
            <div className="flex items-center pl-7 mb-1 text-[10px] text-muted-foreground relative h-4">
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
              <div className="grid grid-rows-7 gap-[3px] text-[9px] text-muted-foreground w-5 shrink-0 py-[1px]">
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
                          className={`h-[11px] w-[11px] rounded-[2px] border transition hover:ring-1 hover:ring-border/60 ${levelClass(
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
