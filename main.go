// Local classroom server. The teacher endpoints exist only on the loopback listener.
package main

import (
	"bufio"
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
	port := flag.Int("port", 80, "порт входа учеников (по умолчанию 80)")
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
	setPassword := flag.Bool("set-password", false, "задать пароль учителя через стандартный ввод")
	flag.Parse()
	if *setPassword {
		if err := os.MkdirAll(*data, 0700); err != nil {
			return err
		}
		fmt.Print("Новый пароль учителя (ввод виден): ")
		reader := bufio.NewScanner(os.Stdin)
		if !reader.Scan() {
			return errors.New("пароль не введён")
		}
		if err := (&school{dir: *data}).setPassword(strings.TrimSuffix(reader.Text(), "\r")); err != nil {
			return err
		}
		fmt.Println("Пароль сохранён.")
		return nil
	}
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
				if err = s.requireClass(grade); err != nil {
					return err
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
	if *ip != "" && (net.ParseIP(*ip).To4() == nil || !net.ParseIP(*ip).IsPrivate()) {
		return errors.New("укажите IPv4 локальной сети через -ip")
	}
	if _, err := os.Stat(filepath.Join(*data, "admin.key")); errors.Is(err, os.ErrNotExist) {
		return errors.New("сначала задайте пароль учителя: learn.exe -set-password")
	} else if err != nil {
		return err
	}
	// Keep the teacher panel on its original loopback address.
	adminPort := *port
	if adminPort == 80 {
		adminPort = 8080
	}
	loopback := net.JoinHostPort("127.0.0.1", strconv.Itoa(adminPort))
	teacher, err := net.Listen("tcp4", loopback)
	if err != nil {
		return fmt.Errorf("порт учителя %d занят или недоступен — %w", adminPort, err)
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
	adminURL := "http://" + loopback + "/admin"
	fmt.Println("\n  Панель учителя   ", adminURL)
	lans := lanManager{school: s, port: *port, sites: make(map[string]*site)}
	if !*local {
		lans.scan(*ip)
		if len(lans.sites) == 0 {
			fmt.Println("  Ожидание Wi-Fi или точки доступа…")
		}
	} else {
		fmt.Println("  Вход по сети выключен.")
	}
	server := httpServer(s.handler(true, loopback, nil))
	errs := make(chan error, 1)
	go func() { errs <- server.Serve(teacher) }()
	fmt.Println("  Локальные данные ", s.dir, "\n\n  Для остановки нажмите Ctrl+C.")
	if *browser {
		openBrowser(adminURL)
	}
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
running:
	for {
		select {
		case <-ticker.C:
			if !*local {
				lans.scan(*ip)
			}
		case <-ctx.Done():
			break running
		case err = <-errs:
			if errors.Is(err, http.ErrServerClosed) {
				err = nil
			}
			break running
		}
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	lans.shutdown(shutdown)
	_ = server.Shutdown(shutdown)
	return err
}
func main() {
	log.SetFlags(0)
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
