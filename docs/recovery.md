# Persistence, backup and recovery

## Durability

y-indexeddb preserves opened Yjs documents. An independent IndexedDB transaction queues each locally generated edit with strict durability. The queued updates are replayed into a reopened document and sent only after commit. Go acknowledges after committing to SQLite with WAL and synchronous FULL. Replaying after a missed acknowledgement is safe. Updates replayed from SQLite or the peer network do not re-enter the browser outbox.

An edit is visible immediately. Wait for **Browser ready** before closing. Crashes before commit, browser eviction, disk exhaustion and clearing site data can lose browser-only edits. On a persistence error keep the tab open and retry or export a copy. A first successful visit on HTTPS or loopback is required to install the service worker. Existing board editing works offline. Board creation, membership, peer management and removal require the local service.

## Export formats

- **Readable JSON** contains the normalized board projection for inspection and scripted migration.
- **Portable copy** contains the Yjs state and opens as a new private board. It preserves tasks, columns, comments and activity. It takes a new board ID and does not inherit membership. Snapshots are limited to 128 KiB.
- **Stopped-instance backup** keeps the existing identity, grants, configured peers and complete signed history. It includes the private key. It excludes unacknowledged browser writes and browser-only preferences.

## Back up and restore

1. Reconnect editing browsers, let the local queue drain, and stop the Go service cleanly.
2. Copy the whole configured `DTB_DATA` directory to protected storage while the service is stopped, including `identity.key`, `boards.sqlite` and any SQLite sidecars. For a container, back up its separate mounted volume.
3. Restore the complete directory to a private path. Set `DTB_DATA` to that path and start one process with that identity. Update peers' configured address if it changed. Preserve the original browser origin and profile if it has offline edits.
4. When using an older shared-instance backup, recover every previously signed update from current peers before authoring a new record. Reusing a sequence with a different payload produces a conflict. If completeness is uncertain, use a fresh identity with a fresh invitation, or recover the content into a new board from a portable copy. Keep cloned keys from running concurrently.

A browser can recover from an intact service log after losing its site data. If browser-only edits must survive an instance backup, preserve the browser profile separately.

## Log growth

Limits are 100 board IDs per service including locally removed boards, 32 members per board, 32 configured peer addresses, 20,000 records per board, 128 MiB of update payload per board and 128 KiB per individual update. At quota the service rejects new durable writes instead of dropping history. Browser writes stay queued when rejected. Independently accepted edits can collectively exceed a replica's quota and block convergence. Use a fresh board with sufficient capacity in that case.

Safe future compaction could store a verified Yjs checkpoint, the per-origin prefixes it covers and a verifiable history commitment. Returning and new replicas would need to fetch, verify and merge the checkpoint with their outstanding edits before removal of any covered history. Current releases keep the original signed records. Leave the log intact when recovering or backing up a replica.
