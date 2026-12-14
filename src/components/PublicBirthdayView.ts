import { getProjectMediaFromIndexedDb } from '../services/mediaStorage';
import { getLocalPublishedEnvelope } from '../services/projectService';
import { BirthdayProject } from '../types/studio';
import {
  extractPortableTokenFromLocation,
  parsePortableShareToken,
  PortablePayloadEnvelope,
  unsealPortableJson,
} from '../utils/portableShare';
import { escapeHtml } from '../utils/sanitize';
import { BirthdayWebsiteRenderer } from './BirthdayRenderer';

interface PublicMetaResponse {
  slug: string;
  title: string;
  celebrantName: string;
  isPasswordProtected: boolean;
  passwordHint?: string;
  themeSummary?: {
    bgColor?: string;
    bgGradient?: string;
    surfaceColor?: string;
    textColor?: string;
    buttonColor?: string;
    buttonTextColor?: string;
    accentColor?: string;
    displayFont?: string;
  };
  publicPayload?: {
    title: string;
    celebrantName: string;
    celebrantAge: number;
    birthdayDate: string;
    themeConfig: BirthdayProject['themeConfig'];
    settings: BirthdayProject['settings'];
    sections: BirthdayProject['sections'];
  };
  error?: string;
}

export class PublicBirthdayView {
  private root: HTMLElement;
  private slug: string;
  private renderer: BirthdayWebsiteRenderer | null = null;
  private unlockToken = '';
  private portableEnvelope: PortablePayloadEnvelope | null = null;
  private portableMediaMap: Record<string, string> = {};

  constructor(root: HTMLElement, slug: string) {
    this.root = root;
    this.slug = slug;
    void this.load();
  }

  public destroy(): void {
    this.renderer?.destroy();
    this.renderer = null;
  }

  private async load(): Promise<void> {
    this.root.innerHTML = `
      <div class="min-h-screen flex flex-col items-center justify-center bg-[#09090D] text-stone-100 p-6 text-center space-y-4">
        <div class="w-10 h-10 rounded-full border-2 border-amber-400/30 border-t-amber-400 animate-spin"></div>
        <p class="text-sm text-stone-400 tracking-wide">Opening your birthday celebration...</p>
      </div>
    `;

    try {
      let data: PublicMetaResponse | null = null;
      let serverResponded = false;

      const hashTokenPreview = extractPortableTokenFromLocation();
      if (this.slug && this.slug !== 'portable') {
        try {
          const res = await fetch(`/api/public/birthday/${encodeURIComponent(this.slug)}`);
          const isJson = res.headers.get('content-type')?.includes('application/json');
          if (isJson) {
            if (res.ok) {
              serverResponded = true;
              data = (await res.json()) as PublicMetaResponse;
            } else if (!hashTokenPreview) {
              serverResponded = true;
              data = (await res.json()) as PublicMetaResponse;
              this.renderUnavailable(data.error || 'This birthday celebration is unavailable.');
              return;
            }
          }
        } catch {
          serverResponded = false;
        }
      }

      // Static Hosting (Netlify) / Portable Link Fallback
      if (!serverResponded || !data) {
        const hashToken = extractPortableTokenFromLocation();
        let envelope: PortablePayloadEnvelope | null = null;
        if (hashToken) {
          envelope = await parsePortableShareToken(hashToken);
        } else if (this.slug) {
          envelope = getLocalPublishedEnvelope(this.slug);
        }

        if (!envelope) {
          this.renderUnavailable('This birthday celebration link is unavailable or incomplete.');
          return;
        }
        if (envelope.expiresAt && envelope.expiresAt > 0 && Date.now() > envelope.expiresAt) {
          this.renderUnavailable('This birthday link has expired.');
          return;
        }

        this.portableEnvelope = envelope;
        this.portableMediaMap = envelope.mediaMap || {};
        data = {
          slug: envelope.slug,
          title: envelope.title,
          celebrantName: envelope.celebrantName,
          isPasswordProtected: envelope.isPasswordProtected,
          passwordHint: envelope.passwordHint,
          themeSummary: envelope.themeSummary as PublicMetaResponse['themeSummary'],
          publicPayload: envelope.publicPayload,
        };
      }

      document.title = data.isPasswordProtected
        ? `Private Celebration · ${data.celebrantName}`
        : `${data.title}`;

      if (data.isPasswordProtected) {
        this.renderPasswordGate(data);
        return;
      }

      if (!data.publicPayload) {
        this.renderUnavailable('Published celebration content is empty.');
        return;
      }

      this.mountCelebration(data.publicPayload);
    } catch {
      this.renderUnavailable('Unable to open this birthday celebration right now.');
    }
  }

  private renderUnavailable(message: string): void {
    this.root.innerHTML = `
      <div class="min-h-screen flex items-center justify-center bg-[#09090D] text-stone-100 p-6">
        <div class="max-w-md w-full rounded-2xl border border-zinc-800 bg-zinc-950/90 p-8 text-center space-y-4 shadow-2xl">
          <p class="text-xs uppercase tracking-widest text-amber-400">Wishora</p>
          <h1 class="text-2xl font-bold font-display">Celebration Unavailable</h1>
          <p class="text-sm text-zinc-400 leading-relaxed">${escapeHtml(message)}</p>
        </div>
      </div>
    `;
  }

  private renderPasswordGate(meta: PublicMetaResponse): void {
    const t = meta.themeSummary || {};
    const bg = t.bgGradient || t.bgColor || '#0A0A0C';
    const surface = t.surfaceColor || '#15151A';
    const accent = t.accentColor || '#D4AF37';
    const btnBg = t.buttonColor || '#D4AF37';
    const btnFg = t.buttonTextColor || '#0A0A0C';
    const textCol = t.textColor || '#F8F5EE';

    this.root.innerHTML = `
      <div class="min-h-screen flex items-center justify-center p-6" style="background:${escapeHtml(bg)}; color:${escapeHtml(textCol)}">
        <div class="max-w-md w-full rounded-2xl border p-8 space-y-6 shadow-2xl bday-anim-zoomIn" style="background:${escapeHtml(surface)}; border-color:${escapeHtml(accent)}44; animation-duration:500ms">
          <div class="text-center space-y-2">
            <p class="text-xs uppercase tracking-[0.22em]" style="color:${escapeHtml(accent)}">Private Birthday Invitation</p>
            <h1 class="text-3xl font-bold text-balance" style="font-family:${escapeHtml(t.displayFont || 'Playfair Display, serif')}">
              For ${escapeHtml(meta.celebrantName)}
            </h1>
            <p class="text-sm opacity-75">Enter the secret passcode to unlock your birthday surprise.</p>
          </div>

          ${
            meta.passwordHint
              ? `<div class="rounded-xl px-4 py-3 text-xs border opacity-90" style="border-color:${escapeHtml(accent)}33">
                   <span class="font-semibold" style="color:${escapeHtml(accent)}">Hint:</span> ${escapeHtml(meta.passwordHint)}
                 </div>`
              : ''
          }

          <form data-unlock-form class="space-y-4">
            <div>
              <label class="block text-xs font-medium mb-1.5 opacity-80">Secret Passcode</label>
              <input type="password" required autocomplete="off" placeholder="Enter passcode..."
                class="w-full px-4 py-3 rounded-xl bg-black/30 border text-sm outline-none focus:ring-2"
                style="border-color:${escapeHtml(accent)}44" />
            </div>
            <p data-unlock-error class="hidden text-xs text-rose-400 font-medium"></p>
            <button type="submit" class="w-full py-3 rounded-xl font-semibold text-sm transition-transform active:scale-95"
              style="background:${escapeHtml(btnBg)}; color:${escapeHtml(btnFg)}">
              Unlock Surprise
            </button>
          </form>
        </div>
      </div>
    `;

    const form = this.root.querySelector<HTMLFormElement>('[data-unlock-form]');
    const input = form?.querySelector<HTMLInputElement>('input[type="password"]');
    const errEl = form?.querySelector<HTMLElement>('[data-unlock-error]');
    const submitBtn = form?.querySelector<HTMLButtonElement>('button[type="submit"]');

    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = input?.value || '';
      if (!password) return;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Verifying...';
      }
      errEl?.classList.add('hidden');

      try {
        // Static portable decryption on Netlify
        if (this.portableEnvelope?.sealedEnvelope) {
          try {
            const decrypted = await unsealPortableJson<{
              publicPayload: NonNullable<PublicMetaResponse['publicPayload']>;
              mediaMap?: Record<string, string>;
            }>(password, this.portableEnvelope.sealedEnvelope);
            this.portableMediaMap = decrypted.mediaMap || {};
            this.mountCelebration(decrypted.publicPayload);
            return;
          } catch {
            if (errEl) {
              errEl.textContent = 'Incorrect password. Please check the hint and try again.';
              errEl.classList.remove('hidden');
            }
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = 'Unlock Surprise';
            }
            return;
          }
        }

        const res = await fetch(`/api/public/birthday/${encodeURIComponent(this.slug)}/unlock`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password }),
        });
        const json = (await res.json()) as {
          publicPayload?: PublicMetaResponse['publicPayload'];
          unlockToken?: string;
          error?: string;
        };

        if (!res.ok || !json.publicPayload) {
          if (errEl) {
            errEl.textContent = json.error || 'Incorrect password.';
            errEl.classList.remove('hidden');
          }
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Unlock Surprise';
          }
          return;
        }

        this.unlockToken = json.unlockToken || '';
        this.mountCelebration(json.publicPayload);
      } catch {
        if (errEl) {
          errEl.textContent = 'Network error while verifying passcode.';
          errEl.classList.remove('hidden');
        }
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Unlock Surprise';
        }
      }
    });
  }

  private mountCelebration(payload: NonNullable<PublicMetaResponse['publicPayload']>): void {
    document.title = payload.settings?.websiteTitle || payload.title || 'Birthday Celebration';

    const pseudoProject: BirthdayProject = {
      id: this.slug,
      ownerId: '',
      title: payload.title,
      slug: this.slug,
      celebrantName: payload.celebrantName,
      celebrantAge: payload.celebrantAge,
      birthdayDate: payload.birthdayDate,
      category: 'Published',
      status: 'published',
      visibility: 'public',
      isPasswordProtected: false,
      passwordHint: '',
      expiresAt: 0,
      themeConfig: payload.themeConfig,
      settings: payload.settings,
      sections: payload.sections,
      createdAt: '',
      updatedAt: '',
      publishedAt: 0,
    };

    const showLoading = Boolean(payload.settings?.loadingScreenEnabled);
    this.root.innerHTML = '';

    const stage = document.createElement('div');
    stage.className = 'min-h-screen w-full relative';
    this.root.appendChild(stage);

    this.renderer = new BirthdayWebsiteRenderer(stage, {
      mode: 'public',
      project: pseudoProject,
      deviceWidth: window.innerWidth < 640 ? 'mobile' : 'desktop',
      mediaResolver: async (mediaId, fallbackSrc) => {
        if (this.portableMediaMap[mediaId]) {
          return this.portableMediaMap[mediaId];
        }
        if (!this.portableEnvelope && this.slug && this.slug !== 'portable') {
          try {
            const res = await fetch(
              `/api/public/birthday/${encodeURIComponent(this.slug)}/media/${encodeURIComponent(mediaId)}`,
              {
                headers: this.unlockToken ? { Authorization: `Bearer ${this.unlockToken}` } : {},
              }
            );
            if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
              const json = (await res.json()) as { dataUrl?: string; externalUrl?: string };
              return json.dataUrl || json.externalUrl || fallbackSrc;
            }
          } catch {
            // fallback to local IndexedDB check
          }
        }
        try {
          const lookupProjectId = this.portableEnvelope?.projectId || this.slug;
          const localItems = await getProjectMediaFromIndexedDb(lookupProjectId);
          const match = localItems.find((m) => m.id === mediaId);
          if (match) return match.dataUrl || match.externalUrl || fallbackSrc;
        } catch {
          // ignore
        }
        return fallbackSrc;
      },
    });

    if (showLoading) {
      const overlay = document.createElement('div');
      overlay.className =
        'fixed inset-0 z-[9998] flex flex-col items-center justify-center p-6 text-center transition-opacity duration-500';
      overlay.style.background = payload.themeConfig.bgColor;
      overlay.style.color = payload.themeConfig.textColor;
      overlay.innerHTML = `
        <div class="space-y-4 max-w-sm">
          <div class="text-3xl">${escapeHtml(payload.settings.faviconEmoji || '✨')}</div>
          <p class="text-base font-medium">${escapeHtml(payload.settings.loadingMessage || 'Preparing celebration...')}</p>
        </div>
      `;
      document.body.appendChild(overlay);
      window.setTimeout(() => {
        overlay.classList.add('opacity-0');
        window.setTimeout(() => overlay.remove(), 500);
      }, 750);
    }
  }
}
