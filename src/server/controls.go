package main

import (
	"bytes"
	"fmt"
	"io"
	"log"
	"net"
	"net/url"
	"os"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf16"
)

const ime = "com.webos.service.ime/"
const power = "com.webos.service.tvpower/power/"
const apps = "com.webos.applicationManager/"

func (s *session) icon(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "http" || u.Host != s.host+":3000" || u.User != nil || !strings.HasPrefix(path.Clean(u.Path), "/resources/") {
		return ""
	}
	key := fmt.Sprintf("/icons/%s/%d", s.d.ID, len(s.icons))
	s.icons[key] = raw
	return "." + key
}

func (a *connection) setup() {
	clear(a.icons)
	v := a.state
	v["status"], v["close"], v["ime"] = "Connected", true, true
	a.retry = time.Second
	a.wakeUntil = time.Time{}
	a.offUntil = time.Time{}
	stop(a.offlineTimer)
	a.offlineTimer = nil
	a.request("system/getSystemInfo", nil, func(p object) { v["model"], _, _ = strings.Cut(str(p["modelName"]), ".") }, nil)
	a.subscribe("audio/getVolume", func(p object) {
		if nested := obj(p["volumeStatus"]); nested != nil {
			p = nested
		}
		v["volume"], v["output"], v["limit"] = p["volume"], str(p["soundOutput"]), 0
		if n, ok := integer(p["maxVolume"]); ok && v["output"] == "tv_speaker" && p["adjustVolume"] != false {
			v["limit"] = min(n, 100)
		}
		for _, k := range []string{"muteStatus", "muted", "mute"} {
			if b, ok := p[k].(bool); ok {
				v["mute"] = b
				break
			}
		}
	})
	a.subscribe("audio/getStatus", func(p object) {
		if m, ok := p["mute"].(bool); ok {
			v["mute"] = m
		}
	})
	a.subscribe(apps+"getForegroundAppInfo", func(p object) { v["app"] = str(p["appId"]) })
	a.subscribe(apps+"listLaunchPoints", func(p object) {
		items := array(p["launchPoints"])
		if items == nil {
			return
		}
		clear(a.icons)
		list := []object{}
		for _, item := range items {
			m := obj(item)
			id, title := str(m["id"]), str(m["title"])
			if id == "" || title == "" || m["visible"] == false {
				continue
			}
			app := object{"id": id, "title": title}
			if icon := a.icon(str(m["icon"])); icon != "" {
				app["icon"] = icon
			}
			list = append(list, app)
		}
		v["apps"] = list
	})
	a.subscribe("tv/getExternalInputList", func(p object) {
		list := []object{}
		for _, item := range array(p["devices"]) {
			m := obj(item)
			title := str(m["label"])
			if title == "" {
				title = str(m["id"])
			}
			input := object{"id": str(m["id"]), "title": title, "app": str(m["appId"])}
			if b, ok := m["connected"].(bool); ok {
				input["connected"] = b
			}
			list = append(list, input)
		}
		v["inputs"] = list
	})
	a.subscribe(ime+"registerRemoteKeyboard", func(p object) { v["focus"] = obj(p["currentWidget"])["focus"] == true })
	a.subscribe(power+"getPowerState", func(p object) {
		v["power"] = str(p["state"])
		switch v["power"] {
		case "Power Off", "Suspend", "Active Standby":
			if a.sleepTimer != nil {
				a.schedule(0, 0)
			}
		}
	})
	a.request("com.webos.service.networkinput/getPointerInputSocket", nil, func(p object) { a.openPointer(str(p["socketPath"])) }, nil)
}

func (a *connection) details() {
	a.detailsVersion++
	version := a.detailsVersion
	v := a.state
	v["pictureRows"], v["picture"], v["firmware"] = []object{}, "Reading…", "Reading…"
	a.publish()
	firmware := func(p object) {
		if version != a.detailsVersion {
			return
		}
		value := str(p["product_version"])
		if value == "" {
			value = "Unavailable"
		}
		v["firmware"] = value
	}
	a.request("com.webos.service.update/getCurrentSWInformation", nil, firmware, func() { firmware(nil) })
	// Unsupported picture keys fail the entire batch on some models.
	fields := []struct{ key, label string }{{"pictureMode", "Mode"}, {"backlight", "Panel light"}, {"brightness", "Brightness"}, {"contrast", "Contrast"}, {"energySaving", "Energy saving"}}
	remaining := len(fields)
	values := map[string]string{}
	for _, f := range fields {
		finish := func(p object) {
			if version != a.detailsVersion {
				return
			}
			switch x := obj(p["settings"])[f.key].(type) {
			case string:
				if strings.TrimSpace(x) != "" {
					values[f.key] = x
				}
			case float64:
				values[f.key] = fmt.Sprint(x)
			}
			remaining--
			rows := []object{}
			labels := []string{}
			for _, field := range fields {
				if value := values[field.key]; value != "" {
					rows = append(rows, object{"label": field.label, "value": value})
					labels = append(labels, field.label+" "+value)
				}
			}
			v["pictureRows"] = rows
			if len(labels) > 0 {
				v["picture"] = strings.Join(labels, " · ")
			} else if remaining == 0 {
				v["picture"] = "Unavailable"
			}
		}
		a.request("settings/getSystemSettings", object{"category": "picture", "keys": []string{f.key}}, finish, func() { finish(nil) })
	}
}

func (s *session) schedule(at int64, minutes int) {
	file := s.file + ".sleep"
	if at != 0 {
		if err := save(file, []byte(strconv.FormatInt(at, 10))); err != nil {
			log.Print(err)
			return
		}
	} else if err := os.Remove(file); err != nil && !os.IsNotExist(err) {
		log.Print(err)
	}
	stop(s.sleepTimer)
	stop(s.offlineTimer)
	s.sleepTimer, s.offlineTimer = nil, nil
	s.state["sleepAt"], s.state["sleepMinutes"] = at, minutes
	if at > 0 {
		var t *time.Timer
		t = s.h.after(time.Until(time.UnixMilli(at)), func() {
			if s.sleepTimer != t || s.h.sessions[s.d.ID] != s {
				return
			}
			s.schedule(0, 0)
			if s.state["status"] == "Connected" {
				s.offUntil = time.Now().Add(2 * time.Minute)
				s.current.request("system/turnOff", nil, nil, func() { log.Print("Sleep timer declined") })
			}
		})
		s.sleepTimer = t
	}
	s.publish()
}

func (s *session) wake() {
	if s.waking() || (!s.h.mock && s.d.MAC == "") {
		return
	}
	s.wakeUntil = time.Now().Add(45 * time.Second)
	s.retry = time.Second
	s.state["status"] = "Waking…"
	s.publish()
	if s.current != nil && s.current.tv == nil {
		s.current.shutdown()
	}
	if !s.h.mock {
		go sendWake(s.host, s.d.MAC)
	}
	if s.key != "" || s.h.mock {
		s.connect(false, nil)
	}
}

func sendWake(host, mac string) {
	m, err := net.ParseMAC(mac)
	ip := net.ParseIP(host).To4()
	if err != nil || len(m) != 6 || ip == nil {
		return
	}
	packet := append(bytes.Repeat([]byte{255}, 6), bytes.Repeat(m, 16)...)
	if udp, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: ip, Port: 9}); err == nil {
		udp.Write(packet)
		udp.Close()
	}
	conn, err := net.DialTimeout("unix", "/discovery/results/wake.sock", time.Second)
	if err != nil {
		log.Print("Wake relay unavailable: ", err)
		return
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(9 * time.Second))
	if _, err := conn.Write(append(m, ip...)); err != nil {
		log.Print(err)
		return
	}
	conn.(*net.UnixConn).CloseWrite()
	result, err := io.ReadAll(io.LimitReader(conn, 128))
	if err != nil {
		log.Print(err)
		return
	}
	log.Print("Wake ", string(result))
}

var buttons = strings.Fields("UP DOWN LEFT RIGHT ENTER HOME BACK EXIT MENU QMENU RED GREEN YELLOW BLUE 0 1 2 3 4 5 6 7 8 9")
var actions = map[string]string{
	"up": "audio/volumeUp", "down": "audio/volumeDown", "channelUp": "tv/channelUp", "channelDown": "tv/channelDown", "off": "system/turnOff",
	"play": "media.controls/play", "pause": "media.controls/pause", "stop": "media.controls/stop", "rewind": "media.controls/rewind", "fastForward": "media.controls/fastForward",
	"enter": ime + "sendEnterKey", "delete": ime + "deleteCharacters",
}

func integer(v any) (int, bool) { n, ok := v.(float64); return int(n), ok && float64(int(n)) == n }

func contains(items any, id string) bool {
	for _, item := range items.([]object) {
		if id != "" && item["id"] == id {
			return true
		}
	}
	return false
}

func (s *session) command(c *socket, cmd string, x, y any) {
	v := s.state
	n, ok := integer(x)
	if cmd == "pair" && v["status"] == "Pair TV" {
		s.connect(false, nil)
		return
	}
	if cmd == "wake" && (v["status"] == "Standby likely" || v["status"] == "Off or offline") {
		s.wake()
		return
	}
	if cmd == "sleep" && ok && n == 0 {
		s.schedule(0, 0)
		return
	}
	if v["status"] != "Connected" {
		return
	}
	a := s.current
	fail := func() {
		c.fail("TV declined " + cmd)
		switch cmd {
		case "close":
			v["close"] = false
		case "text", "delete", "enter":
			v["ime"] = false
		}
	}
	run := func(uri string, p object) { a.request(uri, p, nil, fail) }
	if uri := actions[cmd]; uri != "" {
		var payload object
		if cmd == "delete" {
			payload = object{"count": 1}
		}
		if cmd == "off" {
			s.schedule(0, 0)
			s.offUntil = time.Now().Add(2 * time.Minute)
		}
		run(uri, payload)
		return
	}
	switch cmd {
	case "refreshPairing":
		if s.key != "" {
			a.shutdown()
			v["pointer"] = false
			s.connect(false, c)
		}
	case "sleep":
		if ok && n >= 1 && n <= 180 {
			s.schedule(now()+int64(n)*60000, n)
		}
	case "extendSleep":
		at := v["sleepAt"].(int64)
		if left := at - now(); left > 0 && left <= 165*60000 {
			s.schedule(at+15*60000, 0)
		}
	case "volume":
		if limit := v["limit"].(int); ok && limit > 0 && n >= 0 && n <= limit {
			run("audio/setVolume", object{"volume": n})
		}
	case "soundOutput":
		switch str(x) {
		case "tv_speaker", "external_arc", "external_optical":
			run("com.webos.service.apiadapter/audio/changeSoundOutput", object{"output": x})
		}
	case "details":
		a.details()
	case "screenOff", "screenOn":
		op, state := "turnOnScreen", "Active"
		if cmd == "screenOff" {
			op, state = "turnOffScreen", "Screen Off"
		}
		a.request(power+op, nil, func(object) { v["power"] = state }, func() { c.fail("TV declined screen control. Try a navigation key to restore the picture.") })
	case "serviceMenu":
		run("system.launcher/launch", object{"id": "com.webos.app.factorywin", "params": object{"id": "executeFactory", "irKey": "inStart"}})
	case "settings":
		run("system.launcher/launch", object{"id": "com.palm.app.settings"})
	case "mute":
		run("audio/setMute", object{"mute": v["mute"] != true})
	case "text":
		if text, ok := x.(string); ok && len(utf16.Encode([]rune(text))) <= 2048 {
			run(ime+"insertText", object{"text": text, "replace": false})
		}
	case "input":
		if contains(v["inputs"], str(x)) {
			run("tv/switchInput", object{"inputId": x})
		}
	case "launch":
		if contains(v["apps"], str(x)) {
			run("system.launcher/launch", object{"id": x})
		}
	case "close":
		if str(x) != "" && x == v["app"] && v["close"] == true {
			run("system.launcher/close", object{"id": x})
		}
	default:
		if a.pointer == nil {
			return
		}
		switch {
		case slices.Contains(buttons, cmd):
			a.pointer.raw([]byte("type:button\nname:" + cmd + "\n\n"))
		case cmd == "click":
			a.pointer.raw([]byte("type:click\n\n"))
		case cmd == "move" || cmd == "scroll":
			dy, valid := integer(y)
			if !ok || !valid || n < -500 || n > 500 || dy < -500 || dy > 500 {
				return
			}
			extra := ""
			if cmd == "move" {
				extra = "\ndown:0"
			}
			a.pointer.raw([]byte(fmt.Sprintf("type:%s\ndx:%d\ndy:%d%s\n\n", cmd, n, dy, extra)))
		}
	}
}
