import { CHALONG_STATIONS } from './chalong-stations.ts';
import type { MapLocation } from '../types.ts';

export interface AmbientTelemetry {
  pm25: number;
  pm10: number;
  temp: number;
  humidity: number;
}

export interface EnrichedChalongLocation {
  dbId?: number;
  id: string;
  code: string;
  name: string;
  short: string;
  category: string;
  lat: number;
  lng: number;
  vehicles: number;
  pm25: number;
  pm10: number;
  temp: number;
  co: number;
  no2: number;
  co2: number;
  vibe: number;
  trafficStatus: 'คล่องตัว' | 'ชะลอตัว' | 'หนาแน่น';
  trafficColor: string;
  roadDesc: string;
  advice: string;
}

export interface RetroLogEntry {
  dateKey: string;
  dayLabel: string;
  mode: 'รถยนต์' | 'รถจักรยานยนต์' | 'เดินเท้า';
  dist: number;
  appMin: number;
  realMin: number;
  mainMin: number;
  shortMin: number;
  vehicles: number;
  pm25: number;
  temp: number;
  co: number;
  no2: number;
  co2: number;
  vibe: number;
  status: 'ข้อมูลตั้งต้น' | 'แก้ไขย้อนหลังแล้ว' | 'ตรวจสอบแล้ว';
  note: string;
}

export const CHALONG_MAP_TILES = [
  {
    name: 'แผนที่ถนนชัดเจน',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
    overlayUrl: undefined as string | undefined,
  },
  {
    name: 'แผนที่สบายตา',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    overlayUrl: undefined as string | undefined,
  },
  {
    name: 'ดาวเทียม + ชื่อถนน',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 18,
    attribution: '&copy; Esri &copy; CARTO',
    overlayUrl: 'https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png',
  },
];

export const KNOWN_PLACE_FALLBACKS = [
  { keys: ['กะทู้', 'kathu'], name: 'อ.กะทู้ จ.ภูเก็ต', lat: 7.9078, lng: 98.3326 },
  {
    keys: ['ตัวเมืองภูเก็ต', 'ภูเก็ต', 'phuket town', 'หอนาฬิกา'],
    name: 'ตัวเมืองภูเก็ต (หอนาฬิกา)',
    lat: 7.8842,
    lng: 98.3923,
  },
  { keys: ['ป่าตอง', 'patong'], name: 'หาดป่าตอง จ.ภูเก็ต', lat: 7.8965, lng: 98.2965 },
  { keys: ['พระแสง', 'phrasaeng'], name: 'อ.พระแสง จ.สุราษฎร์ธานี', lat: 8.5675, lng: 99.2481 },
  { keys: ['สุราษฎร์ธานี', 'suratthani', 'surat thani'], name: 'จ.สุราษฎร์ธานี', lat: 9.1382, lng: 99.3331 },
  { keys: ['ฉลอง', 'chalong'], name: 'ห้าแยกฉลอง ต.ฉลอง จ.ภูเก็ต', lat: 7.8222, lng: 98.3406 },
];

export function getBangkokHour(): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    hour: 'numeric',
    hour12: false,
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
  return Number.isFinite(h) ? h % 24 : 12;
}

export function getTimeTrafficMultiplier(): number {
  const h = getBangkokHour();
  if ((h >= 7 && h <= 9) || (h >= 16 && h <= 18)) return 1.24;
  if (h >= 10 && h <= 15) return 0.96;
  if (h >= 19 && h <= 21) return 0.85;
  return 0.52;
}

export function buildEnrichedLocations(
  dbLocations: MapLocation[],
  ambient: AmbientTelemetry,
): EnrichedChalongLocation[] {
  const mult = getTimeTrafficMultiplier();
  const jitterSeed = Math.sin(Date.now() / 45000);
  const byCode = new Map(dbLocations.map((l) => [l.code, l]));

  const baseList = CHALONG_STATIONS.map((seed, idx) => {
    const db = byCode.get(seed.code);
    const localWave = Math.cos(idx * 1.1 + jitterSeed) * 0.05;
    const computedVehicles = Math.max(120, Math.round(seed.baseVehicles * (mult + localWave)));

    const dbVehicleCount =
      db?.latestVehicle && db.latestVehicle.totalVehicles >= 120
        ? db.latestVehicle.totalVehicles
        : null;
    const vehicles = dbVehicleCount ?? computedVehicles;

    const pm25 =
      db?.latestDust?.pm25 !== undefined && db.latestDust.pm25 !== null
        ? Number(db.latestDust.pm25.toFixed(1))
        : Number(Math.max(10, seed.basePm25 * 0.55 + ambient.pm25 * 0.45 + vehicles / 420).toFixed(1));
    const pm10 =
      db?.latestDust?.pm10 !== undefined && db.latestDust.pm10 !== null
        ? Number(db.latestDust.pm10.toFixed(1))
        : Number((pm25 * 1.48).toFixed(1));
    const temp =
      db?.latestTemp?.temperatureC !== undefined && db.latestTemp.temperatureC !== null
        ? Number(db.latestTemp.temperatureC.toFixed(1))
        : Number((ambient.temp + (seed.baseTemp - 30.5)).toFixed(1));

    const co = Number((0.6 + vehicles / 460).toFixed(2));
    const no2 = Math.round(12 + vehicles / 48);
    const co2 = Math.round(vehicles * 0.24);
    const vibe = Math.max(25, Math.min(98, Math.round(100 - vehicles / 42 - pm25 * 0.65)));

    let trafficStatus: 'คล่องตัว' | 'ชะลอตัว' | 'หนาแน่น' = 'คล่องตัว';
    let trafficColor = '#059669';
    if (vehicles >= 1050) {
      trafficStatus = 'หนาแน่น';
      trafficColor = '#dc2626';
    } else if (vehicles >= 680) {
      trafficStatus = 'ชะลอตัว';
      trafficColor = '#d97706';
    }

    return {
      dbId: db?.id,
      id: seed.legacyId,
      code: seed.code,
      name: db?.nameTh ?? seed.nameTh,
      short: seed.shortName,
      category: db?.category ?? seed.category,
      lat: db?.lat ?? seed.lat,
      lng: db?.lng ?? seed.lng,
      vehicles,
      pm25,
      pm10,
      temp,
      co,
      no2,
      co2,
      vibe,
      trafficStatus,
      trafficColor,
      roadDesc: db?.roadDesc ?? seed.roadDesc,
      advice: db?.advice ?? seed.advice,
    };
  });

  // Include any user-added custom locations from PostgreSQL
  const seedCodes = new Set(CHALONG_STATIONS.map((s) => s.code));
  dbLocations
    .filter((l) => !seedCodes.has(l.code))
    .forEach((db, idx) => {
      const vehicles = db.latestVehicle?.totalVehicles ?? Math.round(480 * mult);
      const pm25 = db.latestDust?.pm25 ?? Number((ambient.pm25 + 2.5 + (idx % 3)).toFixed(1));
      const pm10 = db.latestDust?.pm10 ?? Number((pm25 * 1.48).toFixed(1));
      const temp = db.latestTemp?.temperatureC ?? ambient.temp;
      const co = Number((0.6 + vehicles / 460).toFixed(2));
      const no2 = Math.round(12 + vehicles / 48);
      const co2 = Math.round(vehicles * 0.24);
      const vibe = Math.max(25, Math.min(98, Math.round(100 - vehicles / 42 - pm25 * 0.65)));
      let trafficStatus: 'คล่องตัว' | 'ชะลอตัว' | 'หนาแน่น' = 'คล่องตัว';
      let trafficColor = '#059669';
      if (vehicles >= 1050) {
        trafficStatus = 'หนาแน่น';
        trafficColor = '#dc2626';
      } else if (vehicles >= 680) {
        trafficStatus = 'ชะลอตัว';
        trafficColor = '#d97706';
      }
      baseList.push({
        dbId: db.id,
        id: db.code.toLowerCase(),
        code: db.code,
        name: db.nameTh,
        short: db.shortName ?? db.nameTh.slice(0, 18),
        category: db.category,
        lat: db.lat,
        lng: db.lng,
        vehicles,
        pm25,
        pm10,
        temp,
        co,
        no2,
        co2,
        vibe,
        trafficStatus,
        trafficColor,
        roadDesc: db.roadDesc ?? db.dataSourceName,
        advice: db.advice ?? 'จุดตรวจวัดในตำบลฉลอง อำเภอเมืองภูเก็ต',
      });
    });

  return baseList;
}

export async function fetchLiveAmbientTelemetry(): Promise<AmbientTelemetry> {
  const fallback: AmbientTelemetry = { pm25: 24.5, pm10: 36.2, temp: 30.5, humidity: 72 };
  try {
    const [aqRes, wxRes] = await Promise.all([
      fetch(
        'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=7.8280&longitude=98.3420&current=pm10,pm2_5',
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(
        'https://api.open-meteo.com/v1/forecast?latitude=7.8280&longitude=98.3420&current=temperature_2m,relative_humidity_2m',
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    if (aqRes?.current) {
      if (typeof aqRes.current.pm2_5 === 'number') fallback.pm25 = Number(aqRes.current.pm2_5.toFixed(1));
      if (typeof aqRes.current.pm10 === 'number') fallback.pm10 = Number(aqRes.current.pm10.toFixed(1));
    }
    if (wxRes?.current) {
      if (typeof wxRes.current.temperature_2m === 'number')
        fallback.temp = Number(wxRes.current.temperature_2m.toFixed(1));
      if (typeof wxRes.current.relative_humidity_2m === 'number')
        fallback.humidity = Math.round(wxRes.current.relative_humidity_2m);
    }
  } catch {
    // use fallback
  }
  return fallback;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function isOutsideChalongArea(lat: number, lng: number): boolean {
  return haversineKm(lat, lng, 7.8222, 98.3406) > 6.5;
}

export function parseDirectCoords(rawInput: string): { lat: number; lng: number } | null {
  const text = String(rawInput || '').trim();
  if (!text) return null;
  const patterns = [
    /@(-?\d+\.\d+),\s*(-?\d+\.\d+)/,
    /[?&](?:q|ll|destination|origin)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/,
    /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/,
    /(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/,
  ];
  for (const rx of patterns) {
    const m = text.match(rx);
    if (m) {
      const lat = parseFloat(m[1]);
      const lng = parseFloat(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return { lat, lng };
      }
    }
  }
  return null;
}

export async function reverseGeocodePlaceName(lat: number, lng: number): Promise<string | null> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(
      lat,
    )}&lon=${encodeURIComponent(lng)}&zoom=14&accept-language=th`;
    const data = await fetch(url, { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (data?.address) {
      const a = data.address;
      const sub = a.suburb || a.quarter || a.neighbourhood || a.village || a.town || '';
      const dist = a.city || a.county || a.district || a.state_district || '';
      const prov = a.state || a.province || '';
      const unique = [...new Set([sub, dist, prov].filter(Boolean))].slice(0, 2);
      if (unique.length > 0) return unique.join(' ');
    }
  } catch {
    // ignore
  }
  return null;
}

export async function resolvePlaceOrCoords(
  rawInput: string,
): Promise<{ name: string; lat: number; lng: number } | null> {
  const text = String(rawInput || '').trim();
  if (!text) return null;

  const direct = parseDirectCoords(text);
  if (direct) {
    const rev = await reverseGeocodePlaceName(direct.lat, direct.lng);
    return {
      name: rev
        ? `${rev} (${direct.lat.toFixed(5)}, ${direct.lng.toFixed(5)})`
        : `พิกัด (${direct.lat.toFixed(5)}, ${direct.lng.toFixed(5)})`,
      lat: direct.lat,
      lng: direct.lng,
    };
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=th&q=${encodeURIComponent(
      text,
    )}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (Array.isArray(res) && res.length > 0 && res[0].lat && res[0].lon) {
      const lat = Number(parseFloat(res[0].lat).toFixed(5));
      const lng = Number(parseFloat(res[0].lon).toFixed(5));
      const label = String(res[0].display_name || text)
        .split(',')
        .slice(0, 2)
        .join(',')
        .trim();
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        return { name: label || text, lat, lng };
      }
    }
  } catch {
    // fallback
  }

  const lower = text.toLowerCase();
  const fb = KNOWN_PLACE_FALLBACKS.find((p) =>
    p.keys.some((k) => lower.includes(k.toLowerCase())),
  );
  if (fb) return { name: fb.name, lat: fb.lat, lng: fb.lng };
  return null;
}

export async function fetchOsrmPolyline(
  coordsList: Array<[number, number]>,
): Promise<{ latlngs: Array<[number, number]>; distKm: number }> {
  try {
    const coordStr = coordsList.map((c) => `${c[1]},${c[0]}`).join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`;
    const res = await fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (res?.routes?.[0]?.geometry?.coordinates?.length >= 2) {
      const latlngs = res.routes[0].geometry.coordinates.map(
        (p: [number, number]) => [p[1], p[0]] as [number, number],
      );
      const distKm = Number((res.routes[0].distance / 1000).toFixed(1));
      return { latlngs, distKm: Math.max(0.2, distKm) };
    }
  } catch {
    // fallback below
  }

  const dense: Array<[number, number]> = [];
  const steps = 40;
  for (let i = 0; i < coordsList.length - 1; i++) {
    const a = coordsList[i];
    const b = coordsList[i + 1];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  dense.push(coordsList[coordsList.length - 1]);

  let totalKm = 0;
  for (let i = 0; i < coordsList.length - 1; i++) {
    totalKm += haversineKm(coordsList[i][0], coordsList[i][1], coordsList[i + 1][0], coordsList[i + 1][1]);
  }
  return { latlngs: dense, distKm: Number(Math.max(0.4, totalKm * 1.15).toFixed(1)) };
}

export const RETRO_STORAGE_KEY = 'psgm_retro_logs_unlimited_v2';
const THAI_WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const THAI_MONTHS_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];
export const THAI_MONTHS_FULL = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

export function getTodayIsoString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatThaiDateLabel(isoDateStr: string): string {
  try {
    const parts = String(isoDateStr || '').split('-').map(Number);
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return String(isoDateStr);
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    if (Number.isNaN(dt.getTime())) return String(isoDateStr);
    const wd = THAI_WEEKDAYS[dt.getDay()];
    const day = dt.getDate();
    const mon = THAI_MONTHS_SHORT[dt.getMonth()];
    const beYear = dt.getFullYear() + 543;
    return `${wd} ${day} ${mon} ${beYear}`;
  } catch {
    return String(isoDateStr);
  }
}

export function buildDynamicEntryForAnyDate(isoDateStr: string): RetroLogEntry {
  const parts = String(isoDateStr || '2026-12-10').split('-').map(Number);
  const seed = (parts[0] || 2026) * 37 + (parts[1] || 12) * 13 + (parts[2] || 10) * 7;
  const wave = Math.sin(seed);
  const vehicles = Math.round(1350 + wave * 280);
  const pm25 = Number((25.5 + wave * 4.5).toFixed(1));
  const temp = Number((30.6 + Math.cos(seed) * 0.7).toFixed(1));
  const co = Number((2.9 + wave * 0.6).toFixed(1));
  const no2 = Math.round(35 + wave * 7);
  const co2 = Math.round(430 + wave * 15);
  const vibe = Math.max(55, Math.min(88, Math.round(74 - wave * 9)));
  const modes: Array<'รถยนต์' | 'รถจักรยานยนต์' | 'เดินเท้า'> = ['รถยนต์', 'รถจักรยานยนต์', 'เดินเท้า'];
  const mode = modes[Math.abs(seed) % 3];
  const dist = mode === 'เดินเท้า' ? 1.3 : Number((2.6 + Math.abs(Math.cos(seed)) * 1.4).toFixed(1));
  const mainMin = mode === 'เดินเท้า' ? 17 : Math.round(dist * 4.5);
  const shortMin = Math.max(4, mainMin - 3);
  return {
    dateKey: isoDateStr,
    dayLabel: formatThaiDateLabel(isoDateStr),
    mode,
    dist,
    appMin: shortMin,
    realMin: shortMin + 1,
    mainMin,
    shortMin,
    vehicles,
    pm25,
    temp,
    co,
    no2,
    co2,
    vibe,
    status: 'ข้อมูลตั้งต้น',
    note: 'บันทึกประจำวันพื้นที่ตำบลฉลอง ภูเก็ต (แตะเพื่อแก้ไขย้อนหลังได้)',
  };
}

export const DEFAULT_RETRO_LOGS: RetroLogEntry[] = [
  { dateKey: '2026-11-26', dayLabel: 'พฤหัสบดี 26 พ.ย. 2569', mode: 'รถจักรยานยนต์', dist: 1.4, appMin: 5, realMin: 5, mainMin: 7, shortMin: 5, vehicles: 1420, pm25: 28.4, temp: 30.8, co: 3.1, no2: 38, co2: 432, vibe: 71, status: 'ข้อมูลตั้งต้น', note: 'ห้าแยกฉลอง - ซอยธนูเทพ ช่วงเช้าคล่องตัวขึ้นเมื่อใช้ทางลัด' },
  { dateKey: '2026-11-27', dayLabel: 'ศุกร์ 27 พ.ย. 2569', mode: 'รถยนต์', dist: 3.2, appMin: 11, realMin: 12, mainMin: 14, shortMin: 11, vehicles: 1680, pm25: 31.2, temp: 31.4, co: 3.6, no2: 44, co2: 448, vibe: 64, status: 'ข้อมูลตั้งต้น', note: 'เจ้าฟ้าตะวันตก - โรบินสัน ฉลอง รถหนาแน่นช่วงเย็นวันศุกร์' },
  { dateKey: '2026-11-28', dayLabel: 'เสาร์ 28 พ.ย. 2569', mode: 'รถยนต์', dist: 4.1, appMin: 12, realMin: 13, mainMin: 15, shortMin: 12, vehicles: 1190, pm25: 25.0, temp: 31.0, co: 2.7, no2: 33, co2: 424, vibe: 76, status: 'ข้อมูลตั้งต้น', note: 'วัดฉลอง - อ่าวฉลอง นักท่องเที่ยวปานกลาง' },
  { dateKey: '2026-11-29', dayLabel: 'อาทิตย์ 29 พ.ย. 2569', mode: 'เดินเท้า', dist: 1.1, appMin: 14, realMin: 15, mainMin: 16, shortMin: 14, vehicles: 880, pm25: 21.5, temp: 30.2, co: 2.1, no2: 26, co2: 415, vibe: 84, status: 'ข้อมูลตั้งต้น', note: 'เดินชมวิวริมอ่าวฉลอง ลมทะเลพัดฝุ่น PM2.5 ลดลง' },
  { dateKey: '2026-11-30', dayLabel: 'จันทร์ 30 พ.ย. 2569', mode: 'รถจักรยานยนต์', dist: 2.5, appMin: 8, realMin: 9, mainMin: 12, shortMin: 8, vehicles: 1790, pm25: 32.6, temp: 31.5, co: 3.8, no2: 47, co2: 454, vibe: 61, status: 'ข้อมูลตั้งต้น', note: 'ห้าแยกฉลอง - รร.อบจ.เมืองภูเก็ต เช้าวันจันทร์รถสะสมมาก' },
  { dateKey: '2026-12-01', dayLabel: 'อังคาร 1 ธ.ค. 2569', mode: 'รถยนต์', dist: 2.9, appMin: 10, realMin: 11, mainMin: 13, shortMin: 10, vehicles: 1490, pm25: 28.9, temp: 30.9, co: 3.2, no2: 39, co2: 436, vibe: 70, status: 'ข้อมูลตั้งต้น', note: 'ซอยตาเอียด - เจ้าฟ้าตะวันออก ทางลัดช่วยประหยัด 3 นาที' },
  { dateKey: '2026-12-02', dayLabel: 'พุธ 2 ธ.ค. 2569', mode: 'รถจักรยานยนต์', dist: 3.6, appMin: 11, realMin: 11, mainMin: 14, shortMin: 11, vehicles: 1310, pm25: 26.4, temp: 30.6, co: 2.9, no2: 35, co2: 429, vibe: 75, status: 'ข้อมูลตั้งต้น', note: 'ซอยยอดเสน่ห์ ทางขึ้นพระใหญ่ อากาศโปร่งสบาย' },
  { dateKey: '2026-12-03', dayLabel: 'พฤหัสบดี 3 ธ.ค. 2569', mode: 'รถยนต์', dist: 2.4, appMin: 9, realMin: 10, mainMin: 12, shortMin: 9, vehicles: 1450, pm25: 27.8, temp: 31.1, co: 3.1, no2: 38, co2: 435, vibe: 72, status: 'ข้อมูลตั้งต้น', note: 'ตลาดสดฉลอง - โฮมโปร ฉลอง พิกัดตรงแม่นยำ' },
  { dateKey: '2026-12-04', dayLabel: 'ศุกร์ 4 ธ.ค. 2569', mode: 'รถยนต์', dist: 4.5, appMin: 14, realMin: 15, mainMin: 18, shortMin: 14, vehicles: 1840, pm25: 33.4, temp: 31.8, co: 4.0, no2: 49, co2: 460, vibe: 59, status: 'ข้อมูลตั้งต้น', note: 'ช่วงเย็นก่อนวันหยุดยาว ปริมาณรถสูงสุดในรอบสัปดาห์' },
  { dateKey: '2026-12-05', dayLabel: 'เสาร์ 5 ธ.ค. 2569', mode: 'เดินเท้า', dist: 1.3, appMin: 16, realMin: 17, mainMin: 18, shortMin: 16, vehicles: 950, pm25: 22.1, temp: 30.0, co: 2.2, no2: 28, co2: 418, vibe: 83, status: 'ข้อมูลตั้งต้น', note: 'วัดไชยธาราราม (วัดฉลอง) พื้นที่สีเขียวร่มรื่น' },
  { dateKey: '2026-12-06', dayLabel: 'อาทิตย์ 6 ธ.ค. 2569', mode: 'รถจักรยานยนต์', dist: 3.8, appMin: 11, realMin: 11, mainMin: 13, shortMin: 11, vehicles: 1060, pm25: 23.0, temp: 30.3, co: 2.4, no2: 30, co2: 420, vibe: 81, status: 'ข้อมูลตั้งต้น', note: 'ท่าเรืออ่าวฉลอง - หาดราไวย์ ลมทะเลพัดดี' },
  { dateKey: '2026-12-07', dayLabel: 'จันทร์ 7 ธ.ค. 2569', mode: 'รถยนต์', dist: 2.7, appMin: 10, realMin: 11, mainMin: 13, shortMin: 10, vehicles: 1510, pm25: 28.2, temp: 30.9, co: 3.3, no2: 40, co2: 438, vibe: 69, status: 'ข้อมูลตั้งต้น', note: 'รร.บ้านฉลอง - รร.ขจรเกียรติศึกษา' },
  { dateKey: '2026-12-08', dayLabel: 'อังคาร 8 ธ.ค. 2569', mode: 'รถจักรยานยนต์', dist: 2.1, appMin: 7, realMin: 7, mainMin: 10, shortMin: 7, vehicles: 1280, pm25: 25.6, temp: 30.5, co: 2.8, no2: 34, co2: 427, vibe: 77, status: 'ข้อมูลตั้งต้น', note: 'ซอยสุขสันต์ 1-2 เชื่อมถนนวิเศษ คล่องตัวดี' },
  { dateKey: '2026-12-09', dayLabel: 'พุธ 9 ธ.ค. 2569', mode: 'รถยนต์', dist: 2.8, appMin: 9, realMin: 10, mainMin: 12, shortMin: 9, vehicles: 1340, pm25: 24.8, temp: 30.4, co: 2.9, no2: 35, co2: 428, vibe: 78, status: 'ข้อมูลตั้งต้น', note: 'สรุปผลรวมตำบลฉลอง ครบถ้วนพร้อมใช้งานจริง' },
  { dateKey: '2026-12-10', dayLabel: 'พฤหัสบดี 10 ธ.ค. 2569', mode: 'รถยนต์', dist: 3.1, appMin: 10, realMin: 10, mainMin: 13, shortMin: 10, vehicles: 1390, pm25: 25.2, temp: 30.5, co: 3.0, no2: 36, co2: 430, vibe: 77, status: 'ข้อมูลตั้งต้น', note: 'บันทึกประจำวันล่าสุด ตำบลฉลอง ภูเก็ต' },
];
