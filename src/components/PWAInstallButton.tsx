import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC<{ variant?: 'sidebar' | 'compact' }> = ({
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          variant === 'sidebar'
            ? 'w-full flex items-center justify-center gap-2 rounded-xl border border-emerald-700/40 bg-[#0B3B24] px-3 py-2.5 text-xs font-medium text-white hover:bg-[#104E31] transition-colors whitespace-nowrap shrink-0'
            : 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#0B3B24] hover:bg-emerald-50 transition-colors whitespace-nowrap shrink-0'
        }
      >
        {isInstallable ? <Download className="h-3.5 w-3.5" /> : <Smartphone className="h-3.5 w-3.5" />}
        <span>{isInstallable ? 'ติดตั้งแอป (PWA)' : 'ติดตั้งลงมือถือ'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  ติดตั้ง Phuket Smart Green Map
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  ใช้งานแบบแอปพลิเคชันเต็มหน้าจอบน iOS และ Android (PWA)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-sm text-slate-700">
              {isIOS ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                  <p className="font-semibold text-[#0B3B24]">สำหรับ iPhone / iPad (Safari)</p>
                  <p>1. แตะปุ่ม แชร์ (Share) ที่แถบเครื่องมือด้านล่างของ Safari</p>
                  <p>2. เลื่อนลงแล้วเลือก &ldquo;เพิ่มไปยังหน้าจอโฮม&rdquo; (Add to Home Screen)</p>
                  <p>3. กด &ldquo;เพิ่ม&rdquo; เพื่อติดตั้งไอคอนแอปลงหน้าจอ</p>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                  <p className="font-semibold text-[#0B3B24]">สำหรับ Android / Chrome / Desktop</p>
                  <p>1. เปิดเมนูเบราว์เซอร์ (ไอคอนจุด 3 จุด มุมขวาบน)</p>
                  <p>2. เลือก &ldquo;ติดตั้งแอป&rdquo; (Install App) หรือ &ldquo;เพิ่มลงในหน้าจอหลัก&rdquo;</p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-xl bg-[#0B3B24] py-2.5 text-sm font-medium text-white hover:bg-[#104E31] transition-colors"
            >
              เข้าใจแล้ว
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-medium text-white shadow-lg md:bottom-4">
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>ออฟไลน์ — กำลังแสดงข้อมูลที่แคชไว้ล่าสุด</span>
    </div>
  );
};
