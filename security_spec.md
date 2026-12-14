# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Strict Owner Isolation on Studio Projects**: Every document in `/projects/{projectId}`, `/projects/{projectId}/versions/{versionId}`, and `/projects/{projectId}/media/{mediaId}` MUST have `ownerId == request.auth.uid`, and `email_verified == true`. Public visitors (`request.auth == null`) or other authenticated users CANNOT read, list, create, update, or delete any private project, draft, version, or media.
2. **PII Isolation**: `/users/{userId}` contains `email` and is readable/writable ONLY by `request.auth.uid == userId`.
3. **Immutable Ownership & Timestamps**: `ownerId`, `id`, and `createdAt` cannot be modified after creation. `createdAt == request.time` on create; `updatedAt == request.time` on update.
4. **Public vs Private Separation**: `/published/{slug}` contains NO owner email, NO studio drafts, and NO plaintext password. When `isPasswordProtected == true`, `publicPayload` is empty and the birthday content is sealed inside `sealedEnvelope` (AES-256-GCM encrypted server-side) and decrypted ONLY by `/api/public/birthday/:slug/unlock`.
5. **No Blanket List Scraping on Published Sites**: `allow list` on `/published` is restricted to `resource.data.ownerId == request.auth.uid`. Public visitors may only `get` a specific `/published/{slug}` when `isPublished == true` and `visibility == 'public'` (or via server-side endpoint).
6. **Parent Master Gate**: Subcollections (`/versions`, `/media`, `/published/{slug}/media`) verify parent document ownership via `get()`.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Unauthenticated Draft Read**: Anonymous client attempts `get /projects/proj_1` -> `PERMISSION_DENIED`.
2. **Cross-Owner Draft Read**: User B (`uid_b`) attempts `get /projects/proj_a` owned by User A (`uid_a`) -> `PERMISSION_DENIED`.
3. **Blanket Project List**: User B attempts `list /projects` without `where('ownerId', '==', uid_b)` -> `PERMISSION_DENIED`.
4. **Identity Spoofing on Create**: User B attempts `create /projects/proj_fake` with `ownerId: 'uid_a'` -> `PERMISSION_DENIED`.
5. **Ghost Field Shadow Update**: User A attempts `update /projects/proj_a` injecting `isAdmin: true` -> `PERMISSION_DENIED`.
6. **Timestamp Forgery**: User A attempts `create /projects/proj_a` with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
7. **ID Poisoning**: User A attempts `create /projects/../../bad$id` or 500-char ID -> `PERMISSION_DENIED`.
8. **Immutable Owner Mutation**: User A attempts `update /projects/proj_a` changing `ownerId` -> `PERMISSION_DENIED`.
9. **Public Scraping of Published Collection**: Anonymous visitor attempts `list /published` -> `PERMISSION_DENIED`.
10. **Reading Unpublished Site**: Anonymous visitor attempts `get /published/secret-slug` where `isPublished == false` -> `PERMISSION_DENIED`.
11. **Unverified Email Write**: User with `email_verified: false` attempts `create /projects/proj_1` -> `PERMISSION_DENIED`.
12. **Cross-Owner Publish Hijack**: User B attempts `create` or `update /published/existing-slug` belonging to User A -> `PERMISSION_DENIED`.
