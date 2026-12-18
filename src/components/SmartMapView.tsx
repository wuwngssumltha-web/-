import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Car,
  ChevronDown,
  Cloud,
  Compass,
  Crosshair,
  GraduationCap,
  Layers,
  Leaf,
  List,
  MapPin,
  Navigation,
  PauseCircle,
  PlayCircle,
  Plus,
  Route as RouteIcon,
  Search,
  Shuffle,
  Tag,
  Thermometer,
  TrafficCone,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { ManeuverIcon } from './ManeuverIcon.tsx';
import { authFetch } from '../lib/firebase.ts';
import {
  computeBearingDeg,
  fetchOsrmPolyline,
  getTimeTrafficMultiplier,
  haversineKm,
  isOutsideChalongArea,
  resolvePlaceOrCoords,
  reverseGeocodePlaceName,
  type AmbientTelemetry,
  type EnrichedChalongLocation,
} from '../lib/chalong-live.ts';
import {
  GOOGLE_MAP_TYPES,
  extractRoutePathTuples,
  extractRouteSteps,
  formatManeuverBadge,
  formatMetersLabel,
  pickTightLocalChalongVia,
  toGoogleTravelMode,
  type ComputedRouteOption,
  type NavTravelMode,
  type OriginPoint,
  type RouteStepItem,
} from '../lib/google-maps-routes.ts';
import {
  isGmpQuotaError,
  useAutocompleteSuggestions,
} from '../lib/use-autocomplete-suggestions.ts';

type FilterMode = 'all' | 'traffic' | 'pm25' | 'temp' | 'gas' | 'vibe' | 'schools';

interface CustomPlacePin {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

type DrawerState =
  | { type: 'closed' }
  | { type: 'location'; locId: string }
  | { type: 'coord'; lat: number; lng: number }
  | { type: 'googlePlace'; place: CustomPlacePin }
  | { type: 'planner'; defaultKind: 'main' | 'shortcut'; preselectDestId?: string };

interface PreviewRouteBundle {
  activeKind: 'main' | 'shortcut';
  origin: OriginPoint;
  dest: { id: string; name: string; lat: number; lng: number; trafficStatus?: string };
  main: ComputedRouteOption;
  shortcut: ComputedRouteOption;
}

interface SmartMapViewProps {
  locations: EnrichedChalongLocation[];
  ambient: AmbientTelemetry;
  focusLocationId?: string | null;
  onClearFocusLocation?: () => void;
  onLocationsRefresh?: () => Promise<void>;
  onNotify?: (msg: string) => void;
}

const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) ?? '';
const CHALONG_CENTER = { lat: 7.828, lng: 98.342 };

function getMarkerBadgeText(loc: EnrichedChalongLocation, filter: FilterMode): string {
  if (filter === 'traffic') return `${loc.vehicles.toLocaleString()} คัน/ชม.`;
  if (filter === 'pm25') return `${loc.pm25} µg/m³`;
  if (filter === 'temp') return `${loc.temp} °C`;
  if (filter === 'gas') return `CO ${loc.co} ppm`;
  if (filter === 'vibe') return `${loc.vibe} คะแนน`;
  return `${loc.short} • ${loc.vehicles.toLocaleString()} คัน/ชม.`;
}

function isNonRetryableRouteError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('429') ||
    msg.includes('403') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('REQUEST_DENIED') ||
    msg.includes('INVALID_ARGUMENT')
  );
}

/**
 * Inner component rendered inside <APIProvider> so all hooks (useMap, useMapsLibrary) work safely.
 */
const SmartMapInner: React.FC<SmartMapViewProps> = ({
  locations,
  ambient,
  focusLocationId,
  onClearFocusLocation,
  onLocationsRefresh,
  onNotify,
}) => {
  const notify = useCallback(
    (msg: string) => {
      if (onNotify) onNotify(msg);
    },
    [onNotify],
  );

  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const placesLib = useMapsLibrary('places');

  const trafficLayerRef = useRef<google.maps.TrafficLayer | null>(null);
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const previewRouteRef = useRef<PreviewRouteBundle | null>(null);
  const lastFetchedRouteKeyRef = useRef<string | null>(null);
  const inFlightRouteRef = useRef<{
    key: string;
    promise: Promise<PreviewRouteBundle | null>;
  } | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTsRef = useRef<number>(0);

  const [mapTypeIdx, setMapTypeIdx] = useState(0);
  const [showTrafficLayer, setShowTrafficLayer] = useState(true);
  const [mapZoom, setMapZoom] = useState(14);
  const [activeFilter, setActiveFilter] = useState<FilterMode>('all');
  const [showMarkerPills, setShowMarkerPills] = useState(true);
  const [selectedLocId, setSelectedLocId] = useState<string | null>(null);
  const [customDestPlace, setCustomDestPlace] = useState<CustomPlacePin | null>(null);
  const [drawer, setDrawer] = useState<DrawerState>({ type: 'closed' });

  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  const autocompleteOptions = useMemo<Partial<google.maps.places.AutocompleteRequest>>(
    () => ({
      language: 'th',
      region: 'th',
      includedRegionCodes: ['th'],
      locationBias: {
        center: CHALONG_CENTER,
        radius: 30000,
      },
    }),
    [],
  );

  const {
    suggestions: googleSuggestions,
    isLoading: googleSearchLoading,
    resetSession: resetAutocompleteSession,
  } = useAutocompleteSuggestions(searchFocused ? searchQuery : '', autocompleteOptions);

  const [origin, setOrigin] = useState<OriginPoint>({
    id: 'chalong-circle',
    name: 'ห้าแยกฉลอง (Chalong Circle)',
    lat: 7.82213,
    lng: 98.34092,
  });
  const [destId, setDestId] = useState<string>('wat-chalong');
  const [travelMode, setTravelMode] = useState<NavTravelMode>('car');
  const [gmapsOriginText, setGmapsOriginText] = useState('');
  const [previewRoute, setPreviewRoute] = useState<PreviewRouteBundle | null>(null);
  const [calculatingRoute, setCalculatingRoute] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  // GPS Navigation HUD State
  const [gpsActive, setGpsActive] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [demoSpeed, setDemoSpeed] = useState<1 | 2 | 4>(1);
  const [followCamera, setFollowCamera] = useState(true);
  const [overviewMode, setOverviewMode] = useState(false);
  const [cameraHeading, setCameraHeading] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [showNavStepsSheet, setShowNavStepsSheet] = useState(false);
  const [isRerouting, setIsRerouting] = useState(false);
  const [gpsProgress, setGpsProgress] = useState(0);
  const [gpsSpeedKmh, setGpsSpeedKmh] = useState(0);
  const [gpsAccuracyM, setGpsAccuracyM] = useState<number | null>(null);
  const [gpsHasFix, setGpsHasFix] = useState(false);
  const [gpsPos, setGpsPos] = useState<{ lat: number; lng: number; bearing: number }>({
    lat: 7.82213,
    lng: 98.34092,
    bearing: 0,
  });

  const followCameraRef = useRef(true);
  const voiceEnabledRef = useRef(true);
  const lastSpokenKeyRef = useRef('');
  const lastRerouteTsRef = useRef(0);

  const gpsLiveRef = useRef<{
    lat: number | null;
    lng: number | null;
    heading: number | null;
    progress: number;
    latlngs: Array<[number, number]>;
    steps: RouteStepItem[];
    totalDistKm: number;
    totalMinutes: number;
    destName: string;
    demoMode: boolean;
    speedMult: number;
    travelMode: NavTravelMode;
  }>({
    lat: null,
    lng: null,
    heading: null,
    progress: 0,
    latlngs: [],
    steps: [],
    totalDistKm: 1,
    totalMinutes: 5,
    destName: '',
    demoMode: false,
    speedMult: 1,
    travelMode: 'car',
  });

  // Add new Chalong location modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [savingLoc, setSavingLoc] = useState(false);
  const [newLocForm, setNewLocForm] = useState({
    nameTh: '',
    category: 'school',
    lat: '7.83397',
    lng: '98.33811',
    hasTraffic: true,
    hasAir: true,
    hasTemperature: true,
    dataSourceName: 'จุดตรวจวัดภาคสนามตำบลฉลอง',
  });

  useEffect(() => {
    previewRouteRef.current = previewRoute;
  }, [previewRoute]);

  useEffect(() => {
    if (!searchFocused) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setSearchFocused(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSearchFocused(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [searchFocused]);

  const filteredLocations = useMemo(() => {
    if (activeFilter === 'schools') {
      return locations.filter((l) => l.category === 'school');
    }
    return locations;
  }, [locations, activeFilter]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return locations.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.short.toLowerCase().includes(q) ||
        l.roadDesc.toLowerCase().includes(q),
    );
  }, [locations, searchQuery]);

  const avgSummary = useMemo(() => {
    const count = locations.length || 1;
    return {
      pm25: (locations.reduce((s, l) => s + l.pm25, 0) / count).toFixed(1),
      temp: (locations.reduce((s, l) => s + l.temp, 0) / count).toFixed(1),
      vehicles: Math.round(locations.reduce((s, l) => s + l.vehicles, 0) / count),
    };
  }, [locations]);

  const selectedLocation = useMemo(
    () => (selectedLocId ? locations.find((l) => l.id === selectedLocId) ?? null : null),
    [locations, selectedLocId],
  );

  // Sync Google Traffic Layer
  useEffect(() => {
    if (!map) return;
    if (!trafficLayerRef.current) {
      trafficLayerRef.current = new google.maps.TrafficLayer();
    }
    trafficLayerRef.current.setMap(showTrafficLayer ? map : null);
    return () => {
      trafficLayerRef.current?.setMap(null);
    };
  }, [map, showTrafficLayer]);

  // Cleanup geolocation, voice synthesis, & animation frames on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  // Handle jump from Statistics view
  useEffect(() => {
    if (!focusLocationId) return;
    const found = locations.find((l) => l.id === focusLocationId);
    if (found) {
      setSelectedLocId(found.id);
      setDrawer({ type: 'location', locId: found.id });
      if (map) {
        map.panTo({ lat: found.lat, lng: found.lng });
        map.setZoom(15);
      }
    }
    onClearFocusLocation?.();
  }, [focusLocationId, locations, map, onClearFocusLocation]);

  // Render Route Preview Polylines natively via Google Maps Polyline in useRef
  useEffect(() => {
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || !previewRoute) return;

    const activeKind = previewRoute.activeKind;
    const chosen = previewRoute[activeKind] ?? previewRoute.main;
    const alt = activeKind === 'shortcut' ? previewRoute.main : previewRoute.shortcut;

    const created: google.maps.Polyline[] = [];
    const primaryStroke = activeKind === 'shortcut' ? '#f59e0b' : '#1a73e8';
    const casingStroke = activeKind === 'shortcut' ? '#92400e' : '#174ea6';

    // Draw inactive alternative route as subtle gray road line (Google Maps style)
    if (alt.latlngs.length >= 2) {
      const altCasing = new google.maps.Polyline({
        path: alt.latlngs.map(([lat, lng]) => ({ lat, lng })),
        strokeColor: '#475569',
        strokeOpacity: 0.45,
        strokeWeight: 7,
        zIndex: 35,
        map,
      });
      const altLine = new google.maps.Polyline({
        path: alt.latlngs.map(([lat, lng]) => ({ lat, lng })),
        strokeColor: '#cbd5e1',
        strokeOpacity: 0.9,
        strokeWeight: 4.5,
        zIndex: 40,
        map,
      });
      created.push(altCasing, altLine);
    }

    // Draw dark border casing underneath active navigation path
    if (chosen.latlngs.length >= 2) {
      const casingLine = new google.maps.Polyline({
        path: chosen.latlngs.map(([lat, lng]) => ({ lat, lng })),
        strokeColor: casingStroke,
        strokeOpacity: 0.95,
        strokeWeight: 11,
        zIndex: 55,
        map,
      });
      created.push(casingLine);
    }

    // Draw primary selected route using native Google Route.createPolylines() when available
    if (chosen.googleRoute) {
      const nativeLines = chosen.googleRoute.createPolylines();
      nativeLines.forEach((pl) => {
        pl.setOptions({
          strokeColor: primaryStroke,
          strokeOpacity: 1,
          strokeWeight: 7,
          zIndex: 60,
        });
        pl.setMap(map);
        created.push(pl);
      });
    } else if (chosen.latlngs.length >= 2) {
      const fallbackLine = new google.maps.Polyline({
        path: chosen.latlngs.map(([lat, lng]) => ({ lat, lng })),
        strokeColor: primaryStroke,
        strokeOpacity: 1,
        strokeWeight: 7,
        zIndex: 60,
        map,
      });
      created.push(fallbackLine);
    }

    polylinesRef.current = created;

    if (!gpsActive) {
      if (chosen.googleRoute?.viewport) {
        map.fitBounds(chosen.googleRoute.viewport, 65);
      } else if (chosen.latlngs.length >= 2) {
        const bounds = new google.maps.LatLngBounds();
        chosen.latlngs.forEach(([lat, lng]) => bounds.extend({ lat, lng }));
        map.fitBounds(bounds, 65);
      }
    }
  }, [map, previewRoute, gpsActive]);

  const computeModeDurationMinutes = useCallback(
    (distKm: number, isShortcut: boolean, mode: NavTravelMode) => {
      const speedMap: Record<NavTravelMode, number> = {
        car: isShortcut ? 34 : 28,
        motorcycle: isShortcut ? 40 : 34,
        walk: 4.8,
      };
      return Math.max(1, Math.round((distKm / speedMap[mode]) * 60));
    },
    [],
  );

  const resolveDestinationObject = useCallback(
    (dId: string): EnrichedChalongLocation | null => {
      if (customDestPlace && dId === customDestPlace.id) {
        const estVehicles = Math.max(25, Math.round(620 * getTimeTrafficMultiplier()));
        return {
          id: customDestPlace.id,
          code: customDestPlace.id.toUpperCase(),
          name: customDestPlace.name,
          short: customDestPlace.name.slice(0, 22),
          category: 'place',
          lat: customDestPlace.lat,
          lng: customDestPlace.lng,
          vehicles: estVehicles,
          pm25: ambient.pm25,
          pm10: ambient.pm10,
          temp: ambient.temp,
          co: Number((((ambient.coUg ?? 230) / 1145) + estVehicles / 2200).toFixed(2)),
          no2: Math.round(((ambient.no2Ug ?? 8) / 1.88) + estVehicles / 95),
          co2: Math.round(estVehicles * 0.22),
          vibe: 78,
          trafficStatus: estVehicles >= 1050 ? 'หนาแน่น' : estVehicles >= 650 ? 'ชะลอตัว' : 'คล่องตัว',
          trafficColor: estVehicles >= 1050 ? '#dc2626' : estVehicles >= 650 ? '#d97706' : '#059669',
          roadDesc: customDestPlace.address || 'สถานที่จาก Google Maps',
          advice: 'ใช้เส้นทางแนะนำจาก Google Maps Routes API',
        };
      }
      return locations.find((l) => l.id === dId) ?? locations[0] ?? null;
    },
    [customDestPlace, locations, ambient],
  );

  const calculateRoutePreview = useCallback(
    async (
      kind: 'main' | 'shortcut',
      customOrigin?: OriginPoint,
      customDestId?: string,
      customMode?: NavTravelMode,
    ): Promise<PreviewRouteBundle | null> => {
      const orig = customOrigin ?? origin;
      const dId = customDestId ?? destId;
      const mode = customMode ?? travelMode;
      const dest = resolveDestinationObject(dId);
      if (!dest) return null;

      const requestKey = `${orig.lat.toFixed(5)},${orig.lng.toFixed(5)}->${dest.lat.toFixed(5)},${dest.lng.toFixed(5)}:${mode}`;

      if (inFlightRouteRef.current?.key === requestKey) {
        const res = await inFlightRouteRef.current.promise;
        if (res) {
          setPreviewRoute({ ...res, activeKind: kind });
        }
        return res;
      }

      if (lastFetchedRouteKeyRef.current === requestKey && previewRouteRef.current) {
        const cached = { ...previewRouteRef.current, activeKind: kind };
        setPreviewRoute((prev) => (prev ? { ...prev, activeKind: kind } : prev));
        return cached;
      }

      setCalculatingRoute(true);
      setRouteError(null);

      const workPromise = (async (): Promise<PreviewRouteBundle | null> => {
        const via = pickTightLocalChalongVia(orig, dest);
        const gTravelMode = toGoogleTravelMode(mode);

        // 1. Try real Google Maps Routes API via JS SDK (routesLib.Route.computeRoutes)
        if (routesLib?.Route) {
          try {
            const buildReq = (
              reqMode: google.maps.TravelModeString,
              intermediates?: google.maps.routes.Waypoint[],
            ): google.maps.routes.ComputeRoutesRequest => ({
              origin: { lat: orig.lat, lng: orig.lng },
              destination: { lat: dest.lat, lng: dest.lng },
              ...(intermediates && intermediates.length > 0
                ? { intermediates }
                : { computeAlternativeRoutes: true }),
              travelMode: reqMode,
              ...(reqMode === 'DRIVING' || reqMode === 'TWO_WHEELER'
                ? { routingPreference: 'TRAFFIC_AWARE' }
                : {}),
              language: 'th',
              region: 'TH',
              fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
            });

            let effectiveMode = gTravelMode;
            let mainRes;
            try {
              mainRes = await routesLib.Route.computeRoutes(buildReq(effectiveMode));
            } catch (err) {
              // If TWO_WHEELER isn't supported for an out-of-province leg, fall back once to DRIVING (unless quota/403/400)
              if (effectiveMode === 'TWO_WHEELER' && !isNonRetryableRouteError(err)) {
                effectiveMode = 'DRIVING';
                mainRes = await routesLib.Route.computeRoutes(buildReq('DRIVING'));
              } else {
                throw err;
              }
            }

            const gMainRoute = mainRes.routes?.[0] ?? null;
            if (gMainRoute) {
              const mainLatlngs = extractRoutePathTuples(gMainRoute);
              const mainDistKm = Number(
                Math.max(0.2, (gMainRoute.distanceMeters ?? 500) / 1000).toFixed(1),
              );
              const mainMinutes = gMainRoute.durationMillis
                ? Math.max(1, Math.round(gMainRoute.durationMillis / 60000))
                : computeModeDurationMinutes(mainDistKm, false, mode);
              const mainSteps = extractRouteSteps(gMainRoute, orig, dest);

              const mainOption: ComputedRouteOption = {
                label: 'เส้นทางหลัก (Google Maps)',
                latlngs:
                  mainLatlngs.length >= 2
                    ? mainLatlngs
                    : [
                        [orig.lat, orig.lng],
                        [dest.lat, dest.lng],
                      ],
                distKm: mainDistKm,
                minutes: mainMinutes,
                steps: mainSteps,
                googleRoute: gMainRoute,
                warnings: gMainRoute.warnings ?? [],
              };

              // Compute bypass shortcut route via Chalong local alley OR Google alternative route
              let shortcutOption: ComputedRouteOption | null = null;

              if (via) {
                try {
                  const scRes = await routesLib.Route.computeRoutes(
                    buildReq(
                      effectiveMode,
                      [{ location: { lat: via.lat, lng: via.lng }, via: true }],
                    ),
                  );
                  const gShort = scRes.routes?.[0];
                  if (gShort) {
                    const scLatlngs = extractRoutePathTuples(gShort);
                    const scDistKm = Number(
                      Math.max(0.2, (gShort.distanceMeters ?? 500) / 1000).toFixed(1),
                    );
                    const rawScMin = gShort.durationMillis
                      ? Math.max(1, Math.round(gShort.durationMillis / 60000))
                      : computeModeDurationMinutes(scDistKm, true, mode);
                    if (scLatlngs.length >= 2 && scDistKm <= mainDistKm * 1.25) {
                      shortcutOption = {
                        label: `ลัดผ่าน ${via.name}`,
                        latlngs: scLatlngs,
                        distKm: scDistKm,
                        minutes: rawScMin,
                        steps: extractRouteSteps(gShort, orig, dest),
                        googleRoute: gShort,
                        warnings: gShort.warnings ?? [],
                      };
                    }
                  }
                } catch (scErr) {
                  if (isGmpQuotaError(scErr)) {
                    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
                  }
                }
              }

              if (!shortcutOption && mainRes.routes && mainRes.routes.length > 1) {
                const gAlt = mainRes.routes[1];
                const altLatlngs = extractRoutePathTuples(gAlt);
                const altDistKm = Number(
                  Math.max(0.2, (gAlt.distanceMeters ?? 500) / 1000).toFixed(1),
                );
                const altMin = gAlt.durationMillis
                  ? Math.max(1, Math.round(gAlt.durationMillis / 60000))
                  : computeModeDurationMinutes(altDistKm, true, mode);
                if (altLatlngs.length >= 2) {
                  shortcutOption = {
                    label: gAlt.description
                      ? `ทางเลือก: ${gAlt.description}`
                      : 'เส้นทางทางเลือก Google Maps',
                    latlngs: altLatlngs,
                    distKm: altDistKm,
                    minutes: altMin,
                    steps: extractRouteSteps(gAlt, orig, dest),
                    googleRoute: gAlt,
                    warnings: gAlt.warnings ?? [],
                  };
                }
              }

              if (!shortcutOption) {
                shortcutOption = {
                  ...mainOption,
                  label: via ? `เส้นทางแนะนำ (${via.name})` : 'เส้นทางเร็วที่สุดในขณะนี้',
                };
              }

              lastFetchedRouteKeyRef.current = requestKey;
              return {
                activeKind: kind,
                origin: orig,
                dest: {
                  id: dest.id,
                  name: dest.name,
                  lat: dest.lat,
                  lng: dest.lng,
                  trafficStatus: dest.trafficStatus,
                },
                main: mainOption,
                shortcut: shortcutOption,
              };
            }
          } catch (err) {
            if (isGmpQuotaError(err)) {
              window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
            }
            console.error('Google Route.computeRoutes error:', err);
            if (isNonRetryableRouteError(err)) {
              lastFetchedRouteKeyRef.current = requestKey;
              setRouteError('ไม่สามารถคำนวณเส้นทาง Google Maps ได้ชั่วคราว (ใช้เส้นทางถนนสำรองแทน)');
            }
          }
        }

        // 2. Fallback to OSRM road geometry if Routes API quota or network failed
        const mainGeom = await fetchOsrmPolyline([
          [orig.lat, orig.lng],
          [dest.lat, dest.lng],
        ]);
        const mainMinutes = computeModeDurationMinutes(mainGeom.distKm, false, mode);
        const fallbackSteps: RouteStepItem[] = [
          {
            instruction: `ออกเดินทางจาก ${orig.name.split('(')[0].trim()} มุ่งหน้าสู่ ${dest.name}`,
            maneuver: 'DEPART',
            distanceMeters: Math.round(mainGeom.distKm * 1000),
            durationSec: mainMinutes * 60,
            startLat: orig.lat,
            startLng: orig.lng,
            endLat: dest.lat,
            endLng: dest.lng,
          },
        ];

        let shortGeom = mainGeom;
        let shortLabel = 'เส้นทางแนะนำ';
        let shortViaUsed: { name: string; lat: number; lng: number } | null = null;
        if (via) {
          const candidate = await fetchOsrmPolyline([
            [orig.lat, orig.lng],
            [via.lat, via.lng],
            [dest.lat, dest.lng],
          ]);
          if (candidate.distKm <= mainGeom.distKm * 1.25) {
            shortGeom = candidate;
            shortLabel = `ลัดผ่าน ${via.name}`;
            shortViaUsed = via;
          }
        }
        const shortDistKm = Number(Math.max(0.2, shortGeom.distKm).toFixed(1));
        const shortMinutes = computeModeDurationMinutes(shortDistKm, Boolean(shortViaUsed), mode);
        const shortFallbackSteps: RouteStepItem[] = shortViaUsed
          ? [
              {
                instruction: `ออกเดินทางจาก ${orig.name.split('(')[0].trim()} มุ่งหน้าสู่ทางลัด ${shortViaUsed.name}`,
                maneuver: 'DEPART',
                distanceMeters: Math.round((shortDistKm * 1000) / 2),
                durationSec: Math.round((shortMinutes * 60) / 2),
                startLat: orig.lat,
                startLng: orig.lng,
                endLat: shortViaUsed.lat,
                endLng: shortViaUsed.lng,
              },
              {
                instruction: `ใช้เส้นทาง${shortLabel} ต่อไปยัง ${dest.name}`,
                maneuver: 'STRAIGHT',
                distanceMeters: Math.round((shortDistKm * 1000) / 2),
                durationSec: Math.round((shortMinutes * 60) / 2),
                startLat: shortViaUsed.lat,
                startLng: shortViaUsed.lng,
                endLat: dest.lat,
                endLng: dest.lng,
              },
            ]
          : fallbackSteps;

        lastFetchedRouteKeyRef.current = requestKey;
        return {
          activeKind: kind,
          origin: orig,
          dest: {
            id: dest.id,
            name: dest.name,
            lat: dest.lat,
            lng: dest.lng,
            trafficStatus: dest.trafficStatus,
          },
          main: {
            label: 'เส้นทางหลัก',
            latlngs: mainGeom.latlngs,
            distKm: mainGeom.distKm,
            minutes: mainMinutes,
            steps: fallbackSteps,
            googleRoute: null,
            warnings: [],
          },
          shortcut: {
            label: shortLabel,
            latlngs: shortGeom.latlngs,
            distKm: shortDistKm,
            minutes: shortMinutes,
            steps: shortFallbackSteps,
            googleRoute: null,
            warnings: [],
          },
        };
      })();

      inFlightRouteRef.current = { key: requestKey, promise: workPromise };

      try {
        const bundle = await workPromise;
        if (inFlightRouteRef.current?.key === requestKey) {
          inFlightRouteRef.current = null;
        }
        if (bundle) {
          setPreviewRoute(bundle);
        }
        return bundle;
      } finally {
        setCalculatingRoute(false);
      }
    },
    [origin, destId, travelMode, resolveDestinationObject, routesLib, computeModeDurationMinutes],
  );

  const openRoutePlanner = useCallback(
    (defaultKind: 'main' | 'shortcut', preselectDestId?: string) => {
      const nextDestId =
        preselectDestId ??
        (selectedLocId && selectedLocId !== origin.id ? selectedLocId : 'wat-chalong');
      setDestId(nextDestId);
      setDrawer({ type: 'planner', defaultKind, preselectDestId: nextDestId });
      void calculateRoutePreview(defaultKind, origin, nextDestId, travelMode);
    },
    [selectedLocId, origin, travelMode, calculateRoutePreview],
  );

  const requestLiveOriginGPS = useCallback(async () => {
    notify('กำลังดึงตำแหน่ง GPS ปัจจุบันของคุณ (รองรับทั้งในและนอกพื้นที่ ต.ฉลอง)...');
    let lat: number | null = null;
    let lng: number | null = null;
    let sourceLabel = 'GPS ปัจจุบันของคุณ';

    const getPos = (opts: PositionOptions) =>
      new Promise<GeolocationPosition>((resolve, reject) => {
        if (!navigator.geolocation) {
          reject(new Error('NO_GEO'));
          return;
        }
        navigator.geolocation.getCurrentPosition(resolve, reject, opts);
      });

    try {
      const posHigh = await getPos({ enableHighAccuracy: true, timeout: 6500, maximumAge: 15000 });
      lat = Number(posHigh.coords.latitude.toFixed(5));
      lng = Number(posHigh.coords.longitude.toFixed(5));
    } catch {
      try {
        const posLow = await getPos({ enableHighAccuracy: false, timeout: 8500, maximumAge: 60000 });
        lat = Number(posLow.coords.latitude.toFixed(5));
        lng = Number(posLow.coords.longitude.toFixed(5));
        sourceLabel = 'ตำแหน่งเครือข่าย/GPS ของคุณ';
      } catch {
        notify('เบราว์เซอร์บล็อก GPS อัตโนมัติ สามารถแตะจุดบนแผนที่หรือพิมพ์ชื่อสถานที่ได้');
        return;
      }
    }

    if (lat !== null && lng !== null) {
      const placeTitle = await reverseGeocodePlaceName(lat, lng);
      const outside = isOutsideChalongArea(lat, lng);
      const displayBase = placeTitle ? `${sourceLabel} • ${placeTitle}` : sourceLabel;
      const fullName = outside
        ? `${displayBase} [นอกพื้นที่ ต.ฉลอง] (${lat}, ${lng})`
        : `${displayBase} (${lat}, ${lng})`;
      const nextOrigin: OriginPoint = { id: 'gps-origin', name: fullName, lat, lng };
      setOrigin(nextOrigin);
      if (map) {
        map.panTo({ lat, lng });
        map.setZoom(outside ? 11 : 15);
      }
      if (drawer.type === 'planner') {
        void calculateRoutePreview(previewRoute?.activeKind ?? 'main', nextOrigin);
      }
      notify(
        outside
          ? `ดึง GPS สำเร็จ: ${placeTitle ?? 'นอก ต.ฉลอง'} (${lat}, ${lng}) พร้อมนำทางเข้าฉลอง`
          : `อัปเดตจุดเริ่มต้นจาก GPS แล้ว (${lat}, ${lng})`,
      );
    }
  }, [map, drawer.type, previewRoute?.activeKind, calculateRoutePreview, notify]);

  const handleApplyGmapsOrigin = async () => {
    const queryText = gmapsOriginText.trim();
    if (!queryText) {
      notify('กรุณาพิมพ์ชื่อสถานที่ ลิงก์ Google Maps หรือพิกัด เช่น 7.82213, 98.34092');
      return;
    }
    notify('กำลังค้นหาพิกัดจุดเริ่มต้นจาก Google Maps...');

    let resolved: { name: string; lat: number; lng: number } | null = null;

    // 1. Check direct coordinates / Google Maps URL first
    const direct = await resolvePlaceOrCoords(queryText);
    if (direct && (queryText.includes(',') || queryText.includes('http'))) {
      resolved = direct;
    } else if (placesLib?.Place) {
      // 2. Use Places API (New) Text Search on JS SDK (no CORS trap)
      try {
        const { places } = await placesLib.Place.searchByText({
          textQuery: queryText,
          fields: ['displayName', 'formattedAddress', 'location'],
          locationBias: { center: CHALONG_CENTER, radius: 50000 },
          language: 'th',
          region: 'th',
        });
        const first = places?.[0];
        if (first?.location) {
          const latVal =
            typeof first.location.lat === 'function' ? first.location.lat() : first.location.lat;
          const lngVal =
            typeof first.location.lng === 'function' ? first.location.lng() : first.location.lng;
          if (typeof latVal === 'number' && typeof lngVal === 'number') {
            resolved = {
              name: first.displayName || first.formattedAddress || queryText,
              lat: Number(latVal.toFixed(5)),
              lng: Number(lngVal.toFixed(5)),
            };
          }
        }
      } catch (err) {
        if (isGmpQuotaError(err)) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      }
    }

    if (!resolved) {
      resolved = direct ?? (await resolvePlaceOrCoords(queryText));
    }

    if (!resolved) {
      notify('ไม่พบพิกัดหรือชื่อสถานที่ กรุณาลองพิมพ์ชื่อสถานที่ หรือพิกัด เช่น 7.82213, 98.34092');
      return;
    }

    const outside = isOutsideChalongArea(resolved.lat, resolved.lng);
    const nextOrigin: OriginPoint = {
      id: 'custom-origin',
      name: outside ? `${resolved.name} (นอกพื้นที่ ต.ฉลอง)` : resolved.name,
      lat: resolved.lat,
      lng: resolved.lng,
    };
    setOrigin(nextOrigin);
    if (map) {
      map.panTo({ lat: resolved.lat, lng: resolved.lng });
      map.setZoom(outside ? 11 : 15);
    }
    await calculateRoutePreview(previewRoute?.activeKind ?? 'main', nextOrigin);
    notify(`ดึงพิกัดสำเร็จ: ${resolved.name}`);
  };

  const handleSelectGoogleAutocomplete = async (
    suggestion: google.maps.places.AutocompleteSuggestion,
  ) => {
    if (!placesLib || !suggestion.placePrediction) return;
    const place = suggestion.placePrediction.toPlace();
    try {
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
      });
      resetAutocompleteSession();
      setSearchFocused(false);

      if (!place.location) {
        notify('ไม่พบพิกัดของสถานที่นี้');
        return;
      }
      const rawLat =
        typeof place.location.lat === 'function' ? place.location.lat() : place.location.lat;
      const rawLng =
        typeof place.location.lng === 'function' ? place.location.lng() : place.location.lng;
      const lat = Number(Number(rawLat).toFixed(5));
      const lng = Number(Number(rawLng).toFixed(5));

      const pin: CustomPlacePin = {
        id: `gplace-${place.id || Date.now()}`,
        name: place.displayName || suggestion.placePrediction.text.text,
        address: place.formattedAddress || 'จังหวัดภูเก็ต',
        lat,
        lng,
      };
      setCustomDestPlace(pin);
      setSelectedLocId(null);
      setDrawer({ type: 'googlePlace', place: pin });
      if (map) {
        if (place.viewport) {
          map.fitBounds(place.viewport);
        } else {
          map.panTo({ lat, lng });
          map.setZoom(16);
        }
      }
    } catch (err) {
      if (isGmpQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      notify('ไม่สามารถดึงรายละเอียดสถานที่จาก Google Maps ได้');
    }
  };

  const interpolateOnPolyline = useCallback((pts: Array<[number, number]>, progress: number) => {
    if (!pts.length) return { lat: 7.82213, lng: 98.34092, bearing: 0 };
    if (pts.length === 1 || progress <= 0) {
      const b = pts.length > 1 ? computeBearingDeg(pts[0][0], pts[0][1], pts[1][0], pts[1][1]) : 0;
      return { lat: pts[0][0], lng: pts[0][1], bearing: b };
    }
    if (progress >= 1) {
      const last = pts[pts.length - 1];
      const prev = pts[pts.length - 2];
      return {
        lat: last[0],
        lng: last[1],
        bearing: computeBearingDeg(prev[0], prev[1], last[0], last[1]),
      };
    }
    const scaled = progress * (pts.length - 1);
    const idx = Math.min(pts.length - 2, Math.floor(scaled));
    const frac = scaled - idx;
    const a = pts[idx];
    const b = pts[idx + 1];
    return {
      lat: a[0] + (b[0] - a[0]) * frac,
      lng: a[1] + (b[1] - a[1]) * frac,
      bearing: computeBearingDeg(a[0], a[1], b[0], b[1]),
    };
  }, []);

  const speakNavigationThai = useCallback((text: string) => {
    if (!voiceEnabledRef.current) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'th-TH';
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore browser speech synthesis failures
    }
  }, []);

  const updateNavigationCamera = useCallback(
    (lat: number, lng: number, bearing: number, force = false) => {
      if (!map) return;
      if (!force && !followCameraRef.current) return;
      const roundedHeading = Math.round(bearing);
      setCameraHeading(roundedHeading);
      if (typeof map.moveCamera === 'function') {
        map.moveCamera({
          center: { lat, lng },
          zoom: 17.5,
          tilt: 45,
          heading: roundedHeading,
        });
      } else {
        map.panTo({ lat, lng });
        map.setZoom(17);
      }
    },
    [map],
  );

  const stopRealPhoneWatch = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const stopGpsNavigation = useCallback(
    (silent = false) => {
      setGpsActive(false);
      setDemoMode(false);
      setShowNavStepsSheet(false);
      setOverviewMode(false);
      setFollowCamera(true);
      followCameraRef.current = true;
      setCameraHeading(0);
      setIsRerouting(false);
      gpsLiveRef.current.demoMode = false;
      stopRealPhoneWatch();
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (map) {
        if (typeof map.moveCamera === 'function') {
          map.moveCamera({ tilt: 0, heading: 0, zoom: 14 });
        } else {
          map.setZoom(14);
        }
      }
      if (!silent) notify('ออกจากโหมดนำทางแล้ว');
    },
    [stopRealPhoneWatch, map, notify],
  );

  const startRealPhoneWatch = useCallback(() => {
    stopRealPhoneWatch();
    if (!navigator.geolocation) return;
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        if (gpsLiveRef.current.demoMode) return;
        const lat = Number(position.coords.latitude.toFixed(6));
        const lng = Number(position.coords.longitude.toFixed(6));
        const acc =
          typeof position.coords.accuracy === 'number' ? Math.round(position.coords.accuracy) : 12;
        const spdMs =
          typeof position.coords.speed === 'number' && position.coords.speed >= 0
            ? position.coords.speed
            : 0;
        const spdKmh = Math.round(spdMs * 3.6);

        let bearing =
          typeof position.coords.heading === 'number' && !Number.isNaN(position.coords.heading)
            ? position.coords.heading
            : null;
        if (bearing === null && gpsLiveRef.current.lat !== null && gpsLiveRef.current.lng !== null) {
          if (haversineKm(gpsLiveRef.current.lat, gpsLiveRef.current.lng, lat, lng) > 0.003) {
            bearing = computeBearingDeg(gpsLiveRef.current.lat, gpsLiveRef.current.lng, lat, lng);
          }
        }
        if (bearing === null) {
          bearing = interpolateOnPolyline(gpsLiveRef.current.latlngs, gpsLiveRef.current.progress).bearing;
        }

        const pts = gpsLiveRef.current.latlngs;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < pts.length; i++) {
          const d = haversineKm(lat, lng, pts[i][0], pts[i][1]);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        let progress = pts.length > 1 ? bestIdx / (pts.length - 1) : 0;
        const destPt = pts[pts.length - 1];
        if (destPt && haversineKm(lat, lng, destPt[0], destPt[1]) <= 0.04) {
          progress = 1;
        }

        gpsLiveRef.current.lat = lat;
        gpsLiveRef.current.lng = lng;
        gpsLiveRef.current.heading = bearing;
        gpsLiveRef.current.progress = progress;

        setGpsAccuracyM(acc);
        setGpsSpeedKmh(spdKmh);
        setGpsHasFix(true);
        setGpsProgress(progress);
        setGpsPos({ lat, lng, bearing });
        updateNavigationCamera(lat, lng, bearing);

        // Google Maps style auto-reroute when drifting > 95m off route
        if (
          bestDist > 0.095 &&
          progress < 0.96 &&
          Date.now() - lastRerouteTsRef.current > 15000
        ) {
          lastRerouteTsRef.current = Date.now();
          setIsRerouting(true);
          const nextOrig: OriginPoint = {
            id: 'live-gps',
            name: 'ตำแหน่งปัจจุบัน',
            lat,
            lng,
          };
          void calculateRoutePreview(previewRoute?.activeKind ?? 'main', nextOrig)
            .then((bundle) => {
              if (!bundle) return;
              const chosen = bundle[bundle.activeKind] ?? bundle.main;
              gpsLiveRef.current.latlngs = chosen.latlngs;
              gpsLiveRef.current.steps = chosen.steps;
              gpsLiveRef.current.totalDistKm = chosen.distKm;
              gpsLiveRef.current.totalMinutes = chosen.minutes;
              gpsLiveRef.current.progress = 0;
              setGpsProgress(0);
              speakNavigationThai('กำลังคำนวณเส้นทางใหม่ให้คุณ');
            })
            .finally(() => {
              setIsRerouting(false);
            });
        }
      },
      () => {
        setGpsHasFix(false);
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 },
    );
  }, [
    stopRealPhoneWatch,
    interpolateOnPolyline,
    updateNavigationCamera,
    calculateRoutePreview,
    previewRoute?.activeKind,
    speakNavigationThai,
  ]);

  const startGpsNavigation = useCallback(() => {
    if (!previewRoute) return;
    const chosen = previewRoute[previewRoute.activeKind] ?? previewRoute.main;
    if (!chosen || chosen.latlngs.length < 2) return;

    stopGpsNavigation(true);
    gpsLiveRef.current = {
      lat: null,
      lng: null,
      heading: null,
      progress: 0,
      latlngs: chosen.latlngs,
      steps: chosen.steps,
      totalDistKm: chosen.distKm,
      totalMinutes: chosen.minutes,
      destName: previewRoute.dest.name,
      demoMode: false,
      speedMult: demoSpeed,
      travelMode,
    };

    const startPos = interpolateOnPolyline(chosen.latlngs, 0);
    lastSpokenKeyRef.current = '';
    followCameraRef.current = true;
    setFollowCamera(true);
    setOverviewMode(false);
    setShowNavStepsSheet(false);
    setGpsActive(true);
    setDemoMode(false);
    setGpsProgress(0);
    setGpsSpeedKmh(0);
    setGpsHasFix(false);
    setGpsPos(startPos);
    setDrawer({ type: 'closed' });
    updateNavigationCamera(startPos.lat, startPos.lng, startPos.bearing, true);
    startRealPhoneWatch();
    const firstInst = chosen.steps[0]?.instruction ?? '';
    speakNavigationThai(`เริ่มนำทางไปยัง ${previewRoute.dest.name} ${firstInst}`);
    notify('เข้าสู่โหมดนำทาง Google Maps แล้ว');
  }, [
    previewRoute,
    demoSpeed,
    travelMode,
    stopGpsNavigation,
    interpolateOnPolyline,
    updateNavigationCamera,
    startRealPhoneWatch,
    speakNavigationThai,
    notify,
  ]);

  const runDemoFrame = useCallback(
    (timestamp: number) => {
      if (!gpsLiveRef.current.demoMode) return;
      if (!lastFrameTsRef.current) lastFrameTsRef.current = timestamp;
      const dtSec = Math.min(0.1, Math.max(0, (timestamp - lastFrameTsRef.current) / 1000));
      lastFrameTsRef.current = timestamp;

      if (gpsLiveRef.current.progress < 1) {
        const baseDurSec = Math.max(20, Math.min(45, gpsLiveRef.current.totalDistKm * 4.5));
        const step = (dtSec * gpsLiveRef.current.speedMult) / baseDurSec;
        const nextProg = Math.min(1, gpsLiveRef.current.progress + step);
        gpsLiveRef.current.progress = nextProg;

        const pos = interpolateOnPolyline(gpsLiveRef.current.latlngs, nextProg);
        const baseSpd =
          gpsLiveRef.current.travelMode === 'walk'
            ? 5
            : gpsLiveRef.current.travelMode === 'motorcycle'
              ? 38
              : 32;
        const spd =
          nextProg >= 1 ? 0 : Math.round(baseSpd * (0.9 + 0.12 * Math.sin(nextProg * Math.PI * 6)));

        setGpsProgress(nextProg);
        setGpsSpeedKmh(spd);
        setGpsPos(pos);
        updateNavigationCamera(pos.lat, pos.lng, pos.bearing);

        if (nextProg >= 1) {
          speakNavigationThai(`ถึงจุดหมายปลายทาง ${gpsLiveRef.current.destName} แล้ว`);
          notify(`จำลองการเดินทางถึงจุดหมาย ${gpsLiveRef.current.destName} เรียบร้อยแล้ว`);
        }
      }
      rafIdRef.current = requestAnimationFrame(runDemoFrame);
    },
    [interpolateOnPolyline, updateNavigationCamera, speakNavigationThai, notify],
  );

  const toggleDemoSimulation = () => {
    if (!gpsActive) return;
    const nextDemo = !demoMode;
    setDemoMode(nextDemo);
    gpsLiveRef.current.demoMode = nextDemo;

    if (nextDemo) {
      stopRealPhoneWatch();
      lastFrameTsRef.current = performance.now();
      rafIdRef.current = requestAnimationFrame(runDemoFrame);
      notify('เปิดจำลองการขับรถตามเส้นทางจริง');
    } else {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      startRealPhoneWatch();
      notify('สลับกลับสู่สัญญาณ GPS จริงจากโทรศัพท์');
    }
  };

  const handleRecenterNavigation = () => {
    followCameraRef.current = true;
    setFollowCamera(true);
    setOverviewMode(false);
    updateNavigationCamera(gpsPos.lat, gpsPos.lng, gpsPos.bearing, true);
  };

  const handleToggleRouteOverview = () => {
    if (!map) return;
    if (overviewMode) {
      handleRecenterNavigation();
      return;
    }
    followCameraRef.current = false;
    setFollowCamera(false);
    setOverviewMode(true);
    setCameraHeading(0);
    if (typeof map.moveCamera === 'function') {
      map.moveCamera({ tilt: 0, heading: 0 });
    }
    const pts = gpsLiveRef.current.latlngs;
    if (pts.length >= 2) {
      const bounds = new google.maps.LatLngBounds();
      pts.forEach(([lat, lng]) => bounds.extend({ lat, lng }));
      map.fitBounds(bounds, { top: 135, bottom: 135, left: 48, right: 64 });
    }
  };

  const handleSwitchActiveRouteKind = (kind: 'main' | 'shortcut') => {
    if (!previewRoute || previewRoute.activeKind === kind) return;
    const chosen = previewRoute[kind];
    if (!chosen || chosen.latlngs.length < 2) return;

    let nextProgress = 0;
    if (gpsActive && gpsLiveRef.current.progress > 0.03) {
      const refLat = gpsLiveRef.current.lat ?? gpsPos.lat;
      const refLng = gpsLiveRef.current.lng ?? gpsPos.lng;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < chosen.latlngs.length; i++) {
        const d = haversineKm(refLat, refLng, chosen.latlngs[i][0], chosen.latlngs[i][1]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      nextProgress = chosen.latlngs.length > 1 ? bestIdx / (chosen.latlngs.length - 1) : 0;
    }

    setPreviewRoute({ ...previewRoute, activeKind: kind });
    gpsLiveRef.current.latlngs = chosen.latlngs;
    gpsLiveRef.current.steps = chosen.steps;
    gpsLiveRef.current.totalDistKm = chosen.distKm;
    gpsLiveRef.current.totalMinutes = chosen.minutes;
    gpsLiveRef.current.progress = nextProgress;
    lastSpokenKeyRef.current = '';
    setGpsProgress(nextProgress);
    const nextPos = interpolateOnPolyline(chosen.latlngs, nextProgress);
    setGpsPos(nextPos);
    updateNavigationCamera(nextPos.lat, nextPos.lng, nextPos.bearing, true);
    notify(kind === 'shortcut' ? `เปลี่ยนเป็นทางลัด: ${chosen.label}` : 'เปลี่ยนกลับสู่เส้นทางหลัก');
  };

  useEffect(() => {
    gpsLiveRef.current.speedMult = demoSpeed;
  }, [demoSpeed]);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
    if (!voiceEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, [voiceEnabled]);

  // Compute Active & Next Turn-by-Turn Instruction from Google Routes Steps
  const activeNavigationTurn = useMemo(() => {
    const steps = gpsLiveRef.current.steps;
    if (!gpsActive || !steps || steps.length === 0) return null;
    if (gpsProgress >= 0.99) {
      return {
        currentIdx: steps.length - 1,
        maneuver: 'ARRIVE',
        instruction: `ถึงจุดหมายปลายทางแล้ว: ${gpsLiveRef.current.destName}`,
        distToTurnM: 0,
        nextInstruction: null as string | null,
        nextManeuver: null as string | null,
      };
    }

    // Estimate step index weighted by cumulative step distance
    const totalStepMeters = Math.max(
      1,
      steps.reduce((acc, s) => acc + Math.max(10, s.distanceMeters), 0),
    );
    const traveledMeters = gpsProgress * totalStepMeters;
    let accum = 0;
    let activeIdx = 0;
    let distToNextTurnM = Math.max(10, steps[0].distanceMeters);

    for (let i = 0; i < steps.length; i++) {
      const segM = Math.max(10, steps[i].distanceMeters);
      if (traveledMeters <= accum + segM || i === steps.length - 1) {
        activeIdx = i;
        distToNextTurnM = Math.max(0, Math.round(accum + segM - traveledMeters));
        break;
      }
      accum += segM;
    }

    const activeStep = steps[activeIdx];
    const nextStep = steps[activeIdx + 1] ?? null;

    return {
      currentIdx: activeIdx,
      maneuver: activeStep.maneuver,
      instruction: activeStep.instruction,
      distToTurnM: distToNextTurnM,
      nextInstruction: nextStep ? nextStep.instruction : null,
      nextManeuver: nextStep ? nextStep.maneuver : null,
    };
  }, [gpsActive, gpsProgress]);

  // Announce upcoming turn changes cleanly via Thai Speech Synthesis
  useEffect(() => {
    if (!gpsActive || !activeNavigationTurn || !voiceEnabled) return;
    if (activeNavigationTurn.maneuver === 'ARRIVE') return;
    const key = `${activeNavigationTurn.currentIdx}:${activeNavigationTurn.instruction}`;
    if (lastSpokenKeyRef.current !== key) {
      lastSpokenKeyRef.current = key;
      if (activeNavigationTurn.currentIdx > 0) {
        const distLabel = formatMetersLabel(activeNavigationTurn.distToTurnM);
        speakNavigationThai(`อีก ${distLabel} ${activeNavigationTurn.instruction}`);
      }
    }
  }, [gpsActive, activeNavigationTurn, voiceEnabled, speakNavigationThai]);

  const nearestTelemetry = useMemo(() => {
    if (!locations.length) {
      const est = Math.max(25, Math.round(680 * getTimeTrafficMultiplier()));
      return { pm25: ambient.pm25, temp: ambient.temp, vehicles: est, co: 0.45, vibe: 78 };
    }
    let best = locations[0];
    let bestDist = Infinity;
    for (const loc of locations) {
      const d = haversineKm(gpsPos.lat, gpsPos.lng, loc.lat, loc.lng);
      if (d < bestDist) {
        bestDist = d;
        best = loc;
      }
    }
    return best;
  }, [locations, gpsPos, ambient]);

  const handleCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingLoc(true);
    try {
      const res = await authFetch('/api/map/locations', {
        method: 'POST',
        body: JSON.stringify({
          ...newLocForm,
          lat: Number(newLocForm.lat),
          lng: Number(newLocForm.lng),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถเพิ่มสถานที่ได้');
      setShowAddModal(false);
      setNewLocForm({
        nameTh: '',
        category: 'school',
        lat: '7.83397',
        lng: '98.33811',
        hasTraffic: true,
        hasAir: true,
        hasTemperature: true,
        dataSourceName: 'จุดตรวจวัดภาคสนามตำบลฉลอง',
      });
      await onLocationsRefresh?.();
      notify('บันทึกสถานที่ใหม่ลงแผนที่ตำบลฉลองเรียบร้อยแล้ว');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ไม่สามารถเพิ่มสถานที่ได้');
    } finally {
      setSavingLoc(false);
    }
  };

  const remRatio = Math.max(0, 1 - gpsProgress);
  const remKm = (gpsLiveRef.current.totalDistKm * remRatio).toFixed(1);
  const remMin = Math.max(0, Math.round(gpsLiveRef.current.totalMinutes * remRatio));
  const etaClockText = useMemo(() => {
    const arrival = new Date(Date.now() + remMin * 60000);
    return arrival.toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }, [remMin]);
  const showPillsOnZoom = !gpsActive && showMarkerPills && mapZoom >= 12;
  const puckRelativeRotation = Math.round(
    gpsPos.bearing - (followCamera ? cameraHeading : 0),
  );

  return (
    <div className="relative w-full h-full flex-1 overflow-hidden select-none">
      {/* Full-Viewport Interactive Google Map */}
      <GoogleMap
        className="w-full h-full"
        mapId="DEMO_MAP_ID"
        mapTypeId={GOOGLE_MAP_TYPES[mapTypeIdx].id}
        defaultCenter={CHALONG_CENTER}
        defaultZoom={14}
        gestureHandling="greedy"
        disableDefaultUI={true}
        clickableIcons={false}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        onZoomChanged={(ev) => {
          if (typeof ev.detail?.zoom === 'number') {
            setMapZoom(ev.detail.zoom);
          }
        }}
        onDragstart={() => {
          if (gpsActive && followCameraRef.current) {
            followCameraRef.current = false;
            setFollowCamera(false);
          }
        }}
        onClick={(ev) => {
          if (gpsActive) return;
          const ll = ev.detail?.latLng;
          if (ll) {
            setSearchFocused(false);
            setDrawer({
              type: 'coord',
              lat: Number(ll.lat.toFixed(5)),
              lng: Number(ll.lng.toFixed(5)),
            });
          }
        }}
      >
        {/* All 23 Tambon Chalong Stations & 4 Schools using AdvancedMarker */}
        {filteredLocations.map((loc) => {
          const isSelected = selectedLocId === loc.id;
          const badgeText = getMarkerBadgeText(loc, activeFilter);
          const isSchool = loc.category === 'school';
          const pillBg = isSchool && activeFilter === 'schools' ? '#1d4ed8' : loc.trafficColor;
          const dotSize = isSelected ? 16 : gpsActive ? 9 : 12;

          return (
            <AdvancedMarker
              key={loc.id}
              position={{ lat: loc.lat, lng: loc.lng }}
              title={loc.name}
              zIndex={isSelected ? 600 : 120}
              onClick={() => {
                if (gpsActive) return;
                setSearchFocused(false);
                setSelectedLocId(loc.id);
                setDrawer({ type: 'location', locId: loc.id });
                if (map) {
                  map.panTo({ lat: loc.lat, lng: loc.lng });
                  map.setZoom(Math.max(map.getZoom() ?? 14, 15));
                }
              }}
            >
              {showPillsOnZoom ? (
                <div
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-white shadow-md border whitespace-nowrap cursor-pointer transition-transform ${
                    isSelected
                      ? 'border-amber-300 ring-2 ring-amber-400/70 scale-105'
                      : 'border-white/95 hover:scale-105'
                  }`}
                  style={{ backgroundColor: pillBg }}
                >
                  <span>{badgeText}</span>
                </div>
              ) : (
                <div
                  className="rounded-full border-2 border-white shadow-md cursor-pointer"
                  style={{
                    width: dotSize,
                    height: dotSize,
                    backgroundColor: pillBg,
                    opacity: gpsActive ? 0.85 : 1,
                  }}
                />
              )}
            </AdvancedMarker>
          );
        })}

        {/* Selected Custom Google Place Marker */}
        {customDestPlace && (
          <AdvancedMarker
            position={{ lat: customDestPlace.lat, lng: customDestPlace.lng }}
            title={customDestPlace.name}
            zIndex={700}
            onClick={() => {
              if (!gpsActive) setDrawer({ type: 'googlePlace', place: customDestPlace });
            }}
          >
            <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold shadow-lg border-2 border-white whitespace-nowrap cursor-pointer">
              <MapPin className="h-3 w-3" />
              <span>{customDestPlace.name}</span>
            </div>
          </AdvancedMarker>
        )}

        {/* Active Navigation Destination Flag Pin */}
        {gpsActive && previewRoute && (
          <AdvancedMarker
            position={{ lat: previewRoute.dest.lat, lng: previewRoute.dest.lng }}
            title={`จุดหมาย: ${previewRoute.dest.name}`}
            zIndex={950}
          >
            <div className="flex flex-col items-center -translate-y-2">
              <div className="px-2 py-0.5 rounded-lg bg-[#EA4335] text-white text-[10px] font-extrabold shadow-lg border border-white whitespace-nowrap mb-0.5">
                {previewRoute.dest.name.split('(')[0].trim()}
              </div>
              <div className="w-5 h-5 rounded-full bg-[#EA4335] border-2 border-white shadow-md flex items-center justify-center">
                <div className="w-2 h-2 rounded-full bg-white" />
              </div>
            </div>
          </AdvancedMarker>
        )}

        {/* Origin Marker when GPS navigation is inactive */}
        {!gpsActive && (
          <AdvancedMarker
            position={{ lat: origin.lat, lng: origin.lng }}
            title={`จุดเริ่มต้น: ${origin.name}`}
            zIndex={850}
          >
            <div className="inline-flex items-center gap-1.5">
              <div className="w-4 h-4 rounded-full bg-sky-600 border-[3px] border-white shadow-lg" />
              {showPillsOnZoom && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-700 text-white shadow ring-1 ring-white whitespace-nowrap">
                  {isOutsideChalongArea(origin.lat, origin.lng)
                    ? 'จุดเริ่มต้น (นอก ต.ฉลอง)'
                    : `จุดเริ่มต้น: ${origin.name.split('(')[0].trim()}`}
                </span>
              )}
            </div>
          </AdvancedMarker>
        )}

        {/* Active Google Maps Style Blue Navigation Puck + Vision Cone */}
        {gpsActive && (
          <AdvancedMarker
            position={{ lat: gpsPos.lat, lng: gpsPos.lng }}
            title="ตำแหน่งนำทางปัจจุบัน"
            zIndex={1200}
          >
            <div className="gps-mover-wrap">
              <div
                className="gps-vision-cone"
                style={{ transform: `rotate(${puckRelativeRotation}deg)` }}
              />
              <div className="gps-pulse-ring" />
              <div
                className="gps-direction-arrow"
                style={{ transform: `rotate(${puckRelativeRotation}deg)` }}
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4 text-[#1A73E8]" aria-hidden="true">
                  <path fill="currentColor" d="M12 3 4.5 19.5l7.5-3.4 7.5 3.4L12 3Z" />
                </svg>
              </div>
            </div>
          </AdvancedMarker>
        )}
      </GoogleMap>

      {/* Top Floating Search & Filter Pills (Hidden in Active Maps Navigation Mode) */}
      {!gpsActive && (
        <div className="absolute top-3 left-3 right-3 z-[420] flex flex-col gap-2 pointer-events-none">
          <div className="flex items-center gap-2 pointer-events-auto">
            <div ref={searchBoxRef} className="relative flex-1">
              <Search className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchFocused(false);
                  }
                }}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchFocused(true);
                }}
                placeholder="ค้นหาจุดในฉลอง หรือสถานที่จริงในภูเก็ต (Google Maps)..."
                className="w-full pl-9 pr-8 py-2.5 rounded-2xl bg-white/95 backdrop-blur shadow-lg border border-slate-200/80 text-xs sm:text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSearchFocused(false);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <XCircle className="h-4 w-4" />
                </button>
              )}

              {searchFocused && searchQuery.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1.5 bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-72 overflow-y-auto divide-y divide-slate-100 z-50">
                  {searchResults.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setSearchFocused(false);
                        setSelectedLocId(m.id);
                        setDrawer({ type: 'location', locId: m.id });
                        if (map) {
                          map.panTo({ lat: m.lat, lng: m.lng });
                          map.setZoom(15);
                        }
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-emerald-50 flex items-center justify-between gap-2 transition"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800 truncate">{m.name}</div>
                        <div className="text-[10px] text-slate-500 truncate tabular-nums">
                          {m.vehicles.toLocaleString()} คัน/ชม. • PM<sub>2.5</sub> {m.pm25} µg/m³ • CO{' '}
                          {m.co} ppm
                        </div>
                      </div>
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-bold text-white shrink-0"
                        style={{ backgroundColor: m.trafficColor }}
                      >
                        {m.trafficStatus}
                      </span>
                    </button>
                  ))}

                  {/* Live Google Places Autocomplete Results */}
                  {googleSuggestions.length > 0 && (
                    <div className="bg-slate-50/70 px-3 py-1 text-[10px] font-bold text-sky-800">
                      สถานที่จาก Google Maps (คลิกเพื่อดูและนำทาง)
                    </div>
                  )}
                  {googleSuggestions.map((s) => {
                    const pred = s.placePrediction;
                    if (!pred) return null;
                    return (
                      <button
                        key={pred.placeId || pred.text.text}
                        type="button"
                        onClick={() => void handleSelectGoogleAutocomplete(s)}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-sky-50 flex items-center justify-between gap-2 transition"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <MapPin className="h-3.5 w-3.5 text-sky-600 shrink-0" />
                          <span className="text-xs font-semibold text-slate-800 truncate">
                            {pred.text.text}
                          </span>
                        </div>
                        <span className="text-[10px] font-bold text-sky-700 shrink-0">Google Maps</span>
                      </button>
                    );
                  })}

                  {searchResults.length === 0 &&
                    googleSuggestions.length === 0 && (
                      <div className="p-3 text-xs text-slate-500">
                        {googleSearchLoading
                          ? 'กำลังค้นหาสถานที่จริงบน Google Maps...'
                          : 'ไม่พบสถานที่ในรายการ สามารถแตะลงบนแผนที่เพื่อเลือกจุดเองได้'}
                      </div>
                    )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => openRoutePlanner('main')}
              className="px-3.5 py-2.5 rounded-2xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs sm:text-sm shadow-lg flex items-center gap-1.5 shrink-0 transition"
            >
              <Navigation className="h-4 w-4" />
              <span>นำทาง</span>
            </button>
          </div>

          {/* Horizontal Filter Chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 pointer-events-auto">
            {[
              { id: 'all' as FilterMode, label: `ทั้งหมด (${locations.length} จุด)` },
              { id: 'traffic' as FilterMode, label: '🚗 การจราจร (คัน/ชม.)' },
              {
                id: 'pm25' as FilterMode,
                label: (
                  <span>
                    🌫️ ฝุ่น PM<sub>2.5</sub>/<sub>10</sub> (µg/m³)
                  </span>
                ),
              },
              { id: 'temp' as FilterMode, label: '🌡️ อุณหภูมิ (°C)' },
              { id: 'gas' as FilterMode, label: '💨 ก๊าซมลพิษ (ppm)' },
              { id: 'vibe' as FilterMode, label: '🌿 Green Vibe (คะแนน)' },
              {
                id: 'schools' as FilterMode,
                label: `🎓 โรงเรียน (${locations.filter((l) => l.category === 'school').length} แห่ง)`,
              },
            ].map((pill) => {
              const active = activeFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setActiveFilter(pill.id)}
                  className={`px-3 py-1.5 rounded-full text-xs whitespace-nowrap transition shadow ${
                    active
                      ? 'font-bold bg-slate-900 text-white'
                      : 'font-medium bg-white/95 text-slate-700 border border-slate-200/80 hover:bg-slate-50'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* GOOGLE MAPS STYLE NAVIGATION MODE HUD */}
      {gpsActive && activeNavigationTurn && (
        <>
          {/* 1. Top Green Turn-by-Turn Maneuver Banner */}
          <div className="absolute top-3 left-3 right-3 z-[430] pointer-events-none">
            <div className="max-w-xl mx-auto pointer-events-auto rounded-2xl overflow-hidden shadow-2xl border border-emerald-400/20">
              <div className="bg-[#0F5338] text-white px-4 py-3 flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                  <ManeuverIcon maneuver={activeNavigationTurn.maneuver} className="w-9 h-9 text-white" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xl sm:text-2xl font-extrabold leading-tight tracking-tight tabular-nums">
                    {activeNavigationTurn.maneuver === 'ARRIVE'
                      ? 'ถึงจุดหมายแล้ว'
                      : formatMetersLabel(activeNavigationTurn.distToTurnM)}
                  </div>
                  <div className="text-xs sm:text-sm font-semibold text-emerald-50 line-clamp-2 leading-snug mt-0.5">
                    {activeNavigationTurn.instruction}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setVoiceEnabled((v) => !v)}
                  title={voiceEnabled ? 'ปิดเสียงนำทาง' : 'เปิดเสียงนำทาง'}
                  className="w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 transition"
                >
                  {voiceEnabled ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                </button>
              </div>

              {(activeNavigationTurn.nextInstruction || isRerouting) && (
                <div className="bg-[#0A3B28] text-emerald-100 px-4 py-1.5 flex items-center justify-between gap-2 text-xs">
                  {isRerouting ? (
                    <span className="font-semibold text-amber-300">กำลังคำนวณเส้นทางใหม่...</span>
                  ) : (
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-emerald-300 font-semibold shrink-0">ถัดไป</span>
                      {activeNavigationTurn.nextManeuver && (
                        <ManeuverIcon
                          maneuver={activeNavigationTurn.nextManeuver}
                          className="w-4 h-4 text-white shrink-0"
                        />
                      )}
                      <span className="truncate font-medium text-white">
                        {activeNavigationTurn.nextInstruction}
                      </span>
                    </div>
                  )}
                  <span className="text-[11px] text-emerald-300 font-semibold shrink-0 tabular-nums">
                    {demoMode
                      ? `จำลอง ${demoSpeed}x`
                      : gpsHasFix
                        ? `GPS ±${gpsAccuracyM ?? 10} ม.`
                        : 'กำลังหา GPS'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* 2. Right Floating Maps Navigation Controls (≥44px touch targets) */}
          <div className="absolute right-3 top-36 z-[425] flex flex-col items-end gap-2">
            <button
              type="button"
              onClick={handleToggleRouteOverview}
              title={overviewMode ? 'กลับสู่มุมมองตามรถ' : 'ดูภาพรวมทั้งเส้นทาง'}
              className={`w-11 h-11 rounded-full shadow-lg border flex items-center justify-center transition ${
                overviewMode
                  ? 'bg-[#1A73E8] text-white border-[#1A73E8]'
                  : 'bg-white/95 hover:bg-white text-slate-700 border-slate-200'
              }`}
            >
              <RouteIcon className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={toggleDemoSimulation}
              title={demoMode ? 'สลับเป็น GPS จริง' : 'จำลองการขับรถบนเส้นทาง'}
              className={`w-11 h-11 rounded-full shadow-lg border flex items-center justify-center transition ${
                demoMode
                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                  : 'bg-white/95 hover:bg-white text-slate-700 border-slate-200'
              }`}
            >
              {demoMode ? <PauseCircle className="h-5 w-5" /> : <PlayCircle className="h-5 w-5" />}
            </button>

            {demoMode && (
              <div className="flex flex-col gap-1 bg-white/95 backdrop-blur rounded-2xl p-1 shadow-lg border border-slate-200">
                {([1, 2, 4] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setDemoSpeed(spd)}
                    className={`min-w-[38px] min-h-[30px] rounded-xl text-[11px] font-bold transition ${
                      demoSpeed === spd
                        ? 'bg-[#1A73E8] text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            )}

            {previewRoute && (
              <button
                type="button"
                onClick={() =>
                  handleSwitchActiveRouteKind(
                    previewRoute.activeKind === 'shortcut' ? 'main' : 'shortcut',
                  )
                }
                title={
                  previewRoute.activeKind === 'shortcut'
                    ? 'สลับเป็นเส้นทางหลัก'
                    : 'สลับเป็นทางลัดเลี่ยงรถติด'
                }
                className={`w-11 h-11 rounded-full shadow-lg border flex items-center justify-center transition ${
                  previewRoute.activeKind === 'shortcut'
                    ? 'bg-amber-500 text-white border-amber-400'
                    : 'bg-white/95 hover:bg-white text-amber-600 border-slate-200'
                }`}
              >
                <Shuffle className="h-5 w-5" />
              </button>
            )}
          </div>

          {/* 3. Left-Bottom Speedometer + Recenter Button */}
          <div className="absolute left-3 bottom-24 z-[425] flex flex-col items-start gap-2.5">
            {!followCamera && (
              <button
                type="button"
                onClick={handleRecenterNavigation}
                className="min-h-[44px] px-4 rounded-full bg-white hover:bg-slate-50 text-[#1A73E8] text-xs font-extrabold shadow-xl border border-slate-200 flex items-center gap-1.5 transition"
              >
                <Compass className="h-4 w-4" />
                <span>จัดกึ่งกลาง</span>
              </button>
            )}

            <div className="flex items-end gap-2">
              <div className="w-16 h-16 rounded-full bg-white/95 backdrop-blur shadow-xl border-2 border-slate-200 flex flex-col items-center justify-center tabular-nums">
                <strong className="text-xl font-extrabold text-slate-900 leading-none">
                  {gpsSpeedKmh}
                </strong>
                <span className="text-[10px] font-semibold text-slate-500 mt-0.5">กม./ชม.</span>
              </div>

              <div className="px-3 py-1.5 rounded-2xl bg-slate-900/85 backdrop-blur text-white text-[11px] font-medium shadow-lg tabular-nums">
                <span>
                  PM<sub>2.5</sub> {nearestTelemetry.pm25}
                </span>
                <span className="mx-1.5 text-slate-400">·</span>
                <span>{nearestTelemetry.vehicles.toLocaleString()} คัน/ชม.</span>
              </div>
            </div>
          </div>

          {/* 4. Bottom Google Maps Navigation ETA Bar */}
          <div className="absolute inset-x-0 bottom-0 z-[440] bg-white rounded-t-3xl shadow-[0_-8px_28px_rgba(15,23,42,0.18)] border-t border-slate-200 px-4 py-3">
            <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => stopGpsNavigation(false)}
                title="ออกจากการนำทาง"
                className="w-12 h-12 rounded-full bg-slate-100 hover:bg-rose-100 text-slate-800 hover:text-rose-700 flex items-center justify-center shrink-0 transition"
              >
                <X className="h-6 w-6" />
              </button>

              <button
                type="button"
                onClick={() => setShowNavStepsSheet((s) => !s)}
                className="flex-1 min-w-0 text-center px-2 py-1 rounded-2xl hover:bg-slate-50 transition"
              >
                <div className="flex items-baseline justify-center gap-1.5 tabular-nums">
                  <span className="text-2xl font-extrabold text-[#0F7B4D]">{remMin} นาที</span>
                  <span className="text-sm font-semibold text-slate-600">({remKm} กม.)</span>
                </div>
                <div className="text-xs text-slate-500 font-medium truncate tabular-nums">
                  ถึงเวลา {etaClockText} น. · {previewRoute?.activeKind === 'shortcut' ? 'ทางลัด' : 'เส้นทางหลัก'} · {gpsLiveRef.current.destName.split('(')[0].trim()}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setShowNavStepsSheet((s) => !s)}
                title="ดูขั้นตอนเลี้ยวทั้งหมดและสลับทางลัด"
                className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 transition ${
                  showNavStepsSheet
                    ? 'bg-[#0F5338] text-white'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                }`}
              >
                {showNavStepsSheet ? <ChevronDown className="h-6 w-6" /> : <List className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {/* 5. Expandable Turn-by-Turn Steps & Route Switch Sheet */}
          {showNavStepsSheet && (
            <div className="absolute inset-x-0 bottom-[72px] z-[438] bg-white rounded-t-3xl shadow-2xl border-t border-slate-200 max-h-[60%] flex flex-col">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between max-w-2xl mx-auto w-full">
                <h3 className="text-sm font-extrabold text-slate-900">
                  ขั้นตอนการเดินทางทั้งหมด ({gpsLiveRef.current.steps.length} ขั้นตอน)
                </h3>
                <button
                  type="button"
                  onClick={() => setShowNavStepsSheet(false)}
                  className="text-xs font-bold text-[#1A73E8] px-3 py-1.5 rounded-xl hover:bg-sky-50"
                >
                  พับเก็บ
                </button>
              </div>

              <div className="overflow-y-auto px-4 py-3 space-y-2 max-w-2xl mx-auto w-full">
                {previewRoute && (
                  <div className="grid grid-cols-2 gap-2 pb-2">
                    <button
                      type="button"
                      onClick={() => handleSwitchActiveRouteKind('main')}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border text-left transition ${
                        previewRoute.activeKind === 'main'
                          ? 'border-[#1A73E8] bg-sky-50 text-[#174EA6]'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      เส้นทางหลัก ({previewRoute.main.minutes} นาที · {previewRoute.main.distKm} กม.)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchActiveRouteKind('shortcut')}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border text-left transition ${
                        previewRoute.activeKind === 'shortcut'
                          ? 'border-amber-500 bg-amber-50 text-amber-900'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      ทางลัด ({previewRoute.shortcut.minutes} นาที · {previewRoute.shortcut.distKm} กม.)
                    </button>
                  </div>
                )}

                {gpsLiveRef.current.steps.map((st, idx) => {
                  const isCurr = idx === activeNavigationTurn.currentIdx;
                  return (
                    <div
                      key={`${idx}-${st.instruction.slice(0, 14)}`}
                      className={`flex items-center gap-3 p-2.5 rounded-2xl border transition ${
                        isCurr
                          ? 'bg-emerald-50 border-emerald-300'
                          : 'bg-white border-slate-100'
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isCurr ? 'bg-[#0F5338] text-white' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        <ManeuverIcon maneuver={st.maneuver} className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 leading-snug">
                          {st.instruction}
                        </p>
                      </div>
                      <span className="text-xs font-bold text-slate-500 shrink-0 tabular-nums">
                        {formatMetersLabel(st.distanceMeters)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}

      {/* Right Floating Map Action Buttons (Shown when NOT actively navigating) */}
      {!gpsActive && (
        <div className="absolute right-3 top-24 z-[420] flex flex-col gap-2">
          <button
            type="button"
            onClick={() => void requestLiveOriginGPS()}
            title="ตำแหน่ง GPS ปัจจุบัน"
            className="w-10 h-10 rounded-2xl bg-white/95 hover:bg-white text-sky-700 shadow-lg border border-slate-200/80 flex items-center justify-center transition"
          >
            <Crosshair className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = (mapTypeIdx + 1) % GOOGLE_MAP_TYPES.length;
              setMapTypeIdx(next);
              notify(`เปลี่ยนรูปแบบ Google Maps เป็น: ${GOOGLE_MAP_TYPES[next].name}`);
            }}
            title="เปลี่ยนรูปแบบ Google Maps (ถนน / ดาวเทียม / ภูมิประเทศ)"
            className="w-10 h-10 rounded-2xl bg-white/95 hover:bg-white text-emerald-700 shadow-lg border border-slate-200/80 flex items-center justify-center transition"
          >
            <Layers className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !showTrafficLayer;
              setShowTrafficLayer(next);
              notify(next ? 'เปิดแสดงเส้นจราจรสดบน Google Maps' : 'ซ่อนเส้นจราจรสด');
            }}
            title="เปิด/ปิดชั้นจราจรสด Google Traffic"
            className={`w-10 h-10 rounded-2xl shadow-lg border flex items-center justify-center transition ${
              showTrafficLayer
                ? 'bg-emerald-600 text-white border-emerald-500'
                : 'bg-white/95 text-slate-600 border-slate-200/80'
            }`}
          >
            <TrafficCone className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !showMarkerPills;
              setShowMarkerPills(next);
              notify(next ? 'แสดงป้ายตัวเลขพร้อมหน่วยบนแผนที่แล้ว' : 'ซ่อนป้ายตัวเลขบนหมุดแผนที่แล้ว');
            }}
            title="ซ่อน/แสดงป้ายตัวเลขบนหมุด"
            className="w-10 h-10 rounded-2xl bg-white/95 hover:bg-white text-indigo-700 shadow-lg border border-slate-200/80 flex items-center justify-center transition"
          >
            <Tag className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (map) {
                map.panTo(CHALONG_CENTER);
                map.setZoom(14);
              }
              notify('แสดงศูนย์กลางพื้นที่ตำบลฉลอง ภูเก็ต');
            }}
            title="กลับสู่ศูนย์กลาง ต.ฉลอง"
            className="w-10 h-10 rounded-2xl bg-emerald-700 hover:bg-emerald-800 text-white shadow-lg flex items-center justify-center transition"
          >
            <Leaf className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => openRoutePlanner('shortcut')}
            title="แนะนำทางลัดเลี่ยงรถติด"
            className="w-10 h-10 rounded-2xl bg-amber-500 hover:bg-amber-600 text-white shadow-lg flex items-center justify-center transition"
          >
            <Shuffle className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            title="เพิ่มสถานที่ในตำบลฉลอง"
            className="w-10 h-10 rounded-2xl bg-white/95 hover:bg-white text-slate-700 shadow-lg border border-slate-200/80 flex items-center justify-center transition"
          >
            <Plus className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Bottom Floating Quick Status Bar (Hidden in Active Navigation) */}
      {!gpsActive && (
        <div className="absolute bottom-3 left-3 right-3 z-[410] flex flex-col items-start gap-1.5 pointer-events-none">
          <div className="flex items-center gap-1.5 pointer-events-auto flex-wrap">
            <span className="px-2.5 py-1 rounded-full bg-emerald-800/95 text-white text-[10px] font-bold shadow border border-emerald-400/30">
              🟢 เวลาจริงตอนนี้ (Live)
            </span>
            <span className="px-2.5 py-1 rounded-full bg-white/95 text-slate-700 text-[10px] font-bold shadow border border-slate-200">
              🗺️ {GOOGLE_MAP_TYPES[mapTypeIdx].name}
            </span>
          </div>

          <div className="w-full sm:w-auto px-3.5 py-2 rounded-2xl bg-slate-900/90 backdrop-blur text-white text-[11px] font-semibold shadow-xl border border-white/10 flex items-center justify-between sm:justify-start gap-3 pointer-events-auto tabular-nums">
            <span className="flex items-center gap-1 text-sky-300">
              <Cloud className="h-3.5 w-3.5" />
              <span>
                PM<sub>2.5</sub>: <strong>{avgSummary.pm25} µg/m³</strong>
              </span>
            </span>
            <span className="text-slate-500">|</span>
            <span className="flex items-center gap-1 text-amber-300">
              <Thermometer className="h-3.5 w-3.5" />
              <strong>{avgSummary.temp} °C</strong>
            </span>
            <span className="text-slate-500">|</span>
            <span className="flex items-center gap-1 text-emerald-300">
              <Car className="h-3.5 w-3.5" />
              <strong>{avgSummary.vehicles.toLocaleString()} คัน/ชม.</strong>
            </span>
          </div>
        </div>
      )}

      {/* Slide-Up Bottom Drawer (Location Details / Google Place / Clicked Coordinate / Route Planner) */}
      {drawer.type !== 'closed' && (
        <div className="absolute inset-x-0 bottom-0 z-[450] bg-white rounded-t-3xl shadow-2xl border-t border-slate-200 max-h-[82%] flex flex-col">
          <div className="px-4 pt-2.5 pb-1.5 flex items-center justify-between border-b border-slate-100 shrink-0">
            <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto" />
            <button
              type="button"
              onClick={() => setDrawer({ type: 'closed' })}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-4 overflow-y-auto space-y-3.5 text-sm">
            {drawer.type === 'location' && selectedLocation && (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold text-white"
                        style={{ backgroundColor: selectedLocation.trafficColor }}
                      >
                        🚗 การจราจร{selectedLocation.trafficStatus} •{' '}
                        {selectedLocation.vehicles.toLocaleString()} คัน/ชม.
                      </span>
                      {selectedLocation.category === 'school' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">
                          <GraduationCap className="h-3 w-3" />
                          <span>สถานศึกษา ต.ฉลอง</span>
                        </span>
                      )}
                    </div>
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-800 mt-1">
                      {selectedLocation.name}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">{selectedLocation.roadDesc}</p>
                    <p className="text-[11px] text-slate-400 font-mono mt-0.5 tabular-nums">
                      พิกัด: {selectedLocation.lat.toFixed(5)}°N, {selectedLocation.lng.toFixed(5)}°E
                    </p>
                  </div>
                  <div className="text-right shrink-0 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-2xl">
                    <span className="text-[10px] font-semibold text-emerald-700 block">Green Vibe</span>
                    <strong className="text-xl font-extrabold text-emerald-700 tabular-nums">
                      {selectedLocation.vibe}
                    </strong>
                    <span className="text-[9px] font-semibold text-emerald-600 block">คะแนน</span>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center tabular-nums">
                  <div className="p-2 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="text-[10px] text-slate-400 block">
                      PM<sub>2.5</sub>
                    </span>
                    <strong className="text-xs font-bold text-slate-800">
                      {selectedLocation.pm25} µg/m³
                    </strong>
                    <span className="text-[9px] text-slate-400 block">ฝุ่นละเอียด</span>
                  </div>
                  <div className="p-2 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="text-[10px] text-slate-400 block">
                      PM<sub>10</sub>
                    </span>
                    <strong className="text-xs font-bold text-slate-800">
                      {selectedLocation.pm10} µg/m³
                    </strong>
                    <span className="text-[9px] text-slate-400 block">ฝุ่นหยาบ</span>
                  </div>
                  <div className="p-2 rounded-xl bg-slate-50 border border-slate-100">
                    <span className="text-[10px] text-slate-400 block">อุณหภูมิ</span>
                    <strong className="text-xs font-bold text-slate-800">
                      {selectedLocation.temp} °C
                    </strong>
                    <span className="text-[9px] text-slate-400 block">เวลาจริง</span>
                  </div>
                  <div className="p-2 rounded-xl bg-rose-50/70 border border-rose-100">
                    <span className="text-[10px] text-rose-600 block">ก๊าซ CO</span>
                    <strong className="text-xs font-bold text-rose-800">
                      {selectedLocation.co} ppm
                    </strong>
                    <span className="text-[9px] text-rose-500 block">คาร์บอนมอนอกไซด์</span>
                  </div>
                  <div className="p-2 rounded-xl bg-amber-50/70 border border-amber-100">
                    <span className="text-[10px] text-amber-700 block">
                      ก๊าซ NO<sub>2</sub>
                    </span>
                    <strong className="text-xs font-bold text-amber-900">
                      {selectedLocation.no2} ppb
                    </strong>
                    <span className="text-[9px] text-amber-600 block">ไนโตรเจนไดออกไซด์</span>
                  </div>
                  <div className="p-2 rounded-xl bg-sky-50/70 border border-sky-100">
                    <span className="text-[10px] text-sky-700 block">
                      ก๊าซ CO<sub>2</sub>
                    </span>
                    <strong className="text-xs font-bold text-sky-900">
                      {selectedLocation.co2} kg/h
                    </strong>
                    <span className="text-[9px] text-sky-600 block">คาร์บอนไดออกไซด์</span>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200/70 text-xs text-emerald-950">
                  <strong>คำแนะนำเส้นทางและสิ่งแวดล้อม:</strong> {selectedLocation.advice}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openRoutePlanner('main', selectedLocation.id)}
                    className="py-2.5 px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow"
                  >
                    <Navigation className="h-4 w-4" />
                    <span>นำทางมาจุดนี้</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextOrigin: OriginPoint = {
                        id: selectedLocation.id,
                        name: selectedLocation.name,
                        lat: selectedLocation.lat,
                        lng: selectedLocation.lng,
                      };
                      setOrigin(nextOrigin);
                      setDrawer({ type: 'planner', defaultKind: 'main' });
                      void calculateRoutePreview('main', nextOrigin);
                      notify(`ตั้งจุดเริ่มต้นเป็น: ${selectedLocation.short}`);
                    }}
                    className="py-2.5 px-3 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow"
                  >
                    <MapPin className="h-4 w-4" />
                    <span>ตั้งเป็นจุดเริ่มต้น</span>
                  </button>
                </div>
              </>
            )}

            {drawer.type === 'googlePlace' && (
              <div className="space-y-3">
                <div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900">
                    📍 สถานที่จาก Google Maps
                  </span>
                  <h2 className="text-base font-extrabold text-slate-800 mt-1">
                    {drawer.place.name}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">{drawer.place.address}</p>
                  <p className="text-[11px] text-slate-400 font-mono mt-0.5 tabular-nums">
                    {drawer.place.lat.toFixed(5)}°N, {drawer.place.lng.toFixed(5)}°E
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => openRoutePlanner('main', drawer.place.id)}
                    className="py-2.5 px-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow"
                  >
                    <Navigation className="h-4 w-4" />
                    <span>นำทางมาที่นี่</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextOrigin: OriginPoint = {
                        id: drawer.place.id,
                        name: drawer.place.name,
                        lat: drawer.place.lat,
                        lng: drawer.place.lng,
                      };
                      setOrigin(nextOrigin);
                      setDrawer({ type: 'planner', defaultKind: 'main' });
                      void calculateRoutePreview('main', nextOrigin);
                      notify(`ตั้งจุดเริ่มต้นเป็น: ${drawer.place.name}`);
                    }}
                    className="py-2.5 px-3 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow"
                  >
                    <MapPin className="h-4 w-4" />
                    <span>ตั้งเป็นจุดเริ่มต้น</span>
                  </button>
                </div>
              </div>
            )}

            {drawer.type === 'coord' && (
              <div className="space-y-3">
                <div>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                      isOutsideChalongArea(drawer.lat, drawer.lng)
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-sky-100 text-sky-800'
                    }`}
                  >
                    📍 พิกัดที่เลือกบน Google Maps{' '}
                    {isOutsideChalongArea(drawer.lat, drawer.lng)
                      ? '(นอกพื้นที่ ต.ฉลอง)'
                      : '(ในพื้นที่ ต.ฉลอง)'}
                  </span>
                  <h3 className="text-base font-extrabold text-slate-800 mt-1 font-mono tabular-nums">
                    {drawer.lat}°N, {drawer.lng}°E
                  </h3>
                  <p className="text-xs text-slate-500">
                    เลือกตั้งเป็นจุดเริ่มต้น จุดหมาย หรือเปิดดูในแอป Google Maps ได้ทันที
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const nextOrigin: OriginPoint = {
                        id: 'picked-coord',
                        name: `จุดที่เลือก (${drawer.lat.toFixed(5)}, ${drawer.lng.toFixed(5)})`,
                        lat: drawer.lat,
                        lng: drawer.lng,
                      };
                      setOrigin(nextOrigin);
                      setDrawer({ type: 'planner', defaultKind: 'main' });
                      void calculateRoutePreview('main', nextOrigin);
                      notify(`ตั้งจุดเริ่มต้นเป็นพิกัด ${drawer.lat.toFixed(5)}, ${drawer.lng.toFixed(5)} แล้ว`);
                    }}
                    className="py-2.5 px-2 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center justify-center gap-1"
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    <span>จุดเริ่มต้น</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const customPin: CustomPlacePin = {
                        id: `coord-${drawer.lat}-${drawer.lng}`,
                        name: `จุดหมาย (${drawer.lat.toFixed(4)}, ${drawer.lng.toFixed(4)})`,
                        address: 'พิกัดบนแผนที่ Google Maps',
                        lat: drawer.lat,
                        lng: drawer.lng,
                      };
                      setCustomDestPlace(customPin);
                      openRoutePlanner('main', customPin.id);
                    }}
                    className="py-2.5 px-2 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    <span>นำทางมาที่นี่</span>
                  </button>
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${drawer.lat},${drawer.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 px-2 rounded-2xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold flex items-center justify-center"
                  >
                    <span>Google Maps</span>
                  </a>
                </div>
              </div>
            )}

            {drawer.type === 'planner' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <RouteIcon className="h-4 w-4 text-emerald-700" />
                    <h2 className="text-sm sm:text-base font-extrabold text-slate-800">
                      วางแผนเส้นทาง Google Maps • ต.ฉลอง
                    </h2>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-sky-100 text-sky-900">
                    🛰️ GPS จริง + Routes API
                  </span>
                </div>

                {/* Travel Mode Selector */}
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'car' as NavTravelMode, label: 'รถยนต์' },
                    { id: 'motorcycle' as NavTravelMode, label: 'รถจักรยานยนต์' },
                    { id: 'walk' as NavTravelMode, label: 'เดินเท้า' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setTravelMode(m.id);
                        void calculateRoutePreview(previewRoute?.activeKind ?? 'main', origin, destId, m.id);
                      }}
                      className={`py-2 px-2 rounded-xl text-xs flex items-center justify-center gap-1.5 transition ${
                        travelMode === m.id
                          ? 'bg-emerald-700 text-white font-bold shadow'
                          : 'bg-white text-slate-700 border border-slate-200 font-semibold hover:bg-slate-50'
                      }`}
                    >
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500">
                  {travelMode === 'car'
                    ? 'คำนวณเส้นทางรถยนต์พร้อมข้อมูลจราจรจริง (Traffic-Aware) จาก Google Maps'
                    : 'หมายเหตุ: เส้นทางรถจักรยานยนต์/เดินเท้าอยู่ในช่วงเบต้า อาจมีบางจุดที่ไม่มีทางเท้าหรือทางเฉพาะ กรุณาใช้ความระมัดระวังในการเดินทาง'}
                </p>

                {routeError && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-medium">
                    {routeError}
                  </div>
                )}

                {/* Origin & Destination Card */}
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700">จุดเริ่มต้น (รองรับในและนอก ต.ฉลอง)</span>
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setDrawer({ type: 'closed' });
                          notify('แตะลงบนจุดใดก็ได้บนแผนที่เพื่อเลือกเป็นจุดเริ่มต้น');
                        }}
                        className="text-emerald-700 font-bold hover:underline"
                      >
                        จิ้มบนแผนที่
                      </button>
                      <button
                        type="button"
                        onClick={() => void requestLiveOriginGPS()}
                        className="text-sky-700 font-bold hover:underline"
                      >
                        GPS ปัจจุบัน
                      </button>
                    </div>
                  </div>

                  <select
                    value={locations.some((l) => l.id === origin.id) ? origin.id : '__CURRENT__'}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__CURRENT__') return;
                      const found = locations.find((l) => l.id === val);
                      if (found) {
                        const nextOrig = {
                          id: found.id,
                          name: found.name,
                          lat: found.lat,
                          lng: found.lng,
                        };
                        setOrigin(nextOrig);
                        if (map) {
                          map.panTo({ lat: found.lat, lng: found.lng });
                          map.setZoom(14);
                        }
                        void calculateRoutePreview(previewRoute?.activeKind ?? 'main', nextOrig);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800"
                  >
                    <option value="__CURRENT__">📍 ปัจจุบัน: {origin.name}</option>
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>

                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="font-mono text-slate-500">
                      พิกัด: {origin.lat.toFixed(5)}°N, {origin.lng.toFixed(5)}°E
                      {isOutsideChalongArea(origin.lat, origin.lng) ? ' (นอกพื้นที่ ต.ฉลอง)' : ''}
                    </span>
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${origin.lat},${origin.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sky-700 font-bold hover:underline"
                    >
                      เปิดใน Google Maps
                    </a>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={gmapsOriginText}
                      onChange={(e) => setGmapsOriginText(e.target.value)}
                      placeholder="พิมพ์ชื่อสถานที่ ลิงก์ Google Maps หรือพิกัด เช่น 7.82213, 98.34092"
                      className="flex-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => void handleApplyGmapsOrigin()}
                      className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shrink-0"
                    >
                      ดึงพิกัด
                    </button>
                  </div>

                  {/* Quick Out-of-Area Presets */}
                  <div className="flex items-center gap-1.5 flex-wrap text-[10px]">
                    <span className="text-slate-500 font-semibold">จุดนอก ต.ฉลอง:</span>
                    {[
                      { label: 'ตัวเมืองภูเก็ต', full: 'ตัวเมืองภูเก็ต (หอนาฬิกา)', lat: 7.8842, lng: 98.3923 },
                      { label: 'สนามบินภูเก็ต', full: 'ท่าอากาศยานนานาชาติภูเก็ต', lat: 8.1132, lng: 98.3169 },
                      { label: 'หาดป่าตอง', full: 'หาดป่าตอง ภูเก็ต', lat: 7.8965, lng: 98.2965 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          const nextOrig: OriginPoint = {
                            id: `preset-${preset.label}`,
                            name: `${preset.full} (นอกพื้นที่ ต.ฉลอง • ${preset.lat.toFixed(5)}, ${preset.lng.toFixed(5)})`,
                            lat: preset.lat,
                            lng: preset.lng,
                          };
                          setOrigin(nextOrig);
                          if (map) {
                            map.panTo({ lat: preset.lat, lng: preset.lng });
                            map.setZoom(11);
                          }
                          void calculateRoutePreview(previewRoute?.activeKind ?? 'main', nextOrig);
                          notify(`ตั้งจุดเริ่มต้นนอกพื้นที่: ${preset.full}`);
                        }}
                        className="px-2 py-0.5 rounded-lg bg-white hover:bg-sky-50 text-sky-800 border border-slate-200 font-semibold"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <div className="pt-1 border-t border-slate-200/70">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      จุดหมายปลายทาง
                    </label>
                    <select
                      value={destId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDestId(val);
                        void calculateRoutePreview(previewRoute?.activeKind ?? 'main', origin, val, travelMode);
                      }}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800"
                    >
                      {customDestPlace && (
                        <option value={customDestPlace.id}>📍 {customDestPlace.name}</option>
                      )}
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ({l.trafficStatus})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Route Comparison Cards (Main vs Shortcut) */}
                {previewRoute && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewRoute((prev) => (prev ? { ...prev, activeKind: 'main' } : prev))
                        }
                        className={`p-3 rounded-2xl text-left border-2 transition ${
                          previewRoute.activeKind === 'main'
                            ? 'border-emerald-600 bg-emerald-50/70'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div
                          className={`flex items-center justify-between text-[11px] font-bold ${
                            previewRoute.activeKind === 'main' ? 'text-emerald-800' : 'text-slate-600'
                          }`}
                        >
                          <span>🛣️ เส้นทางหลัก</span>
                          {previewRoute.activeKind === 'main' && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px]">
                              เลือกอยู่
                            </span>
                          )}
                        </div>
                        <div className="text-base font-extrabold text-slate-900 mt-1 tabular-nums">
                          {previewRoute.main.minutes} นาที
                        </div>
                        <div className="text-[11px] text-slate-600 tabular-nums">
                          ระยะทาง {previewRoute.main.distKm} กม.
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setPreviewRoute((prev) => (prev ? { ...prev, activeKind: 'shortcut' } : prev))
                        }
                        className={`p-3 rounded-2xl text-left border-2 transition ${
                          previewRoute.activeKind === 'shortcut'
                            ? 'border-amber-500 bg-amber-50/70'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div
                          className={`flex items-center justify-between text-[11px] font-bold ${
                            previewRoute.activeKind === 'shortcut' ? 'text-amber-800' : 'text-slate-600'
                          }`}
                        >
                          <span>⚡ ทางลัด/ทางเลือก</span>
                          {previewRoute.activeKind === 'shortcut' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px]">
                              เลือกอยู่
                            </span>
                          )}
                        </div>
                        <div className="text-base font-extrabold text-slate-900 mt-1 tabular-nums">
                          {previewRoute.shortcut.minutes} นาที
                        </div>
                        <div className="text-[11px] text-slate-600 truncate tabular-nums">
                          ระยะทาง {previewRoute.shortcut.distKm} กม. • {previewRoute.shortcut.label}
                        </div>
                      </button>
                    </div>

                    {/* Preview of Turn-by-Turn Steps from Google Routes API */}
                    {previewRoute[previewRoute.activeKind].steps.length > 0 && (
                      <div className="p-2.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700">
                          ขั้นตอนนำทาง (Turn-by-Turn):
                        </div>
                        <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                          {previewRoute[previewRoute.activeKind].steps.map((st, idx) => {
                            const b = formatManeuverBadge(st.maneuver);
                            return (
                              <div
                                key={`${idx}-${st.instruction.slice(0, 12)}`}
                                className="flex items-center justify-between gap-2 text-[11px] text-slate-700"
                              >
                                <span className="truncate">
                                  <strong className="text-emerald-700 mr-1">{b.symbol}</strong>
                                  {st.instruction}
                                </span>
                                <span className="text-[10px] font-semibold text-slate-500 shrink-0 tabular-nums">
                                  {formatMetersLabel(st.distanceMeters)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={calculatingRoute || !previewRoute}
                    onClick={startGpsNavigation}
                    className="flex-1 py-3 px-4 rounded-2xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white font-bold text-xs sm:text-sm shadow-lg flex items-center justify-center gap-2 transition"
                  >
                    <Navigation className="h-4 w-4" />
                    <span>
                      {calculatingRoute ? 'กำลังคำนวณเส้นทางจริง...' : 'เริ่มนำทาง (Turn-by-Turn GPS)'}
                    </span>
                  </button>
                  {previewRoute && (
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&origin=${previewRoute.origin.lat},${previewRoute.origin.lng}&destination=${previewRoute.dest.lat},${previewRoute.dest.lng}&travelmode=${
                        travelMode === 'walk'
                          ? 'walking'
                          : travelMode === 'motorcycle'
                            ? 'two-wheeler'
                            : 'driving'
                      }`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-3 px-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center gap-1 shrink-0"
                    >
                      <span>แอป Google Maps</span>
                    </a>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Add Chalong Place Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-[500] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">เพิ่มสถานที่ในตำบลฉลอง</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              บันทึกสถานที่ โรงเรียน หรือจุดตรวจวัดใหม่ในพื้นที่ตำบลฉลอง อำเภอเมืองภูเก็ต
            </p>
            <form onSubmit={handleCreateLocation} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  ชื่อสถานที่ / โรงเรียน
                </label>
                <input
                  type="text"
                  required
                  value={newLocForm.nameTh}
                  onChange={(e) => setNewLocForm({ ...newLocForm, nameTh: e.target.value })}
                  placeholder="เช่น โรงเรียนอนุบาลฉลอง"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">ประเภทสถานที่</label>
                <select
                  value={newLocForm.category}
                  onChange={(e) => setNewLocForm({ ...newLocForm, category: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="school">โรงเรียน / สถานศึกษา</option>
                  <option value="intersection">แยกจราจร / ถนน</option>
                  <option value="hospital">โรงพยาบาล / คลินิก</option>
                  <option value="temple">วัด / ศาสนสถาน</option>
                  <option value="government">สถานที่ราชการ</option>
                  <option value="pier">ท่าเรือ / ชายฝั่ง</option>
                  <option value="commercial">ตลาด / ย่านการค้า</option>
                  <option value="park">สวนสาธารณะ / พื้นที่สีเขียว</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ละติจูด (Lat)</label>
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={newLocForm.lat}
                    onChange={(e) => setNewLocForm({ ...newLocForm, lat: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ลองจิจูด (Lng)</label>
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={newLocForm.lng}
                    onChange={(e) => setNewLocForm({ ...newLocForm, lng: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm tabular-nums"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={savingLoc}
                className="w-full rounded-xl bg-[#0B3B24] py-2.5 text-sm font-semibold text-white hover:bg-[#104E31] disabled:opacity-60"
              >
                {savingLoc ? 'กำลังบันทึก...' : 'บันทึกสถานที่ลงแผนที่ตำบลฉลอง'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export const SmartMapView: React.FC<SmartMapViewProps> = (props) => {
  if (!GOOGLE_MAPS_API_KEY) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 bg-slate-50 text-center">
        <div className="max-w-md rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
          ยังไม่ได้กำหนดค่า Google Maps API Key (`VITE_GOOGLE_MAPS_API_KEY`) กรุณาตรวจสอบการตั้งค่าระบบ
        </div>
      </div>
    );
  }

  return (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      language="th"
      region="TH"
      version="beta"
      libraries={['marker', 'routes', 'places']}
    >
      <SmartMapInner {...props} />
    </APIProvider>
  );
};
