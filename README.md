# Decentralized Task Board

A self-hosted Kanban workspace. Each participant runs a Go instance with its own peer identity, database and browser interface. Boards start private. Owners can invite individual peers to maintain independent, writable replicas over direct encrypted libp2p connections.

![Shared Kanban board in Chromium](docs/workspace.png)

- Organize work with columns, priorities, labels, due dates, assignees, checklists, Markdown and activity history.
- Move tasks and columns with pointer or keyboard controls. Search, filter, archive and export your work.
- Keep editing previously opened boards if the network or local service goes offline. The Go service can synchronize with authorized peers while the browser is closed.
- Run without registered accounts, a central service, telemetry or third-party runtime assets.

## Run locally

Install Go 1.27.4 or newer and Node.js 24 LTS. From this repository, run:

```sh
npm ci
npm run build
go build -trimpath -o taskboard ./cmd/taskboard
./taskboard
```

On Windows, use `npm.cmd` if PowerShell blocks npm's script shim. Run `go build -trimpath -o taskboard.exe ./cmd/taskboard` and then `.\taskboard.exe`. Open **http://127.0.0.1:7630**. The compiled frontend is embedded in the binary. The production server needs no Node.js runtime.

For live development, start the Go service with `DTB_ORIGIN=http://127.0.0.1:5173` and leave its listener on port 7630. In a second terminal run `npm run dev` and open http://127.0.0.1:5173. Set the environment variable with `$env:DTB_ORIGIN = 'http://127.0.0.1:5173'` in PowerShell or `export DTB_ORIGIN=http://127.0.0.1:5173` in a POSIX shell. Vite development mode does not register the service worker.

## Share a board

1. Ask the other participant for their peer ID from **Peers**. If you plan to dial them, also ask for a reachable multiaddress.
2. Create a board, open **Share**, enter the recipient's peer ID and supply one of **your** reachable multiaddresses. Send the full invitation JSON to the intended recipient.
3. The recipient opens **Import invitation** and pastes the JSON. Their Go service dials the owner and retries if it is unavailable.
4. To sync between two invited participants while the owner is offline, add one member's reachable address on the other's instance using **Peers**. Both need valid owner-signed grants.

A reachable address looks like `/ip4/192.168.1.20/tcp/7631/p2p/<peer-id>`. On a single machine, give each process distinct ports and a separate data directory. Across a LAN or different hosts, use a reachable address and open the peer TCP port. For inbound connections to a peer behind NAT, configure port forwarding. This release uses direct TCP and supplies no automatic discovery, relay or general NAT traversal. [Deployment, settings and remote browser access](docs/deployment.md)

## Three-instance demonstration

Copy `.env.example` to the ignored `.env` and assign three distinct random passwords. Run `node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))"` once per password.

```sh
docker compose up --build -d
docker compose ps
```

Open A at http://127.0.0.1:7630, B at http://127.0.0.1:7640 and C at http://127.0.0.1:7650. Sign in as `admin` with the respective passwords. Each service has a separate Go process, identity, database, volume and browser origin.

- Create a board in A. In its sharing dialog use `/dns4/a/tcp/7631/p2p/<A-peer-id>` as A's reachable address. Invite B and import the invitation in B.
- Repeat for C after B joins. From C, add B's address `/dns4/b/tcp/7631/p2p/<B-peer-id>` in **Peers**.
- Run `docker compose stop a`. Make edits on B and C and confirm they appear on both. Run `docker compose start a` and confirm A receives them.
- `docker compose down` stops the demonstration and keeps the named volumes.

The same workflow runs without containers. [Three native instances](docs/deployment.md#local-multi-instance-demonstration)

For keyboard movement, focus the task or column handle. Press Space or Enter to grab, the arrow keys to pick a destination, and Space or Enter to drop. Press Escape to cancel.

## Offline editing and recovery

Open each board once before taking the browser offline. The service worker caches the production shell, while IndexedDB keeps the Yjs document and queues edits. Wait for **Browser ready** before closing after an edit. The local service acknowledges updates after SQLite commit and forwards the durable log independently of the browser.

**Board settings** exports readable JSON or a portable Yjs copy that opens as a new private board. A stopped-instance backup preserves original board IDs, signed history, membership and the peer identity. It contains the private key and requires protected storage. [Persistence and recovery](docs/recovery.md)

## Architecture

```mermaid
flowchart LR
    UA["React + Yjs A"] <-->|"local WebSocket"| GA["Go A"]
    UA <--> IA["IndexedDB A"]
    GA <--> SA["SQLite A"]
    GA <-->|"authenticated libp2p"| GB["Go B"]
    GB <--> SB["SQLite B"]
    GB <-->|"authenticated libp2p"| GC["Go C"]
    GC <--> SC["SQLite C"]
```

Each Go service signs its local updates, verifies original provenance and stores opaque Yjs bytes. It exchanges missing sequence ranges with authorized peers and forwards the original signed records. Browsers independently merge these updates with Yjs. SQLite maintains replica metadata, authorization and the durable log. [Architecture and document schema](docs/architecture.md) · [Synchronization protocol](docs/protocol.md) · [Threat model](docs/security.md)

## Verify

```sh
go vet ./cmd/... ./internal/... ./web
go test ./cmd/... ./internal/... ./web
go test -race ./internal/...
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
```

Build the Go binary after the frontend build, under the name `taskboard` on Linux/macOS or `taskboard.exe` on Windows. Then run `npm run test:e2e`. Playwright starts real loopback instances with separate temporary directories and ports. Set `DTB_TEST_BINARY` to test a binary at a different path. Use `npx playwright install --with-deps chromium` when Linux CI also needs browser system dependencies.

## Limits

Grants are permanent in protocol v1. Each member is a trusted writer for an entire board and can retain its data indefinitely. Removing a board locally hides it and stops synchronization for that replica while retaining the stored history. The update log has a quota and new replicas replay signed updates. The initial workspace has no task virtualization. Direct peers can learn each other's network addresses. The service depends on the operating system and browser for disk and profile protection. [Storage limits](docs/recovery.md#log-growth) · [Security properties](docs/security.md)

Released under the [MIT License](LICENSE).
