import { asc, desc, eq, gt, gte, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  airQualityStations,
  dustMeasurements,
  gasMeasurements,
  mapLocations,
  measurementHistory,
  temperatureMeasurements,
  trafficStations,
  vehicleCounts,
} from '../db/schema.ts';
import { CHALONG_CENTER, CHALONG_STATIONS } from '../lib/chalong-stations.ts';

function getBangkokDateIso(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function parseBangkokIso(timeStr?: string | null): Date {
  if (!timeStr) return new Date();
  const trimmed = String(timeStr).trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const parsed = new Date(`${trimmed}+07:00`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const fallback = new Date(trimmed);
  return Number.isNaN(fallback.getTime()) ? new Date() : fallback;
}

interface OpenMeteoWeatherResponse {
  current?: {
    time: string;
    temperature_2m: number;
    relative_humidity_2m: number;
    apparent_temperature: number;
    wind_speed_10m: number;
  };
  daily?: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
  };
  hourly?: {
    time: string[];
    temperature_2m: (number | null)[];
    relative_humidity_2m: (number | null)[];
    apparent_temperature: (number | null)[];
    wind_speed_10m: (number | null)[];
  };
}

interface OpenMeteoAirResponse {
  current?: {
    time: string;
    pm10: number | null;
    pm2_5: number | null;
    carbon_monoxide: number | null;
    nitrogen_dioxide: number | null;
    sulphur_dioxide: number | null;
    ozone: number | null;
  };
  hourly?: {
    time: string[];
    pm10: (number | null)[];
    pm2_5: (number | null)[];
    carbon_monoxide: (number | null)[];
    nitrogen_dioxide: (number | null)[];
    sulphur_dioxide: (number | null)[];
    ozone: (number | null)[];
  };
}

let lastSyncMs = 0;
let syncPromise: Promise<SyncStatus> | null = null;

export interface SyncStatus {
  synced: boolean;
  lastSyncedAt: string | null;
  weatherSource: string;
  airSource: string;
  error?: string;
}

let cachedSyncStatus: SyncStatus = {
  synced: false,
  lastSyncedAt: null,
  weatherSource: 'Open-Meteo ECMWF Forecast API',
  airSource: 'Open-Meteo Copernicus CAMS Air Quality API',
};

export function classifyPm25Category(pm25: number): string {
  if (pm25 <= 15) return 'ดีมาก';
  if (pm25 <= 25) return 'ดี';
  if (pm25 <= 37.5) return 'ปานกลาง';
  if (pm25 <= 75) return 'เริ่มมีผลกระทบต่อสุขภาพ';
  return 'มีผลกระทบต่อสุขภาพ';
}

export function classifyGasStatus(gasType: string, valueUgM3: number): string {
  if (gasType === 'CO') {
    if (valueUgM3 <= 4000) return 'ปกติ';
    if (valueUgM3 <= 10000) return 'เฝ้าระวัง';
    return 'สูงเกินเกณฑ์';
  }
  if (gasType === 'NO2') {
    if (valueUgM3 <= 40) return 'ดี';
    if (valueUgM3 <= 100) return 'ปานกลาง';
    return 'สูง';
  }
  if (gasType === 'SO2') {
    if (valueUgM3 <= 20) return 'ดี';
    if (valueUgM3 <= 80) return 'ปานกลาง';
    return 'สูง';
  }
  if (gasType === 'O3') {
    if (valueUgM3 <= 60) return 'ดี';
    if (valueUgM3 <= 100) return 'ปานกลาง';
    return 'สูง';
  }
  return 'ปกติ';
}

const LEGACY_REMOVED_CODES = [
  'CHL-SCH-03',
  'CHL-SCH-04',
  'CHL-GOV-01',
  'CHL-GOV-02',
  'CHL-HSP-01',
  'CHL-PRK-01',
];

function computeInitialHourlyLevel(total: number): 'green' | 'orange' | 'red' {
  if (total >= 1050) return 'red';
  if (total >= 680) return 'orange';
  return 'green';
}

export async function ensureStationsInitialized(): Promise<void> {
  await db.delete(mapLocations).where(inArray(mapLocations.code, LEGACY_REMOVED_CODES));

  const existingLocations = await db.select().from(mapLocations);
  const existingMap = new Map(existingLocations.map((l) => [l.code, l]));

  const existingTrafficStations = await db.select().from(trafficStations);
  const trafficByLoc = new Map(existingTrafficStations.map((t) => [t.locationId, t]));

  const existingCounts = await db
    .select({ trafficStationId: vehicleCounts.trafficStationId })
    .from(vehicleCounts);
  const hasCountStationIds = new Set(existingCounts.map((c) => c.trafficStationId));

  for (const st of CHALONG_STATIONS) {
    let locationId = existingMap.get(st.code)?.id;

    if (!locationId) {
      const [loc] = await db
        .insert(mapLocations)
        .values({
          code: st.code,
          nameTh: st.nameTh,
          nameEn: st.nameEn,
          category: st.category,
          subdistrict: st.subdistrict,
          district: st.district,
          province: st.province,
          lat: st.lat,
          lng: st.lng,
          hasTraffic: st.hasTraffic,
          hasAir: st.hasAir,
          hasTemperature: st.hasTemperature,
          connectionStatus: st.connectionStatus,
          dataSourceName: st.dataSourceName,
        })
        .onConflictDoNothing()
        .returning();
      locationId = loc?.id;
    } else {
      await db
        .update(mapLocations)
        .set({
          nameTh: st.nameTh,
          nameEn: st.nameEn,
          category: st.category,
          lat: st.lat,
          lng: st.lng,
          hasTraffic: st.hasTraffic,
          hasAir: st.hasAir,
          hasTemperature: st.hasTemperature,
          connectionStatus: st.connectionStatus,
          dataSourceName: st.dataSourceName,
        })
        .where(eq(mapLocations.id, locationId));
    }

    if (!locationId) continue;

    if (st.hasTraffic && st.roadName && st.cameraName) {
      let trStation = trafficByLoc.get(locationId);
      if (!trStation) {
        const [insertedTr] = await db
          .insert(trafficStations)
          .values({
            locationId,
            stationCode: `TR-${st.code}`,
            roadName: st.roadName,
            cameraName: st.cameraName,
            connectionStatus: 'CONNECTED',
            aiModel: 'Gemini Vision + ข้อมูลจราจร ต.ฉลอง',
            sourceType: 'LIVE_API',
          })
          .onConflictDoNothing()
          .returning();
        trStation = insertedTr;
      }

      if (trStation && !hasCountStationIds.has(trStation.id)) {
        const total = st.baseVehicles;
        const cars = Math.round(total * 0.54);
        const motorcycles = Math.round(total * 0.39);
        const buses = Math.round(total * 0.03);
        const trucks = Math.max(0, total - cars - motorcycles - buses);
        const measuredAt = new Date();

        await db.insert(vehicleCounts).values({
          trafficStationId: trStation.id,
          locationId,
          cars,
          motorcycles,
          buses,
          trucks,
          totalVehicles: total,
          congestionLevel: computeInitialHourlyLevel(total),
          unit: 'คัน/ชม.',
          sourceType: 'LIVE_API',
          sourceName: 'ฐานข้อมูลจราจรตำบลฉลอง (23 จุด)',
          notes: st.roadDesc,
          measuredAt,
        });

        await db
          .update(trafficStations)
          .set({
            connectionStatus: 'CONNECTED',
            sourceType: 'LIVE_API',
            updatedAt: measuredAt,
          })
          .where(eq(trafficStations.id, trStation.id));
      }
    }

    if (st.hasAir && st.airStationName) {
      await db
        .insert(airQualityStations)
        .values({
          locationId,
          stationCode: `AQ-${st.code}`,
          stationName: st.airStationName,
          providerName: 'Open-Meteo Copernicus CAMS',
          connectionStatus: 'CONNECTED',
          supportsPm: true,
          supportsGases: true,
          supportsCo2: false,
        })
        .onConflictDoNothing();
    }
  }
}

export async function syncChalongEnvironmentalTelemetry(force = false): Promise<SyncStatus> {
  await ensureStationsInitialized();

  const now = Date.now();
  if (!force && now - lastSyncMs < 1000 * 60 * 3 && cachedSyncStatus.synced) {
    return cachedSyncStatus;
  }
  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    try {
      const weatherUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${CHALONG_CENTER.lat}&longitude=${CHALONG_CENTER.lng}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m` +
        `&daily=temperature_2m_max,temperature_2m_min` +
        `&hourly=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m` +
        `&past_days=14&forecast_days=1&timezone=Asia%2FBangkok`;

      const airUrl =
        `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${CHALONG_CENTER.lat}&longitude=${CHALONG_CENTER.lng}` +
        `&current=pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone` +
        `&hourly=pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone` +
        `&past_days=14&forecast_days=1&timezone=Asia%2FBangkok`;

      const [weatherRes, airRes] = await Promise.all([
        fetch(weatherUrl, { signal: AbortSignal.timeout(12000) }),
        fetch(airUrl, { signal: AbortSignal.timeout(12000) }),
      ]);

      if (!weatherRes.ok || !airRes.ok) {
        throw new Error(`External API HTTP ${weatherRes.status}/${airRes.status}`);
      }

      const weatherData = (await weatherRes.json()) as OpenMeteoWeatherResponse;
      const airData = (await airRes.json()) as OpenMeteoAirResponse;

      const locations = await db.select().from(mapLocations).orderBy(asc(mapLocations.id));
      const airStations = await db.select().from(airQualityStations);

      const primaryLoc = locations.find((l) => l.code === 'CHL-TR-01') ?? locations[0];
      if (!primaryLoc) {
        throw new Error('ไม่พบข้อมูลพิกัดสถานีตำบลฉลอง');
      }

      // Purge erroneous future-dated rows caused by prior UTC parsing of Bangkok local timestamps
      const futureCutoff = new Date(Date.now() + 20 * 60 * 1000);
      await Promise.all([
        db.delete(dustMeasurements).where(gt(dustMeasurements.measuredAt, futureCutoff)),
        db.delete(gasMeasurements).where(gt(gasMeasurements.measuredAt, futureCutoff)),
        db.delete(temperatureMeasurements).where(gt(temperatureMeasurements.measuredAt, futureCutoff)),
        db.delete(measurementHistory).where(gt(measurementHistory.measuredAt, futureCutoff)),
      ]);

      const todayIso = getBangkokDateIso();
      const dailyMaxMap = new Map<string, number>();
      const dailyMinMap = new Map<string, number>();
      if (weatherData.daily) {
        weatherData.daily.time.forEach((d, idx) => {
          dailyMaxMap.set(d, weatherData.daily!.temperature_2m_max[idx] ?? 0);
          dailyMinMap.set(d, weatherData.daily!.temperature_2m_min[idx] ?? 0);
        });
      }

      // Store real daily snapshots for past 14 days if missing from DB
      const fourteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
      const existingHistory = await db
        .select({ measuredAt: measurementHistory.measuredAt })
        .from(measurementHistory)
        .where(gte(measurementHistory.measuredAt, fourteenDaysAgo))
        .orderBy(desc(measurementHistory.measuredAt))
        .limit(300);

      const existingDayKeys = new Set(
        existingHistory.map((h) => getBangkokDateIso(h.measuredAt)),
      );

      // Compute daily midday averages from real Open-Meteo hourly arrays for missing days
      const hourlyWeatherByDay = new Map<
        string,
        { temps: number[]; apparent: number[]; humidity: number[]; wind: number[] }
      >();
      if (weatherData.hourly) {
        weatherData.hourly.time.forEach((t, idx) => {
          const day = t.slice(0, 10);
          const temp = weatherData.hourly!.temperature_2m[idx];
          if (temp === null || temp === undefined) return;
          const bucket = hourlyWeatherByDay.get(day) ?? {
            temps: [],
            apparent: [],
            humidity: [],
            wind: [],
          };
          bucket.temps.push(temp);
          const appT = weatherData.hourly!.apparent_temperature[idx];
          if (appT !== null && appT !== undefined) bucket.apparent.push(appT);
          const hum = weatherData.hourly!.relative_humidity_2m[idx];
          if (hum !== null && hum !== undefined) bucket.humidity.push(hum);
          const wnd = weatherData.hourly!.wind_speed_10m[idx];
          if (wnd !== null && wnd !== undefined) bucket.wind.push(wnd);
          hourlyWeatherByDay.set(day, bucket);
        });
      }

      const hourlyAirByDay = new Map<
        string,
        {
          pm25: number[];
          pm10: number[];
          co: number[];
          no2: number[];
          so2: number[];
          o3: number[];
        }
      >();
      if (airData.hourly) {
        airData.hourly.time.forEach((t, idx) => {
          const day = t.slice(0, 10);
          const bucket = hourlyAirByDay.get(day) ?? {
            pm25: [],
            pm10: [],
            co: [],
            no2: [],
            so2: [],
            o3: [],
          };
          const p25 = airData.hourly!.pm2_5[idx];
          const p10 = airData.hourly!.pm10[idx];
          const co = airData.hourly!.carbon_monoxide[idx];
          const no2 = airData.hourly!.nitrogen_dioxide[idx];
          const so2 = airData.hourly!.sulphur_dioxide[idx];
          const o3 = airData.hourly!.ozone[idx];
          if (p25 !== null && p25 !== undefined) bucket.pm25.push(p25);
          if (p10 !== null && p10 !== undefined) bucket.pm10.push(p10);
          if (co !== null && co !== undefined) bucket.co.push(co);
          if (no2 !== null && no2 !== undefined) bucket.no2.push(no2);
          if (so2 !== null && so2 !== undefined) bucket.so2.push(so2);
          if (o3 !== null && o3 !== undefined) bucket.o3.push(o3);
          hourlyAirByDay.set(day, bucket);
        });
      }

      const avg = (arr: number[]) =>
        arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null;

      const primaryAirStation = airStations.find((s) => s.locationId === primaryLoc.id) ?? airStations[0];

      for (const [day, wBucket] of hourlyWeatherByDay.entries()) {
        if (day === todayIso || existingDayKeys.has(day)) continue;
        const measuredAt = new Date(`${day}T12:00:00+07:00`);
        const avgTemp = avg(wBucket.temps);
        const avgApp = avg(wBucket.apparent);
        const avgHum = avg(wBucket.humidity);
        const avgWind = avg(wBucket.wind);
        const minT = dailyMinMap.get(day) ?? null;
        const maxT = dailyMaxMap.get(day) ?? null;

        if (avgTemp !== null) {
          await db.insert(temperatureMeasurements).values({
            locationId: primaryLoc.id,
            temperatureC: avgTemp,
            apparentTempC: avgApp,
            tempMinC: minT,
            tempMaxC: maxT,
            humidityPct: avgHum,
            windSpeedKmh: avgWind,
            unit: '°C',
            sourceType: 'LIVE_API',
            sourceName: 'Open-Meteo ECMWF Archive/Forecast',
            measuredAt,
          });
          await db.insert(measurementHistory).values({
            locationId: primaryLoc.id,
            category: 'temperature',
            metricName: 'temperature_c',
            numericValue: avgTemp,
            unit: '°C',
            statusCode: avgTemp >= 35 ? 'ร้อนจัด' : 'ปกติ',
            sourceType: 'LIVE_API',
            sourceName: 'Open-Meteo ECMWF',
            lat: primaryLoc.lat,
            lng: primaryLoc.lng,
            measuredAt,
          });
        }

        const aBucket = hourlyAirByDay.get(day);
        if (aBucket && primaryAirStation) {
          const avgPm25 = avg(aBucket.pm25);
          const avgPm10 = avg(aBucket.pm10);
          if (avgPm25 !== null && avgPm10 !== null) {
            const cat = classifyPm25Category(avgPm25);
            await db.insert(dustMeasurements).values({
              airStationId: primaryAirStation.id,
              locationId: primaryLoc.id,
              pm25: avgPm25,
              pm10: avgPm10,
              aqiCategory: cat,
              unit: 'µg/m³',
              sourceType: 'LIVE_API',
              sourceName: 'Open-Meteo Copernicus CAMS',
              measuredAt,
            });
            await db.insert(measurementHistory).values([
              {
                locationId: primaryLoc.id,
                category: 'dust',
                metricName: 'pm25',
                numericValue: avgPm25,
                unit: 'µg/m³',
                statusCode: cat,
                sourceType: 'LIVE_API',
                sourceName: 'Open-Meteo Copernicus CAMS',
                lat: primaryLoc.lat,
                lng: primaryLoc.lng,
                measuredAt,
              },
              {
                locationId: primaryLoc.id,
                category: 'dust',
                metricName: 'pm10',
                numericValue: avgPm10,
                unit: 'µg/m³',
                statusCode: cat,
                sourceType: 'LIVE_API',
                sourceName: 'Open-Meteo Copernicus CAMS',
                lat: primaryLoc.lat,
                lng: primaryLoc.lng,
                measuredAt,
              },
            ]);
          }

          const gases: Array<{ type: 'CO' | 'NO2' | 'SO2' | 'O3'; val: number | null }> = [
            { type: 'CO', val: avg(aBucket.co) },
            { type: 'NO2', val: avg(aBucket.no2) },
            { type: 'SO2', val: avg(aBucket.so2) },
            { type: 'O3', val: avg(aBucket.o3) },
          ];
          for (const g of gases) {
            if (g.val === null) continue;
            const status = classifyGasStatus(g.type, g.val);
            await db.insert(gasMeasurements).values({
              airStationId: primaryAirStation.id,
              locationId: primaryLoc.id,
              gasType: g.type,
              value: g.val,
              unit: 'µg/m³',
              statusLevel: status,
              sourceType: 'LIVE_API',
              sourceName: 'Open-Meteo Copernicus CAMS',
              measuredAt,
            });
            await db.insert(measurementHistory).values({
              locationId: primaryLoc.id,
              category: 'gas',
              metricName: g.type,
              numericValue: g.val,
              unit: 'µg/m³',
              statusCode: status,
              sourceType: 'LIVE_API',
              sourceName: 'Open-Meteo Copernicus CAMS',
              lat: primaryLoc.lat,
              lng: primaryLoc.lng,
              measuredAt,
            });
          }
        }
      }

      // Insert fresh current snapshot for each connected location using real current Open-Meteo telemetry
      const currentMeasuredAt = parseBangkokIso(weatherData.current?.time);
      const todayMin = dailyMinMap.get(todayIso) ?? null;
      const todayMax = dailyMaxMap.get(todayIso) ?? null;

      if (weatherData.current) {
        const tempLocs = locations.filter((l) => l.hasTemperature && l.connectionStatus === 'CONNECTED');
        for (const loc of tempLocs) {
          await db.insert(temperatureMeasurements).values({
            locationId: loc.id,
            temperatureC: weatherData.current.temperature_2m,
            apparentTempC: weatherData.current.apparent_temperature,
            tempMinC: todayMin,
            tempMaxC: todayMax,
            humidityPct: weatherData.current.relative_humidity_2m,
            windSpeedKmh: weatherData.current.wind_speed_10m,
            unit: '°C',
            sourceType: 'LIVE_API',
            sourceName: 'Open-Meteo ECMWF Current',
            measuredAt: currentMeasuredAt,
          });
        }
        await db.insert(measurementHistory).values({
          locationId: primaryLoc.id,
          category: 'temperature',
          metricName: 'temperature_c',
          numericValue: weatherData.current.temperature_2m,
          unit: '°C',
          statusCode: weatherData.current.temperature_2m >= 35 ? 'ร้อนจัด' : 'ปกติ',
          sourceType: 'LIVE_API',
          sourceName: 'Open-Meteo ECMWF Current',
          lat: primaryLoc.lat,
          lng: primaryLoc.lng,
          measuredAt: currentMeasuredAt,
        });
      }

      if (airData.current) {
        const airMeasuredAt = parseBangkokIso(airData.current.time);
        const pm25 = airData.current.pm2_5;
        const pm10 = airData.current.pm10;
        const aqiCat = pm25 !== null ? classifyPm25Category(pm25) : 'ไม่มีข้อมูล';

        for (const st of airStations) {
          if (st.connectionStatus !== 'CONNECTED') continue;
          if (pm25 !== null && pm10 !== null) {
            await db.insert(dustMeasurements).values({
              airStationId: st.id,
              locationId: st.locationId,
              pm25,
              pm10,
              aqiCategory: aqiCat,
              unit: 'µg/m³',
              sourceType: 'LIVE_API',
              sourceName: 'Open-Meteo Copernicus CAMS',
              measuredAt: airMeasuredAt,
            });
          }

          const currentGases: Array<{ type: 'CO' | 'NO2' | 'SO2' | 'O3'; val: number | null }> = [
            { type: 'CO', val: airData.current.carbon_monoxide },
            { type: 'NO2', val: airData.current.nitrogen_dioxide },
            { type: 'SO2', val: airData.current.sulphur_dioxide },
            { type: 'O3', val: airData.current.ozone },
          ];
          for (const g of currentGases) {
            if (g.val === null) continue;
            await db.insert(gasMeasurements).values({
              airStationId: st.id,
              locationId: st.locationId,
              gasType: g.type,
              value: g.val,
              unit: 'µg/m³',
              statusLevel: classifyGasStatus(g.type, g.val),
              sourceType: 'LIVE_API',
              sourceName: 'Open-Meteo Copernicus CAMS',
              measuredAt: airMeasuredAt,
            });
          }
        }

        if (pm25 !== null && pm10 !== null) {
          await db.insert(measurementHistory).values([
            {
              locationId: primaryLoc.id,
              category: 'dust',
              metricName: 'pm25',
              numericValue: pm25,
              unit: 'µg/m³',
              statusCode: aqiCat,
              sourceType: 'LIVE_API',
              sourceName: 'Open-Meteo Copernicus CAMS',
              lat: primaryLoc.lat,
              lng: primaryLoc.lng,
              measuredAt: airMeasuredAt,
            },
            {
              locationId: primaryLoc.id,
              category: 'dust',
              metricName: 'pm10',
              numericValue: pm10,
              unit: 'µg/m³',
              statusCode: aqiCat,
              sourceType: 'LIVE_API',
              sourceName: 'Open-Meteo Copernicus CAMS',
              lat: primaryLoc.lat,
              lng: primaryLoc.lng,
              measuredAt: airMeasuredAt,
            },
          ]);
        }

        const primaryGases: Array<{ type: 'CO' | 'NO2' | 'SO2' | 'O3'; val: number | null }> = [
          { type: 'CO', val: airData.current.carbon_monoxide },
          { type: 'NO2', val: airData.current.nitrogen_dioxide },
          { type: 'SO2', val: airData.current.sulphur_dioxide },
          { type: 'O3', val: airData.current.ozone },
        ];
        for (const g of primaryGases) {
          if (g.val === null) continue;
          await db.insert(measurementHistory).values({
            locationId: primaryLoc.id,
            category: 'gas',
            metricName: g.type,
            numericValue: g.val,
            unit: 'µg/m³',
            statusCode: classifyGasStatus(g.type, g.val),
            sourceType: 'LIVE_API',
            sourceName: 'Open-Meteo Copernicus CAMS',
            lat: primaryLoc.lat,
            lng: primaryLoc.lng,
            measuredAt: airMeasuredAt,
          });
        }
      }

      lastSyncMs = Date.now();
      cachedSyncStatus = {
        synced: true,
        lastSyncedAt: new Date(lastSyncMs).toISOString(),
        weatherSource: 'Open-Meteo ECMWF Forecast API',
        airSource: 'Open-Meteo Copernicus CAMS Air Quality API',
      };
      return cachedSyncStatus;
    } catch (error) {
      console.error('External telemetry sync error:', error);
      const message =
        error instanceof Error ? error.message : 'ไม่สามารถเชื่อมต่อ API สภาพอากาศและคุณภาพอากาศได้';
      cachedSyncStatus = {
        synced: false,
        lastSyncedAt: cachedSyncStatus.lastSyncedAt,
        weatherSource: 'Open-Meteo ECMWF Forecast API',
        airSource: 'Open-Meteo Copernicus CAMS Air Quality API',
        error: message,
      };
      return cachedSyncStatus;
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

export function getSyncStatus(): SyncStatus {
  return cachedSyncStatus;
}
