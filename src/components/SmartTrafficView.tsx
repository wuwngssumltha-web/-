import React, { useEffect, useMemo, useState } from 'react';
import {
  Bus,
  Camera,
  Car,
  ClipboardPaste,
  Clock,
  Code2,
  Bike,
  Truck,
  Upload,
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
import { authFetch } from '../lib/firebase.ts';
import {
  formatThaiDateTime,
  getCongestionMeta,
  getSourceTypeLabel,
} from '../lib/formatters.ts';
import {
  getCurrentTrafficPeriodLabel,
  getHourlyTrafficProfile,
  getTrafficPeriodSummaries,
  type EnrichedChalongLocation,
} from '../lib/chalong-live.ts';
import type { TrafficStation, VehicleCountRecord } from '../types.ts';

interface SmartTrafficViewProps {
  liveLocations?: EnrichedChalongLocation[];
}

const SAMPLE_CCTV_FRAMES = [
  {
    id: 'circle',
    label: 'ภาพตัวอย่างทดสอบ: วงเวียนห้าแยกฉลอง',
    url: '/src/assets/images/cctv_chalong_circle_1797396770416.jpg',
    stationCode: 'TR-CHL-TR-01',
  },
  {
    id: 'pier',
    label: 'ภาพตัวอย่างทดสอบ: ถนนหน้าท่าเรืออ่าวฉลอง',
    url: '/src/assets/images/cctv_chalong_pier_road_1797396769810.jpg',
    stationCode: 'TR-CHL-TR-02',
  },
];

export const SmartTrafficView: React.FC<SmartTrafficViewProps> = ({ liveLocations = [] }) => {
  const [stations, setStations] = useState<TrafficStation[]>([]);
  const [history, setHistory] = useState<VehicleCountRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedStationId, setSelectedStationId] = useState<number>(0);
  const [previewUrl, setPreviewUrl] = useState<string>(SAMPLE_CCTV_FRAMES[0].url);
  const [uploadedBase64, setUploadedBase64] = useState<string | null>(null);
  const [uploadedMime, setUploadedMime] = useState<string>('image/jpeg');
  const [sourceMode, setSourceMode] = useState<'TEST_DATA' | 'AI_VISION'>('TEST_DATA');
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisMessage, setAnalysisMessage] = useState<string | null>(null);

  const [showApiForm, setShowApiForm] = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkSourceName, setBulkSourceName] = useState('ตารางข้อมูลจาก Gemini Share (ตำบลฉลอง)');
  const [bulkSourceType, setBulkSourceType] = useState<'LIVE_API' | 'TEST_DATA'>('LIVE_API');
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  const [ingestForm, setIngestForm] = useState({
    cars: '0',
    motorcycles: '0',
    buses: '0',
    trucks: '0',
    sourceName: 'Python YOLOv8 CCTV Pipeline',
    sourceType: 'LIVE_API' as 'LIVE_API' | 'TEST_DATA',
  });
  const [savingIngest, setSavingIngest] = useState(false);

  const fetchTraffic = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/traffic');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถโหลดข้อมูลจราจรได้');
      const list: TrafficStation[] = data.stations ?? [];
      setStations(list);
      setHistory(data.history ?? []);
      if (!selectedStationId && list.length > 0) {
        setSelectedStationId(list[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการโหลดข้อมูลจราจร');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchTraffic();
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadedBase64(reader.result);
        setUploadedMime(file.type || 'image/jpeg');
        setPreviewUrl(reader.result);
        setSourceMode('AI_VISION');
        setAnalysisMessage(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSelectSample = (sample: (typeof SAMPLE_CCTV_FRAMES)[number]) => {
    setUploadedBase64(null);
    setPreviewUrl(sample.url);
    setSourceMode('TEST_DATA');
    setAnalysisMessage(null);
    const matching = stations.find((s) => s.stationCode === sample.stationCode);
    if (matching) setSelectedStationId(matching.id);
  };

  const handleAnalyzeCctv = async () => {
    if (!selectedStationId) return;
    setAnalyzing(true);
    setError(null);
    setAnalysisMessage(null);
    try {
      let base64Payload = uploadedBase64;
      let mime = uploadedMime;

      if (!base64Payload) {
        const imgRes = await fetch(previewUrl);
        const blob = await imgRes.blob();
        mime = blob.type || 'image/jpeg';
        base64Payload = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์ภาพได้'));
          reader.readAsDataURL(blob);
        });
      }

      const res = await authFetch('/api/traffic/analyze-cctv', {
        method: 'POST',
        body: JSON.stringify({
          trafficStationId: selectedStationId,
          imageBase64: base64Payload,
          mimeType: mime,
          sourceMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'การวิเคราะห์ภาพล้มเหลว');

      const a = data.analysis;
      setAnalysisMessage(
        `ตรวจพบทั้งหมด ${a.totalVehicles} คัน (รถยนต์ ${a.cars}, จยย. ${a.motorcycles}, รถโดยสาร ${a.buses}, รถบรรทุก ${a.trucks}) · ${a.sceneSummaryTh}`,
      );
      await fetchTraffic();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถวิเคราะห์ภาพได้');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleManualIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStationId) return;
    setSavingIngest(true);
    setError(null);
    try {
      const res = await authFetch('/api/ingest/traffic', {
        method: 'POST',
        body: JSON.stringify({
          trafficStationId: selectedStationId,
          cars: Number(ingestForm.cars),
          motorcycles: Number(ingestForm.motorcycles),
          buses: Number(ingestForm.buses),
          trucks: Number(ingestForm.trucks),
          sourceName: ingestForm.sourceName,
          sourceType: ingestForm.sourceType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถบันทึกข้อมูลได้');
      setShowApiForm(false);
      await fetchTraffic();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลได้');
    } finally {
      setSavingIngest(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkText.trim()) return;
    setBulkImporting(true);
    setError(null);
    setBulkMessage(null);
    try {
      const res = await authFetch('/api/traffic/bulk-import', {
        method: 'POST',
        body: JSON.stringify({
          rawText: bulkText,
          sourceName: bulkSourceName,
          sourceType: bulkSourceType,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถนำเข้าจำนวนรถได้');
      setBulkMessage(`นำเข้าและบันทึกข้อมูลสำเร็จจำนวน ${data.importedCount} จุดในตำบลฉลอง`);
      setBulkText('');
      await fetchTraffic();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถนำเข้าข้อมูลจำนวนรถได้');
    } finally {
      setBulkImporting(false);
    }
  };

  const chartData = useMemo(() => {
    const byDay = new Map<
      string,
      { label: string; cars: number; motorcycles: number; buses: number; trucks: number }
    >();
    for (const row of history) {
      const day = row.measuredAt.slice(0, 10);
      const b = byDay.get(day) ?? {
        label: day.slice(5),
        cars: 0,
        motorcycles: 0,
        buses: 0,
        trucks: 0,
      };
      b.cars += row.cars;
      b.motorcycles += row.motorcycles;
      b.buses += row.buses;
      b.trucks += row.trucks;
      byDay.set(day, b);
    }
    return Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([, v]) => v);
  }, [history]);

  const hourlyProfile = useMemo(() => getHourlyTrafficProfile(), []);
  const periodSummaries = useMemo(() => getTrafficPeriodSummaries(), []);
  const currentPeriodLabel = getCurrentTrafficPeriodLabel();

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#15803D]">
            Smart Traffic Monitoring · AI Computer Vision
          </p>
          <h2 className="mt-1 text-xl font-bold text-slate-900">
            ระบบติดตามการจราจรและวิเคราะห์ภาพ CCTV อัจฉริยะ
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            แยกประเภท รถยนต์ · รถจักรยานยนต์ · รถโดยสาร · รถบรรทุก และแยกข้อมูลจริงออกจากภาพทดสอบอย่างชัดเจน
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowBulkImport(!showBulkImport);
              if (!showBulkImport) setShowApiForm(false);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0B3B24] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#104E31] whitespace-nowrap"
          >
            <ClipboardPaste className="h-4 w-4" />
            <span>{showBulkImport ? 'ซ่อนการนำเข้าจากตาราง/Gemini' : 'นำเข้าจำนวนรถจาก Gemini / ตาราง'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowApiForm(!showApiForm);
              if (!showApiForm) setShowBulkImport(false);
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Code2 className="h-4 w-4 text-[#0B3B24]" />
            <span>{showApiForm ? 'ซ่อนฟอร์มเชื่อมต่อ YOLO / API' : 'เชื่อมต่อกล้อง YOLO / REST API'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {bulkMessage && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-[#0B3B24]">
          {bulkMessage}
        </div>
      )}

      {showBulkImport && (
        <div className="rounded-2xl border border-emerald-200 bg-white p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              นำเข้าจำนวนรถจากลิงก์ Gemini Share หรือตารางข้อความในครั้งเดียว
            </h3>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              ลิงก์ <span className="font-mono text-slate-700">share.gemini.google</span> เป็นหน้าเว็บที่ต้องเปิดดูผ่านเบราว์เซอร์โดยตรง เซิร์ฟเวอร์ภายนอกไม่สามารถอ่านเนื้อหาอัตโนมัติได้ คุณสามารถคัดลอกข้อความ/ตารางจำนวนรถยนต์แต่ละจุดในตำบลฉลองมาวางด้านล่าง เพื่อให้ AI จับคู่สถานีและบันทึกลงฐานข้อมูล PostgreSQL ทันที
            </p>
          </div>

          <form onSubmit={handleBulkImport} className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                วางข้อความหรือตารางจำนวนรถยนต์แต่ละจุดในตำบลฉลอง
              </label>
              <textarea
                rows={5}
                required
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'ตัวอย่าง:\nวงเวียนห้าแยกฉลอง: รถยนต์ 185, จยย. 240, โดยสาร 12, บรรทุก 8\nหน้าโรงเรียนบ้านฉลอง: รถยนต์ 95, จยย. 130, โดยสาร 6, บรรทุก 2\nหน้า BCIS Phuket: รถยนต์ 140, จยย. 80, โดยสาร 10, บรรทุก 3'}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-900 font-sans focus:outline-none focus:ring-2 focus:ring-[#16A34A]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-xs text-slate-600 mb-1">ชื่อแหล่งที่มา</label>
                <input
                  type="text"
                  value={bulkSourceName}
                  onChange={(e) => setBulkSourceName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">ประเภทข้อมูล</label>
                <select
                  value={bulkSourceType}
                  onChange={(e) => setBulkSourceType(e.target.value as 'LIVE_API' | 'TEST_DATA')}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <option value="LIVE_API">ข้อมูลจริง (บันทึกสถานะเชื่อมต่อ)</option>
                  <option value="TEST_DATA">ข้อมูลทดสอบ / จำลอง (Test Data)</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={bulkImporting || !bulkText.trim()}
                className="rounded-xl bg-[#0B3B24] py-2.5 px-4 text-xs font-semibold text-white hover:bg-[#104E31] disabled:opacity-60"
              >
                {bulkImporting ? 'กำลังจับคู่และนำเข้าข้อมูล...' : 'ประมวลผลและบันทึกจำนวนรถทั้งหมด'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showApiForm && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
          <h3 className="text-base font-bold text-slate-900">
            เชื่อมต่อระบบตรวจจับภายนอก (Python + YOLO Object Detection / REST API)
          </h3>
          <p className="text-xs text-slate-600">
            ส่งข้อมูลการนับรถแบบเรียลไทม์เข้าสู่ endpoint{' '}
            <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">POST /api/ingest/traffic</code>{' '}
            หรือทดสอบบันทึกค่าจากแบบฟอร์มด้านล่าง
          </p>
          <form onSubmit={handleManualIngest} className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-600 mb-1">รถยนต์</label>
              <input
                type="number"
                min="0"
                value={ingestForm.cars}
                onChange={(e) => setIngestForm({ ...ingestForm, cars: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">จยย.</label>
              <input
                type="number"
                min="0"
                value={ingestForm.motorcycles}
                onChange={(e) => setIngestForm({ ...ingestForm, motorcycles: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">รถโดยสาร</label>
              <input
                type="number"
                min="0"
                value={ingestForm.buses}
                onChange={(e) => setIngestForm({ ...ingestForm, buses: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">รถบรรทุก</label>
              <input
                type="number"
                min="0"
                value={ingestForm.trucks}
                onChange={(e) => setIngestForm({ ...ingestForm, trucks: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">ประเภทข้อมูล</label>
              <select
                value={ingestForm.sourceType}
                onChange={(e) =>
                  setIngestForm({
                    ...ingestForm,
                    sourceType: e.target.value as 'LIVE_API' | 'TEST_DATA',
                  })
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
              >
                <option value="LIVE_API">ข้อมูลจริง (Live API)</option>
                <option value="TEST_DATA">ข้อมูลทดสอบ (Test)</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={savingIngest}
              className="rounded-xl bg-[#0B3B24] py-2.5 px-4 text-xs font-semibold text-white hover:bg-[#104E31] disabled:opacity-60"
            >
              {savingIngest ? 'กำลังบันทึก...' : 'ส่งข้อมูลเข้าฐานข้อมูล'}
            </button>
          </form>
        </div>
      )}

      {/* AI Computer Vision CCTV Analyzer */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-6 space-y-3">
          <div className="aspect-video w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-900">
            <img
              src={previewUrl}
              alt="ภาพกล้อง CCTV สำหรับวิเคราะห์ปริมาณรถยนต์ด้วย AI"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              โหมดแหล่งภาพ:{' '}
              <strong className="text-slate-800">
                {sourceMode === 'TEST_DATA'
                  ? 'ภาพตัวอย่างทดสอบ (Test Sample)'
                  : 'ภาพจากผู้ใช้งาน/กล้องจริง (AI Vision)'}
              </strong>
            </span>
          </div>
        </div>

        <div className="lg:col-span-6 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                วิเคราะห์ภาพกล้อง CCTV เพื่อนับจำนวนรถอัตโนมัติ (AI Vision)
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                อัปโหลดภาพจากกล้อง CCTV จริงหรือเลือกภาพตัวอย่างทดสอบเพื่อให้ AI จำแนกประเภทยานพาหนะและคำนวณความหนาแน่นจราจรลง PostgreSQL
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                เลือกจุดตรวจวัดจราจร
              </label>
              <select
                value={selectedStationId}
                onChange={(e) => setSelectedStationId(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900"
              >
                {stations.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.location?.nameTh ?? st.roadName} ({st.cameraName})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-700">เลือกภาพจากกล้องหรือภาพตัวอย่างทดสอบ</p>
              <div className="flex flex-wrap gap-2">
                {SAMPLE_CCTV_FRAMES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleSelectSample(sample)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                      previewUrl === sample.url
                        ? 'border-[#0B3B24] bg-emerald-50 text-[#0B3B24]'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {sample.label}
                  </button>
                ))}

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                  <Upload className="h-3.5 w-3.5 text-[#15803D]" />
                  <span>อัปโหลดภาพ CCTV จริง</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            {analysisMessage && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-[#0B3B24]">
                {analysisMessage}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={analyzing || !selectedStationId}
            onClick={handleAnalyzeCctv}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B3B24] py-3 text-sm font-semibold text-white hover:bg-[#104E31] disabled:opacity-60 transition-colors"
          >
            <Camera className="h-4 w-4" />
            <span>
              {analyzing
                ? 'กำลังประมวลผลภาพด้วย AI Computer Vision...'
                : 'วิเคราะห์และบันทึกจำนวนรถยนต์'}
            </span>
          </button>
        </div>
      </div>

      {/* 24-Hour Time-of-Day Realistic Traffic Comparison */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-[#15803D] inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              <span>โปรไฟล์จราจรตามช่วงเวลาจริง · ตอนนี้: {currentPeriodLabel}</span>
            </p>
            <h3 className="mt-0.5 text-base font-bold text-slate-900">
              ปริมาณรถตามช่วงเวลาในตำบลฉลอง (ตอนเช้า · กลางวัน · ตอนเที่ยง · ตอนเย็น · กลางคืน)
            </h3>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            เฉลี่ยทั้งตำบลตอนนี้{' '}
            <strong className="text-slate-900">
              {liveLocations.length
                ? Math.round(
                    liveLocations.reduce((s, l) => s + l.vehicles, 0) / liveLocations.length,
                  ).toLocaleString()
                : '—'}{' '}
              คัน/ชม.
            </strong>
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 tabular-nums">
          {periodSummaries.map((p) => {
            const isNow =
              (p.id === 'morning' && currentPeriodLabel.includes('เช้า')) ||
              (p.id === 'daytime' && currentPeriodLabel.includes('สาย')) ||
              (p.id === 'noon' && currentPeriodLabel.includes('เที่ยง')) ||
              (p.id === 'evening' && currentPeriodLabel.includes('เย็น')) ||
              (p.id === 'night' && (currentPeriodLabel.includes('กลางคืน') || currentPeriodLabel.includes('ค่ำ')));
            return (
              <div
                key={p.id}
                className={`rounded-xl border p-3 transition ${
                  isNow ? 'border-emerald-500 bg-emerald-50/70' : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-slate-800">{p.label}</span>
                  {isNow && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-600 text-white">
                      ขณะนี้
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-slate-500 mt-0.5">{p.timeRange}</p>
                <p className="mt-2 text-base font-extrabold text-slate-900">
                  {p.avgVehicles.toLocaleString()}{' '}
                  <span className="text-[11px] font-normal text-slate-500">คัน/ชม.</span>
                </p>
                <p className="text-[10px] text-slate-600 mt-0.5">
                  ห้าแยกฉลอง ~{p.circleVehicles.toLocaleString()} ({p.statusLabel})
                </p>
              </div>
            );
          })}
        </div>

        <div className="h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={hourlyProfile}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="hourLabel" tick={{ fontSize: 10, fill: '#64748B' }} interval={2} />
              <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
              <Tooltip />
              <Area
                type="monotone"
                dataKey="chalongCircle"
                name="ห้าแยกฉลอง (คัน/ชม.)"
                stroke="#DC2626"
                fill="#EF4444"
                fillOpacity={0.1}
                strokeWidth={2}
              />
              <Area
                type="monotone"
                dataKey="avgVehicles"
                name="เฉลี่ย 23 จุด ต.ฉลอง (คัน/ชม.)"
                stroke="#0B3B24"
                fill="#16A34A"
                fillOpacity={0.16}
                strokeWidth={2.5}
              />
              <Area
                type="monotone"
                dataKey="schoolZone"
                name="โซนหน้าโรงเรียน (คัน/ชม.)"
                stroke="#2563EB"
                fill="#3B82F6"
                fillOpacity={0.08}
                strokeWidth={1.8}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Station Cards Grid */}
      <div>
        <h3 className="text-base font-bold text-slate-900 mb-3">
          สถานะการจราจรแยกตามจุดตรวจวัด ({stations.length} จุด)
        </h3>
        {loading && !stations.length ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            กำลังโหลดข้อมูลจุดตรวจวัด...
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {stations.map((st) => {
              const record = st.latestAnyCount;
              const liveMatch = liveLocations.find(
                (l) => l.dbId === st.locationId || l.code === st.location?.code,
              );
              const liveTotal = liveMatch?.vehicles ?? record?.totalVehicles ?? 0;
              const carsCount = liveMatch
                ? Math.round(liveTotal * 0.54)
                : (record?.cars ?? 0);
              const motoCount = liveMatch
                ? Math.round(liveTotal * 0.39)
                : (record?.motorcycles ?? 0);
              const busCount = liveMatch
                ? Math.round(liveTotal * 0.03)
                : (record?.buses ?? 0);
              const truckCount = liveMatch
                ? Math.max(0, liveTotal - carsCount - motoCount - busCount)
                : (record?.trucks ?? 0);
              const liveLevel = liveMatch
                ? liveTotal >= 1050
                  ? 'red'
                  : liveTotal >= 650
                    ? 'orange'
                    : 'green'
                : (record?.congestionLevel ?? null);
              const meta = getCongestionMeta(liveLevel);
              return (
                <div
                  key={st.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-slate-500">
                          {st.stationCode} · {st.cameraName}
                        </p>
                        <h4 className="mt-0.5 text-base font-bold text-slate-900">
                          {st.location?.nameTh ?? st.roadName}
                        </h4>
                      </div>
                      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${meta.textClass} shrink-0`}>
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: meta.dotColor }}
                        />
                        {meta.shortLabel}
                      </span>
                    </div>

                    {record || liveMatch ? (
                      <>
                        <div className="mt-4 grid grid-cols-4 gap-2 text-center">
                          <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-100">
                            <Car className="h-4 w-4 mx-auto text-slate-600" />
                            <span className="mt-1 block text-sm font-bold text-slate-900 tabular-nums">
                              {carsCount.toLocaleString()}
                            </span>
                            <span className="text-[11px] text-slate-500">รถยนต์</span>
                          </div>
                          <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-100">
                            <Bike className="h-4 w-4 mx-auto text-slate-600" />
                            <span className="mt-1 block text-sm font-bold text-slate-900 tabular-nums">
                              {motoCount.toLocaleString()}
                            </span>
                            <span className="text-[11px] text-slate-500">จยย.</span>
                          </div>
                          <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-100">
                            <Bus className="h-4 w-4 mx-auto text-slate-600" />
                            <span className="mt-1 block text-sm font-bold text-slate-900 tabular-nums">
                              {busCount.toLocaleString()}
                            </span>
                            <span className="text-[11px] text-slate-500">โดยสาร</span>
                          </div>
                          <div className="rounded-xl bg-slate-50 p-2.5 border border-slate-100">
                            <Truck className="h-4 w-4 mx-auto text-slate-600" />
                            <span className="mt-1 block text-sm font-bold text-slate-900 tabular-nums">
                              {truckCount.toLocaleString()}
                            </span>
                            <span className="text-[11px] text-slate-500">บรรทุก</span>
                          </div>
                        </div>

                        <div className="mt-3 pt-3 border-t border-slate-100 text-xs text-slate-500 space-y-1">
                          <p className="text-slate-700 font-medium tabular-nums">
                            รวมทั้งหมด {liveTotal.toLocaleString()} คัน/ชม. ·{' '}
                            {record ? getSourceTypeLabel(record.sourceType) : 'ข้อมูลสดเรียลไทม์'}
                          </p>
                          <p>
                            {record
                              ? `${record.sourceName} · ${formatThaiDateTime(record.measuredAt)}`
                              : 'อัปเดตอัตราการจราจรตามช่วงเวลาเรียลไทม์'}
                          </p>
                        </div>
                      </>
                    ) : (
                      <div className="mt-4 rounded-xl border border-dashed border-slate-200 p-4 text-xs text-slate-500">
                        ยังไม่มีข้อมูลการนับรถสำหรับจุดนี้ (กล้อง CCTV ยังไม่เชื่อมต่อสด) — กดเลือกจุดนี้ในเครื่องมือ AI ด้านบนเพื่อวิเคราะห์ภาพ
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 14-Day Breakdown Chart */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <h3 className="text-base font-bold text-slate-900">
          กราฟเปรียบเทียบจำนวนรถแยกตามประเภท ย้อนหลัง 14 วัน
        </h3>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          รวบรวมจากข้อมูลการตรวจจับที่บันทึกไว้ในฐานข้อมูล
        </p>
        <div className="h-72 w-full">
          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748B' }} />
                <YAxis tick={{ fontSize: 12, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="cars" name="รถยนต์" stackId="a" fill="#0B3B24" />
                <Bar dataKey="motorcycles" name="รถจักรยานยนต์" stackId="a" fill="#16A34A" />
                <Bar dataKey="buses" name="รถโดยสาร" stackId="a" fill="#EAB308" />
                <Bar dataKey="trucks" name="รถบรรทุก" stackId="a" fill="#EA580C" />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
              ยังไม่มีบันทึกประวัติการนับรถในช่วง 14 วันที่ผ่านมา
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
