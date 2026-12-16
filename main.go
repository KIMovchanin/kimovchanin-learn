// Local classroom server. The teacher endpoints exist only on the loopback listener.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

func selectLAN(preferred string) (*net.IPNet, error) {
	if preferred != "" && net.ParseIP(preferred).To4() == nil {
		return nil, errors.New("укажите локальный IPv4 через -ip")
	}
	var route string
	// UDP connect only asks the OS for its preferred route. No packets are sent.
	if c, err := net.Dial("udp4", "192.0.2.1:80"); err == nil {
		route = c.LocalAddr().(*net.UDPAddr).IP.String()
		c.Close()
	}
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	var best *net.IPNet
	bestScore := -1
	for _, nic := range ifaces {
		if nic.Flags&net.FlagUp == 0 || nic.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := nic.Addrs()
		for _, addr := range addrs {
			n, ok := addr.(*net.IPNet)
			if !ok || n.IP.To4() == nil || !n.IP.IsPrivate() {
				continue
			}
			if preferred != "" {
				if n.IP.String() == preferred {
					return n, nil
				}
				continue
			}
			score := 0
			if n.IP.String() == route {
				score += 10
			}
			name := strings.ToLower(nic.Name)
			if strings.Contains(name, "wi-fi") || strings.Contains(name, "wlan") {
				score += 3
			}
			if strings.HasPrefix(name, "ethernet") {
				score++
			}
			if score > bestScore {
				best = n
				bestScore = score
			}
		}
	}
	if preferred != "" {
		return nil, errors.New("указанный локальный адрес не найден")
	}
	return best, nil
}

func openBrowser(address string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", address)
	case "darwin":
		cmd = exec.Command("open", address)
	default:
		cmd = exec.Command("xdg-open", address)
	}
	if err := cmd.Start(); err != nil {
		log.Print("Откройте панель по ссылке выше.")
	}
}

func run() error {
	port := flag.Int("port", 8080, "порт сервера")
	local := flag.Bool("local", false, "только на этом компьютере")
	ip := flag.String("ip", "", "IPv4 школьной сети (по умолчанию выбор автоматический)")
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	data := flag.String("data", filepath.Join(filepath.Dir(executable), "data"), "папка базы данных и заданий")
	browser := flag.Bool("open", true, "открыть панель учителя в браузере")
	initOnly := flag.Bool("init", false, "подготовить базу и загрузить работы без запуска сайта")
	roster := flag.Bool("roster", false, "при -init добавить списки классов из JSON на стандартном вводе")
	flag.Parse()
	if *roster && !*initOnly {
		return errors.New("для загрузки списков укажите -init")
	}
	if *initOnly {
		s, err := openSchool(*data)
		if err != nil {
			return err
		}
		defer s.db.Close()
		if err = s.loadFiles(); err != nil {
			return err
		}
		if *roster {
			var classes map[int][]string
			if err = parseJSON(os.Stdin, &classes); err != nil {
				return errors.New("проверьте JSON со списками классов")
			}
			for grade, names := range classes {
				if grade < 4 || grade > 11 {
					return errors.New("классы должны быть в диапазоне 4–11")
				}
				n, err := s.addStudents(grade, names)
				if err != nil {
					return err
				}
				fmt.Printf("%d класс — добавлено %d\n", grade, n)
			}
		}
		fmt.Println("База готова.")
		return nil
	}
	if *port < 1 || *port > 65535 {
		return errors.New("неверный порт")
	}
	var network *net.IPNet
	if !*local {
		network, err = selectLAN(*ip)
		if err != nil {
			return err
		}
	}
	loopback := net.JoinHostPort("127.0.0.1", strconv.Itoa(*port))
	teacher, err := net.Listen("tcp4", loopback)
	if err != nil {
		return fmt.Errorf("порт %d занят или недоступен — %w", *port, err)
	}
	defer teacher.Close()
	s, err := openSchool(*data)
	if err != nil {
		return err
	}
	defer s.db.Close()
	if err = s.loadFiles(); err != nil {
		return fmt.Errorf("не удалось загрузить работы — %w", err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	errs := make(chan error, 2)
	var servers []*http.Server
	serve := func(l net.Listener, admin bool) {
		server := &http.Server{Handler: s.handler(admin, l.Addr().String(), network), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, WriteTimeout: 20 * time.Second, IdleTimeout: 75 * time.Second, MaxHeaderBytes: 16384}
		servers = append(servers, server)
		go func() { errs <- server.Serve(l) }()
	}
	if network != nil {
		address := net.JoinHostPort(network.IP.String(), strconv.Itoa(*port))
		lan, err := net.Listen("tcp4", address)
		if err != nil {
			return fmt.Errorf("не удалось открыть адрес для учеников — %w", err)
		}
		defer lan.Close()
		s.lanURL = "http://" + address + "/"
		serve(lan, false)
	}
	serve(teacher, true)
	adminURL := "http://" + loopback + "/admin"
	fmt.Println("\n  Панель учителя   ", adminURL)
	if s.lanURL != "" {
		fmt.Println("  Вход учеников    ", s.lanURL)
	} else {
		fmt.Println("  Доступ по сети выключен. Подключитесь к школьной сети и перезапустите сервер.")
	}
	fmt.Println("  Локальные данные ", s.dir, "\n\n  Для остановки нажмите Ctrl+C.")
	if *browser {
		openBrowser(adminURL)
	}
	select {
	case <-ctx.Done():
	case err = <-errs:
		if errors.Is(err, http.ErrServerClosed) {
			err = nil
		}
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for _, server := range servers {
		_ = server.Shutdown(shutdown)
	}
	return err
}
func main() {
	log.SetFlags(0)
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
