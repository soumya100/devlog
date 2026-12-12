# Media optimization rollout

Production new uploads: browser compression where available, then server-controlled Cloudinary incoming transformation. Direct API clients receive the same provider policy. Animated GIF, WebP and APNG are optimized without deliberately flattening frames; unknown or >100-frame animations retain their original bytes to avoid Cloudinary synchronous truncation. Large/invalid images remain subject to validation and limits. Profile avatar and banner files are local until Save Profile; the server owns upload, persistence and cleanup.

## Verification after deploying the reviewed commit

From a trusted environment with the deployed backend's existing Cloudinary environment variables, in the server directory:

```sh
npm run media:smoke
```

This requires NODE_ENV=production. It creates a random disposable image, verifies anonymous delivery, deletes it, and verifies absence via authenticated Admin API. It consumes a small amount of the Cloudinary quota. No secret is printed. A failed cleanup prints only the disposable public ID.

## Existing assets: inventory first

```sh
npm run media:migrate -- --limit=20
```

Default mode is read-only inventory. Pass the returned nextCursor with --cursor=<value> to resume the next batch. Scope is canonical public image assets with the DevLog blog-platform/ + 36-hex ID, maximum 5 MB. No unrelated asset or unverified legacy ID is overwritten. Already tagged assets are skipped.

Before applying: export and verify independent backups of original bytes and metadata (including tags, context, versions and references); confirm no other application uses these assets; pause media writes; verify remaining transformation quota. Start with a small batch. The operator must explicitly acknowledge backups:

```sh
npm run media:migrate -- --apply --confirm-backup --limit=1
```

Apply measures the transformed candidate, checks original format, frame count and size improvement, rechecks the asset version, then overwrites the same public ID with the same format and requests cache invalidation. It verifies old and new delivery URLs. Existing cached data can take time to invalidate. If verification fails, the command stops; restore from backup and investigate before continuing. This is irreversible without a backup. Existing custom metadata, moderation/access settings, or nonstandard tags are skipped or cause the command to stop for manual review; don't run this against shared or unrelated assets.

The migration is deliberately not part of CI, startup, or the normal scheduler. A production run is not equivalent to passing mocked CI. The existing service's logs and authenticated provider access must be checked after deployment.
