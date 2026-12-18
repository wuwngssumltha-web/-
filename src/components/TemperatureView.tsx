import React, { useEffect, useState } from 'react';
import { Droplets, Thermometer, Wind } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { authFetch } from '../lib/firebase.ts';
import { formatThaiDateTime, getSourceTypeLabel } from '../lib/formatters.ts';
import type { AmbientTelemetry, EnrichedChalongLocation } from '../lib/chalong-live.ts';
import type { MapLocation, SyncStatus, TemperatureMeasurement } from '../types.ts';

interface TemperatureViewProps {
  liveLocations?: EnrichedChalongLocation[];
  ambient?: AmbientTelemetry;
}

interface TempArea {
  location: MapLocation;
  latest: TemperatureMeasurement | null;
}

interface TempHistoryPoint {
  date: string;
  label: string;
  tempAvg: number | null;
  tempMin: number | null;
  tempMax: number | null;
  humidity: number | null;
}

export const TemperatureView: React.FC<TemperatureViewProps> = ({
  liveLocations = [],
  ambient,
}) => {
  const [areas, setAreas] = useState<TempArea[]>([]);
  const [history, setHistory] = useState<TempHistoryPoint[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await authFetch('/api/temperature');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'ไม่สามารถโหลดข้อมูลอุณหภูมิได้');
        setAreas(data.areas ?? []);
        setHistory(data.history14Days ?? []);
        setSyncStatus(data.syncStatus ?? null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการโหลดอุณหภูมิ');
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const primary = areas.find((a) => a.latest !== null)?.latest ?? null;
  const currentTemp = ambient?.temp ?? primary?.temperatureC ?? null;
  const currentApparent = ambient?.apparentTemp ?? primary?.apparentTempC ?? null;
  const currentHumidity = ambient?.humidity ?? primary?.humidityPct ?? null;
  const currentWind = ambient?.windSpeed ?? primary?.windSpeedKmh ?? null;
  const liveByCode = new Map(liveLocations.map((l) => [l.code, l]));

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <p className="text-xs font-medium text-[#15803D]">
          Temperature Monitoring · {syncStatus?.weatherSource ?? 'Open-Meteo ECMWF'}
        </p>
        <h2 className="mt-1 text-xl font-bold text-slate-900">
          ระบบติดตามอุณหภูมิและสภาพอากาศพื้นที่ตำบลฉลอง
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          ตรวจวัดล่าสุด: {formatThaiDateTime(ambient?.measuredAt ?? primary?.measuredAt ?? syncStatus?.lastSyncedAt)}
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>อุณหภูมิปัจจุบัน</span>
            <Thermometer className="h-4 w-4 text-[#0B3B24]" />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {currentTemp !== null ? `${currentTemp.toFixed(1)} °C` : 'ไม่มีข้อมูล'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            รู้สึกจริง {currentApparent !== null ? currentApparent.toFixed(1) : '—'} °C
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>ต่ำสุด / สูงสุดวันนี้</span>
            <Thermometer className="h-4 w-4 text-orange-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {primary?.tempMinC?.toFixed(1) ?? '—'}° / {primary?.tempMaxC?.toFixed(1) ?? '—'}°C
          </p>
          <p className="mt-1 text-xs text-slate-500">ช่วงอุณหภูมิประจำวัน</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>ความชื้นสัมพัทธ์</span>
            <Droplets className="h-4 w-4 text-sky-600" />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {currentHumidity !== null && currentHumidity !== undefined
              ? `${currentHumidity}%`
              : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">พื้นที่ชายฝั่งอ่าวฉลอง</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>ความเร็วลม</span>
            <Wind className="h-4 w-4 text-emerald-700" />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
            {currentWind !== null && currentWind !== undefined
              ? `${currentWind} กม./ชม.`
              : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {getSourceTypeLabel(primary?.sourceType ?? 'LIVE_API')}
          </p>
        </div>
      </div>

      {/* 14-Day Temperature Chart */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <h3 className="text-base font-bold text-slate-900">
          กราฟอุณหภูมิย้อนหลัง 14 วัน (ต่ำสุด / เฉลี่ย / สูงสุด)
        </h3>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">หน่วย °C · Open-Meteo ECMWF</p>
        <div className="h-72 w-full">
          {loading && !history.length ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              กำลังโหลดกราฟอุณหภูมิ...
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                <YAxis domain={['auto', 'auto']} tick={{ fontSize: 12, fill: '#64748B' }} />
                <Tooltip />
                <Line type="monotone" dataKey="tempMax" name="สูงสุด (°C)" stroke="#DC2626" strokeWidth={2} />
                <Line type="monotone" dataKey="tempAvg" name="เฉลี่ย (°C)" stroke="#0B3B24" strokeWidth={2.5} />
                <Line type="monotone" dataKey="tempMin" name="ต่ำสุด (°C)" stroke="#0284C7" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Temperature Breakdown by Area */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <h3 className="text-base font-bold text-slate-900 mb-4">
          อุณหภูมิแยกตามพื้นที่ตรวจวัดในตำบลฉลอง
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {areas.map(({ location, latest }) => {
            const livePoint = liveByCode.get(location.code);
            const displayAreaTemp = livePoint?.temp ?? latest?.temperatureC ?? null;
            return (
              <div key={location.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs text-slate-500">{location.code}</p>
                    <h4 className="text-sm font-bold text-slate-900">{location.nameTh}</h4>
                  </div>
                  <span className="text-xl font-bold text-[#0B3B24] tabular-nums">
                    {displayAreaTemp !== null ? `${displayAreaTemp.toFixed(1)}°C` : 'ไม่มีข้อมูล'}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  {latest
                    ? `ต่ำสุดวันนี้ ${latest.tempMinC?.toFixed(1) ?? '—'}°C · สูงสุดวันนี้ ${latest.tempMaxC?.toFixed(1) ?? '—'}°C`
                    : 'อ้างอิงสภาพอากาศพื้นที่ตำบลฉลอง'}
                </p>
                <p className="text-[11px] text-slate-400">
                  {latest
                    ? `${latest.sourceName} · ${formatThaiDateTime(ambient?.measuredAt ?? latest.measuredAt)}`
                    : location.dataSourceName}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
