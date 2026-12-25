// Host-network LG discovery and Wake-on-LAN relay. No pairing data or HTTP listener.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const target = "urn:lge-com:service:webos-second-screen:1"
const query = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: " + target + "\r\n\r\n"

type device struct {
	IP  string `json:"ip"`
	MAC string `json:"mac"`
}

func main() {
	dir := os.Getenv("DISCOVERY_DIR")
	if dir == "" {
		dir = "/discovery/results"
	}
	if value := os.Getenv("BROADCAST"); value != "" {
		broadcast, err := netip.ParseAddr(value)
		if err != nil || !broadcast.Is4() {
			log.Fatal("Invalid BROADCAST")
		}
		path := filepath.Join(dir, "wake.sock")
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			log.Fatal(err)
		}
		listener, err := net.Listen("unix", path)
		if err != nil {
			log.Fatal(err)
		}
		if err := os.Chmod(path, 0600); err != nil {
			log.Fatal(err)
		}
		go relay(listener, broadcast)
	}
	ticker := time.NewTicker(30 * time.Second)
	for {
		devices, err := scan()
		if err != nil {
			log.Print("SSDP unavailable: ", err)
		}
		if err := publish(dir, devices); err != nil {
			log.Fatal(err)
		}
		<-ticker.C
	}
}

func matches(packet string) bool {
	for _, line := range strings.Split(packet, "\n") {
		key, value, ok := strings.Cut(line, ":")
		if ok && strings.EqualFold(strings.TrimSpace(key), "st") && strings.EqualFold(strings.TrimSpace(value), target) {
			return true
		}
	}
	return false
}

func scan() ([]device, error) {
	devices := []device{}
	socket, err := net.ListenUDP("udp4", nil)
	if err != nil {
		return devices, err
	}
	defer socket.Close()
	if _, err = socket.WriteToUDP([]byte(query), &net.UDPAddr{IP: net.IPv4(239, 255, 255, 250), Port: 1900}); err != nil {
		return devices, err
	}
	if err = socket.SetReadDeadline(time.Now().Add(3 * time.Second)); err != nil {
		return devices, err
	}
	seen := map[string]bool{}
	var buf [65535]byte
	for len(devices) < 32 {
		n, peer, err := socket.ReadFromUDPAddrPort(buf[:])
		if os.IsTimeout(err) {
			break
		}
		if err != nil {
			return devices, err
		}
		ip := peer.Addr().String()
		if !seen[ip] && matches(string(buf[:n])) {
			seen[ip] = true
			devices = append(devices, device{IP: ip})
		}
	}
	arp, _ := os.ReadFile("/proc/net/arp")
	fillMACs(devices, string(arp))
	return devices, nil
}

func fillMACs(devices []device, arp string) {
	for _, line := range strings.Split(arp, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 || fields[2] != "0x2" {
			continue
		}
		for i, d := range devices {
			if d.IP == fields[0] && d.MAC == "" {
				devices[i].MAC = fields[3]
			}
		}
	}
}

func publish(dir string, devices []device) error {
	data, err := json.Marshal(struct {
		At      int64    `json:"at"`
		Devices []device `json:"devices"`
	}{time.Now().UnixMilli(), devices})
	if err != nil {
		return err
	}
	tmp := filepath.Join(dir, "scan.tmp")
	if err := os.WriteFile(tmp, data, 0644); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, "scan.json"))
}

func relay(listener net.Listener, broadcast netip.Addr) {
	slots := make(chan struct{}, 16)
	for {
		c, err := listener.Accept()
		if err != nil {
			log.Fatal(err)
		}
		select {
		case slots <- struct{}{}:
			go func() {
				defer func() { <-slots }()
				defer c.Close()
				c.SetReadDeadline(time.Now().Add(2500 * time.Millisecond))
				data, err := io.ReadAll(io.LimitReader(c, 11))
				if err == nil && len(data) <= 10 {
					io.WriteString(c, wake(data, broadcast))
				}
			}()
		default:
			c.Close()
		}
	}
}

// Older clients send only a MAC. Direct packets stay on the broadcast /24.
func directIP(data []byte, broadcast netip.Addr) netip.Addr {
	if len(data) == 10 && data[9] != 0 && data[9] != 255 {
		ip := netip.AddrFrom4([4]byte(data[6:]))
		if netip.PrefixFrom(broadcast, 24).Contains(ip) {
			return ip
		}
	}
	return netip.Addr{}
}

func wake(data []byte, broadcast netip.Addr) string {
	if (len(data) != 6 && len(data) != 10) || data[0]&1 != 0 || bytes.Equal(data[:6], make([]byte, 6)) {
		return "invalid MAC"
	}
	packet := append(bytes.Repeat([]byte{255}, 6), bytes.Repeat(data[:6], 16)...)
	socket, err := net.ListenUDP("udp4", nil)
	if err != nil {
		return "wake bind failed"
	}
	defer socket.Close()
	burst := func(ip netip.Addr, rounds int, interval time.Duration, ports ...uint16) string {
		sent := 0
		for i := 0; i < rounds; i++ {
			if i > 0 {
				time.Sleep(interval)
			}
			for _, port := range ports {
				if _, err := socket.WriteToUDPAddrPort(packet, netip.AddrPortFrom(ip, port)); err == nil {
					sent++
				}
			}
		}
		return fmt.Sprintf("%d/%d", sent, rounds*len(ports))
	}
	direct := directIP(data, broadcast)
	result := make(chan string, 1)
	if direct.IsValid() {
		go func() { result <- burst(direct, 6, time.Second, 9, 7) }()
	}
	reply := "broadcast " + burst(broadcast, 3, 300*time.Millisecond, 9)
	if direct.IsValid() {
		reply += " unicast " + <-result
	}
	log.Print("Wake ", reply)
	return reply
}
