import React, { useEffect, useState } from 'react';
import { CloudFog, Plus, Wind } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { authFetch } from '../lib/firebase.ts';
import {
  formatThaiDateTime,
  getPm25StatusMeta,
  getSourceTypeLabel,
} from '../lib/formatters.ts';
import type { AmbientTelemetry, EnrichedChalongLocation } from '../lib/chalong-live.ts';
import type { AirQualityStation, SyncStatus } from '../types.ts';

interface AirQualityViewProps {
  liveLocations?: EnrichedChalongLocation[];
  ambient?: AmbientTelemetry;
}

interface AirHistoryPoint {
  date: string;
  label: string;
  pm25: number | null;
  pm10: number | null;
  CO: number | null;
  CO2: number | null;
  NO2: number | null;
  SO2: number | null;
  O3: number | null;
}

const GAS_INFO: Array<{
  key: 'CO' | 'CO2' | 'NO2' | 'SO2' | 'O3';
  nameTh: string;
  formula: React.ReactNode;
  defaultUnit: string;
}> = [
  { key: 'CO', nameTh: 'คาร์บอนมอนอกไซด์', formula: 'CO', defaultUnit: 'µg/m³' },
  {
    key: 'CO2',
    nameTh: 'คาร์บอนไดออกไซด์',
    formula: (
      <>
        CO<sub>2</sub>
      </>
    ),
    defaultUnit: 'ppm',
  },
  {
    key: 'NO2',
    nameTh: 'ไนโตรเจนไดออกไซด์',
    formula: (
      <>
        NO<sub>2</sub>
      </>
    ),
    defaultUnit: 'µg/m³',
  },
  {
    key: 'SO2',
    nameTh: 'ซัลเฟอร์ไดออกไซด์',
    formula: (
      <>
        SO<sub>2</sub>
      </>
    ),
    defaultUnit: 'µg/m³',
  },
  {
    key: 'O3',
    nameTh: 'โอโซน',
    formula: (
      <>
        O<sub>3</sub>
      </>
    ),
    defaultUnit: 'µg/m³',
  },
];

export const AirQualityView: React.FC<AirQualityViewProps> = ({ liveLocations = [], ambient }) => {
  const [stations, setStations] = useState<AirQualityStation[]>([]);
  const [history, setHistory] = useState<AirHistoryPoint[]>([]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showSensorForm, setShowSensorForm] = useState(false);
  const [sensorForm, setSensorForm] = useState({
    airStationId: 0,
    gasType: 'CO2',
    gasValue: '',
    gasUnit: 'ppm',
    sourceName: 'เซนเซอร์ IoT ตำบลฉลอง',
    sourceType: 'IOT_SENSOR',
  });
  const [savingSensor, setSavingSensor] = useState(false);

  const fetchAir = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/air-quality');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถโหลดข้อมูลคุณภาพอากาศได้');
      const list: AirQualityStation[] = data.stations ?? [];
      setStations(list);
      setHistory(data.history14Days ?? []);
      setSyncStatus(data.syncStatus ?? null);
      if (list.length > 0 && !sensorForm.airStationId) {
        setSensorForm((prev) => ({ ...prev, airStationId: list[0].id }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการโหลดข้อมูลอากาศ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAir();
  }, []);

  const handleIngestSensor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sensorForm.airStationId || !sensorForm.gasValue) return;
    setSavingSensor(true);
    setError(null);
    try {
      const res = await authFetch('/api/ingest/air', {
        method: 'POST',
        body: JSON.stringify({
          airStationId: sensorForm.airStationId,
          gasType: sensorForm.gasType,
          gasValue: Number(sensorForm.gasValue),
          gasUnit: sensorForm.gasUnit,
          sourceName: sensorForm.sourceName,
          sourceType: sensorForm.sourceType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถบันทึกค่าจากเซนเซอร์ได้');
      setShowSensorForm(false);
      setSensorForm((prev) => ({ ...prev, gasValue: '' }));
      await fetchAir();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกค่าได้');
    } finally {
      setSavingSensor(false);
    }
  };

  const primaryStation = stations[0] ?? null;
  const primaryDust = primaryStation?.latestDust ?? null;
  const hasIotDust =
    primaryDust?.sourceType === 'IOT_SENSOR' &&
    Date.now() - new Date(primaryDust.measuredAt).getTime() < 1000 * 60 * 180;
  const displayPm25 = hasIotDust
    ? primaryDust?.pm25 ?? null
    : (ambient?.pm25 ?? primaryDust?.pm25 ?? null);
  const displayPm10 = hasIotDust
    ? primaryDust?.pm10 ?? null
    : (ambient?.pm10 ?? primaryDust?.pm10 ?? null);
  const pm25Meta = getPm25StatusMeta(displayPm25);
  const chalongPmRange = liveLocations.length
    ? {
        min25: Math.min(...liveLocations.map((l) => l.pm25)).toFixed(1),
        max25: Math.max(...liveLocations.map((l) => l.pm25)).toFixed(1),
        avg25: (liveLocations.reduce((s, l) => s + l.pm25, 0) / liveLocations.length).toFixed(1),
        min10: Math.min(...liveLocations.map((l) => l.pm10)).toFixed(1),
        max10: Math.max(...liveLocations.map((l) => l.pm10)).toFixed(1),
      }
    : null;

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#15803D]">
            Air Quality & Pollution · {syncStatus?.airSource ?? 'Open-Meteo Copernicus CAMS'}
          </p>
          <h2 className="mt-1 text-xl font-bold text-slate-900">
            ระบบตรวจสอบคุณภาพอากาศ ฝุ่นละออง และก๊าซมลพิษ
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            อัปเดตล่าสุด: {formatThaiDateTime(primaryDust?.measuredAt ?? syncStatus?.lastSyncedAt)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowSensorForm(!showSensorForm)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#0B3B24] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#104E31] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>{showSensorForm ? 'ซ่อนฟอร์มเซนเซอร์' : 'เชื่อมต่อ/บันทึกค่าเซนเซอร์ IoT'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {showSensorForm && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <h3 className="text-base font-bold text-slate-900">
            บันทึกค่าจากเซนเซอร์ IoT (เช่น เซนเซอร์ CO<sub>2</sub> ภาคสนาม)
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            เนื่องจาก API ดาวเทียม CAMS ไม่มีค่า CO<sub>2</sub> ระดับพื้นดิน คุณสามารถเชื่อมต่อเซนเซอร์ IoT ผ่าน{' '}
            <code className="font-mono bg-slate-100 px-1 py-0.5 rounded">POST /api/ingest/air</code>{' '}
            หรือบันทึกจากฟอร์มนี้
          </p>
          <form onSubmit={handleIngestSensor} className="mt-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-600 mb-1">สถานี</label>
              <select
                value={sensorForm.airStationId}
                onChange={(e) =>
                  setSensorForm({ ...sensorForm, airStationId: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              >
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.stationName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">ชนิดก๊าซ</label>
              <select
                value={sensorForm.gasType}
                onChange={(e) => setSensorForm({ ...sensorForm, gasType: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              >
                <option value="CO2">CO₂ (ppm)</option>
                <option value="CO">CO</option>
                <option value="NO2">NO₂</option>
                <option value="SO2">SO₂</option>
                <option value="O3">O₃</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">ค่าที่วัดได้</label>
              <input
                type="number"
                step="0.01"
                required
                value={sensorForm.gasValue}
                onChange={(e) => setSensorForm({ ...sensorForm, gasValue: e.target.value })}
                placeholder="เช่น 425"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">หน่วยวัด</label>
              <select
                value={sensorForm.gasUnit}
                onChange={(e) => setSensorForm({ ...sensorForm, gasUnit: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              >
                <option value="ppm">ppm</option>
                <option value="ppb">ppb</option>
                <option value="µg/m³">µg/m³</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={savingSensor}
              className="rounded-xl bg-[#0B3B24] py-2.5 px-4 text-xs font-semibold text-white hover:bg-[#104E31] disabled:opacity-60"
            >
              {savingSensor ? 'กำลังบันทึก...' : 'บันทึกค่าเซนเซอร์'}
            </button>
          </form>
        </div>
      )}

      {/* Particulate Matter Section (PM2.5 & PM10) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">ฝุ่นละอองขนาดไม่เกิน 2.5 ไมครอน</p>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-slate-900 tabular-nums">
                    {displayPm25 !== null && displayPm25 !== undefined
                      ? displayPm25.toFixed(1)
                      : '—'}
                  </span>
                  <span className="text-sm text-slate-500">µg/m³</span>
                </div>
                {chalongPmRange && (
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                    เฉลี่ย 23 จุด: {chalongPmRange.avg25} · ช่วง {chalongPmRange.min25}–{chalongPmRange.max25} µg/m³
                  </p>
                )}
              </div>
              <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-[#0B3B24]">
                <CloudFog className="h-5 w-5" />
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className={`font-semibold inline-flex items-center gap-1.5 ${pm25Meta.textClass}`}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: pm25Meta.color }} />
                {pm25Meta.label}
              </span>
              <span className="text-slate-500">
                {getSourceTypeLabel(hasIotDust ? primaryDust?.sourceType : 'LIVE_API')}
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">ฝุ่นละอองขนาดไม่เกิน 10 ไมครอน</p>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-slate-900 tabular-nums">
                    {displayPm10 !== null && displayPm10 !== undefined
                      ? displayPm10.toFixed(1)
                      : '—'}
                  </span>
                  <span className="text-sm text-slate-500">µg/m³</span>
                </div>
                {chalongPmRange && (
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                    ช่วงพื้นที่ ต.ฉลอง {chalongPmRange.min10}–{chalongPmRange.max10} µg/m³
                  </p>
                )}
              </div>
              <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-[#0B3B24]">
                <Wind className="h-5 w-5" />
              </div>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500">
              <span>{primaryDust?.sourceName ?? 'Open-Meteo Copernicus CAMS'}</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <h3 className="text-base font-bold text-slate-900">
            แนวโน้มฝุ่นละออง PM<sub>2.5</sub> และ PM<sub>10</sub> ย้อนหลัง 14 วัน
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">หน่วย µg/m³ · พื้นที่ตำบลฉลอง</p>
          <div className="h-64 w-full">
            {loading && !history.length ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                กำลังโหลดกราฟคุณภาพอากาศ...
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#64748B' }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="pm25"
                    name="PM2.5 (µg/m³)"
                    stroke="#0B3B24"
                    fill="#16A34A"
                    fillOpacity={0.18}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="pm10"
                    name="PM10 (µg/m³)"
                    stroke="#D97706"
                    fill="#F59E0B"
                    fillOpacity={0.12}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Gases Section */}
      <div className="space-y-4">
        <h3 className="text-base font-bold text-slate-900">
          ความเข้มข้นก๊าซมลพิษทางอากาศ (CO, CO<sub>2</sub>, NO<sub>2</sub>, SO<sub>2</sub>, O<sub>3</sub>)
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {GAS_INFO.map((gas) => {
            const reading = primaryStation?.latestGases?.[gas.key] ?? null;
            const avgLiveCo2 = liveLocations.length
              ? Math.round(liveLocations.reduce((s, l) => s + l.co2, 0))
              : null;
            return (
              <div key={gas.key} className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#0B3B24]">{gas.formula}</p>
                  <p className="text-xs text-slate-500">{gas.nameTh}</p>
                  <div className="mt-3 flex items-baseline gap-1.5">
                    {reading ? (
                      <>
                        <span className="text-2xl font-bold text-slate-900 tabular-nums">
                          {reading.value.toFixed(1)}
                        </span>
                        <span className="text-xs text-slate-500">{reading.unit}</span>
                      </>
                    ) : gas.key === 'CO2' && avgLiveCo2 !== null ? (
                      <>
                        <span className="text-2xl font-bold text-slate-900 tabular-nums">
                          {avgLiveCo2.toLocaleString()}
                        </span>
                        <span className="text-xs text-slate-500">kg/h (ประมาณการ)</span>
                      </>
                    ) : (
                      <span className="text-sm font-semibold text-slate-500">
                        ยังไม่มีเซนเซอร์เชื่อมต่อ
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-500 space-y-0.5">
                  {reading ? (
                    <>
                      <p className="font-semibold text-slate-700">สถานะ: {reading.statusLevel}</p>
                      <p>{getSourceTypeLabel(reading.sourceType)}</p>
                      <p>{formatThaiDateTime(reading.measuredAt)}</p>
                    </>
                  ) : gas.key === 'CO2' && avgLiveCo2 !== null ? (
                    <>
                      <p className="font-semibold text-emerald-700">คำนวณจากปริมาณจราจรพื้นที่</p>
                      <p>หรือกดบันทึกจากเซนเซอร์ IoT (ppm) ด้านบน</p>
                    </>
                  ) : (
                    <p>ไม่มีข้อมูลจาก API (ต้องเชื่อมต่อเซนเซอร์ IoT)</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <h4 className="text-base font-bold text-slate-900">
            แนวโน้มการเปลี่ยนแปลงก๊าซมลพิษย้อนหลัง 14 วัน
          </h4>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            เปรียบเทียบ NO<sub>2</sub>, SO<sub>2</sub>, O<sub>3</sub> (µg/m³) และ CO
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={history}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 12, fill: '#64748B' }} />
                <Tooltip />
                <Line type="monotone" dataKey="O3" name="O₃ (µg/m³)" stroke="#16A34A" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="NO2" name="NO₂ (µg/m³)" stroke="#2563EB" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="SO2" name="SO₂ (µg/m³)" stroke="#EA580C" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
};
