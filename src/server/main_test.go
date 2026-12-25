package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestCertificatePin(t *testing.T) {
	up := websocket.Upgrader{}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := up.Upgrade(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		c.Close()
	}))
	defer server.Close()
	endpoint := "wss" + strings.TrimPrefix(server.URL, "https")
	// Node's fingerprint256 uses uppercase bytes with colon separators.
	digest := sha256.Sum256(server.Certificate().Raw)
	parts := make([]string, len(digest))
	for i, b := range digest {
		parts[i] = fmt.Sprintf("%02X", b)
	}
	want := strings.Join(parts, ":")
	for _, pin := range []string{"", want} {
		c, got, err := dial(context.Background(), endpoint, pin, 2*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		c.Close()
		if got != want {
			t.Fatalf("unexpected fingerprint %s", got)
		}
	}
	if _, _, err := dial(context.Background(), endpoint, "different", 2*time.Second); !errors.Is(err, errPin) {
		t.Fatalf("pin mismatch returned %v", err)
	}
}

func TestWebSocketAccess(t *testing.T) {
	h := hub{origin: "http://127.0.0.1:8081", host: "127.0.0.1:8081", mock: true}
	r := httptest.NewRequest("GET", "/ws", nil)
	r.Host = h.host
	if h.authorized(r) {
		t.Fatal("missing origin")
	}
	r.Header.Set("Origin", h.origin)
	if !h.authorized(r) {
		t.Fatal("valid mock connection rejected")
	}
	r.Host = "other"
	if h.authorized(r) {
		t.Fatal("wrong host")
	}
	r.Host = h.host
	h.mock = false
	if h.authorized(r) {
		t.Fatal("missing proxy identity")
	}
}

func TestIconScope(t *testing.T) {
	s := session{host: "192.0.2.4", d: &device{ID: "default"}, icons: map[string]string{}}
	for _, url := range []string{"http://192.0.2.5:3000/resources/icon", "http://user@192.0.2.4:3000/resources/icon", "http://192.0.2.4:3000/resources/%2E%2E/private", "http://192.0.2.4:3000/other"} {
		if s.icon(url) != "" {
			t.Error(url)
		}
	}
	if got := s.icon("http://192.0.2.4:3000/resources/logo.png"); got != "./icons/default/0" {
		t.Error(got)
	}
}

func TestTimerAndRegistry(t *testing.T) {
	h := hub{dir: t.TempDir(), primary: "192.0.2.5", sessions: map[string]*session{}, clients: map[*socket]string{}, events: make(chan func(), 8)}
	d := &device{ID: "default", IP: h.primary}
	h.devices = []*device{d}
	deadline := now() + 60000
	file := filepath.Join(h.dir, "key.sleep")
	if err := save(file, []byte(fmt.Sprint(deadline))); err != nil {
		t.Fatal(err)
	}
	h.install(d)
	s := h.sessions["default"]
	if s.state["sleepAt"] != deadline {
		t.Fatal("deadline lost")
	}
	s.schedule(now()+10, 1)
	select {
	case f := <-h.events:
		f()
	case <-time.After(2 * time.Second):
		t.Fatal("timer did not fire")
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatal("expired deadline retained")
	}
	for _, ip := range []string{"192.0.2.0", "192.0.2.255", "192.0.3.5", "192.0.2.5", "::1"} {
		if h.change(nil, "add", object{"ip": ip, "name": "TV"}) == "" {
			t.Error(ip)
		}
	}
	if err := h.change(nil, "remove", "default"); err != "" {
		t.Fatal(err)
	}
	if got := read(filepath.Join(h.dir, "devices.json")); got != "[]" {
		t.Fatalf("empty registry %s", got)
	}
}

func TestPointerCommands(t *testing.T) {
	s := &session{state: object{"status": "Connected"}}
	pointer := &socket{queue: make(chan []byte, 4)}
	s.current = &connection{session: s, pointer: pointer}
	s.command(nil, "move", 501.0, 0.0)
	s.command(nil, "scroll", 1.5, 1.0)
	s.command(nil, "HOME\nname:ENTER", nil, nil)
	if len(pointer.queue) != 0 {
		t.Fatal("unexpected pointer message")
	}
	s.command(nil, "move", -3.0, 4.0)
	select {
	case b := <-pointer.queue:
		if string(b) != "type:move\ndx:-3\ndy:4\ndown:0\n\n" {
			t.Fatal(string(b))
		}
	default:
		t.Fatal("missing move")
	}
}
