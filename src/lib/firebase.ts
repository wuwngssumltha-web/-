import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

const SESSION_STORAGE_KEY = 'psgm_session_token';

// In-memory + sessionStorage session token for Email/Password & Guest accounts
let memorySessionToken: string | null = (() => {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage.getItem(SESSION_STORAGE_KEY) : null;
  } catch {
    return null;
  }
})();

export function setMemorySessionToken(token: string | null): void {
  memorySessionToken = token;
  try {
    if (typeof window !== 'undefined') {
      if (token) {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, token);
      } else {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors in restricted webviews
  }
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export async function logOutAll(): Promise<void> {
  setMemorySessionToken(null);
  if (auth.currentUser) {
    await signOut(auth);
  }
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  let token = memorySessionToken;
  if (!token) {
    await auth.authStateReady();
    if (auth.currentUser) {
      token = await auth.currentUser.getIdToken();
    }
  }

  if (!token) {
    throw new Error('กรุณาเข้าสู่ระบบก่อนใช้งาน');
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
