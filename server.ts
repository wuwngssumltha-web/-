import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  airQualityStations,
  dustMeasurements,
  gasMeasurements,
  mapLocations,
  measurementHistory,
  temperatureMeasurements,
  trafficStations,
  users,
  vehicleCounts,
} from './src/db/schema.ts';
import {
  hashPassword,
  requireAuth,
  signSessionToken,
  verifyPassword,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { analyzeCctvTrafficImage, parseBulkTrafficText } from './src/services/gemini-vision.ts';
import { CHALONG_SHORTCUTS, CHALONG_STATIONS } from './src/lib/chalong-stations.ts';
import {
  classifyGasStatus,
  classifyPm25Category,
  ensureStationsInitialized,
  getSyncStatus,
  syncChalongEnvironmentalTelemetry,
} from './src/services/telemetry-sync.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' }));

function getBangkokDateKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function computeCongestionLevel(total: number): 'green' | 'yellow' | 'orange' | 'red' {
  if (total >= 1050) return 'red';
  if (total >= 680) return 'orange';
  if (total >= 120) return 'green';
  // Single-frame CCTV snapshot fallback
  if (total < 10) return 'green';
  if (total <= 20) return 'yellow';
  if (total <= 35) return 'orange';
  return 'red';
}

function sanitizeUser(u: typeof users.$inferSelect) {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    authProvider: u.authProvider,
    role: u.role,
    subdistrict: u.subdistrict,
    district: u.district,
    createdAt: u.createdAt,
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'phuket-smart-green-map' });
});

// ========================
// AUTHENTICATION ENDPOINTS
// ========================
app.post('/api/auth/register', async (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const displayName = String(req.body?.displayName ?? '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'รูปแบบอีเมลไม่ถูกต้อง' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร' });
      return;
    }
    if (!displayName || displayName.length < 2) {
      res.status(400).json({ error: 'กรุณาระบุชื่อผู้ใช้งานอย่างน้อย 2 ตัวอักษร' });
      return;
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing[0]) {
      res.status(409).json({ error: 'อีเมลนี้ถูกใช้งานในระบบแล้ว' });
      return;
    }

    const uid = `local:${crypto.randomUUID()}`;
    const passwordHash = hashPassword(password);
    const [created] = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName.slice(0, 80),
        passwordHash,
        authProvider: 'email',
        role: 'citizen',
      })
      .returning();

    const token = signSessionToken(created.uid, created.email);
    res.status(201).json({ token, user: sanitizeUser(created) });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'ไม่สามารถสมัครสมาชิกได้ในขณะนี้' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!email || !password) {
      res.status(400).json({ error: 'กรุณากรอกอีเมลและรหัสผ่าน' });
      return;
    }

    const found = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    const user = found[0];
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' });
      return;
    }

    const token = signSessionToken(user.uid, user.email);
    res.json({ token, user: sanitizeUser(user) });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'ไม่สามารถเข้าสู่ระบบได้ในขณะนี้' });
  }
});

app.post('/api/auth/guest', async (_req, res) => {
  const guestEmail = 'guest@chalong.phuket.local';
  try {
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.email, guestEmail))
      .limit(1);

    let guestUser = existing[0];
    if (!guestUser) {
      const [created] = await db
        .insert(users)
        .values({
          uid: `guest:${crypto.randomUUID()}`,
          email: guestEmail,
          displayName: 'ผู้เยี่ยมชม ต.ฉลอง',
          passwordHash: null,
          authProvider: 'guest',
          role: 'guest',
          subdistrict: 'ฉลอง',
          district: 'เมืองภูเก็ต',
        })
        .returning();
      guestUser = created;
    }

    const token = signSessionToken(guestUser.uid, guestUser.email);
    res.json({ token, user: sanitizeUser(guestUser) });
  } catch (error) {
    console.error('Guest DB sync fallback:', error);
    const fallbackUid = 'guest:chalong-public';
    const token = signSessionToken(fallbackUid, guestEmail);
    res.json({
      token,
      user: {
        id: 0,
        uid: fallbackUid,
        email: guestEmail,
        displayName: 'ผู้เยี่ยมชม ต.ฉลอง',
        authProvider: 'guest',
        role: 'guest',
        subdistrict: 'ฉลอง',
        district: 'เมืองภูเก็ต',
        createdAt: new Date(),
      },
    });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'กรุณากรอกอีเมลที่ลงทะเบียนไว้' });
      return;
    }

    const found = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!found[0] || found[0].authProvider !== 'email') {
      res.json({
        message: 'หากอีเมลนี้ลงทะเบียนด้วยรหัสผ่าน ระบบได้เตรียมรหัสยืนยันการตั้งรหัสผ่านใหม่แล้ว',
      });
      return;
    }

    const resetCode = String(crypto.randomInt(100000, 999999));
    const resetTokenHash = crypto.createHash('sha256').update(resetCode).digest('hex');
    const resetExpiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await db
      .update(users)
      .set({ resetTokenHash, resetExpiresAt, updatedAt: new Date() })
      .where(eq(users.id, found[0].id));

    res.json({
      message: 'สร้างรหัสยืนยันสำหรับตั้งรหัสผ่านใหม่เรียบร้อยแล้ว (มีอายุ 15 นาที)',
      previewResetCode: process.env['NODE_ENV'] !== 'production' ? resetCode : undefined,
    });
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({ error: 'ไม่สามารถดำเนินการรีเซ็ตรหัสผ่านได้' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const resetCode = String(req.body?.resetCode ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');

    if (!email || !resetCode || newPassword.length < 8) {
      res.status(400).json({ error: 'กรุณากรอกข้อมูลให้ครบและรหัสผ่านใหม่อย่างน้อย 8 ตัวอักษร' });
      return;
    }

    const found = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    const user = found[0];
    if (!user || !user.resetTokenHash || !user.resetExpiresAt) {
      res.status(400).json({ error: 'รหัสยืนยันไม่ถูกต้องหรือหมดอายุ' });
      return;
    }

    if (Date.now() > user.resetExpiresAt.getTime()) {
      res.status(400).json({ error: 'รหัสยืนยันหมดอายุแล้ว กรุณาขอรหัสใหม่' });
      return;
    }

    const inputHash = crypto.createHash('sha256').update(resetCode).digest('hex');
    if (inputHash !== user.resetTokenHash) {
      res.status(400).json({ error: 'รหัสยืนยันไม่ถูกต้อง' });
      return;
    }

    await db
      .update(users)
      .set({
        passwordHash: hashPassword(newPassword),
        resetTokenHash: null,
        resetExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    res.json({ message: 'เปลี่ยนรหัสผ่านสำเร็จ กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ error: 'ไม่สามารถตั้งรหัสผ่านใหม่ได้' });
  }
});

app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
  res.json({ user: req.authUser });
});

app.patch('/api/auth/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const authUser = req.authUser!;
    if (authUser.id === 0) {
      res.status(400).json({
        error: 'โหมดผู้เยี่ยมชมไม่สามารถบันทึกข้อมูลถาวรได้ กรุณาสมัครสมาชิกหรือเข้าสู่ระบบด้วยอีเมล',
      });
      return;
    }

    const displayName = String(req.body?.displayName ?? '').trim();
    const subdistrict = String(req.body?.subdistrict ?? '').trim();
    const district = String(req.body?.district ?? '').trim();
    const newPassword = req.body?.newPassword ? String(req.body.newPassword) : '';

    const updates: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (displayName.length >= 2) updates.displayName = displayName.slice(0, 80);
    if (subdistrict) updates.subdistrict = subdistrict.slice(0, 60);
    if (district) updates.district = district.slice(0, 60);

    if (newPassword) {
      if (authUser.authProvider !== 'email') {
        res.status(400).json({ error: 'บัญชี Google ไม่สามารถตั้งรหัสผ่านภายในแอปได้' });
        return;
      }
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร' });
        return;
      }
      updates.passwordHash = hashPassword(newPassword);
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, authUser.id))
      .returning();

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Profile update error:', error);
    res.status(500).json({ error: 'ไม่สามารถอัปเดตข้อมูลบัญชีผู้ใช้ได้' });
  }
});

// ========================
// TELEMETRY & DASHBOARD
// ========================
app.post('/api/telemetry/sync', requireAuth, async (_req, res) => {
  const status = await syncChalongEnvironmentalTelemetry(true);
  res.json(status);
});

app.get('/api/dashboard', requireAuth, async (_req, res) => {
  try {
    const syncStatus = await syncChalongEnvironmentalTelemetry(false);
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

    const [latestDustRows, latestGasRows, latestTempRows, latestTrafficRows, historyRows, stations] =
      await Promise.all([
        db.select().from(dustMeasurements).orderBy(desc(dustMeasurements.measuredAt)).limit(1),
        db.select().from(gasMeasurements).orderBy(desc(gasMeasurements.measuredAt)).limit(20),
        db
          .select()
          .from(temperatureMeasurements)
          .orderBy(desc(temperatureMeasurements.measuredAt))
          .limit(1),
        db.select().from(vehicleCounts).orderBy(desc(vehicleCounts.measuredAt)).limit(10),
        db
          .select()
          .from(measurementHistory)
          .where(gte(measurementHistory.measuredAt, fourteenDaysAgo))
          .orderBy(asc(measurementHistory.measuredAt))
          .limit(1200),
        db.select().from(mapLocations).orderBy(asc(mapLocations.id)),
      ]);

    const latestDust = latestDustRows[0] ?? null;
    const latestTemp = latestTempRows[0] ?? null;

    // Latest per gas type
    const gasMap = new Map<string, typeof gasMeasurements.$inferSelect>();
    for (const g of latestGasRows) {
      if (!gasMap.has(g.gasType)) gasMap.set(g.gasType, g);
    }

    // Aggregate latest real/AI traffic across stations (only stations that have real/AI data; keep test data separated)
    const realTrafficRows = latestTrafficRows.filter(
      (r) => r.sourceType === 'LIVE_API' || r.sourceType === 'AI_VISION',
    );
    const testTrafficRows = latestTrafficRows.filter((r) => r.sourceType === 'TEST_DATA');

    const latestTrafficByStation = new Map<number, typeof vehicleCounts.$inferSelect>();
    for (const row of realTrafficRows) {
      if (!latestTrafficByStation.has(row.trafficStationId)) {
        latestTrafficByStation.set(row.trafficStationId, row);
      }
    }

    const activeTraffic = Array.from(latestTrafficByStation.values());
    const totalVehiclesReal = activeTraffic.reduce((s, r) => s + r.totalVehicles, 0);

    let overallCongestion: 'green' | 'yellow' | 'orange' | 'red' | null = null;
    if (activeTraffic.length > 0) {
      const avgPerStation = totalVehiclesReal / activeTraffic.length;
      overallCongestion = computeCongestionLevel(avgPerStation);
    }

    // Build 14-day daily chart series
    const dayBuckets = new Map<
      string,
      {
        date: string;
        pm25: number[];
        pm10: number[];
        temperature: number[];
        co: number[];
        no2: number[];
        o3: number[];
        vehiclesReal: number[];
        vehiclesTest: number[];
      }
    >();

    for (const row of historyRows) {
      const dateKey = row.measuredAt.toISOString().slice(0, 10);
      const b = dayBuckets.get(dateKey) ?? {
        date: dateKey,
        pm25: [],
        pm10: [],
        temperature: [],
        co: [],
        no2: [],
        o3: [],
        vehiclesReal: [],
        vehiclesTest: [],
      };
      if (row.metricName === 'pm25') b.pm25.push(row.numericValue);
      else if (row.metricName === 'pm10') b.pm10.push(row.numericValue);
      else if (row.metricName === 'temperature_c') b.temperature.push(row.numericValue);
      else if (row.metricName === 'CO') b.co.push(row.numericValue);
      else if (row.metricName === 'NO2') b.no2.push(row.numericValue);
      else if (row.metricName === 'O3') b.o3.push(row.numericValue);
      else if (row.metricName === 'total_vehicles') {
        if (row.sourceType === 'TEST_DATA') b.vehiclesTest.push(row.numericValue);
        else b.vehiclesReal.push(row.numericValue);
      }
      dayBuckets.set(dateKey, b);
    }

    const avgOrNull = (arr: number[]) =>
      arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;

    const trend14Days = Array.from(dayBuckets.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14)
      .map((d) => ({
        date: d.date,
        label: d.date.slice(5),
        pm25: avgOrNull(d.pm25),
        pm10: avgOrNull(d.pm10),
        temperature: avgOrNull(d.temperature),
        co: avgOrNull(d.co),
        no2: avgOrNull(d.no2),
        o3: avgOrNull(d.o3),
        vehicles: d.vehiclesReal.length
          ? Math.round(d.vehiclesReal.reduce((a, b) => a + b, 0))
          : null,
        vehiclesTest: d.vehiclesTest.length
          ? Math.round(d.vehiclesTest.reduce((a, b) => a + b, 0))
          : null,
      }));

    res.json({
      syncStatus,
      stationCount: stations.length,
      kpis: {
        traffic:
          activeTraffic.length > 0
            ? {
                status: 'CONNECTED',
                totalVehicles: totalVehiclesReal,
                congestionLevel: overallCongestion,
                stationCountWithData: activeTraffic.length,
                sourceType: activeTraffic[0].sourceType,
                sourceName: activeTraffic[0].sourceName,
                measuredAt: activeTraffic[0].measuredAt,
              }
            : {
                status: 'NO_DATA',
                totalVehicles: null,
                congestionLevel: null,
                latestTestSample: testTrafficRows[0] ?? null,
                message: 'ยังไม่มีการเชื่อมต่อกล้อง CCTV หรือ API จราจรแบบ Real-time',
              },
        pm25: latestDust
          ? {
              status: 'CONNECTED',
              value: latestDust.pm25,
              unit: latestDust.unit,
              category: latestDust.aqiCategory,
              sourceType: latestDust.sourceType,
              sourceName: latestDust.sourceName,
              measuredAt: latestDust.measuredAt,
            }
          : { status: 'NO_DATA' },
        pm10: latestDust
          ? {
              status: 'CONNECTED',
              value: latestDust.pm10,
              unit: latestDust.unit,
              category: latestDust.aqiCategory,
              sourceType: latestDust.sourceType,
              sourceName: latestDust.sourceName,
              measuredAt: latestDust.measuredAt,
            }
          : { status: 'NO_DATA' },
        gases: {
          CO: gasMap.get('CO') ?? null,
          CO2: gasMap.get('CO2') ?? null, // null unless real IoT sensor posted
          NO2: gasMap.get('NO2') ?? null,
          SO2: gasMap.get('SO2') ?? null,
          O3: gasMap.get('O3') ?? null,
        },
        temperature: latestTemp
          ? {
              status: 'CONNECTED',
              value: latestTemp.temperatureC,
              apparentTempC: latestTemp.apparentTempC,
              tempMinC: latestTemp.tempMinC,
              tempMaxC: latestTemp.tempMaxC,
              humidityPct: latestTemp.humidityPct,
              windSpeedKmh: latestTemp.windSpeedKmh,
              unit: latestTemp.unit,
              sourceType: latestTemp.sourceType,
              sourceName: latestTemp.sourceName,
              measuredAt: latestTemp.measuredAt,
            }
          : { status: 'NO_DATA' },
      },
      trend14Days,
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).json({ error: 'ไม่สามารถโหลดข้อมูลภาพรวมได้ในขณะนี้' });
  }
});

// ========================
// SMART MAP STATIONS
// ========================
app.get('/api/map/stations', requireAuth, async (_req, res) => {
  try {
    await syncChalongEnvironmentalTelemetry(false);
    const [locations, trStations, aqStations, latestCounts, latestDust, latestGases, latestTemps] =
      await Promise.all([
        db.select().from(mapLocations).orderBy(asc(mapLocations.id)),
        db.select().from(trafficStations),
        db.select().from(airQualityStations),
        db.select().from(vehicleCounts).orderBy(desc(vehicleCounts.measuredAt)).limit(300),
        db.select().from(dustMeasurements).orderBy(desc(dustMeasurements.measuredAt)).limit(300),
        db.select().from(gasMeasurements).orderBy(desc(gasMeasurements.measuredAt)).limit(500),
        db
          .select()
          .from(temperatureMeasurements)
          .orderBy(desc(temperatureMeasurements.measuredAt))
          .limit(300),
      ]);

    const seedMap = new Map(CHALONG_STATIONS.map((s) => [s.code, s]));
    const enriched = locations.map((loc) => {
      const tr = trStations.find((s) => s.locationId === loc.id) ?? null;
      const aq = aqStations.find((s) => s.locationId === loc.id) ?? null;
      const latestVehicle = latestCounts.find((v) => v.locationId === loc.id) ?? null;
      const dust = latestDust.find((d) => d.locationId === loc.id) ?? null;
      const temp = latestTemps.find((t) => t.locationId === loc.id) ?? null;
      const gasesForLoc = latestGases.filter((g) => g.locationId === loc.id);
      const latestGasMap: Record<string, typeof gasMeasurements.$inferSelect> = {};
      for (const g of gasesForLoc) {
        if (!latestGasMap[g.gasType]) latestGasMap[g.gasType] = g;
      }

      const seed = seedMap.get(loc.code);
      const vehiclesVal = latestVehicle?.totalVehicles ?? seed?.baseVehicles ?? 650;
      const pm25Val = dust?.pm25 ?? seed?.basePm25 ?? 22;
      const vibeScore = Math.max(
        25,
        Math.min(98, Math.round(100 - vehiclesVal / 42 - pm25Val * 0.65)),
      );

      return {
        ...loc,
        shortName: seed?.shortName ?? loc.nameTh,
        legacyId: seed?.legacyId ?? loc.code,
        baseVehicles: seed?.baseVehicles ?? vehiclesVal,
        basePm25: seed?.basePm25 ?? pm25Val,
        baseTemp: seed?.baseTemp ?? 30.4,
        roadDesc: seed?.roadDesc ?? loc.dataSourceName,
        advice:
          seed?.advice ??
          'สามารถใช้ทางลัดซอยธนูเทพหรือซอยตาเอียดเพื่อเลี่ยงจุดที่มีปริมาณรถหนาแน่น',
        vibeScore,
        trafficStation: tr,
        airStation: aq,
        latestVehicle,
        latestDust: dust,
        latestTemp: temp,
        latestGases: latestGasMap,
      };
    });

    const chalongOnly = enriched.filter((loc) => loc.subdistrict === 'ฉลอง');
    res.json({
      locations: chalongOnly,
      shortcuts: CHALONG_SHORTCUTS,
      syncStatus: getSyncStatus(),
    });
  } catch (error) {
    console.error('Map stations error:', error);
    res.status(500).json({ error: 'ไม่สามารถโหลดข้อมูลจุดตรวจวัดบนแผนที่ได้' });
  }
});

app.post('/api/map/route', requireAuth, async (req, res) => {
  try {
    const fromLat = Number(req.body?.fromLat);
    const fromLng = Number(req.body?.fromLng);
    const toLat = Number(req.body?.toLat);
    const toLng = Number(req.body?.toLng);

    if ([fromLat, fromLng, toLat, toLng].some((n) => Number.isNaN(n))) {
      res.status(400).json({ error: 'พิกัดจุดเริ่มต้นและจุดหมายไม่ถูกต้อง' });
      return;
    }

    // Fetch real road route from OSRM public router
    const osrmUrl =
      `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}` +
      `?overview=full&geometries=geojson&steps=true&alternatives=true`;

    let primaryCoords: Array<[number, number]> = [
      [fromLat, fromLng],
      [toLat, toLng],
    ];
    let distanceKm = 0;
    let durationMin = 0;
    let steps: Array<{ instruction: string; distanceM: number; durationSec: number; name: string }> = [];

    try {
      const osrmRes = await fetch(osrmUrl, { signal: AbortSignal.timeout(8000) });
      if (osrmRes.ok) {
        const osrmJson = (await osrmRes.json()) as {
          routes?: Array<{
            distance: number;
            duration: number;
            geometry: { coordinates: Array<[number, number]> };
            legs: Array<{
              steps: Array<{
                distance: number;
                duration: number;
                name: string;
                maneuver: { type: string; modifier?: string };
              }>;
            }>;
          }>;
        };
        const route = osrmJson.routes?.[0];
        if (route) {
          primaryCoords = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
          distanceKm = Number((route.distance / 1000).toFixed(2));
          durationMin = Math.max(1, Math.round(route.duration / 60));
          const rawSteps = route.legs?.[0]?.steps ?? [];
          steps = rawSteps.map((st) => {
            const mod = st.maneuver.modifier ?? '';
            const type = st.maneuver.type;
            let actionTh = 'ตรงไปตามเส้นทาง';
            if (type === 'depart') actionTh = 'เริ่มต้นเดินทาง';
            else if (type === 'arrive') actionTh = 'ถึงจุดหมายปลายทาง';
            else if (type === 'roundabout') actionTh = 'เข้าสู่วงเวียน';
            else if (mod.includes('left')) actionTh = 'เลี้ยวซ้าย';
            else if (mod.includes('right')) actionTh = 'เลี้ยวขวา';
            else if (mod === 'uturn') actionTh = 'กลับรถ';
            const roadLabel = st.name ? ` เข้าสู่ ${st.name}` : '';
            return {
              instruction: `${actionTh}${roadLabel}`,
              distanceM: Math.round(st.distance),
              durationSec: Math.round(st.duration),
              name: st.name || 'ถนนในตำบลฉลอง',
            };
          });
        }
      }
    } catch (err) {
      console.warn('OSRM routing fallback:', err);
    }

    // Check current traffic congestion at Chalong stations
    const [locations, counts] = await Promise.all([
      db.select().from(mapLocations),
      db.select().from(vehicleCounts).orderBy(desc(vehicleCounts.measuredAt)).limit(100),
    ]);

    const latestByLoc = new Map<number, typeof vehicleCounts.$inferSelect>();
    for (const c of counts) {
      if (!latestByLoc.has(c.locationId)) latestByLoc.set(c.locationId, c);
    }

    const congestedStations = locations
      .map((loc) => ({ loc, count: latestByLoc.get(loc.id) }))
      .filter(
        ({ count }) =>
          count && (count.congestionLevel === 'orange' || count.congestionLevel === 'red'),
      );

    const congestedCodes = new Set(congestedStations.map(({ loc }) => loc.code));

    // Score Chalong shortcuts based on proximity and avoided congested stations
    const recommendedShortcuts = await Promise.all(
      CHALONG_SHORTCUTS.map(async (sc) => {
        const avoidsCongested = sc.avoidsStationCodes.some((c) => congestedCodes.has(c));
        // Compute real road geometry through shortcut waypoints via OSRM
        let shortcutCoords = sc.waypoints;
        let shortcutDistanceKm = 0;
        let shortcutDurationMin = 0;
        try {
          const allPts: Array<[number, number]> = [
            [fromLat, fromLng],
            ...sc.waypoints,
            [toLat, toLng],
          ];
          const coordStr = allPts.map(([la, ln]) => `${ln},${la}`).join(';');
          const scRes = await fetch(
            `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`,
            { signal: AbortSignal.timeout(6000) },
          );
          if (scRes.ok) {
            const scJson = (await scRes.json()) as {
              routes?: Array<{
                distance: number;
                duration: number;
                geometry: { coordinates: Array<[number, number]> };
              }>;
            };
            const r = scJson.routes?.[0];
            if (r) {
              shortcutCoords = r.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
              shortcutDistanceKm = Number((r.distance / 1000).toFixed(2));
              shortcutDurationMin = Math.max(1, Math.round(r.duration / 60));
            }
          }
        } catch {
          // keep curated waypoints
        }

        return {
          ...sc,
          avoidsCongested,
          coordinates: shortcutCoords,
          distanceKm: shortcutDistanceKm || distanceKm,
          durationMin: shortcutDurationMin || Math.max(1, durationMin - sc.estimatedSavedMin),
        };
      }),
    );

    res.json({
      primaryRoute: {
        coordinates: primaryCoords,
        distanceKm,
        durationMin,
        steps,
        hasCongestionAlert: congestedStations.length > 0,
        congestedPlaces: congestedStations.map(({ loc, count }) => ({
          nameTh: loc.nameTh,
          code: loc.code,
          congestionLevel: count?.congestionLevel,
          totalVehicles: count?.totalVehicles,
        })),
      },
      shortcuts: recommendedShortcuts,
    });
  } catch (error) {
    console.error('Routing error:', error);
    res.status(500).json({ error: 'ไม่สามารถคำนวณเส้นทางนำทางได้ในขณะนี้' });
  }
});

app.post('/api/map/locations', requireAuth, async (req: AuthRequest, res) => {
  try {
    const nameTh = String(req.body?.nameTh ?? '').trim();
    const nameEn = String(req.body?.nameEn ?? '').trim() || nameTh;
    const category = String(req.body?.category ?? 'intersection').trim();
    const subdistrict = 'ฉลอง';
    const district = 'เมืองภูเก็ต';
    const lat = Number(req.body?.lat);
    const lng = Number(req.body?.lng);
    const hasTraffic = Boolean(req.body?.hasTraffic);
    const hasAir = Boolean(req.body?.hasAir);
    const hasTemperature = Boolean(req.body?.hasTemperature);
    const dataSourceName = String(req.body?.dataSourceName ?? 'จุดตรวจวัดภาคสนามตำบลฉลอง').trim();

    if (!nameTh || Number.isNaN(lat) || Number.isNaN(lng)) {
      res.status(400).json({ error: 'กรุณาระบุชื่อสถานที่และพิกัดละติจูด/ลองจิจูดให้ถูกต้อง' });
      return;
    }

    const code = `CHL-${Date.now().toString(36).toUpperCase()}`;
    const [created] = await db
      .insert(mapLocations)
      .values({
        code,
        nameTh,
        nameEn,
        category,
        subdistrict,
        district,
        province: 'ภูเก็ต',
        lat,
        lng,
        hasTraffic,
        hasAir,
        hasTemperature,
        connectionStatus: 'DISCONNECTED',
        dataSourceName,
      })
      .returning();

    if (hasTraffic) {
      await db.insert(trafficStations).values({
        locationId: created.id,
        stationCode: `TR-${code}`,
        roadName: nameTh,
        cameraName: `CAM-${code}`,
        connectionStatus: 'DISCONNECTED',
        sourceType: 'NO_DATA',
      });
    }
    if (hasAir) {
      await db.insert(airQualityStations).values({
        locationId: created.id,
        stationCode: `AQ-${code}`,
        stationName: `สถานีอากาศ ${nameTh}`,
        providerName: dataSourceName,
        connectionStatus: 'DISCONNECTED',
        supportsPm: true,
        supportsGases: true,
        supportsCo2: false,
      });
    }

    res.status(201).json({ location: created });
  } catch (error) {
    console.error('Create location error:', error);
    res.status(500).json({ error: 'ไม่สามารถเพิ่มสถานที่ใหม่ได้' });
  }
});

// ========================
// SMART TRAFFIC & AI CCTV
// ========================
app.get('/api/traffic', requireAuth, async (_req, res) => {
  try {
    await ensureStationsInitialized();
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const [stations, locations, counts] = await Promise.all([
      db.select().from(trafficStations).orderBy(asc(trafficStations.id)),
      db.select().from(mapLocations),
      db
        .select()
        .from(vehicleCounts)
        .where(gte(vehicleCounts.measuredAt, fourteenDaysAgo))
        .orderBy(desc(vehicleCounts.measuredAt))
        .limit(500),
    ]);

    const locMap = new Map(locations.map((l) => [l.id, l]));

    const enrichedStations = stations.map((st) => {
      const stationCounts = counts.filter((c) => c.trafficStationId === st.id);
      const latestReal =
        stationCounts.find((c) => c.sourceType !== 'TEST_DATA') ?? null;
      const latestAny = stationCounts[0] ?? null;
      return {
        ...st,
        location: locMap.get(st.locationId) ?? null,
        latestRealCount: latestReal,
        latestAnyCount: latestAny,
        recentCounts: stationCounts.slice(0, 10),
      };
    });

    res.json({
      stations: enrichedStations,
      history: counts,
    });
  } catch (error) {
    console.error('Traffic fetch error:', error);
    res.status(500).json({ error: 'ไม่สามารถโหลดข้อมูลการจราจรได้' });
  }
});

app.post('/api/traffic/analyze-cctv', requireAuth, async (req: AuthRequest, res) => {
  try {
    const trafficStationId = Number(req.body?.trafficStationId);
    const imageBase64Raw = String(req.body?.imageBase64 ?? '');
    const mimeType = String(req.body?.mimeType ?? 'image/jpeg');
    const sourceMode = req.body?.sourceMode === 'TEST_DATA' ? 'TEST_DATA' : 'AI_VISION';

    if (!trafficStationId || !imageBase64Raw) {
      res.status(400).json({ error: 'กรุณาเลือกจุดตรวจวัดและภาพจากกล้อง CCTV' });
      return;
    }

    const cleanBase64 = imageBase64Raw.includes(',')
      ? imageBase64Raw.split(',')[1]
      : imageBase64Raw;

    const stRows = await db
      .select()
      .from(trafficStations)
      .where(eq(trafficStations.id, trafficStationId))
      .limit(1);

    const station = stRows[0];
    if (!station) {
      res.status(404).json({ error: 'ไม่พบสถานีตรวจวัดการจราจรที่ระบุ' });
      return;
    }

    const locRows = await db
      .select()
      .from(mapLocations)
      .where(eq(mapLocations.id, station.locationId))
      .limit(1);
    const loc = locRows[0];

    const analysis = await analyzeCctvTrafficImage(
      cleanBase64,
      mimeType,
      loc?.nameTh ?? station.roadName,
    );

    const measuredAt = new Date();
    const sourceName =
      sourceMode === 'TEST_DATA'
        ? 'Gemini Vision (วิเคราะห์จากภาพตัวอย่างทดสอบ CCTV)'
        : `Gemini Vision AI CCTV (${req.authUser?.displayName ?? 'Operator'})`;

    const [inserted] = await db
      .insert(vehicleCounts)
      .values({
        trafficStationId: station.id,
        locationId: station.locationId,
        cars: analysis.cars,
        motorcycles: analysis.motorcycles,
        buses: analysis.buses,
        trucks: analysis.trucks,
        totalVehicles: analysis.totalVehicles,
        congestionLevel: analysis.congestionLevel,
        unit: 'คัน',
        sourceType: sourceMode,
        sourceName,
        notes: `${analysis.sceneSummaryTh} (${analysis.confidenceNotes})`,
        measuredAt,
      })
      .returning();

    await db
      .update(trafficStations)
      .set({
        connectionStatus: sourceMode === 'AI_VISION' ? 'CONNECTED' : station.connectionStatus,
        sourceType: sourceMode,
        updatedAt: measuredAt,
      })
      .where(eq(trafficStations.id, station.id));

    if (loc) {
      await db.insert(measurementHistory).values({
        locationId: loc.id,
        category: 'traffic',
        metricName: 'total_vehicles',
        numericValue: analysis.totalVehicles,
        unit: 'คัน',
        statusCode: analysis.congestionLevel,
        sourceType: sourceMode,
        sourceName,
        lat: loc.lat,
        lng: loc.lng,
        measuredAt,
      });
    }

    res.json({ analysis, record: inserted });
  } catch (error) {
    console.error('CCTV analysis error:', error);
    const message =
      error instanceof Error ? error.message : 'ไม่สามารถวิเคราะห์ภาพ CCTV ด้วย AI ได้';
    res.status(500).json({ error: message });
  }
});

// REST API Ingestion endpoint for Python + YOLO Object Detection or Field Sensors
app.post('/api/ingest/traffic', requireAuth, async (req: AuthRequest, res) => {
  try {
    const trafficStationId = Number(req.body?.trafficStationId);
    const cars = Math.max(0, Math.round(Number(req.body?.cars ?? 0)));
    const motorcycles = Math.max(0, Math.round(Number(req.body?.motorcycles ?? 0)));
    const buses = Math.max(0, Math.round(Number(req.body?.buses ?? 0)));
    const trucks = Math.max(0, Math.round(Number(req.body?.trucks ?? 0)));
    const sourceType =
      req.body?.sourceType === 'TEST_DATA'
        ? 'TEST_DATA'
        : req.body?.sourceType === 'AI_VISION'
          ? 'AI_VISION'
          : 'LIVE_API';
    const sourceName =
      String(req.body?.sourceName ?? '').trim() || 'YOLO Object Detection API';

    if (!trafficStationId) {
      res.status(400).json({ error: 'กรุณาระบุ trafficStationId' });
      return;
    }

    const stRows = await db
      .select()
      .from(trafficStations)
      .where(eq(trafficStations.id, trafficStationId))
      .limit(1);
    const station = stRows[0];
    if (!station) {
      res.status(404).json({ error: 'ไม่พบสถานีจราจร' });
      return;
    }

    const locRows = await db
      .select()
      .from(mapLocations)
      .where(eq(mapLocations.id, station.locationId))
      .limit(1);
    const loc = locRows[0];

    const totalVehicles = cars + motorcycles + buses + trucks;
    const congestionLevel = computeCongestionLevel(totalVehicles);
    const measuredAt = req.body?.measuredAt ? new Date(req.body.measuredAt) : new Date();

    const [record] = await db
      .insert(vehicleCounts)
      .values({
        trafficStationId: station.id,
        locationId: station.locationId,
        cars,
        motorcycles,
        buses,
        trucks,
        totalVehicles,
        congestionLevel,
        unit: 'คัน',
        sourceType,
        sourceName,
        notes: req.body?.notes ? String(req.body.notes) : 'บันทึกผ่าน REST API',
        measuredAt,
      })
      .returning();

    await db
      .update(trafficStations)
      .set({
        connectionStatus: sourceType === 'TEST_DATA' ? station.connectionStatus : 'CONNECTED',
        sourceType,
        updatedAt: measuredAt,
      })
      .where(eq(trafficStations.id, station.id));

    if (loc) {
      await db.insert(measurementHistory).values({
        locationId: loc.id,
        category: 'traffic',
        metricName: 'total_vehicles',
        numericValue: totalVehicles,
        unit: 'คัน',
        statusCode: congestionLevel,
        sourceType,
        sourceName,
        lat: loc.lat,
        lng: loc.lng,
        measuredAt,
      });
    }

    res.status(201).json({ record });
  } catch (error) {
    console.error('Traffic ingest error:', error);
    res.status(500).json({ error: 'ไม่สามารถบันทึกข้อมูลการจราจรได้' });
  }
});

// Bulk import vehicle counts pasted from Gemini Share / field tables
app.post('/api/traffic/bulk-import', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rawText = String(req.body?.rawText ?? '').trim();
    const sourceType =
      req.body?.sourceType === 'TEST_DATA'
        ? 'TEST_DATA'
        : req.body?.sourceType === 'AI_VISION'
          ? 'AI_VISION'
          : 'LIVE_API';
    const sourceName =
      String(req.body?.sourceName ?? '').trim() || 'ข้อมูลนำเข้าจากตารางที่ผู้ใช้กำหนด';

    if (!rawText) {
      res.status(400).json({ error: 'กรุณาวางข้อความหรือตารางจำนวนรถยนต์ที่ต้องการนำเข้า' });
      return;
    }

    const [stations, locations] = await Promise.all([
      db.select().from(trafficStations),
      db.select().from(mapLocations),
    ]);
    const locMap = new Map(locations.map((l) => [l.id, l]));

    const catalog = stations.map((s) => ({
      id: s.id,
      nameTh: locMap.get(s.locationId)?.nameTh ?? s.roadName,
      roadName: s.roadName,
    }));

    const parsedRows = await parseBulkTrafficText(rawText, catalog);
    if (parsedRows.length === 0) {
      res.status(400).json({ error: 'ไม่พบข้อมูลจำนวนรถที่สามารถจับคู่กับจุดตรวจวัดได้' });
      return;
    }

    const insertedRecords = [];
    const measuredAt = new Date();

    for (const row of parsedRows) {
      const station = stations.find((s) => s.id === row.stationId);
      if (!station) continue;
      const loc = locMap.get(station.locationId);
      const totalVehicles = row.cars + row.motorcycles + row.buses + row.trucks;
      const congestionLevel = computeCongestionLevel(totalVehicles);

      const [rec] = await db
        .insert(vehicleCounts)
        .values({
          trafficStationId: station.id,
          locationId: station.locationId,
          cars: row.cars,
          motorcycles: row.motorcycles,
          buses: row.buses,
          trucks: row.trucks,
          totalVehicles,
          congestionLevel,
          unit: 'คัน',
          sourceType,
          sourceName,
          notes: row.notes,
          measuredAt,
        })
        .returning();
      insertedRecords.push(rec);

      await db
        .update(trafficStations)
        .set({
          connectionStatus: sourceType === 'TEST_DATA' ? station.connectionStatus : 'CONNECTED',
          sourceType,
          updatedAt: measuredAt,
        })
        .where(eq(trafficStations.id, station.id));

      if (loc) {
        await db.insert(measurementHistory).values({
          locationId: loc.id,
          category: 'traffic',
          metricName: 'total_vehicles',
          numericValue: totalVehicles,
          unit: 'คัน',
          statusCode: congestionLevel,
          sourceType,
          sourceName,
          lat: loc.lat,
          lng: loc.lng,
          measuredAt,
        });
      }
    }

    res.status(201).json({ importedCount: insertedRecords.length, records: insertedRecords });
  } catch (error) {
    console.error('Bulk import error:', error);
    const message =
      error instanceof Error ? error.message : 'ไม่สามารถนำเข้าข้อมูลจำนวนรถได้';
    res.status(500).json({ error: message });
  }
});

// ========================
// AIR QUALITY & GASES
// ========================
app.get('/api/air-quality', requireAuth, async (_req, res) => {
  try {
    await syncChalongEnvironmentalTelemetry(false);
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

    const [stations, locations, dustRows, gasRows] = await Promise.all([
      db.select().from(airQualityStations).orderBy(asc(airQualityStations.id)),
      db.select().from(mapLocations),
      db
        .select()
        .from(dustMeasurements)
        .where(gte(dustMeasurements.measuredAt, fourteenDaysAgo))
        .orderBy(desc(dustMeasurements.measuredAt))
        .limit(500),
      db
        .select()
        .from(gasMeasurements)
        .where(gte(gasMeasurements.measuredAt, fourteenDaysAgo))
        .orderBy(desc(gasMeasurements.measuredAt))
        .limit(1000),
    ]);

    const locMap = new Map(locations.map((l) => [l.id, l]));

    const latestByStation = stations.map((st) => {
      const latestDust = dustRows.find((d) => d.airStationId === st.id) ?? null;
      const latestGases: Record<string, typeof gasMeasurements.$inferSelect | null> = {
        CO: null,
        CO2: null,
        NO2: null,
        SO2: null,
        O3: null,
      };
      for (const g of gasRows) {
        if (g.airStationId === st.id && latestGases[g.gasType] === null) {
          latestGases[g.gasType] = g;
        }
      }
      return {
        ...st,
        location: locMap.get(st.locationId) ?? null,
        latestDust,
        latestGases,
      };
    });

    // Build 14-day daily chart
    const dailyMap = new Map<
      string,
      {
        date: string;
        pm25: number[];
        pm10: number[];
        CO: number[];
        CO2: number[];
        NO2: number[];
        SO2: number[];
        O3: number[];
      }
    >();

    for (const d of dustRows) {
      const day = getBangkokDateKey(d.measuredAt);
      const b = dailyMap.get(day) ?? {
        date: day,
        pm25: [],
        pm10: [],
        CO: [],
        CO2: [],
        NO2: [],
        SO2: [],
        O3: [],
      };
      if (d.pm25 !== null) b.pm25.push(d.pm25);
      if (d.pm10 !== null) b.pm10.push(d.pm10);
      dailyMap.set(day, b);
    }

    for (const g of gasRows) {
      const day = getBangkokDateKey(g.measuredAt);
      const b = dailyMap.get(day) ?? {
        date: day,
        pm25: [],
        pm10: [],
        CO: [],
        CO2: [],
        NO2: [],
        SO2: [],
        O3: [],
      };
      if (g.gasType === 'CO') b.CO.push(g.value);
      else if (g.gasType === 'CO2') b.CO2.push(g.value);
      else if (g.gasType === 'NO2') b.NO2.push(g.value);
      else if (g.gasType === 'SO2') b.SO2.push(g.value);
      else if (g.gasType === 'O3') b.O3.push(g.value);
      dailyMap.set(day, b);
    }

    const avg = (arr: number[]) =>
      arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null;

    const history14Days = Array.from(dailyMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14)
      .map((d) => ({
        date: d.date,
        label: d.date.slice(5),
        pm25: avg(d.pm25),
        pm10: avg(d.pm10),
        CO: avg(d.CO),
        CO2: avg(d.CO2),
        NO2: avg(d.NO2),
        SO2: avg(d.SO2),
        O3: avg(d.O3),
      }));

    res.json({
      stations: latestByStation,
      history14Days,
      syncStatus: getSyncStatus(),
    });
  } catch (error) {
    console.error('Air quality fetch error:', error);
    res.status(500).json({ error: 'ไม่สามารถโหลดข้อมูลคุณภาพอากาศได้' });
  }
});

app.post('/api/ingest/air', requireAuth, async (req, res) => {
  try {
    const airStationId = Number(req.body?.airStationId);
    const pm25 = req.body?.pm25 !== undefined && req.body?.pm25 !== '' ? Number(req.body.pm25) : null;
    const pm10 = req.body?.pm10 !== undefined && req.body?.pm10 !== '' ? Number(req.body.pm10) : null;
    const gasType = req.body?.gasType ? String(req.body.gasType) : null;
    const gasValue = req.body?.gasValue !== undefined && req.body?.gasValue !== '' ? Number(req.body.gasValue) : null;
    const gasUnit = String(req.body?.gasUnit ?? 'ppm');
    const sourceType = req.body?.sourceType === 'TEST_DATA' ? 'TEST_DATA' : 'IOT_SENSOR';
    const sourceName = String(req.body?.sourceName ?? 'เซนเซอร์ IoT ภาคสนาม').trim();

    if (!airStationId) {
      res.status(400).json({ error: 'กรุณาระบุสถานีวัดคุณภาพอากาศ' });
      return;
    }

    const stRows = await db
      .select()
      .from(airQualityStations)
      .where(eq(airQualityStations.id, airStationId))
      .limit(1);
    const st = stRows[0];
    if (!st) {
      res.status(404).json({ error: 'ไม่พบสถานีคุณภาพอากาศ' });
      return;
    }
    const locRows = await db
      .select()
      .from(mapLocations)
      .where(eq(mapLocations.id, st.locationId))
      .limit(1);
    const loc = locRows[0];

    const measuredAt = new Date();

    if (pm25 !== null || pm10 !== null) {
      const cat = pm25 !== null ? classifyPm25Category(pm25) : 'บันทึกจากเซนเซอร์';
      await db.insert(dustMeasurements).values({
        airStationId: st.id,
        locationId: st.locationId,
        pm25,
        pm10,
        aqiCategory: cat,
        unit: 'µg/m³',
        sourceType,
        sourceName,
        measuredAt,
      });
      if (loc && pm25 !== null) {
        await db.insert(measurementHistory).values({
          locationId: loc.id,
          category: 'dust',
          metricName: 'pm25',
          numericValue: pm25,
          unit: 'µg/m³',
          statusCode: cat,
          sourceType,
          sourceName,
          lat: loc.lat,
          lng: loc.lng,
          measuredAt,
        });
      }
    }

    if (gasType && gasValue !== null) {
      const statusLevel =
        gasType === 'CO2'
          ? gasValue <= 1000
            ? 'ปกติ'
            : gasValue <= 2000
              ? 'เฝ้าระวัง'
              : 'สูง'
          : classifyGasStatus(gasType, gasValue);

      await db.insert(gasMeasurements).values({
        airStationId: st.id,
        locationId: st.locationId,
        gasType,
        value: gasValue,
        unit: gasUnit,
        statusLevel,
        sourceType,
        sourceName,
        measuredAt,
      });

      if (gasType === 'CO2') {
        await db
          .update(airQualityStations)
          .set({ supportsCo2: true, updatedAt: measuredAt })
          .where(eq(airQualityStations.id, st.id));
      }

      if (loc) {
        await db.insert(measurementHistory).values({
          locationId: loc.id,
          category: 'gas',
          metricName: gasType,
          numericValue: gasValue,
          unit: gasUnit,
          statusCode: statusLevel,
          sourceType,
          sourceName,
          lat: loc.lat,
          lng: loc.lng,
          measuredAt,
        });
      }
    }

    res.status(201).json({ ok: true, measuredAt });
  } catch (error) {
    console.error('Air ingest error:', error);
    res.status(500).json({ error: 'ไม่สามารถบันทึกค่าจากเซนเซอร์ได้' });
  }
});

// ========================
// TEMPERATURE MONITORING
// ========================
app.get('/api/temperature', requireAuth, async (_req, res) => {
  try {
    await syncChalongEnvironmentalTelemetry(false);
    const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);

    const [locations, rows] = await Promise.all([
      db.select().from(mapLocations).orderBy(asc(mapLocations.id)),
      db
        .select()
        .from(temperatureMeasurements)
        .where(gte(temperatureMeasurements.measuredAt, fourteenDaysAgo))
        .orderBy(desc(temperatureMeasurements.measuredAt))
        .limit(600),
    ]);

    const areas = locations
      .filter((l) => l.hasTemperature)
      .map((loc) => {
        const latest = rows.find((r) => r.locationId === loc.id) ?? null;
        return {
          location: loc,
          latest,
        };
      });

    const dailyMap = new Map<
      string,
      { date: string; temps: number[]; mins: number[]; maxs: number[]; humidity: number[] }
    >();

    for (const r of rows) {
      const day = getBangkokDateKey(r.measuredAt);
      const b = dailyMap.get(day) ?? {
        date: day,
        temps: [],
        mins: [],
        maxs: [],
        humidity: [],
      };
      b.temps.push(r.temperatureC);
      if (r.tempMinC !== null) b.mins.push(r.tempMinC);
      if (r.tempMaxC !== null) b.maxs.push(r.tempMaxC);
      if (r.humidityPct !== null) b.humidity.push(r.humidityPct);
      dailyMap.set(day, b);
    }

    const avg = (arr: number[]) =>
      arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;

    const history14Days = Array.from(dailyMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14)
      .map((d) => ({
        date: d.date,
        label: d.date.slice(5),
        tempAvg: avg(d.temps),
        tempMin: d.mins.length ? Math.min(...d.mins) : avg(d.temps),
        tempMax: d.maxs.length ? Math.max(...d.maxs) : avg(d.temps),
        humidity: avg(d.humidity),
      }));

    res.json({
      areas,
      history14Days,
      syncStatus: getSyncStatus(),
    });
  } catch (error) {
    console.error('Temperature fetch error:', error);
    res.status(500).json({ error: 'ไม่สามารถโหลดข้อมูลอุณหภูมิได้' });
  }
});

// ========================
// STATISTICS & CSV EXPORT
// ========================
app.get('/api/statistics', requireAuth, async (req, res) => {
  try {
    const startDateStr = req.query['startDate'] ? String(req.query['startDate']) : '';
    const endDateStr = req.query['endDate'] ? String(req.query['endDate']) : '';
    const category = req.query['category'] ? String(req.query['category']) : 'all';
    const sourceType = req.query['sourceType'] ? String(req.query['sourceType']) : 'all';
    const locationId = req.query['locationId'] ? Number(req.query['locationId']) : 0;

    const startDate = startDateStr
      ? new Date(`${startDateStr}T00:00:00+07:00`)
      : new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const endDate = endDateStr ? new Date(`${endDateStr}T23:59:59+07:00`) : new Date();

    const conditions = [
      gte(measurementHistory.measuredAt, startDate),
      lte(measurementHistory.measuredAt, endDate),
    ];
    if (category && category !== 'all') conditions.push(eq(measurementHistory.category, category));
    if (sourceType && sourceType !== 'all')
      conditions.push(eq(measurementHistory.sourceType, sourceType));
    if (locationId > 0) conditions.push(eq(measurementHistory.locationId, locationId));

    const [locations, rows] = await Promise.all([
      db.select().from(mapLocations).orderBy(asc(mapLocations.id)),
      db
        .select()
        .from(measurementHistory)
        .where(and(...conditions))
        .orderBy(desc(measurementHistory.measuredAt))
        .limit(800),
    ]);

    const locMap = new Map(locations.map((l) => [l.id, l]));
    const records = rows.map((r) => ({
      ...r,
      locationName: locMap.get(r.locationId)?.nameTh ?? 'ตำบลฉลอง',
    }));

    res.json({ records, locations });
  } catch (error) {
    console.error('Statistics fetch error:', error);
    res.status(500).json({ error: 'ไม่สามารถโหลดสถิติและรายงานได้' });
  }
});

app.get('/api/statistics/export.csv', requireAuth, async (req, res) => {
  try {
    const startDateStr = req.query['startDate'] ? String(req.query['startDate']) : '';
    const endDateStr = req.query['endDate'] ? String(req.query['endDate']) : '';
    const category = req.query['category'] ? String(req.query['category']) : 'all';
    const sourceType = req.query['sourceType'] ? String(req.query['sourceType']) : 'all';

    const startDate = startDateStr
      ? new Date(`${startDateStr}T00:00:00+07:00`)
      : new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const endDate = endDateStr ? new Date(`${endDateStr}T23:59:59+07:00`) : new Date();

    const conditions = [
      gte(measurementHistory.measuredAt, startDate),
      lte(measurementHistory.measuredAt, endDate),
    ];
    if (category && category !== 'all') conditions.push(eq(measurementHistory.category, category));
    if (sourceType && sourceType !== 'all')
      conditions.push(eq(measurementHistory.sourceType, sourceType));

    const [locations, rows] = await Promise.all([
      db.select().from(mapLocations),
      db
        .select()
        .from(measurementHistory)
        .where(and(...conditions))
        .orderBy(desc(measurementHistory.measuredAt))
        .limit(2000),
    ]);

    const locMap = new Map(locations.map((l) => [l.id, l]));
    const escapeCsv = (v: unknown) => {
      const str = String(v ?? '');
      return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };

    const header = [
      'ID',
      'MeasuredAt',
      'Station',
      'Category',
      'Metric',
      'Value',
      'Unit',
      'Status',
      'SourceType',
      'SourceName',
      'Latitude',
      'Longitude',
    ].join(',');

    const lines = rows.map((r) =>
      [
        r.id,
        r.measuredAt.toISOString(),
        locMap.get(r.locationId)?.nameTh ?? 'ตำบลฉลอง',
        r.category,
        r.metricName,
        r.numericValue,
        r.unit,
        r.statusCode,
        r.sourceType,
        r.sourceName,
        r.lat,
        r.lng,
      ]
        .map(escapeCsv)
        .join(','),
    );

    const csv = '\uFEFF' + [header, ...lines].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="phuket-smart-green-map-${new Date().toISOString().slice(0, 10)}.csv"`,
    );
    res.send(csv);
  } catch (error) {
    console.error('CSV export error:', error);
    res.status(500).json({ error: 'ไม่สามารถส่งออกไฟล์ CSV ได้' });
  }
});

// ========================
// VITE / STATIC SERVING
// ========================
async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production' && fs.existsSync(path.join(__dirname, 'dist'));
  const httpServer = http.createServer(app);

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'ไม่พบ API ที่ร้องขอ' });
  });

  if (isProd) {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env['PORT'] || 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Phuket Smart Green Map server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
