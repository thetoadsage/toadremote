package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/gorilla/websocket"
)

type object = map[string]any

func str(v any) string { s, _ := v.(string); return s }

func obj(v any) object { o, _ := v.(object); return o }

func array(v any) []any { a, _ := v.([]any); return a }

func arg(a []any, i int) any {
	if i < len(a) {
		return a[i]
	}
	return nil
}

func now() int64 { return time.Now().UnixMilli() }

func encode(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

func env(name, fallback string) string {
	if s := os.Getenv(name); s != "" {
		return s
	}
	return fallback
}

type device struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	IP   string `json:"ip"`
	MAC  string `json:"mac"`
}

// Only the event loop mutates sessions and selections. Dialing, socket I/O,
// icon downloads and DNS lookups run independently of that loop.
type hub struct {
	mock                       bool
	primary, origin, host, dir string
	devices                    []*device
	sessions                   map[string]*session
	clients                    map[*socket]string
	events                     chan func()
}

func (h *hub) run() {
	for f := range h.events {
		f()
	}
}

func (h *hub) after(d time.Duration, fn func()) *time.Timer {
	return time.AfterFunc(d, func() { h.events <- fn })
}

var macPattern = regexp.MustCompile(`(?i)^([\da-f]{2}:){5}[\da-f]{2}$`)
var safeID = regexp.MustCompile(`^[a-zA-Z0-9_-]+$`)

func validMAC(s string) bool {
	m, err := net.ParseMAC(s)
	return macPattern.MatchString(s) && err == nil && m[0]&1 == 0 && s != "00:00:00:00:00:00"
}

func (h *hub) allowed(ip string) bool {
	a, err := netip.ParseAddr(ip)
	if err != nil || !a.Is4() {
		return false
	}
	last := a.As4()[3]
	return last != 0 && last != 255 && netip.PrefixFrom(netip.MustParseAddr(h.primary), 24).Contains(a) && (!h.mock || ip == h.primary || ip == "127.0.0.2")
}

func save(path string, data []byte) error {
	if err := os.WriteFile(path+".tmp", data, 0600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

func read(path string) string {
	b, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Fatal(err)
	}
	return string(b)
}

func main() {
	port := env("PORT", "8080")
	h := &hub{
		mock:    os.Getenv("MOCK") == "1",
		primary: os.Getenv("TV_IP"), origin: os.Getenv("ORIGIN"), dir: "/data",
		sessions: map[string]*session{}, clients: map[*socket]string{},
		events: make(chan func(), 128),
	}
	addr := "0.0.0.0:" + port
	mac := os.Getenv("TV_MAC")
	if h.mock {
		addr = "127.0.0.1:" + port
		h.primary = "127.0.0.1"
		h.origin = "http://" + addr
		h.dir = env("MOCK_DIR", ".data")
	} else if ip, err := netip.ParseAddr(h.primary); err != nil || !ip.Is4() || !macPattern.MatchString(mac) || !regexp.MustCompile(`^https://[\w.-]+$`).MatchString(h.origin) {
		log.Fatal("Check configuration")
	}
	u, err := url.Parse(h.origin)
	if err != nil {
		log.Fatal(err)
	}
	h.host = u.Host
	if err := os.MkdirAll(h.dir, 0700); err != nil {
		log.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(h.dir, "devices.json"))
	if errors.Is(err, os.ErrNotExist) {
		h.devices = []*device{{"default", "LG OLED C1", h.primary, mac}}
	} else if err != nil || json.Unmarshal(data, &h.devices) != nil || h.devices == nil || len(h.devices) > 16 {
		log.Fatal("Cannot read device registry")
	}
	for _, d := range h.devices {
		if d == nil || !safeID.MatchString(d.ID) || h.sessions[d.ID] != nil || (!h.allowed(d.IP) && d.IP != h.primary) {
			log.Fatal("Invalid saved TV")
		}
		h.install(d)
	}
	go h.run()
	server := http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(server.ListenAndServe())
}

var asset = regexp.MustCompile(`^/(assets/)?[\w-]+\.[a-z]+$`)
var types = map[string]string{".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml"}

func (h *hub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Security-Policy", "default-src 'self'; connect-src 'self' "+strings.Replace(h.origin, "http", "ws", 1)+"; frame-ancestors 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Permissions-Policy", "accelerometer=(self), gyroscope=(self)")
	path := r.RequestURI
	switch path {
	case "/healthz":
		io.WriteString(w, "ok")
		return
	case "/ws":
		h.upgrade(w, r)
		return
	case "/":
		path = "/index.html"
	}
	if strings.HasPrefix(path, "/icons/") {
		result := make(chan string, 1)
		h.events <- func() {
			id, _, _ := strings.Cut(strings.TrimPrefix(path, "/icons/"), "/")
			if s := h.sessions[id]; s != nil {
				result <- s.icons[path]
			} else {
				result <- ""
			}
		}
		if src := <-result; src != "" && serveIcon(w, r, src) {
			return
		}
	} else if mime := types[filepath.Ext(path)]; mime != "" && asset.MatchString(path) {
		if b, err := os.ReadFile("dist" + path); err == nil {
			w.Header().Set("Content-Type", mime)
			w.Write(b)
			return
		}
	}
	w.WriteHeader(404)
}

var iconClient = http.Client{
	Timeout:       2500 * time.Millisecond,
	Transport:     &http.Transport{MaxIdleConns: 8, IdleConnTimeout: 30 * time.Second},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func serveIcon(w http.ResponseWriter, r *http.Request, src string) bool {
	req, err := http.NewRequestWithContext(r.Context(), "GET", src, nil)
	if err != nil {
		return false
	}
	resp, err := iconClient.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return false
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 512001))
	if err != nil || len(b) > 512000 {
		return false
	}
	var mime string
	switch {
	case bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")):
		mime = "image/png"
	case bytes.HasPrefix(b, []byte("\xff\xd8\xff")):
		mime = "image/jpeg"
	case len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		mime = "image/webp"
	default:
		return false
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(b)
	return true
}

func (h *hub) authorized(r *http.Request) bool {
	if r.Host != h.host || len(r.Header.Values("Origin")) != 1 || r.Header.Get("Origin") != h.origin {
		return false
	}
	if h.mock {
		return true
	}
	if r.Header.Get("Remote-User") == "" {
		return false
	}
	remote, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip4", "traefik")
	if err != nil {
		return false
	}
	for _, ip := range ips {
		if ip.String() == remote {
			return true
		}
	}
	return false
}

func (h *hub) upgrade(w http.ResponseWriter, r *http.Request) {
	if !h.authorized(r) {
		w.WriteHeader(403)
		return
	}
	up := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return r.Header.Get("Origin") == h.origin }}
	conn, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	conn.SetReadLimit(8192)
	c := newSocket(conn)
	h.events <- func() {
		h.clients[c] = ""
		if h.sessions["default"] != nil {
			h.clients[c] = "default"
		}
		h.sync(c)
	}
	defer func() { c.close(); h.events <- func() { delete(h.clients, c) } }()
	start, count := time.Now(), 0
	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			return
		}
		if time.Since(start) > time.Second {
			start, count = time.Now(), 0
		}
		count++
		if count > 150 {
			conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(1008, ""), time.Now().Add(time.Second))
			return
		}
		var a []any
		if json.Unmarshal(data, &a) == nil && len(a) > 0 {
			h.events <- func() { h.handle(c, a) }
		}
	}
}

func (h *hub) sync(c *socket) {
	id := h.clients[c]
	state := object{"status": "Choose TV", "id": id, "canWake": h.mock}
	if s := h.sessions[id]; s != nil {
		for k, v := range s.state {
			state[k] = v
		}
		state["canWake"] = h.mock || s.d.MAC != ""
	}
	devices := make([]object, 0, len(h.devices))
	for _, d := range h.devices {
		devices = append(devices, object{"id": d.ID, "name": d.Name, "mac": d.MAC, "ip": d.IP, "status": h.sessions[d.ID].state["status"]})
	}
	state["devices"] = devices
	c.send(state)
}

func (h *hub) syncAll() {
	for c := range h.clients {
		h.sync(c)
	}
}

func (h *hub) discovered() []object {
	if h.mock {
		return []object{{"ip": "127.0.0.2", "mac": "02:00:00:00:00:02"}}
	}
	out := []object{}
	var scan struct {
		At      int64
		Devices []device
	}
	b, err := os.ReadFile("/discovery/results/scan.json")
	if err == nil && json.Unmarshal(b, &scan) == nil && now()-scan.At < 75000 {
		for _, d := range scan.Devices {
			if !h.allowed(d.IP) {
				continue
			}
			if !validMAC(d.MAC) {
				d.MAC = ""
			}
			out = append(out, object{"ip": d.IP, "mac": d.MAC})
		}
	}
	return out
}

func (h *hub) handle(c *socket, a []any) {
	cmd, x, y := str(a[0]), arg(a, 1), arg(a, 2)
	id := h.clients[c]
	switch cmd {
	case "ping":
		c.send(nil)
	case "select":
		if h.sessions[str(x)] == nil {
			c.fail("Choose an available TV")
			return
		}
		h.clients[c] = str(x)
		h.sync(c)
		c.send(object{"selected": true})
	case "discover":
		c.send(object{"found": h.discovered()})
	case "add", "edit", "remove":
		if msg := h.change(c, cmd, x); msg != "" {
			c.fail(msg)
			return
		}
		h.syncAll()
		c.send(object{"saved": true})
	case "tv":
		args := array(y)
		if id != "" && id == str(x) && len(args) > 0 {
			h.sessions[id].command(c, str(args[0]), arg(args, 1), arg(args, 2))
		}
	default:
		if id == "default" {
			h.sessions[id].command(c, cmd, x, y)
		}
	}
}

func (h *hub) change(c *socket, cmd string, x any) string {
	registry := filepath.Join(h.dir, "devices.json")
	writeError := "Could not save TV list"
	if cmd == "remove" {
		s := h.sessions[str(x)]
		if s == nil {
			return "TV no longer available"
		}
		i := slices.Index(h.devices, s.d)
		next := slices.Delete(slices.Clone(h.devices), i, i+1)
		if save(registry, encode(next)) != nil {
			return writeError
		}
		h.devices = next
		delete(h.sessions, s.d.ID)
		s.stop()
		for peer, id := range h.clients {
			if id == s.d.ID {
				h.clients[peer] = ""
			}
		}
		return ""
	}
	v := obj(x)
	name := strings.TrimSpace(str(v["name"]))
	mac := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(str(v["mac"])), "-", ":"))
	if name == "" || len(utf16.Encode([]rune(name))) > 36 {
		return "Enter a TV name"
	}
	if mac != "" && !validMAC(mac) {
		return "Check the MAC address"
	}
	var existing *session
	if cmd == "edit" {
		existing = h.sessions[str(v["id"])]
		if existing == nil {
			return "TV no longer available"
		}
	}
	for _, d := range h.devices {
		if (existing == nil || existing.d != d) && mac != "" && strings.EqualFold(mac, d.MAC) {
			return "MAC already saved"
		}
	}
	if existing != nil {
		d := existing.d
		old := *d
		d.Name, d.MAC = name, mac
		if save(registry, encode(h.devices)) != nil {
			*d = old
			return writeError
		}
		return ""
	}
	if len(h.devices) >= 16 {
		return "Up to 16 TVs supported"
	}
	ip := str(v["ip"])
	if !h.allowed(ip) {
		return "Use an IPv4 address on the original TV’s /24 network"
	}
	for _, d := range h.devices {
		if d.IP == ip {
			return "TV already saved"
		}
	}
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return writeError
	}
	b[6] = b[6]&15 | 64
	b[8] = b[8]&63 | 128
	d := &device{fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:]), name, ip, mac}
	next := append(h.devices, d)
	if save(registry, encode(next)) != nil {
		return writeError
	}
	h.devices = next
	h.install(d)
	h.clients[c] = d.ID
	return ""
}
