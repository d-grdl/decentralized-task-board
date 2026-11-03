# Direct synchronization protocol v1

## Identity, grants and signatures

Each Go instance holds an Ed25519 key in `identity.key`. Its libp2p peer ID embeds the public key. IDs use `<owner-peer-id>.<lowercase-random-uuid>`, binding ownership to the identifier. A grant has `board`, `member` and a base64 Ed25519 signature. The owner signs Go's compact JSON serialization of the string array `["dtb/grant/1", board, member]`. The owner holds a self-grant.

An invitation has `version: 1`, the recipient grant, the currently known roster and the owner's multiaddress. Import checks the target identity, owner signature, all roster signatures, board ID and owner ID in the address. The address is a dial hint. libp2p authenticates the connection. Membership is durable and monotonic in v1.

Each update contains the origin ID, a positive sequence number scoped to board and origin, base64 Yjs data and its base64 signature. The origin signs Go's compact JSON serialization of the ordered object with keys `Domain`, `Board`, `Origin`, `Sequence`, `Digest`. Domain is `dtb/update/1`. Digest is the SHA-256 of the raw data, serialized as a JSON array of 32 unsigned bytes. Intermediate replicas preserve the signature. The signature authenticates the record and its board context.

## Exchange

The libp2p host establishes an encrypted, mutually authenticated direct TCP connection. The stream protocol ID is `/decentralized-task-board/sync/1.0.0`. A frame is a 4-byte unsigned big-endian length followed by one JSON object. A receiver rejects lengths above 768 KiB before allocating a frame body.

1. The initiator sends `open` with its grant. The responder checks that the member matches the authenticated remote peer, verifies the owner's signature, and requires a usable local board replica before disclosing data.
2. The responder sends `hello` with its `roster` and `vector`. The vector maps each origin to its largest fully stored contiguous sequence prefix. The initiator verifies the responder's membership and returns its own hello. Both validate roster grants independently of the Yjs document.
3. The initiator sends up to one `updates` frame per origin, each containing up to four records above the remote prefix and at or below the local prefix. It ends its phase with `done`.
4. The responder sends its updates and `done`. The initiator sends `ack` after committing the received frames.

Each frame's batch is persisted in a transaction. A receiver verifies signatures, board membership and sequence bounds. Duplicate signed records are idempotent. A different payload at an existing origin sequence is rejected. A record above a gap can be durably stored but will not be forwarded until the gap closes. The next exchange resumes from the durable prefixes even if a stream failed before acknowledgement.

One stream handles one board. A stream has a 15-second deadline. Up to 16 inbound sync handlers run concurrently. Configured peers retry with jittered exponential backoff up to 30 seconds, and successful sessions repeat roughly once a second. SQLite serialization and bounded frame sizes provide backpressure. A new replica with a long history needs multiple rounds.

The protocol assumes trusted writers. A writer can sign different records at the same sequence or supply malformed Yjs bytes. A stored sequence collision is detected. Automatic resolution of origin forks and Byzantine agreement are outside v1.
