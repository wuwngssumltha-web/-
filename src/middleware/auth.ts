import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

const FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env['SESSION_SECRET'] || FALLBACK_SESSION_SECRET;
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

  try {
    if (token.startsWith('psgm.')) {
      const payload = verifySessionToken(token);
      if (!payload) {
        res.status(401).json({ error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' });
        return;
      }
      const found = await db
        .select()
        .from(users)
        .where(eq(users.uid, payload.uid))
        .limit(1);

      if (!found[0]) {
        res.status(401).json({ error: 'ไม่พบบัญชีผู้ใช้งาน' });
        return;
      }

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

    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email ?? `${decoded.uid}@firebase.local`;
    const displayName =
      decoded.name ||
      (email.includes('@') ? email.split('@')[0] : 'ผู้ใช้งาน Phuket Smart Green');

    const upserted = await db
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

    const row = upserted[0];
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
  } catch (error) {
    console.error('Authentication error:', error);
    res.status(401).json({ error: 'ไม่สามารถยืนยันตัวตนได้ กรุณาเข้าสู่ระบบใหม่' });
  }
};
