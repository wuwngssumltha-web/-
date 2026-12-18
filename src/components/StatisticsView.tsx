import React, { useEffect, useMemo, useState } from 'react';
import {
  Car,
  CloudFog,
  Download,
  Factory,
  Filter,
  RefreshCw,
  Save,
  Thermometer,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MONTHLY_CHALONG_DATA } from '../lib/chalong-stations.ts';
import {
  buildDynamicEntryForAnyDate,
  DEFAULT_RETRO_LOGS,
  formatThaiDateLabel,
  getTodayIsoString,
  RETRO_STORAGE_KEY,
  THAI_MONTHS_FULL,
  type AmbientTelemetry,
  type EnrichedChalongLocation,
  type RetroLogEntry,
} from '../lib/chalong-live.ts';
import { authFetch } from '../lib/firebase.ts';
import { formatThaiDateTime, getSourceTypeLabel } from '../lib/formatters.ts';
import type { MapLocation, MeasurementHistoryRecord, NavTab } from '../types.ts';

interface StatisticsViewProps {
  liveLocations: EnrichedChalongLocation[];
  ambient: AmbientTelemetry;
  onRefreshTelemetry?: () => Promise<void>;
  onNavigateTab?: (tab: NavTab) => void;
  onSelectLocationOnMap?: (locId: string) => void;
  onNotify?: (msg: string) => void;
}

function sanitizeRetroEntry(item: Partial<RetroLogEntry>, fallback?: RetroLogEntry): RetroLogEntry {
  const dk = String(item.dateKey || fallback?.dateKey || '2026-12-10');
  const base = fallback || buildDynamicEntryForAnyDate(dk);
  return {
    dateKey: dk,
    dayLabel: formatThaiDateLabel(dk),
    mode:
      item.mode === 'รถยนต์' || item.mode === 'รถจักรยานยนต์' || item.mode === 'เดินเท้า'
        ? item.mode
        : base.mode,
    dist: Number.isFinite(Number(item.dist)) ? Number(Number(item.dist).toFixed(1)) : base.dist,
    appMin: Number.isFinite(Number(item.appMin))
      ? Math.max(1, Math.round(Number(item.appMin)))
      : base.appMin,
    realMin: Number.isFinite(Number(item.realMin))
      ? Math.max(1, Math.round(Number(item.realMin)))
      : base.realMin,
    mainMin: Number.isFinite(Number(item.mainMin))
      ? Math.max(1, Math.round(Number(item.mainMin)))
      : base.mainMin,
    shortMin: Number.isFinite(Number(item.shortMin))
      ? Math.max(1, Math.round(Number(item.shortMin)))
      : base.shortMin,
    vehicles: Number.isFinite(Number(item.vehicles))
      ? Math.max(0, Math.round(Number(item.vehicles)))
      : base.vehicles,
    pm25: Number.isFinite(Number(item.pm25)) ? Number(Number(item.pm25).toFixed(1)) : base.pm25,
    temp: Number.isFinite(Number(item.temp)) ? Number(Number(item.temp).toFixed(1)) : base.temp,
    co: Number.isFinite(Number(item.co)) ? Number(Number(item.co).toFixed(1)) : base.co,
    no2: Number.isFinite(Number(item.no2)) ? Math.max(0, Math.round(Number(item.no2))) : base.no2,
    co2: Number.isFinite(Number(item.co2)) ? Math.max(300, Math.round(Number(item.co2))) : base.co2,
    vibe: Number.isFinite(Number(item.vibe))
      ? Math.max(0, Math.min(100, Math.round(Number(item.vibe))))
      : base.vibe,
    status:
      item.status === 'ข้อมูลตั้งต้น' ||
      item.status === 'แก้ไขย้อนหลังแล้ว' ||
      item.status === 'ตรวจสอบแล้ว'
        ? item.status
        : base.status,
    note: item.note !== undefined ? String(item.note) : base.note,
  };
}

function loadRetroLogsFromStorage(): RetroLogEntry[] {
  const mapByDate = new Map<string, RetroLogEntry>();
  DEFAULT_RETRO_LOGS.forEach((d) => mapByDate.set(d.dateKey, { ...d }));
  try {
    const raw = window.localStorage.getItem(RETRO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((item: Partial<RetroLogEntry>) => {
          if (item?.dateKey) {
            const def = mapByDate.get(item.dateKey) || buildDynamicEntryForAnyDate(item.dateKey);
            mapByDate.set(item.dateKey, sanitizeRetroEntry(item, def));
          }
        });
      }
    }
  } catch {
    // ignore storage fallback
  }
  return Array.from(mapByDate.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
}

export const StatisticsView: React.FC<StatisticsViewProps> = ({
  liveLocations,
  ambient,
  onRefreshTelemetry,
  onNavigateTab,
  onSelectLocationOnMap,
  onNotify,
}) => {
  // Retrospective Daily Logs State
  const [retroLogs, setRetroLogs] = useState<RetroLogEntry[]>(() => loadRetroLogsFromStorage());
  const [activeDateKey, setActiveDateKey] = useState<string>('2026-12-10');
  const [monthFilter, setMonthFilter] = useState<string>('ALL');
  const [formEntry, setFormEntry] = useState<RetroLogEntry>(
    () => loadRetroLogsFromStorage().find((d) => d.dateKey === '2026-12-10') ?? DEFAULT_RETRO_LOGS[DEFAULT_RETRO_LOGS.length - 1],
  );

  // PostgreSQL 14-day History & CSV Export State
  const defaultEnd = new Date().toISOString().slice(0, 10);
  const defaultStart = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [category, setCategory] = useState('all');
  const [sourceType, setSourceType] = useState('all');
  const [locationId, setLocationId] = useState('0');
  const [records, setRecords] = useState<MeasurementHistoryRecord[]>([]);
  const [dbLocations, setDbLocations] = useState<MapLocation[]>([]);
  const [loadingDb, setLoadingDb] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [refreshingLive, setRefreshingLive] = useState(false);

  const persistRetroLogs = (next: RetroLogEntry[]) => {
    const sorted = [...next].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    setRetroLogs(sorted);
    try {
      window.localStorage.setItem(RETRO_STORAGE_KEY, JSON.stringify(sorted));
    } catch {
      // ignore
    }
  };

  const selectOrCreateRetroDate = (isoDateStr: string, silent = false) => {
    if (!isoDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoDateStr)) return;
    setActiveDateKey(isoDateStr);
    const existing = retroLogs.find((d) => d.dateKey === isoDateStr);
    if (existing) {
      setFormEntry({ ...existing });
      return;
    }
    const created = buildDynamicEntryForAnyDate(isoDateStr);
    persistRetroLogs([...retroLogs, created]);
    setFormEntry({ ...created });
    if (!silent) onNotify?.(`สร้างหน้าบันทึกย้อนหลังสำหรับวันที่ ${created.dayLabel} แล้ว`);
  };

  const stepRetroDate = (deltaDays: number) => {
    const [y, m, d] = activeDateKey.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    dt.setDate(dt.getDate() + deltaDays);
    const nextIso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
      dt.getDate(),
    ).padStart(2, '0')}`;
    selectOrCreateRetroDate(nextIso);
  };

  const handleSaveRetroForm = (e: React.FormEvent) => {
    e.preventDefault();
    const targetKey = formEntry.dateKey || activeDateKey;
    const updated = sanitizeRetroEntry({
      ...formEntry,
      dateKey: targetKey,
      status: formEntry.status === 'ข้อมูลตั้งต้น' ? 'แก้ไขย้อนหลังแล้ว' : formEntry.status,
    });
    const idx = retroLogs.findIndex((r) => r.dateKey === targetKey);
    const next = [...retroLogs];
    if (idx === -1) next.push(updated);
    else next[idx] = updated;
    persistRetroLogs(next);
    setFormEntry(updated);
    onNotify?.(`บันทึกการแก้ไขย้อนหลังวันที่ ${updated.dayLabel} เรียบร้อยแล้ว`);
  };

  const handleResetRetroLogs = () => {
    try {
      window.localStorage.removeItem(RETRO_STORAGE_KEY);
    } catch {
      // ignore
    }
    const fresh = DEFAULT_RETRO_LOGS.map((d) => ({ ...d })).sort((a, b) =>
      b.dateKey.localeCompare(a.dateKey),
    );
    setRetroLogs(fresh);
    setMonthFilter('ALL');
    setActiveDateKey('2026-12-10');
    setFormEntry(fresh.find((d) => d.dateKey === '2026-12-10') ?? fresh[0]);
    onNotify?.('รีเซ็ตตารางบันทึกผลกลับสู่ค่าตั้งต้นเรียบร้อยแล้ว');
  };

  useEffect(() => {
    let active = true;
    const loadStats = async () => {
      setLoadingDb(true);
      try {
        const qs = new URLSearchParams({
          startDate,
          endDate,
          category,
          sourceType,
          locationId,
        });
        const res = await authFetch(`/api/statistics?${qs.toString()}`);
        const data = await res.json();
        if (active && res.ok) {
          setRecords(data.records ?? []);
          setDbLocations(data.locations ?? []);
        }
      } catch {
        // ignore network hiccup
      } finally {
        if (active) setLoadingDb(false);
      }
    };
    void loadStats();
    return () => {
      active = false;
    };
  }, [startDate, endDate, category, sourceType, locationId]);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams({ startDate, endDate, category, sourceType });
      const res = await authFetch(`/api/statistics/export.csv?${qs.toString()}`);
      if (!res.ok) throw new Error('ส่งออก CSV ไม่สำเร็จ');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `phuket-smart-green-map-${startDate}-to-${endDate}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify?.('ดาวน์โหลดไฟล์ CSV เรียบร้อยแล้ว');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'ไม่สามารถส่งออกไฟล์ CSV ได้');
    } finally {
      setExporting(false);
    }
  };

  // Live KPI Aggregates
  const kpi = useMemo(() => {
    const count = liveLocations.length || 1;
    const avgTraffic = Math.round(liveLocations.reduce((s, l) => s + l.vehicles, 0) / count);
    const avgPm25 = (liveLocations.reduce((s, l) => s + l.pm25, 0) / count).toFixed(1);
    const avgPm10 = (liveLocations.reduce((s, l) => s + l.pm10, 0) / count).toFixed(1);
    const avgCo = (liveLocations.reduce((s, l) => s + l.co, 0) / count).toFixed(2);
    const avgNo2 = Math.round(liveLocations.reduce((s, l) => s + l.no2, 0) / count);
    const totalCo2 = liveLocations.reduce((s, l) => s + l.co2, 0);
    const avgTemp = (liveLocations.reduce((s, l) => s + l.temp, 0) / count).toFixed(1);
    return { avgTraffic, avgPm25, avgPm10, avgCo, avgNo2, totalCo2, avgTemp };
  }, [liveLocations]);

  const top8ChartData = useMemo(() => liveLocations.slice(0, 8), [liveLocations]);

  const availableMonths = useMemo(() => {
    const ymSet = new Set<string>();
    retroLogs.forEach((d) => {
      if (d.dateKey.length >= 7) ymSet.add(d.dateKey.slice(0, 7));
    });
    return Array.from(ymSet).sort((a, b) => b.localeCompare(a));
  }, [retroLogs]);

  const filteredRetroLogs = useMemo(() => {
    if (monthFilter === 'ALL') return retroLogs;
    return retroLogs.filter((d) => d.dateKey.startsWith(monthFilter));
  }, [retroLogs, monthFilter]);

  const retroSummary = useMemo(() => {
    const n = filteredRetroLogs.length || 1;
    const totalDist = filteredRetroLogs.reduce((s, d) => s + d.dist, 0).toFixed(1);
    const avgRealMin = (filteredRetroLogs.reduce((s, d) => s + d.realMin, 0) / n).toFixed(1);
    const savedMin = filteredRetroLogs.reduce((s, d) => s + Math.max(0, d.mainMin - d.shortMin), 0);
    const avgPm25 = (filteredRetroLogs.reduce((s, d) => s + d.pm25, 0) / n).toFixed(1);
    const avgVibe = Math.round(filteredRetroLogs.reduce((s, d) => s + d.vibe, 0) / n);
    const editedCount = filteredRetroLogs.filter((d) => d.status !== 'ข้อมูลตั้งต้น').length;
    return { totalDist, avgRealMin, savedMin, avgPm25, avgVibe, editedCount };
  }, [filteredRetroLogs]);

  return (
    <div className="max-w-5xl mx-auto space-y-4 pb-6">
      {/* Banner Header */}
      <div className="bg-gradient-to-r from-[#07281e] to-[#0f4c3a] text-white p-4 rounded-2xl shadow flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-400/20 text-emerald-200 mb-1">
            🟢 ข้อมูลเวลาจริงตอนนี้ • ตำบลฉลอง จังหวัดภูเก็ต
          </span>
          <h2 className="text-base sm:text-lg font-extrabold">
            สรุปสถิติจราจร ฝุ่น PM<sub>2.5</sub>/PM<sub>10</sub> และก๊าซมลพิษ
          </h2>
          <p className="text-xs text-emerald-100/80">
            ครอบคลุม {liveLocations.length} จุดสำคัญและโรงเรียนในตำบลฉลอง พร้อมระบุหน่วยวัดทุกตัวเลข
          </p>
        </div>
        <button
          type="button"
          disabled={refreshingLive}
          onClick={async () => {
            setRefreshingLive(true);
            await onRefreshTelemetry?.();
            setRefreshingLive(false);
          }}
          className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 shadow disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${refreshingLive ? 'animate-spin' : ''}`} />
          <span>อัปเดตข้อมูลล่าสุด</span>
        </button>
      </div>

      {/* KPI Summary Cards (clickable to open dedicated Traffic / Dust & Gas / Temperature views) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <button
          type="button"
          onClick={() => onNavigateTab?.('traffic')}
          className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-100 hover:border-amber-300 text-left transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>การจราจรเฉลี่ยฉลอง</span>
            <span className="w-7 h-7 rounded-lg bg-amber-100 text-amber-600 flex items-center justify-center">
              <Car className="h-4 w-4" />
            </span>
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-slate-800">
            {kpi.avgTraffic.toLocaleString()} คัน/ชม.
          </div>
          <div className="text-[11px] font-medium text-amber-600 mt-0.5">
            {kpi.avgTraffic >= 950
              ? 'การจราจรหนาแน่นในบางจุด'
              : kpi.avgTraffic >= 600
                ? 'การจราจรปานกลาง-ชะลอตัว'
                : 'การจราจรคล่องตัว'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('air')}
          className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-100 hover:border-sky-300 text-left transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>
              ฝุ่น PM<sub>2.5</sub> / PM<sub>10</sub>
            </span>
            <span className="w-7 h-7 rounded-lg bg-sky-100 text-sky-600 flex items-center justify-center">
              <CloudFog className="h-4 w-4" />
            </span>
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-slate-800">
            <span>{kpi.avgPm25}</span>{' '}
            <span className="text-xs font-normal text-slate-500">µg/m³</span>
          </div>
          <div className="text-[11px] font-medium text-sky-600 mt-0.5">
            PM<sub>10</sub>: {kpi.avgPm10} µg/m³
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('air')}
          className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-100 hover:border-rose-300 text-left transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>ก๊าซมลพิษเฉลี่ย</span>
            <span className="w-7 h-7 rounded-lg bg-rose-100 text-rose-600 flex items-center justify-center">
              <Factory className="h-4 w-4" />
            </span>
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-slate-800">
            <span>{kpi.avgCo}</span>{' '}
            <span className="text-xs font-normal text-slate-500">ppm CO</span>
          </div>
          <div className="text-[11px] font-medium text-rose-600 mt-0.5">
            NO<sub>2</sub>: {kpi.avgNo2} ppb • CO<sub>2</sub>: {kpi.totalCo2.toLocaleString()} kg/h
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab?.('temperature')}
          className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-100 hover:border-emerald-300 text-left transition"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
            <span>อุณหภูมิ & ความชื้น</span>
            <span className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-600 flex items-center justify-center">
              <Thermometer className="h-4 w-4" />
            </span>
          </div>
          <div className="text-lg sm:text-xl font-extrabold text-slate-800">{kpi.avgTemp} °C</div>
          <div className="text-[11px] font-medium text-emerald-600 mt-0.5">
            ความชื้นสัมพัทธ์ {ambient.humidity} %
          </div>
        </button>
      </div>

      {/* Live 8-Point Traffic & Pollution Comparison Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100">
          <h3 className="text-xs sm:text-sm font-bold text-slate-800 mb-2">
            เปรียบเทียบปริมาณจราจร 8 จุดหลัก ต.ฉลอง (คัน/ชม.)
          </h3>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={top8ChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="short" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="vehicles" name="ปริมาณจราจร (คัน/ชม.)" radius={[6, 6, 0, 0]}>
                  {top8ChartData.map((entry) => (
                    <Cell key={entry.id} fill={entry.trafficColor} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100">
          <h3 className="text-xs sm:text-sm font-bold text-slate-800 mb-2">
            เปรียบเทียบฝุ่น PM<sub>2.5</sub> (µg/m³) และก๊าซมลพิษ CO (ppm)
          </h3>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={top8ChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="short" tick={{ fontSize: 10 }} />
                <YAxis yAxisId="left" tick={{ fontSize: 10 }} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10 }} />
                <Tooltip />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="pm25"
                  name="PM2.5 (µg/m³)"
                  stroke="#0284c7"
                  strokeWidth={2}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="co"
                  name="CO (ppm)"
                  stroke="#e11d48"
                  strokeWidth={2}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* UNLIMITED RETROSPECTIVE DAILY LOG VIEWER & EDITOR */}
      <div className="bg-white p-4 rounded-2xl shadow-sm border border-emerald-200/80 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 mb-1">
              📅 ดูย้อนหลังและแก้ไขรายวันได้ทุกวัน • รวมตำบลฉลอง
            </span>
            <h3 className="text-sm sm:text-base font-bold text-slate-800">
              สถิติและบันทึกผลย้อนหลังรายวัน (เลือกดูได้ทุกวันในปฏิทิน)
            </h3>
            <p className="text-[11px] text-slate-500">
              เลือกวันที่ใดก็ได้ในปฏิทินหรือแตะแถวในตารางเพื่อดูและแก้ไขข้อมูลย้อนหลังทุกวัน
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700"
            >
              <option value="ALL">แสดงทุกเดือนที่บันทึก ({retroLogs.length} วัน)</option>
              {availableMonths.map((ym) => {
                const [y, m] = ym.split('-').map(Number);
                return (
                  <option key={ym} value={ym}>
                    เดือน {THAI_MONTHS_FULL[(m || 1) - 1]} {(y || 2026) + 543}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              onClick={handleResetRetroLogs}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition"
            >
              รีเซ็ตค่าตั้งต้น
            </button>
          </div>
        </div>

        {/* Summary Chips */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center tabular-nums">
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200/70">
            <span className="text-[10px] text-emerald-700 block">
              ระยะทางรวม ({filteredRetroLogs.length} วัน)
            </span>
            <strong className="text-sm font-extrabold text-emerald-900">
              {retroSummary.totalDist} กม.
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/70">
            <span className="text-[10px] text-amber-700 block">ทางลัดประหยัดเวลารวม</span>
            <strong className="text-sm font-extrabold text-amber-900">
              {retroSummary.savedMin} นาที (เฉลี่ย {retroSummary.avgRealMin} นาที)
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200/70">
            <span className="text-[10px] text-sky-700 block">
              PM<sub>2.5</sub> เฉลี่ยช่วงที่เลือก
            </span>
            <strong className="text-sm font-extrabold text-sky-900">
              {retroSummary.avgPm25} µg/m³
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200/70">
            <span className="text-[10px] text-indigo-700 block">Green Vibe / แก้ไขแล้ว</span>
            <strong className="text-sm font-extrabold text-indigo-900">
              {retroSummary.avgVibe} คะแนน ({retroSummary.editedCount} วัน)
            </strong>
          </div>
        </div>

        {/* Interactive Daily Edit Form */}
        <form
          onSubmit={handleSaveRetroForm}
          className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-bold text-slate-700">เลือกวันที่ในปฏิทิน:</label>
              <input
                type="date"
                value={activeDateKey}
                onChange={(e) => selectOrCreateRetroDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-800 tabular-nums"
              />
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => stepRetroDate(-1)}
                  className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 text-xs font-bold text-slate-700"
                >
                  ◀ วันก่อนหน้า
                </button>
                <button
                  type="button"
                  onClick={() => stepRetroDate(1)}
                  className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 text-xs font-bold text-slate-700"
                >
                  วันถัดไป ▶
                </button>
                <button
                  type="button"
                  onClick={() => selectOrCreateRetroDate(getTodayIsoString())}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-xs font-bold"
                >
                  วันนี้
                </button>
              </div>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
              กำลังดู/แก้ไข: {formEntry.dayLabel}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                รูปแบบการเดินทาง
              </label>
              <select
                value={formEntry.mode}
                onChange={(e) =>
                  setFormEntry({
                    ...formEntry,
                    mode: e.target.value as RetroLogEntry['mode'],
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold"
              >
                <option value="รถยนต์">รถยนต์</option>
                <option value="รถจักรยานยนต์">รถจักรยานยนต์</option>
                <option value="เดินเท้า">เดินเท้า</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                ระยะทาง (กม.)
              </label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={formEntry.dist}
                onChange={(e) => setFormEntry({ ...formEntry, dist: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                เวลาในแอป (นาที)
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={formEntry.appMin}
                onChange={(e) => setFormEntry({ ...formEntry, appMin: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                เวลาเดินทางจริง (นาที)
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={formEntry.realMin}
                onChange={(e) => setFormEntry({ ...formEntry, realMin: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                เวลาเส้นทางหลัก (นาที)
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={formEntry.mainMin}
                onChange={(e) => setFormEntry({ ...formEntry, mainMin: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                เวลาเส้นทางลัด (นาที)
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={formEntry.shortMin}
                onChange={(e) => setFormEntry({ ...formEntry, shortMin: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                ปริมาณรถ (คัน/ชม.)
              </label>
              <input
                type="number"
                step="10"
                min="0"
                value={formEntry.vehicles}
                onChange={(e) => setFormEntry({ ...formEntry, vehicles: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                ฝุ่น PM<sub>2.5</sub> (µg/m³)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={formEntry.pm25}
                onChange={(e) => setFormEntry({ ...formEntry, pm25: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                อุณหภูมิ (°C)
              </label>
              <input
                type="number"
                step="0.1"
                min="15"
                max="45"
                value={formEntry.temp}
                onChange={(e) => setFormEntry({ ...formEntry, temp: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                ก๊าซมลพิษ CO (ppm)
              </label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={formEntry.co}
                onChange={(e) => setFormEntry({ ...formEntry, co: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                ก๊าซมลพิษ NO<sub>2</sub> (ppb)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={formEntry.no2}
                onChange={(e) => setFormEntry({ ...formEntry, no2: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                ก๊าซมลพิษ CO<sub>2</sub> (ppm)
              </label>
              <input
                type="number"
                step="1"
                min="350"
                value={formEntry.co2}
                onChange={(e) => setFormEntry({ ...formEntry, co2: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                Green Vibe (คะแนน)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                max="100"
                value={formEntry.vibe}
                onChange={(e) => setFormEntry({ ...formEntry, vibe: Number(e.target.value) })}
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                สถานะรายการ
              </label>
              <select
                value={formEntry.status}
                onChange={(e) =>
                  setFormEntry({
                    ...formEntry,
                    status: e.target.value as RetroLogEntry['status'],
                  })
                }
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 font-semibold"
              >
                <option value="ข้อมูลตั้งต้น">ข้อมูลตั้งต้น</option>
                <option value="แก้ไขย้อนหลังแล้ว">แก้ไขย้อนหลังแล้ว</option>
                <option value="ตรวจสอบแล้ว">ตรวจสอบแล้ว</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                หมายเหตุการแก้ไขย้อนหลัง
              </label>
              <input
                type="text"
                value={formEntry.note}
                onChange={(e) => setFormEntry({ ...formEntry, note: e.target.value })}
                placeholder="ระบุรายละเอียดเส้นทางหรือหมายเหตุ..."
                className="w-full px-2.5 py-1.5 rounded-xl bg-white border border-slate-200"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow flex items-center gap-1.5 transition"
            >
              <Save className="h-4 w-4" />
              <span>บันทึกการแก้ไขย้อนหลัง</span>
            </button>
          </div>
        </form>

        {/* Retro Daily Table */}
        <div className="overflow-x-auto rounded-2xl border border-slate-200 max-h-96">
          <table className="w-full text-left text-[11px] border-collapse">
            <thead className="bg-slate-100 text-slate-700 font-bold sticky top-0 z-10">
              <tr>
                <th className="py-2 px-2.5">วัน / วันที่</th>
                <th className="py-2 px-2.5">พาหนะ</th>
                <th className="py-2 px-2.5">ระยะทาง (กม.)</th>
                <th className="py-2 px-2.5">แอป / จริง (นาที)</th>
                <th className="py-2 px-2.5">หลัก / ลัด (นาที)</th>
                <th className="py-2 px-2.5">รถ (คัน/ชม.)</th>
                <th className="py-2 px-2.5">
                  PM<sub>2.5</sub> (µg/m³)
                </th>
                <th className="py-2 px-2.5">อุณหภูมิ (°C)</th>
                <th className="py-2 px-2.5">
                  ก๊าซมลพิษ (CO / NO<sub>2</sub> / CO<sub>2</sub>)
                </th>
                <th className="py-2 px-2.5">Green Vibe (คะแนน)</th>
                <th className="py-2 px-2.5">สถานะ & หมายเหตุ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white tabular-nums">
              {filteredRetroLogs.map((d) => {
                const isEdited = d.status !== 'ข้อมูลตั้งต้น';
                const isSelected = d.dateKey === activeDateKey;
                return (
                  <tr
                    key={d.dateKey}
                    onClick={() => selectOrCreateRetroDate(d.dateKey)}
                    className={`cursor-pointer hover:bg-emerald-50/70 transition ${
                      isSelected ? 'bg-emerald-100/70 font-semibold' : isEdited ? 'bg-amber-50/35' : ''
                    }`}
                  >
                    <td className="py-2 px-2.5 font-bold text-slate-800 whitespace-nowrap">
                      {d.dayLabel}
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">{d.mode}</td>
                    <td className="py-2 px-2.5 whitespace-nowrap">{d.dist} กม.</td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      {d.appMin} นาที / {d.realMin} นาที
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      {d.mainMin} นาที / {d.shortMin} นาที
                    </td>
                    <td className="py-2 px-2.5 font-semibold whitespace-nowrap">
                      {d.vehicles.toLocaleString()} คัน/ชม.
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">{d.pm25} µg/m³</td>
                    <td className="py-2 px-2.5 whitespace-nowrap">{d.temp} °C</td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      {d.co} ppm / {d.no2} ppb / {d.co2} ppm
                    </td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                        {d.vibe} คะแนน
                      </span>
                    </td>
                    <td className="py-2 px-2.5">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold mb-0.5 ${
                          isEdited
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {d.status}
                      </span>
                      <div className="text-[10px] text-slate-500 max-w-[180px] truncate" title={d.note}>
                        {d.note || '-'}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* MONTHLY AGGREGATED STATISTICS (12 MONTHS) */}
      <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 space-y-4">
        <div>
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 mb-1">
            📅 สถิติรวบรวมรายเดือน • ต.ฉลอง ภูเก็ต
          </span>
          <h3 className="text-sm sm:text-base font-bold text-slate-800">
            สถิติรวบรวมแบบรายเดือน (จราจร ฝุ่น PM<sub>2.5</sub>/PM<sub>10</sub> อุณหภูมิ ก๊าซมลพิษ)
          </h3>
          <p className="text-[11px] text-slate-500">
            สรุปค่าเฉลี่ยและปริมาณรวมรายเดือน (ม.ค. – ธ.ค.) พร้อมหน่วยกำกับทุกคอลัมน์และกราฟ
          </p>
        </div>

        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={MONTHLY_CHALONG_DATA}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="month" tick={{ fontSize: 10 }} />
              <YAxis yAxisId="left" tick={{ fontSize: 10 }} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10 }} />
              <Tooltip />
              <Bar
                yAxisId="left"
                dataKey="vehicles"
                name="รถเฉลี่ยรายเดือน (คัน/ชม.)"
                fill="rgba(5, 150, 105, 0.8)"
                radius={[4, 4, 0, 0]}
              />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="pm25"
                name="PM2.5 เฉลี่ย (µg/m³)"
                stroke="#0284c7"
                strokeWidth={2}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-slate-200">
          <table className="w-full text-left text-[11px] border-collapse">
            <thead className="bg-slate-100 text-slate-700 font-bold">
              <tr>
                <th className="py-2 px-3">เดือน</th>
                <th className="py-2 px-3">รถเฉลี่ย (คัน/ชม.)</th>
                <th className="py-2 px-3">
                  PM<sub>2.5</sub> (µg/m³)
                </th>
                <th className="py-2 px-3">
                  PM<sub>10</sub> (µg/m³)
                </th>
                <th className="py-2 px-3">อุณหภูมิ (°C)</th>
                <th className="py-2 px-3">
                  ก๊าซมลพิษ CO / NO<sub>2</sub>
                </th>
                <th className="py-2 px-3">
                  ก๊าซมลพิษ CO<sub>2</sub> รวม (ตัน/ด.)
                </th>
                <th className="py-2 px-3">Green Vibe (คะแนน)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white tabular-nums">
              {MONTHLY_CHALONG_DATA.map((r) => (
                <tr key={r.month} className="hover:bg-emerald-50/50 transition">
                  <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">{r.month}</td>
                  <td className="py-2 px-3 font-semibold whitespace-nowrap">
                    {r.vehicles.toLocaleString()} คัน/ชม.
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">{r.pm25} µg/m³</td>
                  <td className="py-2 px-3 whitespace-nowrap">{r.pm10} µg/m³</td>
                  <td className="py-2 px-3 whitespace-nowrap">{r.temp} °C</td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    {r.co} ppm / {r.no2} ppb
                  </td>
                  <td className="py-2 px-3 font-semibold text-rose-700 whitespace-nowrap">
                    {r.co2.toLocaleString()} ตัน/ด.
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                      {r.vibe} คะแนน
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ALL 23 CHALONG LOCATIONS LIVE BREAKDOWN */}
      <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 space-y-3">
        <h3 className="text-sm font-bold text-slate-800">
          ข้อมูลรายจุดครบทั้ง {liveLocations.length} จุดในตำบลฉลอง (แตะเพื่อดูบนแผนที่)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 tabular-nums">
          {liveLocations.map((loc) => (
            <button
              key={loc.id}
              type="button"
              onClick={() => onSelectLocationOnMap?.(loc.id)}
              className="p-3 rounded-2xl bg-slate-50 hover:bg-emerald-50/80 border border-slate-200/70 text-left flex items-center justify-between gap-2.5 transition"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: loc.trafficColor }}
                  />
                  <span className="text-xs font-bold text-slate-800 truncate">{loc.name}</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                  🚗 {loc.vehicles.toLocaleString()} คัน/ชม. • 🌫️ {loc.pm25} µg/m³ • 💨 CO {loc.co}{' '}
                  ppm • 🌡️ {loc.temp} °C
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-emerald-100 text-emerald-800 shrink-0 whitespace-nowrap">
                {loc.vibe} คะแนน
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* POSTGRESQL 14-DAY ARCHIVE & CSV EXPORT */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-slate-100 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-[#0B3B24]" />
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                คลังข้อมูลฐานข้อมูลย้อนหลัง 14 วัน และส่งออกไฟล์ CSV ({records.length} รายการ)
              </h3>
              <p className="text-[11px] text-slate-500">
                ข้อมูลจาก Open-Meteo / AI Vision / IoT Sensor ที่บันทึกลง Cloud SQL PostgreSQL
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0B3B24] px-4 py-2 text-xs font-semibold text-white hover:bg-[#104E31] disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            <span>{exporting ? 'กำลังเตรียมไฟล์...' : 'ส่งออกข้อมูล CSV'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs tabular-nums"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs tabular-nums"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
          >
            <option value="all">ทุกประเภท</option>
            <option value="traffic">การจราจร</option>
            <option value="dust">ฝุ่นละออง (PM2.5/PM10)</option>
            <option value="gas">ก๊าซมลพิษ</option>
            <option value="temperature">อุณหภูมิ</option>
          </select>
          <select
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
          >
            <option value="all">ทุกแหล่งที่มา</option>
            <option value="LIVE_API">ข้อมูลจริง (Live API)</option>
            <option value="AI_VISION">วิเคราะห์จริง (AI Vision)</option>
            <option value="IOT_SENSOR">เซนเซอร์จริง (IoT)</option>
            <option value="TEST_DATA">ข้อมูลทดสอบ (Test Data)</option>
          </select>
          <select
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
          >
            <option value="0">ทุกสถานีในตำบลฉลอง</option>
            {dbLocations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.nameTh}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto rounded-2xl border border-slate-200 max-h-72">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr className="border-b border-slate-200">
                <th className="py-2.5 px-3 font-semibold">วัน-เวลา</th>
                <th className="py-2.5 px-3 font-semibold">สถานีตรวจวัด</th>
                <th className="py-2.5 px-3 font-semibold">พารามิเตอร์</th>
                <th className="py-2.5 px-3 font-semibold text-right">ค่าที่วัดได้</th>
                <th className="py-2.5 px-3 font-semibold">แหล่งข้อมูล</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {loadingDb && !records.length ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    กำลังโหลดข้อมูลบันทึกจากฐานข้อมูล...
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    ไม่พบข้อมูลในช่วงเวลาที่เลือก
                  </td>
                </tr>
              ) : (
                records.slice(0, 60).map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                      {formatThaiDateTime(row.measuredAt)}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-900">{row.locationName}</td>
                    <td className="py-2 px-3 text-slate-700">
                      {row.category} · {row.metricName}
                    </td>
                    <td className="py-2 px-3 text-right font-semibold text-slate-900 whitespace-nowrap">
                      {row.numericValue.toFixed(1)} {row.unit}
                    </td>
                    <td className="py-2 px-3 text-slate-600">
                      {getSourceTypeLabel(row.sourceType)} · {row.sourceName}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
