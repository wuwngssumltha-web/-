import React, { useState } from 'react';
import {
  Activity,
  Car,
  CloudFog,
  Map as MapIcon,
  RefreshCw,
  Thermometer,
  Wind,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatThaiDateTime,
  getCongestionMeta,
  getPm25StatusMeta,
  getSourceTypeLabel,
} from '../lib/formatters.ts';
import type { DashboardPayload, NavTab } from '../types.ts';

interface DashboardViewProps {
  data: DashboardPayload | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onNavigate: (tab: NavTab) => void;
}

type ChartMetric = 'dust' | 'temperature' | 'gases' | 'traffic';

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  loading,
  error,
  onRefresh,
  onNavigate,
}) => {
  const [chartMetric, setChartMetric] = useState<ChartMetric>('dust');
  const [syncing, setSyncing] = useState(false);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onRefresh();
    } finally {
      setSyncing(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-28 rounded-2xl bg-white border border-slate-200" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-40 rounded-2xl bg-white border border-slate-200" />
          ))}
        </div>
        <div className="h-80 rounded-2xl bg-white border border-slate-200" />
      </div>
    );
  }

  const kpis = data?.kpis;
  const trafficMeta = getCongestionMeta(kpis?.traffic.congestionLevel);
  const pm25Meta = getPm25StatusMeta(kpis?.pm25.value);
  const pm10Val = kpis?.pm10.value ?? null;

  const gasEntries: Array<{
    key: string;
    label: React.ReactNode;
    reading: NonNullable<DashboardPayload['kpis']>['gases']['CO'];
  }> = [
    { key: 'CO', label: 'CO', reading: kpis?.gases.CO ?? null },
    {
      key: 'CO2',
      label: (
        <>
          CO<sub>2</sub>
        </>
      ),
      reading: kpis?.gases.CO2 ?? null,
    },
    {
      key: 'NO2',
      label: (
        <>
          NO<sub>2</sub>
        </>
      ),
      reading: kpis?.gases.NO2 ?? null,
    },
    {
      key: 'SO2',
      label: (
        <>
          SO<sub>2</sub>
        </>
      ),
      reading: kpis?.gases.SO2 ?? null,
    },
    {
      key: 'O3',
      label: (
        <>
          O<sub>3</sub>
        </>
      ),
      reading: kpis?.gases.O3 ?? null,
    },
  ];
  const connectedGasesCount = gasEntries.filter((g) => g.reading !== null).length;

  return (
    <div className="space-y-6">
      {/* Context & Sync Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#15803D]">
            ภาพรวมสถานการณ์แบบเรียลไทม์ · ตำบลฉลอง อำเภอเมืองภูเก็ต
          </p>
          <h2 className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">
            ศูนย์ติดตามการจราจรและสิ่งแวดล้อมตำบลฉลอง
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            แหล่งข้อมูลสิ่งแวดล้อม: {data?.syncStatus.airSource ?? 'Open-Meteo CAMS'} ·
            อัปเดตล่าสุด {formatThaiDateTime(data?.syncStatus.lastSyncedAt)} ·
            จุดตรวจวัดในระบบ {data?.stationCount ?? 6} แห่ง
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('map')}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <MapIcon className="h-4 w-4 text-[#0B3B24]" />
            <span>เปิดแผนที่อัจฉริยะ</span>
          </button>
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0B3B24] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#104E31] disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'กำลังซิงค์ข้อมูล...' : 'ซิงค์ข้อมูลล่าสุด'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {data?.syncStatus.error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          API สภาพอากาศ/คุณภาพอากาศภายนอกไม่ตอบสนองชั่วคราว ({data.syncStatus.error})
          กำลังแสดงข้อมูลล่าสุดจากฐานข้อมูล PostgreSQL
        </div>
      )}

      {/* 6 Information Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* Card 1: Total Vehicles */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">1. จำนวนรถยนต์บนถนน</p>
              <div className="mt-2 flex items-baseline gap-2">
                {kpis?.traffic.status === 'CONNECTED' && kpis.traffic.totalVehicles !== null ? (
                  <>
                    <span className="text-3xl font-bold text-slate-900 tabular-nums">
                      {kpis.traffic.totalVehicles.toLocaleString('th-TH')}
                    </span>
                    <span className="text-sm text-slate-500">คัน</span>
                  </>
                ) : (
                  <span className="text-xl font-semibold text-slate-500">ยังไม่มีข้อมูลจริง</span>
                )}
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-[#0B3B24] shrink-0">
              <Car className="h-5 w-5" />
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
            {kpis?.traffic.status === 'CONNECTED' ? (
              <>
                <p className="text-slate-700 font-medium">
                  {getSourceTypeLabel(kpis.traffic.sourceType)} · {kpis.traffic.sourceName}
                </p>
                <p>อัปเดต: {formatThaiDateTime(kpis.traffic.measuredAt)}</p>
              </>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span>ยังไม่มีกล้อง CCTV เชื่อมต่อสด</span>
                <button
                  type="button"
                  onClick={() => onNavigate('traffic')}
                  className="font-semibold text-[#15803D] hover:underline whitespace-nowrap"
                >
                  วิเคราะห์ด้วย AI
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Card 2: Traffic Level */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">2. ระดับการจราจร</p>
              <div className="mt-2 flex items-center gap-2.5">
                <span
                  className="h-3 w-3 rounded-full shrink-0"
                  style={{ backgroundColor: trafficMeta.dotColor }}
                />
                <span className={`text-xl font-bold ${trafficMeta.textClass}`}>
                  {trafficMeta.label}
                </span>
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-[#0B3B24] shrink-0">
              <Activity className="h-5 w-5" />
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
            <p>เกณฑ์สี: เขียว คล่องตัว · เหลือง ปานกลาง · ส้ม หนาแน่น · แดง ติดขัด</p>
            <p>
              {kpis?.traffic.status === 'CONNECTED'
                ? `ตรวจวัดจาก ${kpis.traffic.stationCountWithData} จุด · ${formatThaiDateTime(kpis.traffic.measuredAt)}`
                : 'สถานะ: รอเชื่อมต่อกล้อง CCTV หรือส่งข้อมูลผ่าน API'}
            </p>
          </div>
        </div>

        {/* Card 3: PM2.5 */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">
                3. ปริมาณฝุ่น PM<sub>2.5</sub>
              </p>
              <div className="mt-2 flex items-baseline gap-2">
                {kpis?.pm25.status === 'CONNECTED' && kpis.pm25.value !== null ? (
                  <>
                    <span className="text-3xl font-bold text-slate-900 tabular-nums">
                      {kpis.pm25.value?.toFixed(1)}
                    </span>
                    <span className="text-sm text-slate-500">µg/m³</span>
                  </>
                ) : (
                  <span className="text-xl font-semibold text-slate-500">ไม่มีข้อมูล</span>
                )}
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-[#0B3B24] shrink-0">
              <CloudFog className="h-5 w-5" />
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
            <p className={`font-semibold ${pm25Meta.textClass}`}>
              ระดับคุณภาพอากาศ: {kpis?.pm25.category ?? pm25Meta.label}
            </p>
            <p>
              {getSourceTypeLabel(kpis?.pm25.sourceType)} ·{' '}
              {formatThaiDateTime(kpis?.pm25.measuredAt)}
            </p>
          </div>
        </div>

        {/* Card 4: PM10 */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">
                4. ปริมาณฝุ่น PM<sub>10</sub>
              </p>
              <div className="mt-2 flex items-baseline gap-2">
                {kpis?.pm10.status === 'CONNECTED' && pm10Val !== null ? (
                  <>
                    <span className="text-3xl font-bold text-slate-900 tabular-nums">
                      {pm10Val.toFixed(1)}
                    </span>
                    <span className="text-sm text-slate-500">µg/m³</span>
                  </>
                ) : (
                  <span className="text-xl font-semibold text-slate-500">ไม่มีข้อมูล</span>
                )}
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-[#0B3B24] shrink-0">
              <Wind className="h-5 w-5" />
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
            <p className="text-slate-700 font-medium">
              สถานะ: {pm10Val !== null && pm10Val <= 50 ? 'เกณฑ์ดี (≤ 50 µg/m³)' : pm10Val !== null ? 'เฝ้าระวัง' : 'ไม่มีข้อมูล'}
            </p>
            <p>
              {kpis?.pm10.sourceName ?? 'Open-Meteo Copernicus CAMS'} ·{' '}
              {formatThaiDateTime(kpis?.pm10.measuredAt)}
            </p>
          </div>
        </div>

        {/* Card 5: Air Pollution Gases */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div className="w-full">
              <p className="text-xs font-medium text-slate-500">
                5. ก๊าซมลพิษทางอากาศ ({connectedGasesCount}/5 ชนิดเชื่อมต่อแล้ว)
              </p>
              <div className="mt-2.5 grid grid-cols-5 gap-1.5 text-center">
                {gasEntries.map((g) => (
                  <div
                    key={g.key}
                    className="rounded-lg bg-slate-50 border border-slate-100 px-1.5 py-1.5"
                  >
                    <span className="block text-[11px] font-medium text-slate-500">{g.label}</span>
                    <span className="mt-0.5 block text-xs font-bold text-slate-900 tabular-nums">
                      {g.reading ? g.reading.value.toFixed(0) : '—'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between gap-2">
            <span>
              CO<sub>2</sub>:{' '}
              {kpis?.gases.CO2 ? (
                `${kpis.gases.CO2.value} ${kpis.gases.CO2.unit}`
              ) : (
                <>
                  ยังไม่มีเซนเซอร์ CO<sub>2</sub>
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('air')}
              className="font-semibold text-[#15803D] hover:underline whitespace-nowrap"
            >
              ดูรายละเอียด
            </button>
          </div>
        </div>

        {/* Card 6: Temperature */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">6. อุณหภูมิพื้นที่ตำบลฉลอง</p>
              <div className="mt-2 flex items-baseline gap-2">
                {kpis?.temperature.status === 'CONNECTED' && kpis.temperature.value !== undefined ? (
                  <>
                    <span className="text-3xl font-bold text-slate-900 tabular-nums">
                      {kpis.temperature.value.toFixed(1)}
                    </span>
                    <span className="text-sm text-slate-500">°C</span>
                  </>
                ) : (
                  <span className="text-xl font-semibold text-slate-500">ไม่มีข้อมูล</span>
                )}
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center text-[#0B3B24] shrink-0">
              <Thermometer className="h-5 w-5" />
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
            <p className="text-slate-700 font-medium tabular-nums">
              ต่ำสุด {kpis?.temperature.tempMinC?.toFixed(1) ?? '—'}°C · สูงสุด{' '}
              {kpis?.temperature.tempMaxC?.toFixed(1) ?? '—'}°C · ความชื้น{' '}
              {kpis?.temperature.humidityPct ?? '—'}%
            </p>
            <p>
              {kpis?.temperature.sourceName ?? 'Open-Meteo ECMWF'} ·{' '}
              {formatThaiDateTime(kpis?.temperature.measuredAt)}
            </p>
          </div>
        </div>
      </div>

      {/* 14-Day Comparative Chart */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">
              กราฟเปรียบเทียบข้อมูลย้อนหลัง 14 วัน
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              ข้อมูลจริงจากฐานข้อมูล PostgreSQL สำหรับตำบลฉลอง จังหวัดภูเก็ต
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100">
            {[
              {
                id: 'dust',
                label: (
                  <span>
                    PM<sub>2.5</sub> &amp; PM<sub>10</sub>
                  </span>
                ),
              },
              { id: 'temperature', label: 'อุณหภูมิ (°C)' },
              { id: 'gases', label: 'ก๊าซมลพิษ' },
              { id: 'traffic', label: 'ปริมาณรถยนต์' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChartMetric(tab.id as ChartMetric)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  chartMetric === tab.id
                    ? 'bg-white text-[#0B3B24] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="h-72 w-full">
          {chartMetric === 'traffic' ? (
            (data?.trend14Days ?? []).some((d) => d.vehicles !== null || d.vehiclesTest !== null) ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.trend14Days ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#64748B' }} />
                  <Tooltip />
                  <Bar
                    dataKey="vehicles"
                    name="รถยนต์ตรวจจับจริง/AI (คัน)"
                    fill="#16A34A"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="vehiclesTest"
                    name="ข้อมูลทดสอบ (คัน)"
                    fill="#94A3B8"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center border border-dashed border-slate-200 rounded-xl p-6">
                <p className="text-sm font-medium text-slate-700">
                  ยังไม่มีข้อมูลประวัติจำนวนรถยนต์ในช่วง 14 วัน
                </p>
                <p className="mt-1 text-xs text-slate-500 max-w-md">
                  ระบบจะไม่สร้างตัวเลขการจราจรจำลอง สามารถไปที่เมนู Smart Traffic เพื่อวิเคราะห์ภาพ CCTV ด้วย AI หรือส่งค่าจากกล้องจริงผ่าน REST API
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('traffic')}
                  className="mt-3 rounded-lg bg-[#0B3B24] px-4 py-2 text-xs font-semibold text-white hover:bg-[#104E31]"
                >
                  ไปยังระบบ Smart Traffic
                </button>
              </div>
            )
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.trend14Days ?? []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 12, fill: '#64748B' }} />
                <Tooltip />
                {chartMetric === 'dust' && (
                  <>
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
                  </>
                )}
                {chartMetric === 'temperature' && (
                  <Area
                    type="monotone"
                    dataKey="temperature"
                    name="อุณหภูมิเฉลี่ย (°C)"
                    stroke="#EA580C"
                    fill="#FB923C"
                    fillOpacity={0.2}
                    strokeWidth={2}
                  />
                )}
                {chartMetric === 'gases' && (
                  <>
                    <Area
                      type="monotone"
                      dataKey="o3"
                      name="O₃ (µg/m³)"
                      stroke="#0B3B24"
                      fill="#16A34A"
                      fillOpacity={0.16}
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="no2"
                      name="NO₂ (µg/m³)"
                      stroke="#2563EB"
                      fill="#3B82F6"
                      fillOpacity={0.14}
                      strokeWidth={2}
                    />
                  </>
                )}
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
};
