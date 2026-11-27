import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import { initializeApp, cert, getApps, type App } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

interface VercelRequest extends IncomingMessage {
  query: Record<string, string | string[]>;
  body: any;
  method?: string;
  headers: Record<string, string | undefined>;
}

interface VercelResponse extends ServerResponse {
  status: (statusCode: number) => VercelResponse;
  json: (data: any) => void;
  setHeader: (name: string, value: string) => this;
}

// In-memory rate limiting map for basic abuse prevention (per serverless instance)
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000; // 15 minutes
  const maxRequests = 10; // Max 10 requests per 15 min window per IP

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

function getClientIp(req: VercelRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return (req.headers['x-real-ip'] as string)?.trim() || 'unknown';
}

function sanitizeText(str: string, maxLength: number): string {
  if (!str) return '';
  return String(str)
    .replace(/[<>]/g, '') // Strip potential HTML tags
    .trim()
    .slice(0, maxLength);
}

function isValidEmail(email: string): boolean {
  if (!email || typeof email !== 'string') return false;
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email.trim()) && email.length <= 150;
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
    throw new Error('Server database configuration is incomplete.');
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

const DELETION_SCOPE = [
  'Firebase Authentication Account',
  'Firestore User Profile & Metrics',
  'Daily Reel Tracking History',
  'Multiplayer Battle Records (Anonymized)',
  'Community Leaderboard Standings',
  'Cloud-Synced User Goals & Preferences',
];

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const clientIp = getClientIp(req);

  // Apply rate limiting
  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      error: 'Too many requests. Please wait 15 minutes before submitting another request.',
    });
  }

  // GET: Check Deletion Request Status
  if (req.method === 'GET') {
    const rawId = req.query.id;
    const requestId = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!requestId || !/^RC-DEL-[A-Z0-9-]{4,20}$/i.test(requestId)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid Request ID format. Expected format: RC-DEL-XXXXXXXX',
      });
    }

    const normalizedId = requestId.toUpperCase().trim();

    try {
      const adminApp = getFirebaseAdmin();
      const db = getFirestore(adminApp);
      const doc = await db.collection('account_deletion_requests').doc(normalizedId).get();

      if (!doc.exists) {
        return res.status(404).json({
          success: false,
          error: `No deletion request found for ID ${normalizedId}. Please double-check your Request ID.`,
        });
      }

      const d = doc.data() || {};
      const status = d.status || 'Pending';
      const step = status === 'Completed' ? 4 : status === 'Processing' ? 3 : 2;
      const stepLabel =
        status === 'Completed'
          ? 'Account & Data Deleted'
          : status === 'Rejected'
          ? 'Request Rejected'
          : status === 'Processing'
          ? 'Deletion In Progress'
          : d.verified
          ? 'Verified — Queued for Deletion'
          : 'Pending Identity Verification';

      return res.status(200).json({
        success: true,
        requestId: normalizedId,
        status,
        step,
        stepLabel,
        createdAt: d.createdAt || null,
        processedAt: d.processedAt || null,
        verificationStatus: d.verified ? 'Verified' : 'Pending Ownership Verification',
        message:
          status === 'Completed'
            ? 'Your account and associated personal data have been permanently deleted.'
            : status === 'Rejected'
            ? 'This deletion request was rejected or cancelled.'
            : 'Request is recorded. Awaiting confirmation from the registered email address.',
        deletionScope: DELETION_SCOPE,
      });
    } catch (err: any) {
      console.error('Error fetching Firestore deletion request:', err);
      return res.status(500).json({
        success: false,
        error: 'Unable to check deletion request status right now. Please try again later.',
      });
    }
  }

  // POST: Submit New Deletion Request
  if (req.method === 'POST') {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        return res.status(400).json({ success: false, error: 'Malformed JSON payload.' });
      }
    }

    if (!body || typeof body !== 'object') {
      return res.status(400).json({ success: false, error: 'Invalid request body.' });
    }

    const { email, googleEmail, reason, comments, confirmUnderstood, honeypot } = body;

    // Honeypot anti-spam check (hidden field should be empty)
    if (honeypot && String(honeypot).trim().length > 0) {
      return res.status(200).json({
        success: true,
        requestId: 'RC-DEL-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
        message: 'Request received.',
      });
    }

    // Validate email
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        error: 'Please provide a valid registered email address.',
      });
    }

    // Validate optional Google email if provided
    if (googleEmail && !isValidEmail(googleEmail)) {
      return res.status(400).json({
        success: false,
        error: 'Please provide a valid Google Sign-In email address or leave it blank.',
      });
    }

    // Validate confirmation checkbox
    if (confirmUnderstood !== true) {
      return res.status(400).json({
        success: false,
        error: 'You must confirm that you understand account deletion is permanent.',
      });
    }

    const randomHex = crypto.randomBytes(4).toString('hex').toUpperCase();
    const requestId = `RC-DEL-${randomHex.slice(0, 4)}-${randomHex.slice(4, 8)}`;
    const verificationToken = crypto.randomBytes(16).toString('hex');
    const nowIso = new Date().toISOString();

    const sanitizedReason = sanitizeText(reason || 'Not specified', 100);
    const sanitizedComments = sanitizeText(comments || '', 1000);

    const deletionRecord = {
      requestId,
      email: email.trim().toLowerCase(),
      googleEmail: googleEmail ? googleEmail.trim().toLowerCase() : null,
      reason: sanitizedReason,
      comments: sanitizedComments,
      status: 'Pending',
      verificationRequired: true,
      verified: false,
      verificationToken,
      createdAt: nowIso,
      clientIpHash: crypto.createHash('sha256').update(clientIp).digest('hex').slice(0, 16),
      deletionScope: DELETION_SCOPE,
    };

    try {
      const adminApp = getFirebaseAdmin();
      const db = getFirestore(adminApp);
      await db.collection('account_deletion_requests').doc(requestId).set(deletionRecord);

      console.log(`[DELETION_REQUEST_RECORDED] RequestID: ${requestId}, Email: ${deletionRecord.email}`);

      return res.status(201).json({
        success: true,
        requestId,
        status: 'Pending',
        storedInDatabase: true,
        createdAt: nowIso,
        message: 'Your deletion request has been recorded. For account security, identity verification is required.',
        verificationEmail: 'sainiujvl@gmail.com',
        verificationInstructions:
          'To protect your account from unauthorized deletion, please send a brief confirmation email from your registered address to sainiujvl@gmail.com including your Request ID.',
        expectedProcessingDays: 30,
      });
    } catch (err: any) {
      console.error('Failed to write deletion request to Firestore:', err);
      return res.status(500).json({
        success: false,
        error: 'Unable to record deletion request on the server. Please try again or email sainiujvl@gmail.com directly.',
      });
    }
  }

  return res.status(405).json({ success: false, error: 'Method not allowed.' });
}
