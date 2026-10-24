package main

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/decentralized-task-board/decentralized-task-board/internal/identity"
	"github.com/decentralized-task-board/decentralized-task-board/internal/local"
	"github.com/decentralized-task-board/decentralized-task-board/internal/network"
	"github.com/decentralized-task-board/decentralized-task-board/internal/store"
	"github.com/decentralized-task-board/decentralized-task-board/web"
)

func env(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, log); err != nil {
		log.Error("task board stopped", "error", err)
		os.Exit(1)
	}
}

func run(parent context.Context, log *slog.Logger) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	dir := os.Getenv("DTB_DATA")
	if dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return err
		}
		dir = filepath.Join(base, "decentralized-task-board")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	key, err := identity.Load(dir)
	if err != nil {
		return fmt.Errorf("load peer identity: %w", err)
	}
	db, err := store.Open(ctx, dir)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer db.Close()
	node, err := network.New(ctx, db, key, env("DTB_P2P", "/ip4/0.0.0.0/tcp/7631"), log)
	if err != nil {
		return fmt.Errorf("start peer network: %w", err)
	}
	defer node.Close()
	var assets fs.FS = web.Files()
	if override := os.Getenv("DTB_WEB_DIR"); override != "" {
		assets = os.DirFS(override)
	}
	address := env("DTB_HTTP", "127.0.0.1:7630")
	origin := env("DTB_ORIGIN", "http://"+address)
	adminPassword := os.Getenv("DTB_ADMIN_PASSWORD")
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	if ip := net.ParseIP(host); (ip == nil || !ip.IsLoopback()) && len(adminPassword) < 16 {
		return errors.New("DTB_HTTP on a non-loopback address requires DTB_ADMIN_PASSWORD with at least 16 characters")
	}
	if adminPassword != "" && len(adminPassword) < 16 {
		return errors.New("DTB_ADMIN_PASSWORD must contain at least 16 characters")
	}
	handler, err := local.New(ctx, node, db, origin, adminPassword, assets, log)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return err
	}
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	failed := make(chan error, 1)
	go func() { failed <- server.Serve(listener) }()
	log.Info("task board listening", "origin", origin, "peer", node.ID(), "addresses", node.Addresses())
	select {
	case err = <-failed:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
	}
	cancel()
	shutdown, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	return server.Shutdown(shutdown)
}
