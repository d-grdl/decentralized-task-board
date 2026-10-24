package store

import (
	"context"
	"fmt"
	"sync"
	"testing"

	"github.com/decentralized-task-board/decentralized-task-board/internal/identity"
	"github.com/decentralized-task-board/decentralized-task-board/internal/wire"
	"github.com/libp2p/go-libp2p/core/peer"
)

func TestConcurrentLocalWrites(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	key, err := identity.Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := peer.IDFromPrivateKey(key)
	if err != nil {
		t.Fatal(err)
	}
	id := signer.String()
	board := id + ".10000000-0000-0000-0000-000000000000"
	db, err := Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	grant, err := wire.SignGrant(key, board, id)
	if err != nil {
		t.Fatal(err)
	}
	if err = db.Register(ctx, board, []wire.Grant{grant}, nil, true); err != nil {
		t.Fatal(err)
	}

	const unique = 20
	results := make(chan error, unique*2)
	var writers sync.WaitGroup
	for i := range unique {
		data := fmt.Appendf(nil, "update-%d", i)
		for range 2 {
			writers.Go(func() { results <- db.AppendLocal(ctx, board, id, data, key) })
		}
	}
	writers.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Fatal(err)
		}
	}
	_, vector, err := db.Roster(ctx, board)
	if err != nil {
		t.Fatal(err)
	}
	if vector[id] != unique {
		t.Fatalf("wanted %d contiguous unique records, got %v", unique, vector)
	}
}
