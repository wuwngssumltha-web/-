import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash'),
  authProvider: text('auth_provider').notNull().default('email'),
  role: text('role').notNull().default('citizen'),
  subdistrict: text('subdistrict').notNull().default('ฉลอง'),
  district: text('district').notNull().default('เมืองภูเก็ต'),
  resetTokenHash: text('reset_token_hash'),
  resetExpiresAt: timestamp('reset_expires_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const mapLocations = pgTable('map_locations', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  nameTh: text('name_th').notNull(),
  nameEn: text('name_en').notNull(),
  category: text('category').notNull().default('station'), // station | school | temple | hospital | pier | government | park | commercial
  subdistrict: text('subdistrict').notNull().default('ฉลอง'),
  district: text('district').notNull().default('เมืองภูเก็ต'),
  province: text('province').notNull().default('ภูเก็ต'),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  hasTraffic: boolean('has_traffic').notNull().default(false),
  hasAir: boolean('has_air').notNull().default(false),
  hasTemperature: boolean('has_temperature').notNull().default(false),
  connectionStatus: text('connection_status').notNull().default('CONNECTED'),
  dataSourceName: text('data_source_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const trafficStations = pgTable('traffic_stations', {
  id: serial('id').primaryKey(),
  locationId: integer('location_id')
    .references(() => mapLocations.id, { onDelete: 'cascade' })
    .notNull(),
  stationCode: text('station_code').notNull().unique(),
  roadName: text('road_name').notNull(),
  cameraName: text('camera_name').notNull(),
  connectionStatus: text('connection_status').notNull().default('DISCONNECTED'),
  aiModel: text('ai_model').notNull().default('Gemini Vision + YOLO Ready'),
  sourceType: text('source_type').notNull().default('NO_DATA'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const vehicleCounts = pgTable('vehicle_counts', {
  id: serial('id').primaryKey(),
  trafficStationId: integer('traffic_station_id')
    .references(() => trafficStations.id, { onDelete: 'cascade' })
    .notNull(),
  locationId: integer('location_id')
    .references(() => mapLocations.id, { onDelete: 'cascade' })
    .notNull(),
  cars: integer('cars').notNull().default(0),
  motorcycles: integer('motorcycles').notNull().default(0),
  buses: integer('buses').notNull().default(0),
  trucks: integer('trucks').notNull().default(0),
  totalVehicles: integer('total_vehicles').notNull().default(0),
  congestionLevel: text('congestion_level').notNull(), // green | yellow | orange | red
  unit: text('unit').notNull().default('คัน'),
  sourceType: text('source_type').notNull(), // LIVE_API | AI_VISION | TEST_DATA
  sourceName: text('source_name').notNull(),
  notes: text('notes'),
  measuredAt: timestamp('measured_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const airQualityStations = pgTable('air_quality_stations', {
  id: serial('id').primaryKey(),
  locationId: integer('location_id')
    .references(() => mapLocations.id, { onDelete: 'cascade' })
    .notNull(),
  stationCode: text('station_code').notNull().unique(),
  stationName: text('station_name').notNull(),
  providerName: text('provider_name').notNull(),
  connectionStatus: text('connection_status').notNull().default('CONNECTED'),
  supportsPm: boolean('supports_pm').notNull().default(true),
  supportsGases: boolean('supports_gases').notNull().default(true),
  supportsCo2: boolean('supports_co2').notNull().default(false),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const dustMeasurements = pgTable('dust_measurements', {
  id: serial('id').primaryKey(),
  airStationId: integer('air_station_id')
    .references(() => airQualityStations.id, { onDelete: 'cascade' })
    .notNull(),
  locationId: integer('location_id')
    .references(() => mapLocations.id, { onDelete: 'cascade' })
    .notNull(),
  pm25: doublePrecision('pm25'),
  pm10: doublePrecision('pm10'),
  aqiCategory: text('aqi_category').notNull(),
  unit: text('unit').notNull().default('µg/m³'),
  sourceType: text('source_type').notNull(), // LIVE_API | IOT_SENSOR | TEST_DATA
  sourceName: text('source_name').notNull(),
  measuredAt: timestamp('measured_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const gasMeasurements = pgTable('gas_measurements', {
  id: serial('id').primaryKey(),
  airStationId: integer('air_station_id')
    .references(() => airQualityStations.id, { onDelete: 'cascade' })
    .notNull(),
  locationId: integer('location_id')
    .references(() => mapLocations.id, { onDelete: 'cascade' })
    .notNull(),
  gasType: text('gas_type').notNull(), // CO | CO2 | NO2 | SO2 | O3
  value: doublePrecision('value').notNull(),
  unit: text('unit').notNull(), // µg/m³ | ppm | ppb
  statusLevel: text('status_level').notNull(),
  sourceType: text('source_type').notNull(), // LIVE_API | IOT_SENSOR | TEST_DATA
  sourceName: text('source_name').notNull(),
  measuredAt: timestamp('measured_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const temperatureMeasurements = pgTable('temperature_measurements', {
  id: serial('id').primaryKey(),
  locationId: integer('location_id')
    .references(() => mapLocations.id, { onDelete: 'cascade' })
    .notNull(),
  temperatureC: doublePrecision('temperature_c').notNull(),
  apparentTempC: doublePrecision('apparent_temp_c'),
  tempMinC: doublePrecision('temp_min_c'),
  tempMaxC: doublePrecision('temp_max_c'),
  humidityPct: doublePrecision('humidity_pct'),
  windSpeedKmh: doublePrecision('wind_speed_kmh'),
  unit: text('unit').notNull().default('°C'),
  sourceType: text('source_type').notNull(), // LIVE_API | IOT_SENSOR | TEST_DATA
  sourceName: text('source_name').notNull(),
  measuredAt: timestamp('measured_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const measurementHistory = pgTable('measurement_history', {
  id: serial('id').primaryKey(),
  locationId: integer('location_id')
    .references(() => mapLocations.id, { onDelete: 'cascade' })
    .notNull(),
  category: text('category').notNull(), // traffic | dust | gas | temperature
  metricName: text('metric_name').notNull(),
  numericValue: doublePrecision('numeric_value').notNull(),
  unit: text('unit').notNull(),
  statusCode: text('status_code').notNull(),
  sourceType: text('source_type').notNull(), // LIVE_API | AI_VISION | IOT_SENSOR | TEST_DATA
  sourceName: text('source_name').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  measuredAt: timestamp('measured_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const mapLocationsRelations = relations(mapLocations, ({ many }) => ({
  trafficStations: many(trafficStations),
  airQualityStations: many(airQualityStations),
  vehicleCounts: many(vehicleCounts),
  dustMeasurements: many(dustMeasurements),
  gasMeasurements: many(gasMeasurements),
  temperatureMeasurements: many(temperatureMeasurements),
  measurementHistory: many(measurementHistory),
}));
