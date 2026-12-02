import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { 
  auth, 
  googleProvider, 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged, 
  isFirebaseConfigured, 
  type User 
} from '../../lib/firebaseClient';

interface AdminAuthContextType {
  user: User | null;
  idToken: string | null;
  loading: boolean;
  isAuthorized: boolean | null;
  unauthorizedEmail: string | null;
  adminAvatar: any | null;
  isSessionLocked: boolean;
  error: string | null;
  isConfigured: boolean;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  unlockSession: (passcode: string) => Promise<boolean>;
  fetchAdminApi: <T = any>(endpoint: string, options?: RequestInit) => Promise<T>;
  clearError: () => void;
}

const SESSION_VERIFIED_KEY = 'rc_admin_verified_at';
const SESSION_MAX_AGE_MS = 60 * 60 * 1000; // 1 hour

function getCurrentIstHHMM(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const hh = parts.find((p) => p.type === 'hour')?.value || '00';
  const mm = parts.find((p) => p.type === 'minute')?.value || '00';
  return `${hh}${mm}`;
}

const AdminAuthContext = createContext<AdminAuthContextType | undefined>(undefined);

export const AdminAuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isAuthorized, setIsAuthorized] = useState<boolean | null>(null);
  const [unauthorizedEmail, setUnauthorizedEmail] = useState<string | null>(null);
  const [adminAvatar, setAdminAvatar] = useState<any | null>(null);
  const [isSessionLocked, setIsSessionLocked] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const checkSessionAge = useCallback(() => {
    try {
      const raw = localStorage.getItem(SESSION_VERIFIED_KEY);
      if (!raw) {
        localStorage.setItem(SESSION_VERIFIED_KEY, String(Date.now()));
        setIsSessionLocked(false);
        return false;
      }
      const age = Date.now() - Number(raw);
      if (isNaN(age) || age >= SESSION_MAX_AGE_MS) {
        setIsSessionLocked(true);
        return true;
      }
      setIsSessionLocked(false);
      return false;
    } catch {
      return false;
    }
  }, []);

  const verifyTokenWithBackend = async (token: string, currentUserEmail?: string | null): Promise<boolean> => {
    try {
      const res = await fetch('/api/admin/verify', {
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      });
      const data = await res.json().catch(() => null);

      if (res.ok && data?.isAdmin) {
        setIsAuthorized(true);
        setUnauthorizedEmail(null);
        setAdminAvatar(data?.avatar || null);
        checkSessionAge();
        setError(null);
        return true;
      } else if (res.status === 403 || data?.isUnauthorized) {
        setIsAuthorized(false);
        setUnauthorizedEmail(data?.email || currentUserEmail || 'Unauthorized Account');
        return false;
      } else {
        setError(data?.error || `Admin verification failed (HTTP ${res.status}). Please try again.`);
        setIsAuthorized(null);
        return false;
      }
    } catch (err: any) {
      console.error('Backend admin verification error:', err);
      setError(err?.message || 'Unable to reach admin verification server.');
      setIsAuthorized(null);
      return false;
    }
  };

  useEffect(() => {
    if (!auth) {
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        try {
          const token = await currentUser.getIdToken();
          setIdToken(token);
          await verifyTokenWithBackend(token, currentUser.email);
        } catch (err: any) {
          console.error('Failed to get user ID token:', err);
          setError(err?.message || 'Failed to authenticate session token.');
          setIdToken(null);
          setIsAuthorized(null);
        }
      } else {
        setIdToken(null);
        setIsAuthorized(null);
        setUnauthorizedEmail(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!isAuthorized) return;
    const interval = setInterval(() => {
      checkSessionAge();
    }, 30_000);
    return () => clearInterval(interval);
  }, [isAuthorized, checkSessionAge]);

  const loginWithGoogle = async () => {
    if (!auth || !googleProvider) {
      setError('Firebase client credentials (VITE_FIREBASE_*) are not configured in your environment.');
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const result = await signInWithPopup(auth, googleProvider);
      const token = await result.user.getIdToken(true);
      try {
        localStorage.setItem(SESSION_VERIFIED_KEY, String(Date.now()));
      } catch {}
      setIsSessionLocked(false);
      setUser(result.user);
      setIdToken(token);
      await verifyTokenWithBackend(token, result.user.email);
    } catch (err: any) {
      console.error('Google sign-in failed:', err);
      setError(err?.message || 'Failed to sign in with Google');
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      if (auth) {
        await signOut(auth);
      }
      try {
        localStorage.removeItem(SESSION_VERIFIED_KEY);
      } catch {}
      setUser(null);
      setIdToken(null);
      setIsAuthorized(null);
      setUnauthorizedEmail(null);
      setIsSessionLocked(false);
      setError(null);
    } catch (err: any) {
      console.error('Sign-out failed:', err);
    }
  };

  const unlockSession = async (passcode: string): Promise<boolean> => {
    const expected = getCurrentIstHHMM();
    if (passcode.trim() !== expected) {
      return false;
    }
    if (user) {
      const freshToken = await user.getIdToken(true);
      setIdToken(freshToken);
    }
    try {
      localStorage.setItem(SESSION_VERIFIED_KEY, String(Date.now()));
    } catch {}
    setIsSessionLocked(false);
    return true;
  };

  const fetchAdminApi = useCallback(async <T = any>(endpoint: string, options: RequestInit = {}): Promise<T> => {
    let token = idToken;
    if (user) {
      token = await user.getIdToken();
      if (token !== idToken) {
        setIdToken(token);
      }
    }

    if (!token) {
      throw new Error('Authentication required: No active admin token.');
    }

    const doFetch = async (bearerToken: string) => {
      const headers = new Headers(options.headers || {});
      headers.set('Authorization', `Bearer ${bearerToken}`);
      headers.set('Content-Type', 'application/json');
      return fetch(endpoint, { ...options, headers });
    };

    let res = await doFetch(token);

    // If token still expired on server, force refresh once and retry
    if ((res.status === 401 || res.status === 500) && user) {
      const cloned = res.clone();
      const errBody = await cloned.json().catch(() => null);
      if (errBody?.error && String(errBody.error).includes('id-token-expired')) {
        const freshToken = await user.getIdToken(true);
        setIdToken(freshToken);
        res = await doFetch(freshToken);
      }
    }

    const contentType = res.headers.get('content-type') || '';
    let data: any = null;

    if (contentType.includes('application/json')) {
      data = await res.json().catch(() => null);
    } else {
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        throw new Error(`Server returned ${res.status}: ${text.slice(0, 150)}`);
      }
      throw new Error(`API endpoint ${endpoint} did not return JSON. If testing locally, ensure the local API dev server is active.`);
    }

    if (!res.ok) {
      const errorMsg = data?.error || `Request failed with status ${res.status}`;
      if (res.status === 403 || data?.isUnauthorized) {
        setIsAuthorized(false);
        setUnauthorizedEmail(data?.email || user?.email || 'Unauthorized Account');
        throw new Error(`Unauthorized Admin Access: ${errorMsg}`);
      }
      throw new Error(errorMsg);
    }

    if (!data) {
      throw new Error('Server returned an empty response.');
    }

    return data as T;
  }, [idToken, user]);

  return (
    <AdminAuthContext.Provider
      value={{
        user,
        idToken,
        loading,
        isAuthorized,
        unauthorizedEmail,
        adminAvatar,
        isSessionLocked,
        error,
        isConfigured: isFirebaseConfigured,
        loginWithGoogle,
        logout,
        unlockSession,
        fetchAdminApi,
        clearError: () => setError(null),
      }}
    >
      {children}
    </AdminAuthContext.Provider>
  );
};

export function useAdminAuth() {
  const context = useContext(AdminAuthContext);
  if (!context) {
    throw new Error('useAdminAuth must be used within an AdminAuthProvider');
  }
  return context;
}
