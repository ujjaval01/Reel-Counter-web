import type { IncomingMessage, ServerResponse } from 'http';
import { initializeApp, cert, getApps, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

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

function getQueryParam(req: VercelRequest, key: string, fallback = ''): string {
  const val = req.query[key];
  if (Array.isArray(val)) return val[0] || fallback;
  return val || fallback;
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

  // If stored weekMondayKey matches current Monday, use stored weeklyReels
  if (userDoc.weekMondayKey === currentMondayKey) {
    return Number(userDoc.weeklyReels || 0);
  }

  // Fallback: If week boundary crossed, today's count is the weekly count so far
  return getValidTodayCount(userDoc);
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
      const match = charKey.match(/^ch_([1-9]|1[0-9]|2[0-4])$/);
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
    const match = charKey.match(/^ch_([1-9]|1[0-9]|2[0-4])$/);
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

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('Missing server environment variables for Firebase Admin');
  }

  privateKey = privateKey.trim();
  if (
    (privateKey.startsWith('"') && privateKey.endsWith('"')) ||
    (privateKey.startsWith("'") && privateKey.endsWith("'"))
  ) {
    privateKey = privateKey.slice(1, -1);
  }
  privateKey = privateKey.replace(/\\n/g, '\n');

  return initializeApp({
    credential: cert({
      projectId,
      clientEmail,
      privateKey,
    }),
  });
}

async function getUsersCol(db: Firestore): Promise<string> {
  try {
    const snap = await db.collection('users').limit(1).get();
    if (!snap.empty) return 'users';
  } catch {}
  return 'publicProfile';
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // Edge Caching: 60s shared cache, 180s stale-while-revalidate
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=180');

  try {
    const rawTimeframe = getQueryParam(req, 'timeframe', 'global').toLowerCase();
    // Support 'all' (global), 'today', 'weekly'
    const timeframe = rawTimeframe === 'today' ? 'today' : rawTimeframe === 'weekly' ? 'weekly' : 'global';
    const limit = Math.min(Math.max(parseInt(getQueryParam(req, 'limit', '6'), 10) || 6, 1), 20);

    const adminApp = getFirebaseAdmin();
    const db = getFirestore(adminApp);
    const usersCol = await getUsersCol(db);
    const istToday = getTodayDateInTz('Asia/Kolkata');
    const currentMondayKey = getCurrentMondayKey('Asia/Kolkata');

    let docsList: any[] = [];
    let sortField = 'totalReels';

    if (timeframe === 'today') {
      sortField = 'todayReels';
      // Query strictly by todayDate == istToday so stale yesterday counts never appear
      try {
        const snap = await db
          .collection(usersCol)
          .where('todayDate', '==', istToday)
          .orderBy('todayReels', 'desc')
          .limit(limit + 10)
          .get();
        docsList = snap.docs;
      } catch {
        // Fallback if composite index (todayDate + todayReels) is not created yet:
        // still filter strictly by todayDate == istToday and sort in memory
        const snap = await db
          .collection(usersCol)
          .where('todayDate', '==', istToday)
          .limit(150)
          .get();
        docsList = [...snap.docs].sort(
          (a, b) => (Number(b.data()?.todayReels) || 0) - (Number(a.data()?.todayReels) || 0)
        );
      }
    } else if (timeframe === 'weekly') {
      sortField = 'weeklyReels';
      // For weekly, we need to fetch and validate against weekMondayKey
      // Fetch top candidates and validate in memory
      const snap = await db
        .collection(usersCol)
        .orderBy('weeklyReels', 'desc')
        .limit(limit + 20)
        .get();
      docsList = snap.docs;
    } else {
      // Global (All-Time)
      sortField = 'totalReels';
      const snap = await db
        .collection(usersCol)
        .orderBy('totalReels', 'desc')
        .limit(limit + 10)
        .get();
      docsList = snap.docs;
    }

    const leaderboard: any[] = [];
    let rank = 1;

    for (const doc of docsList) {
      if (leaderboard.length >= limit) break;
      const d = doc.data();

      // Respect admin moderation: skip hidden, banned, or purged accounts
      if (d.hiddenFromLeaderboard || d.isBanned || d.isDeleted) continue;

      // Calculate validated counts based on timeframe
      let reelsCount = 0;
      if (timeframe === 'today') {
        reelsCount = getValidTodayCount(d);
      } else if (timeframe === 'weekly') {
        reelsCount = getValidWeeklyCount(d);
      } else {
        reelsCount = Number(d.totalReels) || 0;
      }

      if (reelsCount <= 0) continue;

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

      leaderboard.push({
        rank: rank++,
        id: doc.id,
        displayName: d.displayName || d.username || `Scroller #${rank}`,
        username: d.username || d.searchKey || '',
        avatarUrl: avatarInfo.avatarUrl,
        avatarEmoji: avatarInfo.avatarEmoji,
        avatarType: avatarInfo.avatarType,
        avatarId: avatarInfo.avatarId,
        reels: reelsCount,
        totalReels: Number(d.totalReels) || 0,
        todayReels: Number(d.todayReels) || 0,
        weeklyReels: Number(d.weeklyReels) || 0,
        primaryPlatform,
        isAnonymous: Boolean(d.isAnonymous ?? !d.googlePhotoUrl),
      });
    }

    return res.status(200).json({
      success: true,
      timeframe,
      istDate: istToday,
      weekMondayKey: currentMondayKey,
      totalUsers: leaderboard.length,
      leaderboard,
    });
  } catch (err: any) {
    console.error('Public Leaderboard API error:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Failed to fetch public leaderboard',
      leaderboard: [],
    });
  }
}
