import { BirthdayProject, MediaItem } from '../types/studio';

export interface PortablePayloadEnvelope {
  v: 1;
  slug: string;
  projectId?: string;
  title: string;
  celebrantName: string;
  isPasswordProtected: boolean;
  passwordHint?: string;
  expiresAt?: number;
  themeSummary: Record<string, unknown>;
  publicPayload?: {
    title: string;
    celebrantName: string;
    celebrantAge: number;
    birthdayDate: string;
    themeConfig: BirthdayProject['themeConfig'];
    settings: BirthdayProject['settings'];
    sections: BirthdayProject['sections'];
  };
  sealedEnvelope?: string;
  mediaMap?: Record<string, string>;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function compressText(text: string): Promise<string> {
  const raw = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    await writer.write(raw);
    await writer.close();
    const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    return `c${bytesToBase64Url(compressed)}`;
  }
  return `u${bytesToBase64Url(raw)}`;
}

async function decompressText(token: string): Promise<string> {
  if (!token || token.length < 2) throw new Error('Invalid share link token.');
  const prefix = token[0];
  const payload = token.slice(1);
  const bytes = base64UrlToBytes(payload);
  if (prefix === 'c') {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot open compressed share links.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(bytes));
    await writer.close();
    const out = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    return new TextDecoder().decode(out);
  }
  if (prefix === 'u') {
    return new TextDecoder().decode(bytes);
  }
  throw new Error('Unsupported share link format.');
}

async function deriveAesKey(password: string, salt: Uint8Array, usage: KeyUsage[]): Promise<CryptoKey> {
  if (!window.crypto?.subtle) {
    throw new Error('Password encryption requires HTTPS.');
  }
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new Uint8Array(salt),
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage
  );
}

export async function sealPortableJson(password: string, data: unknown): Promise<string> {
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt, ['encrypt']);
  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const ct = new Uint8Array(
    await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded)
  );
  return JSON.stringify({
    s: bytesToBase64Url(salt),
    i: bytesToBase64Url(iv),
    c: bytesToBase64Url(ct),
  });
}

export async function unsealPortableJson<T>(password: string, sealedStr: string): Promise<T> {
  const parsed = JSON.parse(sealedStr) as { s: string; i: string; c: string };
  const salt = base64UrlToBytes(parsed.s);
  const iv = base64UrlToBytes(parsed.i);
  const ct = base64UrlToBytes(parsed.c);
  const key = await deriveAesKey(password, salt, ['decrypt']);
  const pt = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(iv) },
    key,
    new Uint8Array(ct)
  );
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}

function cloneAndCompactPayload(
  payload: NonNullable<PortablePayloadEnvelope['publicPayload']>,
  mediaItems: MediaItem[],
  maxInlineDataUrlLen: number
): {
  compactPayload: NonNullable<PortablePayloadEnvelope['publicPayload']>;
  compactMediaMap: Record<string, string>;
  strippedLargeMedia: boolean;
} {
  let strippedLargeMedia = false;
  const compactMediaMap: Record<string, string> = {};

  for (const m of mediaItems) {
    if (m.externalUrl) {
      compactMediaMap[m.id] = m.externalUrl;
    } else if (m.dataUrl) {
      if (m.dataUrl.length <= maxInlineDataUrlLen) {
        compactMediaMap[m.id] = m.dataUrl;
      } else {
        strippedLargeMedia = true;
      }
    }
  }

  const scrub = (val: string | undefined): string => {
    if (!val) return '';
    if (val.startsWith('data:') && val.length > maxInlineDataUrlLen) {
      strippedLargeMedia = true;
      return '';
    }
    return val;
  };

  const compactPayload = JSON.parse(JSON.stringify(payload)) as NonNullable<
    PortablePayloadEnvelope['publicPayload']
  >;
  if (compactPayload.settings?.bgSongUrl) {
    compactPayload.settings.bgSongUrl = scrub(compactPayload.settings.bgSongUrl);
  }
  for (const sec of compactPayload.sections) {
    if (sec.heroImageSrc) sec.heroImageSrc = scrub(sec.heroImageSrc);
    if (sec.cakeImageSrc) sec.cakeImageSrc = scrub(sec.cakeImageSrc);
    if (sec.photos) {
      for (const ph of sec.photos) ph.src = scrub(ph.src);
    }
    if (sec.memories) {
      for (const mem of sec.memories) mem.imageSrc = scrub(mem.imageSrc);
    }
    if (sec.videos) {
      for (const vid of sec.videos) {
        vid.url = scrub(vid.url);
        if (vid.poster) vid.poster = scrub(vid.poster);
      }
    }
    if (sec.tracks) {
      for (const trk of sec.tracks) {
        if (trk.url) trk.url = scrub(trk.url);
      }
    }
  }

  return { compactPayload, compactMediaMap, strippedLargeMedia };
}

export async function buildPortableShareToken(params: {
  slug: string;
  project: BirthdayProject;
  publicPayload: NonNullable<PortablePayloadEnvelope['publicPayload']>;
  themeSummary: Record<string, unknown>;
  mediaItems: MediaItem[];
  passwordPlaintext?: string;
}): Promise<{ token: string; strippedLargeMedia: boolean }> {
  const { slug, project, publicPayload, themeSummary, mediaItems, passwordPlaintext } = params;

  // First attempt keeping small inline media (<= 16KB), then strip to 0 inline blobs if URL would get too large
  let attempt = cloneAndCompactPayload(publicPayload, mediaItems, 16_000);
  let envelope: PortablePayloadEnvelope;

  const buildEnvelope = async (
    comp: ReturnType<typeof cloneAndCompactPayload>
  ): Promise<PortablePayloadEnvelope> => {
    if (project.isPasswordProtected && passwordPlaintext) {
      const sealedEnvelope = await sealPortableJson(passwordPlaintext, {
        publicPayload: comp.compactPayload,
        mediaMap: comp.compactMediaMap,
      });
      return {
        v: 1,
        slug,
        projectId: project.id,
        title: project.title,
        celebrantName: project.celebrantName,
        isPasswordProtected: true,
        passwordHint: project.passwordHint || '',
        expiresAt: Number(project.expiresAt) || 0,
        themeSummary,
        sealedEnvelope,
      };
    }
    return {
      v: 1,
      slug,
      projectId: project.id,
      title: project.title,
      celebrantName: project.celebrantName,
      isPasswordProtected: false,
      expiresAt: Number(project.expiresAt) || 0,
      themeSummary,
      publicPayload: comp.compactPayload,
      mediaMap: comp.compactMediaMap,
    };
  };

  envelope = await buildEnvelope(attempt);
  let token = await compressText(JSON.stringify(envelope));

  // Keep hash link under 24,000 chars for reliable sharing across WhatsApp / browsers
  if (token.length > 24_000) {
    attempt = cloneAndCompactPayload(publicPayload, mediaItems, 0);
    envelope = await buildEnvelope(attempt);
    token = await compressText(JSON.stringify(envelope));
  }

  return { token, strippedLargeMedia: attempt.strippedLargeMedia };
}

export async function parsePortableShareToken(token: string): Promise<PortablePayloadEnvelope> {
  const raw = await decompressText(token);
  const parsed = JSON.parse(raw) as PortablePayloadEnvelope;
  if (!parsed || parsed.v !== 1 || !parsed.slug) {
    throw new Error('Invalid or corrupted birthday link.');
  }
  return parsed;
}

export function extractPortableTokenFromLocation(): string {
  const hash = window.location.hash || '';
  if (hash.startsWith('#w=')) {
    return hash.slice(3).trim();
  }
  const match = hash.match(/(?:^#|&)w=([^&]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}
