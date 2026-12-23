import type { IncomingMessage, ServerResponse } from 'http';
import nodemailer from 'nodemailer';
import { initializeApp, cert, getApps, type App } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

export interface VercelRequest extends IncomingMessage {
  query: Record<string, string | string[]>;
  body: any;
  method?: string;
  headers: Record<string, string | undefined>;
}

export interface VercelResponse extends ServerResponse {
  status: (statusCode: number) => VercelResponse;
  json: (data: any) => void;
  setHeader: (name: string, value: string) => this;
}

// In-memory rate limiting map (per serverless container)
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxRequests = 120;

  const entry = rateLimitMap.get(ip);
  if (!entry || now > entry.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + windowMs });
    return true;
  }

  if (entry.count >= maxRequests) {
    return false;
  }

  entry.count++;
  return true;
}

function getQueryParam(req: VercelRequest, key: string, fallback = ''): string {
  const val = req.query[key];
  if (Array.isArray(val)) return val[0] || fallback;
  return val || fallback;
}

function getIstDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Get date string (YYYY-MM-DD) in a specific timezone using Intl.DateTimeFormat
 * Zero-dependency timezone-aware date formatting
 */
function getDateInTimezone(date: Date, timezone: string): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

/**
 * Get current date string in user's timezone (defaults to Asia/Kolkata)
 */
function getTodayDateInTz(timezone = 'Asia/Kolkata'): string {
  return getDateInTimezone(new Date(), timezone);
}

/**
 * Get Monday date key (YYYY-MM-DD) for a given date string in a specific timezone
 * Week starts on Monday (ISO week: Monday=1, Sunday=0/7)
 */
function getMondayKey(dateStr: string, timezone = 'Asia/Kolkata'): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  // Get day of week (0 = Sunday, 1 = Monday, ..., 6 = Saturday)
  const dayOfWeek = date.getUTCDay();
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  date.setUTCDate(date.getUTCDate() + diffToMonday);
  return date.toISOString().split('T')[0];
}

/**
 * Get current week's Monday key in user's timezone
 */
function getCurrentMondayKey(timezone = 'Asia/Kolkata'): string {
  const todayStr = getTodayDateInTz(timezone);
  return getMondayKey(todayStr, timezone);
}

/**
 * Validate and get today's reel count for a user document
 * Checks todayDate against current date in user's timezone
 */
function getValidTodayCount(userDoc: any): number {
  if (!userDoc) return 0;
  const userTz = userDoc.userTimezone || 'Asia/Kolkata';
  const currentTodayDate = getTodayDateInTz(userTz);

  // If userDoc todayDate matches current timezone date, use todayReels
  if (userDoc.todayDate === currentTodayDate) {
    return Number(userDoc.todayReels || 0);
  }
  // Otherwise midnight crossed and today is 0
  return 0;
}

/**
 * Validate and get weekly reel count for a user document
 * Checks weekMondayKey against current week's Monday in user's timezone
 */
function getValidWeeklyCount(userDoc: any): number {
  if (!userDoc) return 0;
  const userTz = userDoc.userTimezone || 'Asia/Kolkata';
  const currentMondayKey = getCurrentMondayKey(userTz);
  const currentTodayDate = getTodayDateInTz(userTz);

  // 1. If stored weekMondayKey explicitly matches current Monday, use stored weeklyReels
  if (userDoc.weekMondayKey === currentMondayKey) {
    return Number(userDoc.weeklyReels || 0);
  }

  // 2. If weekMondayKey is not stored by app, validate using todayDate against current week's Monday
  if (!userDoc.weekMondayKey && typeof userDoc.todayDate === 'string') {
    if (userDoc.todayDate >= currentMondayKey && userDoc.todayDate <= currentTodayDate) {
      return Math.max(Number(userDoc.weeklyReels || 0), getValidTodayCount(userDoc));
    }
    return 0;
  }

  // 3. Fallback: If week boundary crossed, today's count is the weekly count so far
  return getValidTodayCount(userDoc);
}

// Parse various date formats (ISO string, timestamp, Firestore timestamp, etc.)
// into a YYYY-MM-DD IST date string. Returns null if unparseable.
function parseDateToISTDate(dateVal: any): string | null {
  if (!dateVal) return null;
  let d: Date;
  try {
    if (typeof dateVal === 'number') {
      d = new Date(dateVal);
    } else if (dateVal && typeof dateVal.toDate === 'function') {
      d = dateVal.toDate();
    } else {
      d = new Date(String(dateVal));
    }
    if (isNaN(d.getTime())) return null;
  } catch {
    return null;
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

// True if dateVal represents today in IST timezone (flexible format matching)
function isTodayIST(dateVal: any): boolean {
  const parsed = parseDateToISTDate(dateVal);
  return parsed ? parsed === getIstDateString() : false;
}

// Days ago in IST (0 = today). Returns null if unparseable.
function daysAgoIST(dateVal: any): number | null {
  const parsed = parseDateToISTDate(dateVal);
  if (!parsed) return null;
  const today = getIstDateString();
  const [ty, tm, td] = today.split('-').map(Number);
  const [py, pm, pd] = parsed.split('-').map(Number);
  const diffMs = Date.UTC(ty, tm - 1, td) - Date.UTC(py, pm - 1, pd);
  return Math.floor(diffMs / (1000 * 60 * 60 * 24));
}

function isWithinDaysIST(dateVal: any, days: number): boolean {
  const ago = daysAgoIST(dateVal);
  return ago !== null ? ago >= 0 && ago < days : false;
}

function formatTime(val: any): string | null {
  if (!val) return null;
  if (typeof val === 'number') return new Date(val).toISOString();
  if (val.toDate) return val.toDate().toISOString();
  return String(val);
}

const CHARACTER_DRAWABLE_MAP: Record<string, string> = {
  ch_1: '👧',
  ch_2: '👩',
  ch_3: '🧔',
  ch_4: '👦',
  ch_5: '🧑‍🦱',
  ch_6: '🧒',
  ch_7: '🧑‍🦰',
  ch_8: '🥷',
};

function sanitizeAvatar(d: any) {
  const isHttp = (url: any) => typeof url === 'string' && /^https?:\/\//i.test(url.trim());
  let avatarUrl: string | null = null;
  let avatarEmoji: string | null = null;

  const avatarType = String(d.avatarType || '').toUpperCase().trim();
  const rawAvatarUrl = typeof d.avatarUrl === 'string' ? d.avatarUrl.trim() : '';
  const rawGooglePhoto = typeof d.googlePhotoUrl === 'string' ? d.googlePhotoUrl.trim() : '';
  const rawEmoji = typeof d.avatarEmoji === 'string' ? d.avatarEmoji.trim() : '';
  const avatarId = typeof d.avatarId === 'string' ? d.avatarId.trim().toLowerCase() : '';

  // 1. Explicit EMOJI
  if (avatarType === 'EMOJI') {
    avatarUrl = null;
    avatarEmoji = rawEmoji || (rawAvatarUrl && !isHttp(rawAvatarUrl) && !rawAvatarUrl.startsWith('ch_') ? rawAvatarUrl : '🐼');
    return { avatarUrl, avatarEmoji, avatarType, avatarId: d.avatarId || null };
  }

  // 2. Explicit GOOGLE_PHOTO
  if (avatarType === 'GOOGLE_PHOTO') {
    if (isHttp(rawAvatarUrl) && !rawAvatarUrl.includes('/avatars/ch_')) {
      avatarUrl = rawAvatarUrl;
    } else if (isHttp(rawGooglePhoto)) {
      avatarUrl = rawGooglePhoto;
    }
    return { avatarUrl, avatarEmoji: null, avatarType, avatarId: d.avatarId || null };
  }

  // 3. In-app character drawable (ch_1 to ch_24), DEFAULT, or REMOTE_AVATAR
  if (avatarType === 'CHARACTER_DRAWABLE' || avatarType === 'DEFAULT' || avatarType === 'REMOTE_AVATAR') {
    if (rawAvatarUrl.includes('/avatars/ch_')) {
      avatarUrl = rawAvatarUrl.startsWith('http') ? rawAvatarUrl : `https://reelcounter.vercel.app${rawAvatarUrl}`;
    } else {
      const charKey = (rawAvatarUrl.startsWith('ch_') ? rawAvatarUrl : avatarId).toLowerCase();
      const match = charKey.match(/^ch_(\d+)$/);
      if (match) {
        avatarUrl = `https://reelcounter.vercel.app/avatars/ch_${match[1]}.png`;
      }
    }
    return { avatarUrl, avatarEmoji: rawEmoji || null, avatarType, avatarId: d.avatarId || null };
  }

  // 4. Fallback checks if avatarType is unspecified
  if (rawAvatarUrl.includes('/avatars/ch_')) {
    avatarUrl = rawAvatarUrl.startsWith('http') ? rawAvatarUrl : `https://reelcounter.vercel.app${rawAvatarUrl}`;
  } else if (isHttp(rawAvatarUrl)) {
    avatarUrl = rawAvatarUrl;
  } else if (isHttp(rawGooglePhoto)) {
    avatarUrl = rawGooglePhoto;
  } else {
    const charKey = (rawAvatarUrl.startsWith('ch_') ? rawAvatarUrl : avatarId).toLowerCase();
    const match = charKey.match(/^ch_(\d+)$/);
    if (match) {
      avatarUrl = `https://reelcounter.vercel.app/avatars/ch_${match[1]}.png`;
    } else if (rawEmoji) {
      avatarEmoji = rawEmoji;
    } else if (rawAvatarUrl && !rawAvatarUrl.startsWith('ch_')) {
      avatarEmoji = rawAvatarUrl;
    }
  }

  return {
    avatarUrl,
    avatarEmoji,
    avatarType: d.avatarType || null,
    avatarId: d.avatarId || null,
  };
}

function getFirebaseAdmin(): App {
  const apps = getApps();
  if (apps.length > 0 && apps[0]) {
    return apps[0];
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  let privateKey = process.env.FIREBASE_PRIVATE_KEY;

  const missing: string[] = [];
  if (!projectId) missing.push('FIREBASE_PROJECT_ID');
  if (!clientEmail) missing.push('FIREBASE_CLIENT_EMAIL');
  if (!privateKey) missing.push('FIREBASE_PRIVATE_KEY');
  if (!process.env.ADMIN_UID) missing.push('ADMIN_UID');

  if (missing.length > 0) {
    throw new Error(
      `Missing server environment variables: ${missing.join(', ')}. Please add them under Vercel Settings -> Environment Variables.`
    );
  }

  if (privateKey) {
    privateKey = privateKey.trim();
    if (
      (privateKey.startsWith('"') && privateKey.endsWith('"')) ||
      (privateKey.startsWith("'") && privateKey.endsWith("'"))
    ) {
      privateKey = privateKey.slice(1, -1);
    }
    privateKey = privateKey.replace(/\\n/g, '\n');
  }

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

async function logAndNotifyUnauthorizedAttempt(
  adminApp: App,
  decodedToken: DecodedIdToken,
  clientIp: string,
  req: VercelRequest
) {
  const email = decodedToken.email || 'unknown@user';
  const name = decodedToken.name || 'Anonymous User';
  const uid = decodedToken.uid;
  const picture = decodedToken.picture || null;
  const userAgent = (req.headers['user-agent'] as string) || 'unknown';
  const istTimeStr = getIstDateString() + ' ' + new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' });

  // 1. Record permanently in Firestore collection 'admin_security_alerts'
  try {
    const db = getFirestore(adminApp);
    await db.collection('admin_security_alerts').add({
      type: 'UNAUTHORIZED_ADMIN_LOGIN_ATTEMPT',
      email,
      name,
      uid,
      picture,
      ip: clientIp,
      userAgent,
      timestamp: Date.now(),
      timestampIst: istTimeStr,
      status: 'BLOCKED_AND_EJECTED',
    });
  } catch (err) {
    console.error('Failed to save security alert in Firestore:', err);
  }

  // 2. Dispatch external webhook (Discord / Slack / Generic) or Email (Resend)
  try {
    const webhookUrl = process.env.ADMIN_ALERT_WEBHOOK || process.env.DISCORD_WEBHOOK_URL;
    const resendApiKey = process.env.RESEND_API_KEY;
    const alertEmail = process.env.ADMIN_ALERT_EMAIL || 'sainiujvl@gmail.com';

    // Discord / Slack / Generic Webhook
    if (webhookUrl) {
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: `🚨 **ReelCounter Security Alert: Unauthorized Login Blocked**\n• **Email**: ${email}\n• **Name**: ${name}\n• **UID**: ${uid}\n• **IP**: ${clientIp}\n• **Time (IST)**: ${istTimeStr}\n• **Status**: BLOCKED & ACCESS DENIED`,
        }),
      }).catch((e) => console.error('Webhook notification error:', e));
    }

    // Resend Email API
    if (resendApiKey) {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.RESEND_FROM_EMAIL || 'ReelCounter Security <onboarding@resend.dev>',
          to: [alertEmail],
          subject: `🚨 Security Alert: Unauthorized Admin Login Attempt (${email})`,
          html: `
            <div style="font-family: sans-serif; padding: 20px; background: #FFF8EF; border-radius: 16px; border: 1px solid #F0E5DA;">
              <h2 style="color: #E11D48; margin-top: 0;">⚠️ Unauthorized Admin Access Blocked</h2>
              <p style="color: #25334A; font-size: 14px;">An unauthorized account attempted to log into the ReelCounter Admin Dashboard:</p>
              <ul style="background: white; padding: 16px 28px; border-radius: 12px; border: 1px solid #F0E5DA; color: #25334A; font-size: 13px;">
                <li><strong>Email:</strong> ${email}</li>
                <li><strong>Name:</strong> ${name}</li>
                <li><strong>UID:</strong> ${uid}</li>
                <li><strong>Client IP:</strong> ${clientIp}</li>
                <li><strong>IST Time:</strong> ${istTimeStr}</li>
                <li><strong>Status:</strong> BLOCKED & ACCESS DENIED</li>
              </ul>
              <p style="color: #687386; font-size: 12px;">This incident has been logged in your Firestore <code>admin_security_alerts</code> collection.</p>
            </div>
          `,
        }),
      }).catch((e) => console.error('Resend notification error:', e));
    }
  } catch (err) {
    console.error('Failed to dispatch alert notification:', err);
  }
}

function getClientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return (req.headers['x-real-ip'] as string)?.trim() || 'unknown';
}

function setAdminCorsHeaders(req: VercelRequest, res: VercelResponse) {
  const origin = req.headers.origin || '';
  const isAllowedOrigin =
    origin === 'https://reelcounter.vercel.app' ||
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:') ||
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin);

  if (isAllowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://reelcounter.vercel.app');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

async function authenticateAdmin(
  req: VercelRequest,
  res: VercelResponse
): Promise<{ adminApp: App; decodedToken: DecodedIdToken; db: Firestore } | null> {
  const clientIp = getClientIp(req);
  if (!checkRateLimit(clientIp)) {
    res.status(429).json({
      success: false,
      error: 'Rate limit reached. Please wait a moment before making more requests.',
    });
    return null;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      error: 'Unauthorized: Missing Authorization header.',
    });
    return null;
  }

  const token = authHeader.split('Bearer ')[1]?.trim();
  if (!token) {
    res.status(401).json({
      success: false,
      error: 'Unauthorized: Empty bearer token.',
    });
    return null;
  }

  const adminApp = getFirebaseAdmin();
  const auth = getAuth(adminApp);
  const decodedToken = await auth.verifyIdToken(token);

  const configuredAdminUid = process.env.ADMIN_UID;
  if (!configuredAdminUid) {
    res.status(500).json({
      success: false,
      error: 'ADMIN_UID environment variable is not configured on the server.',
    });
    return null;
  }

  if (decodedToken.uid !== configuredAdminUid) {
    await logAndNotifyUnauthorizedAttempt(adminApp, decodedToken, clientIp, req);

    res.status(403).json({
      success: false,
      isUnauthorized: true,
      error: `Forbidden: Logged-in account (${decodedToken.email || decodedToken.uid}) does not have admin permissions.`,
      email: decodedToken.email || null,
      uid: decodedToken.uid,
    });
    return null;
  }

  const db = getFirestore(adminApp);
  return { adminApp, decodedToken, db };
}

async function getUsersCol(db: Firestore): Promise<string> {
  try {
    const snap = await db.collection('users').limit(1).get();
    if (!snap.empty) return 'users';
  } catch {}
  return 'publicProfile';
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // Restricted CORS Headers
  setAdminCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // Determine requested action/route
  const rawRoute = getQueryParam(req, 'route', '') || getQueryParam(req, 'action', '');
  // Also parse from url path if called directly
  const urlParts = (req.url || '').split('?')[0].split('/');
  const lastPart = urlParts[urlParts.length - 1];
  const route = rawRoute || (lastPart && lastPart !== 'admin' && lastPart !== '[route]' ? lastPart : 'overview');

  try {
    const auth = await authenticateAdmin(req, res);
    if (!auth) return;

    const { adminApp, db, decodedToken } = auth;
    const istToday = getIstDateString();
    const usersCol = await getUsersCol(db);

    // Authenticated Diagnostic Test endpoint
    if (route === 'test' || route === 'diagnostics') {
      const pk = process.env.FIREBASE_PRIVATE_KEY || '';
      return res.status(200).json({
        status: 'ok',
        nodeVersion: process.version,
        hasAdminUid: Boolean(process.env.ADMIN_UID),
        hasProjectId: Boolean(process.env.FIREBASE_PROJECT_ID),
        hasClientEmail: Boolean(process.env.FIREBASE_CLIENT_EMAIL),
        hasPrivateKey: Boolean(pk),
        privateKeyHeaderValid: pk.replace(/\\n/g, '\n').includes('-----BEGIN PRIVATE KEY-----'),
      });
    }

    // ==========================================
    // 0. VERIFY (Admin Authorization Check)
    // ==========================================
    if (route === 'verify') {
      let avatar: any = null;
      try {
        const userDoc = await db.collection(usersCol).doc(decodedToken.uid).get();
        if (userDoc.exists) {
          const d = userDoc.data() || {};
          avatar = {
            ...sanitizeAvatar(d),
            displayName: d.displayName || decodedToken.name || null,
          };
        }
      } catch {}

      return res.status(200).json({
        success: true,
        isAdmin: true,
        uid: decodedToken.uid,
        email: decodedToken.email || null,
        name: decodedToken.name || null,
        avatar,
      });
    }

    // ==========================================
    // 1. OVERVIEW
    // ==========================================
    if (route === 'overview') {
      const [
        usersCountRes,
        totalBattlesRes,
        activeBattlesRes,
        totalDeletionRes,
        pendingDeletionRes,
        topProfilesSnap,
        allProfilesSnap
      ] = await Promise.all([
        db.collection(usersCol).count().get().catch(() => null),
        db.collection('battles').count().get().catch(() => null),
        db.collection('battles').where('status', '==', 'ACTIVE').count().get().catch(() => null),
        db.collection('account_deletion_requests').count().get().catch(() => null),
        db.collection('account_deletion_requests').where('status', '==', 'Pending').count().get().catch(() => null),
        db.collection(usersCol).orderBy('totalReels', 'desc').limit(500).get().catch(() => null),
        db.collection(usersCol).limit(1000).get().catch(() => null),
      ]);

      const usersCount = usersCountRes ? usersCountRes.data().count : 0;

      // Compute active today / today reels from all profiles (flexible date parsing)
      // so mismatched date formats between Android app and server never hide today's stats.
      let activeUsersToday = 0;
      let sampleTodayReels = 0;
      if (allProfilesSnap && !allProfilesSnap.empty) {
        allProfilesSnap.forEach((doc: any) => {
          const d = doc.data();
          if (isTodayIST(d.todayDate) && Number(d.todayReels) > 0) {
            activeUsersToday++;
            sampleTodayReels += Number(d.todayReels) || 0;
          }
        });
      }

      const totalBattles = totalBattlesRes ? totalBattlesRes.data().count : 0;
      const activeBattles = activeBattlesRes ? activeBattlesRes.data().count : 0;
      const totalDeletionRequests = totalDeletionRes ? totalDeletionRes.data().count : 0;
      const pendingDeletionRequests = pendingDeletionRes ? pendingDeletionRes.data().count : 0;

      let sampleTotalReels = 0;
      let instagramTotal = 0;
      let youtubeTotal = 0;
      let facebookTotal = 0;
      let snapchatTotal = 0;

      if (topProfilesSnap && !topProfilesSnap.empty) {
        topProfilesSnap.forEach((doc: any) => {
          const d = doc.data();
          sampleTotalReels += Number(d.totalReels) || 0;
          instagramTotal += Number(d.instagramTotal) || 0;
          youtubeTotal += Number(d.youtubeTotal) || 0;
          facebookTotal += Number(d.facebookTotal) || 0;
          snapchatTotal += Number(d.snapchatTotal) || 0;
        });
      }

      return res.status(200).json({
        success: true,
        timestamp: new Date().toISOString(),
        istDate: istToday,
        overview: {
          totalUsers: usersCount,
          activeUsersToday,
          totalBattles,
          activeBattles,
          completedBattles: Math.max(0, totalBattles - activeBattles),
          totalDeletionRequests,
          pendingDeletionRequests,
          sampleTotalReels,
          sampleTodayReels,
          platforms: {
            instagram: instagramTotal,
            youtube: youtubeTotal,
            facebook: facebookTotal,
            snapchat: snapchatTotal,
          },
        },
      });
    }

    // ==========================================
    // 2. USERS DIRECTORY
    // ==========================================
    if (route === 'users') {
      const rawLimit = parseInt(getQueryParam(req, 'limit', '25'), 10);
      const limit = Math.min(Math.max(isNaN(rawLimit) ? 25 : rawLimit, 1), 50);
      const page = Math.max(parseInt(getQueryParam(req, 'page', '1'), 10) || 1, 1);
      const search = getQueryParam(req, 'search', '').trim().toLowerCase();
      const rawSortBy = getQueryParam(req, 'sortBy', 'totalReels');
      const ALLOWED_SORT_FIELDS = [
        'totalReels',
        'todayReels',
        'weeklyReels',
        'createdAt',
        'updatedAt',
        'instagramTotal',
        'youtubeTotal',
        'facebookTotal',
        'snapchatTotal',
      ];
      const sortBy = ALLOWED_SORT_FIELDS.includes(rawSortBy) ? rawSortBy : 'totalReels';
      const order = getQueryParam(req, 'order', 'desc') === 'asc' ? 'asc' : 'desc';
      const filter = getQueryParam(req, 'filter', 'all').trim().toLowerCase();

      const toTimestampMs = (val: any): number => {
        if (!val) return 0;
        if (typeof val === 'number') return val;
        if (typeof val?.toMillis === 'function') return val.toMillis();
        const parsed = Date.parse(String(val));
        return isNaN(parsed) ? 0 : parsed;
      };

      const [snap, authUsersRes] = await Promise.all([
        db.collection(usersCol).limit(500).get(),
        getAuth(adminApp).listUsers(1000).catch(() => ({ users: [] as any[] })),
      ]);

      const authEmailByUid = new Map<string, string>();
      const authCreatedByUid = new Map<string, number>();
      for (const au of authUsersRes.users) {
        if (au.email) authEmailByUid.set(au.uid, au.email);
        if (au.metadata?.creationTime) {
          const ms = Date.parse(au.metadata.creationTime);
          if (!isNaN(ms)) authCreatedByUid.set(au.uid, ms);
        }
      }

      const allUsers: any[] = [];

      snap.forEach((doc) => {
        const d = doc.data();
        const resolvedEmail = d.email || authEmailByUid.get(d.uid || doc.id) || null;
        const username = String(d.username || d.searchKey || '').toLowerCase();
        const displayName = String(d.displayName || '').toLowerCase();
        const email = String(resolvedEmail || '').toLowerCase();
        const uid = String(d.uid || doc.id).toLowerCase();

        if (search && !username.includes(search) && !displayName.includes(search) && !email.includes(search) && !uid.includes(search)) {
          return;
        }

        const isAnonymous = Boolean(d.isAnonymous ?? (!d.googlePhotoUrl && !resolvedEmail));
        const validTodayReels = getValidTodayCount(d);
        const validWeeklyReels = getValidWeeklyCount(d);
        const hiddenFromLeaderboard = Boolean(d.hiddenFromLeaderboard);
        const isBanned = Boolean(d.isBanned);

        const createdMs =
          toTimestampMs(d.createdAt) ||
          authCreatedByUid.get(d.uid || doc.id) ||
          (doc.createTime ? doc.createTime.toMillis() : 0) ||
          toTimestampMs(d.updatedAt);
        const updatedMs = toTimestampMs(d.updatedAt) || createdMs;

        if (filter === 'google' && isAnonymous) return;
        if (filter === 'anon' && !isAnonymous) return;
        if (filter === 'active_today' && validTodayReels <= 0) return;
        if (filter === 'inactive_week' && updatedMs && Date.now() - updatedMs < 7 * 24 * 60 * 60 * 1000) return;
        if (filter === 'inactive_all' && (Number(d.totalReels) || 0) > 0) return;
        if (filter === 'banned' && !isBanned) return;
        if (filter === 'hidden' && !hiddenFromLeaderboard) return;
        if (filter === 'has_email' && !resolvedEmail) return;

        const avatarInfo = sanitizeAvatar(d);
        allUsers.push({
          id: doc.id,
          uid: d.uid || doc.id,
          username: d.username || d.searchKey || doc.id.slice(0, 8),
          displayName: d.displayName || d.username || 'User',
          email: resolvedEmail,
          avatarId: avatarInfo.avatarId,
          avatarType: avatarInfo.avatarType,
          avatarEmoji: avatarInfo.avatarEmoji,
          avatarUrl: avatarInfo.avatarUrl,
          totalReels: Number(d.totalReels) || 0,
          todayReels: validTodayReels,
          weeklyReels: validWeeklyReels,
          todayDate: d.todayDate || null,
          instagramTotal: Number(d.instagramTotal) || 0,
          youtubeTotal: Number(d.youtubeTotal) || 0,
          facebookTotal: Number(d.facebookTotal) || 0,
          snapchatTotal: Number(d.snapchatTotal) || 0,
          isAnonymous,
          hiddenFromLeaderboard,
          isBanned,
          isFrozen: Boolean(d.isFrozen && (!d.frozenUntil || Number(d.frozenUntil) > Date.now())),
          frozenUntil: d.frozenUntil ? Number(d.frozenUntil) : null,
          createdAt: formatTime(d.createdAt || d.updatedAt) || (createdMs ? new Date(createdMs).toISOString() : null),
          updatedAt: formatTime(d.updatedAt) || (updatedMs ? new Date(updatedMs).toISOString() : null),
          _createdMs: createdMs,
          _updatedMs: updatedMs,
        });
      });

      allUsers.sort((a, b) => {
        let aVal = 0;
        let bVal = 0;
        if (sortBy === 'createdAt') {
          aVal = a._createdMs;
          bVal = b._createdMs;
        } else if (sortBy === 'updatedAt') {
          aVal = a._updatedMs;
          bVal = b._updatedMs;
        } else {
          aVal = Number(a[sortBy]) || 0;
          bVal = Number(b[sortBy]) || 0;
        }
        return order === 'asc' ? aVal - bVal : bVal - aVal;
      });

      const startIndex = (page - 1) * limit;
      const pagedUsers = allUsers.slice(startIndex, startIndex + limit).map(({ _createdMs, _updatedMs, ...rest }) => rest);

      return res.status(200).json({
        success: true,
        users: pagedUsers,
        total: allUsers.length,
        page,
        limit,
        hasMore: startIndex + pagedUsers.length < allUsers.length,
      });
    }

    // ==========================================
    // 2.1 USER EMAILS ROSTER
    // ==========================================
    if (route === 'emails') {
      const [snap, authUsersRes] = await Promise.all([
        db.collection(usersCol).limit(500).get(),
        getAuth(adminApp).listUsers(1000),
      ]);

      const firestoreByUid = new Map<string, any>();
      snap.forEach((doc) => {
        const d = doc.data();
        firestoreByUid.set(d.uid || doc.id, d);
      });

      const contacts: any[] = [];
      const seenEmails = new Set<string>();

      for (const au of authUsersRes.users) {
        const email = typeof au.email === 'string' ? au.email.trim() : '';
        if (!email || seenEmails.has(email.toLowerCase())) continue;
        seenEmails.add(email.toLowerCase());

        const d = firestoreByUid.get(au.uid) || {};
        const avatarInfo = sanitizeAvatar({
          ...d,
          googlePhotoUrl: d.googlePhotoUrl || au.photoURL || null,
        });

        contacts.push({
          uid: au.uid,
          displayName: d.displayName || au.displayName || d.username || 'User',
          username: d.username || d.searchKey || au.uid.slice(0, 8),
          email,
          avatarId: avatarInfo.avatarId,
          avatarType: avatarInfo.avatarType,
          avatarEmoji: avatarInfo.avatarEmoji,
          avatarUrl: avatarInfo.avatarUrl,
          totalReels: Number(d.totalReels) || 0,
          todayReels: getValidTodayCount(d),
          isAnonymous: false,
          hasFcmToken: Boolean(d.fcmToken),
          updatedAt: formatTime(d.updatedAt || d.createdAt || au.metadata?.lastSignInTime),
        });
      }

      // Also include any Firestore doc that has an email not in Auth list
      snap.forEach((doc) => {
        const d = doc.data();
        const email = typeof d.email === 'string' ? d.email.trim() : '';
        if (!email || seenEmails.has(email.toLowerCase())) return;
        seenEmails.add(email.toLowerCase());

        const avatarInfo = sanitizeAvatar(d);
        contacts.push({
          uid: d.uid || doc.id,
          displayName: d.displayName || d.username || 'User',
          username: d.username || d.searchKey || doc.id.slice(0, 8),
          email,
          avatarId: avatarInfo.avatarId,
          avatarType: avatarInfo.avatarType,
          avatarEmoji: avatarInfo.avatarEmoji,
          avatarUrl: avatarInfo.avatarUrl,
          totalReels: Number(d.totalReels) || 0,
          todayReels: getValidTodayCount(d),
          isAnonymous: Boolean(d.isAnonymous ?? !d.googlePhotoUrl),
          hasFcmToken: Boolean(d.fcmToken),
          updatedAt: formatTime(d.updatedAt || d.createdAt),
        });
      });

      contacts.sort((a, b) => b.totalReels - a.totalReels);

      return res.status(200).json({
        success: true,
        total: contacts.length,
        contacts,
      });
    }

    // ==========================================
    // 2.2 BROADCAST EMAIL / IN-APP NOTIFICATION
    // ==========================================
    if (route === 'broadcast') {
      const body = req.body || {};
      const mode = String(body.mode || 'email').toLowerCase(); // 'email' | 'notification' | 'both'
      const subject = String(body.subject || '').trim();
      const message = String(body.message || '').trim();
      const recipients: Array<{ uid?: string; email?: string; displayName?: string }> = Array.isArray(body.recipients)
        ? body.recipients
        : [];

      if (!subject || !message) {
        return res.status(400).json({ success: false, error: 'Subject and message are required.' });
      }
      if (recipients.length === 0) {
        return res.status(400).json({ success: false, error: 'Select at least one user recipient.' });
      }

      let notificationSaved = 0;
      let emailsSent = 0;
      let emailsFailed = 0;
      const emailErrors: string[] = [];

      // 1. Save in-app notification in Firestore
      if (mode === 'notification' || mode === 'both') {
        const batch = db.batch();
        const now = Date.now();
        const broadcastRef = db.collection('admin_notifications').doc();
        batch.set(broadcastRef, {
          title: subject,
          message,
          recipientCount: recipients.length,
          recipientUids: recipients.map((r) => r.uid).filter(Boolean),
          sentBy: decodedToken.email || decodedToken.uid,
          createdAt: now,
          createdAtIso: new Date(now).toISOString(),
        });

        for (const r of recipients.slice(0, 400)) {
          if (r.uid) {
            const userNotifRef = db.collection(usersCol).doc(r.uid).collection('notifications').doc();
            batch.set(userNotifRef, {
              title: subject,
              message,
              read: false,
              type: 'ADMIN_BROADCAST',
              createdAt: now,
            });
            notificationSaved++;
          }
        }
        await batch.commit();
      }

      // 2. Send Email via Gmail SMTP (preferred, no domain needed) or Resend API fallback
      if (mode === 'email' || mode === 'both') {
        const gmailUser = process.env.GMAIL_USER?.trim();
        const gmailAppPass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '').trim();
        const resendApiKey = process.env.RESEND_API_KEY;

        const emailList = Array.from(
          new Set(
            recipients
              .map((r) => (typeof r.email === 'string' ? r.email.trim() : ''))
              .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
          )
        );

        if ((!gmailUser || !gmailAppPass) && !resendApiKey) {
          return res.status(400).json({
            success: false,
            error: 'Configure GMAIL_USER and GMAIL_APP_PASSWORD (recommended) or RESEND_API_KEY in Vercel Environment Variables.',
          });
        }

        const escapedHtml = message
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/\n/g, '<br />');

        const htmlBody = `
          <div style="font-family: sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; background: #FFF8EF; border-radius: 16px; border: 1px solid #F0E5DA;">
            <h2 style="color: #25334A; margin-top: 0;">${subject.replace(/</g, '&lt;')}</h2>
            <div style="background: #FFFFFF; padding: 18px; border-radius: 12px; border: 1px solid #F0E5DA; color: #25334A; font-size: 14px; line-height: 1.6;">
              ${escapedHtml}
            </div>
            <p style="color: #687386; font-size: 11px; margin-top: 16px;">Sent from ReelCounter &bull; Mindful Scroll</p>
          </div>
        `;

        if (gmailUser && gmailAppPass) {
          const transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
              user: gmailUser,
              pass: gmailAppPass,
            },
          });

          for (const toEmail of emailList) {
            try {
              await transporter.sendMail({
                from: `ReelCounter <${gmailUser}>`,
                to: toEmail,
                subject,
                text: message,
                html: htmlBody,
              });
              emailsSent++;
            } catch (e: any) {
              emailsFailed++;
              if (emailErrors.length < 3) {
                emailErrors.push(`${toEmail}: ${e?.message || 'SMTP send failed'}`);
              }
            }
          }
        } else if (resendApiKey) {
          const fromEmail = process.env.RESEND_FROM_EMAIL || 'ReelCounter <onboarding@resend.dev>';
          for (const toEmail of emailList) {
            try {
              const rRes = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${resendApiKey}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  from: fromEmail,
                  to: [toEmail],
                  subject,
                  html: htmlBody,
                }),
              });

              if (rRes.ok) {
                emailsSent++;
              } else {
                const errJson = await rRes.json().catch(() => ({}));
                emailsFailed++;
                if (emailErrors.length < 3) {
                  emailErrors.push(`${toEmail}: ${errJson?.message || rRes.status}`);
                }
              }
            } catch (e: any) {
              emailsFailed++;
              if (emailErrors.length < 3) {
                emailErrors.push(`${toEmail}: ${e?.message || 'Network error'}`);
              }
            }
          }
        }
      }

      return res.status(200).json({
        success: true,
        mode,
        emailsSent,
        emailsFailed,
        notificationSaved,
        emailErrors,
      });
    }

    // ==========================================
    // 3. USER DETAILS
    // ==========================================
    if (route === 'user-details') {
      const uid = getQueryParam(req, 'uid', '').trim();
      if (!uid) return res.status(400).json({ success: false, error: 'Missing uid parameter' });

      let profileDoc = await db.collection(usersCol).doc(uid).get();
      if (!profileDoc.exists) {
        profileDoc = await db.collection('publicProfile').doc(uid).get();
      }
      if (!profileDoc.exists) {
        return res.status(404).json({ success: false, error: 'User not found' });
      }

      const d = profileDoc.data() || {};
      const dailyStats: any[] = [];
      try {
        const dailySnap = await profileDoc.ref.collection('dailyStats').orderBy('date', 'desc').limit(30).get();
        dailySnap.forEach((doc) => {
          const s = doc.data();
          dailyStats.push({
            id: doc.id,
            date: s.date || doc.id,
            reelsCount: Number(s.reelsCount || s.totalReels || 0),
            instagram: Number(s.instagram || 0),
            youtube: Number(s.youtube || 0),
            facebook: Number(s.facebook || 0),
            snapchat: Number(s.snapchat || 0),
            updatedAt: formatTime(s.updatedAt),
          });
        });
      } catch {}

      const recentBattles: any[] = [];
      try {
        const battlesSnap = await db.collection('battles').where('participantIds', 'array-contains', uid).limit(10).get();
        battlesSnap.forEach((doc) => {
          const b = doc.data();
          const pList = Object.values(b.participants || {}) as any[];
          recentBattles.push({
            id: doc.id,
            challengerName: pList[0]?.displayName || 'Player 1',
            opponentName: pList[1]?.displayName || 'Player 2',
            targetReels: b.targetLimitReels || b.targetReels || 0,
            challengerReels: pList[0]?.reelsScrolled || 0,
            opponentReels: pList[1]?.reelsScrolled || 0,
            status: b.status || 'COMPLETED',
            createdAt: formatTime(b.createdAt),
          });
        });
      } catch {}

      let yearlyRecapCampaignId = 'wrapped_2026';
      let yearlyRecapAccess: { campaignId: string; forceEnabled: boolean | null; forceDisabled: boolean | null } | null = null;
      try {
        const recapCfg = await db.collection('appConfig').doc('yearlyRecap').get();
        if (recapCfg.exists && typeof recapCfg.data()?.campaignId === 'string' && recapCfg.data()?.campaignId.trim()) {
          yearlyRecapCampaignId = recapCfg.data()!.campaignId.trim();
        }
        const accessDoc = await profileDoc.ref.collection('yearlyRecapAccess').doc(yearlyRecapCampaignId).get();
        if (accessDoc.exists) {
          const ad = accessDoc.data() || {};
          yearlyRecapAccess = {
            campaignId: yearlyRecapCampaignId,
            forceEnabled: ad.forceEnabled ?? null,
            forceDisabled: ad.forceDisabled ?? null,
          };
        }
      } catch {}

      const avatarInfo = sanitizeAvatar(d);
      return res.status(200).json({
        success: true,
        user: {
          id: profileDoc.id,
          uid: d.uid || profileDoc.id,
          username: d.username || d.searchKey || profileDoc.id.slice(0, 8),
          displayName: d.displayName || d.username || 'User',
          email: d.email || null,
          avatarId: avatarInfo.avatarId,
          avatarType: avatarInfo.avatarType,
          avatarEmoji: avatarInfo.avatarEmoji,
          avatarUrl: avatarInfo.avatarUrl,
          totalReels: Number(d.totalReels) || 0,
          todayReels: Number(d.todayReels) || 0,
          weeklyReels: Number(d.weeklyReels) || 0,
          todayDate: d.todayDate || null,
          instagramTotal: Number(d.instagramTotal) || 0,
          youtubeTotal: Number(d.youtubeTotal) || 0,
          facebookTotal: Number(d.facebookTotal) || 0,
          snapchatTotal: Number(d.snapchatTotal) || 0,
          isAnonymous: d.isAnonymous ?? !d.googlePhotoUrl,
          hiddenFromLeaderboard: Boolean(d.hiddenFromLeaderboard),
          isBanned: Boolean(d.isBanned),
          isDeleted: Boolean(d.isDeleted),
          isFrozen: Boolean(d.isFrozen && (!d.frozenUntil || Number(d.frozenUntil) > Date.now())),
          frozenUntil: d.frozenUntil ? Number(d.frozenUntil) : null,
          yearlyRecapCampaignId,
          yearlyRecapAccess,
          createdAt: formatTime(d.createdAt || d.updatedAt),
          updatedAt: formatTime(d.updatedAt),
          dailyStats,
          recentBattles,
        },
      });
    }

    // ==========================================
    // 4. LEADERBOARD
    // ==========================================
    if (route === 'leaderboard') {
      const timeframe = getQueryParam(req, 'timeframe', 'all');
      const limit = Math.min(Math.max(parseInt(getQueryParam(req, 'limit', '50'), 10) || 50, 5), 100);

      let orderField = 'totalReels';
      if (timeframe === 'today') orderField = 'todayReels';
      else if (timeframe === 'weekly') orderField = 'weeklyReels';

      const snap = await db.collection(usersCol).orderBy(orderField, 'desc').limit(limit + 50).get();
      const candidates: any[] = [];

      snap.forEach((doc) => {
        const d = doc.data();

        // Respect admin moderation: skip hidden, banned, or purged accounts
        if (d.hiddenFromLeaderboard || d.isBanned || d.isDeleted) return;

        // Calculate validated counts based on timeframe
        let reelsCount = 0;
        if (timeframe === 'today') {
          reelsCount = getValidTodayCount(d);
        } else if (timeframe === 'weekly') {
          reelsCount = getValidWeeklyCount(d);
        } else {
          reelsCount = Number(d.totalReels) || 0;
        }

        if (reelsCount <= 0) return;

        const ig = Number(d.instagramTotal) || 0;
        const yt = Number(d.youtubeTotal) || 0;
        const fb = Number(d.facebookTotal) || 0;
        const sc = Number(d.snapchatTotal) || 0;

        let primaryPlatform = 'Instagram';
        let maxCount = ig;
        if (yt > maxCount) { primaryPlatform = 'YouTube'; maxCount = yt; }
        if (fb > maxCount) { primaryPlatform = 'Facebook'; maxCount = fb; }
        if (sc > maxCount) { primaryPlatform = 'Snapchat'; }

        const avatarInfo = sanitizeAvatar(d);
        candidates.push({
          id: doc.id,
          uid: d.uid || doc.id,
          username: d.username || d.searchKey || doc.id.slice(0, 8),
          displayName: d.displayName || d.username || 'User',
          avatarId: avatarInfo.avatarId,
          avatarType: avatarInfo.avatarType,
          avatarEmoji: avatarInfo.avatarEmoji,
          avatarUrl: avatarInfo.avatarUrl,
          reels: reelsCount,
          totalReels: Number(d.totalReels) || 0,
          todayReels: Number(d.todayReels) || 0,
          weeklyReels: Number(d.weeklyReels) || 0,
          primaryPlatform,
          isAnonymous: d.isAnonymous ?? !d.googlePhotoUrl,
          hiddenFromLeaderboard: Boolean(d.hiddenFromLeaderboard),
          isBanned: Boolean(d.isBanned),
        });
      });

      const leaderboard = candidates
        .sort((a, b) => b.reels - a.reels)
        .slice(0, limit)
        .map((item, idx) => ({ rank: idx + 1, ...item }));

      return res.status(200).json({ success: true, timeframe, limit, leaderboard });
    }

    // ==========================================
    // 4.1 MODERATE USER (Anti-Cheat & Bans)
    // ==========================================
    if (route === 'moderate-user') {
      const body = req.body || {};
      const uid = (body.uid || getQueryParam(req, 'uid', '')).trim();
      const action = body.action || getQueryParam(req, 'action', '');

      if (!uid) return res.status(400).json({ success: false, error: 'Missing user UID' });

      let userRef = db.collection(usersCol).doc(uid);
      let userDoc = await userRef.get();
      if (!userDoc.exists) {
        userRef = db.collection('publicProfile').doc(uid);
        userDoc = await userRef.get();
      }
      if (!userDoc.exists) {
        return res.status(404).json({ success: false, error: 'User profile not found' });
      }

      const updates: Record<string, any> = { updatedAt: Date.now() };
      if (action === 'hide_leaderboard') {
        updates.hiddenFromLeaderboard = true;
      } else if (action === 'unhide_leaderboard') {
        updates.hiddenFromLeaderboard = false;
      } else if (action === 'ban') {
        updates.isBanned = true;
        updates.hiddenFromLeaderboard = true;
      } else if (action === 'unban') {
        updates.isBanned = false;
        updates.hiddenFromLeaderboard = false;
      } else if (action === 'freeze') {
        const days = Math.max(0, parseInt(String(body.days ?? getQueryParam(req, 'days', '7')), 10) || 0);
        const now = Date.now();
        updates.isFrozen = true;
        updates.frozenAt = now;
        updates.frozenUntil = days > 0 ? now + days * 24 * 60 * 60 * 1000 : null;
      } else if (action === 'unfreeze') {
        updates.isFrozen = false;
        updates.frozenUntil = null;
      } else if (action === 'delete_account') {
        // 1. Delete Firebase Auth account if it exists
        try {
          await getAuth(adminApp).deleteUser(uid);
        } catch (authErr: any) {
          if (authErr?.code !== 'auth/user-not-found') {
            console.error('Error deleting Firebase Auth user:', authErr);
          }
        }

        // 2. Delete dailyStats subcollection docs in a batch
        try {
          const dailySnap = await userRef.collection('dailyStats').limit(500).get();
          if (!dailySnap.empty) {
            const batch = db.batch();
            dailySnap.docs.forEach((dsDoc) => batch.delete(dsDoc.ref));
            await batch.commit();
          }
        } catch (subErr) {
          console.error('Error deleting dailyStats subcollection:', subErr);
        }

        // 3. Purge user profile & zero out metrics
        Object.assign(updates, {
          displayName: '[Deleted User]',
          username: `deleted_${uid.slice(0, 6)}`,
          email: null,
          googlePhotoUrl: null,
          avatarUrl: null,
          avatarEmoji: null,
          hiddenFromLeaderboard: true,
          isDeleted: true,
          isBanned: true,
          isFrozen: true,
          totalReels: 0,
          todayReels: 0,
          weeklyReels: 0,
          instagramTotal: 0,
          youtubeTotal: 0,
          facebookTotal: 0,
          snapchatTotal: 0,
          purgedAt: Date.now(),
        });
      } else if (action === 'recap_force_enable' || action === 'recap_force_disable' || action === 'recap_reset') {
        let campaignId = typeof body.campaignId === 'string' ? body.campaignId.trim() : '';
        if (!campaignId) {
          const recapCfg = await db.collection('appConfig').doc('yearlyRecap').get();
          campaignId = (recapCfg.exists && recapCfg.data()?.campaignId) || 'wrapped_2026';
        }
        const accessRef = userRef.collection('yearlyRecapAccess').doc(campaignId);
        if (action === 'recap_reset') {
          await accessRef.delete();
          return res.status(200).json({ success: true, uid, action, campaignId, yearlyRecapAccess: null });
        }
        const accessPayload = {
          campaignId,
          forceEnabled: action === 'recap_force_enable' ? true : null,
          forceDisabled: action === 'recap_force_disable' ? true : null,
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: decodedToken.uid,
        };
        await accessRef.set(accessPayload);
        return res.status(200).json({
          success: true,
          uid,
          action,
          campaignId,
          yearlyRecapAccess: {
            campaignId,
            forceEnabled: accessPayload.forceEnabled,
            forceDisabled: accessPayload.forceDisabled,
          },
        });
      } else {
        return res.status(400).json({ success: false, error: `Invalid moderation action: ${action}` });
      }

      await userRef.update(updates);
      return res.status(200).json({ success: true, uid, action, updates });
    }

    // ==========================================
    // 4.2 PLAY STORE DELETION REQUESTS
    // ==========================================
    if (route === 'deletion-requests') {
      const snap = await db.collection('account_deletion_requests').orderBy('createdAt', 'desc').limit(50).get();
      const requests: any[] = [];
      snap.forEach((doc) => {
        const d = doc.data();
        requests.push({
          id: doc.id,
          email: d.email || '',
          status: d.status || 'Pending',
          verified: Boolean(d.verified),
          reason: d.reason || 'Requested by user',
          createdAt: formatTime(d.createdAt),
          processedAt: formatTime(d.processedAt),
          processedByAdmin: d.processedByAdmin || null,
        });
      });
      return res.status(200).json({ success: true, requests });
    }

    // ==========================================
    // 4.3 PROCESS DELETION REQUEST (Approve/Purge or Reject)
    // ==========================================
    if (route === 'process-deletion') {
      const body = req.body || {};
      const requestId = (body.requestId || getQueryParam(req, 'requestId', '')).trim();
      const action = body.action || getQueryParam(req, 'action', '');

      if (!requestId) return res.status(400).json({ success: false, error: 'Missing requestId' });

      const reqRef = db.collection('account_deletion_requests').doc(requestId);
      const reqDoc = await reqRef.get();
      if (!reqDoc.exists) {
        return res.status(404).json({ success: false, error: 'Deletion request not found' });
      }

      const reqData = reqDoc.data() || {};
      const newStatus = action === 'approve' ? 'Completed' : 'Rejected';
      await reqRef.update({
        status: newStatus,
        processedAt: new Date().toISOString(),
        processedByAdmin: decodedToken.email || decodedToken.uid,
      });

      // If approved, wipe user metrics, subcollections, PII, and Firebase Auth account
      if (action === 'approve' && (reqData.email || reqData.googleEmail)) {
        const emailsToCheck = Array.from(
          new Set(
            [reqData.email, reqData.googleEmail]
              .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
              .map((e) => e.trim().toLowerCase())
          )
        );

        const fbAuth = getAuth(adminApp);

        for (const targetEmail of emailsToCheck) {
          let matchedUid: string | null = null;

          // 1. Lookup Firebase Auth user by email (case-insensitive) & delete Auth account
          try {
            const authUser = await fbAuth.getUserByEmail(targetEmail);
            matchedUid = authUser.uid;
            await fbAuth.deleteUser(authUser.uid);
          } catch (authErr: any) {
            if (authErr?.code !== 'auth/user-not-found') {
              console.error('Error deleting Firebase Auth user:', authErr);
            }
          }

          // 2. Find Firestore profile by UID or email (exact + fallback scan if mixed-case)
          try {
            let userDocRef = matchedUid ? db.collection(usersCol).doc(matchedUid) : null;
            let userDocSnap = userDocRef ? await userDocRef.get() : null;

            if (!userDocSnap || !userDocSnap.exists) {
              const byEmailSnap = await db.collection(usersCol).where('email', '==', targetEmail).limit(1).get();
              if (!byEmailSnap.empty) {
                userDocSnap = byEmailSnap.docs[0];
                userDocRef = userDocSnap.ref;
              }
            }

            if (userDocRef && userDocSnap?.exists) {
              // Delete dailyStats subcollection documents in a batch
              try {
                const dailySnap = await userDocRef.collection('dailyStats').limit(500).get();
                if (!dailySnap.empty) {
                  const batch = db.batch();
                  dailySnap.docs.forEach((dsDoc) => batch.delete(dsDoc.ref));
                  await batch.commit();
                }
              } catch (subErr) {
                console.error('Error deleting dailyStats subcollection:', subErr);
              }

              // Purge PII and zero out metrics
              await userDocRef.update({
                displayName: '[Purged User]',
                username: `deleted_${userDocRef.id.slice(0, 6)}`,
                email: null,
                googlePhotoUrl: null,
                avatarUrl: null,
                avatarEmoji: null,
                hiddenFromLeaderboard: true,
                isDeleted: true,
                isBanned: true,
                totalReels: 0,
                todayReels: 0,
                weeklyReels: 0,
                instagramTotal: 0,
                youtubeTotal: 0,
                facebookTotal: 0,
                snapchatTotal: 0,
                purgedAt: Date.now(),
              });
            }
          } catch (delErr) {
            console.error('Error wiping user data in Firestore:', delErr);
          }
        }
      }

      return res.status(200).json({ success: true, requestId, status: newStatus });
    }

    // ==========================================
    // 5. REEL ANALYTICS
    // ==========================================
    if (route === 'reels') {
      const snap = await db.collection(usersCol).orderBy('totalReels', 'desc').limit(500).get();
      let totalReels = 0, todayReels = 0, weeklyReels = 0;
      let ig = 0, yt = 0, fb = 0, sc = 0, activeToday = 0;

      snap.forEach((doc) => {
        const d = doc.data();
        const tr = Number(d.totalReels) || 0;
        const td = Number(d.todayReels) || 0;
        totalReels += tr;
        weeklyReels += Number(d.weeklyReels) || 0;
        ig += Number(d.instagramTotal) || 0;
        yt += Number(d.youtubeTotal) || 0;
        fb += Number(d.facebookTotal) || 0;
        sc += Number(d.snapchatTotal) || 0;

        // Use timezone-aware validation for today's stats
        const validToday = getValidTodayCount(d);
        if (validToday > 0) {
          todayReels += validToday;
          activeToday++;
        }

        // Weekly: use validated weekly count per user
        const validWeekly = getValidWeeklyCount(d);
        weeklyReels += validWeekly;
      });

      const sampled = snap.size || 1;
      return res.status(200).json({
        success: true,
        istDate: istToday,
        reelsAnalytics: {
          totalReels,
          todayReels,
          weeklyReels,
          avgReelsPerUser: Math.round(totalReels / sampled),
          avgTodayReelsPerActive: activeToday > 0 ? Math.round(todayReels / activeToday) : 0,
          activeUsersToday: activeToday,
          profilesSampled: sampled,
          platformBreakdown: { instagram: ig, youtube: yt, facebook: fb, snapchat: sc },
        },
      });
    }

    // ==========================================
    // 6. PLATFORM STATS
    // ==========================================
    if (route === 'platform-stats') {
      const snap = await db.collection(usersCol).orderBy('totalReels', 'desc').limit(500).get();
      let ig = 0, yt = 0, fb = 0, sc = 0;
      let igu = 0, ytu = 0, fbu = 0, scu = 0;

      snap.forEach((doc) => {
        const d = doc.data();
        const igC = Number(d.instagramTotal) || 0;
        const ytC = Number(d.youtubeTotal) || 0;
        const fbC = Number(d.facebookTotal) || 0;
        const scC = Number(d.snapchatTotal) || 0;

        ig += igC; yt += ytC; fb += fbC; sc += scC;
        if (igC > 0) igu++;
        if (ytC > 0) ytu++;
        if (fbC > 0) fbu++;
        if (scC > 0) scu++;
      });

      const grandTotal = ig + yt + fb + sc || 1;
      const sampled = snap.size || 1;

      return res.status(200).json({
        success: true,
        grandTotal,
        platforms: [
          { name: 'Instagram Reels', key: 'instagram', color: '#E1306C', totalReels: ig, percentage: Math.round((ig / grandTotal) * 1000) / 10, activeUserCount: igu, adoptionRate: Math.round((igu / sampled) * 100) },
          { name: 'YouTube Shorts', key: 'youtube', color: '#FF0000', totalReels: yt, percentage: Math.round((yt / grandTotal) * 1000) / 10, activeUserCount: ytu, adoptionRate: Math.round((ytu / sampled) * 100) },
          { name: 'Facebook Reels', key: 'facebook', color: '#1877F2', totalReels: fb, percentage: Math.round((fb / grandTotal) * 1000) / 10, activeUserCount: fbu, adoptionRate: Math.round((fbu / sampled) * 100) },
          { name: 'Snapchat Spotlight', key: 'snapchat', color: '#FFFC00', totalReels: sc, percentage: Math.round((sc / grandTotal) * 1000) / 10, activeUserCount: scu, adoptionRate: Math.round((scu / sampled) * 100) },
        ],
      });
    }

    // ==========================================
    // 7. USER GROWTH & ANALYTICS INSIGHTS
    // ==========================================
    if (route === 'growth') {
      const snap = await db.collection(usersCol).limit(500).get();
      let anon = 0, google = 0;
      const daily: Record<string, number> = {};
      const versionCounts: Record<string, number> = {};
      const hourBuckets: Record<string, number> = {
        'Morning (06:00 - 12:00)': 0,
        'Afternoon (12:00 - 17:00)': 0,
        'Prime Evening (17:00 - 21:00)': 0,
        'Night Owls (21:00 - 02:00)': 0,
        'Dawn (02:00 - 06:00)': 0,
      };

      let sampled = snap.size || 1;

      snap.forEach((doc) => {
        const d = doc.data();
        if (d.isAnonymous || !d.googlePhotoUrl) anon++;
        else google++;

        // Track App Version - only use actual version fields from DB, no hardcoded fallbacks
        const ver = String(d.appVersion || d.version || '').trim();
        if (ver) {
          versionCounts[ver] = (versionCounts[ver] || 0) + 1;
        }

        // Track Timeline Date
        const timeVal = d.createdAt || d.updatedAt;
        if (timeVal) {
          try {
            const dateObj = new Date(timeVal);
            const dateStr = dateObj.toISOString().split('T')[0];
            daily[dateStr] = (daily[dateStr] || 0) + 1;

            // IST Hour calculation (UTC + 5:30)
            const utcHour = dateObj.getUTCHours();
            const utcMin = dateObj.getUTCMinutes();
            const istHour = (utcHour + 5 + Math.floor((utcMin + 30) / 60)) % 24;

            if (istHour >= 6 && istHour < 12) hourBuckets['Morning (06:00 - 12:00)']++;
            else if (istHour >= 12 && istHour < 17) hourBuckets['Afternoon (12:00 - 17:00)']++;
            else if (istHour >= 17 && istHour < 21) hourBuckets['Prime Evening (17:00 - 21:00)']++;
            else if (istHour >= 21 || istHour < 2) hourBuckets['Night Owls (21:00 - 02:00)']++;
            else hourBuckets['Dawn (02:00 - 06:00)']++;
          } catch {}
        }
      });

      const timeline = Object.entries(daily)
        .sort(([a], [b]) => b.localeCompare(a)) // Descending: today first, then yesterday, etc.
        .map(([date, count]) => ({ date, count }));

      // Calculate Version Percentages
      const versions = Object.entries(versionCounts).map(([version, count]) => ({
        version,
        count,
        percentage: Math.round((count / sampled) * 100),
      })).sort((a, b) => b.count - a.count);

      // Calculate Peak Hour Percentages
      const peakHours = Object.entries(hourBuckets).map(([interval, count]) => ({
        interval,
        count,
        percentage: Math.round((count / sampled) * 100),
      })).sort((a, b) => b.count - a.count);

      return res.status(200).json({
        success: true,
        totalSampled: sampled,
        authTypes: { google, anonymous: anon },
        timeline,
        versions,
        peakHours,
      });
    }

    // ==========================================
    // 8. RETENTION & HABITS
    // ==========================================
    if (route === 'retention') {
      const snap = await db.collection(usersCol).limit(500).get();
      let activeToday = 0, activeWithReels = 0;
      const tiers = { casual: 0, moderate: 0, dedicated: 0, heavy: 0 };

      snap.forEach((doc) => {
        const d = doc.data();
        const tr = Number(d.totalReels) || 0;
        const validToday = getValidTodayCount(d);
        if (validToday > 0) activeToday++;
        if (tr > 0) activeWithReels++;

        if (tr < 100) tiers.casual++;
        else if (tr <= 500) tiers.moderate++;
        else if (tr <= 1500) tiers.dedicated++;
        else tiers.heavy++;
      });

      const sampled = snap.size || 1;
      return res.status(200).json({
        success: true,
        istDate: istToday,
        totalSampled: sampled,
        activeToday,
        activeWithReels,
        engagementRate: Math.round((activeWithReels / sampled) * 100),
        tiers: [
          { label: 'Casual (<100 Reels)', count: tiers.casual, percentage: Math.round((tiers.casual / sampled) * 100) },
          { label: 'Moderate (100-500 Reels)', count: tiers.moderate, percentage: Math.round((tiers.moderate / sampled) * 100) },
          { label: 'Dedicated (500-1500 Reels)', count: tiers.dedicated, percentage: Math.round((tiers.dedicated / sampled) * 100) },
          { label: 'Heavy Scrollers (1500+ Reels)', count: tiers.heavy, percentage: Math.round((tiers.heavy / sampled) * 100) },
        ],
      });
    }

    // ==========================================
    // 9. BATTLES
    // ==========================================
    if (route === 'battles') {
      let totalBattles = 0, activeBattles = 0;
      try {
        totalBattles = (await db.collection('battles').count().get()).data().count;
        activeBattles = (await db.collection('battles').where('status', '==', 'ACTIVE').count().get()).data().count;
      } catch {}

      const recentBattles: any[] = [];
      try {
        const snap = await db.collection('battles').limit(25).get();
        snap.forEach((doc) => {
          const b = doc.data();
          const pList = Object.values(b.participants || {}) as any[];
          recentBattles.push({
            id: doc.id,
            challengerName: pList[0]?.displayName || 'Player 1',
            opponentName: pList[1]?.displayName || 'Player 2',
            targetReels: b.targetLimitReels || b.targetReels || 0,
            challengerReels: pList[0]?.reelsScrolled || 0,
            opponentReels: pList[1]?.reelsScrolled || 0,
            status: b.status || 'COMPLETED',
            createdAt: formatTime(b.createdAt),
          });
        });
      } catch {}

      return res.status(200).json({
        success: true,
        totalBattles,
        activeBattles,
        completedBattles: Math.max(0, totalBattles - activeBattles),
        recentBattles,
      });
    }

    // ==========================================
    // 10. REPORTS
    // ==========================================
    if (route === 'reports') {
      const snap = await db.collection(usersCol).orderBy('totalReels', 'desc').limit(500).get();
      let todayTotalReels = 0, todayActiveUsers = 0, weeklyTotalReels = 0, allTimeReels = 0;
      let ig = 0, yt = 0, fb = 0, sc = 0;

      snap.forEach((doc) => {
        const d = doc.data();
        const tr = Number(d.totalReels) || 0;
        const td = Number(d.todayReels) || 0;
        allTimeReels += tr;
        weeklyTotalReels += Number(d.weeklyReels) || 0;
        ig += Number(d.instagramTotal) || 0;
        yt += Number(d.youtubeTotal) || 0;
        fb += Number(d.facebookTotal) || 0;
        sc += Number(d.snapchatTotal) || 0;

        // Use timezone-aware validation for today's stats
        const validToday = getValidTodayCount(d);
        if (validToday > 0) {
          todayTotalReels += validToday;
          todayActiveUsers++;
        }

        // Weekly: use validated weekly count per user
        const validWeekly = getValidWeeklyCount(d);
        weeklyTotalReels += validWeekly;
      });

      const totalUsers = (await db.collection(usersCol).count().get()).data().count;
      return res.status(200).json({
        success: true,
        reportGeneratedAt: new Date().toISOString(),
        timezone: 'Asia/Kolkata (IST)',
        todayDate: istToday,
        weekMondayKey: getCurrentMondayKey('Asia/Kolkata'),
        summary: {
          totalUsers,
          todayActiveUsers,
          todayTotalReels,
          weeklyTotalReels,
          allTimeReelsSampled: allTimeReels,
          platforms: { instagram: ig, youtube: yt, facebook: fb, snapchat: sc },
        },
      });
    }

    // ==========================================
    // 11. SYSTEM & SECURITY
    // ==========================================
    if (route === 'system') {
      const startTime = Date.now();
      const usersCount = (await db.collection(usersCol).count().get()).data().count;

      let battlesCount = 0;
      try { battlesCount = (await db.collection('battles').count().get()).data().count; } catch {}

      let deletionCount = 0;
      try { deletionCount = (await db.collection('account_deletion_requests').count().get()).data().count; } catch {}

      let friendsCount = 0;
      try { friendsCount = (await db.collection('friends').count().get()).data().count; } catch {}

      let securityAlertsCount = 0;
      try { securityAlertsCount = (await db.collection('admin_security_alerts').count().get()).data().count; } catch {}

      const sample = await db.collection(usersCol).limit(50).get();
      let missingDisplayName = 0, missingTodayDate = 0, missingTotalReels = 0, anonymousCount = 0;

      sample.forEach((doc) => {
        const d = doc.data();
        if (!d.displayName) missingDisplayName++;
        if (!d.todayDate) missingTodayDate++;
        if (typeof d.totalReels !== 'number') missingTotalReels++;
        if (d.isAnonymous || !d.googlePhotoUrl) anonymousCount++;
      });

      return res.status(200).json({
        success: true,
        health: 'OPTIMAL',
        readOnlyMode: true,
        latencyMs: Date.now() - startTime,
        adminUid: decodedToken.uid,
        adminEmail: decodedToken.email || 'N/A',
        serverTimeUtc: new Date().toISOString(),
        serverTimeIst: istToday,
        collections: {
          users: usersCount,
          battles: battlesCount,
          friends: friendsCount,
          account_deletion_requests: deletionCount,
          security_alerts: securityAlertsCount,
        },
        integrityCheck: {
          sampledProfiles: sample.size,
          missingDisplayName,
          missingTodayDate,
          missingTotalReels,
          anonymousCount,
        },
      });
    }

    // ==========================================
    // 12. YEARLY RECAP (WRAPPED) CAMPAIGN CONFIG
    // ==========================================
    if (route === 'yearly-recap') {
      const recapRef = db.collection('appConfig').doc('yearlyRecap');

      const DEFAULT_START_MS = Date.parse('2026-12-31T00:00:00+05:30');
      const DEFAULT_END_MS = Date.parse('2027-01-06T00:00:00+05:30');
      const VALID_SLIDE_KEYS = [
        'intro',
        'total_reels',
        'platform_breakdown',
        'time_spent',
        'activity_highlights',
        'personality',
        'achievements',
        'battle_journey',
        'community_ranking',
        'summary',
      ];

      const toMs = (val: any, fallback: number): number => {
        if (!val) return fallback;
        if (typeof val === 'number') return val;
        if (typeof val?.toMillis === 'function') return val.toMillis();
        const parsed = Date.parse(String(val));
        return isNaN(parsed) ? fallback : parsed;
      };

      const computeLiveStatus = (cfg: any): string => {
        if (cfg.emergencyOff) return 'EMERGENCY OFF';
        if (!cfg.enabled) return 'DISABLED';
        const now = Date.now();
        if (now < cfg.startAtMs) return 'SCHEDULED';
        if (now >= cfg.endAtMs) return 'EXPIRED';
        return 'LIVE';
      };

      if (req.method === 'POST') {
        const b = req.body || {};
        const campaignId = String(b.campaignId || '').trim().slice(0, 80);
        if (!campaignId) {
          return res.status(400).json({ success: false, error: 'Campaign ID is required.' });
        }

        const startAtMs = toMs(b.startAtMs ?? b.startAt, DEFAULT_START_MS);
        const endAtMs = toMs(b.endAtMs ?? b.endAt, DEFAULT_END_MS);

        if (endAtMs <= startAtMs) {
          return res.status(400).json({ success: false, error: 'End Date & Time must be strictly after Start Date & Time.' });
        }

        const cleanUidArray = (arr: any): string[] => {
          if (!Array.isArray(arr)) return [];
          return Array.from(new Set(arr.map((x) => String(x || '').trim()).filter(Boolean)));
        };

        const disabledSlides = Array.isArray(b.disabledSlides)
          ? Array.from(new Set(b.disabledSlides.map((k: any) => String(k).trim()).filter((k: string) => VALID_SLIDE_KEYS.includes(k))))
          : [];

        const emergencyOff = Boolean(b.emergencyOff);
        const enabled = emergencyOff ? false : Boolean(b.enabled);
        const bannerEnabled = emergencyOff ? false : Boolean(b.bannerEnabled);

        const payload = {
          enabled,
          emergencyOff,
          campaignId,
          year: Number(b.year) || 2026,
          title: String(b.title || 'Your 2026 Wrapped').trim(),
          description: String(b.description || '').trim(),
          introText: String(b.introText || '').trim(),
          finalMessage: String(b.finalMessage || '').trim(),
          outroMessage: String(b.outroMessage || '').trim(),
          musicAssetName: String(b.musicAssetName || 'original_ambient_2026').trim(),
          startAt: Timestamp.fromMillis(startAtMs),
          endAt: Timestamp.fromMillis(endAtMs),
          bannerEnabled,
          bannerTitle: String(b.bannerTitle || 'Your 2026 Recap is Ready! 🎉').trim(),
          bannerDescription: String(b.bannerDescription || 'See your year of scrolling, insights and achievements.').trim(),
          bannerImageUrl: String(b.bannerImageUrl || '').trim(),
          targetingMode: b.targetingMode === 'SELECTED_ONLY' ? 'SELECTED_ONLY' : 'ALL_ELIGIBLE',
          allowedUsers: cleanUidArray(b.allowedUsers),
          excludedUsers: cleanUidArray(b.excludedUsers),
          disabledSlides,
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: decodedToken.uid,
        };

        await recapRef.set(payload, { merge: true });

        const savedSnap = await recapRef.get();
        const sd = savedSnap.data() || {};
        const config = {
          enabled: Boolean(sd.enabled),
          emergencyOff: Boolean(sd.emergencyOff),
          campaignId: sd.campaignId || campaignId,
          year: Number(sd.year) || 2026,
          title: sd.title || 'Your 2026 Wrapped',
          description: sd.description || '',
          introText: sd.introText || '',
          finalMessage: sd.finalMessage || '',
          outroMessage: sd.outroMessage || '',
          musicAssetName: sd.musicAssetName || 'original_ambient_2026',
          startAtMs,
          endAtMs,
          bannerEnabled: Boolean(sd.bannerEnabled),
          bannerTitle: sd.bannerTitle || 'Your 2026 Recap is Ready! 🎉',
          bannerDescription: sd.bannerDescription || 'See your year of scrolling, insights and achievements.',
          bannerImageUrl: sd.bannerImageUrl || '',
          targetingMode: sd.targetingMode === 'SELECTED_ONLY' ? 'SELECTED_ONLY' : 'ALL_ELIGIBLE',
          allowedUsers: Array.isArray(sd.allowedUsers) ? sd.allowedUsers : [],
          excludedUsers: Array.isArray(sd.excludedUsers) ? sd.excludedUsers : [],
          disabledSlides: Array.isArray(sd.disabledSlides) ? sd.disabledSlides : [],
          updatedAt: formatTime(sd.updatedAt) || new Date().toISOString(),
          updatedBy: sd.updatedBy || decodedToken.uid,
        };

        return res.status(200).json({
          success: true,
          liveStatus: computeLiveStatus(config),
          adminUid: decodedToken.uid,
          config,
        });
      }

      // GET current yearlyRecap config (or safe defaults if not created yet)
      const doc = await recapRef.get();
      const d = doc.exists ? doc.data() || {} : {};
      const startAtMs = toMs(d.startAt, DEFAULT_START_MS);
      const endAtMs = toMs(d.endAt, DEFAULT_END_MS);

      const config = {
        exists: doc.exists,
        enabled: Boolean(d.enabled ?? false),
        emergencyOff: Boolean(d.emergencyOff ?? false),
        campaignId: String(d.campaignId || 'wrapped_2026'),
        year: Number(d.year) || 2026,
        title: String(d.title || 'Your 2026 Wrapped'),
        description: String(d.description || 'A look back at your mindful scrolling journey in 2026.'),
        introText: String(d.introText || 'Ready to see how you scrolled through 2026?'),
        finalMessage: String(d.finalMessage || 'Here’s to more mindful moments in 2027!'),
        outroMessage: String(d.outroMessage || 'Made with ReelCounter • Scroll Smarter. Live Better.'),
        musicAssetName: String(d.musicAssetName || 'original_ambient_2026'),
        startAtMs,
        endAtMs,
        bannerEnabled: Boolean(d.bannerEnabled ?? false),
        bannerTitle: String(d.bannerTitle || 'Your 2026 Recap is Ready! 🎉'),
        bannerDescription: String(d.bannerDescription || 'See your year of scrolling, insights and achievements.'),
        bannerImageUrl: String(d.bannerImageUrl || ''),
        targetingMode: d.targetingMode === 'SELECTED_ONLY' ? 'SELECTED_ONLY' : 'ALL_ELIGIBLE',
        allowedUsers: Array.isArray(d.allowedUsers) ? d.allowedUsers : [],
        excludedUsers: Array.isArray(d.excludedUsers) ? d.excludedUsers : [],
        disabledSlides: Array.isArray(d.disabledSlides) ? d.disabledSlides : [],
        updatedAt: formatTime(d.updatedAt),
        updatedBy: d.updatedBy || null,
      };

      return res.status(200).json({
        success: true,
        liveStatus: computeLiveStatus(config),
        adminUid: decodedToken.uid,
        config,
      });
    }

    return res.status(404).json({ success: false, error: `Unknown admin route: ${route}` });
  } catch (err: any) {
    console.error('Admin API error:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Internal server error',
    });
  }
}

