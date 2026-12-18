import React, { useState } from 'react';
import { Check, Copy, Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC<{ variant?: 'sidebar' | 'compact' | 'header' }> = ({
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, isInAppBrowser, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (!ok) setShowGuide(true);
    } else {
      setShowGuide(true);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // ignore
    }
  };

  const buttonClass =
    variant === 'header'
      ? 'inline-flex items-center gap-1 rounded-xl bg-white/15 hover:bg-white/25 border border-emerald-300/30 px-2.5 py-1.5 text-[11px] font-bold text-white transition whitespace-nowrap shrink-0'
      : variant === 'sidebar'
        ? 'w-full flex items-center justify-center gap-2 rounded-xl border border-emerald-700/40 bg-[#0B3B24] px-3 py-2.5 text-xs font-medium text-white hover:bg-[#104E31] transition-colors whitespace-nowrap shrink-0'
        : 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#0B3B24] hover:bg-emerald-50 transition-colors whitespace-nowrap shrink-0';

  return (
    <>
      <button type="button" onClick={handleClick} className={buttonClass} title="ติดตั้งลงมือถือ">
        {isInstallable ? (
          <Download className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <Smartphone className="h-3.5 w-3.5 shrink-0" />
        )}
        <span>{variant === 'header' ? 'ติดตั้งแอป' : isInstallable ? 'ติดตั้งแอป (PWA)' : 'ติดตั้งลงมือถือ'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-[700] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl text-slate-900">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/assets/aistudio/1c95b230-5acf-45a7-b7a3-4177cef2ec7d_add87bd9.png"
                  alt="Phuket Smart Green Map"
                  className="h-12 w-12 rounded-2xl object-cover shadow-sm border border-emerald-200 shrink-0"
                />
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    ติดตั้ง Phuket Smart Green Map
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    เพิ่มไอคอนแอปลงหน้าจอโฮม ใช้งานเต็มจอเหมือนแอปจริง
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="ปิดหน้าต่าง"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInAppBrowser && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2">
                <p className="font-bold">เปิดในเบราว์เซอร์ภายในแอปยังไม่รองรับการติดตั้งตรง</p>
                <p>
                  กดปุ่มด้านล่างเพื่อคัดลอกลิงก์ แล้วนำไปวางเปิดใน{' '}
                  <strong>{isIOS ? 'Safari' : 'Google Chrome'}</strong> ก่อนติดตั้งลงหน้าจอมือถือ
                </p>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="w-full flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 py-2 text-xs font-bold text-white transition"
                >
                  {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedLink ? 'คัดลอกลิงก์แล้ว! นำไปเปิดใน Safari/Chrome ได้เลย' : 'คัดลอกลิงก์แอป'}</span>
                </button>
              </div>
            )}

            <div className="mt-4 space-y-3 text-xs sm:text-sm text-slate-700">
              {isIOS ? (
                <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4 space-y-2">
                  <p className="font-bold text-[#0B3B24]">สำหรับ iPhone / iPad (เปิดผ่าน Safari)</p>
                  <p>1. แตะปุ่ม <strong>แชร์ (Share ⬆)</strong> ที่แถบด้านล่างหรือมุมขวาบนของ Safari</p>
                  <p>2. เลื่อนลงแล้วเลือก <strong>&ldquo;เพิ่มไปยังหน้าจอโฮม&rdquo; (Add to Home Screen)</strong></p>
                  <p>3. กด <strong>&ldquo;เพิ่ม&rdquo; (Add)</strong> จะได้ไอคอนแอปบนหน้าจอทันที</p>
                </div>
              ) : (
                <div className="rounded-2xl border border-emerald-100 bg-emerald-50/60 p-4 space-y-2">
                  <p className="font-bold text-[#0B3B24]">สำหรับ Android (เปิดผ่าน Google Chrome)</p>
                  <p>1. แตะเมนู <strong>จุด 3 จุด (⋮)</strong> มุมขวาบนของ Chrome</p>
                  <p>2. เลือก <strong>&ldquo;ติดตั้งแอป&rdquo; (Install app)</strong> หรือ <strong>&ldquo;เพิ่มลงในหน้าจอหลัก&rdquo;</strong></p>
                  <p>3. กดยืนยัน <strong>ติดตั้ง</strong> ไอคอนแอปจะปรากฏในเครื่องทันที</p>
                </div>
              )}

              {!isInAppBrowser && (
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 py-2 text-xs font-semibold text-slate-700 transition"
                >
                  {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedLink ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์สำหรับแชร์หรือเปิดในเบราว์เซอร์อื่น'}</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full rounded-xl bg-[#0B3B24] py-2.5 text-sm font-semibold text-white hover:bg-[#104E31] transition-colors"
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
