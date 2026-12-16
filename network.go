package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

type accessPoint struct {
	Label    string `json:"label"`
	Address  string `json:"address"`
	URL      string `json:"url"`
	Fallback bool   `json:"fallback,omitempty"`
}
type connections struct {
	mu     sync.RWMutex
	points []accessPoint
}

func (c *connections) list() []accessPoint {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return append([]accessPoint{}, c.points...)
}
func (c *connections) set(points []accessPoint) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if slices.Equal(points, c.points) {
		return
	}
	c.points = points
	if len(points) == 0 {
		fmt.Println("  Ожидание Wi-Fi или точки доступа…")
	}
	for _, p := range points {
		fmt.Printf("  %s — %s\n", p.Label, p.Address)
		if p.Fallback {
			fmt.Println("  Порт 80 занят. Запишите адрес вместе с номером порта.")
		}
	}
}

type classroomLAN struct {
	label  string
	subnet *net.IPNet
}

func classify(name, description string, wireless bool, ip string) string {
	desc := strings.ToLower(name + " " + description)
	has := func(fragments ...string) bool {
		for _, f := range fragments {
			if strings.Contains(desc, f) {
				return true
			}
		}
		return false
	}
	if has("wi-fi direct", "hotspot", "хот-спот", "hosted network") || strings.Contains(name, "*") && wireless {
		return "Хотспот"
	}
	if has("virtualbox", "vmware", "vethernet", "hyper-v", "wsl", "host-only", "wireguard", "tailscale", "vpn", "tunnel", "docker", "virbr", "veth", "loopback", "tap-windows", "zerotier") {
		return ""
	}
	if ip == "192.168.137.1" && strings.Contains(name, "*") {
		return "Хотспот"
	}
	if wireless || has("wi-fi", "wifi", "беспровод", "wlan", "wireless lan") || strings.HasPrefix(name, "wl") {
		return "Wi-Fi"
	}
	if has("ethernet") || strings.HasPrefix(name, "en") || strings.HasPrefix(name, "eth") {
		return "Локальная сеть"
	}
	return ""
}

func findLANs(preferred string) ([]classroomLAN, error) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var result []classroomLAN
	for _, nic := range ifaces {
		if nic.Flags&net.FlagUp == 0 || nic.Flags&net.FlagLoopback != 0 {
			continue
		}
		desc, wifi := adapterDetails(nic)
		addrs, _ := nic.Addrs()
		for _, addr := range addrs {
			n, ok := addr.(*net.IPNet)
			if !ok || n.IP.To4() == nil || !n.IP.IsPrivate() {
				continue
			}
			address := n.IP.String()
			if seen[address] || (preferred != "" && preferred != address) {
				continue
			}
			label := classify(nic.Name, desc, wifi, address)
			if label == "" && preferred == "" {
				continue
			}
			if label == "" {
				label = "Локальная сеть"
			}
			result = append(result, classroomLAN{label, n})
			seen[address] = true
		}
	}
	priority := map[string]int{"Wi-Fi": 0, "Хотспот": 1, "Локальная сеть": 2}
	slices.SortStableFunc(result, func(a, b classroomLAN) int {
		if a.label != b.label {
			return priority[a.label] - priority[b.label]
		}
		return strings.Compare(a.subnet.IP.String(), b.subnet.IP.String())
	})
	return result, nil
}

func httpServer(h http.Handler) *http.Server {
	return &http.Server{Handler: h, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 75 * time.Second, MaxHeaderBytes: 16384}
}

type site struct {
	server *http.Server
	subnet string
	point  accessPoint
	exited chan struct{}
}

// Only this manager owns the listeners. The HTTP handlers see read-only snapshots.
type lanManager struct {
	school *school
	port   int
	sites  map[string]*site
}

func (m *lanManager) start(lan classroomLAN) (*site, error) {
	ip := lan.subnet.IP.String()
	bind := net.JoinHostPort(ip, strconv.Itoa(m.port))
	listener, err := net.Listen("tcp4", bind)
	fallback := err != nil && m.port == 80
	if fallback {
		bind = net.JoinHostPort(ip, "8080")
		listener, err = net.Listen("tcp4", bind)
	}
	if err != nil {
		return nil, err
	}
	display := bind
	if strings.HasSuffix(bind, ":80") {
		display = ip
	}
	entry := &site{server: httpServer(m.school.handler(false, bind, lan.subnet)), subnet: lan.subnet.String(), point: accessPoint{lan.label, display, "http://" + display + "/", fallback}, exited: make(chan struct{})}
	go func() {
		defer close(entry.exited)
		if err := entry.server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("%s — %v", ip, err)
		}
	}()
	return entry, nil
}

func (m *lanManager) refresh(lans []classroomLAN) {
	keep := map[string]string{}
	for _, n := range lans {
		keep[n.subnet.IP.String()] = n.subnet.String()
	}
	for ip, st := range m.sites {
		if keep[ip] == st.subnet {
			select {
			case <-st.exited:
			default:
				continue
			}
		}
		_ = st.server.Close()
		delete(m.sites, ip)
	}
	points := make([]accessPoint, 0, len(lans))
	for _, n := range lans {
		ip := n.subnet.IP.String()
		if m.sites[ip] == nil {
			st, err := m.start(n)
			if err != nil {
				log.Printf("Не удалось подключить %s — %v", n.label, err)
				continue
			}
			m.sites[ip] = st
		}
		points = append(points, m.sites[ip].point)
	}
	m.school.networks.set(points)
}
func (m *lanManager) shutdown(ctx context.Context) {
	for _, entry := range m.sites {
		_ = entry.server.Shutdown(ctx)
	}
}

func (m *lanManager) scan(ip string) {
	lans, err := findLANs(ip)
	if err != nil {
		log.Printf("Проверка сети — %v", err)
		return
	}
	m.refresh(lans)
}
