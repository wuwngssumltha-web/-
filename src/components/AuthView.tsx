import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  Eye,
  EyeOff,
  KeyRound,
  Leaf,
  Lock,
  Mail,
  MapPin,
  User,
} from 'lucide-react';
import { setMemorySessionToken, signInWithGoogle } from '../lib/firebase.ts';
import type { UserProfile } from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset';

interface AuthViewProps {
  onAuthenticated: (user: UserProfile) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [previewResetCode, setPreviewResetCode] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [logoImgFailed, setLogoImgFailed] = useState(false);

  const clearFeedback = () => {
    setError(null);
    setInfoMessage(null);
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'เข้าสู่ระบบไม่สำเร็จ');
      }
      setMemorySessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, displayName }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'สมัครสมาชิกไม่สำเร็จ');
      }
      setMemorySessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'สมัครสมาชิกไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setPreviewResetCode(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ไม่สามารถส่งคำขอรีเซ็ตรหัสผ่านได้');
      }
      setInfoMessage(data.message);
      if (data.previewResetCode) {
        setPreviewResetCode(data.previewResetCode);
      }
      setMode('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, resetCode, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ไม่สามารถตั้งรหัสผ่านใหม่ได้');
      }
      setInfoMessage(data.message);
      setPreviewResetCode(null);
      setResetCode('');
      setNewPassword('');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setLoading(false);
    }
  };

  const isInAppBrowser =
    typeof navigator !== 'undefined' &&
    /FBAN|FBAV|Instagram|Line\/|MicroMessenger/i.test(navigator.userAgent);

  const handleGoogleSignIn = async () => {
    clearFeedback();
    setLoading(true);
    try {
      const cred = await signInWithGoogle();
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ยืนยันตัวตนกับเซิร์ฟเวอร์ไม่สำเร็จ');
      }
      onAuthenticated(data.user);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/unauthorized-domain') {
        setError(
          'โดเมนที่เผยแพร่นี้ยังไม่ได้รับอนุญาตใน Firebase Console (Authorized domains) สามารถกด "เข้าใช้งานทันที (โหมดผู้เยี่ยมชม ต.ฉลอง)" ด้านล่างเพื่อใช้งานแผนที่ได้ทันที',
        );
      } else if (
        code === 'auth/popup-blocked' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        setError(
          'เบราว์เซอร์ภายในแอป (เช่น Instagram/LINE) บล็อกหน้าต่างเข้าสู่ระบบ Google กรุณาเปิดลิงก์ใน Safari/Chrome หรือกด "เข้าใช้งานทันที (โหมดผู้เยี่ยมชม ต.ฉลอง)" ด้านล่าง',
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setError('ปิดหน้าต่างเข้าสู่ระบบ Google ก่อนดำเนินการเสร็จสิ้น กรุณาลองใหม่หรือใช้งานโหมดผู้เยี่ยมชม');
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'ไม่สามารถเข้าสู่ระบบด้วย Google ได้ กรุณาลองใหม่อีกครั้ง',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGuestAccess = async () => {
    clearFeedback();
    setLoading(true);
    try {
      const res = await fetch('/api/auth/guest', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ไม่สามารถเข้าใช้งานโหมดผู้เยี่ยมชมได้');
      }
      setMemorySessionToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถเข้าใช้งานโหมดผู้เยี่ยมชมได้');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7F6] flex flex-col lg:grid lg:grid-cols-12">
      {/* Left Welcome Showcase Panel */}
      <div className="relative lg:col-span-7 bg-[#0B3B24] text-white flex flex-col justify-between overflow-hidden min-h-[280px] lg:min-h-screen">
        {!heroImgFailed ? (
          <img
            src="/src/assets/images/welcome_chalong_bay_1797396769249.jpg"
            alt="ทัศนียภาพอ่าวฉลอง ตำบลฉลอง อำเภอเมืองภูเก็ต"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover opacity-55"
          />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-t from-[#072617] via-[#0B3B24]/75 to-[#0B3B24]/55" />

        <div className="relative z-10 flex items-center justify-between p-6 lg:p-10">
          <div className="flex items-center gap-3.5">
            {!logoImgFailed ? (
              <img
                src="/assets/aistudio/1c95b230-5acf-45a7-b7a3-4177cef2ec7d_add87bd9.png"
                alt="Phuket Smart Green Map"
                onError={() => setLogoImgFailed(true)}
                className="h-12 w-12 rounded-xl object-cover border border-white/25 shadow-sm"
              />
            ) : (
              <div className="h-11 w-11 rounded-xl bg-emerald-600 flex items-center justify-center border border-white/20">
                <Leaf className="h-6 w-6 text-white" />
              </div>
            )}
            <div>
              <span className="block text-base font-semibold tracking-tight text-white">
                Phuket Smart Green Map
              </span>
              <span className="block text-xs text-emerald-100/80">
                ตำบลฉลอง · อำเภอเมืองภูเก็ต · จังหวัดภูเก็ต
              </span>
            </div>
          </div>

          <PWAInstallButton />
        </div>

        <div className="relative z-10 p-6 lg:p-10 lg:pb-12 max-w-2xl">
          <p className="text-xs font-medium text-emerald-200 tracking-wide">
            แพลตฟอร์มข้อมูลเมืองอัจฉริยะและสิ่งแวดล้อม
          </p>
          <h1 className="mt-2 text-2xl sm:text-3xl lg:text-4xl font-bold leading-tight text-white">
            ติดตามการจราจรและคุณภาพสิ่งแวดล้อมตำบลฉลองแบบเรียลไทม์
          </h1>
          <p className="mt-3 text-sm sm:text-base text-emerald-50/85 leading-relaxed">
            ตรวจสอบปริมาณรถยนต์ (คัน/ชม.) ด้วย AI Computer Vision ฝุ่นละออง PM<sub>2.5</sub> / PM<sub>10</sub>{' '}
            ก๊าซมลพิษ CO<sub>2</sub> และอุณหภูมิพื้นที่ตำบลฉลอง พร้อม GPS นำทางและทางลัดหนีรถติด
          </p>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-white/15 pt-5 text-xs text-emerald-100/90">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-emerald-300 shrink-0" />
              <span>23 จุดสำคัญและโรงเรียนในตำบลฉลอง</span>
            </div>
            <div className="flex items-center gap-2">
              <Leaf className="h-4 w-4 text-emerald-300 shrink-0" />
              <span>ข้อมูลคุณภาพอากาศ Copernicus CAMS</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" />
              <span>นำทาง GPS จริงและทางลัดหนีรถติด</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Form Panel */}
      <div className="lg:col-span-5 flex items-center justify-center p-6 sm:p-10 bg-white">
        <div className="w-full max-w-md space-y-6">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">
              {mode === 'login' && 'เข้าสู่ระบบ'}
              {mode === 'register' && 'สมัครสมาชิกใหม่'}
              {mode === 'forgot' && 'ลืมรหัสผ่าน'}
              {mode === 'reset' && 'ตั้งรหัสผ่านใหม่'}
            </h2>
            <p className="mt-1.5 text-sm text-slate-600">
              {mode === 'login' && 'เข้าสู่ระบบเพื่อดูข้อมูลจราจร คุณภาพอากาศ และแผนที่อัจฉริยะ'}
              {mode === 'register' && 'สร้างบัญชีผู้ใช้งานเพื่อบันทึกและส่งออกรายงานสิ่งแวดล้อม'}
              {mode === 'forgot' && 'กรอกอีเมลที่ลงทะเบียนไว้เพื่อรับรหัสยืนยันตั้งรหัสผ่านใหม่'}
              {mode === 'reset' && 'กรอกรหัสยืนยัน 6 หลักและกำหนดรหัสผ่านใหม่ของคุณ'}
            </p>
          </div>

          {isInAppBrowser && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 leading-relaxed">
              กำลังเปิดผ่านเบราว์เซอร์ภายในแอป (เช่น Instagram/LINE) หากเข้าสู่ระบบด้วย Google ไม่ผ่าน กรุณาเปิดใน{' '}
              <strong>Safari / Chrome</strong> หรือกด{' '}
              <strong>&ldquo;เข้าใช้งานทันที (โหมดผู้เยี่ยมชม ต.ฉลอง)&rdquo;</strong> ด้านล่างได้เลย
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {error}
            </div>
          )}

          {infoMessage && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-[#0B3B24]">
              <p>{infoMessage}</p>
              {previewResetCode && (
                <p className="mt-1.5 font-mono text-xs font-semibold">
                  รหัสยืนยันสำหรับทดสอบในสภาพแวดล้อมนี้: {previewResetCode}
                </p>
              )}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleEmailLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  อีเมลผู้ใช้งาน
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-slate-700">รหัสผ่าน</label>
                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setMode('forgot');
                    }}
                    className="text-xs font-medium text-[#15803D] hover:underline"
                  >
                    ลืมรหัสผ่าน?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-10 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#0B3B24] py-3 text-sm font-semibold text-white hover:bg-[#104E31] disabled:opacity-60 transition-colors"
              >
                <span>{loading ? 'กำลังตรวจสอบ...' : 'เข้าสู่ระบบ'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  ชื่อ-นามสกุล หรือชื่อผู้ใช้งาน
                </label>
                <div className="relative">
                  <User className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="เช่น สมชาย รักษ์ฉลอง"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">อีเมล</label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  รหัสผ่าน (อย่างน้อย 8 ตัวอักษร)
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="อย่างน้อย 8 ตัวอักษร"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-10 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#0B3B24] py-3 text-sm font-semibold text-white hover:bg-[#104E31] disabled:opacity-60 transition-colors"
              >
                <span>{loading ? 'กำลังสร้างบัญชี...' : 'สมัครสมาชิก'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  อีเมลที่ลงทะเบียนไว้
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#0B3B24] py-3 text-sm font-semibold text-white hover:bg-[#104E31] disabled:opacity-60 transition-colors"
              >
                {loading ? 'กำลังดำเนินการ...' : 'ขอรหัสยืนยันตั้งรหัสผ่านใหม่'}
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  รหัสยืนยัน 6 หลัก
                </label>
                <div className="relative">
                  <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="เช่น 123456"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-4 py-2.5 text-sm font-mono text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-4 py-2.5 text-sm text-slate-900 focus:border-[#16A34A] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#0B3B24] py-3 text-sm font-semibold text-white hover:bg-[#104E31] disabled:opacity-60 transition-colors"
              >
                {loading ? 'กำลังบันทึก...' : 'ยืนยันเปลี่ยนรหัสผ่าน'}
              </button>
            </form>
          )}

          {(mode === 'login' || mode === 'register') && (
            <>
              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-slate-200" />
                <span className="mx-3 text-xs text-slate-400">หรือดำเนินการต่อด้วย</span>
                <div className="flex-grow border-t border-slate-200" />
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleSignIn}
                className="w-full flex items-center justify-center gap-2.5 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>เข้าสู่ระบบด้วย Google (Firebase Auth)</span>
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={handleGuestAccess}
                className="w-full flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 py-2.5 text-sm font-semibold text-[#0B3B24] hover:bg-emerald-100 disabled:opacity-60 transition-colors"
              >
                <Compass className="h-4 w-4 text-[#15803D]" />
                <span>เข้าใช้งานทันที (โหมดผู้เยี่ยมชม ต.ฉลอง)</span>
              </button>
            </>
          )}

          <div className="pt-2 text-center text-sm text-slate-600">
            {mode === 'login' ? (
              <p>
                ยังไม่มีบัญชีผู้ใช้งาน?{' '}
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('register');
                  }}
                  className="font-semibold text-[#0B3B24] hover:underline"
                >
                  สมัครสมาชิก
                </button>
              </p>
            ) : (
              <p>
                มีบัญชีอยู่แล้ว?{' '}
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="font-semibold text-[#0B3B24] hover:underline"
                >
                  กลับไปหน้าเข้าสู่ระบบ
                </button>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
