# Architecture and collaborative document

| Layer | Source | Responsibility |
| --- | --- | --- |
| Workspace | `src/ui` | React controls, dnd-kit, Zustand for local preferences and TanStack Query for instance status |
| Document | `src/model` | Typed Yjs projection and granular edits |
| Browser persistence | `src/sync/persistence.ts` | y-indexeddb plus a separate IndexedDB outbox |
| Local transport | `src/sync/socket.ts`, `internal/local` | Browser WebSocket transport and guarded local REST management |
| Durable log | `internal/store` | SQLite migrations, grants, quotas, transactions and sequence prefixes |
| Identity and exchange | `internal/identity`, `internal/wire`, `internal/network` | Persistent Ed25519 identity, signed grants and records, direct authenticated libp2p exchange |

Each board uses a separate Yjs document. Go stores and forwards bytes and runs independently of the browser. SQLite has no task tables and the Go process needs no JavaScript runtime.

## Document schema v1

| Path | Type | Fields |
| --- | --- | --- |
| `meta` | Y.Map | Version, title, description and color |
| `columns` | Y.Map keyed by UUID | Nested maps with title, color, fractional rank, WIP limit and deletion flag |
| `tasks` | Y.Map keyed by UUID | Nested maps with title, description, priority, labels, due date, assignee, author, creation time, position, archived flag and deletion flag |
| Task `checklist` | Y.Map keyed by UUID | Nested maps with title, completion flag and deletion flag |
| Task `comments` and `activity` | Y.Maps keyed by UUID | Nested maps with author, time and text |

Task position is one `[column ID, fractional rank]` value so concurrent moves cannot mix a column from one move and a rank from another. Yjs resolves concurrent writes to the same field deterministically. Writes to different fields merge. UUIDs order equal fractional ranks, and inserting into a tied group places the new item after the group. Task and column deletion set independent flags that a move or edit does not clear. Archiving and moving can both take effect. Tasks from a deleted column appear in the first surviving column. With no remaining columns, orphan tasks are accessible from the board.

Checklist items, comments and activity entries use independent UUIDs. Display timestamps come from browser clocks and never decide synchronization progress or a CRDT conflict. Descriptions and titles are scalar fields. Yjs selects one concurrent value for each. WIP limits are visual. Participant aliases and the current profile are local preferences. Displayed author and assignment fields have no authority over network access.

## Architectural decisions

- An append-only signed log allows headless replication and forwarding. Replay time and storage requirements grow with history.
- The browser cursor is local to SQLite. Peer synchronization uses per-origin sequence prefixes, independent of when inserts arrive.
- Membership is stored separately and verified before peers exchange document bytes.
- Board content is cached in IndexedDB per browser origin and service identity. The service worker caches the app shell and built assets only.
- Markdown disables raw HTML, images and active links. Tasks and comments do not trigger requests to embedded URLs.

## Library references

[Yjs document updates](https://docs.yjs.dev/api/document-updates) · [y-indexeddb](https://docs.yjs.dev/ecosystem/database-provider/y-indexeddb) · [go-libp2p API](https://pkg.go.dev/github.com/libp2p/go-libp2p) · [SQLite Go driver](https://pkg.go.dev/modernc.org/sqlite) · [dnd-kit sortable](https://dndkit.com/legacy/presets/sortable/overview/)
