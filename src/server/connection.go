package main

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

// A slow peer cannot block the event loop. Drop the connection on overflow
// so a reconnect gets a complete snapshot instead of silently losing commands.
type socket struct {
	conn  *websocket.Conn
	queue chan []byte
	done  chan struct{}
	once  sync.Once
}

func newSocket(conn *websocket.Conn) *socket {
	s := &socket{conn: conn, queue: make(chan []byte, 128), done: make(chan struct{})}
	go s.write()
	return s
}

func (s *socket) close() {
	if s != nil {
		s.once.Do(func() { close(s.done); s.conn.Close() })
	}
}

func (s *socket) write() {
	defer s.close()
	for {
		select {
		case <-s.done:
			return
		case b := <-s.queue:
			s.conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if s.conn.WriteMessage(websocket.TextMessage, b) != nil {
				return
			}
		}
	}
}

func (s *socket) raw(data []byte) {
	select {
	case <-s.done:
		return
	case s.queue <- data:
	default:
		s.close()
	}
}

func (s *socket) send(v any) { s.raw(encode(v)) }

func (s *socket) fail(msg string) { s.send(object{"error": msg}) }

type session struct {
	h                                    *hub
	d                                    *device
	state                                object
	host, file, key, pin, previous       string
	icons                                map[string]string
	current                              *connection
	retry                                time.Duration
	offUntil, wakeUntil                  time.Time
	retryTimer, sleepTimer, offlineTimer *time.Timer
	detailsVersion                       int
}

type connection struct {
	*session
	tv, pointer                 *socket
	cancel                      context.CancelFunc
	refresh                     *socket
	pairing, registered, prompt bool
	fingerprint                 string
	deadline                    *time.Timer
	seq                         int
	pending                     map[string]*job
}

type job struct {
	success func(object)
	fail    func()
	timer   *time.Timer
}

func (h *hub) install(d *device) {
	name := d.ID + ".key"
	if d.ID == "default" {
		name = "key"
	}
	file := filepath.Join(h.dir, name)
	s := &session{h: h, d: d, file: file, key: read(file), pin: read(file + ".tls"), host: d.IP, retry: time.Second, icons: map[string]string{}}
	if h.mock {
		s.host = "127.0.0.1"
	}
	h.sessions[d.ID] = s
	s.state = object{
		"pairingError": "", "status": "Pair TV",
		"volume": nil, "mute": false, "output": "", "limit": 0,
		"sleepAt": int64(0), "sleepMinutes": 0,
		"model": "", "firmware": "", "webOS": "", "picture": "", "pictureRows": []object{},
		"app": "", "apps": []object{}, "inputs": []object{},
		"pointer": false, "focus": false, "power": "", "close": true, "ime": true,
	}
	if s.key != "" {
		s.state["status"] = "Connecting"
	}
	if raw := read(file + ".sleep"); raw != "" {
		at, _ := strconv.ParseInt(raw, 10, 64)
		if at > now() && at <= now()+180*60000 {
			s.schedule(at, 0)
		} else {
			os.Remove(file + ".sleep")
		}
	}
	if s.key != "" || (h.mock && d.ID == "default") {
		s.connect(false, nil)
	}
}

func (s *session) publish() {
	status := str(s.state["status"])
	for c, id := range s.h.clients {
		if status != s.previous || id == s.d.ID {
			s.h.sync(c)
		}
	}
	s.previous = status
}

func stop(t *time.Timer) {
	if t != nil {
		t.Stop()
	}
}

func (s *session) stop() {
	stop(s.retryTimer)
	stop(s.sleepTimer)
	stop(s.offlineTimer)
	if s.current != nil {
		s.current.shutdown()
	}
	for _, suffix := range []string{"", ".tls", ".sleep"} {
		if err := os.Remove(s.file + suffix); err != nil && !os.IsNotExist(err) {
			log.Print(err)
		}
	}
}

func (s *session) waking() bool { return time.Now().Before(s.wakeUntil) }

func (s *session) connect(legacy bool, refresh *socket) {
	if s.current != nil || s.h.sessions[s.d.ID] != s {
		return
	}
	stop(s.retryTimer)
	s.retryTimer = nil
	status := s.state["status"]
	pairing := refresh != nil || s.key == "" || status == "Pair TV" || status == "Pairing"
	ctx, cancel := context.WithCancel(context.Background())
	a := &connection{session: s, cancel: cancel, refresh: refresh, pairing: pairing, pending: map[string]*job{}}
	s.current = a
	s.state["pairingError"] = ""
	timeout := 4500 * time.Millisecond
	switch {
	case s.waking():
		s.state["status"] = "Waking…"
		timeout = 1200 * time.Millisecond
	case pairing:
		s.state["status"] = "Pairing"
	case status != "Standby likely" && status != "Off or offline":
		s.state["status"] = "Connecting"
	}
	s.publish()
	secure := s.pin != "" || (!legacy && s.key == "")
	port := "3000"
	if secure {
		port = "3001"
	}
	if s.h.mock {
		port = "39001"
		if s.d.IP != s.h.primary {
			port = "39002"
		}
		secure = s.pin != "" || (port == "39002" && os.Getenv("MOCK_TLS_DIR") != "")
	}
	scheme := "ws"
	if secure {
		scheme = "wss"
	}
	address := scheme + "://" + s.host + ":" + port + "/"
	pin := s.pin
	go func() {
		conn, fp, err := dial(ctx, address, pin, timeout)
		s.h.events <- func() {
			if s.current != a {
				if conn != nil {
					conn.Close()
				}
				return
			}
			if errors.Is(err, errPin) {
				a.disconnect("TV certificate changed. Verify the TV before removing and adding it again.")
				return
			}
			if err != nil {
				if !s.h.mock && secure && s.pin == "" && s.key == "" {
					a.shutdown()
					s.connect(true, nil)
					return
				}
				a.disconnect("")
				return
			}
			a.fingerprint = fp
			a.tv = newSocket(conn)
			a.register()
			go a.listen(a.tv)
		}
	}()
}

var errPin = errors.New("TV certificate changed")

func dial(ctx context.Context, address, pin string, timeout time.Duration) (*websocket.Conn, string, error) {
	fp := ""
	// LG TVs present self-signed certificates. Trust the first approved pairing
	// and verify the stored Node-compatible fingerprint before sending a key.
	d := websocket.Dialer{HandshakeTimeout: timeout, TLSClientConfig: &tls.Config{
		InsecureSkipVerify: true,
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return errPin
			}
			fp = fmt.Sprintf("% X", sha256.Sum256(cs.PeerCertificates[0].Raw))
			fp = strings.ReplaceAll(fp, " ", ":")
			if pin != "" && fp != pin {
				return errPin
			}
			return nil
		},
	}}
	conn, resp, err := d.DialContext(ctx, address, nil)
	if resp != nil {
		resp.Body.Close()
	}
	if err != nil {
		return nil, "", err
	}
	conn.SetReadLimit(4 << 20)
	return conn, fp, nil
}

const permissions = `
LAUNCH LAUNCH_WEBAPP APP_TO_APP CLOSE TEST_OPEN
TEST_PROTECTED CONTROL_AUDIO CONTROL_DISPLAY CONTROL_INPUT_JOYSTICK CONTROL_INPUT_MEDIA_RECORDING
CONTROL_INPUT_MEDIA_PLAYBACK CONTROL_INPUT_TV CONTROL_POWER CONTROL_TV_SCREEN READ_APP_STATUS
READ_CURRENT_CHANNEL READ_INPUT_DEVICE_LIST READ_NETWORK_STATE READ_RUNNING_APPS READ_TV_CHANNEL_LIST
WRITE_NOTIFICATION_TOAST READ_POWER_STATE READ_COUNTRY_INFO CONTROL_INPUT_TEXT CONTROL_MOUSE_AND_KEYBOARD
READ_INSTALLED_APPS READ_SETTINGS
`

func (a *connection) register() {
	payload := object{
		"pairingType": "PROMPT", "forcePairing": a.refresh != nil,
		"manifest": object{"manifestVersion": 1, "appVersion": "1.0", "permissions": strings.Fields(permissions)},
	}
	if a.refresh == nil && a.key != "" {
		payload["client-key"] = a.key
	}
	a.tv.send(object{"type": "register", "id": "register_0", "payload": payload})
	a.deadline = a.h.after(45*time.Second, func() {
		if !a.registered {
			a.disconnect("")
		}
	})
	if a.waking() {
		a.h.after(6*time.Second, func() {
			if !a.registered && !a.prompt {
				a.disconnect("")
			}
		})
	}
}

func (a *connection) listen(tv *socket) {
	conn := tv.conn
	defer tv.close()
	conn.SetReadDeadline(time.Now().Add(30 * time.Second))
	conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(30 * time.Second)) })
	go func() {
		tick := time.NewTicker(15 * time.Second)
		defer tick.Stop()
		for {
			select {
			case <-tv.done:
				return
			case <-tick.C:
				if conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(3*time.Second)) != nil {
					tv.close()
					return
				}
			}
		}
	}()
	for {
		_, data, err := conn.ReadMessage()
		if err != nil {
			a.h.events <- func() {
				msg := ""
				if !a.registered && (a.pairing || a.prompt) && strings.Contains(err.Error(), "Try Again Later") {
					msg = "TV is busy or starting up. Wait a moment and retry."
				}
				a.disconnect(msg)
			}
			return
		}
		var m object
		if json.Unmarshal(data, &m) == nil {
			a.h.events <- func() {
				if a.current == a {
					a.message(m)
				}
			}
		}
	}
}

func (a *connection) shutdown() {
	a.current = nil
	a.cancel()
	stop(a.deadline)
	a.tv.close()
	a.pointer.close()
	for _, j := range a.pending {
		stop(j.timer)
	}
	clear(a.pending)
}

func (a *connection) disconnect(failure string) {
	if a.current != a {
		return
	}
	a.shutdown()
	s := a.session
	if !a.registered && (a.pairing || a.prompt) && failure == "" {
		switch {
		case a.prompt:
			failure = "Pairing expired or was declined. Tap Pair TV to retry."
		case a.tv != nil:
			failure = "TV closed the connection. Check mobile control settings and retry."
		default:
			failure = "No response. Turn on the TV and check its IP address."
		}
	}
	if s.sleepTimer != nil && s.offlineTimer == nil {
		var t *time.Timer
		t = s.h.after(time.Minute, func() {
			if s.offlineTimer == t && s.h.sessions[s.d.ID] == s {
				s.schedule(0, 0)
			}
		})
		s.offlineTimer = t
	}
	v := s.state
	v["pairingError"] = failure
	v["volume"], v["limit"], v["output"], v["pointer"], v["focus"], v["power"], v["app"] = nil, 0, "", false, false, "", ""
	if a.refresh != nil && !a.registered {
		a.refresh.fail("Refresh failed. Retrying saved pairing.")
		v["status"] = "Connecting"
		s.connect(false, nil)
		return
	}
	delay := min(s.retry*2, 15*time.Second)
	switch {
	case s.key == "" || failure != "":
		v["status"] = "Pair TV"
		s.publish()
		return
	case s.waking():
		v["status"] = "Waking…"
		delay = 400 * time.Millisecond
	case time.Now().Before(s.offUntil):
		v["status"] = "Standby likely"
	default:
		v["status"] = "Off or offline"
	}
	if !s.waking() {
		s.retry = delay
	}
	s.publish()
	var t *time.Timer
	t = s.h.after(delay, func() {
		if s.retryTimer == t {
			s.connect(false, nil)
		}
	})
	s.retryTimer = t
}

func (a *connection) message(m object) {
	p := obj(m["payload"])
	id := str(m["id"])
	switch {
	case m["type"] == "hello":
		a.state["webOS"] = str(p["deviceOSReleaseVersion"])
	case m["type"] == "registered" && !a.registered:
		key := str(p["client-key"])
		if key == "" && (a.refresh != nil || a.key == "") {
			a.disconnect("")
			return
		}
		if key != "" {
			if a.fingerprint != "" && a.pin == "" {
				if save(a.file+".tls", []byte(a.fingerprint)) != nil {
					a.disconnect("Cannot save certificate")
					return
				}
				a.pin = a.fingerprint
			}
			if key != a.key {
				if save(a.file, []byte(key)) != nil {
					a.disconnect("Cannot save pairing")
					return
				}
				a.key = key
			}
		}
		stop(a.deadline)
		a.registered = true
		a.state["webOS"] = ""
		a.tv.send(object{"type": "hello", "id": "hello"})
		a.setup()
		if a.refresh != nil {
			a.refresh.send(object{"notice": "Pairing refreshed for " + a.d.Name})
			a.refresh = nil
		}
	case id == "register_0" && !a.registered:
		a.prompt = true
		if m["type"] == "error" {
			a.disconnect("TV rejected pairing. Check mobile control settings and retry.")
			return
		}
		a.state["status"] = "Accept on TV"
	default:
		j := a.pending[id]
		if j == nil {
			return
		}
		failed := m["type"] == "error" || p["returnValue"] == false
		if failed || j.timer != nil {
			stop(j.timer)
			delete(a.pending, id)
		}
		if failed {
			if j.fail != nil {
				j.fail()
			}
		} else if j.success != nil {
			j.success(p)
		}
	}
	a.publish()
}

func (a *connection) request(uri string, p object, success func(object), fail func()) {
	a.issue("request", uri, p, success, fail)
}

func (a *connection) subscribe(uri string, success func(object)) {
	a.issue("subscribe", uri, nil, success, nil)
}

func (a *connection) issue(kind, uri string, p object, success func(object), fail func()) {
	a.seq++
	id := strconv.Itoa(a.seq)
	j := &job{success: success, fail: fail}
	a.pending[id] = j
	if kind == "request" {
		j.timer = a.h.after(8*time.Second, func() {
			if a.current != a || a.pending[id] != j {
				return
			}
			delete(a.pending, id)
			if fail != nil {
				fail()
				a.publish()
			}
		})
	}
	if p == nil {
		p = object{}
	}
	a.tv.send(object{"id": id, "type": kind, "uri": "ssap://" + uri, "payload": p})
}

func (a *connection) openPointer(address string) {
	u, err := url.Parse(address)
	if err != nil || u.User != nil || u.Hostname() != a.host || (u.Scheme != "ws" && u.Scheme != "wss") {
		return
	}
	// A secure pointer on the same SSAP endpoint must present the same pin.
	pin := ""
	if u.Scheme == "wss" && (u.Port() == "3001" || a.h.mock) {
		pin = a.pin
	}
	go func() {
		conn, _, err := dial(context.Background(), address, pin, 5*time.Second)
		a.h.events <- func() {
			if a.current != a {
				if conn != nil {
					conn.Close()
				}
				return
			}
			if err != nil {
				a.disconnect("")
				return
			}
			a.pointer = newSocket(conn)
			a.state["pointer"] = true
			a.publish()
			go func() {
				for {
					if _, _, err := conn.ReadMessage(); err != nil {
						break
					}
				}
				a.h.events <- func() { a.disconnect("") }
			}()
		}
	}()
}
