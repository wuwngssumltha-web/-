import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  BarChart3,
  Car,
  CloudFog,
  Globe,
  Info,
  LayoutDashboard,
  Leaf,
  LogOut,
  Map as MapIcon,
  RefreshCw,
  Smartphone,
  Thermometer,
  X,
} from 'lucide-react';
import { AirQualityView } from './components/AirQualityView.tsx';
import { AuthView } from './components/AuthView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { LiveClock } from './components/LiveClock.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { SmartMapView } from './components/SmartMapView.tsx';
import { SmartTrafficView } from './components/SmartTrafficView.tsx';
import { StatisticsView } from './components/StatisticsView.tsx';
import { TemperatureView } from './components/TemperatureView.tsx';
import {
  buildEnrichedLocations,
  fetchLiveAmbientTelemetry,
  type AmbientTelemetry,
} from './lib/chalong-live.ts';
import { auth, authFetch, getMemorySessionToken, logOutAll } from './lib/firebase.ts';
import type { DashboardPayload, MapLocation, NavTab, UserProfile } from './types.ts';

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('map');
  const [focusLocationId, setFocusLocationId] = useState<string | null>(null);

  const [dbLocations, setDbLocations] = useState<MapLocation[]>([]);
  const [ambient, setAmbient] = useState<AmbientTelemetry>({
    pm25: 24.5,
    pm10: 36.2,
    temp: 30.5,
    humidity: 72,
  });
  const [clockTick, setClockTick] = useState(0);

  const [dashboardData, setDashboardData] = useState<DashboardPayload | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const [refreshingAll, setRefreshingAll] = useState(false);
  const [showGmapsModal, setShowGmapsModal] = useState(false);
  const [gmapsQuotaExceeded, setGmapsQuotaExceeded] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    const handleQuota = () => setGmapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  const clearFocusLocation = useCallback(() => {
    setFocusLocationId(null);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = window.setTimeout(() => setToastMsg(null), 4200);
    return () => window.clearTimeout(t);
  }, [toastMsg]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      try {
        if (fbUser) {
          const token = await fbUser.getIdToken();
          const res = await fetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            const data = await res.json();
            setUser(data.user);
          }
        } else if (!getMemorySessionToken()) {
          setUser(null);
        }
      } catch (err) {
        console.error('Session restore failed:', err);
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsubscribe();
  }, []);

  const loadStationsAndAmbient = useCallback(async () => {
    const [stationsRes, liveAmb] = await Promise.all([
      authFetch('/api/map/stations')
        .then(async (r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetchLiveAmbientTelemetry(),
    ]);
    if (stationsRes?.locations) {
      setDbLocations(stationsRes.locations);
    }
    setAmbient(liveAmb);
    setClockTick((c) => c + 1);
  }, []);

  const loadDashboard = useCallback(async (forceSync = false) => {
    setDashboardLoading(true);
    setDashboardError(null);
    try {
      if (forceSync) {
        await authFetch('/api/telemetry/sync', { method: 'POST' });
      }
      const res = await authFetch('/api/dashboard');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถโหลดข้อมูล Dashboard ได้');
      setDashboardData(data);
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการโหลดข้อมูล');
    } finally {
      setDashboardLoading(false);
    }
  }, []);

  const refreshAllLiveTelemetry = useCallback(
    async (notify = true) => {
      setRefreshingAll(true);
      try {
        await Promise.all([loadDashboard(notify), loadStationsAndAmbient()]);
        if (notify) {
          showToast('อัปเดตข้อมูลจราจร ฝุ่น PM₂.₅/₁₀ อุณหภูมิ และก๊าซมลพิษเวลาจริงแล้ว');
        }
      } finally {
        setRefreshingAll(false);
      }
    },
    [loadDashboard, loadStationsAndAmbient, showToast],
  );

  useEffect(() => {
    if (user) {
      void refreshAllLiveTelemetry(false);
      const timer = window.setInterval(() => {
        void loadStationsAndAmbient();
      }, 60000);
      return () => window.clearInterval(timer);
    }
  }, [user, refreshAllLiveTelemetry, loadStationsAndAmbient]);

  const enrichedLocations = useMemo(() => {
    void clockTick;
    return buildEnrichedLocations(dbLocations, ambient);
  }, [dbLocations, ambient, clockTick]);

  const handleLogout = async () => {
    await logOutAll();
    setUser(null);
    setDashboardData(null);
    setActiveTab('map');
    showToast('ออกจากระบบเรียบร้อยแล้ว');
  };

  const navigateTo = (tab: NavTab) => {
    setActiveTab(tab);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#07281e] flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="h-12 w-12 mx-auto rounded-2xl bg-emerald-500 flex items-center justify-center text-white shadow-lg">
            <Leaf className="h-6 w-6" />
          </div>
          <p className="text-sm font-medium text-emerald-100">กำลังโหลด Phuket Smart Green Map...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {gmapsQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        <AuthView
          onAuthenticated={(u) => {
            setUser(u);
            setActiveTab('map');
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  const isOverviewGroup = ['dashboard', 'traffic', 'air', 'temperature'].includes(activeTab);

  return (
    <div className="flex flex-col h-[100dvh] w-full overflow-hidden bg-slate-50 text-slate-900">
      {gmapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      {/* TOP DARK GREEN HEADER (#07281e) MATCHING REFERENCE SCREENSHOT */}
      <header className="bg-[#07281e] text-white px-3 py-2 flex items-center justify-between gap-2 shadow-md z-30 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-b from-sky-100 to-emerald-100 p-0.5 shrink-0 flex items-center justify-center border border-emerald-300/40 overflow-hidden">
            <img
              src="/src/assets/images/app_brand_emblem_1797396768169.jpg"
              alt="Phuket Smart Green Map"
              referrerPolicy="no-referrer"
              className="w-full h-full rounded-[10px] object-cover"
            />
          </div>
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm font-extrabold tracking-tight truncate">
              Phuket Smart Green Map
            </h1>
            <div className="flex items-center gap-1.5 text-[11px] truncate">
              <span className="text-emerald-200 font-medium truncate max-w-[130px] sm:max-w-[200px]">
                {user.displayName}
              </span>
              <span className="text-emerald-500">•</span>
              <LiveClock variant="header" />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowGmapsModal(true)}
            title="ตั้งค่าและเปิด Google Maps"
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-sky-300 flex items-center justify-center transition"
          >
            <Globe className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={refreshingAll}
            onClick={() => void refreshAllLiveTelemetry(true)}
            title="อัปเดตข้อมูลเวลาจริง"
            className="w-8 h-8 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white flex items-center justify-center shadow transition disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${refreshingAll ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            title="ออกจากระบบ"
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-rose-600 text-white flex items-center justify-center transition"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* ACTIVE VIEW */}
      {activeTab === 'map' ? (
        <main className="relative flex-1 w-full overflow-hidden flex flex-col">
          <SmartMapView
            locations={enrichedLocations}
            ambient={ambient}
            focusLocationId={focusLocationId}
            onClearFocusLocation={clearFocusLocation}
            onLocationsRefresh={loadStationsAndAmbient}
            onNotify={showToast}
          />
        </main>
      ) : (
        <main className="flex-1 w-full overflow-y-auto bg-slate-50 p-3 sm:p-5">
          {isOverviewGroup && (
            <div className="max-w-5xl mx-auto mb-4 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
              {[
                { id: 'dashboard' as NavTab, label: 'ภาพรวม ต.ฉลอง (6 การ์ด)', icon: LayoutDashboard },
                { id: 'traffic' as NavTab, label: 'จราจร AI & CCTV', icon: Car },
                { id: 'air' as NavTab, label: 'คุณภาพอากาศ & CO₂', icon: CloudFog },
                { id: 'temperature' as NavTab, label: 'อุณหภูมิ & สภาพอากาศ', icon: Thermometer },
              ].map((sub) => {
                const Icon = sub.icon;
                const active = activeTab === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setActiveTab(sub.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold whitespace-nowrap transition ${
                      active
                        ? 'bg-[#07281e] text-white shadow'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{sub.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {activeTab === 'statistics' && (
            <StatisticsView
              liveLocations={enrichedLocations}
              ambient={ambient}
              onRefreshTelemetry={() => refreshAllLiveTelemetry(true)}
              onSelectLocationOnMap={(locId) => {
                setFocusLocationId(locId);
                setActiveTab('map');
              }}
              onNotify={showToast}
            />
          )}

          {activeTab === 'dashboard' && (
            <div className="max-w-5xl mx-auto">
              <DashboardView
                data={dashboardData}
                loading={dashboardLoading}
                error={dashboardError}
                onRefresh={() => loadDashboard(true)}
                onNavigate={navigateTo}
              />
            </div>
          )}

          {activeTab === 'traffic' && (
            <div className="max-w-5xl mx-auto">
              <SmartTrafficView />
            </div>
          )}

          {activeTab === 'air' && (
            <div className="max-w-5xl mx-auto">
              <AirQualityView />
            </div>
          )}

          {activeTab === 'temperature' && (
            <div className="max-w-5xl mx-auto">
              <TemperatureView />
            </div>
          )}

          {activeTab === 'profile' && (
            <ProfileView
              user={user}
              onUserUpdated={(updated) => setUser(updated)}
              onLogout={handleLogout}
            />
          )}
        </main>
      )}

      {/* BOTTOM NAVIGATION BAR (MOBILE & DESKTOP, MATCHING REFERENCE APP) */}
      <nav
        aria-label="เมนูนำทางหลัก"
        className="bg-white border-t border-slate-200 px-2 py-1.5 flex items-center justify-around z-30 shrink-0 pb-safe"
      >
        {[
          { id: 'map' as NavTab, label: 'แผนที่ & นำทาง', icon: MapIcon, active: activeTab === 'map' },
          {
            id: 'statistics' as NavTab,
            label: 'สถิติ & ก๊าซมลพิษ',
            icon: BarChart3,
            active: activeTab === 'statistics',
          },
          {
            id: 'dashboard' as NavTab,
            label: 'ภาพรวม & AI',
            icon: LayoutDashboard,
            active: isOverviewGroup,
          },
          {
            id: 'profile' as NavTab,
            label: 'ติดตั้งแอป & บัญชี',
            icon: Smartphone,
            active: activeTab === 'profile',
          },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => navigateTo(tab.id)}
              className={`flex-1 py-1.5 rounded-xl flex flex-col items-center gap-0.5 text-[11px] transition ${
                tab.active
                  ? 'text-emerald-600 font-bold'
                  : 'text-slate-500 font-medium hover:text-slate-800'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* GOOGLE MAPS REFERENCE MODAL */}
      {showGmapsModal && (
        <div className="fixed inset-0 z-[550] bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-800 flex items-center gap-2">
                <Globe className="h-5 w-5 text-sky-600" />
                <span>แผนที่จริง Google Maps & พิกัดอ้างอิง</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowGmapsModal(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              ระบบใช้แผนที่จริงจาก <strong>Google Maps Platform</strong> พร้อมคำนวณเส้นทางและจราจรเรียลไทม์ (Routes API), ชั้นจราจรสด และทางลัดเลี่ยงรถติดภายในตำบลฉลอง
            </p>
            <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200/80 space-y-1.5 text-xs text-emerald-950">
              <div className="font-bold">ความสามารถนำทางจริงที่เปิดใช้งานแล้ว:</div>
              <ul className="list-disc pl-4 space-y-1 text-[11px]">
                <li>สลับมุมมอง Google Maps: ถนน / ดาวเทียมผสมชื่อถนน / ภูมิประเทศ</li>
                <li>แสดงเส้นจราจรสดบนถนนเจ้าฟ้า ห้าแยกฉลอง และถนนวิเศษ</li>
                <li>นำทางแบบเลี้ยวต่อเลี้ยว (Turn-by-Turn) ด้วย GPS โทรศัพท์จริง</li>
                <li>ค้นหาสถานที่จริงทั่วภูเก็ตและวางลิงก์/พิกัดเป็นจุดเริ่มต้นได้ทันที</li>
              </ul>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <a
                href="https://www.google.com/maps/search/?api=1&query=7.8222,98.3406"
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold text-center"
              >
                เปิด Google Maps โซนฉลอง
              </a>
              <button
                type="button"
                onClick={() => setShowGmapsModal(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold"
              >
                ปิดหน้าต่าง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FLOATING TOAST NOTIFICATION */}
      {toastMsg && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[600] max-w-[92vw] sm:max-w-md px-4 py-2.5 rounded-2xl bg-slate-900/95 text-white text-xs font-semibold shadow-2xl border border-white/15 flex items-center gap-2">
          <Info className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
