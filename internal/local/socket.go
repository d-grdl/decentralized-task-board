package local

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/decentralized-task-board/decentralized-task-board/internal/store"
	"github.com/decentralized-task-board/decentralized-task-board/internal/wire"
	"golang.org/x/time/rate"
)

type request struct {
	Kind   string `json:"kind"`
	Board  string `json:"board"`
	Cursor int64  `json:"cursor"`
	Data   []byte `json:"data"`
}

type response struct {
	Entries []store.Entry `json:"entries,omitempty"`
	Error   string        `json:"error,omitempty"`
}

func (s *Server) socket(w http.ResponseWriter, r *http.Request) {
	protocol := "dtb." + s.token
	if r.Header.Get("Origin") != s.origin.String() ||
		subtle.ConstantTimeCompare([]byte(strings.TrimSpace(r.Header.Get("Sec-WebSocket-Protocol"))), []byte(protocol)) != 1 {
		http.Error(w, "local session and matching origin required", http.StatusForbidden)
		return
	}
	select {
	case s.sockets <- struct{}{}:
	default:
		http.Error(w, "too many connections", http.StatusServiceUnavailable)
		return
	}
	defer func() { <-s.sockets }()
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{Subprotocols: []string{protocol}, CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(wire.MaxFrame)
	limiter := rate.NewLimiter(40, 80)
	for {
		var req request
		read, cancel := context.WithTimeout(s.ctx, 45*time.Second)
		err = wsjson.Read(read, conn, &req)
		cancel()
		if err != nil {
			return
		}
		ctx, cancel := context.WithTimeout(s.ctx, 5*time.Second)
		if err = limiter.Wait(ctx); err != nil {
			cancel()
			return
		}
		answer := s.handleSocket(ctx, req)
		err = wsjson.Write(ctx, conn, answer)
		cancel()
		if err != nil {
			return
		}
	}
}

func (s *Server) handleSocket(ctx context.Context, req request) response {
	if _, err := wire.Owner(req.Board); err != nil || req.Cursor < 0 {
		return response{Error: "Invalid board or cursor."}
	}
	var reply response
	var err error
	switch req.Kind {
	case "push":
		err = s.node.Push(ctx, req.Board, req.Data)
	case "pull":
		reply.Entries, err = s.store.Entries(ctx, req.Board, req.Cursor)
	default:
		return response{Error: "Unknown synchronization operation."}
	}
	if err != nil {
		var coded interface{ Code() int }
		if errors.As(err, &coded) {
			s.log.Error("local update request failed", "error", err)
			reply.Error = "Database request failed."
		} else {
			reply.Error = err.Error()
		}
	}
	return reply
}
