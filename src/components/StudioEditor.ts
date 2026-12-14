import { User } from 'firebase/auth';
import { ANIMATION_OPTIONS, FONT_OPTIONS, THEME_PRESETS } from '../data/themes';
import { IMG_CAKE, IMG_HERO_GOLD, IMG_PORTRAIT } from '../data/templates';
import { birthdayAudioEngine, getProjectMediaFromIndexedDb } from '../services/mediaStorage';
import {
  createProjectVersion,
  listProjectVersions,
  saveCustomTemplate,
  saveProjectToCloud,
} from '../services/projectService';
import {
  AnimationEffect,
  BirthdayProject,
  BirthdaySection,
  GalleryLayout,
  ImageFilterPreset,
  ProjectVersion,
  SectionType,
  ThemePresetId,
} from '../types/studio';
import { createId, deepClone, escapeHtml, normalizeDirectMediaUrl, safeUrl } from '../utils/sanitize';
import { BirthdayWebsiteRenderer } from './BirthdayRenderer';
import { MediaManagerModal } from './MediaManagerModal';
import { PublishShareModal } from './PublishShareModal';
import { showToast } from './Toast';

export interface StudioEditorOptions {
  user: User;
  project: BirthdayProject;
  onBackToDashboard: () => void;
  onProjectChanged: (project: BirthdayProject) => void;
}

const SECTION_CATALOG: Array<{ type: SectionType; label: string; desc: string }> = [
  { type: 'opening', label: 'Opening Screen', desc: 'Full intro with reveal button & sparkles' },
  { type: 'hero', label: 'Hero Showcase', desc: 'Portrait, headline & live birthday countdown' },
  { type: 'message', label: 'Birthday Letter', desc: 'Rich multi-block personal birthday letter' },
  { type: 'gallery', label: 'Photo Gallery', desc: 'Grid, Masonry, Slider or 3D Photo Cards' },
  { type: 'timeline', label: 'Memories Timeline', desc: 'Dated milestones with photos & notes' },
  { type: 'surprise', label: 'Surprise Gift Box', desc: 'Interactive gift box reveal & confetti' },
  { type: 'cake', label: 'Birthday Cake', desc: 'Interactive candles & blow-out wish' },
  { type: 'video', label: 'Video Section', desc: 'Uploaded video or YouTube greeting' },
  { type: 'music', label: 'Music Player', desc: 'Built-in melodies, MP3 upload & playlist' },
  { type: 'finalWish', label: 'Final Wish', desc: 'Grand finale with fireworks & balloons' },
];

export class StudioEditor {
  private root: HTMLElement;
  private opts: StudioEditorOptions;
  private project: BirthdayProject;
  private renderer: BirthdayWebsiteRenderer | null = null;
  private selectedSectionId: string | null = null;
  private rightTab: 'element' | 'theme' | 'settings' = 'element';
  private device: 'desktop' | 'tablet' | 'mobile' = 'desktop';
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private autoSaveTimer: number | null = null;
  private saveStateLabel = 'Saved';
  private versions: ProjectVersion[] = [];

  constructor(root: HTMLElement, opts: StudioEditorOptions) {
    this.root = root;
    this.opts = opts;
    this.project = deepClone(opts.project);
    this.selectedSectionId = this.project.sections[0]?.id || null;
    this.renderShell();
    void this.loadVersions();
  }

  public destroy(): void {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
    }
    this.renderer?.destroy();
    this.renderer = null;
  }

  private async loadVersions(): Promise<void> {
    try {
      this.versions = await listProjectVersions(this.project.id, this.opts.user.uid);
      if (this.rightTab === 'settings') {
        this.renderInspector();
      }
    } catch {
      this.versions = [];
    }
  }

  private pushHistory(): void {
    const snap = JSON.stringify({
      themeConfig: this.project.themeConfig,
      settings: this.project.settings,
      sections: this.project.sections,
      title: this.project.title,
      celebrantName: this.project.celebrantName,
      celebrantAge: this.project.celebrantAge,
      birthdayDate: this.project.birthdayDate,
    });
    if (this.undoStack[this.undoStack.length - 1] !== snap) {
      this.undoStack.push(snap);
      if (this.undoStack.length > 30) this.undoStack.shift();
      this.redoStack = [];
    }
  }

  private applySnapshotJson(snapJson: string): void {
    const parsed = JSON.parse(snapJson) as Partial<BirthdayProject>;
    this.project = { ...this.project, ...parsed };
    if (!this.project.sections.some((s) => s.id === this.selectedSectionId)) {
      this.selectedSectionId = this.project.sections[0]?.id || null;
    }
    this.refreshCanvasAndPanels(false);
    this.scheduleAutoSave();
  }

  private undo(): void {
    if (this.undoStack.length === 0) return;
    const current = JSON.stringify({
      themeConfig: this.project.themeConfig,
      settings: this.project.settings,
      sections: this.project.sections,
      title: this.project.title,
      celebrantName: this.project.celebrantName,
      celebrantAge: this.project.celebrantAge,
      birthdayDate: this.project.birthdayDate,
    });
    this.redoStack.push(current);
    const prev = this.undoStack.pop()!;
    this.applySnapshotJson(prev);
  }

  private redo(): void {
    if (this.redoStack.length === 0) return;
    const current = JSON.stringify({
      themeConfig: this.project.themeConfig,
      settings: this.project.settings,
      sections: this.project.sections,
      title: this.project.title,
      celebrantName: this.project.celebrantName,
      celebrantAge: this.project.celebrantAge,
      birthdayDate: this.project.birthdayDate,
    });
    this.undoStack.push(current);
    const next = this.redoStack.pop()!;
    this.applySnapshotJson(next);
  }

  private scheduleAutoSave(): void {
    this.project.updatedAt = new Date().toISOString();
    this.setSaveLabel('Unsaved changes...');
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
    }
    this.autoSaveTimer = window.setTimeout(() => {
      void this.saveNow(true);
    }, 1500);
  }

  private setSaveLabel(label: string): void {
    this.saveStateLabel = label;
    const el = this.root.querySelector('[data-save-status]');
    if (el) el.textContent = label;
  }

  private async saveNow(silent = false): Promise<void> {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
    this.setSaveLabel('Saving...');
    try {
      await saveProjectToCloud(this.project);
      this.opts.onProjectChanged(this.project);
      this.setSaveLabel('Saved');
      if (!silent) showToast('Project saved to cloud.', 'success');
    } catch (err) {
      this.setSaveLabel('Save failed');
      if (!silent) showToast(err instanceof Error ? err.message : 'Failed to save.', 'error');
    }
  }

  private mutateProject(fn: () => void, refreshInspector = true): void {
    this.pushHistory();
    fn();
    this.refreshCanvasAndPanels(refreshInspector);
    this.scheduleAutoSave();
  }

  private getPresentationMode(): 'story' | 'scroll' {
    return this.project.settings?.presentationMode === 'scroll' ? 'scroll' : 'story';
  }

  private syncFlowButtons(): void {
    const mode = this.getPresentationMode();
    this.root.querySelectorAll<HTMLButtonElement>('[data-flow]').forEach((b) => {
      const active = b.dataset.flow === mode;
      b.className = `px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
        active ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
      }`;
    });
  }

  private hasProjectSong(): boolean {
    const s = this.project.settings;
    if (s?.bgSongUrl || s?.bgSongMediaId) return true;
    return this.project.sections.some(
      (sec) => sec.type === 'music' && sec.tracks?.some((t) => t.sourceType !== 'synth' && (t.url || t.mediaId))
    );
  }

  private getSongLabel(): string {
    const s = this.project.settings;
    if (s?.bgSongTitle && (s.bgSongUrl || s.bgSongMediaId)) {
      return `Song: ${s.bgSongTitle.length > 16 ? `${s.bgSongTitle.slice(0, 16)}...` : s.bgSongTitle}`;
    }
    if (s?.bgSongUrl || s?.bgSongMediaId) return 'Song: Fixed';
    return 'Fix Song';
  }

  private syncSongButton(): void {
    const btn = this.root.querySelector<HTMLButtonElement>('[data-open-song]');
    if (!btn) return;
    const fixed = this.hasProjectSong();
    btn.textContent = this.getSongLabel();
    btn.className = `px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap ${
      fixed
        ? 'border-amber-500/50 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
        : 'border-zinc-700 hover:bg-zinc-800 text-zinc-200'
    }`;
  }

  private refreshCanvasAndPanels(refreshInspector = true): void {
    this.syncFlowButtons();
    this.syncSongButton();
    this.renderLeftSections();
    this.syncRenderer();
    if (refreshInspector) {
      this.renderInspector();
    }
  }

  private syncRenderer(): void {
    const stage = this.root.querySelector<HTMLElement>('[data-canvas-stage]');
    if (!stage) return;
    stage.className = `mx-auto transition-all duration-200 rounded-2xl overflow-hidden border border-zinc-800 shadow-2xl ${
      this.device === 'mobile'
        ? 'w-[390px] max-w-full'
        : this.device === 'tablet'
        ? 'w-[768px] max-w-full'
        : 'w-full'
    }`;

    if (!this.renderer) {
      this.renderer = new BirthdayWebsiteRenderer(stage, {
        mode: 'editor',
        project: this.project,
        deviceWidth: this.device,
        selectedSectionId: this.selectedSectionId,
        onSelectSection: (id) => {
          this.selectedSectionId = id;
          this.rightTab = 'element';
          this.refreshCanvasAndPanels(true);
        },
        onInlineTextChange: (sectionId, field, value) => {
          this.mutateProject(() => {
            const sec = this.project.sections.find((s) => s.id === sectionId);
            if (!sec) return;
            if (field.startsWith('block:')) {
              const bid = field.slice(6);
              const block = sec.textBlocks?.find((b) => b.id === bid);
              if (block) block.content = value;
            } else {
              (sec as unknown as Record<string, unknown>)[field] = value;
            }
          }, true);
        },
        onReorderSection: (fromId, toId) => {
          this.mutateProject(() => {
            const fromIdx = this.project.sections.findIndex((s) => s.id === fromId);
            const toIdx = this.project.sections.findIndex((s) => s.id === toId);
            if (fromIdx < 0 || toIdx < 0) return;
            const [moved] = this.project.sections.splice(fromIdx, 1);
            this.project.sections.splice(toIdx, 0, moved);
          }, true);
        },
        onSectionAction: (id, action) => this.handleSectionAction(id, action),
      });
    } else {
      this.renderer.update({
        project: this.project,
        deviceWidth: this.device,
        selectedSectionId: this.selectedSectionId,
      });
    }
  }

  private handleSectionAction(
    sectionId: string,
    action: 'up' | 'down' | 'duplicate' | 'delete' | 'toggleVisible'
  ): void {
    const idx = this.project.sections.findIndex((s) => s.id === sectionId);
    if (idx < 0) return;

    this.mutateProject(() => {
      if (action === 'up' && idx > 0) {
        const [item] = this.project.sections.splice(idx, 1);
        this.project.sections.splice(idx - 1, 0, item);
      } else if (action === 'down' && idx < this.project.sections.length - 1) {
        const [item] = this.project.sections.splice(idx, 1);
        this.project.sections.splice(idx + 1, 0, item);
      } else if (action === 'duplicate') {
        const copy = deepClone(this.project.sections[idx]);
        copy.id = createId('sec');
        copy.title = `${copy.title} (Copy)`;
        this.project.sections.splice(idx + 1, 0, copy);
        this.selectedSectionId = copy.id;
      } else if (action === 'toggleVisible') {
        this.project.sections[idx].visible = !this.project.sections[idx].visible;
      } else if (action === 'delete') {
        this.project.sections.splice(idx, 1);
        this.selectedSectionId = this.project.sections[0]?.id || null;
      }
    }, true);
  }

  private addNewSection(type: SectionType): void {
    const theme = this.project.themeConfig;
    const baseApp = {
      paddingY: 56,
      paddingX: 28,
      borderRadius: 20,
      shadowDepth: 'soft' as const,
      bgOverride: '',
      textColorOverride: '',
      animation: 'fadeIn' as AnimationEffect,
      animDurationMs: 650,
      animDelayMs: 0,
      animRepeat: 'once' as const,
    };

    const newSec: BirthdaySection = {
      id: createId('sec'),
      type,
      visible: true,
      title: SECTION_CATALOG.find((c) => c.type === type)?.label || 'New Section',
      appearance: baseApp,
    };

    if (type === 'opening') {
      newSec.openingSubtitle = `A special celebration crafted for ${this.project.celebrantName}.`;
      newSec.openingButtonText = 'Open Surprise';
      newSec.openingEffect = 'sparkles';
    } else if (type === 'hero') {
      newSec.heroHeading = `Happy Birthday, ${this.project.celebrantName}`;
      newSec.heroSubtitle = 'Wishing you an unforgettable year ahead.';
      newSec.heroImageSrc = IMG_PORTRAIT;
      newSec.heroCtaText = 'Read Wishes';
      newSec.showCountdown = true;
    } else if (type === 'message') {
      newSec.letterSalutation = `Dear ${this.project.celebrantName},`;
      newSec.letterSignature = 'With love always';
      newSec.textBlocks = [
        {
          id: createId('txt'),
          content: 'Write your heartfelt birthday message here...',
          fontFamily: theme.bodyFont,
          fontSize: 16,
          bold: false,
          italic: false,
          align: 'left',
          letterSpacing: 0,
          lineHeight: 1.75,
          color: theme.textColor,
          gradientText: false,
          neonText: false,
          textShadow: false,
          animation: 'fadeIn',
        },
      ];
    } else if (type === 'gallery') {
      newSec.galleryLayout = 'grid';
      newSec.photos = [
        {
          id: createId('ph'),
          src: IMG_HERO_GOLD,
          caption: 'A golden celebration memory',
          filter: 'none',
          borderStyle: 'gold',
          animation: 'fadeIn',
        },
      ];
    } else if (type === 'timeline') {
      newSec.memories = [
        {
          id: createId('mem'),
          date: 'Special Day',
          title: 'A Favorite Memory',
          description: 'Describe a moment you never want to forget.',
          imageSrc: IMG_HERO_GOLD,
        },
      ];
    } else if (type === 'surprise') {
      newSec.giftLabel = 'Click to unwrap your hidden surprise';
      newSec.giftHiddenTitle = 'Surprise Revealed!';
      newSec.giftHiddenMessage = 'Your special birthday gift awaits tonight!';
    } else if (type === 'cake') {
      newSec.cakeImageSrc = IMG_CAKE;
      newSec.cakeCandlesCount = 5;
      newSec.cakeWishHeading = 'Make a Birthday Wish';
      newSec.cakeAfterBlowMessage = 'May every wish come true!';
    } else if (type === 'video') {
      newSec.videos = [{ id: createId('vid'), title: 'Birthday Greeting Video', url: '' }];
    } else if (type === 'music') {
      newSec.autoplayMusic = true;
      newSec.loopPlaylist = true;
      newSec.tracks = [];
    } else if (type === 'finalWish') {
      newSec.finalHeadline = `Happy Birthday, ${this.project.celebrantName}!`;
      newSec.finalMessage = 'May your year overflow with joy, health, and bright adventures.';
      newSec.finalEffect = 'fireworks';
    }

    this.mutateProject(() => {
      this.project.sections.push(newSec);
      this.selectedSectionId = newSec.id;
      this.rightTab = 'element';
    }, true);
    showToast(`Added ${newSec.title} section.`, 'success');
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <div class="h-screen flex flex-col bg-[#0B0C10] text-stone-100 overflow-hidden">
        <!-- Editor Top Bar -->
        <header class="h-14 px-4 border-b border-zinc-800/90 bg-[#0E1016] flex items-center justify-between gap-4 shrink-0">
          <div class="flex items-center gap-3 min-w-0">
            <button data-back-dash class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs font-medium whitespace-nowrap shrink-0">
              ← Studio
            </button>
            <input data-proj-title value="${escapeHtml(this.project.title)}"
              class="bg-transparent border border-transparent hover:border-zinc-700 focus:border-amber-500 rounded-lg px-2.5 py-1 text-sm font-semibold outline-none truncate max-w-[220px]" />
            <span data-save-status class="text-xs text-zinc-400 hidden sm:inline whitespace-nowrap">${escapeHtml(this.saveStateLabel)}</span>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <div class="flex items-center gap-1 bg-zinc-900/90 p-1 rounded-lg border border-zinc-800 shrink-0" title="Page Flow">
              <button data-flow="story" class="px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                this.getPresentationMode() === 'story' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
              }">One-by-One</button>
              <button data-flow="scroll" class="px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap ${
                this.getPresentationMode() === 'scroll' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
              }">Scroll</button>
            </div>
            <div class="flex items-center gap-1.5 bg-zinc-900/90 p-1 rounded-lg border border-zinc-800 shrink-0">
              <button data-device="desktop" class="px-2.5 py-1 rounded text-xs font-medium bg-zinc-800 text-white">Desktop</button>
              <button data-device="tablet" class="px-2.5 py-1 rounded text-xs font-medium text-zinc-400 hover:text-white">Tablet</button>
              <button data-device="mobile" class="px-2.5 py-1 rounded text-xs font-medium text-zinc-400 hover:text-white">Mobile</button>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <button data-undo class="px-2.5 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800 text-xs" title="Undo">Undo</button>
            <button data-redo class="px-2.5 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800 text-xs" title="Redo">Redo</button>
            <button data-open-song class="px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap"></button>
            <button data-open-media class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs font-medium whitespace-nowrap">Media</button>
            <button data-preview-modal class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs font-medium whitespace-nowrap">Preview</button>
            <button data-manual-save class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs font-medium whitespace-nowrap">Save</button>
            <button data-publish-btn class="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap">
              Publish & Share
            </button>
          </div>
        </header>

        <!-- 3-Column Visual Workspace -->
        <div class="flex-1 flex min-h-0 overflow-hidden">
          <!-- Left Sidebar: Section Layers & Add Catalog -->
          <aside class="w-64 border-r border-zinc-800/90 bg-[#0E1016] flex flex-col shrink-0 hidden lg:flex">
            <div class="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between">
              <span class="text-xs font-semibold uppercase tracking-wider text-zinc-400">Page Sections</span>
              <button data-toggle-add class="px-2 py-1 rounded bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 text-xs font-medium">+ Add</button>
            </div>
            <div data-add-drawer class="hidden p-3 border-b border-zinc-800 bg-zinc-950/80 max-h-64 overflow-y-auto space-y-1.5">
              ${SECTION_CATALOG.map(
                (c) => `
                <button data-add-type="${c.type}" class="w-full text-left p-2 rounded-lg hover:bg-zinc-800/80 border border-zinc-800/60 transition-colors">
                  <div class="text-xs font-medium text-stone-100">${escapeHtml(c.label)}</div>
                  <div class="text-[11px] text-zinc-500">${escapeHtml(c.desc)}</div>
                </button>`
              ).join('')}
            </div>
            <div data-left-sections class="flex-1 overflow-y-auto p-3 space-y-1.5"></div>
          </aside>

          <!-- Center Live Interactive Canvas -->
          <main class="flex-1 overflow-y-auto bg-[#07080B] p-4 md:p-8">
            <div data-canvas-stage></div>
          </main>

          <!-- Right Inspector Panel -->
          <aside class="w-80 xl:w-96 border-l border-zinc-800/90 bg-[#0E1016] flex flex-col shrink-0">
            <div class="p-2 border-b border-zinc-800 grid grid-cols-3 gap-1 bg-zinc-950/60">
              <button data-rtab="element" class="py-1.5 rounded-lg text-xs font-medium">Element</button>
              <button data-rtab="theme" class="py-1.5 rounded-lg text-xs font-medium">Theme</button>
              <button data-rtab="settings" class="py-1.5 rounded-lg text-xs font-medium">Settings</button>
            </div>
            <div data-inspector-body class="flex-1 overflow-y-auto p-4 space-y-5 text-xs"></div>
          </aside>
        </div>
      </div>
    `;

    this.bindShellEvents();
    this.syncSongButton();
    this.renderLeftSections();
    this.syncRenderer();
    this.renderInspector();
  }

  private bindShellEvents(): void {
    this.root.querySelector('[data-back-dash]')?.addEventListener('click', async () => {
      await this.saveNow(true);
      this.opts.onBackToDashboard();
    });

    this.root.querySelector<HTMLInputElement>('[data-proj-title]')?.addEventListener('change', (e) => {
      const v = (e.target as HTMLInputElement).value.trim() || 'Untitled Celebration';
      this.mutateProject(() => {
        this.project.title = v.slice(0, 140);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-flow]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextFlow = btn.dataset.flow === 'scroll' ? 'scroll' : 'story';
        if (this.getPresentationMode() === nextFlow) return;
        this.mutateProject(() => {
          this.project.settings.presentationMode = nextFlow;
        }, this.rightTab === 'settings');
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-device]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.device = btn.dataset.device as 'desktop' | 'tablet' | 'mobile';
        this.root.querySelectorAll<HTMLButtonElement>('[data-device]').forEach((b) => {
          const active = b.dataset.device === this.device;
          b.className = `px-2.5 py-1 rounded text-xs font-medium ${active ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white'}`;
        });
        this.syncRenderer();
      });
    });

    this.root.querySelector('[data-undo]')?.addEventListener('click', () => this.undo());
    this.root.querySelector('[data-redo]')?.addEventListener('click', () => this.redo());
    this.root.querySelector('[data-manual-save]')?.addEventListener('click', () => void this.saveNow(false));

    this.root.querySelector('[data-open-song]')?.addEventListener('click', () => {
      this.openProjectSongModal();
    });

    this.root.querySelector('[data-open-media]')?.addEventListener('click', () => {
      new MediaManagerModal({
        projectId: this.project.id,
        ownerId: this.opts.user.uid,
      });
    });

    this.root.querySelector('[data-preview-modal]')?.addEventListener('click', () => {
      this.openCleanPreviewModal();
    });

    this.root.querySelector('[data-publish-btn]')?.addEventListener('click', () => {
      new PublishShareModal({
        user: this.opts.user,
        project: this.project,
        onUpdated: (updated) => {
          this.project = deepClone(updated);
          this.opts.onProjectChanged(this.project);
        },
      });
    });

    this.root.querySelector('[data-toggle-add]')?.addEventListener('click', () => {
      this.root.querySelector('[data-add-drawer]')?.classList.toggle('hidden');
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-add-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.addNewSection(btn.dataset.addType as SectionType);
        this.root.querySelector('[data-add-drawer]')?.classList.add('hidden');
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-rtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.rightTab = btn.dataset.rtab as 'element' | 'theme' | 'settings';
        this.renderInspector();
      });
    });
  }

  private openProjectSongModal(): void {
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[9982] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4';
    document.body.appendChild(modal);

    const renderSongModal = () => {
      const s = this.project.settings;
      const fixed = Boolean(s.bgSongUrl || s.bgSongMediaId);
      const urlVal = s.bgSongUrl && !s.bgSongUrl.startsWith('data:') ? s.bgSongUrl : '';
      const playing = birthdayAudioEngine.getIsPlaying();

      modal.innerHTML = `
        <div class="w-full max-w-lg rounded-2xl border border-zinc-800 bg-[#111319] text-stone-100 shadow-2xl overflow-hidden">
          <div class="px-6 py-4 border-b border-zinc-800 flex items-center justify-between gap-4">
            <div>
              <h2 class="text-base font-semibold">Project Song</h2>
              <p class="text-xs text-zinc-400">Fix one song and it plays seamlessly across the entire birthday website.</p>
            </div>
            <button data-song-close class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs font-medium">Close</button>
          </div>

          <div class="p-6 space-y-5 text-xs">
            <div class="p-4 rounded-xl border border-zinc-800 bg-zinc-950/80 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="text-[11px] uppercase tracking-wider text-zinc-500">Current Project Song</div>
                <div class="text-sm font-medium truncate mt-0.5 ${fixed ? 'text-amber-300' : 'text-zinc-400'}">
                  ${fixed ? escapeHtml(s.bgSongTitle || 'Birthday Song') : 'No song fixed yet'}
                </div>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                ${
                  fixed
                    ? `<button data-song-test class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 font-medium">${playing ? 'Stop' : 'Test Play'}</button>
                       <button data-song-clear class="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-400 hover:bg-rose-950/50 font-medium">Remove</button>`
                    : ''
                }
              </div>
            </div>

            <button data-song-upload class="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs">
              Upload MP3 / Pick from Library
            </button>

            <div class="space-y-1.5">
              <label class="block text-zinc-400">Or Paste Direct MP3 / Audio URL</label>
              <div class="flex items-center gap-2">
                <input data-song-url-title value="${escapeHtml(s.bgSongTitle || '')}" placeholder="Song name (optional)" class="w-32 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs" />
                <input data-song-url-input value="${escapeHtml(urlVal)}" placeholder="https://.../song.mp3" class="flex-1 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs" />
                <button data-song-url-apply type="button" class="px-3.5 py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 font-semibold shrink-0">Fix</button>
              </div>
            </div>

            <label class="flex items-center gap-2.5 cursor-pointer select-none pt-1">
              <input data-song-autoplay type="checkbox" ${s.bgSongAutoplay !== false ? 'checked' : ''} class="accent-amber-500 w-4 h-4" />
              <span class="text-zinc-300">Play this song automatically across the whole project</span>
            </label>
          </div>
        </div>
      `;

      const closeModal = () => {
        birthdayAudioEngine.stop();
        modal.remove();
      };

      modal.querySelector('[data-song-close]')?.addEventListener('click', closeModal);
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
      });

      modal.querySelector('[data-song-upload]')?.addEventListener('click', () => {
        new MediaManagerModal({
          projectId: this.project.id,
          ownerId: this.opts.user.uid,
          filterType: 'audio',
          onSelectMedia: (item) => {
            const cleanTitle = item.name.replace(/\.[^.]+$/, '') || 'Birthday Song';
            const inlineUrl = item.dataUrl && item.dataUrl.length <= 700_000 ? item.dataUrl : (item.externalUrl || '');
            this.mutateProject(() => {
              this.project.settings.bgSongTitle = cleanTitle;
              this.project.settings.bgSongMediaId = item.id;
              this.project.settings.bgSongUrl = inlineUrl;
              this.project.settings.bgSongAutoplay = true;
            }, true);
            if (item.dataUrl && item.dataUrl.length > 850_000) {
              showToast('Large MP3 fixed locally; keep files under 800KB or use an MP3 link for cross-device sharing.', 'info');
            } else {
              showToast(`"${cleanTitle}" fixed for the whole project!`, 'success');
            }
            renderSongModal();
          },
        });
      });

      const applyUrl = () => {
        const raw = modal.querySelector<HTMLInputElement>('[data-song-url-input]')?.value.trim() || '';
        const titleInput = modal.querySelector<HTMLInputElement>('[data-song-url-title]')?.value.trim() || '';
        const cleanUrl = normalizeDirectMediaUrl(raw, 'audio');
        if (!cleanUrl) {
          showToast('Please paste a valid MP3 or direct audio URL.', 'error');
          return;
        }
        const finalTitle = titleInput || 'Birthday Song';
        this.mutateProject(() => {
          this.project.settings.bgSongTitle = finalTitle;
          this.project.settings.bgSongUrl = cleanUrl;
          this.project.settings.bgSongMediaId = '';
          this.project.settings.bgSongAutoplay = true;
        }, true);
        showToast(`"${finalTitle}" fixed for the whole project!`, 'success');
        renderSongModal();
      };

      modal.querySelector('[data-song-url-apply]')?.addEventListener('click', applyUrl);
      modal.querySelector<HTMLInputElement>('[data-song-url-input]')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          applyUrl();
        }
      });

      modal.querySelector<HTMLInputElement>('[data-song-autoplay]')?.addEventListener('change', (e) => {
        const checked = (e.target as HTMLInputElement).checked;
        this.mutateProject(() => {
          this.project.settings.bgSongAutoplay = checked;
        }, true);
      });

      modal.querySelector('[data-song-clear]')?.addEventListener('click', () => {
        birthdayAudioEngine.stop();
        this.mutateProject(() => {
          this.project.settings.bgSongTitle = '';
          this.project.settings.bgSongUrl = '';
          this.project.settings.bgSongMediaId = '';
        }, true);
        showToast('Project song removed.', 'info');
        renderSongModal();
      });

      modal.querySelector('[data-song-test]')?.addEventListener('click', async () => {
        if (birthdayAudioEngine.getIsPlaying()) {
          birthdayAudioEngine.stop();
          renderSongModal();
          return;
        }
        const sNow = this.project.settings;
        let src = sNow.bgSongUrl || '';
        if (!src && sNow.bgSongMediaId) {
          const items = await getProjectMediaFromIndexedDb(this.project.id);
          const match = items.find((m) => m.id === sNow.bgSongMediaId);
          src = match?.dataUrl || match?.externalUrl || '';
        }
        if (!src) {
          showToast('Audio source unavailable right now.', 'error');
          return;
        }
        try {
          birthdayAudioEngine.setVolume(0.65);
          birthdayAudioEngine.setLoop(true);
          await birthdayAudioEngine.playAudioUrl(src, () => renderSongModal());
          renderSongModal();
        } catch {
          showToast('Unable to play this audio URL in browser.', 'error');
        }
      });
    };

    renderSongModal();
  }

  private openCleanPreviewModal(): void {
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[9985] bg-black/90 flex flex-col';
    modal.innerHTML = `
      <div class="h-12 px-5 bg-zinc-950 border-b border-zinc-800 flex items-center justify-between text-xs">
        <span class="font-medium text-amber-300">Clean Visitor Preview (How guests see your site)</span>
        <button data-close-prev class="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white">Exit Preview</button>
      </div>
      <div data-prev-mount class="flex-1 overflow-y-auto"></div>
    `;
    document.body.appendChild(modal);
    const mount = modal.querySelector<HTMLElement>('[data-prev-mount]')!;
    const previewRenderer = new BirthdayWebsiteRenderer(mount, {
      mode: 'public',
      project: deepClone(this.project),
      deviceWidth: this.device,
      mediaResolver: async (mediaId, fallbackSrc) => {
        const items = await getProjectMediaFromIndexedDb(this.project.id);
        const found = items.find((m) => m.id === mediaId);
        return found?.dataUrl || found?.externalUrl || fallbackSrc;
      },
    });
    modal.querySelector('[data-close-prev]')?.addEventListener('click', () => {
      previewRenderer.destroy();
      modal.remove();
    });
  }

  private renderLeftSections(): void {
    const list = this.root.querySelector('[data-left-sections]');
    if (!list) return;
    list.innerHTML = this.project.sections
      .map(
        (sec, i) => `
      <div data-lsec="${escapeHtml(sec.id)}" class="group flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
          this.selectedSectionId === sec.id
            ? 'bg-amber-500/10 border-amber-500/50 text-amber-200'
            : 'bg-zinc-950/60 border-zinc-800/80 text-zinc-300 hover:border-zinc-700'
        }">
        <div class="min-w-0">
          <div class="font-medium truncate">${i + 1}. ${escapeHtml(sec.title)}</div>
          <div class="text-[11px] text-zinc-500 capitalize">${escapeHtml(sec.type)}${sec.visible ? '' : ' · Hidden'}</div>
        </div>
        <button data-ldel="${escapeHtml(sec.id)}" class="opacity-0 group-hover:opacity-100 text-rose-400 hover:text-rose-300 px-1.5 py-0.5">Del</button>
      </div>`
      )
      .join('');

    list.querySelectorAll<HTMLElement>('[data-lsec]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-ldel]')) return;
        this.selectedSectionId = el.dataset.lsec || null;
        this.rightTab = 'element';
        this.refreshCanvasAndPanels(true);
        const targetCard = this.root.querySelector(`[data-section-id="${this.selectedSectionId}"]`);
        targetCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    list.querySelectorAll<HTMLButtonElement>('[data-ldel]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (btn.dataset.ldel) this.handleSectionAction(btn.dataset.ldel, 'delete');
      });
    });
  }

  private renderInspector(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-rtab]').forEach((b) => {
      const active = b.dataset.rtab === this.rightTab;
      b.className = `py-1.5 rounded-lg text-xs font-medium ${active ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-white'}`;
    });

    const body = this.root.querySelector<HTMLElement>('[data-inspector-body]');
    if (!body) return;

    if (this.rightTab === 'theme') {
      this.renderThemeInspector(body);
      return;
    }
    if (this.rightTab === 'settings') {
      this.renderSettingsInspector(body);
      return;
    }
    this.renderElementInspector(body);
  }

  private renderElementInspector(body: HTMLElement): void {
    const sec = this.project.sections.find((s) => s.id === this.selectedSectionId);
    if (!sec) {
      body.innerHTML = `<p class="text-zinc-400 text-center py-10">Select any section on the canvas to customize its content, typography, colors, and animations.</p>`;
      return;
    }

    const app = sec.appearance;
    let specificHtml = '';

    if (sec.type === 'opening') {
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Opening Headline</span>
          <input data-sec-f="title" value="${escapeHtml(sec.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Subtitle</span>
          <textarea data-sec-f="openingSubtitle" rows="2" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">${escapeHtml(sec.openingSubtitle || '')}</textarea>
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Reveal Button Label</span>
          <input data-sec-f="openingButtonText" value="${escapeHtml(sec.openingButtonText || '')}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Button Link URL (Optional)</span>
          <input data-sec-url="openingButtonUrl" value="${escapeHtml(sec.openingButtonUrl || '')}" placeholder="https://... (leave empty to scroll)" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
      `;
    } else if (sec.type === 'hero') {
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Main Heading</span>
          <input data-sec-f="heroHeading" value="${escapeHtml(sec.heroHeading || '')}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Subtitle</span>
          <textarea data-sec-f="heroSubtitle" rows="2" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">${escapeHtml(sec.heroSubtitle || '')}</textarea>
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Button Text</span>
          <input data-sec-f="heroCtaText" value="${escapeHtml(sec.heroCtaText || '')}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Button Link URL (Optional)</span>
          <input data-sec-url="heroCtaUrl" value="${escapeHtml(sec.heroCtaUrl || '')}" placeholder="https://... (leave empty to scroll)" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="flex items-center gap-2 cursor-pointer">
          <input data-sec-chk="showCountdown" type="checkbox" ${sec.showCountdown ? 'checked' : ''} class="accent-amber-500" />
          <span>Show Live Birthday Countdown</span>
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Portrait Image URL</span>
          <input data-hero-url value="${escapeHtml(sec.heroImageSrc?.startsWith('data:') ? '' : sec.heroImageSrc || '')}" placeholder="https://... or Google Drive image link" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <button data-pick-hero-img class="w-full py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 font-medium">
          Choose / Upload Portrait Image
        </button>
      `;
    } else if (sec.type === 'message') {
      const blocks = sec.textBlocks || [];
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Section Heading</span>
          <input data-sec-f="title" value="${escapeHtml(sec.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <div class="grid grid-cols-2 gap-2">
          <label class="block space-y-1">
            <span class="text-zinc-400">Salutation</span>
            <input data-sec-f="letterSalutation" value="${escapeHtml(sec.letterSalutation || '')}" class="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700" />
          </label>
          <label class="block space-y-1">
            <span class="text-zinc-400">Signature</span>
            <input data-sec-f="letterSignature" value="${escapeHtml(sec.letterSignature || '')}" class="w-full px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700" />
          </label>
        </div>
        <div class="space-y-2.5 pt-2 border-t border-zinc-800">
          <div class="flex items-center justify-between">
            <span class="font-semibold text-zinc-200">Text Blocks (${blocks.length})</span>
            <button data-add-tblock class="px-2.5 py-1 rounded bg-amber-500 text-zinc-950 font-semibold">+ Add Block</button>
          </div>
          ${blocks
            .map(
              (b, idx) => `
            <div class="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
              <div class="flex items-center justify-between">
                <span class="text-[11px] text-zinc-400">Paragraph ${idx + 1}</span>
                <button data-del-tblock="${escapeHtml(b.id)}" class="text-rose-400 text-[11px]">Remove</button>
              </div>
              <textarea data-tb-txt="${escapeHtml(b.id)}" rows="3" class="w-full px-2.5 py-1.5 rounded bg-zinc-900 border border-zinc-700">${escapeHtml(b.content)}</textarea>
              <div class="grid grid-cols-2 gap-2">
                <select data-tb-font="${escapeHtml(b.id)}" class="px-2 py-1 rounded bg-zinc-900 border border-zinc-700">
                  ${FONT_OPTIONS.map((f) => `<option value="${escapeHtml(f.value)}" ${b.fontFamily === f.value ? 'selected' : ''}>${escapeHtml(f.label.split(' ')[0])}</option>`).join('')}
                </select>
                <input data-tb-size="${escapeHtml(b.id)}" type="number" min="12" max="42" value="${b.fontSize}" class="px-2 py-1 rounded bg-zinc-900 border border-zinc-700" title="Font Size px" />
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <button data-tb-tog="${escapeHtml(b.id)}:bold" class="px-2 py-1 rounded border ${b.bold ? 'bg-amber-500 text-zinc-950 border-amber-500' : 'border-zinc-700'}">B</button>
                <button data-tb-tog="${escapeHtml(b.id)}:italic" class="px-2 py-1 rounded border italic ${b.italic ? 'bg-amber-500 text-zinc-950 border-amber-500' : 'border-zinc-700'}">I</button>
                <button data-tb-tog="${escapeHtml(b.id)}:gradientText" class="px-2 py-1 rounded border ${b.gradientText ? 'bg-amber-500 text-zinc-950 border-amber-500' : 'border-zinc-700'}">Gradient</button>
                <button data-tb-tog="${escapeHtml(b.id)}:neonText" class="px-2 py-1 rounded border ${b.neonText ? 'bg-amber-500 text-zinc-950 border-amber-500' : 'border-zinc-700'}">Neon</button>
                <select data-tb-align="${escapeHtml(b.id)}" class="px-2 py-1 rounded bg-zinc-900 border border-zinc-700">
                  <option value="left" ${b.align === 'left' ? 'selected' : ''}>Left</option>
                  <option value="center" ${b.align === 'center' ? 'selected' : ''}>Center</option>
                  <option value="right" ${b.align === 'right' ? 'selected' : ''}>Right</option>
                </select>
                <input data-tb-col="${escapeHtml(b.id)}" type="color" value="${escapeHtml(b.color)}" class="w-7 h-7 rounded bg-transparent cursor-pointer" title="Text Color" />
              </div>
            </div>`
            )
            .join('')}
        </div>
      `;
    } else if (sec.type === 'gallery') {
      const photos = sec.photos || [];
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Gallery Title</span>
          <input data-sec-f="title" value="${escapeHtml(sec.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Layout Style</span>
          <select data-sec-sel="galleryLayout" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">
            <option value="grid" ${sec.galleryLayout === 'grid' ? 'selected' : ''}>Grid Gallery</option>
            <option value="masonry" ${sec.galleryLayout === 'masonry' ? 'selected' : ''}>Masonry Gallery</option>
            <option value="slider" ${sec.galleryLayout === 'slider' ? 'selected' : ''}>Slider Carousel</option>
            <option value="cards3d" ${sec.galleryLayout === 'cards3d' ? 'selected' : ''}>3D Photo Cards</option>
          </select>
        </label>
        <button data-add-photo class="w-full py-2 rounded-lg bg-amber-500 text-zinc-950 font-semibold">+ Upload / Pick Photo</button>
        <div class="flex items-center gap-1.5">
          <input data-quick-ph-url placeholder="Paste image URL (https://...)" class="flex-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700" />
          <button data-quick-ph-add type="button" class="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 font-medium">Add</button>
        </div>
        <div class="space-y-2 max-h-60 overflow-y-auto">
          ${photos
            .map(
              (ph, idx) => `
            <div class="p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate font-medium">Photo ${idx + 1}</span>
                <div class="flex items-center gap-1">
                  <button data-ph-up="${escapeHtml(ph.id)}" class="px-1.5 py-0.5 rounded bg-zinc-800">↑</button>
                  <button data-ph-del="${escapeHtml(ph.id)}" class="px-1.5 py-0.5 rounded text-rose-400 bg-zinc-800">Del</button>
                </div>
              </div>
              <input data-ph-cap="${escapeHtml(ph.id)}" value="${escapeHtml(ph.caption)}" placeholder="Caption..." class="w-full px-2 py-1 rounded bg-zinc-900 border border-zinc-700" />
              <div class="grid grid-cols-2 gap-1.5">
                <select data-ph-flt="${escapeHtml(ph.id)}" class="px-2 py-1 rounded bg-zinc-900 border border-zinc-700">
                  ${(['none', 'warm', 'noir', 'vintage', 'vivid', 'soft'] as ImageFilterPreset[]).map((f) => `<option value="${f}" ${ph.filter === f ? 'selected' : ''}>Filter: ${f}</option>`).join('')}
                </select>
                <select data-ph-brd="${escapeHtml(ph.id)}" class="px-2 py-1 rounded bg-zinc-900 border border-zinc-700">
                  <option value="gold" ${ph.borderStyle === 'gold' ? 'selected' : ''}>Border: Gold</option>
                  <option value="polaroid" ${ph.borderStyle === 'polaroid' ? 'selected' : ''}>Polaroid</option>
                  <option value="thin" ${ph.borderStyle === 'thin' ? 'selected' : ''}>Thin</option>
                  <option value="none" ${ph.borderStyle === 'none' ? 'selected' : ''}>None</option>
                </select>
              </div>
            </div>`
            )
            .join('')}
        </div>
      `;
    } else if (sec.type === 'timeline') {
      const mems = sec.memories || [];
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Timeline Title</span>
          <input data-sec-f="title" value="${escapeHtml(sec.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <button data-add-memory class="w-full py-2 rounded-lg bg-amber-500 text-zinc-950 font-semibold">+ Add Memory</button>
        <div class="space-y-2 max-h-60 overflow-y-auto">
          ${mems
            .map(
              (m) => `
            <div class="p-2.5 rounded-lg bg-zinc-950 border border-zinc-800 space-y-1.5">
              <div class="flex justify-between">
                <input data-mem-f="${escapeHtml(m.id)}:date" value="${escapeHtml(m.date)}" class="w-28 px-2 py-1 rounded bg-zinc-900 border border-zinc-700" />
                <button data-mem-del="${escapeHtml(m.id)}" class="text-rose-400">Del</button>
              </div>
              <input data-mem-f="${escapeHtml(m.id)}:title" value="${escapeHtml(m.title)}" class="w-full px-2 py-1 rounded bg-zinc-900 border border-zinc-700" />
              <textarea data-mem-f="${escapeHtml(m.id)}:description" rows="2" class="w-full px-2 py-1 rounded bg-zinc-900 border border-zinc-700">${escapeHtml(m.description)}</textarea>
              <input data-mem-url="${escapeHtml(m.id)}" value="${escapeHtml(m.imageSrc?.startsWith('data:') ? '' : m.imageSrc || '')}" placeholder="Photo URL (https://...)" class="w-full px-2 py-1 rounded bg-zinc-900 border border-zinc-700" />
            </div>`
            )
            .join('')}
        </div>
      `;
    } else if (sec.type === 'surprise') {
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Section Title</span>
          <input data-sec-f="title" value="${escapeHtml(sec.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Closed Box Prompt</span>
          <input data-sec-f="giftLabel" value="${escapeHtml(sec.giftLabel || '')}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Hidden Surprise Title</span>
          <input data-sec-f="giftHiddenTitle" value="${escapeHtml(sec.giftHiddenTitle || '')}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Hidden Surprise Message</span>
          <textarea data-sec-f="giftHiddenMessage" rows="3" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">${escapeHtml(sec.giftHiddenMessage || '')}</textarea>
        </label>
      `;
    } else if (sec.type === 'cake') {
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Wish Heading</span>
          <input data-sec-f="cakeWishHeading" value="${escapeHtml(sec.cakeWishHeading || '')}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Candle Count (${sec.cakeCandlesCount || 5})</span>
          <input data-sec-num="cakeCandlesCount" type="range" min="1" max="12" value="${sec.cakeCandlesCount || 5}" class="w-full accent-amber-500" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">After Blow-Out Message</span>
          <textarea data-sec-f="cakeAfterBlowMessage" rows="2" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">${escapeHtml(sec.cakeAfterBlowMessage || '')}</textarea>
        </label>
      `;
    } else if (sec.type === 'video') {
      const vid = sec.videos?.[0] || { id: createId('vid'), title: 'Birthday Video', url: '' };
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Section Title</span>
          <input data-sec-f="title" value="${escapeHtml(sec.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Video Label</span>
          <input data-vid-title value="${escapeHtml(vid.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">YouTube / Shorts / Vimeo / Drive / MP4 URL</span>
          <div class="flex items-center gap-1.5">
            <input data-vid-url value="${escapeHtml(vid.url?.startsWith('data:') ? '' : vid.url)}" placeholder="https://youtube.com/... or https://..." class="flex-1 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
            <button data-vid-apply type="button" class="px-3 py-2 rounded-lg bg-amber-500 text-zinc-950 font-semibold shrink-0">Apply</button>
          </div>
        </label>
        <button data-pick-video class="w-full py-2 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 font-medium">
          Upload / Pick Video from Library
        </button>
      `;
    } else if (sec.type === 'music') {
      const tracks = sec.tracks || [];
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Section Title</span>
          <input data-sec-f="title" value="${escapeHtml(sec.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="flex items-center gap-2 cursor-pointer">
          <input data-sec-chk="autoplayMusic" type="checkbox" ${sec.autoplayMusic ? 'checked' : ''} class="accent-amber-500" />
          <span>Start music when visitor opens surprise</span>
        </label>
        <button data-pick-audio class="w-full py-2 rounded-lg bg-amber-500 text-zinc-950 font-semibold">
          + Upload MP3 / Pick from Library
        </button>
        <div class="flex items-center gap-1.5">
          <input data-quick-trk-url placeholder="Paste MP3 / Audio URL (https://...)" class="flex-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700" />
          <button data-quick-trk-add type="button" class="px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-300 font-medium">Add</button>
        </div>
        <div class="space-y-1.5">
          ${tracks
            .map(
              (t) => `
            <div class="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-zinc-950 border border-zinc-800">
              <span class="truncate">${escapeHtml(t.title)}</span>
              <button data-trk-del="${escapeHtml(t.id)}" class="text-rose-400">Del</button>
            </div>`
            )
            .join('')}
        </div>
      `;
    } else if (sec.type === 'finalWish') {
      specificHtml = `
        <label class="block space-y-1">
          <span class="text-zinc-400">Finale Headline</span>
          <input data-sec-f="finalHeadline" value="${escapeHtml(sec.finalHeadline || '')}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Closing Message</span>
          <textarea data-sec-f="finalMessage" rows="3" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">${escapeHtml(sec.finalMessage || '')}</textarea>
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Button Label</span>
          <input data-sec-f="finalCtaText" value="${escapeHtml(sec.finalCtaText || '')}" placeholder="Launch Fireworks & Confetti" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
        <label class="block space-y-1">
          <span class="text-zinc-400">Button Link URL (Optional)</span>
          <input data-sec-url="finalCtaUrl" value="${escapeHtml(sec.finalCtaUrl || '')}" placeholder="https://... (optional gift or album link)" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
        </label>
      `;
    }

    body.innerHTML = `
      <div class="space-y-4">
        <div class="pb-3 border-b border-zinc-800 flex items-center justify-between">
          <div>
            <div class="text-sm font-semibold text-stone-100">${escapeHtml(sec.title)}</div>
            <div class="text-[11px] text-zinc-500 capitalize">${escapeHtml(sec.type)} Section</div>
          </div>
          <label class="flex items-center gap-1.5 cursor-pointer">
            <input data-sec-chk="visible" type="checkbox" ${sec.visible ? 'checked' : ''} class="accent-amber-500" />
            <span>Visible</span>
          </label>
        </div>

        <div class="space-y-3">${specificHtml}</div>

        <!-- Spacing, Radius, Shadow & Animation -->
        <div class="pt-4 border-t border-zinc-800 space-y-3">
          <div class="font-semibold text-zinc-200">Appearance & Motion</div>
          <div class="grid grid-cols-2 gap-2">
            <label class="block space-y-1">
              <span class="text-zinc-400">Padding Y (${app.paddingY}px)</span>
              <input data-app-num="paddingY" type="range" min="16" max="120" value="${app.paddingY}" class="w-full accent-amber-500" />
            </label>
            <label class="block space-y-1">
              <span class="text-zinc-400">Radius (${app.borderRadius}px)</span>
              <input data-app-num="borderRadius" type="range" min="0" max="40" value="${app.borderRadius}" class="w-full accent-amber-500" />
            </label>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <label class="block space-y-1">
              <span class="text-zinc-400">Shadow</span>
              <select data-app-sel="shadowDepth" class="w-full px-2 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700">
                <option value="none" ${app.shadowDepth === 'none' ? 'selected' : ''}>None</option>
                <option value="soft" ${app.shadowDepth === 'soft' ? 'selected' : ''}>Soft</option>
                <option value="elevated" ${app.shadowDepth === 'elevated' ? 'selected' : ''}>Elevated</option>
                <option value="glow" ${app.shadowDepth === 'glow' ? 'selected' : ''}>Neon Glow</option>
              </select>
            </label>
            <label class="block space-y-1">
              <span class="text-zinc-400">Animation</span>
              <select data-app-sel="animation" class="w-full px-2 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700">
                ${ANIMATION_OPTIONS.filter((a) => a.group === 'motion').map((a) => `<option value="${a.value}" ${app.animation === a.value ? 'selected' : ''}>${escapeHtml(a.label)}</option>`).join('')}
              </select>
            </label>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <label class="block space-y-1">
              <span class="text-zinc-400">Duration (${app.animDurationMs}ms)</span>
              <input data-app-num="animDurationMs" type="range" min="250" max="2000" step="50" value="${app.animDurationMs}" class="w-full accent-amber-500" />
            </label>
            <label class="block space-y-1">
              <span class="text-zinc-400">Delay (${app.animDelayMs}ms)</span>
              <input data-app-num="animDelayMs" type="range" min="0" max="1000" step="50" value="${app.animDelayMs}" class="w-full accent-amber-500" />
            </label>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <label class="block space-y-1">
              <span class="text-zinc-400">Section BG</span>
              <input data-app-col="bgOverride" type="color" value="${escapeHtml(app.bgOverride || this.project.themeConfig.surfaceColor)}" class="w-full h-8 rounded bg-transparent cursor-pointer" />
            </label>
            <label class="block space-y-1">
              <span class="text-zinc-400">Section Text</span>
              <input data-app-col="textColorOverride" type="color" value="${escapeHtml(app.textColorOverride || this.project.themeConfig.textColor)}" class="w-full h-8 rounded bg-transparent cursor-pointer" />
            </label>
          </div>
        </div>
      </div>
    `;

    this.bindElementInspectorEvents(body, sec);
  }

  private bindElementInspectorEvents(body: HTMLElement, sec: BirthdaySection): void {
    body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-sec-f]').forEach((el) => {
      el.addEventListener('input', () => {
        const key = el.dataset.secF!;
        this.mutateProject(() => {
          (sec as unknown as Record<string, unknown>)[key] = el.value;
        }, false);
        if (key === 'title') this.renderLeftSections();
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-sec-url]').forEach((el) => {
      el.addEventListener('change', () => {
        const key = el.dataset.secUrl!;
        const raw = el.value.trim();
        const url = raw ? safeUrl(raw) : '';
        if (raw && !url) {
          showToast('Please enter a valid http(s) URL.', 'error');
          return;
        }
        el.value = url;
        this.mutateProject(() => {
          (sec as unknown as Record<string, unknown>)[key] = url;
        }, false);
      });
    });

    body.querySelectorAll<HTMLSelectElement>('[data-sec-sel]').forEach((el) => {
      el.addEventListener('change', () => {
        const key = el.dataset.secSel!;
        this.mutateProject(() => {
          if (key === 'galleryLayout') sec.galleryLayout = el.value as GalleryLayout;
        }, true);
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-sec-chk]').forEach((el) => {
      el.addEventListener('change', () => {
        const key = el.dataset.secChk!;
        this.mutateProject(() => {
          (sec as unknown as Record<string, unknown>)[key] = el.checked;
        }, true);
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-sec-num]').forEach((el) => {
      el.addEventListener('input', () => {
        const key = el.dataset.secNum!;
        this.mutateProject(() => {
          (sec as unknown as Record<string, unknown>)[key] = Number(el.value);
        }, false);
      });
    });

    // Appearance controls
    body.querySelectorAll<HTMLInputElement>('[data-app-num]').forEach((el) => {
      el.addEventListener('input', () => {
        const k = el.dataset.appNum as 'paddingY' | 'borderRadius' | 'animDurationMs' | 'animDelayMs';
        this.mutateProject(() => {
          sec.appearance[k] = Number(el.value);
        }, false);
      });
    });

    body.querySelectorAll<HTMLSelectElement>('[data-app-sel]').forEach((el) => {
      el.addEventListener('change', () => {
        const k = el.dataset.appSel!;
        this.mutateProject(() => {
          if (k === 'shadowDepth') sec.appearance.shadowDepth = el.value as BirthdaySection['appearance']['shadowDepth'];
          if (k === 'animation') sec.appearance.animation = el.value as AnimationEffect;
        }, true);
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-app-col]').forEach((el) => {
      el.addEventListener('input', () => {
        const k = el.dataset.appCol as 'bgOverride' | 'textColorOverride';
        this.mutateProject(() => {
          sec.appearance[k] = el.value;
        }, false);
      });
    });

    // Hero portrait URL & picker
    body.querySelector<HTMLInputElement>('[data-hero-url]')?.addEventListener('change', (e) => {
      const input = e.target as HTMLInputElement;
      const raw = input.value.trim();
      const url = raw ? normalizeDirectMediaUrl(raw, 'image') : '';
      if (raw && !url) {
        showToast('Please enter a valid image URL.', 'error');
        return;
      }
      input.value = url;
      this.mutateProject(() => {
        sec.heroImageSrc = url;
        sec.heroImageMediaId = undefined;
      }, false);
    });

    body.querySelector('[data-pick-hero-img]')?.addEventListener('click', () => {
      new MediaManagerModal({
        projectId: this.project.id,
        ownerId: this.opts.user.uid,
        filterType: 'image',
        onSelectMedia: (item) => {
          this.mutateProject(() => {
            sec.heroImageSrc = item.dataUrl || item.externalUrl;
            sec.heroImageMediaId = item.id;
          }, true);
        },
      });
    });

    // Message Text Blocks
    body.querySelector('[data-add-tblock]')?.addEventListener('click', () => {
      this.mutateProject(() => {
        sec.textBlocks = sec.textBlocks || [];
        sec.textBlocks.push({
          id: createId('txt'),
          content: 'New birthday wish paragraph...',
          fontFamily: this.project.themeConfig.bodyFont,
          fontSize: 16,
          bold: false,
          italic: false,
          align: 'left',
          letterSpacing: 0,
          lineHeight: 1.75,
          color: this.project.themeConfig.textColor,
          gradientText: false,
          neonText: false,
          textShadow: false,
          animation: 'fadeIn',
        });
      }, true);
    });

    body.querySelectorAll<HTMLButtonElement>('[data-del-tblock]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mutateProject(() => {
          sec.textBlocks = (sec.textBlocks || []).filter((b) => b.id !== btn.dataset.delTblock);
        }, true);
      });
    });

    body.querySelectorAll<HTMLTextAreaElement>('[data-tb-txt]').forEach((el) => {
      el.addEventListener('input', () => {
        const b = sec.textBlocks?.find((t) => t.id === el.dataset.tbTxt);
        if (b) this.mutateProject(() => { b.content = el.value; }, false);
      });
    });

    body.querySelectorAll<HTMLSelectElement>('[data-tb-font]').forEach((el) => {
      el.addEventListener('change', () => {
        const b = sec.textBlocks?.find((t) => t.id === el.dataset.tbFont);
        if (b) this.mutateProject(() => { b.fontFamily = el.value; }, false);
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-tb-size]').forEach((el) => {
      el.addEventListener('input', () => {
        const b = sec.textBlocks?.find((t) => t.id === el.dataset.tbSize);
        if (b) this.mutateProject(() => { b.fontSize = Number(el.value) || 16; }, false);
      });
    });

    body.querySelectorAll<HTMLButtonElement>('[data-tb-tog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [id, prop] = (btn.dataset.tbTog || '').split(':');
        const b = sec.textBlocks?.find((t) => t.id === id);
        if (b && (prop === 'bold' || prop === 'italic' || prop === 'gradientText' || prop === 'neonText')) {
          this.mutateProject(() => { b[prop] = !b[prop]; }, true);
        }
      });
    });

    body.querySelectorAll<HTMLSelectElement>('[data-tb-align]').forEach((el) => {
      el.addEventListener('change', () => {
        const b = sec.textBlocks?.find((t) => t.id === el.dataset.tbAlign);
        if (b) this.mutateProject(() => { b.align = el.value as 'left' | 'center' | 'right'; }, false);
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-tb-col]').forEach((el) => {
      el.addEventListener('input', () => {
        const b = sec.textBlocks?.find((t) => t.id === el.dataset.tbCol);
        if (b) this.mutateProject(() => { b.color = el.value; }, false);
      });
    });

    // Gallery Photos
    body.querySelector('[data-add-photo]')?.addEventListener('click', () => {
      new MediaManagerModal({
        projectId: this.project.id,
        ownerId: this.opts.user.uid,
        filterType: 'image',
        onSelectMedia: (item) => {
          this.mutateProject(() => {
            sec.photos = sec.photos || [];
            sec.photos.push({
              id: createId('ph'),
              src: item.dataUrl || item.externalUrl,
              mediaId: item.id,
              caption: item.name.replace(/\.[^.]+$/, ''),
              filter: 'none',
              borderStyle: 'gold',
              animation: 'fadeIn',
            });
          }, true);
        },
      });
    });

    const addQuickPhoto = () => {
      const urlInput = body.querySelector<HTMLInputElement>('[data-quick-ph-url]');
      const raw = urlInput?.value.trim() || '';
      const url = normalizeDirectMediaUrl(raw, 'image');
      if (!url) {
        showToast('Please paste a valid image URL.', 'error');
        urlInput?.focus();
        return;
      }
      this.mutateProject(() => {
        sec.photos = sec.photos || [];
        sec.photos.push({
          id: createId('ph'),
          src: url,
          caption: 'Special memory',
          filter: 'none',
          borderStyle: 'gold',
          animation: 'fadeIn',
        });
      }, true);
      showToast('Photo link added to gallery.', 'success');
    };
    body.querySelector('[data-quick-ph-add]')?.addEventListener('click', addQuickPhoto);
    body.querySelector<HTMLInputElement>('[data-quick-ph-url]')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addQuickPhoto();
      }
    });

    body.querySelectorAll<HTMLButtonElement>('[data-ph-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mutateProject(() => {
          sec.photos = (sec.photos || []).filter((p) => p.id !== btn.dataset.phDel);
        }, true);
      });
    });

    body.querySelectorAll<HTMLButtonElement>('[data-ph-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mutateProject(() => {
          const arr = sec.photos || [];
          const i = arr.findIndex((p) => p.id === btn.dataset.phUp);
          if (i > 0) {
            const [item] = arr.splice(i, 1);
            arr.splice(i - 1, 0, item);
          }
        }, true);
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-ph-cap]').forEach((el) => {
      el.addEventListener('input', () => {
        const ph = sec.photos?.find((p) => p.id === el.dataset.phCap);
        if (ph) this.mutateProject(() => { ph.caption = el.value; }, false);
      });
    });

    body.querySelectorAll<HTMLSelectElement>('[data-ph-flt]').forEach((el) => {
      el.addEventListener('change', () => {
        const ph = sec.photos?.find((p) => p.id === el.dataset.phFlt);
        if (ph) this.mutateProject(() => { ph.filter = el.value as ImageFilterPreset; }, false);
      });
    });

    body.querySelectorAll<HTMLSelectElement>('[data-ph-brd]').forEach((el) => {
      el.addEventListener('change', () => {
        const ph = sec.photos?.find((p) => p.id === el.dataset.phBrd);
        if (ph) this.mutateProject(() => { ph.borderStyle = el.value as 'none' | 'thin' | 'gold' | 'polaroid'; }, false);
      });
    });

    // Timeline Memories
    body.querySelector('[data-add-memory]')?.addEventListener('click', () => {
      this.mutateProject(() => {
        sec.memories = sec.memories || [];
        sec.memories.push({
          id: createId('mem'),
          date: 'Milestone',
          title: 'New Memory',
          description: 'Write the story behind this moment.',
          imageSrc: IMG_HERO_GOLD,
        });
      }, true);
    });

    body.querySelectorAll<HTMLButtonElement>('[data-mem-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mutateProject(() => {
          sec.memories = (sec.memories || []).filter((m) => m.id !== btn.dataset.memDel);
        }, true);
      });
    });

    body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-mem-f]').forEach((el) => {
      el.addEventListener('input', () => {
        const [id, prop] = (el.dataset.memF || '').split(':');
        const m = sec.memories?.find((mem) => mem.id === id);
        if (m && (prop === 'date' || prop === 'title' || prop === 'description')) {
          this.mutateProject(() => { m[prop] = el.value; }, false);
        }
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-mem-url]').forEach((el) => {
      el.addEventListener('change', () => {
        const m = sec.memories?.find((mem) => mem.id === el.dataset.memUrl);
        if (!m) return;
        const raw = el.value.trim();
        const url = raw ? normalizeDirectMediaUrl(raw, 'image') : '';
        if (raw && !url) {
          showToast('Please enter a valid image URL.', 'error');
          return;
        }
        el.value = url;
        this.mutateProject(() => {
          m.imageSrc = url;
          m.mediaId = undefined;
        }, false);
      });
    });

    // Video
    body.querySelector<HTMLInputElement>('[data-vid-title]')?.addEventListener('input', (e) => {
      this.mutateProject(() => {
        sec.videos = sec.videos || [{ id: createId('vid'), title: '', url: '' }];
        sec.videos[0].title = (e.target as HTMLInputElement).value;
      }, false);
    });

    const applyVideoUrl = () => {
      const input = body.querySelector<HTMLInputElement>('[data-vid-url]');
      if (!input) return;
      const raw = input.value.trim();
      const url = raw ? safeUrl(raw) : '';
      if (raw && !url) {
        showToast('Please enter a valid YouTube, Vimeo, Google Drive, or MP4 URL.', 'error');
        return;
      }
      input.value = url;
      this.mutateProject(() => {
        sec.videos = sec.videos || [{ id: createId('vid'), title: 'Birthday Video', url: '' }];
        sec.videos[0].url = url;
        sec.videos[0].mediaId = undefined;
      }, false);
      if (url) showToast('Video link applied.', 'success');
    };
    body.querySelector<HTMLInputElement>('[data-vid-url]')?.addEventListener('change', applyVideoUrl);
    body.querySelector('[data-vid-apply]')?.addEventListener('click', applyVideoUrl);
    body.querySelector<HTMLInputElement>('[data-vid-url]')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyVideoUrl();
      }
    });

    body.querySelector('[data-pick-video]')?.addEventListener('click', () => {
      new MediaManagerModal({
        projectId: this.project.id,
        ownerId: this.opts.user.uid,
        filterType: 'video',
        onSelectMedia: (item) => {
          this.mutateProject(() => {
            sec.videos = [{ id: createId('vid'), title: item.name, url: item.dataUrl || item.externalUrl, mediaId: item.id }];
          }, true);
        },
      });
    });

    // Music
    body.querySelector('[data-pick-audio]')?.addEventListener('click', () => {
      new MediaManagerModal({
        projectId: this.project.id,
        ownerId: this.opts.user.uid,
        filterType: 'audio',
        onSelectMedia: (item) => {
          const cleanTitle = item.name.replace(/\.[^.]+$/, '') || 'Birthday Song';
          const inlineUrl = item.dataUrl && item.dataUrl.length <= 700_000 ? item.dataUrl : (item.externalUrl || '');
          this.mutateProject(() => {
            sec.tracks = sec.tracks || [];
            sec.tracks.unshift({
              id: createId('trk'),
              title: cleanTitle,
              artist: 'Uploaded Audio',
              sourceType: item.dataUrl ? 'upload' : 'url',
              url: inlineUrl,
              mediaId: item.id,
            });
            sec.autoplayMusic = true;
            this.project.settings.bgSongTitle = cleanTitle;
            this.project.settings.bgSongUrl = inlineUrl;
            this.project.settings.bgSongMediaId = item.id;
            this.project.settings.bgSongAutoplay = true;
          }, true);
        },
      });
    });

    const addQuickTrack = () => {
      const urlInput = body.querySelector<HTMLInputElement>('[data-quick-trk-url]');
      const raw = urlInput?.value.trim() || '';
      const url = normalizeDirectMediaUrl(raw, 'audio');
      if (!url) {
        showToast('Please paste a valid MP3 or audio URL.', 'error');
        urlInput?.focus();
        return;
      }
      this.mutateProject(() => {
        sec.tracks = sec.tracks || [];
        const title = `Birthday Song`;
        sec.tracks.unshift({
          id: createId('trk'),
          title,
          artist: 'External Audio',
          sourceType: 'url',
          url,
        });
        sec.autoplayMusic = true;
        this.project.settings.bgSongTitle = title;
        this.project.settings.bgSongUrl = url;
        this.project.settings.bgSongMediaId = '';
        this.project.settings.bgSongAutoplay = true;
      }, true);
      showToast('Song fixed for the entire project.', 'success');
    };
    body.querySelector('[data-quick-trk-add]')?.addEventListener('click', addQuickTrack);
    body.querySelector<HTMLInputElement>('[data-quick-trk-url]')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addQuickTrack();
      }
    });

    body.querySelectorAll<HTMLButtonElement>('[data-trk-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mutateProject(() => {
          sec.tracks = (sec.tracks || []).filter((t) => t.id !== btn.dataset.trkDel);
        }, true);
      });
    });
  }

  private renderThemeInspector(body: HTMLElement): void {
    const t = this.project.themeConfig;
    body.innerHTML = `
      <div class="space-y-5">
        <div>
          <div class="font-semibold text-zinc-200 mb-2">Luxury Theme Presets (10)</div>
          <div class="grid grid-cols-2 gap-2">
            ${Object.values(THEME_PRESETS)
              .map(
                (preset) => `
              <button data-preset="${escapeHtml(preset.presetId)}" class="p-2.5 rounded-xl border text-left transition-colors ${
                  t.presetId === preset.presetId ? 'border-amber-500 bg-amber-500/10' : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                }">
                <div class="flex items-center gap-2">
                  <span class="w-4 h-4 rounded-full border border-white/20 shrink-0" style="background:${escapeHtml(preset.buttonColor)}"></span>
                  <span class="font-medium truncate">${escapeHtml(preset.name)}</span>
                </div>
              </button>`
              )
              .join('')}
          </div>
        </div>

        <div class="pt-4 border-t border-zinc-800 space-y-3">
          <div class="font-semibold text-zinc-200">Custom Color & Gradient Palette</div>
          <div class="grid grid-cols-2 gap-3">
            ${(
              [
                ['bgColor', 'Background'],
                ['surfaceColor', 'Card Surface'],
                ['textColor', 'Text Color'],
                ['buttonColor', 'Button Color'],
                ['buttonTextColor', 'Button Text'],
                ['borderColor', 'Border Color'],
                ['glowColor', 'Glow Color'],
                ['accentColor', 'Accent Color'],
              ] as Array<[keyof typeof t, string]>
            )
              .map(
                ([key, label]) => `
              <label class="flex items-center justify-between gap-2 p-2 rounded-lg bg-zinc-950 border border-zinc-800">
                <span class="text-zinc-300">${label}</span>
                <input data-th-col="${key}" type="color" value="${escapeHtml(String(t[key]))}" class="w-7 h-7 rounded bg-transparent cursor-pointer" />
              </label>`
              )
              .join('')}
          </div>
          <label class="block space-y-1">
            <span class="text-zinc-400">Background Gradient CSS</span>
            <input data-th-grad value="${escapeHtml(t.bgGradient)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 font-mono text-[11px]" />
          </label>
        </div>

        <div class="pt-4 border-t border-zinc-800 space-y-3">
          <div class="font-semibold text-zinc-200">Typography & Ambient Effects</div>
          <label class="block space-y-1">
            <span class="text-zinc-400">Display Font</span>
            <select data-th-sel="displayFont" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">
              ${FONT_OPTIONS.map((f) => `<option value="${escapeHtml(f.value)}" ${t.displayFont === f.value ? 'selected' : ''}>${escapeHtml(f.label)}</option>`).join('')}
            </select>
          </label>
          <label class="block space-y-1">
            <span class="text-zinc-400">Body Font</span>
            <select data-th-sel="bodyFont" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">
              ${FONT_OPTIONS.map((f) => `<option value="${escapeHtml(f.value)}" ${t.bodyFont === f.value ? 'selected' : ''}>${escapeHtml(f.label)}</option>`).join('')}
            </select>
          </label>
          <label class="block space-y-1">
            <span class="text-zinc-400">Global Ambient Particle Effect</span>
            <select data-th-sel="globalEffect" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">
              <option value="none" ${t.globalEffect === 'none' ? 'selected' : ''}>None</option>
              ${ANIMATION_OPTIONS.filter((a) => a.group === 'ambient').map((a) => `<option value="${a.value}" ${t.globalEffect === a.value ? 'selected' : ''}>${escapeHtml(a.label)}</option>`).join('')}
            </select>
          </label>
        </div>
      </div>
    `;

    body.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetId = btn.dataset.preset as ThemePresetId;
        this.mutateProject(() => {
          this.project.themeConfig = deepClone(THEME_PRESETS[presetId]);
        }, true);
      });
    });

    body.querySelectorAll<HTMLInputElement>('[data-th-col]').forEach((el) => {
      el.addEventListener('input', () => {
        const key = el.dataset.thCol as keyof typeof t;
        this.mutateProject(() => {
          (this.project.themeConfig as unknown as Record<string, string>)[key] = el.value;
          this.project.themeConfig.presetId = 'custom';
        }, false);
      });
    });

    body.querySelector<HTMLInputElement>('[data-th-grad]')?.addEventListener('input', (e) => {
      this.mutateProject(() => {
        this.project.themeConfig.bgGradient = (e.target as HTMLInputElement).value;
      }, false);
    });

    body.querySelectorAll<HTMLSelectElement>('[data-th-sel]').forEach((el) => {
      el.addEventListener('change', () => {
        const k = el.dataset.thSel as 'displayFont' | 'bodyFont' | 'globalEffect';
        this.mutateProject(() => {
          if (k === 'globalEffect') {
            this.project.themeConfig.globalEffect = el.value as AnimationEffect;
          } else {
            this.project.themeConfig[k] = el.value;
          }
        }, false);
      });
    });
  }

  private renderSettingsInspector(body: HTMLElement): void {
    const p = this.project;
    const s = p.settings;
    body.innerHTML = `
      <div class="space-y-5">
        <div class="space-y-3">
          <div class="font-semibold text-zinc-200">Birthday Details & SEO</div>
          <label class="block space-y-1">
            <span class="text-zinc-400">Website Title</span>
            <input data-st-p="title" value="${escapeHtml(p.title)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
          </label>
          <div class="grid grid-cols-2 gap-2">
            <label class="block space-y-1">
              <span class="text-zinc-400">Birthday Person</span>
              <input data-st-p="celebrantName" value="${escapeHtml(p.celebrantName)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
            </label>
            <label class="block space-y-1">
              <span class="text-zinc-400">Age</span>
              <input data-st-p="celebrantAge" type="number" min="0" max="150" value="${p.celebrantAge}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
            </label>
          </div>
          <label class="block space-y-1">
            <span class="text-zinc-400">Birthday Date (for Countdown)</span>
            <input data-st-p="birthdayDate" type="date" value="${escapeHtml(p.birthdayDate)}" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700" />
          </label>
          <label class="block space-y-1">
            <span class="text-zinc-400">SEO Description</span>
            <textarea data-st-s="seoDescription" rows="2" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">${escapeHtml(s.seoDescription)}</textarea>
          </label>
        </div>

        <div class="pt-4 border-t border-zinc-800 space-y-3">
          <div class="font-semibold text-zinc-200">Project Song</div>
          <div class="p-3 rounded-xl border border-zinc-800 bg-zinc-950/80 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
              <span class="truncate font-medium ${s.bgSongUrl || s.bgSongMediaId ? 'text-amber-300' : 'text-zinc-400'}">
                ${s.bgSongUrl || s.bgSongMediaId ? escapeHtml(s.bgSongTitle || 'Birthday Song') : 'No song fixed yet'}
              </span>
              ${
                s.bgSongUrl || s.bgSongMediaId
                  ? `<button data-st-clear-song class="text-rose-400 hover:text-rose-300 shrink-0">Remove</button>`
                  : ''
              }
            </div>
            <button data-st-fix-song class="w-full py-2 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 font-medium">
              ${s.bgSongUrl || s.bgSongMediaId ? 'Change Project Song' : 'Fix Project Song'}
            </button>
          </div>
        </div>

        <div class="pt-4 border-t border-zinc-800 space-y-3">
          <div class="font-semibold text-zinc-200">Experience & Mobile Layout</div>
          <label class="block space-y-1">
            <span class="text-zinc-400">Page Flow</span>
            <select data-st-sel="presentationMode" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">
              <option value="story" ${this.getPresentationMode() === 'story' ? 'selected' : ''}>One-by-One Chapters (No Scroll)</option>
              <option value="scroll" ${this.getPresentationMode() === 'scroll' ? 'selected' : ''}>Vertical Scroll Page</option>
            </select>
          </label>
          <label class="block space-y-1">
            <span class="text-zinc-400">Custom Cursor</span>
            <select data-st-sel="customCursor" class="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700">
              <option value="gold-ring" ${s.customCursor === 'gold-ring' ? 'selected' : ''}>Gold Ring</option>
              <option value="sparkle" ${s.customCursor === 'sparkle' ? 'selected' : ''}>Sparkle Star</option>
              <option value="heart" ${s.customCursor === 'heart' ? 'selected' : ''}>Floating Heart</option>
              <option value="default" ${s.customCursor === 'default' ? 'selected' : ''}>System Default</option>
            </select>
          </label>
          <label class="flex items-center gap-2 cursor-pointer">
            <input data-st-chk="loadingScreenEnabled" type="checkbox" ${s.loadingScreenEnabled ? 'checked' : ''} class="accent-amber-500" />
            <span>Show Intro Loading Screen</span>
          </label>
          <label class="flex items-center gap-2 cursor-pointer">
            <input data-st-chk="mobileCompactPadding" type="checkbox" ${s.mobileCompactPadding ? 'checked' : ''} class="accent-amber-500" />
            <span>Mobile Compact Spacing</span>
          </label>
          <label class="flex items-center gap-2 cursor-pointer">
            <input data-st-chk="mobileCenterAlign" type="checkbox" ${s.mobileCenterAlign ? 'checked' : ''} class="accent-amber-500" />
            <span>Mobile Center Text Alignment</span>
          </label>
        </div>

        <div class="pt-4 border-t border-zinc-800 space-y-3">
          <div class="flex items-center justify-between">
            <span class="font-semibold text-zinc-200">Version History & Templates</span>
            <button data-save-tpl class="px-2.5 py-1 rounded border border-zinc-700 hover:bg-zinc-800">Save as Template</button>
          </div>
          <button data-save-ver class="w-full py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 font-medium">
            Save Version Snapshot Now
          </button>
          <div class="space-y-1.5 max-h-48 overflow-y-auto">
            ${
              this.versions.length === 0
                ? `<p class="text-zinc-500 text-center py-3">No snapshots saved yet.</p>`
                : this.versions
                    .map(
                      (v) => `
                  <div class="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
                    <div class="min-w-0">
                      <div class="font-medium truncate">${escapeHtml(v.label)}</div>
                      <div class="text-[10px] text-zinc-500">${new Date(v.createdAt).toLocaleString()}</div>
                    </div>
                    <button data-restore-ver="${escapeHtml(v.id)}" class="px-2.5 py-1 rounded bg-amber-500/15 text-amber-300 hover:bg-amber-500/25">Restore</button>
                  </div>`
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    `;

    body.querySelectorAll<HTMLInputElement>('[data-st-p]').forEach((el) => {
      el.addEventListener('input', () => {
        const k = el.dataset.stP!;
        this.mutateProject(() => {
          if (k === 'celebrantAge') this.project.celebrantAge = Number(el.value) || 0;
          else (this.project as unknown as Record<string, unknown>)[k] = el.value;
          if (k === 'title') this.project.settings.websiteTitle = el.value;
        }, false);
      });
    });

    body.querySelectorAll<HTMLTextAreaElement>('[data-st-s]').forEach((el) => {
      el.addEventListener('input', () => {
        this.mutateProject(() => {
          this.project.settings.seoDescription = el.value;
        }, false);
      });
    });

    body.querySelector('[data-st-fix-song]')?.addEventListener('click', () => {
      this.openProjectSongModal();
    });

    body.querySelector('[data-st-clear-song]')?.addEventListener('click', () => {
      this.mutateProject(() => {
        this.project.settings.bgSongTitle = '';
        this.project.settings.bgSongUrl = '';
        this.project.settings.bgSongMediaId = '';
      }, true);
      showToast('Project song removed.', 'info');
    });

    body.querySelector<HTMLSelectElement>('[data-st-sel="presentationMode"]')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value === 'scroll' ? 'scroll' : 'story';
      this.mutateProject(() => {
        this.project.settings.presentationMode = val;
      }, false);
    });

    body.querySelector<HTMLSelectElement>('[data-st-sel="customCursor"]')?.addEventListener('change', (e) => {
      this.mutateProject(() => {
        this.project.settings.customCursor = (e.target as HTMLSelectElement).value as BirthdayProject['settings']['customCursor'];
      }, false);
    });

    body.querySelectorAll<HTMLInputElement>('[data-st-chk]').forEach((el) => {
      el.addEventListener('change', () => {
        const k = el.dataset.stChk as 'loadingScreenEnabled' | 'mobileCompactPadding' | 'mobileCenterAlign';
        this.mutateProject(() => {
          this.project.settings[k] = el.checked;
        }, false);
      });
    });

    body.querySelector('[data-save-ver]')?.addEventListener('click', async () => {
      try {
        const label = `Snapshot (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
        const ver = await createProjectVersion(this.project, label);
        this.versions.unshift(ver);
        showToast('Version snapshot saved.', 'success');
        this.renderInspector();
      } catch {
        showToast('Unable to save snapshot.', 'error');
      }
    });

    body.querySelectorAll<HTMLButtonElement>('[data-restore-ver]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ver = this.versions.find((v) => v.id === btn.dataset.restoreVer);
        if (!ver) return;
        this.mutateProject(() => {
          this.project.themeConfig = deepClone(ver.snapshot.themeConfig);
          this.project.settings = deepClone(ver.snapshot.settings);
          this.project.sections = deepClone(ver.snapshot.sections);
          this.project.title = ver.snapshot.title;
          this.project.celebrantName = ver.snapshot.celebrantName;
        }, true);
        showToast(`Restored "${ver.label}"`, 'success');
      });
    });

    body.querySelector('[data-save-tpl]')?.addEventListener('click', async () => {
      try {
        await saveCustomTemplate(this.opts.user.uid, `${this.project.title} Template`, this.project);
        showToast('Saved to your Reusable Templates library!', 'success');
      } catch {
        showToast('Failed to save template.', 'error');
      }
    });
  }
}
