package main

import (
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDiscovery(t *testing.T) {
	if !matches("HTTP/1.1 200 OK\r\nSt: "+strings.ToUpper(target)+"\r\n") || matches("USN: "+target) || matches("ST: "+target+"0") {
		t.Fatal("incorrect SSDP target match")
	}
	devices := []device{{IP: "192.168.0.2"}, {IP: "192.168.0.3"}}
	fillMACs(devices, "192.168.0.2 0x1 0x2 02:00:00:00:00:01 * eth0\n192.168.0.3 0x1 0x0 00:00:00:00:00:00 * eth0")
	if devices[0].MAC != "02:00:00:00:00:01" || devices[1].MAC != "" {
		t.Fatal(devices)
	}
	dir := t.TempDir()
	if err := publish(dir, []device{}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "scan.json"))
	if err != nil || !strings.Contains(string(data), `"devices":[]`) {
		t.Fatal(string(data), err)
	}
}

func TestWakeScope(t *testing.T) {
	lan := netip.MustParseAddr("192.168.0.255")
	mac := []byte{2, 0, 0, 0, 0, 1}
	for _, ip := range []string{"192.168.0.0", "192.168.0.255", "192.168.1.1", "192.168.0.254"} {
		got := directIP(append(mac, netip.MustParseAddr(ip).AsSlice()...), lan)
		if got.IsValid() != (ip == "192.168.0.254") {
			t.Fatal(ip, got)
		}
	}
}
