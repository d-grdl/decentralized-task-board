# Deployment and networking

## Independent hosts

Build or copy the embedded binary for each host. Set a distinct data directory for each instance. Use a filesystem with reliable SQLite locking and hard links, such as a local NTFS, Linux or macOS filesystem.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DTB_DATA` | `decentralized-task-board` under the OS user configuration directory | Identity and SQLite directory |
| `DTB_HTTP` | `127.0.0.1:7630` | HTTP listener |
| `DTB_ORIGIN` | `http://` plus the listener address | Exact browser origin, without a trailing slash |
| `DTB_P2P` | `/ip4/0.0.0.0/tcp/7631` | libp2p listener |
| `DTB_ADMIN_PASSWORD` | unset | Optional HTTP Basic password for user `admin`. Required on non-loopback HTTP listeners, with at least 16 characters. |
| `DTB_WEB_DIR` | embedded build | Optional development asset directory |

Open the peer TCP port in the firewall for inbound participation. If forwarding a NAT port, advertise the external address and mapped port. Use `/dns4/peer.example.net/tcp/7631/p2p/<peer-id>` to address a reachable hostname. Two restrictive NAT endpoints may use a third reachable, authorized replica to store and forward board updates. There is no packet relay.

## Local multi-instance demonstration

Build once, then run the same executable from three terminals. Leave `DTB_ORIGIN` unset so each process derives it from its listener.

| Replica | DTB_DATA | DTB_HTTP | DTB_P2P |
| --- | --- | --- | --- |
| A | `./data/a` | `127.0.0.1:7630` | `/ip4/127.0.0.1/tcp/7631` |
| B | `./data/b` | `127.0.0.1:7640` | `/ip4/127.0.0.1/tcp/7641` |
| C | `./data/c` | `127.0.0.1:7650` | `/ip4/127.0.0.1/tcp/7651` |

PowerShell example for B:

```powershell
$env:DTB_DATA = './data/b'
$env:DTB_HTTP = '127.0.0.1:7640'
$env:DTB_P2P = '/ip4/127.0.0.1/tcp/7641'
.\taskboard.exe
```

POSIX equivalent:

```sh
DTB_DATA=./data/b DTB_HTTP=127.0.0.1:7640 DTB_P2P=/ip4/127.0.0.1/tcp/7641 ./taskboard
```

Open the three HTTP origins. Follow the sharing steps in the README with your `/ip4/127.0.0.1/tcp/…/p2p/…` addresses in place of Docker DNS names.

## Remote browsers

For private access, forward the loopback HTTP port through SSH. For browser access over the network, use HTTPS on a dedicated hostname and an authenticating reverse proxy. Forward WebSocket upgrades for `/api/socket` and preserve the original Host and Origin headers. Set `DTB_ORIGIN` to the external HTTPS origin. Keep the upstream management listener on loopback or otherwise inaccessible to clients. The browser profile is dedicated to one instance operator.

Example Caddy configuration for an existing HTTPS hostname and certificate:

```caddyfile
board.example.net {
    tls /etc/caddy/tls/board.pem /etc/caddy/tls/board-key.pem
    basic_auth {
        admin <password-hash-generated-by-caddy-hash-password>
    }
    reverse_proxy 127.0.0.1:7630
}
```

Set `DTB_ORIGIN=https://board.example.net` and leave the Go HTTP listener on loopback. The Docker demonstration instead uses app-level HTTP Basic credentials and publishes HTTP ports to the host's loopback only.

`GET /healthz` checks service readiness and contains no board data. Pass the configured Host header when probing via an internal address.
