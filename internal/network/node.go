package network

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"net"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/decentralized-task-board/decentralized-task-board/internal/store"
	"github.com/decentralized-task-board/decentralized-task-board/internal/wire"
	"github.com/libp2p/go-libp2p"
	"github.com/libp2p/go-libp2p/core/crypto"
	"github.com/libp2p/go-libp2p/core/host"
	p2p "github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/libp2p/go-libp2p/p2p/transport/tcp"
	ma "github.com/multiformats/go-multiaddr"
)

const protocolID = "/decentralized-task-board/sync/1.0.0"
const streamTimeout = 15 * time.Second

type Status struct {
	store.Peer
	Connected bool       `json:"connected"`
	LastSync  *time.Time `json:"lastSync,omitempty"`
	Error     string     `json:"error,omitempty"`
}

type Node struct {
	host     host.Host
	store    *store.Store
	key      crypto.PrivKey
	log      *slog.Logger
	ctx      context.Context
	cancel   context.CancelFunc
	done     chan struct{}
	slots    chan struct{}
	mu       sync.Mutex
	statuses map[string]Status
	inbound  sync.WaitGroup
}

func New(ctx context.Context, s *store.Store, key crypto.PrivKey, listen string, logger *slog.Logger) (*Node, error) {
	h, err := libp2p.New(libp2p.Identity(key), libp2p.ListenAddrStrings(listen), libp2p.DisableRelay(),
		libp2p.NoTransports, libp2p.Transport(tcp.NewTCPTransport), libp2p.DisableMetrics())
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(ctx)
	n := &Node{host: h, store: s, key: key, log: logger, ctx: ctx, cancel: cancel, done: make(chan struct{}), slots: make(chan struct{}, 16), statuses: map[string]Status{}}
	h.SetStreamHandler(protocolID, n.incoming)
	go n.manage()
	return n, nil
}

func (n *Node) Close() error {
	n.cancel()
	err := n.host.Close()
	<-n.done
	// The lock pairs with incoming's guarded registration.
	n.mu.Lock()
	n.mu.Unlock()
	n.inbound.Wait()
	return err
}

func (n *Node) ID() string { return n.host.ID().String() }

func (n *Node) Addresses() []string {
	addresses := []string{}
	for _, addr := range n.host.Addrs() {
		addresses = append(addresses, addr.String()+"/p2p/"+n.ID())
	}
	slices.Sort(addresses)
	return addresses
}

func Address(value string) (*peer.AddrInfo, error) {
	if len(value) > 300 {
		return nil, errors.New("address too long")
	}
	addr, err := ma.NewMultiaddr(strings.TrimSpace(value))
	if err != nil {
		return nil, errors.New("invalid peer multiaddress")
	}
	components := addr.Protocols()
	if len(components) != 3 || components[1].Code != ma.P_TCP || components[2].Code != ma.P_P2P {
		return nil, errors.New("expected a direct host/TCP/p2p multiaddress")
	}
	switch components[0].Code {
	case ma.P_IP4, ma.P_IP6, ma.P_DNS, ma.P_DNS4, ma.P_DNS6:
	default:
		return nil, errors.New("unsupported host protocol")
	}
	if port, _ := addr.ValueForProtocol(ma.P_TCP); port == "0" {
		return nil, errors.New("peer port must be nonzero")
	}
	for _, code := range []int{ma.P_IP4, ma.P_IP6} {
		if value, err := addr.ValueForProtocol(code); err == nil && net.ParseIP(value).IsUnspecified() {
			return nil, errors.New("peer address must be reachable")
		}
	}
	info, err := peer.AddrInfoFromP2pAddr(addr)
	if err != nil {
		return nil, err
	}
	if _, err = wire.ParsePeer(info.ID.String()); err != nil {
		return nil, err
	}
	return info, nil
}

func (n *Node) Create(ctx context.Context, board string) error {
	owner, err := wire.Owner(board)
	if err != nil || owner != n.host.ID() {
		return store.ErrAccess
	}
	grant, err := wire.SignGrant(n.key, board, n.ID())
	if err != nil {
		return err
	}
	return n.store.Register(ctx, board, []wire.Grant{grant}, nil, true)
}

func (n *Node) Invite(ctx context.Context, board, member, address string) (wire.Invitation, error) {
	owner, err := wire.Owner(board)
	if err != nil || owner != n.host.ID() || member == n.ID() {
		return wire.Invitation{}, store.ErrAccess
	}
	info, err := Address(address)
	if err != nil || info.ID != owner {
		return wire.Invitation{}, errors.New("use a reachable address with this instance's peer ID")
	}
	grant, err := wire.SignGrant(n.key, board, member)
	if err != nil {
		return wire.Invitation{}, err
	}
	if err = n.store.Register(ctx, board, []wire.Grant{grant}, nil, false); err != nil {
		return wire.Invitation{}, err
	}
	roster, _, err := n.store.Roster(ctx, board)
	return wire.Invitation{Version: 1, Grant: grant, Roster: roster, Address: address}, err
}

func (n *Node) Import(ctx context.Context, invite wire.Invitation) (string, error) {
	g := invite.Grant
	if invite.Version != 1 || g.Member != n.ID() || len(invite.Roster) > wire.MaxMembers {
		return "", store.ErrAccess
	}
	if err := g.Verify(); err != nil {
		return "", err
	}
	owner, err := wire.Owner(g.Board)
	if err != nil {
		return "", err
	}
	address, err := Address(invite.Address)
	if err != nil || address.ID != owner {
		return "", errors.New("invitation address does not match the owner")
	}
	// Include the locally addressed proof even if absent from the roster.
	grants := []wire.Grant{g}
	for _, other := range invite.Roster {
		if other.Board != g.Board {
			return "", store.ErrAccess
		}
		if err := other.Verify(); err != nil {
			return "", err
		}
		if other.Member != g.Member {
			grants = append(grants, other)
		}
	}
	if err = n.store.Register(ctx, g.Board, grants, &store.Peer{ID: owner.String(), Address: invite.Address}, true); err != nil {
		return "", err
	}
	return g.Board, nil
}

func (n *Node) Push(ctx context.Context, board string, data []byte) error {
	return n.store.AppendLocal(ctx, board, n.ID(), data, n.key)
}

func (n *Node) Status(ctx context.Context) ([]Status, error) {
	peers, err := n.store.Peers(ctx)
	if err != nil {
		return nil, err
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	result := make([]Status, 0, len(peers)+len(n.statuses))
	configured := map[string]bool{}
	for _, p := range peers {
		configured[p.ID] = true
		current := n.statuses[p.ID]
		current.Peer = p
		id, _ := wire.ParsePeer(p.ID)
		current.Connected = n.host.Network().Connectedness(id) == p2p.Connected
		result = append(result, current)
	}
	for id, current := range n.statuses {
		if configured[id] {
			continue
		}
		remote, _ := wire.ParsePeer(id)
		current.ID = id
		current.Connected = n.host.Network().Connectedness(remote) == p2p.Connected
		result = append(result, current)
	}
	return result, nil
}

func (n *Node) report(id string, err error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	status, known := n.statuses[id]
	if !known && len(n.statuses) >= 2*store.MaxPeers {
		return
	}
	if err != nil {
		if status.Error != err.Error() {
			n.log.Debug("peer sync failed", "peer", id, "error", err)
		}
		status.Error = err.Error()
	} else {
		now := time.Now()
		status.LastSync = &now
		status.Error = ""
	}
	n.statuses[id] = status
}

func (n *Node) manage() {
	defer close(n.done)
	type job struct {
		address string
		cancel  context.CancelFunc
	}
	jobs := map[string]job{}
	var done sync.WaitGroup
	defer done.Wait()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		peers, err := n.store.Peers(n.ctx)
		if err == nil {
			current := map[string]bool{}
			for _, p := range peers {
				current[p.ID] = true
				if prior, ok := jobs[p.ID]; ok {
					if prior.address == p.Address {
						continue
					}
					prior.cancel()
				}
				ctx, cancel := context.WithCancel(n.ctx)
				jobs[p.ID] = job{p.Address, cancel}
				done.Go(func() { n.dial(ctx, p) })
			}
			for id, j := range jobs {
				if !current[id] {
					j.cancel()
					delete(jobs, id)
				}
			}
		} else if n.ctx.Err() == nil {
			n.log.Warn("read configured peers", "error", err)
		}
		select {
		case <-n.ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (n *Node) dial(ctx context.Context, p store.Peer) {
	delay := time.Second
	for ctx.Err() == nil {
		err := n.syncPeer(ctx, p)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			n.report(p.ID, err)
		} else {
			delay = time.Second
		}
		timer := time.NewTimer(delay + time.Duration(rand.IntN(400))*time.Millisecond)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
		if err != nil {
			delay = min(delay*2, 30*time.Second)
		}
	}
}

func (n *Node) syncPeer(ctx context.Context, p store.Peer) error {
	info, err := Address(p.Address)
	if err != nil || info.ID.String() != p.ID {
		return errors.New("invalid configured address")
	}
	boards, err := n.store.Boards(ctx)
	if err != nil {
		return err
	}
	dialCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	err = n.host.Connect(dialCtx, *info)
	cancel()
	if err != nil {
		return err
	}
	var failures []error
	synced := false
	for _, board := range boards {
		if !slices.Contains(board.Members, p.ID) {
			continue
		}
		attempt, cancel := context.WithTimeout(ctx, streamTimeout)
		err = n.outgoing(attempt, info.ID, board.ID)
		cancel()
		if err != nil {
			failures = append(failures, err)
		} else {
			synced = true
		}
	}
	if synced {
		n.report(p.ID, nil)
	}
	return errors.Join(failures...)
}
