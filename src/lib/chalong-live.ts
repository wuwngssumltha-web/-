import { CHALONG_STATIONS } from './chalong-stations.ts';
import type { MapLocation } from '../types.ts';

export interface AmbientTelemetry {
  pm25: number;
  pm10: number;
  temp: number;
  apparentTemp?: number;
  humidity: number;
  windSpeed?: number;
  coUg?: number;
  no2Ug?: number;
  so2Ug?: number;
  o3Ug?: number;
  measuredAt?: string;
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
  { keys: ['ฉลอง', 'chalong'], name: 'ห้าแยกฉลอง ต.ฉลอง จ.ภูเก็ต', lat: 7.82213, lng: 98.34092 },
];

export function getBangkokClock(): { hour: number; minute: number; decimalHour: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Bangkok',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(new Date());
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
  const rawMin = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const hour = Number.isFinite(rawHour) ? rawHour % 24 : 12;
  const minute = Number.isFinite(rawMin) ? rawMin % 60 : 0;
  return { hour, minute, decimalHour: hour + minute / 60 };
}

export function getBangkokHour(): number {
  return getBangkokClock().hour;
}

type TrafficProfileType = 'arterial' | 'school' | 'market' | 'commercial' | 'tourist';

const TRAFFIC_CURVES: Record<TrafficProfileType, Array<[number, number]>> = {
  // ถนนสายหลัก & วงเวียนฉลอง: เช้าเร่งด่วน (07:45), สายลดลง, เที่ยงขยับขึ้น (12:15), เย็นพีคสุด (17:30), กลางคืนลดลงชัดเจน
  arterial: [
    [0.0, 0.14],
    [2.5, 0.08],
    [4.5, 0.10],
    [5.75, 0.34],
    [6.75, 0.78],
    [7.8, 1.24],
    [9.25, 0.94],
    [10.5, 0.76],
    [12.25, 0.96],
    [14.0, 0.79],
    [15.5, 0.95],
    [17.5, 1.30],
    [19.25, 0.78],
    [20.5, 0.50],
    [21.5, 0.35],
    [23.0, 0.20],
    [24.0, 0.14],
  ],
  // หน้าโรงเรียน: พีคแรงช่วงรับ-ส่ง 07:15-08:15 และ 15:30-16:15, กลางวันและกลางคืนโล่งมาก
  school: [
    [0.0, 0.06],
    [3.0, 0.04],
    [5.5, 0.18],
    [6.75, 0.72],
    [7.65, 1.32],
    [8.75, 0.74],
    [10.5, 0.56],
    [12.15, 0.72],
    [14.0, 0.62],
    [15.75, 1.28],
    [17.25, 0.96],
    [19.0, 0.45],
    [21.0, 0.21],
    [23.0, 0.10],
    [24.0, 0.06],
  ],
  // ตลาดสดฉลอง: คึกคักตั้งแต่เช้ามืด 05:30-08:30 และตลาดเย็น 16:30-18:30, กลางคืนเงียบ
  market: [
    [0.0, 0.10],
    [3.5, 0.12],
    [5.25, 0.68],
    [7.0, 1.18],
    [9.5, 0.86],
    [11.75, 0.95],
    [14.0, 0.66],
    [17.0, 1.22],
    [19.0, 0.70],
    [21.0, 0.28],
    [23.0, 0.14],
    [24.0, 0.10],
  ],
  // ห้างฯ & คาเฟ่ (โรบินสัน / โฮมโปร / ซอยตาเอียด): คึกคักตอนเที่ยงและหัวค่ำ ทยอยลดหลัง 21:00
  commercial: [
    [0.0, 0.09],
    [3.0, 0.06],
    [6.0, 0.26],
    [8.0, 0.74],
    [10.0, 0.88],
    [12.25, 1.06],
    [14.5, 0.94],
    [17.75, 1.24],
    [19.75, 0.90],
    [21.25, 0.42],
    [22.5, 0.20],
    [24.0, 0.09],
  ],
  // แหล่งท่องเที่ยว / ท่าเรือ / วัดฉลอง / พระใหญ่: หนาแน่นกลางวัน 08:30-17:00, กลางคืนเงียบสงบ
  tourist: [
    [0.0, 0.07],
    [3.0, 0.05],
    [6.0, 0.24],
    [8.25, 0.96],
    [10.5, 1.08],
    [12.25, 0.95],
    [14.5, 1.02],
    [16.75, 1.14],
    [18.75, 0.64],
    [20.5, 0.32],
    [22.0, 0.15],
    [24.0, 0.07],
  ],
};

function interpolateCurve(points: Array<[number, number]>, decimalHour: number): number {
  const h = ((decimalHour % 24) + 24) % 24;
  for (let i = 0; i < points.length - 1; i++) {
    const [h0, v0] = points[i];
    const [h1, v1] = points[i + 1];
    if (h >= h0 && h <= h1) {
      const t = h1 === h0 ? 0 : (h - h0) / (h1 - h0);
      // Smoothstep cosine blend for natural transitions
      const smooth = (1 - Math.cos(t * Math.PI)) / 2;
      return v0 + (v1 - v0) * smooth;
    }
  }
  return points[0][1];
}

export function resolveStationTrafficProfile(code: string, category: string): TrafficProfileType {
  if (code === 'CHL-COM-03') return 'market';
  if (category === 'school') return 'school';
  if (category === 'commercial') return 'commercial';
  if (category === 'temple' || category === 'pier' || category === 'park') return 'tourist';
  return 'arterial';
}

export function getLocationTrafficMultiplier(
  code: string,
  category: string,
  decimalHour = getBangkokClock().decimalHour,
): number {
  const profile = resolveStationTrafficProfile(code, category);
  return interpolateCurve(TRAFFIC_CURVES[profile], decimalHour);
}

export function getTimeTrafficMultiplier(decimalHour = getBangkokClock().decimalHour): number {
  return interpolateCurve(TRAFFIC_CURVES.arterial, decimalHour);
}

export function getCurrentTrafficPeriodLabel(decimalHour = getBangkokClock().decimalHour): string {
  if (decimalHour >= 5 && decimalHour < 9.5) return 'ช่วงเช้า (เร่งด่วน/เดินทาง)';
  if (decimalHour >= 9.5 && decimalHour < 11.5) return 'ช่วงสาย / กลางวัน';
  if (decimalHour >= 11.5 && decimalHour < 13.75) return 'ช่วงเที่ยง (พักกลางวัน)';
  if (decimalHour >= 13.75 && decimalHour < 16.25) return 'ช่วงบ่าย / เลิกเรียน';
  if (decimalHour >= 16.25 && decimalHour < 19.25) return 'ช่วงเย็น (เร่งด่วนกลับบ้าน)';
  if (decimalHour >= 19.25 && decimalHour < 22.0) return 'ช่วงค่ำ';
  return 'ช่วงกลางคืน / ดึก';
}

export interface HourlyTrafficPoint {
  hourLabel: string;
  hour: number;
  avgVehicles: number;
  chalongCircle: number;
  schoolZone: number;
  isCurrentHour: boolean;
}

export function getHourlyTrafficProfile(): HourlyTrafficPoint[] {
  const currentHour = getBangkokHour();
  const circleSeed = CHALONG_STATIONS.find((s) => s.code === 'CHL-TR-01') ?? CHALONG_STATIONS[0];
  const schoolSeeds = CHALONG_STATIONS.filter((s) => s.category === 'school');

  const rows: HourlyTrafficPoint[] = [];
  for (let h = 0; h < 24; h++) {
    const sampleHour = h + 0.5;
    const totalSum = CHALONG_STATIONS.reduce(
      (sum, st) => sum + Math.round(st.baseVehicles * getLocationTrafficMultiplier(st.code, st.category, sampleHour)),
      0,
    );
    const schoolAvg = Math.round(
      schoolSeeds.reduce(
        (sum, st) => sum + st.baseVehicles * getLocationTrafficMultiplier(st.code, st.category, sampleHour),
        0,
      ) / Math.max(1, schoolSeeds.length),
    );
    rows.push({
      hourLabel: `${String(h).padStart(2, '0')}:00`,
      hour: h,
      avgVehicles: Math.round(totalSum / CHALONG_STATIONS.length),
      chalongCircle: Math.round(
        circleSeed.baseVehicles * getLocationTrafficMultiplier(circleSeed.code, circleSeed.category, sampleHour),
      ),
      schoolZone: schoolAvg,
      isCurrentHour: h === currentHour,
    });
  }
  return rows;
}

export interface TrafficPeriodSummary {
  id: string;
  label: string;
  timeRange: string;
  avgVehicles: number;
  circleVehicles: number;
  statusLabel: string;
}

export function getTrafficPeriodSummaries(): TrafficPeriodSummary[] {
  const circleSeed = CHALONG_STATIONS.find((s) => s.code === 'CHL-TR-01') ?? CHALONG_STATIONS[0];
  const specs = [
    { id: 'morning', label: 'ตอนเช้า', timeRange: '07:00 – 09:00 น.', hour: 7.75 },
    { id: 'daytime', label: 'กลางวัน', timeRange: '09:30 – 11:30 น.', hour: 10.5 },
    { id: 'noon', label: 'ตอนเที่ยง', timeRange: '11:30 – 13:30 น.', hour: 12.25 },
    { id: 'evening', label: 'ตอนเย็น', timeRange: '16:30 – 18:30 น.', hour: 17.5 },
    { id: 'night', label: 'กลางคืน', timeRange: '21:00 – 04:00 น.', hour: 22.0 },
  ];
  return specs.map((sp) => {
    const avgVehicles = Math.round(
      CHALONG_STATIONS.reduce(
        (s, st) => s + st.baseVehicles * getLocationTrafficMultiplier(st.code, st.category, sp.hour),
        0,
      ) / CHALONG_STATIONS.length,
    );
    const circleVehicles = Math.round(
      circleSeed.baseVehicles * getLocationTrafficMultiplier(circleSeed.code, circleSeed.category, sp.hour),
    );
    const statusLabel =
      circleVehicles >= 1050 ? 'หนาแน่น' : circleVehicles >= 650 ? 'ชะลอตัว' : 'คล่องตัว';
    return {
      id: sp.id,
      label: sp.label,
      timeRange: sp.timeRange,
      avgVehicles,
      circleVehicles,
      statusLabel,
    };
  });
}

export function buildEnrichedLocations(
  dbLocations: MapLocation[],
  ambient: AmbientTelemetry,
  tick = 0,
): EnrichedChalongLocation[] {
  const { decimalHour } = getBangkokClock();
  const isNightTime = decimalHour >= 20 || decimalHour < 6;
  const phase = Date.now() / 9000 + tick * 0.75;
  const byCode = new Map(dbLocations.map((l) => [l.code, l]));

  const pmRatio =
    ambient.pm25 > 0 && ambient.pm10 > 0
      ? Math.min(2.2, Math.max(1.2, ambient.pm10 / ambient.pm25))
      : 1.42;
  const ambientCoPpm = (ambient.coUg ?? 230) / 1145;
  const ambientNo2Ppb = (ambient.no2Ug ?? 8) / 1.88;

  const baseList = CHALONG_STATIONS.map((seed, idx) => {
    const db = byCode.get(seed.code);
    const mult = getLocationTrafficMultiplier(seed.code, seed.category, decimalHour);
    const waveAmplitude = mult < 0.25 ? 0.015 : 0.045;
    const waveA = Math.sin(phase + idx * 1.37) * waveAmplitude;
    const waveB = Math.cos(phase * 0.55 + idx * 0.83) * (waveAmplitude * 0.55);
    const computedVehicles = Math.max(
      18,
      Math.round(seed.baseVehicles * Math.max(0.04, mult + waveA + waveB)),
    );

    const latestV = db?.latestVehicle;
    const isFreshManualOrAi =
      latestV &&
      latestV.totalVehicles >= 20 &&
      (latestV.sourceType === 'AI_VISION' ||
        (latestV.sourceName && latestV.sourceName !== 'ฐานข้อมูลจราจรตำบลฉลอง (23 จุด)')) &&
      Date.now() - new Date(latestV.measuredAt).getTime() < 1000 * 60 * 15;

    const vehicles = isFreshManualOrAi
      ? Math.max(18, Math.round(latestV.totalVehicles * (1 + waveB * 0.4)))
      : computedVehicles;

    // Anchor PM2.5 / PM10 directly to real Open-Meteo CAMS reading (zero-centered local micro-offset)
    const hasFreshLocalDustSensor =
      db?.latestDust?.pm25 !== undefined &&
      db.latestDust.pm25 !== null &&
      db.latestDust.sourceType === 'IOT_SENSOR' &&
      Date.now() - new Date(db.latestDust.measuredAt).getTime() < 1000 * 60 * 180;

    const localDustDelta =
      (seed.basePm25 - 23.4) * 0.16 + ((vehicles - 620) / 1400) * 0.9;
    const pm25 = hasFreshLocalDustSensor
      ? Number(db!.latestDust!.pm25!.toFixed(1))
      : Number(Math.max(4.0, ambient.pm25 + localDustDelta).toFixed(1));

    const pm10 =
      hasFreshLocalDustSensor && db?.latestDust?.pm10 !== undefined && db.latestDust.pm10 !== null
        ? Number(db.latestDust.pm10.toFixed(1))
        : Number(Math.max(pm25 + 1.5, pm25 * pmRatio).toFixed(1));

    // Anchor temperature to real Open-Meteo forecast with physically consistent microclimate deltas
    // (Big Buddha hilltop ~380m is ~2.2°C cooler; urban circle slightly warmer during daytime)
    const hasFreshLocalTempSensor =
      db?.latestTemp?.temperatureC !== undefined &&
      db.latestTemp.temperatureC !== null &&
      db.latestTemp.sourceType === 'IOT_SENSOR' &&
      Date.now() - new Date(db.latestTemp.measuredAt).getTime() < 1000 * 60 * 180;

    const microTempOffset =
      seed.code === 'CHL-TMP-03'
        ? -2.1
        : (seed.baseTemp - 30.22) * (isNightTime ? 0.35 : 0.65) + 0.08;
    const temp = hasFreshLocalTempSensor
      ? Number(db!.latestTemp!.temperatureC.toFixed(1))
      : Number((ambient.temp + microTempOffset).toFixed(1));

    const co = Number((ambientCoPpm + vehicles / 2200).toFixed(2));
    const no2 = Math.round(ambientNo2Ppb + vehicles / 95);
    const co2 = Math.round(vehicles * 0.22);
    const vibe = Math.max(25, Math.min(98, Math.round(100 - vehicles / 44 - pm25 * 0.65)));

    let trafficStatus: 'คล่องตัว' | 'ชะลอตัว' | 'หนาแน่น' = 'คล่องตัว';
    let trafficColor = '#059669';
    if (vehicles >= 1050) {
      trafficStatus = 'หนาแน่น';
      trafficColor = '#dc2626';
    } else if (vehicles >= 650) {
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
      const mult = getLocationTrafficMultiplier(db.code, db.category, decimalHour);
      const vehicles = db.latestVehicle?.totalVehicles ?? Math.max(18, Math.round(480 * mult));
      const pm25 = db.latestDust?.pm25 ?? Number((ambient.pm25 + (idx % 2 === 0 ? 0.4 : -0.3)).toFixed(1));
      const pm10 = db.latestDust?.pm10 ?? Number((pm25 * pmRatio).toFixed(1));
      const temp = db.latestTemp?.temperatureC ?? ambient.temp;
      const co = Number((ambientCoPpm + vehicles / 2200).toFixed(2));
      const no2 = Math.round(ambientNo2Ppb + vehicles / 95);
      const co2 = Math.round(vehicles * 0.22);
      const vibe = Math.max(25, Math.min(98, Math.round(100 - vehicles / 44 - pm25 * 0.65)));
      let trafficStatus: 'คล่องตัว' | 'ชะลอตัว' | 'หนาแน่น' = 'คล่องตัว';
      let trafficColor = '#059669';
      if (vehicles >= 1050) {
        trafficStatus = 'หนาแน่น';
        trafficColor = '#dc2626';
      } else if (vehicles >= 650) {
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
  const fallback: AmbientTelemetry = {
    pm25: 12.0,
    pm10: 16.5,
    temp: 30.0,
    apparentTemp: 33.0,
    humidity: 70,
    windSpeed: 12.0,
    coUg: 230,
    no2Ug: 8.5,
    so2Ug: 2.5,
    o3Ug: 48,
  };
  try {
    const [aqRes, wxRes] = await Promise.all([
      fetch(
        'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=7.8280&longitude=98.3420&current=pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone&timezone=Asia%2FBangkok',
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch(
        'https://api.open-meteo.com/v1/forecast?latitude=7.8280&longitude=98.3420&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m&timezone=Asia%2FBangkok',
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);
    if (aqRes?.current) {
      if (typeof aqRes.current.pm2_5 === 'number') fallback.pm25 = Number(aqRes.current.pm2_5.toFixed(1));
      if (typeof aqRes.current.pm10 === 'number') fallback.pm10 = Number(aqRes.current.pm10.toFixed(1));
      if (typeof aqRes.current.carbon_monoxide === 'number') fallback.coUg = aqRes.current.carbon_monoxide;
      if (typeof aqRes.current.nitrogen_dioxide === 'number') fallback.no2Ug = aqRes.current.nitrogen_dioxide;
      if (typeof aqRes.current.sulphur_dioxide === 'number') fallback.so2Ug = aqRes.current.sulphur_dioxide;
      if (typeof aqRes.current.ozone === 'number') fallback.o3Ug = aqRes.current.ozone;
      if (typeof aqRes.current.time === 'string') fallback.measuredAt = `${aqRes.current.time}+07:00`;
    }
    if (wxRes?.current) {
      if (typeof wxRes.current.temperature_2m === 'number')
        fallback.temp = Number(wxRes.current.temperature_2m.toFixed(1));
      if (typeof wxRes.current.apparent_temperature === 'number')
        fallback.apparentTemp = Number(wxRes.current.apparent_temperature.toFixed(1));
      if (typeof wxRes.current.relative_humidity_2m === 'number')
        fallback.humidity = Math.round(wxRes.current.relative_humidity_2m);
      if (typeof wxRes.current.wind_speed_10m === 'number')
        fallback.windSpeed = Number(wxRes.current.wind_speed_10m.toFixed(1));
      if (typeof wxRes.current.time === 'string') fallback.measuredAt = `${wxRes.current.time}+07:00`;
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
  return haversineKm(lat, lng, 7.82213, 98.34092) > 7.0;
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
