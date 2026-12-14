import './index.css';
import { PublicBirthdayView } from './components/PublicBirthdayView';
import { StudioDashboard } from './components/StudioDashboard';
import { StudioEditor } from './components/StudioEditor';
import { getStudioUser } from './services/projectService';
import { BirthdayProject, StudioUser } from './types/studio';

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

function mountDashboard(user: StudioUser): void {
  teardownViews();
  activeDashboard = new StudioDashboard(appRoot, {
    user,
    onOpenEditor: (project) => mountEditor(user, project),
  });
}

function mountEditor(user: StudioUser, project: BirthdayProject): void {
  teardownViews();
  activeEditor = new StudioEditor(appRoot, {
    user,
    project,
    onBackToDashboard: () => mountDashboard(user),
    onProjectChanged: () => {
      // persisted locally
    },
  });
}

function bootstrap(): void {
  const path = window.location.pathname;
  const pubMatch = path.match(/^\/birthday\/([a-zA-Z0-9_-]+)\/?$/);
  const hasPortableHash = window.location.hash.startsWith('#w=');

  // Strict Public Route Isolation: Visitors never load Studio UI
  if (pubMatch || hasPortableHash) {
    const idOrSlug = pubMatch ? decodeURIComponent(pubMatch[1]) : 'portable';
    activePublicView = new PublicBirthdayView(appRoot, idOrSlug);
    return;
  }

  // Open Wishora Studio directly (no Firebase login required)
  const studioUser = getStudioUser();
  mountDashboard(studioUser);
}

bootstrap();
