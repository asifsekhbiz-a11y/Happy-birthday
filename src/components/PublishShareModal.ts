import QRCode from 'qrcode';
import {
  listProjectMedia,
  publishProjectToLive,
  saveProjectToCloud,
  unpublishProject,
} from '../services/projectService';
import { BirthdayProject, StudioUser } from '../types/studio';
import { escapeHtml, slugify } from '../utils/sanitize';
import { showToast } from './Toast';

export interface PublishModalOptions {
  user: StudioUser;
  project: BirthdayProject;
  onUpdated: (project: BirthdayProject) => void;
}

export class PublishShareModal {
  private modal: HTMLElement;
  private opts: PublishModalOptions;
  private qrSvg = '';
  private liveUrl = '';
  private sharedOriginUrl = '';
  private strippedLargeMediaNote = false;

  constructor(opts: PublishModalOptions) {
    this.opts = opts;
    this.updateUrls(slugify(opts.project.slug || opts.project.title), opts.project.publishedShareUrl);
    this.modal = document.createElement('div');
    this.modal.className = 'fixed inset-0 z-[9980] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4';
    document.body.appendChild(this.modal);
    this.render();
    if (opts.project.status === 'published') {
      void this.loadQr();
    }
  }

  private updateUrls(slug: string, explicitLiveUrl?: string): void {
    const origin = window.location.origin;
    let hashPart = '';
    if (explicitLiveUrl) {
      const idx = explicitLiveUrl.indexOf('#');
      if (idx >= 0) hashPart = explicitLiveUrl.slice(idx);
    } else if (this.liveUrl.includes('#w=')) {
      const idx = this.liveUrl.indexOf('#');
      if (idx >= 0) hashPart = this.liveUrl.slice(idx);
    }

    this.liveUrl = `${origin}/birthday/${slug}${hashPart}`;
    if (origin.includes('ais-dev-')) {
      this.sharedOriginUrl = `${origin.replace('ais-dev-', 'ais-pre-')}/birthday/${slug}${hashPart}`;
    } else {
      this.sharedOriginUrl = this.liveUrl;
    }
  }

  private close(): void {
    this.modal.remove();
  }

  private async loadQr(): Promise<void> {
    const targetUrl = this.sharedOriginUrl || this.liveUrl;
    if (!targetUrl) return;
    let svg = '';
    if (!targetUrl.includes('#w=') && targetUrl.length <= 500) {
      try {
        const ctrl = new AbortController();
        const t = window.setTimeout(() => ctrl.abort(), 2500);
        const res = await fetch('/api/qr', {
          method: 'POST',
          signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl }),
        });
        window.clearTimeout(t);
        if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
          const data = (await res.json()) as { svg?: string };
          svg = data.svg || '';
        }
      } catch {
        // fallback to browser QR generation
      }
    }

    if (!svg) {
      try {
        svg = await QRCode.toString(targetUrl, {
          type: 'svg',
          margin: 2,
          width: 240,
          color: { dark: '#111827', light: '#FFFFFF' },
        });
      } catch {
        const qrBox = this.modal.querySelector('[data-qr-box]');
        if (qrBox) {
          qrBox.textContent = 'Copy link above';
        }
        return;
      }
    }

    this.qrSvg = svg;
    const qrBox = this.modal.querySelector('[data-qr-box]');
    if (qrBox && this.qrSvg) {
      qrBox.innerHTML = this.qrSvg;
    }
  }

  private render(): void {
    const p = this.opts.project;
    const expiryDateValue = p.expiresAt ? new Date(p.expiresAt).toISOString().slice(0, 10) : '';
    const isPublished = p.status === 'published';
    const isDevHost = window.location.origin.includes('ais-dev-');

    this.modal.innerHTML = `
      <div class="w-full max-w-2xl max-h-[92vh] bg-[#111319] border border-zinc-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-stone-100">
        <div class="px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div>
            <h2 class="text-lg font-semibold">Publish & Secure Share Settings</h2>
            <p class="text-xs text-zinc-400">Your Studio stays 100% private. Visitors only see the published birthday page.</p>
          </div>
          <button data-close class="px-3 py-1.5 rounded-lg border border-zinc-700 text-xs hover:bg-zinc-800">Close</button>
        </div>

        <div class="flex-1 overflow-y-auto p-6 space-y-6 text-sm">
          <div class="grid sm:grid-cols-2 gap-4">
            <label class="block space-y-1.5">
              <span class="text-xs font-medium text-zinc-300">Custom URL Slug</span>
              <input data-field="slug" type="text" value="${escapeHtml(p.slug)}"
                class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-xs font-mono" />
            </label>
            <label class="block space-y-1.5">
              <span class="text-xs font-medium text-zinc-300">Visibility</span>
              <select data-field="visibility" class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-xs">
                <option value="public" ${p.visibility === 'public' ? 'selected' : ''}>Public Live Link</option>
                <option value="private" ${p.visibility === 'private' ? 'selected' : ''}>Private (Link Disabled)</option>
              </select>
            </label>
          </div>

          <div class="grid sm:grid-cols-2 gap-4">
            <label class="block space-y-1.5">
              <span class="text-xs font-medium text-zinc-300">Link Expiry Date (Optional)</span>
              <input data-field="expiresAt" type="date" value="${escapeHtml(expiryDateValue)}"
                class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-xs" />
            </label>
            <div class="flex items-end pb-1">
              <label class="flex items-center gap-2.5 cursor-pointer select-none">
                <input data-field="isPasswordProtected" type="checkbox" ${p.isPasswordProtected ? 'checked' : ''} class="w-4 h-4 accent-amber-500 rounded" />
                <span class="text-xs font-medium text-zinc-200">Enable Server-Side Password Protection</span>
              </label>
            </div>
          </div>

          <div data-pw-box class="${p.isPasswordProtected ? '' : 'hidden'} p-4 rounded-xl border border-amber-500/30 bg-amber-950/15 space-y-3">
            <p class="text-xs text-amber-200/90">
              Your birthday content and photos are encrypted with AES-256-GCM before saving and verified strictly on the server.
            </p>
            <div class="grid sm:grid-cols-2 gap-3">
              <label class="block space-y-1">
                <span class="text-xs text-zinc-300">Set / Update Password</span>
                <input data-pw-input type="password" placeholder="Min 3 characters..." autocomplete="new-password"
                  class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs" />
              </label>
              <label class="block space-y-1">
                <span class="text-xs text-zinc-300">Password Hint (Optional)</span>
                <input data-field="passwordHint" type="text" value="${escapeHtml(p.passwordHint)}" placeholder="e.g., Our anniversary month"
                  class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs" />
              </label>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-3 pt-2 border-t border-zinc-800">
            <button data-publish-btn class="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs whitespace-nowrap">
              ${isPublished ? 'Republish Live Changes' : 'Publish Website'}
            </button>
            ${
              isPublished
                ? `<button data-unpublish-btn class="px-4 py-2.5 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs font-medium whitespace-nowrap">Unpublish</button>`
                : ''
            }
          </div>

          ${
            isPublished
              ? `<div class="rounded-2xl border border-zinc-800 bg-zinc-950/90 p-5 space-y-4">
                   <div class="flex items-center justify-between gap-2">
                     <span class="text-xs font-semibold uppercase tracking-wider text-emerald-400">Live Birthday Link Ready</span>
                     <div class="flex items-center gap-3">
                       <a href="${escapeHtml(this.liveUrl)}" target="_blank" rel="noopener noreferrer" class="text-xs text-amber-400 hover:underline">Open in New Tab</a>
                     </div>
                   </div>
                   <div class="space-y-2">
                     <div class="flex items-center gap-2">
                       <input data-live-url-input readonly value="${escapeHtml(this.sharedOriginUrl)}" class="flex-1 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-mono text-zinc-300" />
                       <button data-copy-link class="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium whitespace-nowrap">Copy Link</button>
                     </div>
                     ${
                       isDevHost
                         ? `<p class="text-[11px] text-zinc-400 leading-relaxed">
                              Note: Use the shared URL above (<span class="font-mono text-zinc-300">ais-pre-...</span>) or publish this app via AI Studio Share/Publish so friends without developer access can open the link directly.
                            </p>`
                         : p.publishMode === 'static'
                         ? `<p class="text-[11px] text-zinc-400 leading-relaxed">
                              ${
                                this.strippedLargeMediaNote
                                  ? 'Static portable link ready! Large uploaded files cannot fit inside a serverless URL — paste direct image/MP3 URLs for friends on other devices.'
                                  : 'Static portable link ready! Share the full URL above with anyone on any device.'
                              }
                            </p>`
                         : ''
                     }
                   </div>
                   <div class="flex flex-wrap items-center gap-2">
                     <a target="_blank" rel="noopener noreferrer" href="https://wa.me/?text=${encodeURIComponent(`You have a special birthday surprise waiting: ${this.sharedOriginUrl}`)}"
                       class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs">WhatsApp Share</a>
                     <a target="_blank" rel="noopener noreferrer" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(this.sharedOriginUrl)}"
                       class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs">Facebook Share</a>
                     <a target="_blank" rel="noopener noreferrer" href="https://t.me/share/url?url=${encodeURIComponent(this.sharedOriginUrl)}&text=${encodeURIComponent('Open your birthday surprise!')}"
                       class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs">Telegram Share</a>
                   </div>
                   <div class="flex items-center gap-4 pt-2">
                     <div data-qr-box class="w-28 h-28 rounded-xl bg-white p-1.5 flex items-center justify-center overflow-hidden text-zinc-900 text-[10px]">Loading QR...</div>
                     <div class="space-y-1 text-xs text-zinc-400">
                       <p class="font-medium text-zinc-200">Scannable QR Code</p>
                       <p>Print on a greeting card or send as an image so guests can scan straight to the celebration.</p>
                     </div>
                   </div>
                 </div>`
              : ''
          }
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private bindEvents(): void {
    const p = this.opts.project;
    this.modal.querySelector('[data-close]')?.addEventListener('click', () => this.close());

    this.modal.querySelector<HTMLInputElement>('[data-field="isPasswordProtected"]')?.addEventListener('change', (e) => {
      p.isPasswordProtected = (e.target as HTMLInputElement).checked;
      this.modal.querySelector('[data-pw-box]')?.classList.toggle('hidden', !p.isPasswordProtected);
    });

    this.modal.querySelector<HTMLInputElement>('[data-field="slug"]')?.addEventListener('input', (e) => {
      p.slug = slugify((e.target as HTMLInputElement).value);
      this.updateUrls(p.slug);
      const urlInput = this.modal.querySelector<HTMLInputElement>('[data-live-url-input]');
      if (urlInput) urlInput.value = this.sharedOriginUrl;
    });

    this.modal.querySelector<HTMLSelectElement>('[data-field="visibility"]')?.addEventListener('change', (e) => {
      p.visibility = (e.target as HTMLSelectElement).value as 'public' | 'private';
    });

    this.modal.querySelector<HTMLInputElement>('[data-field="expiresAt"]')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLInputElement).value;
      p.expiresAt = val ? new Date(`${val}T23:59:59`).getTime() : 0;
    });

    this.modal.querySelector<HTMLInputElement>('[data-field="passwordHint"]')?.addEventListener('input', (e) => {
      p.passwordHint = (e.target as HTMLInputElement).value.slice(0, 200);
    });

    this.modal.querySelector('[data-publish-btn]')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget as HTMLButtonElement;
      const pwInput = this.modal.querySelector<HTMLInputElement>('[data-pw-input]');
      const passwordPlain = pwInput?.value || '';
      if (p.isPasswordProtected && passwordPlain.length < 3) {
        showToast('Please enter a password (at least 3 characters) to seal your protected site.', 'error');
        pwInput?.focus();
        return;
      }

      btn.disabled = true;
      btn.textContent = 'Publishing...';
      try {
        await saveProjectToCloud(p);
        const media = await listProjectMedia(p.id, this.opts.user.uid);
        const result = await publishProjectToLive(this.opts.user, p, media, passwordPlain);
        this.strippedLargeMediaNote = result.strippedLargeMedia;
        this.updateUrls(result.slug, result.liveUrl);
        this.opts.onUpdated(p);
        showToast('Birthday website published live!', 'success');
        this.render();
        await this.loadQr();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Publishing failed.', 'error');
        btn.disabled = false;
        btn.textContent = p.status === 'published' ? 'Republish Live Changes' : 'Publish Website';
      }
    });

    this.modal.querySelector('[data-unpublish-btn]')?.addEventListener('click', async () => {
      try {
        await unpublishProject(p);
        this.opts.onUpdated(p);
        showToast('Website unpublished and set back to draft.', 'info');
        this.render();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to unpublish.', 'error');
      }
    });

    this.modal.querySelector('[data-copy-link]')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this.sharedOriginUrl);
        showToast('Live birthday link copied!', 'success');
      } catch {
        showToast('Copy the URL from the box above.', 'info');
      }
    });
  }
}
