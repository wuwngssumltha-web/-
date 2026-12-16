import React, { useState } from 'react';
import { Laptop, LogOut, ShieldCheck, Smartphone, User } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { UserProfile } from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface ProfileViewProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onLogout: () => Promise<void>;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  user,
  onUserUpdated,
  onLogout,
}) => {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [subdistrict, setSubdistrict] = useState(user.subdistrict || 'ฉลอง');
  const [district, setDistrict] = useState(user.district || 'เมืองภูเก็ต');
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isGuest = user.authProvider === 'guest' || user.email === 'guest@chalong.phuket.local';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const res = await authFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          subdistrict,
          district,
          newPassword: newPassword || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถบันทึกการตั้งค่าได้');
      onUserUpdated(data.user);
      setNewPassword('');
      setMessage('อัปเดตข้อมูลบัญชีผู้ใช้งานเรียบร้อยแล้ว');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-4 pb-6">
      {/* PWA Hero Install Card */}
      <div className="bg-white p-5 rounded-3xl shadow-sm border border-slate-100 text-center space-y-3">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-b from-sky-100 to-emerald-100 border border-emerald-200 p-2 shadow flex items-center justify-center">
          <img
            src="/src/assets/images/app_brand_emblem_1797396768169.jpg"
            alt="Phuket Smart Green Map"
            referrerPolicy="no-referrer"
            className="w-full h-full rounded-xl object-cover"
          />
        </div>
        <h2 className="text-lg font-extrabold text-slate-900">
          ติดตั้ง Phuket Smart Green Map ลงบนอุปกรณ์
        </h2>
        <p className="text-xs text-slate-500">
          ใช้งานเต็มหน้าจอเหมือนแอปพลิเคชันจริง รองรับทั้ง iPhone, iPad, Android และคอมพิวเตอร์
        </p>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <PWAInstallButton />
        </div>
      </div>

      {/* Cross-Device Instructions */}
      <div className="grid grid-cols-1 gap-3">
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 space-y-1.5">
          <h3 className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-slate-800" />
            <span>1. สำหรับ iPhone และ iPad (เปิดผ่าน Safari)</span>
          </h3>
          <ol className="text-xs text-slate-600 list-decimal list-inside space-y-1">
            <li>
              เปิดหน้านี้ในเบราว์เซอร์ <strong>Safari</strong>
            </li>
            <li>
              แตะปุ่ม <strong>แชร์ (Share)</strong> ที่แถบเครื่องมือ
            </li>
            <li>
              เลื่อนลงแล้วเลือก <strong>เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)</strong>
            </li>
            <li>
              กด <strong>เพิ่ม (Add)</strong> เพื่อสร้างไอคอน Phuket Smart Green Map บนหน้าจอหลัก
            </li>
          </ol>
        </div>

        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 space-y-1.5">
          <h3 className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <span>2. สำหรับมือถือ Android (เปิดผ่าน Google Chrome)</span>
          </h3>
          <ol className="text-xs text-slate-600 list-decimal list-inside space-y-1">
            <li>
              เปิดหน้านี้ใน <strong>Google Chrome</strong>
            </li>
            <li>
              แตะปุ่มเมนู <strong>จุด 3 จุด (⋮)</strong> มุมขวาบน
            </li>
            <li>
              เลือก <strong>ติดตั้งแอป (Install app)</strong> หรือ <strong>เพิ่มลงในหน้าจอหลัก</strong>
            </li>
          </ol>
        </div>

        <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 space-y-1.5">
          <h3 className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-2">
            <Laptop className="h-4 w-4 text-sky-600" />
            <span>3. สำหรับคอมพิวเตอร์ Windows / Mac (Chrome หรือ Edge)</span>
          </h3>
          <ol className="text-xs text-slate-600 list-decimal list-inside space-y-1">
            <li>
              คลิกไอคอน <strong>ติดตั้ง (Install)</strong> ที่ด้านขวาของช่องพิมพ์ URL ด้านบน
            </li>
            <li>
              หรือเปิดเมนูเบราว์เซอร์ &rarr; <strong>บันทึกและแชร์ (Save and share)</strong> &rarr;{' '}
              <strong>ติดตั้ง Phuket Smart Green Map</strong>
            </li>
          </ol>
        </div>
      </div>

      {/* User Account Summary Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="h-12 w-12 rounded-2xl bg-[#07281e] text-white flex items-center justify-center shrink-0">
            <User className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">{user.displayName}</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {user.email} ·{' '}
              {user.authProvider === 'google'
                ? 'Google (Firebase Auth)'
                : isGuest
                  ? 'โหมดผู้เยี่ยมชม ต.ฉลอง'
                  : 'อีเมลและรหัสผ่าน'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors whitespace-nowrap shrink-0"
        >
          <LogOut className="h-4 w-4" />
          <span>ออกจากระบบ</span>
        </button>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-[#0B3B24]">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {!isGuest && (
        <form onSubmit={handleSave} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">จัดการบัญชีผู้ใช้และพื้นที่ติดตาม</h3>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              ชื่อผู้ใช้งานที่แสดงในระบบ
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                ตำบลเป้าหมายหลัก
              </label>
              <input
                type="text"
                value={subdistrict}
                onChange={(e) => setSubdistrict(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">อำเภอ</label>
              <input
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900"
              />
            </div>
          </div>

          {user.authProvider === 'email' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                เปลี่ยนรหัสผ่านใหม่ (เว้นว่างไว้หากไม่ต้องการเปลี่ยน)
              </label>
              <input
                type="password"
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="อย่างน้อย 8 ตัวอักษร"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-900"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#0B3B24] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#104E31] disabled:opacity-60 transition-colors"
          >
            {saving ? 'กำลังบันทึก...' : 'บันทึกการเปลี่ยนแปลง'}
          </button>
        </form>
      )}
    </div>
  );
};
