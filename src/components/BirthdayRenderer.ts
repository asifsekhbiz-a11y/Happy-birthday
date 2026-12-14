import { birthdayAudioEngine, getCssFilterForPreset } from '../services/mediaStorage';
import {
  BirthdayProject,
  BirthdaySection,
  GalleryPhoto,
  MusicTrack,
  ThemeConfig,
} from '../types/studio';
import { escapeHtml, normalizeDirectMediaUrl, parseVideoEmbed, safeUrl } from '../utils/sanitize';
import { ParticleCanvasController } from './ParticleCanvas';

export interface RendererOptions {
  mode: 'public' | 'editor';
  project: BirthdayProject;
  deviceWidth?: 'desktop' | 'tablet' | 'mobile';
  selectedSectionId?: string | null;
  mediaResolver?: (mediaId: string, fallbackSrc: string) => Promise<string>;
  onSelectSection?: (sectionId: string) => void;
  onInlineTextChange?: (sectionId: string, field: string, value: string) => void;
  onReorderSection?: (fromId: string, toId: string) => void;
  onSectionAction?: (sectionId: string, action: 'up' | 'down' | 'duplicate' | 'delete' | 'toggleVisible') => void;
}

export class BirthdayWebsiteRenderer {
  private root: HTMLElement;
  private opts: RendererOptions;
  private particles: ParticleCanvasController | null = null;
  private countdownTimer: number | null = null;
  private cursorEl: HTMLElement | null = null;
  private cursorMoveHandler: ((e: MouseEvent) => void) | null = null;
  private surpriseOpened = new Set<string>();
  private candlesBlown = new Set<string>();
  private sliderIndex = new Map<string, number>();
  private activeTrackId: string | null = null;
  private musicVolume = 0.65;
  private musicLoop = true;
  private openingDismissed = false;
  private activeStepIndex = 0;
  private shellContentHost: HTMLElement | null = null;
  private userPausedSong = false;
  private gestureUnlockHandler: (() => void) | null = null;
  private resolvedMediaCache = new Map<string, string>();

  constructor(root: HTMLElement, opts: RendererOptions) {
    this.root = root;
    this.opts = opts;
    this.render();
  }

  public update(nextOpts: Partial<RendererOptions>): void {
    const projectChanged = Boolean(nextOpts.project && nextOpts.project.id !== this.opts.project.id);
    const modeChanged = Boolean(nextOpts.mode && nextOpts.mode !== this.opts.mode);
    if (projectChanged || modeChanged) {
      this.activeStepIndex = 0;
      this.userPausedSong = false;
    }
    this.opts = { ...this.opts, ...nextOpts };
    this.render();
  }

  private isStoryMode(): boolean {
    return this.opts.project.settings?.presentationMode !== 'scroll';
  }

  private getProjectSong(): { title: string; url: string; mediaId?: string; autoplay: boolean } | null {
    const st = this.opts.project.settings;
    if (st?.bgSongUrl || st?.bgSongMediaId) {
      return {
        title: st.bgSongTitle || 'Birthday Song',
        url: st.bgSongUrl || '',
        mediaId: st.bgSongMediaId || undefined,
        autoplay: st.bgSongAutoplay !== false,
      };
    }
    const musicSec = this.opts.project.sections.find((sec) => sec.type === 'music' && sec.visible);
    const customTrack = musicSec?.tracks?.find((t) => t.sourceType !== 'synth' && (t.url || t.mediaId));
    if (customTrack) {
      return {
        title: customTrack.title || 'Birthday Song',
        url: customTrack.url || '',
        mediaId: customTrack.mediaId,
        autoplay: musicSec?.autoplayMusic !== false,
      };
    }
    return null;
  }

  private getPublicSections(): BirthdaySection[] {
    return this.opts.project.sections.filter((s) => {
      if (!s.visible) return false;
      if (s.type === 'music') {
        const hasCustomTrack = Boolean(s.tracks?.some((t) => t.sourceType !== 'synth' && (t.url || t.mediaId)));
        return hasCustomTrack && !(this.opts.project.settings?.bgSongUrl || this.opts.project.settings?.bgSongMediaId);
      }
      return true;
    });
  }

  private clearGestureUnlock(): void {
    if (this.gestureUnlockHandler) {
      document.removeEventListener('pointerdown', this.gestureUnlockHandler);
      document.removeEventListener('keydown', this.gestureUnlockHandler);
      this.gestureUnlockHandler = null;
    }
  }

  public destroy(): void {
    this.clearGestureUnlock();
    this.particles?.destroy();
    this.particles = null;
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.cursorMoveHandler) {
      window.removeEventListener('mousemove', this.cursorMoveHandler);
      this.cursorMoveHandler = null;
    }
    this.cursorEl?.remove();
    this.cursorEl = null;
    birthdayAudioEngine.stop();
  }

  private getMediaSrc(
    mediaId: string | undefined,
    fallbackSrc: string,
    kind: 'image' | 'audio' | 'video' = 'image'
  ): string {
    if (mediaId && this.resolvedMediaCache.has(mediaId)) {
      const cached = this.resolvedMediaCache.get(mediaId);
      if (cached) {
        return cached.startsWith('data:') ? safeUrl(cached) : normalizeDirectMediaUrl(cached, kind);
      }
    }
    if (!fallbackSrc) return '';
    return fallbackSrc.startsWith('data:') ? safeUrl(fallbackSrc) : normalizeDirectMediaUrl(fallbackSrc, kind);
  }

  private async resolveSongSrc(song: { url: string; mediaId?: string }): Promise<string> {
    let src = this.getMediaSrc(song.mediaId, song.url, 'audio');
    if (!src && song.mediaId && this.opts.mediaResolver) {
      try {
        const resolved = await this.opts.mediaResolver(song.mediaId, song.url);
        if (resolved) {
          this.resolvedMediaCache.set(song.mediaId, resolved);
          src = resolved.startsWith('data:') ? safeUrl(resolved) : normalizeDirectMediaUrl(resolved, 'audio');
        }
      } catch {
        // ignore audio resolution failure
      }
    }
    return src;
  }

  private async tryAutoStartProjectSong(forceUserGesture = false): Promise<void> {
    if (this.opts.mode !== 'public') return;
    const song = this.getProjectSong();
    if (!song) return;
    if (this.userPausedSong && !forceUserGesture) return;
    if (!song.autoplay && !forceUserGesture) return;
    if (birthdayAudioEngine.getIsPlaying()) {
      this.clearGestureUnlock();
      return;
    }
    const src = await this.resolveSongSrc(song);
    if (!src) return;
    birthdayAudioEngine.setVolume(this.musicVolume);
    birthdayAudioEngine.setLoop(true);
    try {
      await birthdayAudioEngine.playAudioUrl(src, () => {
        this.renderStageOnly();
      });
      this.userPausedSong = false;
      this.clearGestureUnlock();
      this.syncPublicSongButtons();
    } catch {
      // Browser autoplay blocked before interaction; keep gesture unlock listener active
    }
  }

  private armGestureUnlock(): void {
    if (this.opts.mode !== 'public' || this.gestureUnlockHandler) return;
    const song = this.getProjectSong();
    if (!song || !song.autoplay || this.userPausedSong) return;
    this.gestureUnlockHandler = () => {
      if (this.userPausedSong || birthdayAudioEngine.getIsPlaying()) {
        this.clearGestureUnlock();
        return;
      }
      void this.tryAutoStartProjectSong(false);
    };
    document.addEventListener('pointerdown', this.gestureUnlockHandler, { passive: true });
    document.addEventListener('keydown', this.gestureUnlockHandler, { passive: true });
  }

  private syncPublicSongButtons(): void {
    const playing = birthdayAudioEngine.getIsPlaying();
    this.root.querySelectorAll<HTMLButtonElement>('[data-story-music-toggle]').forEach((btn) => {
      btn.textContent = playing ? 'Pause Song' : 'Play Song';
    });
  }

  private async hydrateProtectedMedia(): Promise<void> {
    if (!this.opts.mediaResolver) return;
    const imgs = this.root.querySelectorAll<HTMLElement>('[data-media-id]');
    for (const el of Array.from(imgs)) {
      const mid = el.dataset.mediaId;
      const fallback = el.dataset.fallbackSrc || '';
      if (!mid) continue;
      if (this.resolvedMediaCache.has(mid)) continue;
      try {
        const resolved = await this.opts.mediaResolver(mid, fallback);
        if (resolved) {
          this.resolvedMediaCache.set(mid, resolved);
          if (el instanceof HTMLImageElement) {
            el.src = safeUrl(resolved);
          } else if (el instanceof HTMLVideoElement) {
            el.src = safeUrl(resolved);
          }
        }
      } catch {
        // fallback stays visible
      }
    }

    const song = this.getProjectSong();
    if (song?.mediaId && !this.resolvedMediaCache.has(song.mediaId)) {
      await this.resolveSongSrc(song);
    }
  }

  private render(): void {
    this.particles?.destroy();
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }

    const { project, mode } = this.opts;
    const theme: ThemeConfig = project.themeConfig;

    this.root.innerHTML = '';

    const shell = document.createElement('div');
    shell.className = `relative w-full overflow-x-hidden transition-colors duration-300 ${
      mode === 'public' ? 'min-h-screen' : 'min-h-full'
    }`;
    shell.style.background = theme.bgGradient || theme.bgColor;
    shell.style.color = theme.textColor;
    shell.style.fontFamily = theme.bodyFont;

    // Ambient Particle Canvas
    const canvasWrap = document.createElement('div');
    canvasWrap.className =
      mode === 'editor'
        ? 'pointer-events-none absolute inset-0 z-0 overflow-hidden'
        : 'pointer-events-none fixed inset-0 z-0 overflow-hidden';
    const canvas = document.createElement('canvas');
    canvas.className = 'w-full h-full block';
    canvasWrap.appendChild(canvas);
    shell.appendChild(canvasWrap);

    const stageHost = document.createElement('div');
    stageHost.className = 'relative z-10 w-full';
    shell.appendChild(stageHost);
    this.shellContentHost = stageHost;

    this.root.appendChild(shell);

    // Initialize particles once per full mount
    try {
      this.particles = new ParticleCanvasController(canvas);
      this.particles.setEffect(theme.globalEffect || 'sparkles', theme.accentColor);
    } catch {
      // canvas unavailable in headless check
    }

    // Custom cursor & project-wide song setup in public mode
    if (mode === 'public') {
      this.setupCustomCursor();
      this.armGestureUnlock();
      void this.tryAutoStartProjectSong(false);
    }

    this.renderStageOnly();
  }

  private renderStageOnly(): void {
    if (!this.shellContentHost) return;
    if (this.countdownTimer !== null) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }

    const { project, mode, deviceWidth = 'desktop' } = this.opts;
    const theme: ThemeConfig = project.themeConfig;
    const isMobile = deviceWidth === 'mobile';
    const storyMode = this.isStoryMode();

    const sectionsToRender =
      mode === 'public'
        ? this.getPublicSections()
        : project.sections;

    this.shellContentHost.innerHTML = '';

    if (storyMode && sectionsToRender.length > 0) {
      if (mode === 'editor') {
        const foundIdx = sectionsToRender.findIndex((s) => s.id === this.opts.selectedSectionId);
        const activeIdx = foundIdx >= 0 ? foundIdx : 0;
        const activeSection = sectionsToRender[activeIdx];
        const total = sectionsToRender.length;

        const contentWrap = document.createElement('div');
        contentWrap.className = `mx-auto w-full ${
          isMobile ? 'max-w-[400px] px-3 py-5 space-y-4' : 'max-w-5xl px-5 md:px-8 py-6 md:py-8 space-y-5'
        }`;

        const chapterBar = document.createElement('div');
        chapterBar.className = 'flex flex-wrap items-center justify-between gap-3 pb-3 border-b';
        chapterBar.style.borderColor = theme.borderColor;
        chapterBar.innerHTML = `
          <div class="flex items-center gap-2 min-w-0 text-xs">
            <span class="font-semibold tabular-nums" style="color:${escapeHtml(theme.accentColor)}">${String(activeIdx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span>
            <span class="opacity-45">·</span>
            <span class="font-medium truncate">${escapeHtml(activeSection.title)}</span>
            ${activeSection.visible ? '' : '<span class="opacity-55">(Hidden)</span>'}
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button data-ed-prev ${activeIdx === 0 ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border text-xs font-medium transition-opacity disabled:opacity-30 hover:opacity-100 opacity-85 whitespace-nowrap" style="border-color:${escapeHtml(theme.borderColor)}">
              ← Prev
            </button>
            <button data-ed-next ${activeIdx >= total - 1 ? 'disabled' : ''} class="px-2.5 py-1 rounded-lg border text-xs font-medium transition-opacity disabled:opacity-30 hover:opacity-100 opacity-85 whitespace-nowrap" style="border-color:${escapeHtml(theme.borderColor)}">
              Next →
            </button>
          </div>
        `;

        const progressStrip = document.createElement('div');
        progressStrip.className = 'flex items-center gap-1.5';
        progressStrip.innerHTML = sectionsToRender
          .map((sec, i) => {
            const active = i === activeIdx;
            return `<button data-ed-jump="${i}" title="${escapeHtml(sec.title)}" class="h-1.5 flex-1 rounded-full transition-all" style="background:${escapeHtml(active ? theme.accentColor : theme.borderColor)}; opacity:${active ? '1' : '0.45'}"></button>`;
          })
          .join('');

        chapterBar.querySelector('[data-ed-prev]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (activeIdx > 0) this.opts.onSelectSection?.(sectionsToRender[activeIdx - 1].id);
        });
        chapterBar.querySelector('[data-ed-next]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (activeIdx < total - 1) this.opts.onSelectSection?.(sectionsToRender[activeIdx + 1].id);
        });
        progressStrip.querySelectorAll<HTMLButtonElement>('[data-ed-jump]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const targetIdx = Number(btn.dataset.edJump);
            if (!Number.isNaN(targetIdx) && sectionsToRender[targetIdx]) {
              this.opts.onSelectSection?.(sectionsToRender[targetIdx].id);
            }
          });
        });

        contentWrap.appendChild(chapterBar);
        contentWrap.appendChild(progressStrip);

        const card = this.renderSectionCard(activeSection, activeIdx, total, isMobile);
        contentWrap.appendChild(card);
        this.shellContentHost.appendChild(contentWrap);
      } else {
        // Public Visitor One-by-One Story Flow
        const total = sectionsToRender.length;
        this.activeStepIndex = Math.max(0, Math.min(total - 1, this.activeStepIndex));
        const activeIdx = this.activeStepIndex;
        const activeSection = sectionsToRender[activeIdx];
        const hasPrev = activeIdx > 0;
        const hasNext = activeIdx < total - 1;
        const nextSec = hasNext ? sectionsToRender[activeIdx + 1] : null;
        const projectSong = this.getProjectSong();
        const playingMusic = birthdayAudioEngine.getIsPlaying();
        const showSongToggle = Boolean(projectSong) || playingMusic;

        const stageFrame = document.createElement('div');
        stageFrame.className = `mx-auto w-full min-h-screen flex flex-col justify-between ${
          isMobile ? 'max-w-[400px] px-3 py-5 gap-4' : 'max-w-5xl px-5 md:px-8 py-6 md:py-8 gap-6'
        }`;

        // Top Story Header
        const topBar = document.createElement('header');
        topBar.className = 'flex flex-wrap items-center justify-between gap-3 pt-1';
        topBar.innerHTML = `
          <div class="flex items-center gap-2 min-w-0 text-xs">
            <span class="uppercase tracking-[0.18em] font-medium truncate" style="color:${escapeHtml(theme.accentColor)}">${escapeHtml(project.celebrantName)}</span>
            <span class="opacity-40">·</span>
            <span class="tabular-nums opacity-75 shrink-0">${String(activeIdx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span>
            <span class="opacity-40 hidden sm:inline">·</span>
            <span class="opacity-75 truncate hidden sm:inline">${escapeHtml(activeSection.title)}</span>
          </div>
          <div class="flex items-center gap-2.5 shrink-0">
            ${
              showSongToggle
                ? `<button data-story-music-toggle class="px-2.5 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap hover:opacity-100 opacity-85" style="border-color:${escapeHtml(theme.borderColor)}">${playingMusic ? 'Pause Song' : 'Play Song'}</button>`
                : ''
            }
            <div class="flex items-center gap-1.5" role="tablist" aria-label="Birthday Chapters">
              ${sectionsToRender
                .map((sec, i) => {
                  const active = i === activeIdx;
                  return `<button data-step-dot="${i}" title="${escapeHtml(sec.title)}" aria-label="${escapeHtml(sec.title)}" class="h-2 rounded-full transition-all duration-200 ${active ? 'w-6' : 'w-2 opacity-40 hover:opacity-75'}" style="background:${escapeHtml(active ? theme.accentColor : theme.textColor)}"></button>`;
                })
                .join('')}
            </div>
          </div>
        `;

        // Center Single-Chapter Card Stage
        const centerStage = document.createElement('div');
        centerStage.className = 'my-auto w-full';
        const card = this.renderSectionCard(activeSection, activeIdx, total, isMobile);
        if (!activeSection.appearance.animation || activeSection.appearance.animation === 'none') {
          card.classList.add('bday-anim-fadeIn');
          card.style.animationDuration = '420ms';
        }
        centerStage.appendChild(card);

        // Bottom Story Navigation Footer
        const navFooter = document.createElement('footer');
        navFooter.className = 'space-y-3 pb-2';
        navFooter.innerHTML = `
          <div class="flex items-center justify-between gap-3">
            <button data-step-prev ${hasPrev ? '' : 'disabled'} class="px-4 py-2.5 rounded-xl border text-xs font-medium transition-all disabled:opacity-25 hover:opacity-100 opacity-85 whitespace-nowrap" style="border-color:${escapeHtml(theme.borderColor)}; background:${escapeHtml(theme.surfaceColor)}">
              ← Previous
            </button>
            ${
              hasNext && nextSec
                ? `<button data-step-next class="px-5 py-2.5 rounded-xl text-xs font-semibold transition-transform active:scale-95 hover:scale-[1.02] whitespace-nowrap truncate max-w-[65%]" style="background:${escapeHtml(theme.buttonColor)}; color:${escapeHtml(theme.buttonTextColor)}; box-shadow: 0 8px 24px -8px ${escapeHtml(theme.glowColor)}66">
                     Next: ${escapeHtml(nextSec.title)} →
                   </button>`
                : `<button data-step-restart class="px-5 py-2.5 rounded-xl border text-xs font-semibold transition-transform active:scale-95 hover:opacity-100 whitespace-nowrap" style="border-color:${escapeHtml(theme.accentColor)}; color:${escapeHtml(theme.accentColor)}; background:${escapeHtml(theme.surfaceColor)}">
                     ↻ Replay from Start
                   </button>`
            }
          </div>
          <p class="text-center text-[11px] opacity-50">Crafted with care for ${escapeHtml(project.celebrantName)}</p>
        `;

        topBar.querySelector('[data-story-music-toggle]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (birthdayAudioEngine.getIsPlaying()) {
            this.userPausedSong = true;
            this.clearGestureUnlock();
            birthdayAudioEngine.stop();
            this.renderStageOnly();
          } else {
            this.userPausedSong = false;
            void this.tryAutoStartProjectSong(true);
          }
        });
        topBar.querySelectorAll<HTMLButtonElement>('[data-step-dot]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const targetIdx = Number(btn.dataset.stepDot);
            if (!Number.isNaN(targetIdx)) {
              this.activeStepIndex = targetIdx;
              this.renderStageOnly();
            }
          });
        });
        navFooter.querySelector('[data-step-prev]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.activeStepIndex > 0) {
            this.activeStepIndex -= 1;
            this.renderStageOnly();
          }
        });
        navFooter.querySelector('[data-step-next]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.activeStepIndex < total - 1) {
            this.activeStepIndex += 1;
            this.renderStageOnly();
          }
        });
        navFooter.querySelector('[data-step-restart]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          this.activeStepIndex = 0;
          this.renderStageOnly();
        });

        stageFrame.appendChild(topBar);
        stageFrame.appendChild(centerStage);
        stageFrame.appendChild(navFooter);
        this.shellContentHost.appendChild(stageFrame);
      }
    } else {
      // Classic Vertical Scroll Mode (or empty project)
      const contentWrap = document.createElement('div');
      contentWrap.className = `mx-auto w-full ${
        isMobile ? 'max-w-[400px] px-3 py-6 space-y-6' : 'max-w-5xl px-5 md:px-8 py-8 md:py-12 space-y-10'
      }`;

      if (sectionsToRender.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'text-center py-20 rounded-2xl border border-dashed';
        empty.style.borderColor = theme.borderColor;
        empty.innerHTML = `
          <p class="text-lg font-medium mb-2">No visible sections yet</p>
          <p class="text-sm opacity-70">Add a section from the Studio sidebar to begin crafting this celebration.</p>
        `;
        contentWrap.appendChild(empty);
      } else {
        sectionsToRender.forEach((section, index) => {
          const card = this.renderSectionCard(section, index, sectionsToRender.length, isMobile);
          contentWrap.appendChild(card);
        });
      }

      if (mode === 'public') {
        const projectSong = this.getProjectSong();
        const playingMusic = birthdayAudioEngine.getIsPlaying();
        if (projectSong || playingMusic) {
          const songBar = document.createElement('div');
          songBar.className = 'flex justify-end';
          songBar.innerHTML = `<button data-story-music-toggle class="px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap" style="border-color:${escapeHtml(theme.borderColor)}; background:${escapeHtml(theme.surfaceColor)}">${playingMusic ? 'Pause Song' : 'Play Song'}</button>`;
          songBar.querySelector('[data-story-music-toggle]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (birthdayAudioEngine.getIsPlaying()) {
              this.userPausedSong = true;
              this.clearGestureUnlock();
              birthdayAudioEngine.stop();
              this.renderStageOnly();
            } else {
              this.userPausedSong = false;
              void this.tryAutoStartProjectSong(true);
            }
          });
          contentWrap.prepend(songBar);
        }
        const footer = document.createElement('footer');
        footer.className = 'text-center py-8 text-xs opacity-60';
        footer.innerHTML = `<p>Crafted with care for ${escapeHtml(project.celebrantName)}</p>`;
        contentWrap.appendChild(footer);
      }

      this.shellContentHost.appendChild(contentWrap);
    }

    this.startCountdownTimers();
    void this.hydrateProtectedMedia();
  }

  private advanceToNextChapter(currentSectionEl: HTMLElement, currentSectionId: string): void {
    if (this.isStoryMode()) {
      if (this.opts.mode === 'editor') {
        const all = this.opts.project.sections;
        const idx = all.findIndex((sec) => sec.id === currentSectionId);
        if (idx >= 0 && idx + 1 < all.length) {
          this.opts.onSelectSection?.(all[idx + 1].id);
        }
      } else {
        const visible = this.getPublicSections();
        if (this.activeStepIndex + 1 < visible.length) {
          this.activeStepIndex += 1;
          this.renderStageOnly();
        }
      }
      return;
    }
    const nextEl = currentSectionEl.closest('section')?.nextElementSibling;
    nextEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  private renderSectionCard(
    section: BirthdaySection,
    index: number,
    total: number,
    isMobile: boolean
  ): HTMLElement {
    const { project, mode, selectedSectionId } = this.opts;
    const theme = project.themeConfig;
    const app = section.appearance;
    const isSelected = mode === 'editor' && selectedSectionId === section.id;

    const wrapper = document.createElement('section');
    wrapper.dataset.sectionId = section.id;
    wrapper.dataset.sectionType = section.type;

    const animClass =
      app.animation && app.animation !== 'none' && app.animation !== 'typewriter'
        ? `bday-anim-${app.animation}`
        : '';

    wrapper.className = `relative group transition-all duration-200 ${animClass} ${
      !section.visible && mode === 'editor' ? 'opacity-45' : ''
    } ${mode === 'editor' ? 'cursor-pointer' : ''}`;

    if (animClass) {
      wrapper.style.animationDuration = `${app.animDurationMs || 650}ms`;
      wrapper.style.animationDelay = `${app.animDelayMs || 0}ms`;
      wrapper.style.animationIterationCount = app.animRepeat === 'infinite' ? 'infinite' : '1';
    }

    wrapper.style.background = app.bgOverride || theme.surfaceColor;
    wrapper.style.color = app.textColorOverride || theme.textColor;
    wrapper.style.borderRadius = `${app.borderRadius ?? 20}px`;
    wrapper.style.border = `1px solid ${isSelected ? theme.accentColor : theme.borderColor}`;

    const padY = isMobile && project.settings.mobileCompactPadding ? Math.min(app.paddingY || 48, 36) : app.paddingY || 56;
    const padX = isMobile && project.settings.mobileCompactPadding ? Math.min(app.paddingX || 24, 18) : app.paddingX || 28;
    wrapper.style.padding = `${padY}px ${padX}px`;

    if (app.shadowDepth === 'soft') {
      wrapper.style.boxShadow = '0 16px 40px -16px rgba(0,0,0,0.45)';
    } else if (app.shadowDepth === 'elevated') {
      wrapper.style.boxShadow = '0 24px 60px -12px rgba(0,0,0,0.65)';
    } else if (app.shadowDepth === 'glow') {
      wrapper.style.boxShadow = `0 0 42px -10px ${theme.glowColor}55`;
    }

    if (isSelected) {
      wrapper.style.outline = `2px solid ${theme.accentColor}`;
      wrapper.style.outlineOffset = '3px';
    }

    // Editor-only Drag & Drop + Controls (NEVER rendered in public mode!)
    if (mode === 'editor') {
      wrapper.draggable = true;
      wrapper.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/plain', section.id);
        wrapper.classList.add('opacity-60');
      });
      wrapper.addEventListener('dragend', () => {
        wrapper.classList.remove('opacity-60');
      });
      wrapper.addEventListener('dragover', (e) => {
        e.preventDefault();
      });
      wrapper.addEventListener('drop', (e) => {
        e.preventDefault();
        const fromId = e.dataTransfer?.getData('text/plain');
        if (fromId && fromId !== section.id) {
          this.opts.onReorderSection?.(fromId, section.id);
        }
      });

      wrapper.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('[data-editor-toolbar]')) return;
        this.opts.onSelectSection?.(section.id);
      });

      const toolbar = document.createElement('div');
      toolbar.setAttribute('data-editor-toolbar', 'true');
      toolbar.className = `absolute -top-3.5 right-3 z-20 flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-950/95 border border-zinc-700/80 text-xs text-zinc-200 shadow-lg ${
        isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
      } transition-opacity`;
      toolbar.innerHTML = `
        <span class="px-1.5 text-[11px] font-medium text-amber-300 select-none cursor-grab" title="Drag to reorder">:: ${escapeHtml(section.type)}</span>
        <button data-act="up" ${index === 0 ? 'disabled' : ''} class="px-1.5 py-0.5 rounded hover:bg-zinc-800 disabled:opacity-30" title="Move Up">↑</button>
        <button data-act="down" ${index === total - 1 ? 'disabled' : ''} class="px-1.5 py-0.5 rounded hover:bg-zinc-800 disabled:opacity-30" title="Move Down">↓</button>
        <button data-act="toggleVisible" class="px-1.5 py-0.5 rounded hover:bg-zinc-800" title="Show/Hide">${section.visible ? 'Hide' : 'Show'}</button>
        <button data-act="duplicate" class="px-1.5 py-0.5 rounded hover:bg-zinc-800" title="Duplicate">Copy</button>
        <button data-act="delete" class="px-1.5 py-0.5 rounded text-rose-400 hover:bg-rose-950/60" title="Delete">Del</button>
      `;
      toolbar.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = btn.dataset.act as 'up' | 'down' | 'duplicate' | 'delete' | 'toggleVisible';
          this.opts.onSectionAction?.(section.id, act);
        });
      });
      wrapper.appendChild(toolbar);
    }

    const inner = document.createElement('div');
    inner.className = isMobile && project.settings.mobileCenterAlign ? 'text-center' : '';

    switch (section.type) {
      case 'opening':
        this.renderOpening(inner, section, theme, isMobile);
        break;
      case 'hero':
        this.renderHero(inner, section, theme, isMobile);
        break;
      case 'message':
        this.renderMessage(inner, section, theme);
        break;
      case 'gallery':
        this.renderGallery(inner, section, theme, isMobile);
        break;
      case 'timeline':
        this.renderTimeline(inner, section, theme);
        break;
      case 'surprise':
        this.renderSurprise(inner, section, theme);
        break;
      case 'cake':
        this.renderCake(inner, section, theme);
        break;
      case 'video':
        this.renderVideo(inner, section, theme);
        break;
      case 'music':
        this.renderMusic(inner, section, theme);
        break;
      case 'finalWish':
        this.renderFinalWish(inner, section, theme);
        break;
    }

    wrapper.appendChild(inner);
    return wrapper;
  }

  private bindInlineEdit(el: HTMLElement, sectionId: string, field: string): void {
    if (this.opts.mode !== 'editor') return;
    el.contentEditable = 'true';
    el.classList.add('outline-none', 'focus:ring-1', 'focus:ring-amber-400/60', 'rounded');
    el.addEventListener('blur', () => {
      this.opts.onInlineTextChange?.(sectionId, field, el.innerText.trim());
    });
  }

  private renderOpening(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig, isMobile: boolean): void {
    const project = this.opts.project;
    const ctaUrl = safeUrl(s.openingButtonUrl || '');
    const ctaLabel = escapeHtml(s.openingButtonText || 'Open Surprise');
    const ctaStyle = `background:${escapeHtml(theme.buttonColor)}; color:${escapeHtml(theme.buttonTextColor)}; box-shadow: 0 10px 30px -8px ${escapeHtml(theme.glowColor)}80;`;
    const ctaCls = 'inline-block px-7 py-3.5 rounded-xl font-semibold text-sm tracking-wide transition-transform active:scale-95 hover:scale-[1.02] whitespace-nowrap';

    container.className = 'text-center py-4 space-y-5';
    container.innerHTML = `
      <p class="text-xs uppercase tracking-[0.22em]" style="color:${escapeHtml(theme.accentColor)}">
        Celebrating ${escapeHtml(project.celebrantName)}
      </p>
      <h2 data-inline="title" class="${isMobile ? 'text-2xl' : 'text-4xl md:text-5xl'} font-bold leading-tight text-balance" style="font-family:${escapeHtml(theme.displayFont)}; text-shadow: 0 0 28px ${escapeHtml(theme.glowColor)}44;">
        ${escapeHtml(s.title)}
      </h2>
      <p data-inline="openingSubtitle" class="max-w-xl mx-auto text-base opacity-85" style="color:${escapeHtml(theme.mutedTextColor)}">
        ${escapeHtml(s.openingSubtitle || '')}
      </p>
      <div class="pt-3">
        ${
          ctaUrl
            ? `<a data-open-surprise href="${escapeHtml(ctaUrl)}" target="_blank" rel="noopener noreferrer" class="${ctaCls}" style="${ctaStyle}">${ctaLabel}</a>`
            : `<button data-open-surprise class="${ctaCls}" style="${ctaStyle}">${ctaLabel}</button>`
        }
      </div>
    `;

    const titleEl = container.querySelector<HTMLElement>('[data-inline="title"]');
    const subEl = container.querySelector<HTMLElement>('[data-inline="openingSubtitle"]');
    if (titleEl) this.bindInlineEdit(titleEl, s.id, 'title');
    if (subEl) this.bindInlineEdit(subEl, s.id, 'openingSubtitle');

    container.querySelector('[data-open-surprise]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openingDismissed = true;
      this.particles?.triggerCelebrationBurst('confetti');
      if (s.openingEffect && s.openingEffect !== 'none') {
        this.particles?.setEffect(s.openingEffect, theme.accentColor);
      }
      // Start project-wide song (or legacy music section autoplay) on this genuine user gesture
      const projectSong = this.getProjectSong();
      if (projectSong && projectSong.autoplay && !this.userPausedSong) {
        void this.tryAutoStartProjectSong(true);
      } else {
        const musicSec = project.sections.find((sec) => sec.type === 'music' && sec.visible);
        const firstCustom = musicSec?.tracks?.find((t) => t.sourceType !== 'synth' && (t.url || t.mediaId));
        if (musicSec?.autoplayMusic && (firstCustom || musicSec.tracks?.length)) {
          this.playTrack(firstCustom || musicSec.tracks![0], musicSec.id);
        }
      }
      if (!ctaUrl) {
        if (this.isStoryMode()) {
          window.setTimeout(() => {
            this.advanceToNextChapter(container, s.id);
          }, 260);
        } else {
          this.advanceToNextChapter(container, s.id);
        }
      }
    });
  }

  private renderHero(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig, isMobile: boolean): void {
    const project = this.opts.project;
    const imgSrc = this.getMediaSrc(s.heroImageMediaId, s.heroImageSrc || '');
    container.className = isMobile ? 'space-y-6 text-center' : 'grid md:grid-cols-12 gap-8 items-center';

    const heroCtaUrl = safeUrl(s.heroCtaUrl || '');
    const heroCtaCls = 'inline-block px-6 py-3 rounded-xl font-semibold text-sm transition-transform active:scale-95 whitespace-nowrap';
    const heroCtaStyle = `background:${escapeHtml(theme.buttonColor)}; color:${escapeHtml(theme.buttonTextColor)}`;

    const textCol = document.createElement('div');
    textCol.className = isMobile ? 'space-y-4' : 'md:col-span-7 space-y-5';
    textCol.innerHTML = `
      <div class="text-xs font-medium tracking-widest uppercase" style="color:${escapeHtml(theme.accentColor)}">
        ${escapeHtml(project.celebrantName)} · ${project.celebrantAge ? `Turning ${escapeHtml(project.celebrantAge)}` : 'Birthday Edition'}
      </div>
      <h1 data-inline="heroHeading" class="${isMobile ? 'text-3xl' : 'text-4xl md:text-5xl'} font-bold leading-[1.12] text-balance" style="font-family:${escapeHtml(theme.displayFont)}">
        ${escapeHtml(s.heroHeading || `Happy Birthday, ${project.celebrantName}`)}
      </h1>
      <p data-inline="heroSubtitle" class="text-base leading-relaxed" style="color:${escapeHtml(theme.mutedTextColor)}">
        ${escapeHtml(s.heroSubtitle || '')}
      </p>
      ${
        s.showCountdown
          ? `<div data-countdown-root data-target-date="${escapeHtml(project.birthdayDate)}" class="grid grid-cols-4 gap-2.5 max-w-md ${isMobile ? 'mx-auto' : ''} pt-2">
               <div class="rounded-xl p-3 text-center border" style="border-color:${escapeHtml(theme.borderColor)}">
                 <div data-cd="days" class="text-xl font-bold tabular-nums">00</div>
                 <div class="text-[11px] opacity-65">Days</div>
               </div>
               <div class="rounded-xl p-3 text-center border" style="border-color:${escapeHtml(theme.borderColor)}">
                 <div data-cd="hours" class="text-xl font-bold tabular-nums">00</div>
                 <div class="text-[11px] opacity-65">Hours</div>
               </div>
               <div class="rounded-xl p-3 text-center border" style="border-color:${escapeHtml(theme.borderColor)}">
                 <div data-cd="mins" class="text-xl font-bold tabular-nums">00</div>
                 <div class="text-[11px] opacity-65">Mins</div>
               </div>
               <div class="rounded-xl p-3 text-center border" style="border-color:${escapeHtml(theme.borderColor)}">
                 <div data-cd="secs" class="text-xl font-bold tabular-nums">00</div>
                 <div class="text-[11px] opacity-65">Secs</div>
               </div>
             </div>`
          : ''
      }
      <div class="pt-2">
        ${
          heroCtaUrl
            ? `<a data-hero-cta href="${escapeHtml(heroCtaUrl)}" target="_blank" rel="noopener noreferrer" class="${heroCtaCls}" style="${heroCtaStyle}">${escapeHtml(s.heroCtaText || 'Read My Letter')}</a>`
            : `<button data-hero-cta class="${heroCtaCls}" style="${heroCtaStyle}">${escapeHtml(s.heroCtaText || 'Read My Letter')}</button>`
        }
      </div>
    `;

    const imgCol = document.createElement('div');
    imgCol.className = isMobile ? 'mx-auto max-w-[260px]' : 'md:col-span-5';
    imgCol.innerHTML = imgSrc
      ? `<div class="relative aspect-square rounded-2xl overflow-hidden border shadow-2xl" style="border-color:${escapeHtml(theme.borderColor)}">
           <img src="${escapeHtml(imgSrc)}" ${s.heroImageMediaId ? `data-media-id="${escapeHtml(s.heroImageMediaId)}" data-fallback-src="${escapeHtml(s.heroImageSrc || '')}"` : ''} alt="${escapeHtml(project.celebrantName)}" referrerPolicy="no-referrer" class="w-full h-full object-cover" />
         </div>`
      : `<div class="aspect-square rounded-2xl border flex items-center justify-center p-6 text-center" style="border-color:${escapeHtml(theme.borderColor)}">
           <span class="text-sm opacity-70">Select a portrait in the Studio Inspector</span>
         </div>`;

    container.appendChild(textCol);
    container.appendChild(imgCol);

    const hEl = textCol.querySelector<HTMLElement>('[data-inline="heroHeading"]');
    const sEl = textCol.querySelector<HTMLElement>('[data-inline="heroSubtitle"]');
    if (hEl) this.bindInlineEdit(hEl, s.id, 'heroHeading');
    if (sEl) this.bindInlineEdit(sEl, s.id, 'heroSubtitle');

    textCol.querySelector('[data-hero-cta]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.particles?.triggerCelebrationBurst('confetti');
      if (!heroCtaUrl) {
        this.advanceToNextChapter(container, s.id);
      }
    });
  }

  private renderMessage(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig): void {
    const blocks = s.textBlocks || [];
    container.className = 'max-w-3xl mx-auto space-y-5';
    container.innerHTML = `
      <div class="space-y-1">
        <p class="text-xs uppercase tracking-widest" style="color:${escapeHtml(theme.accentColor)}">Letter</p>
        <h2 data-inline="title" class="text-2xl md:text-3xl font-bold" style="font-family:${escapeHtml(theme.displayFont)}">
          ${escapeHtml(s.title)}
        </h2>
      </div>
      <p class="text-lg italic opacity-90" style="font-family:${escapeHtml(theme.displayFont)}">${escapeHtml(s.letterSalutation || '')}</p>
      <div data-blocks class="space-y-4"></div>
      <p class="pt-3 text-base font-medium" style="color:${escapeHtml(theme.accentColor)}">${escapeHtml(s.letterSignature || '')}</p>
    `;

    const titleEl = container.querySelector<HTMLElement>('[data-inline="title"]');
    if (titleEl) this.bindInlineEdit(titleEl, s.id, 'title');

    const blocksRoot = container.querySelector('[data-blocks]');
    if (!blocksRoot) return;

    blocks.forEach((b) => {
      const p = document.createElement('p');
      p.style.fontFamily = b.fontFamily || theme.bodyFont;
      p.style.fontSize = `${b.fontSize || 16}px`;
      p.style.fontWeight = b.bold ? '700' : '400';
      p.style.fontStyle = b.italic ? 'italic' : 'normal';
      p.style.textAlign = b.align || 'left';
      p.style.letterSpacing = `${b.letterSpacing || 0}px`;
      p.style.lineHeight = String(b.lineHeight || 1.75);
      p.style.color = b.color || theme.textColor;

      if (b.gradientText) {
        p.style.background = `linear-gradient(90deg, ${theme.accentColor}, ${theme.glowColor}, ${theme.textColor})`;
        p.style.webkitBackgroundClip = 'text';
        p.style.webkitTextFillColor = 'transparent';
      }
      if (b.neonText) {
        p.style.textShadow = `0 0 12px ${theme.glowColor}, 0 0 24px ${theme.glowColor}88`;
      } else if (b.textShadow) {
        p.style.textShadow = '0 4px 16px rgba(0,0,0,0.6)';
      }

      if (b.animation && b.animation !== 'none' && b.animation !== 'typewriter') {
        p.classList.add(`bday-anim-${b.animation}`);
        p.style.animationDuration = '650ms';
      }

      p.textContent = b.content;
      if (this.opts.mode === 'editor') {
        p.contentEditable = 'true';
        p.classList.add('outline-none', 'focus:ring-1', 'focus:ring-amber-400/50', 'rounded', 'px-1');
        p.addEventListener('blur', () => {
          this.opts.onInlineTextChange?.(s.id, `block:${b.id}`, p.innerText.trim());
        });
      }
      blocksRoot.appendChild(p);
    });
  }

  private renderGallery(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig, isMobile: boolean): void {
    const photos = s.photos || [];
    const layout = s.galleryLayout || 'cards3d';

    container.className = 'space-y-6';
    container.innerHTML = `
      <div class="flex items-end justify-between gap-4">
        <div>
          <p class="text-xs uppercase tracking-widest" style="color:${escapeHtml(theme.accentColor)}">Moments</p>
          <h2 class="text-2xl md:text-3xl font-bold" style="font-family:${escapeHtml(theme.displayFont)}">${escapeHtml(s.title)}</h2>
        </div>
        <span class="text-xs opacity-65 tabular-nums">${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}</span>
      </div>
      <div data-gallery-body></div>
    `;

    const body = container.querySelector('[data-gallery-body]');
    if (!body) return;

    if (photos.length === 0) {
      body.innerHTML = `<div class="py-12 text-center rounded-xl border border-dashed opacity-70" style="border-color:${escapeHtml(theme.borderColor)}">No photos in gallery yet. Upload photos in the Studio Inspector.</div>`;
      return;
    }

    if (layout === 'slider') {
      const curIdx = Math.min(photos.length - 1, this.sliderIndex.get(s.id) || 0);
      const active = photos[curIdx];
      const src = this.getMediaSrc(active.mediaId, active.src);
      body.innerHTML = `
        <div class="space-y-4">
          <div class="relative aspect-[16/10] rounded-2xl overflow-hidden border" style="border-color:${escapeHtml(theme.borderColor)}">
            <img src="${escapeHtml(src)}" ${active.mediaId ? `data-media-id="${escapeHtml(active.mediaId)}" data-fallback-src="${escapeHtml(active.src)}"` : ''} alt="${escapeHtml(active.caption)}" referrerPolicy="no-referrer" class="w-full h-full object-cover cursor-zoom-in" style="filter:${escapeHtml(getCssFilterForPreset(active.filter))}" />
            <div class="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/80 via-black/40 to-transparent text-white text-sm">
              ${escapeHtml(active.caption)}
            </div>
          </div>
          <div class="flex items-center justify-between">
            <button data-slide-prev class="px-4 py-2 rounded-lg border text-xs font-medium" style="border-color:${escapeHtml(theme.borderColor)}">Previous</button>
            <span class="text-xs tabular-nums opacity-75">${curIdx + 1} / ${photos.length}</span>
            <button data-slide-next class="px-4 py-2 rounded-lg border text-xs font-medium" style="border-color:${escapeHtml(theme.borderColor)}">Next</button>
          </div>
        </div>
      `;
      body.querySelector('img')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openLightbox(active);
      });
      body.querySelector('[data-slide-prev]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.sliderIndex.set(s.id, (curIdx - 1 + photos.length) % photos.length);
        this.renderStageOnly();
      });
      body.querySelector('[data-slide-next]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.sliderIndex.set(s.id, (curIdx + 1) % photos.length);
        this.renderStageOnly();
      });
      return;
    }

    const grid = document.createElement('div');
    if (layout === 'masonry' && !isMobile) {
      grid.className = 'columns-1 sm:columns-2 lg:columns-3 gap-5 space-y-5';
    } else {
      grid.className = isMobile ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5';
    }

    photos.forEach((ph) => {
      const card = document.createElement('figure');
      const borderCls =
        ph.borderStyle === 'polaroid'
          ? 'bg-stone-100 text-stone-900 p-3 pb-4 rounded-lg shadow-xl'
          : ph.borderStyle === 'gold'
          ? 'rounded-xl overflow-hidden border-2'
          : ph.borderStyle === 'thin'
          ? 'rounded-xl overflow-hidden border'
          : 'rounded-xl overflow-hidden';

      card.className = `${borderCls} ${layout === 'cards3d' ? 'card-3d-tilt' : ''} ${
        layout === 'masonry' && !isMobile ? 'break-inside-avoid' : ''
      } cursor-zoom-in`;

      if (ph.borderStyle === 'gold') {
        card.style.borderColor = theme.accentColor;
      } else if (ph.borderStyle === 'thin') {
        card.style.borderColor = theme.borderColor;
      }

      const src = this.getMediaSrc(ph.mediaId, ph.src);
      const filterCss = getCssFilterForPreset(ph.filter);
      card.innerHTML = `
        <div class="${layout === 'masonry' ? 'w-full' : 'aspect-[4/3]'} overflow-hidden rounded-lg bg-black/20">
          <img src="${escapeHtml(src)}" ${ph.mediaId ? `data-media-id="${escapeHtml(ph.mediaId)}" data-fallback-src="${escapeHtml(ph.src)}"` : ''} alt="${escapeHtml(ph.caption)}" referrerPolicy="no-referrer" class="w-full h-full object-cover transition-transform duration-300 hover:scale-105" style="filter:${escapeHtml(filterCss)}" />
        </div>
        ${ph.caption ? `<figcaption class="mt-2.5 px-1 text-xs leading-relaxed ${ph.borderStyle === 'polaroid' ? 'text-stone-700 font-medium' : 'opacity-80'}">${escapeHtml(ph.caption)}</figcaption>` : ''}
      `;
      card.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openLightbox(ph);
      });
      grid.appendChild(card);
    });

    body.appendChild(grid);
  }

  private openLightbox(photo: GalleryPhoto): void {
    const src = this.getMediaSrc(photo.mediaId, photo.src);
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[9990] bg-black/90 backdrop-blur-md flex items-center justify-center p-4';
    modal.innerHTML = `
      <div class="relative max-w-4xl w-full max-h-[90vh] flex flex-col items-center gap-3">
        <button data-close class="self-end px-4 py-2 rounded-lg bg-white/10 text-white text-xs font-medium hover:bg-white/20">Close</button>
        <img src="${escapeHtml(src)}" alt="${escapeHtml(photo.caption)}" referrerPolicy="no-referrer" class="max-h-[75vh] max-w-full rounded-xl object-contain shadow-2xl" style="filter:${escapeHtml(getCssFilterForPreset(photo.filter))}" />
        ${photo.caption ? `<p class="text-sm text-stone-200 text-center max-w-xl">${escapeHtml(photo.caption)}</p>` : ''}
      </div>
    `;
    modal.addEventListener('click', (e) => {
      if (e.target === modal || (e.target as HTMLElement).closest('[data-close]')) {
        modal.remove();
      }
    });
    document.body.appendChild(modal);
  }

  private renderTimeline(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig): void {
    const memories = s.memories || [];
    container.className = 'space-y-6';
    container.innerHTML = `
      <div>
        <p class="text-xs uppercase tracking-widest" style="color:${escapeHtml(theme.accentColor)}">Milestones</p>
        <h2 class="text-2xl md:text-3xl font-bold" style="font-family:${escapeHtml(theme.displayFont)}">${escapeHtml(s.title)}</h2>
      </div>
      <div class="space-y-5 relative pl-6 border-l" style="border-color:${escapeHtml(theme.borderColor)}">
        ${memories
          .map((m) => {
            const img = this.getMediaSrc(m.mediaId, m.imageSrc);
            return `
            <div class="relative rounded-xl p-4 border grid md:grid-cols-12 gap-4 items-center" style="border-color:${escapeHtml(theme.borderColor)}">
              <span class="absolute -left-[31px] top-6 w-3 h-3 rounded-full" style="background:${escapeHtml(theme.accentColor)}"></span>
              <div class="${img ? 'md:col-span-8' : 'md:col-span-12'} space-y-1.5">
                <div class="text-xs font-medium uppercase tracking-wider" style="color:${escapeHtml(theme.accentColor)}">${escapeHtml(m.date)}</div>
                <h3 class="text-lg font-semibold">${escapeHtml(m.title)}</h3>
                <p class="text-sm leading-relaxed" style="color:${escapeHtml(theme.mutedTextColor)}">${escapeHtml(m.description)}</p>
              </div>
              ${
                img
                  ? `<div class="md:col-span-4 aspect-[4/3] rounded-lg overflow-hidden">
                       <img src="${escapeHtml(img)}" alt="${escapeHtml(m.title)}" referrerPolicy="no-referrer" class="w-full h-full object-cover" />
                     </div>`
                  : ''
              }
            </div>`;
          })
          .join('')}
      </div>
    `;
  }

  private renderSurprise(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig): void {
    const opened = this.surpriseOpened.has(s.id);
    container.className = 'text-center max-w-xl mx-auto space-y-6 py-4';
    container.innerHTML = `
      <div>
        <p class="text-xs uppercase tracking-widest" style="color:${escapeHtml(theme.accentColor)}">Surprise</p>
        <h2 class="text-2xl md:text-3xl font-bold mt-1" style="font-family:${escapeHtml(theme.displayFont)}">${escapeHtml(s.title)}</h2>
      </div>
      <div class="flex flex-col items-center gap-4">
        <button data-gift-btn class="group relative w-36 h-36 rounded-2xl border flex flex-col items-center justify-center transition-transform hover:scale-105 active:scale-95"
          style="border-color:${escapeHtml(theme.accentColor)}; background:${escapeHtml(theme.bgColor)}; box-shadow: 0 0 36px -10px ${escapeHtml(theme.glowColor)}66;">
          <svg viewBox="0 0 64 64" class="w-16 h-16 transition-transform duration-500 ${opened ? '-translate-y-2 scale-110' : ''}" fill="none" stroke="${escapeHtml(theme.accentColor)}" stroke-width="2.2">
            <rect x="10" y="26" width="44" height="28" rx="4" />
            <rect x="6" y="18" width="52" height="8" rx="3" style="${opened ? 'transform: translateY(-10px) rotate(-10deg); transform-origin: center;' : ''}" />
            <line x1="32" y1="18" x2="32" y2="54" />
            <path d="M32 18 C24 8, 16 14, 24 18 Z" />
            <path d="M32 18 C40 8, 48 14, 40 18 Z" />
          </svg>
          <span class="text-xs font-medium mt-1">${opened ? 'Opened!' : 'Tap to Open'}</span>
        </button>
        ${
          opened
            ? `<div class="w-full rounded-2xl p-6 border text-center space-y-2 bday-anim-zoomIn" style="border-color:${escapeHtml(theme.accentColor)}; animation-duration:450ms">
                 <h3 class="text-xl font-bold" style="color:${escapeHtml(theme.accentColor)}; font-family:${escapeHtml(theme.displayFont)}">${escapeHtml(s.giftHiddenTitle || 'Your Special Surprise')}</h3>
                 <p class="text-sm leading-relaxed">${escapeHtml(s.giftHiddenMessage || '')}</p>
               </div>`
            : `<p class="text-sm opacity-75">${escapeHtml(s.giftLabel || 'Click the gift box to reveal your hidden surprise')}</p>`
        }
      </div>
    `;

    container.querySelector('[data-gift-btn]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.surpriseOpened.has(s.id)) {
        this.surpriseOpened.add(s.id);
        this.particles?.triggerCelebrationBurst('hearts');
        this.particles?.triggerCelebrationBurst('confetti');
      } else {
        this.surpriseOpened.delete(s.id);
      }
      this.renderStageOnly();
    });
  }

  private renderCake(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig): void {
    const blown = this.candlesBlown.has(s.id);
    const candleCount = Math.max(1, Math.min(12, s.cakeCandlesCount || 5));
    const cakeImg = safeUrl(s.cakeImageSrc || '');

    const candlesHtml = Array.from({ length: candleCount })
      .map(
        () => `
        <div class="flex flex-col items-center">
          <div class="w-3 h-5 flex items-center justify-center">
            ${
              blown
                ? `<span class="w-1.5 h-3 rounded-full bg-stone-400/40 blur-[1px]"></span>`
                : `<span class="candle-flame w-2.5 h-4 rounded-full bg-gradient-to-t from-amber-500 via-yellow-300 to-white shadow-[0_0_12px_#fbbf24]"></span>`
            }
          </div>
          <div class="w-2 h-8 rounded-sm" style="background: linear-gradient(180deg, ${escapeHtml(theme.accentColor)}, ${escapeHtml(theme.buttonColor)})"></div>
        </div>`
      )
      .join('');

    container.className = 'text-center max-w-xl mx-auto space-y-6';
    container.innerHTML = `
      <div>
        <p class="text-xs uppercase tracking-widest" style="color:${escapeHtml(theme.accentColor)}">Celebration Cake</p>
        <h2 class="text-2xl md:text-3xl font-bold mt-1" style="font-family:${escapeHtml(theme.displayFont)}">${escapeHtml(s.cakeWishHeading || s.title)}</h2>
      </div>
      <div class="relative mx-auto w-64 space-y-2 pt-2">
        <div class="flex items-end justify-center gap-3 px-4">${candlesHtml}</div>
        ${
          cakeImg
            ? `<div class="w-56 h-56 mx-auto rounded-2xl overflow-hidden border shadow-2xl" style="border-color:${escapeHtml(theme.borderColor)}">
                 <img src="${escapeHtml(cakeImg)}" alt="Birthday Cake" referrerPolicy="no-referrer" class="w-full h-full object-cover" />
               </div>`
            : `<div class="w-56 h-32 mx-auto rounded-2xl border flex items-center justify-center" style="border-color:${escapeHtml(theme.borderColor)}">Artisan Cake</div>`
        }
      </div>
      <div class="space-y-3">
        <button data-blow-candles class="px-6 py-3 rounded-xl font-semibold text-sm transition-transform active:scale-95"
          style="background:${escapeHtml(theme.buttonColor)}; color:${escapeHtml(theme.buttonTextColor)}">
          ${blown ? 'Relight Candles' : 'Blow Out Candles'}
        </button>
        ${
          blown
            ? `<p class="text-sm font-medium bday-anim-fadeIn" style="color:${escapeHtml(theme.accentColor)}; animation-duration:500ms">${escapeHtml(s.cakeAfterBlowMessage || 'May all your wishes come true!')}</p>`
            : ''
        }
      </div>
    `;

    container.querySelector('[data-blow-candles]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.candlesBlown.has(s.id)) {
        this.candlesBlown.add(s.id);
        this.particles?.triggerCelebrationBurst('confetti');
        this.particles?.triggerCelebrationBurst('fireworks');
      } else {
        this.candlesBlown.delete(s.id);
      }
      this.renderStageOnly();
    });
  }

  private renderVideo(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig): void {
    const videos = s.videos || [];
    container.className = 'space-y-5';
    container.innerHTML = `
      <div>
        <p class="text-xs uppercase tracking-widest" style="color:${escapeHtml(theme.accentColor)}">Video Memories</p>
        <h2 class="text-2xl md:text-3xl font-bold" style="font-family:${escapeHtml(theme.displayFont)}">${escapeHtml(s.title)}</h2>
      </div>
      <div class="grid gap-5 ${videos.length > 1 ? 'md:grid-cols-2' : ''}" data-video-list></div>
    `;

    const list = container.querySelector('[data-video-list]');
    if (!list) return;

    videos.forEach((v) => {
      const url = this.getMediaSrc(v.mediaId, v.url, 'video');
      const card = document.createElement('div');
      card.className = 'rounded-2xl overflow-hidden border p-4 space-y-3';
      card.style.borderColor = theme.borderColor;

      const embed = parseVideoEmbed(url);
      if (embed.type === 'iframe') {
        card.innerHTML = `
          <div class="aspect-video rounded-xl overflow-hidden bg-black">
            <iframe class="w-full h-full" src="${escapeHtml(embed.src)}" title="${escapeHtml(v.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
          </div>
          <p class="text-sm font-medium">${escapeHtml(v.title)}</p>
        `;
      } else if (embed.type === 'video' && embed.src) {
        card.innerHTML = `
          <video controls playsinline poster="${escapeHtml(safeUrl(v.poster || ''))}" ${v.mediaId ? `data-media-id="${escapeHtml(v.mediaId)}" data-fallback-src="${escapeHtml(v.url)}"` : ''} class="w-full aspect-video rounded-xl bg-black">
            <source src="${escapeHtml(embed.src)}" />
          </video>
          <p class="text-sm font-medium">${escapeHtml(v.title)}</p>
        `;
      } else {
        card.innerHTML = `
          <div class="aspect-video rounded-xl border border-dashed flex flex-col items-center justify-center p-6 text-center opacity-75" style="border-color:${escapeHtml(theme.borderColor)}">
            <p class="text-sm font-medium">${escapeHtml(v.title)}</p>
            <p class="text-xs opacity-70 mt-1">Upload an MP4 video or paste a YouTube, Shorts, Vimeo, Google Drive, or MP4 link in Studio Inspector.</p>
          </div>
        `;
      }
      list.appendChild(card);
    });
  }

  private playTrack(track: MusicTrack, _sectionId: string): void {
    this.activeTrackId = track.id;
    birthdayAudioEngine.setVolume(this.musicVolume);
    birthdayAudioEngine.setLoop(this.musicLoop);

    if (track.sourceType === 'synth' || (!track.url && !track.mediaId)) {
      birthdayAudioEngine.playSynth(track.synthPreset || 'music-box', () => {
        this.activeTrackId = null;
        this.renderStageOnly();
      });
    } else {
      const url = this.getMediaSrc(track.mediaId, track.url || '', 'audio');
      if (url) {
        void birthdayAudioEngine.playAudioUrl(url, () => {
          this.activeTrackId = null;
          this.renderStageOnly();
        });
      }
    }
    this.renderStageOnly();
  }

  private renderMusic(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig): void {
    const tracks = s.tracks || [];
    const playing = birthdayAudioEngine.getIsPlaying();
    const active = tracks.find((t) => t.id === this.activeTrackId) || tracks[0];

    container.className = 'space-y-5';
    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p class="text-xs uppercase tracking-widest" style="color:${escapeHtml(theme.accentColor)}">Soundtrack</p>
          <h2 class="text-2xl md:text-3xl font-bold" style="font-family:${escapeHtml(theme.displayFont)}">${escapeHtml(s.title)}</h2>
        </div>
        <div class="flex items-center gap-3 text-xs">
          <label class="flex items-center gap-2 cursor-pointer">
            <span>Volume</span>
            <input data-music-vol type="range" min="0" max="100" value="${Math.round(this.musicVolume * 100)}" class="w-24 accent-amber-400" />
          </label>
          <button data-music-loop class="px-3 py-1.5 rounded-lg border text-xs font-medium" style="border-color:${escapeHtml(theme.borderColor)}">
            Loop: ${this.musicLoop ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      <div class="rounded-2xl p-5 border flex flex-col sm:flex-row items-center gap-5" style="border-color:${escapeHtml(theme.borderColor)}">
        <div class="w-16 h-16 rounded-full border-2 flex items-center justify-center shrink-0 ${playing ? 'vinyl-spinning' : ''}" style="border-color:${escapeHtml(theme.accentColor)}; background:${escapeHtml(theme.bgColor)}">
          <div class="w-4 h-4 rounded-full" style="background:${escapeHtml(theme.accentColor)}"></div>
        </div>
        <div class="flex-1 min-w-0 text-center sm:text-left">
          <div class="font-semibold truncate">${escapeHtml(active?.title || 'Birthday Soundtrack')}</div>
          <div class="text-xs opacity-70 truncate">${escapeHtml(active?.artist || 'Atelier Lumi Audio')}</div>
        </div>
        <button data-music-toggle class="px-5 py-2.5 rounded-xl font-semibold text-sm shrink-0 whitespace-nowrap"
          style="background:${escapeHtml(theme.buttonColor)}; color:${escapeHtml(theme.buttonTextColor)}">
          ${playing ? 'Pause Music' : 'Play Music'}
        </button>
      </div>

      <div class="grid sm:grid-cols-2 md:grid-cols-3 gap-3">
        ${tracks
          .map(
            (t) => `
          <button data-track-id="${escapeHtml(t.id)}" class="text-left p-3.5 rounded-xl border transition-colors ${
              this.activeTrackId === t.id && playing ? 'ring-1' : 'opacity-85 hover:opacity-100'
            }" style="border-color:${escapeHtml(this.activeTrackId === t.id ? theme.accentColor : theme.borderColor)}">
            <div class="text-sm font-medium truncate">${escapeHtml(t.title)}</div>
            <div class="text-xs opacity-65 truncate">${escapeHtml(t.artist)}</div>
          </button>`
          )
          .join('')}
      </div>
    `;

    container.querySelector('[data-music-toggle]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (birthdayAudioEngine.getIsPlaying()) {
        birthdayAudioEngine.stop();
        this.renderStageOnly();
      } else if (active) {
        this.playTrack(active, s.id);
      }
    });

    container.querySelector('[data-music-vol]')?.addEventListener('input', (e) => {
      e.stopPropagation();
      const val = Number((e.target as HTMLInputElement).value) / 100;
      this.musicVolume = val;
      birthdayAudioEngine.setVolume(val);
    });

    container.querySelector('[data-music-loop]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.musicLoop = !this.musicLoop;
      birthdayAudioEngine.setLoop(this.musicLoop);
      this.renderStageOnly();
    });

    container.querySelectorAll<HTMLButtonElement>('[data-track-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const found = tracks.find((t) => t.id === btn.dataset.trackId);
        if (found) this.playTrack(found, s.id);
      });
    });
  }

  private renderFinalWish(container: HTMLElement, s: BirthdaySection, theme: ThemeConfig): void {
    const ctaUrl = safeUrl(s.finalCtaUrl || '');
    const ctaLabel = escapeHtml(s.finalCtaText || 'Launch Fireworks & Confetti');
    const ctaCls = 'inline-block px-7 py-3.5 rounded-xl font-semibold text-sm transition-transform active:scale-95';
    const ctaStyle = `background:${escapeHtml(theme.buttonColor)}; color:${escapeHtml(theme.buttonTextColor)}; box-shadow: 0 10px 30px -8px ${escapeHtml(theme.glowColor)}80;`;

    container.className = 'text-center py-6 space-y-5 max-w-2xl mx-auto';
    container.innerHTML = `
      <p class="text-xs uppercase tracking-[0.22em]" style="color:${escapeHtml(theme.accentColor)}">Grand Finale</p>
      <h2 data-inline="finalHeadline" class="text-3xl md:text-5xl font-bold text-balance" style="font-family:${escapeHtml(theme.displayFont)}">
        ${escapeHtml(s.finalHeadline || s.title)}
      </h2>
      <p data-inline="finalMessage" class="text-base leading-relaxed" style="color:${escapeHtml(theme.mutedTextColor)}">
        ${escapeHtml(s.finalMessage || '')}
      </p>
      <div class="pt-2">
        ${
          ctaUrl
            ? `<a data-finale-burst href="${escapeHtml(ctaUrl)}" target="_blank" rel="noopener noreferrer" class="${ctaCls}" style="${ctaStyle}">${ctaLabel}</a>`
            : `<button data-finale-burst class="${ctaCls}" style="${ctaStyle}">${ctaLabel}</button>`
        }
      </div>
    `;

    const hEl = container.querySelector<HTMLElement>('[data-inline="finalHeadline"]');
    const mEl = container.querySelector<HTMLElement>('[data-inline="finalMessage"]');
    if (hEl) this.bindInlineEdit(hEl, s.id, 'finalHeadline');
    if (mEl) this.bindInlineEdit(mEl, s.id, 'finalMessage');

    container.querySelector('[data-finale-burst]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.particles?.triggerCelebrationBurst('fireworks');
      this.particles?.triggerCelebrationBurst('confetti');
    });
  }

  private startCountdownTimers(): void {
    const roots = this.root.querySelectorAll<HTMLElement>('[data-countdown-root]');
    if (roots.length === 0) return;

    const updateOnce = () => {
      const now = Date.now();
      roots.forEach((el) => {
        const rawDate = el.dataset.targetDate || '';
        const target = rawDate ? new Date(`${rawDate}T00:00:00`).getTime() : now;
        const diff = Math.max(0, target - now);
        const days = Math.floor(diff / 86400000);
        const hours = Math.floor((diff % 86400000) / 3600000);
        const mins = Math.floor((diff % 3600000) / 60000);
        const secs = Math.floor((diff % 60000) / 1000);
        const setVal = (key: string, v: number) => {
          const targetEl = el.querySelector(`[data-cd="${key}"]`);
          if (targetEl) targetEl.textContent = String(v).padStart(2, '0');
        };
        setVal('days', days);
        setVal('hours', hours);
        setVal('mins', mins);
        setVal('secs', secs);
      });
    };

    updateOnce();
    this.countdownTimer = window.setInterval(updateOnce, 1000);
  }

  private setupCustomCursor(): void {
    const mode = this.opts.project.settings.customCursor;
    if (this.cursorMoveHandler) {
      window.removeEventListener('mousemove', this.cursorMoveHandler);
      this.cursorMoveHandler = null;
    }
    this.cursorEl?.remove();
    this.cursorEl = null;

    if (!mode || mode === 'default' || window.matchMedia('(pointer: coarse)').matches) return;

    const el = document.createElement('div');
    el.className = 'pointer-events-none fixed top-0 left-0 z-[9995] transition-transform duration-75';
    if (mode === 'gold-ring') {
      el.className += ' w-6 h-6 rounded-full border-2 border-amber-400/80 -translate-x-1/2 -translate-y-1/2';
    } else if (mode === 'sparkle') {
      el.textContent = '✦';
      el.className += ' text-amber-300 text-lg -translate-x-1/2 -translate-y-1/2';
    } else if (mode === 'heart') {
      el.textContent = '♥';
      el.className += ' text-rose-400 text-base -translate-x-1/2 -translate-y-1/2';
    }
    document.body.appendChild(el);
    this.cursorEl = el;

    this.cursorMoveHandler = (e: MouseEvent) => {
      el.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) translate(-50%, -50%)`;
    };
    window.addEventListener('mousemove', this.cursorMoveHandler, { passive: true });
  }
}
