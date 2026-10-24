package local

import (
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestOriginAndSessionBoundary(t *testing.T) {
	handler, err := New(context.Background(), nil, nil, "http://127.0.0.1:7630", "", fstest.MapFS{}, slog.Default())
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path, host, origin, site string
		want                     int
	}{
		{"/healthz", "127.0.0.1:7630", "", "", 200},
		{"/api/session", "rebind.example:7630", "", "", 403},
		{"/api/session", "127.0.0.1:7630", "http://evil.example", "", 403},
		{"/api/session", "127.0.0.1:7630", "", "cross-site", 403},
		{"/api/status", "127.0.0.1:7630", "", "same-origin", 401},
		{"/api/socket", "127.0.0.1:7630", "http://127.0.0.1:7630", "same-origin", 403},
	} {
		req := httptest.NewRequest(http.MethodGet, "http://"+tc.host+tc.path, nil)
		req.Header.Set("Origin", tc.origin)
		req.Header.Set("Sec-Fetch-Site", tc.site)
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, req)
		if response.Code != tc.want {
			t.Errorf("%s from %s: %d, want %d", tc.path, tc.host, response.Code, tc.want)
		}
	}
}
