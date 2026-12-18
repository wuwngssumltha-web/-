import type { EnrichedChalongLocation } from './chalong-live.ts';
import { haversineKm } from './chalong-live.ts';

export type NavTravelMode = 'car' | 'motorcycle' | 'walk';

export interface RouteStepItem {
  instruction: string;
  maneuver: string;
  distanceMeters: number;
  durationSec: number;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
}

export interface ComputedRouteOption {
  label: string;
  latlngs: Array<[number, number]>;
  distKm: number;
  minutes: number;
  steps: RouteStepItem[];
  googleRoute: google.maps.routes.Route | null;
  warnings: string[];
}

export interface OriginPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export function toLatLngTuple(
  pt:
    | google.maps.LatLng
    | google.maps.LatLngLiteral
    | google.maps.LatLngAltitude
    | google.maps.LatLngAltitudeLiteral
    | null
    | undefined,
): [number, number] | null {
  if (!pt) return null;
  const rawLat = typeof (pt as google.maps.LatLng).lat === 'function'
    ? (pt as google.maps.LatLng).lat()
    : (pt as google.maps.LatLngLiteral).lat;
  const rawLng = typeof (pt as google.maps.LatLng).lng === 'function'
    ? (pt as google.maps.LatLng).lng()
    : (pt as google.maps.LatLngLiteral).lng;
  if (typeof rawLat !== 'number' || typeof rawLng !== 'number') return null;
  return [rawLat, rawLng];
}

export function extractRoutePathTuples(route: google.maps.routes.Route): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  if (route.path && route.path.length > 0) {
    for (const p of route.path) {
      const tuple = toLatLngTuple(p);
      if (tuple) pts.push(tuple);
    }
  }
  if (pts.length < 2 && route.legs && route.legs.length > 0) {
    for (const leg of route.legs) {
      if (leg.path) {
        for (const p of leg.path) {
          const tuple = toLatLngTuple(p);
          if (tuple) pts.push(tuple);
        }
      }
    }
  }
  return pts;
}

export function extractRouteSteps(
  route: google.maps.routes.Route,
  fallbackOrigin: OriginPoint,
  fallbackDest: EnrichedChalongLocation,
): RouteStepItem[] {
  const steps: RouteStepItem[] = [];
  const legs = route.legs ?? [];
  for (const leg of legs) {
    for (const st of leg.steps ?? []) {
      const start = toLatLngTuple(st.startLocation) ?? [fallbackOrigin.lat, fallbackOrigin.lng];
      const end = toLatLngTuple(st.endLocation) ?? [fallbackDest.lat, fallbackDest.lng];
      steps.push({
        instruction: st.instructions?.trim() || 'ตรงไปตามเส้นทางบนถนน',
        maneuver: st.maneuver || 'STRAIGHT',
        distanceMeters: Math.round(st.distanceMeters ?? 0),
        durationSec: Math.round((st.staticDurationMillis ?? 0) / 1000),
        startLat: start[0],
        startLng: start[1],
        endLat: end[0],
        endLng: end[1],
      });
    }
  }
  if (steps.length === 0) {
    const distM = Math.round(route.distanceMeters ?? haversineKm(fallbackOrigin.lat, fallbackOrigin.lng, fallbackDest.lat, fallbackDest.lng) * 1000);
    steps.push({
      instruction: `มุ่งหน้าสู่ ${fallbackDest.name}`,
      maneuver: 'DEPART',
      distanceMeters: distM,
      durationSec: Math.round((route.durationMillis ?? 180000) / 1000),
      startLat: fallbackOrigin.lat,
      startLng: fallbackOrigin.lng,
      endLat: fallbackDest.lat,
      endLng: fallbackDest.lng,
    });
  }
  return steps;
}

export function toGoogleTravelMode(mode: NavTravelMode): google.maps.TravelModeString {
  if (mode === 'walk') return 'WALKING';
  if (mode === 'motorcycle') return 'TWO_WHEELER';
  return 'DRIVING';
}

export function formatManeuverBadge(maneuver: string): { symbol: string; label: string } {
  const m = (maneuver || '').toUpperCase();
  if (m.includes('UTURN')) return { symbol: '↺', label: 'กลับรถ' };
  if (m.includes('SHARP_LEFT')) return { symbol: '↙', label: 'เลี้ยวซ้ายหักศอก' };
  if (m.includes('SLIGHT_LEFT')) return { symbol: '↖', label: 'ชิดซ้าย' };
  if (m.includes('LEFT')) return { symbol: '↰', label: 'เลี้ยวซ้าย' };
  if (m.includes('SHARP_RIGHT')) return { symbol: '↘', label: 'เลี้ยวขวาหักศอก' };
  if (m.includes('SLIGHT_RIGHT')) return { symbol: '↗', label: 'ชิดขวา' };
  if (m.includes('RIGHT')) return { symbol: '↱', label: 'เลี้ยวขวา' };
  if (m.includes('ROUNDABOUT')) return { symbol: '↻', label: 'เข้าวงเวียน' };
  if (m.includes('MERGE')) return { symbol: '⛙', label: 'เบี่ยงเข้าเลน' };
  if (m.includes('RAMP') || m.includes('FORK')) return { symbol: '⑂', label: 'แยกออก' };
  if (m.includes('DEPART')) return { symbol: '▶', label: 'ออกเดินทาง' };
  return { symbol: '↑', label: 'ตรงไป' };
}

export function formatMetersLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return 'ถึงจุดเลี้ยว';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} กม.`;
  return `${Math.round(meters)} ม.`;
}

export function pickTightLocalChalongVia(origin: OriginPoint, dest: EnrichedChalongLocation) {
  const midLat = (origin.lat + dest.lat) / 2;
  const midLng = (origin.lng + dest.lng) / 2;
  const tripDist = haversineKm(origin.lat, origin.lng, dest.lat, dest.lng);
  if (tripDist < 0.7) return null;

  const candidates = [
    { name: 'ซอยธนูเทพ (ทางลัดชุมชน)', lat: 7.83211, lng: 98.34374 },
    { name: 'ซอยตาเอียด (ทางลัดเชื่อมเจ้าฟ้า)', lat: 7.85296, lng: 98.34646 },
    { name: 'ซอยยอดเสน่ห์ (ทางลัดเลี่ยงเจ้าฟ้า)', lat: 7.8323, lng: 98.337 },
  ].filter(
    (c) =>
      haversineKm(origin.lat, origin.lng, c.lat, c.lng) > 0.35 &&
      haversineKm(dest.lat, dest.lng, c.lat, c.lng) > 0.35 &&
      haversineKm(midLat, midLng, c.lat, c.lng) < 3.5,
  );

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) =>
      haversineKm(midLat, midLng, a.lat, a.lng) - haversineKm(midLat, midLng, b.lat, b.lng),
  );
  return candidates[0];
}

export const GOOGLE_MAP_TYPES: Array<{ id: 'roadmap' | 'hybrid' | 'terrain'; name: string }> = [
  { id: 'roadmap', name: 'Google Maps ถนน & จราจร' },
  { id: 'hybrid', name: 'ดาวเทียม + ชื่อถนนจริง' },
  { id: 'terrain', name: 'ภูมิประเทศ (เขาฉลอง)' },
];
