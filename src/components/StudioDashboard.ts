import { User } from 'firebase/auth';
import { BUILTIN_TEMPLATES, createProjectFromTemplate } from '../data/templates';
import {
  createProjectInCloud,
  deleteProjectFromCloud,
  exportProjectJson,
  listCustomTemplates,
  listOwnerProjects,
  parseImportedProjectJson,
} from '../services/projectService';
import { BirthdayProject, BirthdayTemplate } from '../types/studio';
import { createId, deepClone, escapeHtml, formatRelativeDate, slugify } from '../utils/sanitize';
import { BirthdayWebsiteRenderer } from './BirthdayRenderer';
import { PublishShareModal } from './PublishShareModal';
import { showToast } from './Toast';

export interface StudioDashboardOptions {
  user: User;
  onOpenEditor: (project: BirthdayProject) => void;
  onSignOut: () => void;
}

type DashFilter = 'all' | 'draft' | 'published' | 'recent' | 'templates' | 'saved-templates';
type ProjectViewMode = 'stack' | 'nested' | 'grid';

export class StudioDashboard {
  private root: HTMLElement;
  private opts: StudioDashboardOptions;
  private projects: BirthdayProject[] = [];
  private customTemplates: BirthdayTemplate[] = [];
  private filter: DashFilter = 'all';
  private viewMode: ProjectViewMode = 'stack';
  private activeStackIndex = 0;
  private expandedGroups = new Set<string>();
  private selectedNestedProjectId: string | null = null;
  private templateCategory = 'All';
  private searchQuery = '';
  private loading = true;

  constructor(root: HTMLElement, opts: StudioDashboardOptions) {
    this.root = root;
    this.opts = opts;
    this.render();
    void this.loadData();
  }

  public async refresh(): Promise<void> {
    await this.loadData();
  }

  private async loadData(): Promise<void> {
    this.loading = true;
    this.render();
    try {
      const [projs, tpls] = await Promise.all([
        listOwnerProjects(this.opts.user.uid),
        listCustomTemplates(this.opts.user.uid),
      ]);
      this.projects = projs;
      this.customTemplates = tpls;
      if (projs.length > 0 && this.expandedGroups.size === 0) {
        this.expandedGroups.add(projs[0].category || 'Luxury Birthday');
        this.selectedNestedProjectId = projs[0].id;
      }
    } catch (err) {
      console.error(err);
      showToast('Unable to load cloud projects.', 'error');
    } finally {
      this.loading = false;
      this.render();
    }
  }

  private render(): void {
    const draftCount = this.projects.filter((p) => p.status === 'draft').length;
    const pubCount = this.projects.filter((p) => p.status === 'published').length;
    const isTemplateView = this.filter === 'templates' || this.filter === 'saved-templates';

    this.root.innerHTML = `
      <div class="min-h-screen bg-[#0B0C10] text-stone-100 flex flex-col">
        <!-- Strict 3-Zone Top Navigation Bar -->
        <header class="h-16 px-4 md:px-6 border-b border-zinc-800/80 bg-[#0E1016]/95 backdrop-blur flex items-center justify-between gap-4 md:gap-8 sticky top-0 z-30">
          <a href="/" class="text-lg md:text-xl font-bold tracking-tight font-display text-amber-300 whitespace-nowrap shrink-0">
            Atelier Lumi
          </a>

          <nav class="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            <button data-nav="all" class="hover:text-white transition-colors whitespace-nowrap shrink-0 ${this.filter === 'all' ? 'text-white' : ''}">Projects</button>
            <button data-nav="templates" class="hover:text-white transition-colors whitespace-nowrap shrink-0 ${this.filter === 'templates' ? 'text-white' : ''}">Templates</button>
            <button data-nav="published" class="hover:text-white transition-colors whitespace-nowrap shrink-0 ${this.filter === 'published' ? 'text-white' : ''}">Published</button>
            <button data-nav="saved-templates" class="hover:text-white transition-colors whitespace-nowrap shrink-0 ${this.filter === 'saved-templates' ? 'text-white' : ''}">Saved</button>
          </nav>

          <div class="flex items-center gap-3 shrink-0">
            <button data-new-project class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0">
              Create New Birthday
            </button>
          </div>
        </header>

        <!-- Studio Workspace Body -->
        <div class="flex-1 flex max-w-[1440px] w-full mx-auto">
          <!-- Workspace Sidebar -->
          <aside class="w-60 border-r border-zinc-800/70 p-5 hidden lg:flex flex-col justify-between shrink-0">
            <div class="space-y-6">
              <div class="space-y-1">
                <p class="px-3 text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-2">Studio</p>
                ${this.sidebarBtn('all', `All Projects (${this.projects.length})`)}
                ${this.sidebarBtn('recent', 'Recent Projects')}
                ${this.sidebarBtn('draft', `Drafts (${draftCount})`)}
                ${this.sidebarBtn('published', `Published (${pubCount})`)}
              </div>
              <div class="space-y-1">
                <p class="px-3 text-xs font-semibold uppercase tracking-wider text-zinc-500 mb-2">Library</p>
                ${this.sidebarBtn('templates', `Templates (${BUILTIN_TEMPLATES.length})`)}
                ${this.sidebarBtn('saved-templates', `Saved Templates (${this.customTemplates.length})`)}
              </div>
              <div class="pt-3 border-t border-zinc-800/80 space-y-2">
                <label class="block w-full px-3 py-2 rounded-xl border border-zinc-800 hover:bg-zinc-900 text-xs font-medium text-zinc-300 cursor-pointer text-center">
                  Import Backup (.json)
                  <input data-import-json type="file" accept=".json,application/json" class="hidden" />
                </label>
              </div>
            </div>

            <div class="pt-4 border-t border-zinc-800/80 space-y-2">
              <div class="px-2">
                <div class="text-xs font-medium truncate text-zinc-200">${escapeHtml(this.opts.user.displayName || 'Studio Owner')}</div>
                <div class="text-[11px] text-zinc-500 truncate">${escapeHtml(this.opts.user.email || '')}</div>
              </div>
              <button data-sign-out class="w-full px-3 py-2 rounded-xl border border-zinc-800 hover:bg-zinc-900 text-xs text-zinc-400 hover:text-white text-left">
                Sign Out
              </button>
            </div>
          </aside>

          <!-- Main Viewport -->
          <main class="flex-1 p-4 sm:p-6 md:p-8 space-y-6 min-w-0">
            <!-- Mobile / Tablet Filter Strip -->
            <div class="flex lg:hidden items-center gap-1.5 overflow-x-auto pb-1">
              ${this.mobileFilterPill('all', `All (${this.projects.length})`)}
              ${this.mobileFilterPill('recent', 'Recent')}
              ${this.mobileFilterPill('draft', `Drafts (${draftCount})`)}
              ${this.mobileFilterPill('published', `Published (${pubCount})`)}
              ${this.mobileFilterPill('templates', 'Templates')}
              ${this.mobileFilterPill('saved-templates', 'Saved')}
              <label class="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border border-zinc-800 bg-zinc-950 text-zinc-300 hover:text-white cursor-pointer">
                Import
                <input data-import-json type="file" accept=".json,application/json" class="hidden" />
              </label>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 class="text-2xl font-bold font-display text-stone-100 text-balance">
                  ${this.getSectionHeading()}
                </h1>
                <p class="text-sm text-zinc-400 mt-0.5">
                  Private Studio Workspace · Visitors only see published pages via live share links.
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                ${
                  !isTemplateView
                    ? `<div class="flex items-center gap-1 p-1 rounded-xl bg-zinc-900/90 border border-zinc-800" role="group" aria-label="Project Layout">
                         <button data-vmode="stack" class="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                           this.viewMode === 'stack' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
                         }">Stacked</button>
                         <button data-vmode="nested" class="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                           this.viewMode === 'nested' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
                         }">Nested</button>
                         <button data-vmode="grid" class="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                           this.viewMode === 'grid' ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
                         }">Grid</button>
                       </div>`
                    : ''
                }
                <input data-search-input type="search" value="${escapeHtml(this.searchQuery)}" placeholder="Search projects..."
                  class="px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs flex-1 sm:w-52 focus:border-amber-500 outline-none" />
              </div>
            </div>

            ${isTemplateView ? this.renderTemplatesArea() : this.renderProjectsArea()}
          </main>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  private sidebarBtn(id: DashFilter, label: string): string {
    const active = this.filter === id;
    return `<button data-nav="${id}" class="w-full text-left px-3 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
      active ? 'bg-amber-500/15 text-amber-300' : 'text-zinc-400 hover:bg-zinc-900 hover:text-stone-100'
    }">${escapeHtml(label)}</button>`;
  }

  private mobileFilterPill(id: DashFilter, label: string): string {
    const active = this.filter === id;
    return `<button data-nav="${id}" class="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
      active
        ? 'bg-amber-500 text-zinc-950 border-amber-500 font-semibold'
        : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-stone-100'
    }">${escapeHtml(label)}</button>`;
  }

  private getSectionHeading(): string {
    switch (this.filter) {
      case 'draft':
        return 'Draft Projects';
      case 'published':
        return 'Published Websites';
      case 'recent':
        return 'Recent Projects';
      case 'templates':
        return 'Luxury Birthday Templates';
      case 'saved-templates':
        return 'My Saved Templates';
      default:
        return 'My Birthday Projects';
    }
  }

  private renderProjectsArea(): string {
    if (this.loading) {
      return `
        <div class="grid lg:grid-cols-12 gap-6">
          <div class="lg:col-span-7 h-80 rounded-2xl border border-zinc-800 bg-zinc-900/40 animate-pulse"></div>
          <div class="lg:col-span-5 h-80 rounded-2xl border border-zinc-800 bg-zinc-900/30 animate-pulse"></div>
        </div>
      `;
    }

    let list = [...this.projects];
    if (this.filter === 'draft') list = list.filter((p) => p.status === 'draft');
    if (this.filter === 'published') list = list.filter((p) => p.status === 'published');
    if (this.filter === 'recent') list = list.slice(0, 6);

    if (this.searchQuery.trim()) {
      const q = this.searchQuery.toLowerCase();
      list = list.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.celebrantName.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      );
    }

    if (list.length === 0) {
      return `
        <div class="rounded-2xl border border-dashed border-zinc-800 p-14 text-center space-y-4">
          <h2 class="text-lg font-semibold text-stone-200">No birthday projects here yet</h2>
          <p class="text-sm text-zinc-400 max-w-md mx-auto">
            Start with one of 15 luxury birthday templates or build a bespoke celebration from scratch.
          </p>
          <div class="flex items-center justify-center gap-3 pt-2">
            <button data-new-project class="px-5 py-2.5 rounded-xl bg-amber-500 text-zinc-950 text-xs font-semibold">Create New Birthday</button>
            <button data-nav="templates" class="px-5 py-2.5 rounded-xl border border-zinc-700 text-xs font-medium">Browse 15 Templates</button>
          </div>
        </div>
      `;
    }

    if (this.activeStackIndex >= list.length) {
      this.activeStackIndex = Math.max(0, list.length - 1);
    }

    if (this.viewMode === 'nested') {
      return this.renderNestedVaultView(list);
    }
    if (this.viewMode === 'grid') {
      return this.renderGridView(list);
    }
    return this.renderStackedDeckView(list);
  }

  private renderStackedDeckView(list: BirthdayProject[]): string {
    const total = list.length;
    const activeIdx = Math.min(this.activeStackIndex, total - 1);
    const active = list[activeIdx];
    const layersToRender = Math.min(total, 4);

    // Build ordered layers from back to front so the active card sits on top
    const orderedLayers: Array<{ project: BirthdayProject; listIndex: number; depth: number }> = [];
    for (let d = layersToRender - 1; d >= 0; d--) {
      const idx = (activeIdx + d) % total;
      orderedLayers.push({ project: list[idx], listIndex: idx, depth: d });
    }

    const sectionSummary = active.sections
      .filter((s) => s.visible)
      .slice(0, 4)
      .map((s) => escapeHtml(s.title))
      .join(' · ');

    const stackPaddingBottom = Math.max(24, (layersToRender - 1) * 18 + 16);

    return `
      <div class="grid lg:grid-cols-12 gap-8 items-start">
        <!-- Interactive Layered Card Stack (One Nestled Behind Another) -->
        <div class="lg:col-span-7 space-y-5">
          <div class="relative w-full" style="padding-bottom: ${stackPaddingBottom}px;">
            <div class="relative min-h-[370px] sm:min-h-[395px]">
              ${orderedLayers
                .map(({ project: p, listIndex, depth }) => {
                  const isFront = depth === 0;
                  const translateY = depth * 18;
                  const scale = (1 - depth * 0.045).toFixed(3);
                  const opacity = isFront ? 1 : Math.max(0.55, 1 - depth * 0.16);
                  const zIndex = 20 - depth;

                  if (!isFront) {
                    return `
                      <button type="button" data-stack-jump="${listIndex}"
                        aria-label="Bring ${escapeHtml(p.title)} to front"
                        class="deck-card absolute inset-0 w-full text-left rounded-2xl border border-zinc-800/90 overflow-hidden cursor-pointer hover:border-amber-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                        style="z-index:${zIndex}; opacity:${opacity}; transform: translate3d(0, ${translateY}px, 0) scale(${scale}); transform-origin: top center; background:#111319;">
                        <div class="h-full flex flex-col justify-end p-5"
                          style="background:${escapeHtml(p.themeConfig.bgGradient || p.themeConfig.bgColor)}; color:${escapeHtml(p.themeConfig.textColor)}">
                          <div class="flex items-center justify-between gap-3 pt-4 border-t border-white/10">
                            <span class="text-xs font-medium truncate opacity-85">${escapeHtml(p.title)} · For ${escapeHtml(p.celebrantName)}</span>
                            <span class="text-[11px] opacity-70 tabular-nums shrink-0">#${String(listIndex + 1).padStart(2, '0')}</span>
                          </div>
                        </div>
                      </button>
                    `;
                  }

                  return `
                    <article class="deck-card relative w-full rounded-2xl border border-zinc-700/90 bg-[#111319] overflow-hidden shadow-2xl"
                      style="z-index:${zIndex}; transform: translate3d(0, 0, 0) scale(1);">
                      <div class="p-6 sm:p-7 space-y-5"
                        style="background:${escapeHtml(p.themeConfig.bgGradient || p.themeConfig.bgColor)}; color:${escapeHtml(p.themeConfig.textColor)}">
                        <div class="flex items-center justify-between gap-4 text-xs opacity-80">
                          <span class="truncate">Celebration for ${escapeHtml(p.celebrantName)}${p.celebrantAge ? ` · Turning ${escapeHtml(p.celebrantAge)}` : ''}</span>
                          <span class="tabular-nums shrink-0 font-mono-tabular">${String(activeIdx + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span>
                        </div>

                        <div class="py-4 space-y-2">
                          <h2 class="text-2xl sm:text-3xl font-bold leading-tight text-balance" style="font-family:${escapeHtml(p.themeConfig.displayFont)}">
                            ${escapeHtml(p.title)}
                          </h2>
                          ${
                            sectionSummary
                              ? `<p class="text-xs opacity-75 truncate">${sectionSummary}</p>`
                              : ''
                          }
                        </div>

                        <div class="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/15 text-xs">
                          <div class="flex items-center gap-2 opacity-90">
                            <span class="font-semibold">${p.status === 'published' ? 'Published Live' : 'Draft'}</span>
                            <span aria-hidden="true">·</span>
                            <span>${escapeHtml(p.category)}</span>
                            <span aria-hidden="true">·</span>
                            <span class="tabular-nums">${formatRelativeDate(p.updatedAt)}</span>
                          </div>
                          ${
                            p.isPasswordProtected
                              ? `<span class="opacity-85">Password Protected</span>`
                              : ''
                          }
                        </div>
                      </div>

                      <div class="px-5 py-3.5 bg-[#0E1016] border-t border-zinc-800/90 flex flex-wrap items-center gap-2">
                        <button data-edit="${escapeHtml(p.id)}" class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap">Open Editor</button>
                        <button data-preview="${escapeHtml(p.id)}" class="px-3 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs whitespace-nowrap">Preview</button>
                        <button data-share="${escapeHtml(p.id)}" class="px-3 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs whitespace-nowrap">Publish / Share</button>
                        <button data-dup="${escapeHtml(p.id)}" class="px-3 py-2 rounded-xl border border-zinc-800 hover:bg-zinc-800 text-xs whitespace-nowrap">Duplicate</button>
                        <button data-exp="${escapeHtml(p.id)}" class="px-3 py-2 rounded-xl border border-zinc-800 hover:bg-zinc-800 text-xs whitespace-nowrap">Export</button>
                        <button data-del="${escapeHtml(p.id)}" class="px-3 py-2 rounded-xl text-rose-400 hover:bg-rose-950/50 text-xs ml-auto whitespace-nowrap">Delete</button>
                      </div>
                    </article>
                  `;
                })
                .join('')}
            </div>
          </div>

          <!-- Deck Navigation Bar -->
          <div class="flex items-center justify-between gap-4 px-1">
            <div class="text-xs text-zinc-400">
              ${
                total > 1
                  ? 'Click any card tucked behind the stack or use Next to bring it forward.'
                  : 'Create another celebration to layer projects inside this stack.'
              }
            </div>
            ${
              total > 1
                ? `<div class="flex items-center gap-2 shrink-0">
                     <button data-stack-prev class="px-3.5 py-2 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-xs font-medium whitespace-nowrap">← Prev</button>
                     <span class="text-xs text-zinc-400 tabular-nums px-1">${activeIdx + 1} / ${total}</span>
                     <button data-stack-next class="px-3.5 py-2 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-xs font-medium whitespace-nowrap">Next →</button>
                   </div>`
                : ''
            }
          </div>
        </div>

        <!-- Right Column: Nested Stack Index -->
        <div class="lg:col-span-5 border border-zinc-800/80 rounded-2xl bg-[#0E1016] overflow-hidden">
          <div class="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between">
            <h3 class="text-sm font-semibold text-stone-100">Stack Order</h3>
            <span class="text-xs text-zinc-400 tabular-nums">${total} ${total === 1 ? 'project' : 'projects'}</span>
          </div>

          <div class="divide-y divide-zinc-800/70 max-h-[420px] overflow-y-auto">
            ${list
              .map((p, idx) => {
                const isActive = idx === activeIdx;
                return `
                  <div data-stack-jump="${idx}" role="button" tabindex="0"
                    class="px-5 py-3.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                      isActive ? 'bg-amber-500/10' : 'hover:bg-zinc-900/70'
                    }">
                    <div class="flex items-center gap-3.5 min-w-0">
                      <span class="w-8 h-8 rounded-lg shrink-0 border border-white/15 flex items-center justify-center text-[11px] font-semibold tabular-nums"
                        style="background:${escapeHtml(p.themeConfig.bgGradient || p.themeConfig.bgColor)}; color:${escapeHtml(p.themeConfig.textColor)}">
                        ${String(idx + 1).padStart(2, '0')}
                      </span>
                      <div class="min-w-0">
                        <div class="text-xs font-semibold truncate ${isActive ? 'text-amber-300' : 'text-stone-100'}">${escapeHtml(p.title)}</div>
                        <div class="text-[11px] text-zinc-400 truncate mt-0.5">
                          <span>For ${escapeHtml(p.celebrantName)}</span>
                          <span aria-hidden="true"> · </span>
                          <span class="${p.status === 'published' ? 'text-emerald-400' : 'text-zinc-400'}">${p.status === 'published' ? 'Published' : 'Draft'}</span>
                        </div>
                      </div>
                    </div>
                    <button data-edit="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-lg border border-zinc-800 hover:border-amber-500/50 hover:text-amber-300 text-[11px] text-zinc-300 whitespace-nowrap shrink-0">
                      Edit
                    </button>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  private renderNestedVaultView(list: BirthdayProject[]): string {
    const groups = new Map<string, BirthdayProject[]>();
    for (const p of list) {
      const cat = p.category || 'Luxury Birthday';
      const arr = groups.get(cat) || [];
      arr.push(p);
      groups.set(cat, arr);
    }

    return `
      <div class="space-y-4">
        ${Array.from(groups.entries())
          .map(([category, items]) => {
            const isOpen = this.expandedGroups.has(category);
            return `
              <section class="rounded-2xl border border-zinc-800/90 bg-[#0E1016] overflow-hidden">
                <button type="button" data-toggle-group="${escapeHtml(category)}"
                  class="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-zinc-900/60 transition-colors">
                  <div class="flex items-center gap-4 min-w-0">
                    <div class="flex -space-x-2 shrink-0" aria-hidden="true">
                      ${items
                        .slice(0, 3)
                        .map(
                          (item) => `<span class="w-7 h-7 rounded-lg border border-zinc-950 shadow-sm" style="background:${escapeHtml(item.themeConfig.bgGradient || item.themeConfig.bgColor)}"></span>`
                        )
                        .join('')}
                    </div>
                    <div class="min-w-0">
                      <h2 class="text-base font-semibold text-stone-100 truncate">${escapeHtml(category)}</h2>
                      <p class="text-xs text-zinc-400 tabular-nums">${items.length} ${items.length === 1 ? 'celebration inside' : 'celebrations inside'}</p>
                    </div>
                  </div>
                  <span class="text-xs font-medium text-amber-300 shrink-0 whitespace-nowrap">${isOpen ? 'Collapse −' : 'Open Folder +'}</span>
                </button>

                ${
                  isOpen
                    ? `<div class="border-t border-zinc-800/80 divide-y divide-zinc-800/70 bg-[#0B0C10]/60">
                         ${items
                           .map((p) => {
                             const isExpanded = this.selectedNestedProjectId === p.id;
                             return `
                               <div>
                                 <div data-nested-pick="${escapeHtml(p.id)}" role="button" tabindex="0"
                                   class="px-5 sm:px-7 py-3.5 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-zinc-900/60 transition-colors">
                                   <div class="flex items-center gap-3 min-w-0">
                                     <span class="w-8 h-8 rounded-lg border border-white/15 shrink-0" style="background:${escapeHtml(p.themeConfig.bgGradient || p.themeConfig.bgColor)}"></span>
                                     <div class="min-w-0">
                                       <div class="text-sm font-semibold text-stone-100 truncate">${escapeHtml(p.title)}</div>
                                       <div class="text-xs text-zinc-400">
                                         <span>For ${escapeHtml(p.celebrantName)}</span>
                                         <span aria-hidden="true"> · </span>
                                         <span class="${p.status === 'published' ? 'text-emerald-400' : 'text-amber-300'}">${p.status === 'published' ? 'Published' : 'Draft'}</span>
                                         <span aria-hidden="true"> · </span>
                                         <span class="tabular-nums">${formatRelativeDate(p.updatedAt)}</span>
                                       </div>
                                     </div>
                                   </div>
                                   <div class="flex items-center gap-2 shrink-0">
                                     <button data-edit="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold">Edit</button>
                                     <span class="text-xs text-zinc-500 px-1">${isExpanded ? 'Hide' : 'Details'}</span>
                                   </div>
                                 </div>

                                 ${
                                   isExpanded
                                     ? `<div class="px-5 sm:px-7 pb-5 pt-2">
                                          <div class="rounded-xl overflow-hidden border border-zinc-800/90">
                                            <div class="p-5 flex flex-wrap items-end justify-between gap-4"
                                              style="background:${escapeHtml(p.themeConfig.bgGradient || p.themeConfig.bgColor)}; color:${escapeHtml(p.themeConfig.textColor)}">
                                              <div>
                                                <p class="text-xs opacity-80">Theme: ${escapeHtml(p.themeConfig.name)} · ${p.sections.length} Sections</p>
                                                <h3 class="text-xl font-bold mt-1" style="font-family:${escapeHtml(p.themeConfig.displayFont)}">${escapeHtml(p.title)}</h3>
                                              </div>
                                              <button data-preview="${escapeHtml(p.id)}" class="px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap"
                                                style="background:${escapeHtml(p.themeConfig.buttonColor)}; color:${escapeHtml(p.themeConfig.buttonTextColor)}">
                                                Live Preview
                                              </button>
                                            </div>
                                            <div class="px-4 py-3 bg-zinc-950/90 border-t border-zinc-800 flex flex-wrap items-center gap-2">
                                              <button data-share="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs">Publish / Share</button>
                                              <button data-dup="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800 text-xs">Duplicate</button>
                                              <button data-exp="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800 text-xs">Export JSON</button>
                                              <button data-del="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg text-rose-400 hover:bg-rose-950/50 text-xs ml-auto">Delete</button>
                                            </div>
                                          </div>
                                        </div>`
                                     : ''
                                 }
                               </div>
                             `;
                           })
                           .join('')}
                       </div>`
                    : ''
                }
              </section>
            `;
          })
          .join('')}
      </div>
    `;
  }

  private renderGridView(list: BirthdayProject[]): string {
    return `
      <div class="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
        ${list
          .map(
            (p) => `
          <article class="rounded-2xl border border-zinc-800 bg-[#111319] overflow-hidden flex flex-col justify-between transition-colors hover:border-zinc-700">
            <div class="p-5 space-y-3">
              <div class="h-24 rounded-xl p-4 flex flex-col justify-end border border-white/10"
                style="background:${escapeHtml(p.themeConfig.bgGradient || p.themeConfig.bgColor)}; color:${escapeHtml(p.themeConfig.textColor)}">
                <div class="text-xs opacity-75 truncate">For ${escapeHtml(p.celebrantName)}</div>
                <div class="text-lg font-bold truncate" style="font-family:${escapeHtml(p.themeConfig.displayFont)}">${escapeHtml(p.title)}</div>
              </div>

              <div class="flex items-center gap-2 text-xs text-zinc-400">
                <span class="${p.status === 'published' ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}">${p.status === 'published' ? 'Published' : 'Draft'}</span>
                <span aria-hidden="true">·</span>
                <span class="truncate">${escapeHtml(p.category)}</span>
                <span aria-hidden="true">·</span>
                <span class="tabular-nums shrink-0">${formatRelativeDate(p.updatedAt)}</span>
              </div>
              ${
                p.isPasswordProtected
                  ? `<div class="text-[11px] text-amber-300/80">Password Protected</div>`
                  : ''
              }
            </div>

            <div class="px-5 py-3 border-t border-zinc-800/80 bg-zinc-950/50 flex flex-wrap items-center gap-1.5">
              <button data-edit="${escapeHtml(p.id)}" class="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold">Edit</button>
              <button data-preview="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs">Preview</button>
              <button data-share="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs">Publish / Share</button>
              <button data-dup="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800 text-xs">Duplicate</button>
              <button data-exp="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800 text-xs">Export</button>
              <button data-del="${escapeHtml(p.id)}" class="px-2.5 py-1.5 rounded-lg text-rose-400 hover:bg-rose-950/50 text-xs ml-auto">Delete</button>
            </div>
          </article>`
          )
          .join('')}
      </div>
    `;
  }

  private renderTemplatesArea(): string {
    const source = this.filter === 'saved-templates' ? this.customTemplates : BUILTIN_TEMPLATES;
    const categories = ['All', ...Array.from(new Set(source.map((t) => t.category)))];

    let filtered = source;
    if (this.templateCategory !== 'All') {
      filtered = filtered.filter((t) => t.category === this.templateCategory);
    }
    if (this.searchQuery.trim()) {
      const q = this.searchQuery.toLowerCase();
      filtered = filtered.filter(
        (t) => t.name.toLowerCase().includes(q) || t.category.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)
      );
    }

    return `
      <div class="space-y-5">
        <div class="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-zinc-900/70 border border-zinc-800/80">
          ${categories
            .map(
              (cat) => `
            <button data-tcat="${escapeHtml(cat)}" class="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                this.templateCategory === cat ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-white'
              }">${escapeHtml(cat)}</button>`
            )
            .join('')}
        </div>

        ${
          filtered.length === 0
            ? `<div class="rounded-2xl border border-dashed border-zinc-800 p-12 text-center text-sm text-zinc-400">No templates found in this category yet.</div>`
            : `<div class="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
                 ${filtered
                   .map(
                     (t) => `
                   <div class="rounded-2xl border border-zinc-800 bg-[#111319] overflow-hidden flex flex-col justify-between">
                     <div class="p-5 space-y-3">
                       <div class="h-28 rounded-xl p-4 flex flex-col justify-end border border-white/10"
                         style="background:${escapeHtml(t.themeConfig.bgGradient || t.themeConfig.bgColor)}; color:${escapeHtml(t.themeConfig.textColor)}">
                         <span class="text-[11px] uppercase tracking-wider" style="color:${escapeHtml(t.themeConfig.accentColor)}">${escapeHtml(t.category)}</span>
                         <h3 class="text-lg font-bold truncate" style="font-family:${escapeHtml(t.themeConfig.displayFont)}">${escapeHtml(t.name)}</h3>
                       </div>
                       <p class="text-xs text-zinc-400 leading-relaxed">${escapeHtml(t.description)}</p>
                     </div>
                     <div class="px-5 py-3 border-t border-zinc-800/80 bg-zinc-950/50 flex items-center gap-2">
                       <button data-use-tpl="${escapeHtml(t.id)}" class="flex-1 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold">Use Template</button>
                       <button data-prev-tpl="${escapeHtml(t.id)}" class="px-3.5 py-2 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs">Preview</button>
                     </div>
                   </div>`
                   )
                   .join('')}
               </div>`
        }
      </div>
    `;
  }

  private openNewProjectModal(preselectedTemplate?: BirthdayTemplate): void {
    const tpl = preselectedTemplate || BUILTIN_TEMPLATES[0];
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[9980] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4';
    modal.innerHTML = `
      <form class="w-full max-w-lg bg-[#111319] border border-zinc-800 rounded-2xl p-6 space-y-5 shadow-2xl text-stone-100">
        <div class="flex items-center justify-between">
          <div>
            <h2 class="text-lg font-semibold">Create Birthday Website</h2>
            <p class="text-xs text-zinc-400">Using template: ${escapeHtml(tpl.name)}</p>
          </div>
          <button type="button" data-close class="px-3 py-1.5 rounded-lg border border-zinc-700 text-xs">Cancel</button>
        </div>
        <div class="space-y-3 text-xs">
          <label class="block space-y-1">
            <span class="text-zinc-300 font-medium">Birthday Person's Name</span>
            <input name="celebrantName" required placeholder="e.g., Aurelia" class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700" />
          </label>
          <div class="grid grid-cols-2 gap-3">
            <label class="block space-y-1">
              <span class="text-zinc-300 font-medium">Turning Age</span>
              <input name="celebrantAge" type="number" min="0" max="150" value="25" class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700" />
            </label>
            <label class="block space-y-1">
              <span class="text-zinc-300 font-medium">Birthday Date</span>
              <input name="birthdayDate" type="date" value="${new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)}" class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700" />
            </label>
          </div>
          <label class="block space-y-1">
            <span class="text-zinc-300 font-medium">Project Title</span>
            <input name="title" required placeholder="e.g., Aurelia's 25th Celebration" class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700" />
          </label>
          <label class="block space-y-1">
            <span class="text-zinc-300 font-medium">Template Style</span>
            <select name="templateId" class="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700">
              ${[...BUILTIN_TEMPLATES, ...this.customTemplates]
                .map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === tpl.id ? 'selected' : ''}>${escapeHtml(item.category)} — ${escapeHtml(item.name)}</option>`)
                .join('')}
            </select>
          </label>
        </div>
        <button type="submit" class="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold">
          Create & Open Visual Editor
        </button>
      </form>
    `;
    document.body.appendChild(modal);

    modal.querySelector('[data-close]')?.addEventListener('click', () => modal.remove());
    modal.querySelector('form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget as HTMLFormElement);
      const chosenId = String(fd.get('templateId') || tpl.id);
      const chosenTpl = [...BUILTIN_TEMPLATES, ...this.customTemplates].find((t) => t.id === chosenId) || tpl;
      const celebrantName = String(fd.get('celebrantName') || 'Friend').trim();
      const title = String(fd.get('title') || `${celebrantName}'s Birthday`).trim();
      const celebrantAge = Number(fd.get('celebrantAge') || 25);
      const birthdayDate = String(fd.get('birthdayDate') || '');

      const proj = createProjectFromTemplate(chosenTpl, this.opts.user.uid, {
        celebrantName,
        title,
        celebrantAge,
        birthdayDate,
      });

      try {
        await createProjectInCloud(proj);
        this.projects.unshift(proj);
        this.activeStackIndex = 0;
        this.expandedGroups.add(proj.category || 'Luxury Birthday');
        this.selectedNestedProjectId = proj.id;
        modal.remove();
        showToast('Birthday project created!', 'success');
        this.opts.onOpenEditor(proj);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not create project.', 'error');
      }
    });
  }

  private openPreviewModal(project: BirthdayProject): void {
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[9985] bg-black/90 flex flex-col';
    modal.innerHTML = `
      <div class="h-12 px-5 bg-zinc-950 border-b border-zinc-800 flex items-center justify-between text-xs">
        <span class="font-medium text-amber-300">Preview: ${escapeHtml(project.title)}</span>
        <button data-close-prev class="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white">Close Preview</button>
      </div>
      <div data-prev-mount class="flex-1 overflow-y-auto"></div>
    `;
    document.body.appendChild(modal);
    const mount = modal.querySelector<HTMLElement>('[data-prev-mount]')!;
    const renderer = new BirthdayWebsiteRenderer(mount, {
      mode: 'public',
      project: deepClone(project),
      deviceWidth: window.innerWidth < 640 ? 'mobile' : 'desktop',
    });
    modal.querySelector('[data-close-prev]')?.addEventListener('click', () => {
      renderer.destroy();
      modal.remove();
    });
  }

  private confirmDeleteModal(project: BirthdayProject): void {
    const modal = document.createElement('div');
    modal.className = 'fixed inset-0 z-[9985] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4';
    modal.innerHTML = `
      <div class="max-w-sm w-full bg-[#111319] border border-zinc-800 rounded-2xl p-6 space-y-4 shadow-2xl">
        <h3 class="text-base font-semibold">Delete "${escapeHtml(project.title)}"?</h3>
        <p class="text-xs text-zinc-400">This permanently removes the project and unpublishes its live birthday link.</p>
        <div class="flex items-center justify-end gap-2 pt-2">
          <button data-cancel class="px-4 py-2 rounded-lg border border-zinc-700 text-xs">Cancel</button>
          <button data-confirm class="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold">Delete Project</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('[data-cancel]')?.addEventListener('click', () => modal.remove());
    modal.querySelector('[data-confirm]')?.addEventListener('click', async () => {
      try {
        await deleteProjectFromCloud(project);
        this.projects = this.projects.filter((p) => p.id !== project.id);
        this.activeStackIndex = 0;
        modal.remove();
        showToast('Project deleted.', 'info');
        this.render();
      } catch {
        showToast('Failed to delete project.', 'error');
      }
    });
  }

  private bindEvents(): void {
    this.root.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filter = btn.dataset.nav as DashFilter;
        this.templateCategory = 'All';
        this.activeStackIndex = 0;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-vmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.viewMode = btn.dataset.vmode as ProjectViewMode;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-stack-jump]').forEach((el) => {
      const handler = (e: Event) => {
        if ((e.target as HTMLElement).closest('[data-edit]')) return;
        const idx = Number(el.dataset.stackJump);
        if (!Number.isNaN(idx)) {
          this.activeStackIndex = idx;
          this.render();
        }
      };
      el.addEventListener('click', handler);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handler(e);
        }
      });
    });

    this.root.querySelector('[data-stack-prev]')?.addEventListener('click', () => {
      const count = this.getFilteredProjectsCount();
      if (count > 1) {
        this.activeStackIndex = (this.activeStackIndex - 1 + count) % count;
        this.render();
      }
    });

    this.root.querySelector('[data-stack-next]')?.addEventListener('click', () => {
      const count = this.getFilteredProjectsCount();
      if (count > 1) {
        this.activeStackIndex = (this.activeStackIndex + 1) % count;
        this.render();
      }
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-toggle-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cat = btn.dataset.toggleGroup || '';
        if (this.expandedGroups.has(cat)) {
          this.expandedGroups.delete(cat);
        } else {
          this.expandedGroups.add(cat);
        }
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-nested-pick]').forEach((el) => {
      const pick = (e: Event) => {
        if ((e.target as HTMLElement).closest('button')) return;
        const pid = el.dataset.nestedPick || '';
        this.selectedNestedProjectId = this.selectedNestedProjectId === pid ? null : pid;
        this.render();
      };
      el.addEventListener('click', pick);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pick(e);
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-new-project]').forEach((btn) => {
      btn.addEventListener('click', () => this.openNewProjectModal());
    });

    this.root.querySelector('[data-sign-out]')?.addEventListener('click', () => this.opts.onSignOut());

    this.root.querySelector<HTMLInputElement>('[data-search-input]')?.addEventListener('input', (e) => {
      this.searchQuery = (e.target as HTMLInputElement).value;
      this.activeStackIndex = 0;
      this.render();
      const input = this.root.querySelector<HTMLInputElement>('[data-search-input]');
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    });

    this.root.querySelectorAll<HTMLInputElement>('[data-import-json]').forEach((input) => {
      input.addEventListener('change', async (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const imported = parseImportedProjectJson(text, this.opts.user.uid);
          await createProjectInCloud(imported);
          this.projects.unshift(imported);
          this.activeStackIndex = 0;
          showToast(`Imported "${imported.title}"!`, 'success');
          this.render();
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Invalid backup file.', 'error');
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const found = this.projects.find((p) => p.id === btn.dataset.edit);
        if (found) this.opts.onOpenEditor(found);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-preview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = this.projects.find((p) => p.id === btn.dataset.preview);
        if (found) this.openPreviewModal(found);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-share]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = this.projects.find((p) => p.id === btn.dataset.share);
        if (found) {
          new PublishShareModal({
            user: this.opts.user,
            project: found,
            onUpdated: () => this.render(),
          });
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-dup]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const found = this.projects.find((p) => p.id === btn.dataset.dup);
        if (!found) return;
        const copy: BirthdayProject = {
          ...deepClone(found),
          id: createId('proj'),
          title: `${found.title} (Copy)`.slice(0, 140),
          slug: `${slugify(found.title)}-${Date.now().toString(36).slice(-4)}`,
          status: 'draft',
          publishedAt: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await createProjectInCloud(copy);
        this.projects.unshift(copy);
        this.activeStackIndex = 0;
        showToast('Project duplicated.', 'success');
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-exp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = this.projects.find((p) => p.id === btn.dataset.exp);
        if (found) {
          exportProjectJson(found);
          showToast('Exported project JSON backup.', 'success');
        }
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = this.projects.find((p) => p.id === btn.dataset.del);
        if (found) this.confirmDeleteModal(found);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-tcat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.templateCategory = btn.dataset.tcat || 'All';
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-use-tpl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = [...BUILTIN_TEMPLATES, ...this.customTemplates].find((t) => t.id === btn.dataset.useTpl);
        if (tpl) this.openNewProjectModal(tpl);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-prev-tpl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tpl = [...BUILTIN_TEMPLATES, ...this.customTemplates].find((t) => t.id === btn.dataset.prevTpl);
        if (tpl) {
          const tempProj = createProjectFromTemplate(tpl, this.opts.user.uid);
          this.openPreviewModal(tempProj);
        }
      });
    });
  }

  private getFilteredProjectsCount(): number {
    let list = [...this.projects];
    if (this.filter === 'draft') list = list.filter((p) => p.status === 'draft');
    if (this.filter === 'published') list = list.filter((p) => p.status === 'published');
    if (this.filter === 'recent') list = list.slice(0, 6);
    if (this.searchQuery.trim()) {
      const q = this.searchQuery.toLowerCase();
      list = list.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.celebrantName.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      );
    }
    return list.length;
  }
}
