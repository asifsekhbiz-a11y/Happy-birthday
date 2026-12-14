import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import QRCode from 'qrcode';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

dotenv.config();

const __dirname = path.resolve();
const PORT = Number(process.env.PORT || 3000);

interface FirebaseConfig {
  projectId: string;
  apiKey?: string;
  firestoreDatabaseId?: string;
}

const firebaseConfigPath = path.join(__dirname, 'firebase-applet-config.json');
const firebaseConfig: FirebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));

const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const SESSION_SECRET = process.env.SESSION_SECRET
  ? Buffer.from(process.env.SESSION_SECRET, 'utf-8')
  : crypto.randomBytes(32);
const SESSION_KEY = crypto.createHash('sha256').update(SESSION_SECRET).digest();
const SEAL_PEPPER = process.env.BIRTHDAY_SEAL_SECRET || '';

// In-memory rate limiter for unlock attempts
const unlockAttempts = new Map<string, { count: number; resetAt: number }>();

function checkUnlockRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = unlockAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= 8) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedUnlock(key: string): void {
  const now = Date.now();
  const entry = unlockAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    unlockAttempts.set(key, { count: 1, resetAt: now + 5 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

function clearFailedUnlock(key: string): void {
  unlockAttempts.delete(key);
}

// --- Cryptography Helpers ---
function deriveKeyFromPassword(password: string, saltHex: string): Buffer {
  return crypto.scryptSync(password, `${saltHex}:${SEAL_PEPPER}`, 32, {
    N: 16384,
    r: 8,
    p: 1,
  });
}

function encryptWithKey(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: authTag.toString('base64'),
    ct: encrypted.toString('base64'),
  });
}

function decryptWithKey(envelopeStr: string, key: Buffer): string {
  const parsed = JSON.parse(envelopeStr) as { iv: string; tag: string; ct: string };
  const iv = Buffer.from(parsed.iv, 'base64');
  const tag = Buffer.from(parsed.tag, 'base64');
  const ct = Buffer.from(parsed.ct, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
  return decrypted.toString('utf8');
}

function sealWithPassword(password: string, payloadObj: unknown): { sealedEnvelope: string; mediaKeyHex: string } {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derivedKey = deriveKeyFromPassword(password, saltHex);
  const mediaKey = crypto.randomBytes(32);
  const mediaKeyHex = mediaKey.toString('hex');
  const innerJson = JSON.stringify({ payload: payloadObj, mediaKeyHex });
  const encrypted = encryptWithKey(innerJson, derivedKey);
  const sealedEnvelope = JSON.stringify({
    salt: saltHex,
    box: JSON.parse(encrypted),
  });
  return { sealedEnvelope, mediaKeyHex };
}

function unsealWithPassword(password: string, sealedEnvelopeStr: string): { payload: unknown; mediaKeyHex: string } {
  const parsed = JSON.parse(sealedEnvelopeStr) as {
    salt: string;
    box: { iv: string; tag: string; ct: string };
  };
  const derivedKey = deriveKeyFromPassword(password, parsed.salt);
  const innerJson = decryptWithKey(JSON.stringify(parsed.box), derivedKey);
  return JSON.parse(innerJson) as { payload: unknown; mediaKeyHex: string };
}

function createUnlockToken(slug: string, mediaKeyHex: string): string {
  const body = JSON.stringify({
    slug,
    mediaKeyHex,
    exp: Date.now() + 2 * 60 * 60 * 1000,
  });
  return encryptWithKey(body, SESSION_KEY);
}

function verifyUnlockToken(token: string, expectedSlug: string): { mediaKeyHex: string } | null {
  try {
    const raw = decryptWithKey(token, SESSION_KEY);
    const parsed = JSON.parse(raw) as { slug: string; mediaKeyHex: string; exp: number };
    if (parsed.slug !== expectedSlug || Date.now() > parsed.exp) {
      return null;
    }
    return { mediaKeyHex: parsed.mediaKeyHex };
  } catch {
    return null;
  }
}

// --- Firestore REST API Helpers (no Admin IAM needed) ---
type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

function decodeFirestoreValue(val: FirestoreValue): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map(decodeFirestoreValue);
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return null;
}

async function fetchPublicFirestoreDoc(docPath: string): Promise<Record<string, unknown> | null> {
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const keyParam = firebaseConfig.apiKey ? `?key=${encodeURIComponent(firebaseConfig.apiKey)}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/${docPath}${keyParam}`;
  const res = await fetch(url);
  if (!res.ok) {
    if (res.status !== 404) {
      console.warn(`Firestore REST read (${docPath}) returned ${res.status}`);
    }
    return null;
  }
  const json = (await res.json()) as { fields?: Record<string, FirestoreValue> };
  if (!json.fields) return null;
  const decoded: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(json.fields)) {
    decoded[k] = decodeFirestoreValue(v);
  }
  return decoded;
}

function isValidSlug(slug: string): boolean {
  return typeof slug === 'string' && slug.length >= 2 && slug.length <= 100 && /^[a-z0-9-]+$/.test(slug);
}

function isValidId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Generate QR code SVG for share links
  app.post('/api/qr', async (req, res) => {
    try {
      const { url } = req.body as { url?: string };
      if (!url || typeof url !== 'string' || url.length > 500 || !/^https?:\/\//i.test(url)) {
        res.status(400).json({ error: 'Valid HTTP(S) URL is required.' });
        return;
      }
      const svg = await QRCode.toString(url, {
        type: 'svg',
        margin: 2,
        width: 240,
        color: { dark: '#111827', light: '#FFFFFF' },
      });
      res.json({ svg });
    } catch (err) {
      console.error('QR generation error:', err);
      res.status(500).json({ error: 'Failed to generate QR code.' });
    }
  });

  // Seal a password-protected birthday payload & media on the server
  app.post('/api/protected/seal', async (req, res) => {
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        res.status(401).json({ error: 'Authentication token required.' });
        return;
      }

      const decodedToken = await adminAuth.verifyIdToken(token);
      if (!decodedToken.uid) {
        res.status(401).json({ error: 'Invalid authentication token.' });
        return;
      }

      const { slug, password, payload, mediaItems } = req.body as {
        slug?: string;
        password?: string;
        payload?: unknown;
        mediaItems?: Array<{ id: string; dataUrl?: string }>;
      };

      if (!slug || !isValidSlug(slug)) {
        res.status(400).json({ error: 'Invalid website slug.' });
        return;
      }
      if (!password || typeof password !== 'string' || password.length < 3 || password.length > 128) {
        res.status(400).json({ error: 'Password must be between 3 and 128 characters.' });
        return;
      }
      if (!payload || typeof payload !== 'object') {
        res.status(400).json({ error: 'Birthday payload is required.' });
        return;
      }

      const { sealedEnvelope, mediaKeyHex } = sealWithPassword(password, payload);
      const mediaKey = Buffer.from(mediaKeyHex, 'hex');
      const sealedMediaMap: Record<string, string> = {};

      if (Array.isArray(mediaItems)) {
        for (const item of mediaItems) {
          if (item && isValidId(item.id) && typeof item.dataUrl === 'string' && item.dataUrl.length > 0) {
            sealedMediaMap[item.id] = encryptWithKey(item.dataUrl, mediaKey);
          }
        }
      }

      res.json({ sealedEnvelope, sealedMediaMap });
    } catch (err) {
      console.error('Seal error:', err);
      res.status(401).json({ error: 'Authorization failed while sealing project.' });
    }
  });

  // Public Birthday Website Metadata/Payload Endpoint (never exposes drafts, secrets, or sealedEnvelope)
  app.get('/api/public/birthday/:slug', async (req, res) => {
    try {
      const { slug } = req.params;
      if (!isValidSlug(slug)) {
        res.status(400).json({ error: 'Invalid birthday link.' });
        return;
      }

      const docData = await fetchPublicFirestoreDoc(`published/${slug}`);
      if (!docData || docData.isPublished !== true || docData.visibility !== 'public') {
        res.status(404).json({ error: 'This birthday celebration page is unavailable or unpublished.' });
        return;
      }

      const expiresAt = typeof docData.expiresAt === 'number' ? docData.expiresAt : 0;
      if (expiresAt > 0 && Date.now() > expiresAt) {
        res.status(410).json({ error: 'This birthday link has expired.' });
        return;
      }

      const isPasswordProtected = docData.isPasswordProtected === true;
      if (isPasswordProtected) {
        res.json({
          slug: docData.slug,
          title: docData.title,
          celebrantName: docData.celebrantName,
          isPasswordProtected: true,
          passwordHint: docData.passwordHint || '',
          themeSummary: docData.themeSummary || {},
          publishedAt: docData.publishedAt,
        });
        return;
      }

      res.json({
        slug: docData.slug,
        title: docData.title,
        celebrantName: docData.celebrantName,
        isPasswordProtected: false,
        themeSummary: docData.themeSummary || {},
        publicPayload: docData.publicPayload || null,
        publishedAt: docData.publishedAt,
      });
    } catch (err) {
      console.error('Public birthday fetch error:', err);
      res.status(500).json({ error: 'Unable to load birthday celebration.' });
    }
  });

  // Server-side Password Verification & Unlock Endpoint
  app.post('/api/public/birthday/:slug/unlock', async (req, res) => {
    try {
      const { slug } = req.params;
      if (!isValidSlug(slug)) {
        res.status(400).json({ error: 'Invalid birthday link.' });
        return;
      }

      const rateKey = `${req.ip || 'unknown'}:${slug}`;
      const limitCheck = checkUnlockRateLimit(rateKey);
      if (!limitCheck.allowed) {
        res.status(429).json({
          error: `Too many incorrect attempts. Please wait ${limitCheck.retryAfterSec} seconds and try again.`,
        });
        return;
      }

      const { password } = req.body as { password?: string };
      if (!password || typeof password !== 'string' || password.length > 128) {
        res.status(400).json({ error: 'Please enter the secret password.' });
        return;
      }

      const docData = await fetchPublicFirestoreDoc(`published/${slug}`);
      if (!docData || docData.isPublished !== true || docData.visibility !== 'public') {
        res.status(404).json({ error: 'Birthday celebration not found.' });
        return;
      }

      const expiresAt = typeof docData.expiresAt === 'number' ? docData.expiresAt : 0;
      if (expiresAt > 0 && Date.now() > expiresAt) {
        res.status(410).json({ error: 'This birthday link has expired.' });
        return;
      }

      if (docData.isPasswordProtected !== true || typeof docData.sealedEnvelope !== 'string') {
        res.status(400).json({ error: 'This celebration is not password-protected.' });
        return;
      }

      try {
        const { payload, mediaKeyHex } = unsealWithPassword(password, docData.sealedEnvelope);
        clearFailedUnlock(rateKey);
        const unlockToken = createUnlockToken(slug, mediaKeyHex);
        res.json({
          publicPayload: payload,
          unlockToken,
        });
      } catch {
        recordFailedUnlock(rateKey);
        res.status(401).json({ error: 'Incorrect password. Please check the hint and try again.' });
      }
    } catch (err) {
      console.error('Unlock error:', err);
      res.status(500).json({ error: 'Failed to verify password.' });
    }
  });

  // Public or Token-Unlocked Media Resolver Endpoint
  app.get('/api/public/birthday/:slug/media/:mediaId', async (req, res) => {
    try {
      const { slug, mediaId } = req.params;
      if (!isValidSlug(slug) || !isValidId(mediaId)) {
        res.status(400).json({ error: 'Invalid media request.' });
        return;
      }

      const pubDoc = await fetchPublicFirestoreDoc(`published/${slug}`);
      if (!pubDoc || pubDoc.isPublished !== true || pubDoc.visibility !== 'public') {
        res.status(404).json({ error: 'Not found.' });
        return;
      }

      const mediaDoc = await fetchPublicFirestoreDoc(`published/${slug}/media/${mediaId}`);
      if (!mediaDoc) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }

      if (pubDoc.isPasswordProtected === true) {
        const authHeader = req.headers.authorization || '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const verified = token ? verifyUnlockToken(token, slug) : null;
        if (!verified) {
          res.status(401).json({ error: 'Unlock required to view protected media.' });
          return;
        }
        let dataUrl = '';
        if (typeof mediaDoc.sealedMedia === 'string' && mediaDoc.sealedMedia.length > 0) {
          dataUrl = decryptWithKey(mediaDoc.sealedMedia, Buffer.from(verified.mediaKeyHex, 'hex'));
        }
        res.json({
          id: mediaDoc.id,
          mediaType: mediaDoc.mediaType,
          mimeType: mediaDoc.mimeType,
          dataUrl,
          externalUrl: mediaDoc.externalUrl || '',
        });
        return;
      }

      res.json({
        id: mediaDoc.id,
        mediaType: mediaDoc.mediaType,
        mimeType: mediaDoc.mimeType,
        dataUrl: mediaDoc.dataUrl || '',
        externalUrl: mediaDoc.externalUrl || '',
      });
    } catch (err) {
      console.error('Public media fetch error:', err);
      res.status(500).json({ error: 'Failed to load media.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Atelier Lumi server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
