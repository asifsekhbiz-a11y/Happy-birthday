import './index.css';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { PublicBirthdayView } from './components/PublicBirthdayView';
import { StudioDashboard } from './components/StudioDashboard';
import { StudioEditor } from './components/StudioEditor';
import { showToast } from './components/Toast';
import { IMG_HERO_GOLD } from './data/templates';
import { auth, googleProvider } from './services/firebase';
import { ensureUserProfile } from './services/projectService';
import { BirthdayProject } from './types/studio';
import { escapeHtml } from './utils/sanitize';

const appRoot = document.getElementById('app')!;

let activePublicView: PublicBirthdayView | null = null;
let activeDashboard: StudioDashboard | null = null;
let activeEditor: StudioEditor | null = null;

function teardownViews(): void {
  activePublicView?.destroy();
  activePublicView = null;
  activeEditor?.destroy();
  activeEditor = null;
  activeDashboard = null;
}

function renderAuthGate(): void {
  teardownViews();
  appRoot.innerHTML = `
    <div class="min-h-screen bg-[#0B0C10] text-stone-100 flex flex-col">
      <header class="h-16 px-6 md:px-10 border-b border-zinc-800/80 flex items-center justify-between gap-8">
        <span class="text-xl font-bold font-display text-amber-300 whitespace-nowrap shrink-0">Atelier Lumi</span>
        <nav class="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
          <a href="#capabilities" class="hover:text-white transition-colors whitespace-nowrap shrink-0">Studio</a>
          <a href="#templates" class="hover:text-white transition-colors whitespace-nowrap shrink-0">Templates</a>
          <a href="#security" class="hover:text-white transition-colors whitespace-nowrap shrink-0">Privacy</a>
        </nav>
        <button data-google-signin class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors whitespace-nowrap shrink-0">
          Sign In
        </button>
      </header>

      <main class="flex-1 max-w-6xl w-full mx-auto px-6 py-12 md:py-20 grid lg:grid-cols-12 gap-10 items-center">
        <div class="lg:col-span-6 space-y-6">
          <p class="text-xs uppercase tracking-[0.22em] text-amber-400 font-medium">Private Birthday Website Studio</p>
          <h1 class="text-4xl md:text-5xl font-bold font-display leading-[1.1] text-balance">
            Craft Bespoke Luxury Birthday Experiences
          </h1>
          <p class="text-base text-zinc-400 leading-relaxed max-w-xl">
            Design interactive birthday websites with drag-and-drop sections, custom color palettes, animated candles, personal letters, music, and server-verified password protection. Share one clean live link while keeping your studio private.
          </p>
          <div class="pt-2 flex flex-wrap items-center gap-4">
            <button data-google-signin class="px-6 py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm transition-transform active:scale-95">
              Sign In with Google to Open Studio
            </button>
          </div>
          <div id="capabilities" class="pt-6 border-t border-zinc-800/80 grid grid-cols-3 gap-4 text-xs text-zinc-400">
            <div>
              <div class="text-lg font-bold text-stone-100 tabular-nums">15</div>
              <div>Ready Templates</div>
            </div>
            <div>
              <div class="text-lg font-bold text-stone-100 tabular-nums">10</div>
              <div>Luxury Themes</div>
            </div>
            <div>
              <div class="text-lg font-bold text-stone-100 tabular-nums">24</div>
              <div>Motion Effects</div>
            </div>
          </div>
        </div>

        <div class="lg:col-span-6">
          <div class="rounded-2xl overflow-hidden border border-zinc-800 bg-zinc-950 shadow-2xl">
            <div class="aspect-[16/10] overflow-hidden relative">
              <img src="${escapeHtml(IMG_HERO_GOLD)}" alt="Luxury Birthday Celebration Preview" referrerPolicy="no-referrer" class="w-full h-full object-cover" />
              <div class="absolute inset-x-0 bottom-0 p-6 bg-gradient-to-t from-black/90 via-black/45 to-transparent">
                <p class="text-xs uppercase tracking-widest text-amber-300">Private Studio · Public Share Link</p>
                <p class="text-lg font-semibold font-display mt-1">Your Editing Workspace Never Appears on Published Pages</p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  `;

  appRoot.querySelectorAll<HTMLButtonElement>('[data-google-signin]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await signInWithPopup(auth, googleProvider);
      } catch (err) {
        btn.disabled = false;
        showToast(err instanceof Error ? err.message : 'Sign in cancelled or blocked.', 'error');
      }
    });
  });
}

function mountDashboard(user: User): void {
  teardownViews();
  activeDashboard = new StudioDashboard(appRoot, {
    user,
    onOpenEditor: (project) => mountEditor(user, project),
    onSignOut: async () => {
      await signOut(auth);
      showToast('Signed out of Atelier Lumi.', 'info');
    },
  });
}

function mountEditor(user: User, project: BirthdayProject): void {
  teardownViews();
  activeEditor = new StudioEditor(appRoot, {
    user,
    project,
    onBackToDashboard: () => mountDashboard(user),
    onProjectChanged: () => {
      // persisted via saveNow
    },
  });
}

function bootstrap(): void {
  const path = window.location.pathname;
  const pubMatch = path.match(/^\/birthday\/([a-z0-9-]+)\/?$/i);

  // Strict Public Route Isolation: Never loads Studio or Auth UI
  if (pubMatch) {
    const slug = pubMatch[1].toLowerCase();
    activePublicView = new PublicBirthdayView(appRoot, slug);
    return;
  }

  // Private Studio Route
  appRoot.innerHTML = `
    <div class="min-h-screen flex items-center justify-center bg-[#0B0C10] text-stone-300 text-sm">
      Loading Atelier Lumi Studio...
    </div>
  `;

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      renderAuthGate();
      return;
    }
    try {
      await ensureUserProfile(user);
    } catch (err) {
      console.error('User profile sync error:', err);
    }
    mountDashboard(user);
  });
}

bootstrap();
