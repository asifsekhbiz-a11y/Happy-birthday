import {
  BirthdayProject,
  BirthdayTemplate,
  MediaItem,
  ProjectVersion,
  StudioUser,
} from '../types/studio';
import { createId, deepClone, slugify } from '../utils/sanitize';
import { buildPortableShareToken, PortablePayloadEnvelope } from '../utils/portableShare';
import {
  deleteMediaFromIndexedDb,
  getProjectMediaFromIndexedDb,
  saveMediaToIndexedDb,
} from './mediaStorage';

const PROJECTS_KEY = 'wishora_projects_v1';
const VERSIONS_KEY = 'wishora_versions_v1';
const TEMPLATES_KEY = 'wishora_custom_templates_v1';
const DEFAULT_USER: StudioUser = {
  uid: 'wishora-studio-owner',
  displayName: 'Wishora Creator',
  email: 'Local Studio',
};

export function getStudioUser(): StudioUser {
  return DEFAULT_USER;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('LocalStorage write warning:', err);
  }
}

function readAllProjectsRaw(): BirthdayProject[] {
  const existing = readJson<BirthdayProject[]>(PROJECTS_KEY, []);
  if (existing.length > 0) return existing;

  // Migrate any legacy backup entries automatically so nothing is lost
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('atelier_lumi_backup_')) {
        const legacy = JSON.parse(localStorage.getItem(k) || '[]') as BirthdayProject[];
        if (Array.isArray(legacy) && legacy.length > 0) {
          writeJson(PROJECTS_KEY, legacy);
          return legacy;
        }
      }
    }
  } catch {
    // ignore migration error
  }
  return [];
}

function normalizeProjectFields(project: BirthdayProject, ownerId: string): BirthdayProject {
  return {
    ...deepClone(project),
    ownerId: ownerId || DEFAULT_USER.uid,
    title: (project.title || 'Untitled Celebration').slice(0, 140),
    slug: slugify(project.slug || project.title || project.id),
    celebrantName: (project.celebrantName || 'Friend').slice(0, 100),
    celebrantAge: Math.max(0, Math.min(150, Number(project.celebrantAge) || 0)),
    birthdayDate: (project.birthdayDate || '').slice(0, 40),
    category: (project.category || 'Luxury Birthday').slice(0, 60),
    status: project.status === 'published' ? 'published' : 'draft',
    visibility: project.visibility === 'private' ? 'private' : 'public',
    isPasswordProtected: Boolean(project.isPasswordProtected),
    passwordHint: (project.passwordHint || '').slice(0, 200),
    expiresAt: Number(project.expiresAt) || 0,
    sections: (project.sections || []).slice(0, 50),
    publishedAt: Number(project.publishedAt) || 0,
  };
}

export async function listOwnerProjects(_ownerId: string): Promise<BirthdayProject[]> {
  const list = readAllProjectsRaw();
  list.sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
  return list;
}

export async function createProjectInCloud(project: BirthdayProject): Promise<void> {
  const now = new Date().toISOString();
  const clean = normalizeProjectFields(project, project.ownerId);
  clean.createdAt = clean.createdAt || now;
  clean.updatedAt = now;

  const list = readAllProjectsRaw().filter((p) => p.id !== clean.id);
  list.unshift(clean);
  writeJson(PROJECTS_KEY, list);
}

export async function saveProjectToCloud(project: BirthdayProject): Promise<void> {
  const now = new Date().toISOString();
  const clean = normalizeProjectFields(project, project.ownerId);
  clean.updatedAt = now;

  const list = readAllProjectsRaw();
  const idx = list.findIndex((p) => p.id === clean.id);
  if (idx >= 0) {
    clean.createdAt = list[idx].createdAt || clean.createdAt || now;
    list[idx] = clean;
  } else {
    clean.createdAt = clean.createdAt || now;
    list.unshift(clean);
  }
  writeJson(PROJECTS_KEY, list);
}

export async function deleteProjectFromCloud(project: BirthdayProject): Promise<void> {
  const list = readAllProjectsRaw().filter((p) => p.id !== project.id);
  writeJson(PROJECTS_KEY, list);

  if (project.slug) {
    try {
      await fetch('/api/unpublish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: slugify(project.slug) }),
      });
    } catch {
      // ignore offline unpublish cleanup
    }
  }
}

// --- Version History (LocalStorage) ---
export async function createProjectVersion(project: BirthdayProject, label: string): Promise<ProjectVersion> {
  const versionId = createId('ver');
  const snapshot = deepClone({
    id: project.id,
    ownerId: project.ownerId,
    title: project.title,
    slug: project.slug,
    celebrantName: project.celebrantName,
    celebrantAge: project.celebrantAge,
    birthdayDate: project.birthdayDate,
    category: project.category,
    status: project.status,
    visibility: project.visibility,
    isPasswordProtected: project.isPasswordProtected,
    passwordHint: project.passwordHint,
    expiresAt: project.expiresAt,
    themeConfig: project.themeConfig,
    settings: project.settings,
    sections: project.sections,
    publishedAt: project.publishedAt,
  });

  const ver: ProjectVersion = {
    id: versionId,
    ownerId: project.ownerId || DEFAULT_USER.uid,
    projectId: project.id,
    label: label.slice(0, 120),
    snapshot,
    createdAt: new Date().toISOString(),
  };

  const all = readJson<Record<string, ProjectVersion[]>>(VERSIONS_KEY, {});
  const list = all[project.id] || [];
  list.unshift(ver);
  all[project.id] = list.slice(0, 20);
  writeJson(VERSIONS_KEY, all);
  return ver;
}

export async function listProjectVersions(projectId: string, _ownerId: string): Promise<ProjectVersion[]> {
  const all = readJson<Record<string, ProjectVersion[]>>(VERSIONS_KEY, {});
  return all[projectId] || [];
}

// --- Media Manager (IndexedDB) ---
export async function saveProjectMedia(item: MediaItem): Promise<void> {
  await saveMediaToIndexedDb(item);
}

export async function listProjectMedia(projectId: string, _ownerId: string): Promise<MediaItem[]> {
  const items = await getProjectMediaFromIndexedDb(projectId);
  return items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function deleteProjectMedia(_projectId: string, mediaId: string): Promise<void> {
  await deleteMediaFromIndexedDb(mediaId);
}

// --- Custom Saved Templates (LocalStorage) ---
export async function saveCustomTemplate(
  _ownerId: string,
  name: string,
  project: BirthdayProject
): Promise<void> {
  const tpl: BirthdayTemplate = {
    id: createId('ctpl'),
    name: name.slice(0, 120),
    category: (project.category || 'Custom').slice(0, 60),
    description: 'Saved from your Wishora Studio project.',
    accentPreview: project.themeConfig?.buttonColor || '#D4AF37',
    themeConfig: deepClone(project.themeConfig),
    settings: deepClone(project.settings),
    sections: deepClone(project.sections),
  };
  const all = readJson<BirthdayTemplate[]>(TEMPLATES_KEY, []);
  all.unshift(tpl);
  writeJson(TEMPLATES_KEY, all.slice(0, 30));
}

export async function listCustomTemplates(_ownerId: string): Promise<BirthdayTemplate[]> {
  return readJson<BirthdayTemplate[]>(TEMPLATES_KEY, []);
}

const LOCAL_PUBLISHED_PREFIX = 'wishora_published_local_';

export function getLocalPublishedEnvelope(slugOrId: string): PortablePayloadEnvelope | null {
  try {
    const direct =
      localStorage.getItem(`${LOCAL_PUBLISHED_PREFIX}${slugOrId}`) ||
      localStorage.getItem(`${LOCAL_PUBLISHED_PREFIX}${slugOrId.toLowerCase()}`);
    if (direct) {
      return JSON.parse(direct) as PortablePayloadEnvelope;
    }

    const projects = readAllProjectsRaw();
    const matched = projects.find(
      (p) =>
        p.status === 'published' &&
        p.visibility === 'public' &&
        (p.id === slugOrId || p.slug.toLowerCase() === slugOrId.toLowerCase())
    );
    if (!matched || matched.isPasswordProtected) {
      return null;
    }

    return {
      v: 1,
      slug: matched.slug,
      projectId: matched.id,
      title: matched.title,
      celebrantName: matched.celebrantName,
      isPasswordProtected: false,
      expiresAt: Number(matched.expiresAt) || 0,
      themeSummary: {
        bgColor: matched.themeConfig.bgColor,
        bgGradient: matched.themeConfig.bgGradient,
        surfaceColor: matched.themeConfig.surfaceColor,
        textColor: matched.themeConfig.textColor,
        buttonColor: matched.themeConfig.buttonColor,
        buttonTextColor: matched.themeConfig.buttonTextColor,
        accentColor: matched.themeConfig.accentColor,
        displayFont: matched.themeConfig.displayFont,
      },
      publicPayload: {
        title: matched.title,
        celebrantName: matched.celebrantName,
        celebrantAge: matched.celebrantAge,
        birthdayDate: matched.birthdayDate,
        themeConfig: matched.themeConfig,
        settings: matched.settings,
        sections: matched.sections.filter((s) => s.visible),
      },
    };
  } catch {
    return null;
  }
}

// --- Publishing & Server-Side / Portable Password Sealing ---
export async function publishProjectToLive(
  _user: StudioUser,
  project: BirthdayProject,
  mediaItems: MediaItem[],
  passwordPlaintext?: string
): Promise<{ slug: string; liveUrl: string; mode: 'server' | 'static'; strippedLargeMedia: boolean }> {
  const slug = slugify(project.slug || project.title);
  if (project.isPasswordProtected && (!passwordPlaintext || passwordPlaintext.length < 3)) {
    throw new Error('Please enter a password (at least 3 characters) before publishing a password-protected website.');
  }

  const publicPayload = {
    title: project.title,
    celebrantName: project.celebrantName,
    celebrantAge: project.celebrantAge,
    birthdayDate: project.birthdayDate,
    themeConfig: project.themeConfig,
    settings: project.settings,
    sections: project.sections.filter((s) => s.visible),
  };

  const themeSummary = {
    bgColor: project.themeConfig.bgColor,
    bgGradient: project.themeConfig.bgGradient,
    surfaceColor: project.themeConfig.surfaceColor,
    textColor: project.themeConfig.textColor,
    buttonColor: project.themeConfig.buttonColor,
    buttonTextColor: project.themeConfig.buttonTextColor,
    accentColor: project.themeConfig.accentColor,
    displayFont: project.themeConfig.displayFont,
  };

  let hasBackendApi = false;
  try {
    const healthCtrl = new AbortController();
    const healthTimer = window.setTimeout(() => healthCtrl.abort(), 2500);
    const healthRes = await fetch('/api/health', { signal: healthCtrl.signal });
    window.clearTimeout(healthTimer);
    if (healthRes.ok && healthRes.headers.get('content-type')?.includes('application/json')) {
      const hJson = (await healthRes.json().catch(() => null)) as { ok?: boolean } | null;
      hasBackendApi = Boolean(hJson?.ok);
    }
  } catch {
    hasBackendApi = false;
  }

  let serverAvailable = false;
  if (hasBackendApi) {
    try {
      const pubCtrl = new AbortController();
      const pubTimer = window.setTimeout(() => pubCtrl.abort(), 15000);
      const res = await fetch('/api/publish', {
        method: 'POST',
        signal: pubCtrl.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug,
          projectId: project.id,
          visibility: project.visibility,
          isPasswordProtected: project.isPasswordProtected,
          passwordHint: (project.passwordHint || '').slice(0, 200),
          expiresAt: Number(project.expiresAt) || 0,
          title: project.title.slice(0, 140),
          celebrantName: project.celebrantName.slice(0, 100),
          themeSummary,
          publicPayload,
          password: passwordPlaintext || '',
          mediaItems: mediaItems
            .filter((m) => m.dataUrl || m.externalUrl)
            .map((m) => ({
              id: m.id,
              mediaType: m.mediaType,
              mimeType: m.mimeType,
              dataUrl: m.dataUrl || '',
              externalUrl: (m.externalUrl || '').slice(0, 1000),
            })),
        }),
      });
      window.clearTimeout(pubTimer);

      const isJson = res.headers.get('content-type')?.includes('application/json');
      if (res.ok && isJson) {
        const json = (await res.json()) as { ok?: boolean; slug?: string };
        if (json.ok) {
          serverAvailable = true;
        }
      } else if (res.status === 400 && isJson) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Invalid publish settings.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Invalid')) {
        throw err;
      }
      serverAvailable = false;
    }
  }

  if (serverAvailable) {
    const liveUrl = `${window.location.origin}/birthday/${slug}`;
    project.slug = slug;
    project.status = 'published';
    project.publishedAt = Date.now();
    project.publishMode = 'server';
    project.publishedShareUrl = liveUrl;
    await saveProjectToCloud(project);

    return {
      slug,
      liveUrl,
      mode: 'server',
      strippedLargeMedia: false,
    };
  }

  // Static Hosting Fallback (Netlify / GitHub Pages / Vite preview without Express)
  if (project.visibility === 'private') {
    try {
      localStorage.removeItem(`${LOCAL_PUBLISHED_PREFIX}${slug}`);
    } catch {
      // ignore
    }
    const disabledUrl = `${window.location.origin}/birthday/${slug}`;
    project.slug = slug;
    project.status = 'published';
    project.publishedAt = Date.now();
    project.publishMode = 'static';
    project.publishedShareUrl = disabledUrl;
    await saveProjectToCloud(project);
    return {
      slug,
      liveUrl: disabledUrl,
      mode: 'static',
      strippedLargeMedia: false,
    };
  }

  const { token, strippedLargeMedia } = await buildPortableShareToken({
    slug,
    project,
    publicPayload,
    themeSummary,
    mediaItems,
    passwordPlaintext,
  });

  // Save local published copy as well for same-browser slug access
  try {
    localStorage.setItem(
      `${LOCAL_PUBLISHED_PREFIX}${slug}`,
      JSON.stringify({
        v: 1,
        slug,
        projectId: project.id,
        title: project.title,
        celebrantName: project.celebrantName,
        isPasswordProtected: project.isPasswordProtected,
        passwordHint: project.passwordHint || '',
        expiresAt: Number(project.expiresAt) || 0,
        themeSummary,
        publicPayload: project.isPasswordProtected ? undefined : publicPayload,
      })
    );
  } catch {
    // ignore storage quota
  }

  const liveUrl = `${window.location.origin}/birthday/${slug}#w=${token}`;
  project.slug = slug;
  project.status = 'published';
  project.publishedAt = Date.now();
  project.publishMode = 'static';
  project.publishedShareUrl = liveUrl;
  await saveProjectToCloud(project);

  return {
    slug,
    liveUrl,
    mode: 'static',
    strippedLargeMedia,
  };
}

export async function unpublishProject(project: BirthdayProject): Promise<void> {
  const slug = slugify(project.slug);
  try {
    await fetch('/api/unpublish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug }),
    });
  } catch {
    // ignore on static hosts
  }
  try {
    localStorage.removeItem(`${LOCAL_PUBLISHED_PREFIX}${slug}`);
  } catch {
    // ignore
  }
  project.status = 'draft';
  project.publishedShareUrl = '';
  await saveProjectToCloud(project);
}

export function exportProjectJson(project: BirthdayProject): void {
  const payload = JSON.stringify(
    {
      format: 'wishora-birthday-v1',
      exportedAt: new Date().toISOString(),
      project,
    },
    null,
    2
  );
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slugify(project.title)}.birthday.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function parseImportedProjectJson(rawJson: string, ownerId: string): BirthdayProject {
  const parsed = JSON.parse(rawJson) as { project?: BirthdayProject } & Partial<BirthdayProject>;
  const source = parsed.project || parsed;
  if (!source || !Array.isArray(source.sections) || !source.themeConfig) {
    throw new Error('Invalid project backup JSON file.');
  }
  const now = new Date().toISOString();
  const baseTitle = (source.title || 'Imported Birthday').slice(0, 130);
  return {
    ...deepClone(source as BirthdayProject),
    id: createId('proj'),
    ownerId: ownerId || DEFAULT_USER.uid,
    title: `${baseTitle}`,
    slug: `${slugify(baseTitle)}-${Date.now().toString(36).slice(-4)}`,
    status: 'draft',
    publishedAt: 0,
    createdAt: now,
    updatedAt: now,
  };
}
