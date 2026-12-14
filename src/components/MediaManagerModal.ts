import {
  cropAndFilterImage,
  processImageUpload,
  readFileAsDataUrl,
} from '../services/mediaStorage';
import {
  deleteProjectMedia,
  listProjectMedia,
  saveProjectMedia,
} from '../services/projectService';
import { ImageFilterPreset, MediaItem } from '../types/studio';
import { createId, escapeHtml, formatBytes, normalizeDirectMediaUrl, safeUrl } from '../utils/sanitize';
import { showToast } from './Toast';

export interface MediaManagerOptions {
  projectId: string;
  ownerId: string;
  filterType?: 'all' | 'image' | 'audio' | 'video';
  onSelectMedia?: (item: MediaItem) => void;
}

export class MediaManagerModal {
  private modal: HTMLElement;
  private opts: MediaManagerOptions;
  private items: MediaItem[] = [];
  private activeFilter: 'all' | 'image' | 'audio' | 'video';
  private cropTarget: MediaItem | null = null;
  private cropState = { xPct: 0, yPct: 0, wPct: 100, hPct: 100, brightness: 100, contrast: 100, saturate: 100 };

  constructor(opts: MediaManagerOptions) {
    this.opts = opts;
    this.activeFilter = opts.filterType || 'all';
    this.modal = document.createElement('div');
    this.modal.className = 'fixed inset-0 z-[9980] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4';
    document.body.appendChild(this.modal);
    void this.init();
  }

  private async init(): Promise<void> {
    this.render();
    try {
      this.items = await listProjectMedia(this.opts.projectId, this.opts.ownerId);
    } catch {
      this.items = [];
    }
    this.render();
  }

  private close(): void {
    this.modal.remove();
  }

  private render(): void {
    const filtered = this.items.filter((it) => {
      if (this.activeFilter === 'all') return true;
      if (this.activeFilter === 'image') return it.mediaType === 'image' || it.mediaType === 'gif';
      return it.mediaType === this.activeFilter;
    });

    this.modal.innerHTML = `
      <div class="w-full max-w-5xl max-h-[90vh] bg-[#111319] border border-zinc-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-stone-100">
        <div class="px-6 py-4 border-b border-zinc-800 flex items-center justify-between gap-4">
          <div>
            <h2 class="text-lg font-semibold">Project Media Library</h2>
            <p class="text-xs text-zinc-400">Upload photos, GIFs, MP3 audio, MP4 videos, or crop & apply filters.</p>
          </div>
          <button data-close class="px-3.5 py-1.5 rounded-lg border border-zinc-700 text-xs font-medium hover:bg-zinc-800">Close</button>
        </div>

        <div class="px-6 py-3 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-3 bg-zinc-950/50">
          <div class="flex items-center gap-1 p-1 rounded-lg bg-zinc-900">
            ${(['all', 'image', 'audio', 'video'] as const)
              .map(
                (t) => `<button data-tab="${t}" class="px-3 py-1.5 rounded-md text-xs font-medium capitalize ${
                  this.activeFilter === t ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-zinc-100'
                }">${t}</button>`
              )
              .join('')}
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <label class="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold cursor-pointer whitespace-nowrap">
              Upload Files
              <input data-file-upload type="file" multiple accept="image/*,audio/*,video/*" class="hidden" />
            </label>
            <button data-add-url-btn class="px-3.5 py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs font-medium whitespace-nowrap">
              Add Media URL
            </button>
          </div>
        </div>

        <div data-url-drawer class="hidden px-6 py-3 bg-zinc-900/70 border-b border-zinc-800">
          <form data-url-form class="flex flex-wrap items-center gap-2">
            <input name="name" required placeholder="Label (e.g., Birthday Song)" class="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs flex-1 min-w-[140px]" />
            <select name="mediaType" class="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs">
              <option value="image">Image / GIF</option>
              <option value="audio">Audio URL</option>
              <option value="video">Video / YouTube URL</option>
            </select>
            <input name="url" required placeholder="https://..." class="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs flex-[2] min-w-[220px]" />
            <button type="submit" class="px-4 py-2 rounded-lg bg-amber-500 text-zinc-950 text-xs font-semibold">Save URL</button>
          </form>
        </div>

        <div class="flex-1 overflow-y-auto p-6">
          ${
            this.cropTarget
              ? this.renderCropEditor(this.cropTarget)
              : filtered.length === 0
              ? `<div class="py-16 text-center border border-dashed border-zinc-800 rounded-xl space-y-2">
                   <p class="text-sm font-medium text-zinc-300">No media items in this category yet</p>
                   <p class="text-xs text-zinc-500">Upload images, GIFs, audio MP3, or videos from your device.</p>
                 </div>`
              : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                   ${filtered.map((item) => this.renderMediaCard(item)).join('')}
                 </div>`
          }
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private renderMediaCard(item: MediaItem): string {
    const kind = item.mediaType === 'gif' ? 'image' : item.mediaType;
    const src = item.dataUrl ? safeUrl(item.dataUrl) : normalizeDirectMediaUrl(item.externalUrl, kind);
    return `
      <div class="rounded-xl border border-zinc-800 bg-zinc-950/80 overflow-hidden flex flex-col">
        <div class="aspect-[4/3] bg-black/50 flex items-center justify-center overflow-hidden">
          ${
            item.mediaType === 'image' || item.mediaType === 'gif'
              ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(item.name)}" class="w-full h-full object-cover" />`
              : item.mediaType === 'audio'
              ? `<div class="p-4 w-full text-center space-y-2">
                   <div class="text-xs uppercase tracking-wider text-amber-400">Audio Track</div>
                   <audio controls src="${escapeHtml(src)}" class="w-full h-8"></audio>
                 </div>`
              : `<div class="p-4 w-full text-center space-y-2">
                   <div class="text-xs uppercase tracking-wider text-sky-400">Video Asset</div>
                   ${src.includes('youtube') || src.includes('youtu.be') ? `<p class="text-xs text-zinc-400 truncate">${escapeHtml(src)}</p>` : `<video controls src="${escapeHtml(src)}" class="w-full max-h-36 rounded"></video>`}
                 </div>`
          }
        </div>
        <div class="p-3 space-y-2.5 flex-1 flex flex-col justify-between">
          <div>
            <div class="text-xs font-medium truncate">${escapeHtml(item.name)}</div>
            <div class="text-[11px] text-zinc-500">${escapeHtml(item.mediaType.toUpperCase())} · ${formatBytes(item.sizeBytes)}</div>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            ${
              this.opts.onSelectMedia
                ? `<button data-use="${escapeHtml(item.id)}" class="flex-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold">Use</button>`
                : ''
            }
            ${
              item.mediaType === 'image'
                ? `<button data-crop="${escapeHtml(item.id)}" class="px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs">Crop</button>`
                : ''
            }
            <button data-del="${escapeHtml(item.id)}" class="px-2.5 py-1.5 rounded-lg border border-zinc-800 text-rose-400 hover:bg-rose-950/50 text-xs">Delete</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderCropEditor(item: MediaItem): string {
    const src = safeUrl(item.dataUrl || item.externalUrl);
    const c = this.cropState;
    return `
      <div class="space-y-5">
        <div class="flex items-center justify-between">
          <h3 class="text-base font-semibold">Crop & Filter: ${escapeHtml(item.name)}</h3>
          <button data-crop-cancel class="px-3 py-1.5 rounded-lg border border-zinc-700 text-xs">Back to Library</button>
        </div>
        <div class="grid md:grid-cols-12 gap-6 items-start">
          <div class="md:col-span-7 bg-black/60 rounded-xl p-4 border border-zinc-800 flex items-center justify-center">
            <img data-crop-preview src="${escapeHtml(src)}" alt="Crop preview" class="max-h-80 rounded-lg object-contain"
              style="filter: brightness(${c.brightness}%) contrast(${c.contrast}%) saturate(${c.saturate}%)" />
          </div>
          <div class="md:col-span-5 space-y-4 bg-zinc-950 p-4 rounded-xl border border-zinc-800 text-xs">
            <label class="block space-y-1">
              <span>Crop Left (${c.xPct}%)</span>
              <input data-cs="xPct" type="range" min="0" max="60" value="${c.xPct}" class="w-full accent-amber-500" />
            </label>
            <label class="block space-y-1">
              <span>Crop Top (${c.yPct}%)</span>
              <input data-cs="yPct" type="range" min="0" max="60" value="${c.yPct}" class="w-full accent-amber-500" />
            </label>
            <label class="block space-y-1">
              <span>Width (${c.wPct}%)</span>
              <input data-cs="wPct" type="range" min="20" max="100" value="${c.wPct}" class="w-full accent-amber-500" />
            </label>
            <label class="block space-y-1">
              <span>Height (${c.hPct}%)</span>
              <input data-cs="hPct" type="range" min="20" max="100" value="${c.hPct}" class="w-full accent-amber-500" />
            </label>
            <label class="block space-y-1">
              <span>Brightness (${c.brightness}%)</span>
              <input data-cs="brightness" type="range" min="60" max="150" value="${c.brightness}" class="w-full accent-amber-500" />
            </label>
            <label class="block space-y-1">
              <span>Contrast (${c.contrast}%)</span>
              <input data-cs="contrast" type="range" min="60" max="150" value="${c.contrast}" class="w-full accent-amber-500" />
            </label>
            <label class="block space-y-1">
              <span>Saturation (${c.saturate}%)</span>
              <input data-cs="saturate" type="range" min="0" max="180" value="${c.saturate}" class="w-full accent-amber-500" />
            </label>
            <button data-crop-save class="w-full py-2.5 rounded-lg bg-amber-500 text-zinc-950 font-semibold">Save Edited Copy</button>
          </div>
        </div>
      </div>
    `;
  }

  private bindEvents(): void {
    this.modal.querySelector('[data-close]')?.addEventListener('click', () => this.close());

    this.modal.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeFilter = btn.dataset.tab as MediaManagerModal['activeFilter'];
        this.cropTarget = null;
        this.render();
      });
    });

    this.modal.querySelector('[data-add-url-btn]')?.addEventListener('click', () => {
      this.modal.querySelector('[data-url-drawer]')?.classList.toggle('hidden');
    });

    this.modal.querySelector<HTMLFormElement>('[data-url-form]')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const name = String(fd.get('name') || 'External Media').trim();
      const mediaType = String(fd.get('mediaType') || 'image') as MediaItem['mediaType'];
      const url = normalizeDirectMediaUrl(
        String(fd.get('url') || ''),
        mediaType === 'gif' ? 'image' : mediaType
      );
      if (!url) {
        showToast('Please enter a valid http(s) URL.', 'error');
        return;
      }
      const item: MediaItem = {
        id: createId('med'),
        ownerId: this.opts.ownerId,
        projectId: this.opts.projectId,
        name,
        mediaType,
        mimeType: mediaType === 'audio' ? 'audio/mpeg' : mediaType === 'video' ? 'video/mp4' : 'image/jpeg',
        sizeBytes: 0,
        dataUrl: '',
        externalUrl: url,
        filters: { brightness: 100, contrast: 100, saturate: 100, preset: 'none' },
        createdAt: new Date().toISOString(),
      };
      await saveProjectMedia(item);
      this.items.unshift(item);
      showToast('Media URL added to project library.', 'success');
      this.render();
    });

    this.modal.querySelector<HTMLInputElement>('[data-file-upload]')?.addEventListener('change', async (e) => {
      const files = Array.from((e.target as HTMLInputElement).files || []);
      if (files.length === 0) return;

      for (const file of files) {
        try {
          let mediaType: MediaItem['mediaType'] = 'image';
          let dataUrl = '';
          let mimeType = file.type || 'application/octet-stream';
          let sizeBytes = file.size;

          if (file.type === 'image/gif') {
            mediaType = 'gif';
            dataUrl = await readFileAsDataUrl(file);
            sizeBytes = dataUrl.length;
          } else if (file.type.startsWith('image/')) {
            mediaType = 'image';
            const processed = await processImageUpload(file);
            dataUrl = processed.dataUrl;
            mimeType = processed.mimeType;
            sizeBytes = processed.sizeBytes;
          } else if (file.type.startsWith('audio/')) {
            mediaType = 'audio';
            dataUrl = await readFileAsDataUrl(file);
          } else if (file.type.startsWith('video/')) {
            mediaType = 'video';
            dataUrl = await readFileAsDataUrl(file);
          } else {
            showToast(`Unsupported file type: ${file.name}`, 'error');
            continue;
          }

          const item: MediaItem = {
            id: createId('med'),
            ownerId: this.opts.ownerId,
            projectId: this.opts.projectId,
            name: file.name.slice(0, 140),
            mediaType,
            mimeType,
            sizeBytes,
            dataUrl,
            externalUrl: '',
            filters: { brightness: 100, contrast: 100, saturate: 100, preset: 'none' as ImageFilterPreset },
            createdAt: new Date().toISOString(),
          };
          await saveProjectMedia(item);
          this.items.unshift(item);
        } catch (err) {
          console.error(err);
          showToast(`Failed to upload ${file.name}`, 'error');
        }
      }
      showToast('Media uploaded to project library.', 'success');
      this.render();
    });

    this.modal.querySelectorAll<HTMLButtonElement>('[data-use]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = this.items.find((i) => i.id === btn.dataset.use);
        if (found) {
          this.opts.onSelectMedia?.(found);
          this.close();
        }
      });
    });

    this.modal.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.del || '';
        await deleteProjectMedia(this.opts.projectId, id);
        this.items = this.items.filter((i) => i.id !== id);
        showToast('Media removed.', 'info');
        this.render();
      });
    });

    this.modal.querySelectorAll<HTMLButtonElement>('[data-crop]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = this.items.find((i) => i.id === btn.dataset.crop);
        if (found) {
          this.cropTarget = found;
          this.cropState = { xPct: 0, yPct: 0, wPct: 100, hPct: 100, brightness: 100, contrast: 100, saturate: 100 };
          this.render();
        }
      });
    });

    this.modal.querySelector('[data-crop-cancel]')?.addEventListener('click', () => {
      this.cropTarget = null;
      this.render();
    });

    this.modal.querySelectorAll<HTMLInputElement>('[data-cs]').forEach((input) => {
      input.addEventListener('input', () => {
        const key = input.dataset.cs as keyof typeof this.cropState;
        this.cropState[key] = Number(input.value);
        const preview = this.modal.querySelector<HTMLImageElement>('[data-crop-preview]');
        if (preview) {
          preview.style.filter = `brightness(${this.cropState.brightness}%) contrast(${this.cropState.contrast}%) saturate(${this.cropState.saturate}%)`;
        }
      });
    });

    this.modal.querySelector('[data-crop-save]')?.addEventListener('click', async () => {
      if (!this.cropTarget) return;
      try {
        const src = this.cropTarget.dataUrl || this.cropTarget.externalUrl;
        const editedUrl = await cropAndFilterImage(src, this.cropState, this.cropState);
        const newItem: MediaItem = {
          id: createId('med'),
          ownerId: this.opts.ownerId,
          projectId: this.opts.projectId,
          name: `${this.cropTarget.name.replace(/\.[^.]+$/, '')}-edited.jpg`,
          mediaType: 'image',
          mimeType: 'image/jpeg',
          sizeBytes: editedUrl.length,
          dataUrl: editedUrl,
          externalUrl: '',
          filters: {
            brightness: this.cropState.brightness,
            contrast: this.cropState.contrast,
            saturate: this.cropState.saturate,
            preset: 'none',
          },
          createdAt: new Date().toISOString(),
        };
        await saveProjectMedia(newItem);
        this.items.unshift(newItem);
        this.cropTarget = null;
        showToast('Cropped & filtered copy saved!', 'success');
        this.render();
      } catch {
        showToast('Unable to crop external CORS image directly. Upload the image file to crop it.', 'error');
      }
    });
  }
}
