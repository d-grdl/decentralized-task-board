package local

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"strings"

	"github.com/decentralized-task-board/decentralized-task-board/internal/network"
	"github.com/decentralized-task-board/decentralized-task-board/internal/store"
	"github.com/decentralized-task-board/decentralized-task-board/internal/wire"
	"golang.org/x/time/rate"
)

type Server struct {
	ctx      context.Context
	node     *network.Node
	store    *store.Store
	log      *slog.Logger
	origin   *url.URL
	token    string
	files    fs.FS
	requests *rate.Limiter
	sockets  chan struct{}
}

func New(ctx context.Context, n *network.Node, s *store.Store, origin, adminPassword string, assets fs.FS, log *slog.Logger) (http.Handler, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return nil, errors.New("DTB_ORIGIN must be an http(s) origin with no path")
	}
	secret := make([]byte, 32)
	if _, err = rand.Read(secret); err != nil {
		return nil, err
	}
	api := &Server{ctx: ctx, node: n, store: s, log: log, origin: u, token: base64.RawURLEncoding.EncodeToString(secret), files: assets, requests: rate.NewLimiter(100, 200), sockets: make(chan struct{}, 32)}
	passwordHash := sha256.Sum256([]byte(adminPassword))
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { respond(w, map[string]bool{"ok": true}) })
	mux.HandleFunc("GET /api/session", func(w http.ResponseWriter, r *http.Request) {
		respond(w, map[string]string{"token": api.token, "id": api.node.ID()})
	})
	mux.HandleFunc("GET /api/socket", api.socket)
	mux.HandleFunc("GET /api/status", api.authorized(api.status))
	mux.HandleFunc("POST /api/boards", api.authorized(api.create))
	mux.HandleFunc("DELETE /api/boards/{board}", api.authorized(api.hide))
	mux.HandleFunc("POST /api/boards/{board}/invite", api.authorized(api.invite))
	mux.HandleFunc("POST /api/invitations", api.authorized(api.importBoard))
	mux.HandleFunc("PUT /api/peers", api.authorized(api.addPeer))
	mux.HandleFunc("DELETE /api/peers/{peer}", api.authorized(api.removePeer))
	mux.HandleFunc("GET /", api.static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
		w.Header().Set("Cache-Control", "no-store")
		origin := r.Header.Get("Origin")
		site := r.Header.Get("Sec-Fetch-Site")
		if !strings.EqualFold(r.Host, api.origin.Host) || (origin != "" && origin != api.origin.String()) ||
			(strings.HasPrefix(r.URL.Path, "/api/") && site != "" && site != "same-origin" && site != "none") {
			http.Error(w, "request origin denied", http.StatusForbidden)
			return
		}
		if !api.requests.Allow() {
			http.Error(w, "rate limited", http.StatusTooManyRequests)
			return
		}
		if adminPassword != "" && r.URL.Path != "/healthz" && r.URL.Path != "/api/socket" {
			user, secret, valid := r.BasicAuth()
			provided := sha256.Sum256([]byte(secret))
			if !valid || user != "admin" || subtle.ConstantTimeCompare(provided[:], passwordHash[:]) != 1 {
				w.Header().Set("WWW-Authenticate", "Basic realm=\"Task Board\", charset=\"UTF-8\"")
				http.Error(w, "local admin credentials required", http.StatusUnauthorized)
				return
			}
		}
		mux.ServeHTTP(w, r)
	}), nil
}

func (s *Server) authorized(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-DTB-Session")), []byte(s.token)) != 1 {
			http.Error(w, "local session required", http.StatusUnauthorized)
			return
		}
		next(w, r)
	}
}

func decode(w http.ResponseWriter, r *http.Request, target any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(target); err != nil {
		return errors.New("invalid request JSON")
	}
	if d.Decode(new(any)) != io.EOF {
		return errors.New("unexpected trailing data")
	}
	return nil
}

func respond(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) result(w http.ResponseWriter, value any, err error) {
	if err == nil {
		respond(w, value)
		return
	}
	status := http.StatusBadRequest
	switch {
	case errors.Is(err, store.ErrAccess):
		status = http.StatusForbidden
	case errors.Is(err, store.ErrQuota):
		status = http.StatusInsufficientStorage
	default:
		// SQLite and filesystem details belong in local logs.
		var coded interface{ Code() int }
		if errors.As(err, &coded) {
			s.log.Error("database request failed", "error", err)
			http.Error(w, "database request failed", 500)
			return
		}
	}
	http.Error(w, err.Error(), status)
}

func (s *Server) status(w http.ResponseWriter, r *http.Request) {
	boards, err := s.store.Boards(r.Context())
	if err != nil {
		s.result(w, nil, err)
		return
	}
	peers, err := s.node.Status(r.Context())
	s.result(w, struct {
		ID        string           `json:"id"`
		Addresses []string         `json:"addresses"`
		Boards    []store.Board    `json:"boards"`
		Peers     []network.Status `json:"peers"`
	}{s.node.ID(), s.node.Addresses(), boards, peers}, err)
}

func (s *Server) create(w http.ResponseWriter, r *http.Request) {
	var board struct {
		ID string `json:"id"`
	}
	err := decode(w, r, &board)
	if err == nil {
		err = s.node.Create(r.Context(), board.ID)
	}
	s.result(w, board, err)
}

func (s *Server) hide(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("board")
	_, err := wire.Owner(id)
	if err == nil {
		err = s.store.Hide(r.Context(), id)
	}
	s.result(w, true, err)
}

func (s *Server) invite(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Member  string `json:"member"`
		Address string `json:"address"`
	}
	if err := decode(w, r, &request); err != nil {
		s.result(w, nil, err)
		return
	}
	invitation, err := s.node.Invite(r.Context(), r.PathValue("board"), request.Member, request.Address)
	s.result(w, invitation, err)
}

func (s *Server) importBoard(w http.ResponseWriter, r *http.Request) {
	var invitation wire.Invitation
	if err := decode(w, r, &invitation); err != nil {
		s.result(w, nil, err)
		return
	}
	id, err := s.node.Import(r.Context(), invitation)
	s.result(w, map[string]string{"id": id}, err)
}

func (s *Server) addPeer(w http.ResponseWriter, r *http.Request) {
	var p store.Peer
	if err := decode(w, r, &p); err != nil {
		s.result(w, nil, err)
		return
	}
	address, err := network.Address(p.Address)
	if err == nil {
		p.ID = address.ID.String()
		if p.ID == s.node.ID() || len(p.Name) > 100 {
			err = errors.New("invalid peer name or self address")
		}
	}
	if err == nil {
		err = s.store.SavePeer(r.Context(), p)
	}
	s.result(w, p, err)
}

func (s *Server) removePeer(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("peer")
	_, err := wire.ParsePeer(id)
	if err == nil {
		err = s.store.RemovePeer(r.Context(), id)
	}
	s.result(w, true, err)
}

func (s *Server) static(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/")
	if path == "" {
		path = "index.html"
	}
	if path != "index.html" && path != "sw.js" && !strings.HasPrefix(path, "assets/") {
		http.NotFound(w, r)
		return
	}
	if path == "index.html" {
		if _, err := fs.Stat(s.files, path); err != nil {
			http.Error(w, "Frontend assets missing. Run npm run build and rebuild the binary, or set DTB_WEB_DIR.", 503)
			return
		}
	}
	if strings.HasPrefix(path, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	http.ServeFileFS(w, r, s.files, path)
}
