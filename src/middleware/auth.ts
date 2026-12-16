import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import firebaseConfig from '../../firebase-applet-config.json';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

function getSessionSecret(): string {
  if (process.env['SESSION_SECRET']) {
    return process.env['SESSION_SECRET'];
  }
  const seed = `${process.env['SQL_PASSWORD'] ?? ''}:${firebaseConfig.projectId}:${firebaseConfig.apiKey}`;
  return crypto.createHash('sha256').update(seed).digest('hex');
}

export interface SessionTokenPayload {
  uid: string;
  email: string;
  exp: number;
}

export function signSessionToken(uid: string, email: string): string {
  const payload: SessionTokenPayload = {
    uid,
    email,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `psgm.${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  if (!token.startsWith('psgm.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed.uid || !parsed.email || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface AuthenticatedUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  authProvider: string;
  role: string;
  subdistrict: string;
  district: string;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'กรุณาเข้าสู่ระบบก่อนใช้งาน' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'โทเคนยืนยันตัวตนไม่ถูกต้อง' });
    return;
  }

  if (token.startsWith('psgm.')) {
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' });
      return;
    }

    try {
      const found = await db
        .select()
        .from(users)
        .where(eq(users.uid, payload.uid))
        .limit(1);

      if (found[0]) {
        req.authUser = {
          id: found[0].id,
          uid: found[0].uid,
          email: found[0].email,
          displayName: found[0].displayName,
          authProvider: found[0].authProvider,
          role: found[0].role,
          subdistrict: found[0].subdistrict,
          district: found[0].district,
        };
        next();
        return;
      }

      if (payload.uid.startsWith('guest:')) {
        req.authUser = {
          id: 0,
          uid: payload.uid,
          email: payload.email,
          displayName: 'ผู้เยี่ยมชม ต.ฉลอง',
          authProvider: 'guest',
          role: 'guest',
          subdistrict: 'ฉลอง',
          district: 'เมืองภูเก็ต',
        };
        next();
        return;
      }

      res.status(401).json({ error: 'ไม่พบบัญชีผู้ใช้งาน' });
      return;
    } catch (dbError) {
      console.error('Session DB lookup error:', dbError);
      if (payload.uid.startsWith('guest:')) {
        req.authUser = {
          id: 0,
          uid: payload.uid,
          email: payload.email,
          displayName: 'ผู้เยี่ยมชม ต.ฉลอง',
          authProvider: 'guest',
          role: 'guest',
          subdistrict: 'ฉลอง',
          district: 'เมืองภูเก็ต',
        };
        next();
        return;
      }
      res.status(503).json({ error: 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง' });
      return;
    }
  }

  // Firebase ID token verification (isolated from DB sync errors)
  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(token);
  } catch (verifyError) {
    const code = (verifyError as { code?: string })?.code ?? '';
    console.error('Firebase ID token verification failed:', code, verifyError);
    if (code === 'auth/id-token-expired') {
      res.status(401).json({ error: 'เซสชัน Google หมดอายุแล้ว กรุณาเข้าสู่ระบบใหม่อีกครั้ง' });
      return;
    }
    res.status(401).json({ error: 'ไม่สามารถยืนยันตัวตนผ่าน Google ได้ กรุณาเข้าสู่ระบบใหม่' });
    return;
  }

  const email = (decoded.email ?? `${decoded.uid}@firebase.local`).toLowerCase();
  const displayName =
    decoded.name ||
    (email.includes('@') ? email.split('@')[0] : 'ผู้ใช้งาน Phuket Smart Green');

  try {
    const existingByUid = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    let row = existingByUid[0];

    if (!row) {
      const existingByEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (existingByEmail[0]) {
        const [updated] = await db
          .update(users)
          .set({
            uid: decoded.uid,
            displayName: existingByEmail[0].displayName || displayName,
            authProvider: 'google',
            updatedAt: new Date(),
          })
          .where(eq(users.id, existingByEmail[0].id))
          .returning();
        row = updated;
      } else {
        const [inserted] = await db
          .insert(users)
          .values({
            uid: decoded.uid,
            email,
            displayName,
            authProvider: 'google',
            role: 'citizen',
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: {
              email,
              updatedAt: new Date(),
            },
          })
          .returning();
        row = inserted;
      }
    }

    req.authUser = {
      id: row.id,
      uid: row.uid,
      email: row.email,
      displayName: row.displayName,
      authProvider: row.authProvider,
      role: row.role,
      subdistrict: row.subdistrict,
      district: row.district,
    };
    next();
  } catch (dbSyncError) {
    console.error('Firebase user DB sync warning (using verified token fallback):', dbSyncError);
    req.authUser = {
      id: 0,
      uid: decoded.uid,
      email,
      displayName,
      authProvider: 'google',
      role: 'citizen',
      subdistrict: 'ฉลอง',
      district: 'เมืองภูเก็ต',
    };
    next();
  }
};
