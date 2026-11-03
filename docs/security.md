# Threat model

The application assumes a trusted device and browser profile, one trusted operator per instance, a trusted local proxy when used, and trusted writers for each shared board. Anyone who can reach a published peer port can attempt a connection.

| Property | Scope |
| --- | --- |
| Transport encryption | libp2p encrypts peer traffic and authenticates both endpoints. Local browser HTTP defaults to loopback. Use a TLS proxy for remote browser access. |
| At-rest encryption | SQLite, private keys and IndexedDB use ordinary local storage. Rely on operating-system disk encryption and filesystem permissions as needed. |
| Content encryption | Authorized replicas and local operators can read board content. There is no separate content-encryption layer. |
| Identity | Peer IDs are pseudonymous and account-free. |
| Metadata | Direct peers learn network addresses, peer IDs and, for shared boards, membership and activity. There is no network anonymity. |

A known address or compatible transport does not grant board access. The board owner signs grants for specific peer IDs. Each forwarded update preserves its origin signature. Signatures bind the originating Go instance and its authority, not mutable author fields inside a Yjs transaction. Every authorized writer can edit any task, submit malformed CRDT data or retain a copy indefinitely. Membership revocation is absent in v1. Deleting a task or hiding a local replica cannot erase information on a remote instance.

The local HTTP listener enforces exact Host and Origin checks and rejects cross-site API fetches when fetch metadata is available. REST management uses a random process-local session token and an explicit request header. WebSockets require a matching Origin and the session token in a subprotocol. The token changes on restart. Configured HTTP Basic credentials protect the shell and session issuance. The app supplies a restrictive content security policy, bundled runtime assets and sanitized Markdown. Do not log authorization headers, session tokens or WebSocket subprotocol values at a reverse proxy.

Request and frame sizes, rates, handler concurrency, deadlines and storage are bounded. A trusted writer can exhaust board quota or poison a document. Board data is stored unencrypted in SQLite and IndexedDB. On Unix-like systems new data directories and identity files are owner-only. On Windows use a private NTFS directory with appropriately restricted inherited ACLs. Protect browser profiles, backups and operating-system sessions.
