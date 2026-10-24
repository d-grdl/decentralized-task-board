package network

import (
	"context"
	"errors"
	"time"

	"github.com/decentralized-task-board/decentralized-task-board/internal/store"
	"github.com/decentralized-task-board/decentralized-task-board/internal/wire"
	p2p "github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
)

func (n *Node) outgoing(ctx context.Context, remote peer.ID, board string) error {
	roster, vector, err := n.store.Roster(ctx, board)
	if err != nil {
		return err
	}
	own := member(roster, n.ID())
	if own == nil || member(roster, remote.String()) == nil {
		return store.ErrAccess
	}
	stream, err := n.host.NewStream(ctx, remote, protocolID)
	if err != nil {
		return err
	}
	defer stream.Reset()
	stop := context.AfterFunc(ctx, func() { _ = stream.Reset() })
	defer stop()
	if err = stream.SetDeadline(time.Now().Add(streamTimeout)); err != nil {
		return err
	}
	if err = wire.Write(stream, wire.Frame{Kind: "open", Grant: own}); err != nil {
		return err
	}
	received, err := n.receiveHello(ctx, stream, board)
	if err != nil {
		return err
	}
	if err = wire.Write(stream, wire.Frame{Kind: "hello", Roster: roster, Vector: vector}); err != nil {
		return err
	}
	if err = n.send(ctx, stream, board, roster, vector, received); err != nil {
		return err
	}
	if err = n.receive(ctx, stream, board); err != nil {
		return err
	}
	if err = wire.Write(stream, wire.Frame{Kind: "ack"}); err != nil {
		return err
	}
	return stream.Close()
}

func (n *Node) incoming(stream p2p.Stream) {
	select {
	case n.slots <- struct{}{}:
	default:
		_ = stream.Reset()
		return
	}
	defer func() { <-n.slots }()
	n.mu.Lock()
	if n.ctx.Err() != nil {
		n.mu.Unlock()
		_ = stream.Reset()
		return
	}
	n.inbound.Add(1)
	n.mu.Unlock()
	defer n.inbound.Done()
	defer stream.Reset()
	ctx, cancel := context.WithTimeout(n.ctx, streamTimeout)
	defer cancel()
	if err := stream.SetDeadline(time.Now().Add(streamTimeout)); err != nil {
		return
	}
	board, err := n.accept(ctx, stream)
	if err != nil {
		n.log.Debug("inbound board sync ended", "board", board, "error", err)
		return
	}
	n.report(stream.Conn().RemotePeer().String(), nil)
	_ = stream.Close()
}

func (n *Node) accept(ctx context.Context, stream p2p.Stream) (string, error) {
	frame, err := wire.Read(stream, "open")
	if err != nil {
		return "", err
	}
	remote := stream.Conn().RemotePeer().String()
	if frame.Grant == nil || frame.Grant.Member != remote {
		return "", store.ErrAccess
	}
	board := frame.Grant.Board
	if _, err := wire.Owner(board); err != nil {
		return "", store.ErrAccess
	}
	roster, _, err := n.store.Roster(ctx, board)
	if err != nil {
		return board, err
	}
	if member(roster, n.ID()) == nil {
		return board, store.ErrAccess
	}
	if err = n.store.Register(ctx, board, []wire.Grant{*frame.Grant}, nil, false); err != nil {
		return board, err
	}
	roster, vector, err := n.store.Roster(ctx, board)
	if err != nil {
		return board, err
	}
	if err = wire.Write(stream, wire.Frame{Kind: "hello", Roster: roster, Vector: vector}); err != nil {
		return board, err
	}
	received, err := n.receiveHello(ctx, stream, board)
	if err != nil {
		return board, err
	}
	if err = n.receive(ctx, stream, board); err != nil {
		return board, err
	}
	if err = n.send(ctx, stream, board, roster, vector, received); err != nil {
		return board, err
	}
	_, err = wire.Read(stream, "ack")
	return board, err
}

func member(roster []wire.Grant, id string) *wire.Grant {
	for _, g := range roster {
		if g.Member == id {
			return &g
		}
	}
	return nil
}

func (n *Node) receiveHello(ctx context.Context, stream p2p.Stream, board string) (map[string]int64, error) {
	frame, err := wire.Read(stream, "hello")
	if err != nil {
		return nil, err
	}
	if member(frame.Roster, stream.Conn().RemotePeer().String()) == nil {
		return nil, store.ErrAccess
	}
	for id, seq := range frame.Vector {
		if seq < 0 || seq > wire.MaxSequence || member(frame.Roster, id) == nil {
			return nil, errors.New("invalid origin prefix")
		}
	}
	if err = n.store.Register(ctx, board, frame.Roster, nil, false); err != nil {
		return nil, err
	}
	return frame.Vector, nil
}

func (n *Node) send(ctx context.Context, stream p2p.Stream, board string, roster []wire.Grant, local, remote map[string]int64) error {
	for _, g := range roster {
		if local[g.Member] <= remote[g.Member] {
			continue
		}
		updates, err := n.store.Missing(ctx, board, g.Member, remote[g.Member], local[g.Member])
		if err != nil {
			return err
		}
		if len(updates) == 0 {
			continue
		}
		if err = wire.Write(stream, wire.Frame{Kind: "updates", Updates: updates}); err != nil {
			return err
		}
	}
	return wire.Write(stream, wire.Frame{Kind: "done"})
}

func (n *Node) receive(ctx context.Context, stream p2p.Stream, board string) error {
	for range wire.MaxMembers + 1 {
		frame, err := wire.Read(stream, "")
		if err != nil {
			return err
		}
		switch frame.Kind {
		case "done":
			return nil
		case "updates":
			if len(frame.Updates) == 0 {
				return errors.New("empty batch")
			}
			if err = n.store.Receive(ctx, board, frame.Updates); err != nil {
				return err
			}
		default:
			return errors.New("unexpected synchronization frame")
		}
	}
	return errors.New("too many synchronization frames")
}
