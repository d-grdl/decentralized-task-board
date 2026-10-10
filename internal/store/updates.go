package store

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"

	"github.com/decentralized-task-board/decentralized-task-board/internal/wire"
	"github.com/libp2p/go-libp2p/core/crypto"
)

const maxBoardBytes = 128 << 20

func (s *Store) AppendLocal(ctx context.Context, board, origin string, data []byte, key crypto.PrivKey) error {
	if len(data) == 0 || len(data) > wire.MaxUpdate {
		return errors.New("invalid update size")
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		digest := sha256.Sum256(data)
		u := wire.Update{Origin: origin, Data: data}
		var previous []byte
		err := tx.QueryRowContext(ctx, "SELECT data FROM updates WHERE board=? AND origin=? AND digest=?", board, origin, digest[:]).Scan(&previous)
		if err == nil && bytes.Equal(data, previous) {
			return nil
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if err = tx.QueryRowContext(ctx, "SELECT coalesce(max(sequence),0)+1 FROM updates WHERE board=? AND origin=?", board, origin).Scan(&u.Sequence); err != nil {
			return err
		}
		if u.Sequence > wire.MaxSequence {
			return ErrQuota
		}
		if err = u.Sign(key, board); err != nil {
			return err
		}
		return insert(ctx, tx, board, u)
	})
}

func (s *Store) Receive(ctx context.Context, board string, batch []wire.Update) error {
	if len(batch) > wire.BatchSize {
		return errors.New("oversized update batch")
	}
	for _, u := range batch {
		if err := u.Verify(board); err != nil {
			return err
		}
	}
	return s.transaction(ctx, func(tx *sql.Tx) error {
		for _, u := range batch {
			if err := insert(ctx, tx, board, u); err != nil {
				return err
			}
		}
		return nil
	})
}

func insert(ctx context.Context, tx *sql.Tx, board string, u wire.Update) error {
	var prefix int64
	err := tx.QueryRowContext(ctx, `SELECT prefix FROM grants JOIN boards ON boards.id=grants.board
 WHERE board=? AND member=? AND hidden=0`, board, u.Origin).Scan(&prefix)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrAccess
	}
	if err != nil {
		return err
	}
	digest := sha256.Sum256(u.Data)
	var prior []byte
	err = tx.QueryRowContext(ctx, "SELECT digest FROM updates WHERE board=? AND origin=? AND sequence=?", board, u.Origin, u.Sequence).Scan(&prior)
	if err == nil {
		if bytes.Equal(prior, digest[:]) {
			return nil
		}
		return ErrConflict
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	result, err := tx.ExecContext(ctx, `UPDATE boards SET entries=entries+1,bytes=bytes+?
 WHERE id=? AND entries<? AND bytes+?<=?`, len(u.Data), board, wire.MaxSequence, len(u.Data), maxBoardBytes)
	if err != nil {
		return err
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if affected == 0 {
		return ErrQuota
	}
	if _, err = tx.ExecContext(ctx, "INSERT INTO updates(board,origin,sequence,data,signature,digest) VALUES(?,?,?,?,?,?)", board, u.Origin, u.Sequence, u.Data, u.Signature, digest[:]); err != nil {
		return err
	}
	if u.Sequence != prefix+1 {
		return nil
	}
	rows, err := tx.QueryContext(ctx, "SELECT sequence FROM updates WHERE board=? AND origin=? AND sequence>? ORDER BY sequence", board, u.Origin, prefix)
	if err != nil {
		return err
	}
	for rows.Next() {
		var seq int64
		if err = rows.Scan(&seq); err != nil {
			break
		}
		if seq != prefix+1 {
			break
		}
		prefix = seq
	}
	if err = errors.Join(err, rows.Err(), rows.Close()); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "UPDATE grants SET prefix=? WHERE board=? AND member=?", prefix, board, u.Origin)
	return err
}

func (s *Store) Missing(ctx context.Context, board, origin string, after, through int64) ([]wire.Update, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT sequence,data,signature FROM updates
 JOIN boards ON boards.id=updates.board WHERE board=? AND origin=? AND sequence>? AND sequence<=? AND hidden=0
 ORDER BY sequence LIMIT ?`, board, origin, after, through, wire.BatchSize)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	batch := []wire.Update{}
	for rows.Next() {
		u := wire.Update{Origin: origin}
		if err = rows.Scan(&u.Sequence, &u.Data, &u.Signature); err != nil {
			return nil, err
		}
		batch = append(batch, u)
	}
	return batch, rows.Err()
}

func (s *Store) Entries(ctx context.Context, board string, after int64) ([]Entry, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT cursor,data FROM updates JOIN boards ON boards.id=updates.board
 WHERE board=? AND cursor>? AND hidden=0 ORDER BY cursor LIMIT ?`, board, after, wire.BatchSize)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	batch := []Entry{}
	for rows.Next() {
		var e Entry
		if err = rows.Scan(&e.Cursor, &e.Data); err != nil {
			return nil, err
		}
		batch = append(batch, e)
	}
	return batch, rows.Err()
}
