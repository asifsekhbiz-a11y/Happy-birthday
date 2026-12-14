import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import {
  BirthdayProject,
  BirthdayTemplate,
  MediaItem,
  ProjectVersion,
  ThemeConfig,
} from '../types/studio';
import { createId, deepClone, slugify } from '../utils/sanitize';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  deleteMediaFromIndexedDb,
  getProjectMediaFromIndexedDb,
  saveMediaToIndexedDb,
} from './mediaStorage';

function normalizeProjectFields(project: BirthdayProject, ownerId: string) {
  return {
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
    themeConfig: project.themeConfig,
    settings: project.settings,
    sections: (project.sections || []).slice(0, 50),
    publishedAt: Number(project.publishedAt) || 0,
    ownerId,
  };
}

export async function ensureUserProfile(user: User): Promise<void> {
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: (user.email || 'studio@atelierlumi.app').slice(0, 200),
        displayName: (user.displayName || 'Studio Creator').slice(0, 100),
        photoURL: (user.photoURL || '').slice(0, 500),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: (user.displayName || 'Studio Creator').slice(0, 100),
        email: (user.email || 'studio@atelierlumi.app').slice(0, 200),
        photoURL: (user.photoURL || '').slice(0, 500),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function listOwnerProjects(ownerId: string): Promise<BirthdayProject[]> {
  try {
    const q = query(
      collection(db, 'projects'),
      where('ownerId', '==', ownerId),
      limit(50)
    );
    const snap = await getDocs(q);
    const projects = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...data,
        id: d.id,
        createdAt:
          typeof (data.createdAt as { toDate?: () => Date })?.toDate === 'function'
            ? (data.createdAt as { toDate: () => Date }).toDate().toISOString()
            : String(data.createdAt || new Date().toISOString()),
        updatedAt:
          typeof (data.updatedAt as { toDate?: () => Date })?.toDate === 'function'
            ? (data.updatedAt as { toDate: () => Date }).toDate().toISOString()
            : String(data.updatedAt || new Date().toISOString()),
      } as BirthdayProject;
    });
    projects.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    saveLocalBackup(ownerId, projects);
    return projects;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'projects');
  }
}

export async function createProjectInCloud(project: BirthdayProject): Promise<void> {
  const path = `projects/${project.id}`;
  try {
    const clean = normalizeProjectFields(project, project.ownerId);
    await setDoc(doc(db, 'projects', project.id), {
      id: project.id,
      ...clean,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveProjectToCloud(project: BirthdayProject): Promise<void> {
  const path = `projects/${project.id}`;
  try {
    const clean = normalizeProjectFields(project, project.ownerId);
    await updateDoc(doc(db, 'projects', project.id), {
      title: clean.title,
      slug: clean.slug,
      celebrantName: clean.celebrantName,
      celebrantAge: clean.celebrantAge,
      birthdayDate: clean.birthdayDate,
      category: clean.category,
      status: clean.status,
      visibility: clean.visibility,
      isPasswordProtected: clean.isPasswordProtected,
      passwordHint: clean.passwordHint,
      expiresAt: clean.expiresAt,
      themeConfig: clean.themeConfig,
      settings: clean.settings,
      sections: clean.sections,
      publishedAt: clean.publishedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteProjectFromCloud(project: BirthdayProject): Promise<void> {
  const path = `projects/${project.id}`;
  try {
    await deleteDoc(doc(db, 'projects', project.id));
    if (project.slug) {
      try {
        await deleteDoc(doc(db, 'published', project.slug));
      } catch {
        // published doc might not exist yet
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Version History ---
export async function createProjectVersion(project: BirthdayProject, label: string): Promise<ProjectVersion> {
  const versionId = createId('ver');
  const path = `projects/${project.id}/versions/${versionId}`;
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

  try {
    await setDoc(doc(db, 'projects', project.id, 'versions', versionId), {
      id: versionId,
      ownerId: project.ownerId,
      projectId: project.id,
      label: label.slice(0, 120),
      snapshot,
      createdAt: serverTimestamp(),
    });
    return {
      id: versionId,
      ownerId: project.ownerId,
      projectId: project.id,
      label: label.slice(0, 120),
      snapshot,
      createdAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listProjectVersions(projectId: string, ownerId: string): Promise<ProjectVersion[]> {
  const path = `projects/${projectId}/versions`;
  try {
    const q = query(
      collection(db, 'projects', projectId, 'versions'),
      where('ownerId', '==', ownerId),
      limit(25)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ...data,
        id: d.id,
        createdAt:
          typeof (data.createdAt as { toDate?: () => Date })?.toDate === 'function'
            ? (data.createdAt as { toDate: () => Date }).toDate().toISOString()
            : String(data.createdAt || new Date().toISOString()),
      } as ProjectVersion;
    });
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// --- Media Manager Cloud + IndexedDB Sync ---
export async function saveProjectMedia(item: MediaItem): Promise<void> {
  await saveMediaToIndexedDb(item);
  // Sync items <= 850KB directly to Firestore media subcollection for live share links
  const cloudDataUrl = item.dataUrl && item.dataUrl.length <= 850_000 ? item.dataUrl : '';
  const path = `projects/${item.projectId}/media/${item.id}`;
  try {
    await setDoc(doc(db, 'projects', item.projectId, 'media', item.id), {
      id: item.id,
      ownerId: item.ownerId,
      projectId: item.projectId,
      name: item.name.slice(0, 160),
      mediaType: item.mediaType,
      mimeType: item.mimeType.slice(0, 80),
      sizeBytes: item.sizeBytes,
      dataUrl: cloudDataUrl,
      externalUrl: (item.externalUrl || '').slice(0, 1000),
      filters: item.filters,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listProjectMedia(projectId: string, ownerId: string): Promise<MediaItem[]> {
  const localMedia = await getProjectMediaFromIndexedDb(projectId);
  const path = `projects/${projectId}/media`;
  try {
    const q = query(
      collection(db, 'projects', projectId, 'media'),
      where('ownerId', '==', ownerId),
      limit(40)
    );
    const snap = await getDocs(q);
    const map = new Map<string, MediaItem>();
    for (const m of localMedia) {
      map.set(m.id, m);
    }
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      const existingLocal = map.get(d.id);
      const item: MediaItem = {
        id: d.id,
        ownerId: String(data.ownerId || ownerId),
        projectId,
        name: String(data.name || 'Media'),
        mediaType: (data.mediaType as MediaItem['mediaType']) || 'image',
        mimeType: String(data.mimeType || 'image/jpeg'),
        sizeBytes: Number(data.sizeBytes || 0),
        dataUrl: String(data.dataUrl || existingLocal?.dataUrl || ''),
        externalUrl: String(data.externalUrl || ''),
        filters: (data.filters as MediaItem['filters']) || {
          brightness: 100,
          contrast: 100,
          saturate: 100,
          preset: 'none',
        },
        createdAt:
          typeof (data.createdAt as { toDate?: () => Date })?.toDate === 'function'
            ? (data.createdAt as { toDate: () => Date }).toDate().toISOString()
            : new Date().toISOString(),
      };
      map.set(d.id, item);
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function deleteProjectMedia(projectId: string, mediaId: string): Promise<void> {
  await deleteMediaFromIndexedDb(mediaId);
  const path = `projects/${projectId}/media/${mediaId}`;
  try {
    await deleteDoc(doc(db, 'projects', projectId, 'media', mediaId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Custom Saved Templates ---
export async function saveCustomTemplate(
  ownerId: string,
  name: string,
  project: BirthdayProject
): Promise<void> {
  const id = createId('ctpl');
  const path = `users/${ownerId}/custom_templates/${id}`;
  try {
    await setDoc(doc(db, 'users', ownerId, 'custom_templates', id), {
      id,
      ownerId,
      name: name.slice(0, 120),
      category: project.category.slice(0, 60),
      templateData: {
        themeConfig: project.themeConfig,
        settings: project.settings,
        sections: project.sections,
      },
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listCustomTemplates(ownerId: string): Promise<BirthdayTemplate[]> {
  const path = `users/${ownerId}/custom_templates`;
  try {
    const q = query(
      collection(db, 'users', ownerId, 'custom_templates'),
      where('ownerId', '==', ownerId),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const td = (data.templateData || {}) as {
        themeConfig: ThemeConfig;
        settings: BirthdayProject['settings'];
        sections: BirthdayProject['sections'];
      };
      return {
        id: d.id,
        name: String(data.name || 'Custom Template'),
        category: String(data.category || 'Custom'),
        description: 'Saved from your Studio project.',
        accentPreview: td.themeConfig?.buttonColor || '#D4AF37',
        themeConfig: td.themeConfig,
        settings: td.settings,
        sections: td.sections || [],
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

// --- Publishing & Server-Side Password Sealing ---
export async function publishProjectToLive(
  user: User,
  project: BirthdayProject,
  mediaItems: MediaItem[],
  passwordPlaintext?: string
): Promise<{ slug: string; liveUrl: string }> {
  const slug = slugify(project.slug || project.title);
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

  let sealedEnvelope = '';
  let sealedMediaMap: Record<string, string> = {};
  let storedPublicPayload: Record<string, unknown> = publicPayload;

  if (project.isPasswordProtected) {
    if (!passwordPlaintext || passwordPlaintext.length < 3) {
      throw new Error('Please enter a password (at least 3 characters) before publishing a password-protected website.');
    }
    const idToken = await user.getIdToken();
    const res = await fetch('/api/protected/seal', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        slug,
        password: passwordPlaintext,
        payload: publicPayload,
        mediaItems: mediaItems
          .filter((m) => m.dataUrl && m.dataUrl.length <= 850_000)
          .map((m) => ({ id: m.id, dataUrl: m.dataUrl })),
      }),
    });
    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errJson.error || 'Failed to seal protected website.');
    }
    const sealed = (await res.json()) as {
      sealedEnvelope: string;
      sealedMediaMap: Record<string, string>;
    };
    sealedEnvelope = sealed.sealedEnvelope;
    sealedMediaMap = sealed.sealedMediaMap || {};
    storedPublicPayload = {}; // Empty in Firestore when password-protected!
  }

  const pubRef = doc(db, 'published', slug);
  try {
    const existingSnap = await getDoc(pubRef);
    const commonFields = {
      isPublished: true,
      visibility: project.visibility,
      isPasswordProtected: project.isPasswordProtected,
      passwordHint: (project.passwordHint || '').slice(0, 200),
      expiresAt: Number(project.expiresAt) || 0,
      title: project.title.slice(0, 140),
      celebrantName: project.celebrantName.slice(0, 100),
      themeSummary,
      publicPayload: storedPublicPayload,
      sealedEnvelope,
      updatedAt: serverTimestamp(),
    };

    if (!existingSnap.exists()) {
      await setDoc(pubRef, {
        slug,
        projectId: project.id,
        ownerId: user.uid,
        ...commonFields,
        publishedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(pubRef, commonFields);
    }

    // Sync referenced media to /published/{slug}/media/{mediaId}
    for (const item of mediaItems) {
      if (!item.dataUrl && !item.externalUrl) continue;
      if (item.dataUrl && item.dataUrl.length > 850_000) continue;
      const pubMediaRef = doc(db, 'published', slug, 'media', item.id);
      const existingMedia = await getDoc(pubMediaRef);
      const mediaPayload = project.isPasswordProtected
        ? {
            dataUrl: '',
            sealedMedia: sealedMediaMap[item.id] || '',
            externalUrl: (item.externalUrl || '').slice(0, 1000),
          }
        : {
            dataUrl: item.dataUrl || '',
            sealedMedia: '',
            externalUrl: (item.externalUrl || '').slice(0, 1000),
          };
      if (!existingMedia.exists()) {
        await setDoc(pubMediaRef, {
          id: item.id,
          ownerId: user.uid,
          slug,
          mediaType: item.mediaType,
          mimeType: item.mimeType,
          ...mediaPayload,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(pubMediaRef, mediaPayload);
      }
    }

    project.slug = slug;
    project.status = 'published';
    project.publishedAt = Date.now();
    await saveProjectToCloud(project);

    return {
      slug,
      liveUrl: `${window.location.origin}/birthday/${slug}`,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `published/${slug}`);
  }
}

export async function unpublishProject(project: BirthdayProject): Promise<void> {
  const slug = slugify(project.slug);
  try {
    const pubRef = doc(db, 'published', slug);
    const snap = await getDoc(pubRef);
    if (snap.exists()) {
      await updateDoc(pubRef, {
        isPublished: false,
        updatedAt: serverTimestamp(),
      });
    }
    project.status = 'draft';
    await saveProjectToCloud(project);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `published/${slug}`);
  }
}

// --- Local Backup, Export & Import ---
export function saveLocalBackup(ownerId: string, projects: BirthdayProject[]): void {
  try {
    const compact = projects.map((p) => ({
      ...p,
      sections: p.sections.map((s) => ({
        ...s,
        // Keep base64 short if needed or keep full structure for local restore
      })),
    }));
    localStorage.setItem(`atelier_lumi_backup_${ownerId}`, JSON.stringify(compact));
  } catch {
    // ignore quota errors in localStorage
  }
}

export function exportProjectJson(project: BirthdayProject): void {
  const payload = JSON.stringify({
    format: 'atelier-lumi-birthday-v1',
    exportedAt: new Date().toISOString(),
    project,
  }, null, 2);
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
    ownerId,
    title: `${baseTitle}`,
    slug: `${slugify(baseTitle)}-${Date.now().toString(36).slice(-4)}`,
    status: 'draft',
    publishedAt: 0,
    createdAt: now,
    updatedAt: now,
  };
}
