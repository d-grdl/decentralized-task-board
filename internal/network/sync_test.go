package network

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/decentralized-task-board/decentralized-task-board/internal/identity"
	"github.com/decentralized-task-board/decentralized-task-board/internal/store"
	"github.com/decentralized-task-board/decentralized-task-board/internal/wire"
	"github.com/libp2p/go-libp2p/core/peer"
)

func replica(t *testing.T, ctx context.Context, dir string) (*Node, *store.Store) {
	t.Helper()
	key, err := identity.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	s, err := store.Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})
	n, err := New(ctx, s, key, "/ip4/127.0.0.1/tcp/0", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := n.Close(); err != nil {
			t.Error(err)
		}
	})
	return n, s
}

func TestDirectReplication(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	a, as := replica(t, ctx, t.TempDir())
	b, bs := replica(t, ctx, t.TempDir())
	c, cs := replica(t, ctx, t.TempDir())
	stranger, _ := replica(t, ctx, t.TempDir())
	board := a.ID() + ".10000000-0000-0000-0000-000000000000"
	must(t, a.Create(ctx, board))
	must(t, a.Push(ctx, board, []byte("first")))
	must(t, a.Push(ctx, board, []byte("first")))

	inviteB, err := a.Invite(ctx, board, b.ID(), a.Addresses()[0])
	must(t, err)
	invalid := inviteB
	invalid.Grant.Signature = make([]byte, 64)
	if _, err = b.Import(ctx, invalid); err == nil {
		t.Fatal("accepted invalid signature")
	}
	if _, err = stranger.Import(ctx, inviteB); !errors.Is(err, store.ErrAccess) {
		t.Fatal("accepted wrong recipient", err)
	}
	_, err = b.Import(ctx, inviteB)
	must(t, err)

	waitForCount(t, ctx, bs, board, 1)
	must(t, b.Push(ctx, board, []byte("second")))
	waitForCount(t, ctx, as, board, 2)

	// An authenticated stranger presenting a different peer's proof learns nothing.
	info, err := Address(a.Addresses()[0])
	must(t, err)
	must(t, stranger.host.Connect(ctx, *info))
	unauthorized, err := stranger.host.NewStream(ctx, a.host.ID(), protocolID)
	must(t, err)
	must(t, unauthorized.SetDeadline(time.Now().Add(time.Second)))
	must(t, wire.Write(unauthorized, wire.Frame{Kind: "open", Grant: &inviteB.Grant}))
	if _, err = wire.Read(unauthorized, "hello"); err == nil {
		t.Fatal("unauthorized peer received roster")
	}
	_ = unauthorized.Reset()
	forged := wire.Update{Origin: stranger.ID(), Sequence: 1, Data: []byte("unauthorized")}
	must(t, forged.Sign(stranger.key, board))
	if err = as.Receive(ctx, board, []wire.Update{forged}); !errors.Is(err, store.ErrAccess) {
		t.Fatal("accepted signed update from a non-member", err)
	}

	// Interrupt a stream after one complete batch. The next exchange resumes at its stored prefix.
	signed := wire.Update{Origin: b.ID(), Sequence: 2, Data: []byte("interrupted")}
	must(t, signed.Sign(b.key, board))
	must(t, bs.Receive(ctx, board, []wire.Update{signed}))
	partial, err := b.host.NewStream(ctx, a.host.ID(), protocolID)
	must(t, err)
	must(t, partial.SetDeadline(time.Now().Add(3*time.Second)))
	must(t, wire.Write(partial, wire.Frame{Kind: "open", Grant: &inviteB.Grant}))
	_, err = wire.Read(partial, "hello")
	must(t, err)
	roster, vector, err := bs.Roster(ctx, board)
	must(t, err)
	must(t, wire.Write(partial, wire.Frame{Kind: "hello", Roster: roster, Vector: vector}))
	must(t, wire.Write(partial, wire.Frame{Kind: "updates", Updates: []wire.Update{signed}}))
	waitForCount(t, ctx, as, board, 3)
	must(t, partial.Reset())
	must(t, b.Push(ctx, board, []byte("after interruption")))
	waitForCount(t, ctx, as, board, 4)

	inviteC, err := a.Invite(ctx, board, c.ID(), a.Addresses()[0])
	must(t, err)
	_, err = c.Import(ctx, inviteC)
	must(t, err)
	must(t, cs.RemovePeer(ctx, a.ID()))
	must(t, cs.SavePeer(ctx, store.Peer{ID: b.ID(), Address: b.Addresses()[0]}))
	waitForCount(t, ctx, cs, board, 4)
	if c.host.Network().Connectedness(a.host.ID()).String() == "Connected" {
		t.Fatal("C dialed A")
	}
	must(t, c.Push(ctx, board, []byte("via B")))
	waitForCount(t, ctx, as, board, 5)
	must(t, a.Create(ctx, a.ID()+".20000000-0000-0000-0000-000000000000"))
	boards, err := cs.Boards(ctx)
	must(t, err)
	if len(boards) != 1 {
		t.Fatalf("unexpected C boards: %v", boards)
	}
}

func TestPersistenceAndProvenance(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	key, err := identity.Load(dir)
	must(t, err)
	again, err := identity.Load(dir)
	must(t, err)
	if !key.Equals(again) {
		t.Fatal("identity changed")
	}
	id, err := peer.IDFromPrivateKey(key)
	must(t, err)
	board := id.String() + ".10000000-0000-0000-0000-000000000000"
	s, err := store.Open(ctx, dir)
	must(t, err)
	g, err := wire.SignGrant(key, board, id.String())
	must(t, err)
	must(t, s.Register(ctx, board, []wire.Grant{g}, nil, true))
	one := wire.Update{Origin: id.String(), Sequence: 1, Data: []byte("one")}
	three := wire.Update{Origin: id.String(), Sequence: 3, Data: []byte("three")}
	two := wire.Update{Origin: id.String(), Sequence: 2, Data: []byte("two")}
	for _, entry := range []*wire.Update{&one, &two, &three} {
		must(t, entry.Sign(key, board))
	}
	must(t, s.Receive(ctx, board, []wire.Update{one, three, three}))
	_, vector, err := s.Roster(ctx, board)
	must(t, err)
	if vector[id.String()] != 1 {
		t.Fatal("advertised a gap as complete", vector)
	}
	altered := two
	altered.Data = []byte("changed payload")
	if err = s.Receive(ctx, board, []wire.Update{altered}); err == nil {
		t.Fatal("accepted tampered data")
	}
	must(t, s.Receive(ctx, board, []wire.Update{two}))
	must(t, s.Close())
	s, err = store.Open(ctx, dir)
	must(t, err)
	defer s.Close()
	_, vector, err = s.Roster(ctx, board)
	must(t, err)
	if vector[id.String()] != 3 {
		t.Fatal("lost update prefix after restart", vector)
	}
	waitForCount(t, ctx, s, board, 3)
	conflict := two
	conflict.Data = []byte("equivocation")
	must(t, conflict.Sign(key, board))
	if err = s.Receive(ctx, board, []wire.Update{conflict}); !errors.Is(err, store.ErrConflict) {
		t.Fatal("accepted conflicting sequence", err)
	}
	if err = s.AppendLocal(ctx, board, id.String(), []byte(strings.Repeat("x", wire.MaxUpdate+1)), key); err == nil {
		t.Fatal("accepted oversized update")
	}
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func waitForCount(t *testing.T, ctx context.Context, s *store.Store, board string, want int) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		count := 0
		var cursor int64
		for {
			entries, err := s.Entries(ctx, board, cursor)
			must(t, err)
			if len(entries) == 0 {
				break
			}
			count += len(entries)
			cursor = entries[len(entries)-1].Cursor
		}
		if count == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("want %d durable updates, have %d", want, count)
		}
		time.Sleep(25 * time.Millisecond)
	}
}
