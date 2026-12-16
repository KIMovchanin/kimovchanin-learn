package main

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// A code authorizes one identity for the current clock minute. A session
// remains usable across rotations, but only in the tab that obtained it.
const pinAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const teacherIdentity = "@teacher"

type session struct {
	identity string
	expires  time.Time
}
type access struct {
	mu       sync.Mutex
	minute   int64
	pins     map[string]string
	used     map[string]bool
	failures map[string]int
	sessions map[string]session
}

func (a *access) rotate(now time.Time) {
	if a.pins != nil && a.minute == now.Unix()/60 {
		return
	}
	a.minute = now.Unix() / 60
	a.pins = make(map[string]string)
	a.used = make(map[string]bool)
	a.failures = make(map[string]int)
	if a.sessions == nil {
		a.sessions = make(map[string]session)
	}
	for key, sess := range a.sessions {
		if !now.Before(sess.expires) {
			delete(a.sessions, key)
		}
	}
}

func (a *access) codes(people []Student, now time.Time) response {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.rotate(now)
	result := make(map[string]string, len(people))
	for _, st := range people {
		if st.Archived {
			continue
		}
		for a.pins[st.ID] == "" {
			var raw [6]byte
			rand.Read(raw[:])
			for i, b := range raw {
				raw[i] = pinAlphabet[b&31]
			}
			code := string(raw[:])
			if strings.ContainsAny(code, pinAlphabet[:24]) && strings.ContainsAny(code, pinAlphabet[24:]) && !a.used[code] {
				a.used[code] = true
				a.pins[st.ID] = code
			}
		}
		result[st.ID] = a.pins[st.ID]
	}
	return response{"codes": result, "remaining": 60000 - now.UnixMilli()%60000}
}

func (a *access) create(id string, now time.Time) string {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.rotate(now)
	token := rand.Text()
	a.sessions[token] = session{id, now.Add(8 * time.Hour)}
	return token
}
func bearer(r *http.Request) string {
	key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return ""
	}
	return key
}
func (a *access) valid(r *http.Request, id string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	sess, ok := a.sessions[bearer(r)]
	return ok && sess.identity == id && time.Now().Before(sess.expires)
}
func (a *access) logout(r *http.Request) (any, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.sessions, bearer(r))
	return nil, nil
}

func (a *access) guard(teacher bool, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := teacherIdentity
		if !teacher {
			id = r.PathValue("student")
		}
		if (!teacher && id == teacherIdentity) || !a.valid(r, id) {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusUnauthorized)
			fmt.Fprint(w, `{"error":"Войдите ещё раз."}`)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// Throttle guesses per source, without locking out an entire classroom.
func (a *access) allow(r *http.Request, teacher bool, now time.Time) (string, error) {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	if teacher {
		host = "teacher:" + host
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.rotate(now)
	if a.failures[host] >= 10 {
		return "", problem{429, "Слишком много попыток. Подождите до следующей минуты."}
	}
	a.failures[host]++
	return host, nil
}
func (a *access) success(host, id string) response {
	a.mu.Lock()
	delete(a.failures, host)
	a.mu.Unlock()
	return response{"token": a.create(id, time.Now())}
}

func (s *school) studentLogin(r *http.Request) (any, error) {
	var input struct {
		PIN string `json:"pin"`
	}
	if err := decode(r, &input); err != nil {
		return nil, err
	}
	now := time.Now()
	id := r.PathValue("student")
	host, err := s.access.allow(r, false, now)
	if err != nil {
		return nil, err
	}
	pin := strings.ToUpper(strings.TrimSpace(input.PIN))
	s.access.mu.Lock()
	expected := s.access.pins[id]
	s.access.mu.Unlock()
	if expected == "" || subtle.ConstantTimeCompare([]byte(pin), []byte(expected)) != 1 {
		return nil, problem{401, "PIN неверный или уже сменился. Уточните код у учителя."}
	}
	var ok bool
	if err = s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM students WHERE id=? AND archived=0)", id).Scan(&ok); err != nil {
		return nil, err
	}
	if !ok {
		return nil, errNoRows
	}
	return s.access.success(host, id), nil
}

// The salted verifier lives alongside the local database, never in web assets.
func passwordHash(password string, salt []byte) ([]byte, error) {
	return pbkdf2.Key(sha256.New, password, salt, 600000, 32)
}
func (s *school) setPassword(password string) error {
	if len(password) < 8 || len(password) > 256 {
		return invalid("Пароль должен содержать от 8 до 256 байт")
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	hash, err := passwordHash(password, salt)
	if err != nil {
		return err
	}
	path := filepath.Join(s.dir, "admin.key")
	tmp, err := os.CreateTemp(s.dir, "admin-*.key")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.WriteString(base32.StdEncoding.EncodeToString(append(salt, hash...)))
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), path)
}
func (s *school) teacherLogin(r *http.Request) (any, error) {
	var input struct {
		Password string `json:"password"`
	}
	if err := decode(r, &input); err != nil {
		return nil, err
	}
	host, err := s.access.allow(r, true, time.Now())
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, "admin.key"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, invalid("Задайте пароль в окне сервера командой learn.exe -set-password.")
	}
	if err != nil {
		return nil, err
	}
	credential, err := base32.StdEncoding.DecodeString(string(raw))
	if err != nil || len(credential) != 48 {
		return nil, errors.New("повреждён файл пароля учителя")
	}
	if len(input.Password) > 256 {
		return nil, invalid("Слишком длинный пароль")
	}
	hash, err := passwordHash(input.Password, credential[:16])
	if err != nil {
		return nil, err
	}
	if subtle.ConstantTimeCompare(hash, credential[16:]) != 1 {
		return nil, problem{401, "Неверный пароль"}
	}
	return s.access.success(host, teacherIdentity), nil
}
