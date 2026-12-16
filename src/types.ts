export type NavTab =
  | 'dashboard'
  | 'map'
  | 'traffic'
  | 'air'
  | 'temperature'
  | 'statistics'
  | 'profile';

export type SourceType = 'LIVE_API' | 'AI_VISION' | 'IOT_SENSOR' | 'TEST_DATA' | 'NO_DATA';

export interface UserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  authProvider: string;
  role: string;
  subdistrict: string;
  district: string;
  createdAt?: string;
}

export interface SyncStatus {
  synced: boolean;
  lastSyncedAt: string | null;
  weatherSource: string;
  airSource: string;
  error?: string;
}

export interface GasReading {
  id: number;
  gasType: 'CO' | 'CO2' | 'NO2' | 'SO2' | 'O3';
  value: number;
  unit: string;
  statusLevel: string;
  sourceType: SourceType;
  sourceName: string;
  measuredAt: string;
}

export interface VehicleCountRecord {
  id: number;
  trafficStationId: number;
  locationId: number;
  cars: number;
  motorcycles: number;
  buses: number;
  trucks: number;
  totalVehicles: number;
  congestionLevel: 'green' | 'yellow' | 'orange' | 'red';
  unit: string;
  sourceType: SourceType;
  sourceName: string;
  notes?: string | null;
  measuredAt: string;
}

export interface TrafficStation {
  id: number;
  locationId: number;
  stationCode: string;
  roadName: string;
  cameraName: string;
  connectionStatus: 'CONNECTED' | 'DISCONNECTED' | 'MAINTENANCE';
  aiModel: string;
  sourceType: SourceType;
  updatedAt: string;
  location: MapLocation | null;
  latestRealCount: VehicleCountRecord | null;
  latestAnyCount: VehicleCountRecord | null;
  recentCounts: VehicleCountRecord[];
}

export interface DustMeasurement {
  id: number;
  airStationId: number;
  locationId: number;
  pm25: number | null;
  pm10: number | null;
  aqiCategory: string;
  unit: string;
  sourceType: SourceType;
  sourceName: string;
  measuredAt: string;
}

export interface AirQualityStation {
  id: number;
  locationId: number;
  stationCode: string;
  stationName: string;
  providerName: string;
  connectionStatus: string;
  supportsPm: boolean;
  supportsGases: boolean;
  supportsCo2: boolean;
  updatedAt: string;
  location: MapLocation | null;
  latestDust: DustMeasurement | null;
  latestGases: Record<'CO' | 'CO2' | 'NO2' | 'SO2' | 'O3', GasReading | null>;
}

export interface TemperatureMeasurement {
  id: number;
  locationId: number;
  temperatureC: number;
  apparentTempC: number | null;
  tempMinC: number | null;
  tempMaxC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
  unit: string;
  sourceType: SourceType;
  sourceName: string;
  measuredAt: string;
}

export interface MapLocation {
  id: number;
  code: string;
  nameTh: string;
  shortName?: string;
  legacyId?: string;
  nameEn: string;
  category: string;
  subdistrict: string;
  district: string;
  province: string;
  lat: number;
  lng: number;
  hasTraffic: boolean;
  hasAir: boolean;
  hasTemperature: boolean;
  connectionStatus: 'CONNECTED' | 'DISCONNECTED' | 'MAINTENANCE';
  dataSourceName: string;
  baseVehicles?: number;
  basePm25?: number;
  baseTemp?: number;
  roadDesc?: string;
  advice?: string;
  vibeScore?: number;
  trafficStation?: TrafficStation | null;
  airStation?: AirQualityStation | null;
  latestVehicle?: VehicleCountRecord | null;
  latestDust?: DustMeasurement | null;
  latestTemp?: TemperatureMeasurement | null;
  latestGases?: Record<string, GasReading>;
}

export interface RouteStep {
  instruction: string;
  distanceM: number;
  durationSec: number;
  name: string;
}

export interface ShortcutRoute {
  id: string;
  nameTh: string;
  descriptionTh: string;
  avoidsStationCodes: string[];
  estimatedSavedMin: number;
  avoidsCongested: boolean;
  waypoints?: Array<[number, number]>;
  coordinates: Array<[number, number]>;
  distanceKm: number;
  durationMin: number;
}

export interface NavigationRoutePayload {
  primaryRoute: {
    coordinates: Array<[number, number]>;
    distanceKm: number;
    durationMin: number;
    steps: RouteStep[];
    hasCongestionAlert: boolean;
    congestedPlaces: Array<{
      nameTh: string;
      code: string;
      congestionLevel?: string;
      totalVehicles?: number;
    }>;
  };
  shortcuts: ShortcutRoute[];
}

export interface DashboardPayload {
  syncStatus: SyncStatus;
  stationCount: number;
  kpis: {
    traffic: {
      status: 'CONNECTED' | 'NO_DATA';
      totalVehicles: number | null;
      congestionLevel: 'green' | 'yellow' | 'orange' | 'red' | null;
      stationCountWithData?: number;
      sourceType?: SourceType;
      sourceName?: string;
      measuredAt?: string;
      latestTestSample?: VehicleCountRecord | null;
      message?: string;
    };
    pm25: {
      status: 'CONNECTED' | 'NO_DATA';
      value?: number | null;
      unit?: string;
      category?: string;
      sourceType?: SourceType;
      sourceName?: string;
      measuredAt?: string;
    };
    pm10: {
      status: 'CONNECTED' | 'NO_DATA';
      value?: number | null;
      unit?: string;
      category?: string;
      sourceType?: SourceType;
      sourceName?: string;
      measuredAt?: string;
    };
    gases: Record<'CO' | 'CO2' | 'NO2' | 'SO2' | 'O3', GasReading | null>;
    temperature: {
      status: 'CONNECTED' | 'NO_DATA';
      value?: number;
      apparentTempC?: number | null;
      tempMinC?: number | null;
      tempMaxC?: number | null;
      humidityPct?: number | null;
      windSpeedKmh?: number | null;
      unit?: string;
      sourceType?: SourceType;
      sourceName?: string;
      measuredAt?: string;
    };
  };
  trend14Days: Array<{
    date: string;
    label: string;
    pm25: number | null;
    pm10: number | null;
    temperature: number | null;
    co: number | null;
    no2: number | null;
    o3: number | null;
    vehicles: number | null;
    vehiclesTest: number | null;
  }>;
}

export interface MeasurementHistoryRecord {
  id: number;
  locationId: number;
  locationName: string;
  category: string;
  metricName: string;
  numericValue: number;
  unit: string;
  statusCode: string;
  sourceType: SourceType;
  sourceName: string;
  lat: number;
  lng: number;
  measuredAt: string;
}
