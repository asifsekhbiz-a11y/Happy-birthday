import { ImageFilterPreset, MediaItem } from '../types/studio';

const DB_NAME = 'luxury_birthday_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'media_blobs';

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveMediaToIndexedDb(item: MediaItem): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IndexedDB save warning:', err);
  }
}

export async function getProjectMediaFromIndexedDb(projectId: string): Promise<MediaItem[]> {
  try {
    const dbPromise = openMediaDb().then(
      (db) =>
        new Promise<MediaItem[]>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).getAll();
          req.onsuccess = () => {
            const all = (req.result || []) as MediaItem[];
            resolve(all.filter((m) => m.projectId === projectId));
          };
          req.onerror = () => reject(req.error);
        })
    );
    const timeoutPromise = new Promise<MediaItem[]>((resolve) =>
      window.setTimeout(() => resolve([]), 2500)
    );
    return await Promise.race([dbPromise, timeoutPromise]);
  } catch {
    return [];
  }
}

export async function deleteMediaFromIndexedDb(id: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

// Read File as Data URL
export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Compress & resize images with Canvas so they fit cleanly in Firestore & load instantaneously
export async function processImageUpload(
  file: File,
  maxDimension = 1400,
  quality = 0.84
): Promise<{ dataUrl: string; sizeBytes: number; mimeType: string }> {
  if (file.type === 'image/gif') {
    const dataUrl = await readFileAsDataUrl(file);
    return { dataUrl, sizeBytes: dataUrl.length, mimeType: 'image/gif' };
  }

  const rawUrl = await readFileAsDataUrl(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        const scale = Math.min(maxDimension / width, maxDimension / height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl: rawUrl, sizeBytes: rawUrl.length, mimeType: file.type || 'image/jpeg' });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const outMime = 'image/webp';
      let outUrl = canvas.toDataURL(outMime, quality);
      if (outUrl.length > 520_000) {
        outUrl = canvas.toDataURL('image/jpeg', 0.72);
      }
      resolve({
        dataUrl: outUrl,
        sizeBytes: outUrl.length,
        mimeType: outUrl.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg',
      });
    };
    img.onerror = () => reject(new Error('Failed to decode image file.'));
    img.src = rawUrl;
  });
}

export async function cropAndFilterImage(
  src: string,
  cropRect: { xPct: number; yPct: number; wPct: number; hPct: number },
  filters: { brightness: number; contrast: number; saturate: number }
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const sx = Math.max(0, Math.round((cropRect.xPct / 100) * img.width));
      const sy = Math.max(0, Math.round((cropRect.yPct / 100) * img.height));
      const sw = Math.max(20, Math.round((cropRect.wPct / 100) * img.width));
      const sh = Math.max(20, Math.round((cropRect.hPct / 100) * img.height));

      const maxOut = 1200;
      const scale = Math.min(1, maxOut / Math.max(sw, sh));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(sw * scale);
      canvas.height = Math.round(sh * scale);

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas unavailable'));
        return;
      }
      ctx.filter = `brightness(${filters.brightness}%) contrast(${filters.contrast}%) saturate(${filters.saturate}%)`;
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Unable to load image for cropping.'));
    img.src = src;
  });
}

export function getCssFilterForPreset(preset: ImageFilterPreset): string {
  switch (preset) {
    case 'warm':
      return 'sepia(0.18) saturate(1.22) brightness(1.04)';
    case 'noir':
      return 'grayscale(1) contrast(1.18)';
    case 'vintage':
      return 'sepia(0.38) contrast(0.95) brightness(0.98)';
    case 'vivid':
      return 'saturate(1.38) contrast(1.08)';
    case 'soft':
      return 'brightness(1.06) contrast(0.92) saturate(0.92)';
    default:
      return 'none';
  }
}

// --- Built-In Royalty-Free Web Audio API Birthday Synth Engine ---
interface NoteStep {
  freq: number;
  dur: number;
}

const SYNTH_SONGS: Record<string, { tempoMs: number; wave: OscillatorType; notes: NoteStep[] }> = {
  'music-box': {
    tempoMs: 420,
    wave: 'sine',
    notes: [
      { freq: 392.0, dur: 0.75 }, // G4
      { freq: 392.0, dur: 0.25 },
      { freq: 440.0, dur: 1.0 },  // A4
      { freq: 392.0, dur: 1.0 },  // G4
      { freq: 523.25, dur: 1.0 }, // C5
      { freq: 493.88, dur: 2.0 }, // B4
      { freq: 392.0, dur: 0.75 },
      { freq: 392.0, dur: 0.25 },
      { freq: 440.0, dur: 1.0 },
      { freq: 392.0, dur: 1.0 },
      { freq: 587.33, dur: 1.0 }, // D5
      { freq: 523.25, dur: 2.0 }, // C5
      { freq: 392.0, dur: 0.75 },
      { freq: 392.0, dur: 0.25 },
      { freq: 783.99, dur: 1.0 }, // G5
      { freq: 659.25, dur: 1.0 }, // E5
      { freq: 523.25, dur: 1.0 }, // C5
      { freq: 493.88, dur: 1.0 }, // B4
      { freq: 440.0, dur: 1.5 },  // A4
      { freq: 698.46, dur: 0.75 }, // F5
      { freq: 698.46, dur: 0.25 },
      { freq: 659.25, dur: 1.0 }, // E5
      { freq: 523.25, dur: 1.0 }, // C5
      { freq: 587.33, dur: 1.0 }, // D5
      { freq: 523.25, dur: 2.2 }, // C5
    ],
  },
  'champagne-waltz': {
    tempoMs: 460,
    wave: 'triangle',
    notes: [
      { freq: 261.63, dur: 1 }, { freq: 329.63, dur: 1 }, { freq: 392.0, dur: 1 },
      { freq: 523.25, dur: 2 }, { freq: 493.88, dur: 1 },
      { freq: 440.0, dur: 1 }, { freq: 392.0, dur: 1 }, { freq: 329.63, dur: 1 },
      { freq: 293.66, dur: 3 },
      { freq: 349.23, dur: 1 }, { freq: 440.0, dur: 1 }, { freq: 523.25, dur: 1 },
      { freq: 493.88, dur: 2 }, { freq: 392.0, dur: 1 },
      { freq: 329.63, dur: 1.5 }, { freq: 293.66, dur: 1.5 }, { freq: 261.63, dur: 3 },
    ],
  },
  'celestial-piano': {
    tempoMs: 520,
    wave: 'sine',
    notes: [
      { freq: 440.0, dur: 1 }, { freq: 523.25, dur: 1 }, { freq: 659.25, dur: 1.5 },
      { freq: 587.33, dur: 0.5 }, { freq: 523.25, dur: 2 },
      { freq: 392.0, dur: 1 }, { freq: 493.88, dur: 1 }, { freq: 587.33, dur: 2 },
      { freq: 349.23, dur: 1 }, { freq: 440.0, dur: 1 }, { freq: 523.25, dur: 2 },
      { freq: 329.63, dur: 1.5 }, { freq: 392.0, dur: 1.5 }, { freq: 440.0, dur: 3 },
    ],
  },
  'party-synth': {
    tempoMs: 320,
    wave: 'triangle',
    notes: [
      { freq: 523.25, dur: 0.8 }, { freq: 587.33, dur: 0.8 }, { freq: 659.25, dur: 0.8 },
      { freq: 783.99, dur: 1.6 }, { freq: 659.25, dur: 0.8 }, { freq: 783.99, dur: 1.6 },
      { freq: 880.0, dur: 1.0 }, { freq: 783.99, dur: 1.0 }, { freq: 659.25, dur: 1.0 },
      { freq: 523.25, dur: 2.0 },
    ],
  },
};

export class BirthdayAudioEngine {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private timer: number | null = null;
  private htmlAudio: HTMLAudioElement | null = null;
  private isPlaying = false;
  private volume = 0.65;
  private loop = true;
  private currentPreset = 'music-box';
  private stepIdx = 0;

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(this.volume * 0.25, this.ctx.currentTime, 0.05);
    }
    if (this.htmlAudio) {
      this.htmlAudio.volume = this.volume;
    }
  }

  public setLoop(loop: boolean): void {
    this.loop = loop;
    if (this.htmlAudio) {
      this.htmlAudio.loop = loop;
    }
  }

  public playSynth(preset = 'music-box', onEnded?: () => void): void {
    this.stop();
    this.currentPreset = SYNTH_SONGS[preset] ? preset : 'music-box';
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = this.volume * 0.25;
    this.gainNode.connect(this.ctx.destination);

    this.isPlaying = true;
    this.stepIdx = 0;

    const scheduleNext = () => {
      if (!this.isPlaying || !this.ctx || !this.gainNode) return;
      const song = SYNTH_SONGS[this.currentPreset];
      if (this.stepIdx >= song.notes.length) {
        if (this.loop) {
          this.stepIdx = 0;
        } else {
          this.stop();
          onEnded?.();
          return;
        }
      }
      const step = song.notes[this.stepIdx++];
      const osc = this.ctx.createOscillator();
      const noteGain = this.ctx.createGain();
      osc.type = song.wave;
      osc.frequency.value = step.freq;

      const now = this.ctx.currentTime;
      const durSec = (step.dur * song.tempoMs) / 1000;
      noteGain.gain.setValueAtTime(0.001, now);
      noteGain.gain.exponentialRampToValueAtTime(1.0, now + 0.03);
      noteGain.gain.exponentialRampToValueAtTime(0.001, now + durSec * 0.92);

      osc.connect(noteGain);
      noteGain.connect(this.gainNode);
      osc.start(now);
      osc.stop(now + durSec);

      this.timer = window.setTimeout(scheduleNext, step.dur * song.tempoMs);
    };

    scheduleNext();
  }

  public async playAudioUrl(url: string, onEnded?: () => void): Promise<void> {
    this.stop();
    const audio = new Audio(url);
    audio.volume = this.volume;
    audio.loop = this.loop;
    audio.onended = () => {
      if (!this.loop) {
        this.isPlaying = false;
        onEnded?.();
      }
    };
    this.htmlAudio = audio;
    try {
      await audio.play();
      this.isPlaying = true;
    } catch (err) {
      this.isPlaying = false;
      this.htmlAudio = null;
      throw err;
    }
  }

  public stop(): void {
    this.isPlaying = false;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.htmlAudio) {
      this.htmlAudio.pause();
      this.htmlAudio.currentTime = 0;
      this.htmlAudio = null;
    }
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }
}

export const birthdayAudioEngine = new BirthdayAudioEngine();
