package store

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"

	"github.com/decentralized-task-board/decentralized-task-board/internal/wire"
	_ "modernc.org/sqlite"
)

const MaxBoards = 100
const MaxPeers = 32

var (
	ErrQuota    = errors.New("storage quota reached")
	ErrAccess   = errors.New("board access denied")
	ErrConflict = errors.New("conflicting origin sequence")
)

//go:embed 001.sql
var migration string

type Store struct{ db *sql.DB }

type Board struct {
	ID      string   `json:"id"`
	Members []string `json:"members"`
}

type Peer struct {
	ID      string `json:"id"`
	Address string `json:"address"`
	Name    string `json:"name"`
}

type Entry struct {
	Cursor int64  `json:"cursor"`
	Data   []byte `json:"data"`
}

func Open(ctx context.Context, dir string) (*Store, error) {
	// Use a directory-relative SQLite filename only after constructing an escaped file URI.
	path, err := filepath.Abs(filepath.Join(dir, "boards.sqlite"))
	if err != nil {
		return nil, err
	}
	path = filepath.ToSlash(path)
	if path[0] != '/' {
		path = "/" + path
	}
	uri := (&url.URL{Scheme: "file", Path: path, RawQuery: "_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)"}).String()
	db, err := sql.Open("sqlite", uri)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	s := &Store{db: db}
	if err = s.transaction(ctx, func(tx *sql.Tx) error {
		var version int
		if err := tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
			return err
		}
		switch version {
		case 0:
			_, err := tx.ExecContext(ctx, migration)
			return err
		case 1:
			return nil
		default:
			return fmt.Errorf("unsupported database schema %d", version)
		}
	}); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) transaction(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) Register(ctx context.Context, board string, grants []wire.Grant, dial *Peer, create bool) error {
	if len(grants) == 0 || len(grants) > wire.MaxMembers {
		return ErrQuota
	}
	for _, g := range grants {
		if g.Board != board {
			return ErrAccess
		}
		if err := g.Verify(); err != nil {
			return err
		}
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		if create {
			_, err := tx.ExecContext(ctx, "INSERT INTO boards(id) SELECT ? WHERE (SELECT count(*) FROM boards) < ? ON CONFLICT(id) DO NOTHING", board, MaxBoards)
			if err != nil {
				return err
			}
			if _, err = tx.ExecContext(ctx, "UPDATE boards SET hidden=0 WHERE id=?", board); err != nil {
				return err
			}
		}
		var hidden bool
		if err := tx.QueryRowContext(ctx, "SELECT hidden FROM boards WHERE id=?", board).Scan(&hidden); err != nil {
			if errors.Is(err, sql.ErrNoRows) && create {
				return ErrQuota
			}
			return err
		}
		if hidden {
			return ErrAccess
		}
		for _, g := range grants {
			if _, err := tx.ExecContext(ctx, "INSERT INTO grants(board,member,signature) VALUES(?,?,?) ON CONFLICT DO NOTHING", board, g.Member, g.Signature); err != nil {
				return err
			}
		}
		var count int
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM grants WHERE board=?", board).Scan(&count); err != nil {
			return err
		}
		if count > wire.MaxMembers {
			return ErrQuota
		}
		if dial != nil {
			return savePeer(ctx, tx, *dial, false)
		}
		return nil
	})
}

func (s *Store) Hide(ctx context.Context, id string) error {
	_, err := s.db.ExecContext(ctx, "UPDATE boards SET hidden=1 WHERE id=?", id)
	return err
}

func (s *Store) Boards(ctx context.Context) ([]Board, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT b.id,g.member FROM boards b
 JOIN grants g ON g.board=b.id WHERE b.hidden=0 ORDER BY b.id,g.member`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Board{}
	for rows.Next() {
		var id, member string
		if err = rows.Scan(&id, &member); err != nil {
			return nil, err
		}
		if len(result) == 0 || result[len(result)-1].ID != id {
			result = append(result, Board{ID: id})
		}
		result[len(result)-1].Members = append(result[len(result)-1].Members, member)
	}
	return result, rows.Err()
}

func (s *Store) Roster(ctx context.Context, board string) ([]wire.Grant, map[string]int64, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT member,signature,prefix FROM grants
 JOIN boards ON boards.id=grants.board WHERE board=? AND hidden=0 ORDER BY member`, board)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	grants := []wire.Grant{}
	vector := map[string]int64{}
	for rows.Next() {
		g := wire.Grant{Board: board}
		var prefix int64
		if err = rows.Scan(&g.Member, &g.Signature, &prefix); err != nil {
			return nil, nil, err
		}
		grants = append(grants, g)
		vector[g.Member] = prefix
	}
	return grants, vector, rows.Err()
}

func (s *Store) SavePeer(ctx context.Context, p Peer) error {
	return s.transaction(ctx, func(tx *sql.Tx) error { return savePeer(ctx, tx, p, true) })
}

func savePeer(ctx context.Context, tx *sql.Tx, p Peer, replace bool) error {
	query := "INSERT INTO peers(id,address,name) VALUES(?,?,?) ON CONFLICT DO NOTHING"
	if replace {
		query = "INSERT INTO peers(id,address,name) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET address=excluded.address,name=excluded.name"
	}
	if _, err := tx.ExecContext(ctx, query, p.ID, p.Address, p.Name); err != nil {
		return err
	}
	var count int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM peers").Scan(&count); err != nil {
		return err
	}
	if count > MaxPeers {
		return ErrQuota
	}
	return nil
}

func (s *Store) RemovePeer(ctx context.Context, id string) error {
	_, err := s.db.ExecContext(ctx, "DELETE FROM peers WHERE id=?", id)
	return err
}

func (s *Store) Peers(ctx context.Context) ([]Peer, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT id,address,name FROM peers ORDER BY id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	peers := []Peer{}
	for rows.Next() {
		var p Peer
		if err = rows.Scan(&p.ID, &p.Address, &p.Name); err != nil {
			return nil, err
		}
		peers = append(peers, p)
	}
	return peers, rows.Err()
}
