package main

import (
	"encoding/json"
	"net"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func testSchool(t *testing.T) (*school, string) {
	t.Helper()
	s, err := openSchool(filepath.Join(t.TempDir(), "класс # 9"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.db.Close() })
	if _, err = s.addStudents(9, []string{"Тест"}); err != nil {
		t.Fatal(err)
	}
	people, err := s.roster(9, false)
	if err != nil || len(people) != 1 {
		t.Fatal("roster", err)
	}
	_, err = s.importWork(Assignment{ID: "demo", Grade: 9, Subject: "physics", Title: "Проверка", Mode: 6, Questions: []Question{
		{Task: Task{Topic: "Число", Text: "Введите значение", Level: 3}, Answer: "123.5", Solution: "secret"},
		{Task: Task{Topic: "Выбор", Text: "Укажите вариант", Level: 4, Options: []string{"А", "Б"}}, Answer: "Б"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	return s, people[0].ID
}

func TestGradingBoundaries(t *testing.T) {
	for _, v := range [][3]int{{0, 20, 2}, {8, 20, 2}, {9, 20, 3}, {12, 20, 3}, {13, 20, 4}, {16, 20, 4}, {17, 20, 5}, {20, 20, 5}, {4, 9, 2}} {
		if got := mark(v[0], v[1]); got != v[2] {
			t.Errorf("%d/%d -> %d", v[0], v[1], got)
		}
	}
}

func TestResumeAndSubmitOnce(t *testing.T) {
	s, id := testSchool(t)
	d := Draft{Answers: []string{"123,5", ""}, Position: 1}
	p, err := s.save(id, "demo", d)
	if err != nil || p.Correct != 0 || p.Mark != 0 || p.Filled != 1 {
		t.Fatal(p, err)
	}
	if err = s.db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = openSchool(s.dir)
	if err != nil {
		t.Fatal(err)
	}
	defer s.db.Close()
	_, v, err := readAttempt(s.db, id, "demo", false)
	if err != nil || v.Answers[0] != "123,5" || v.Position != 1 || v.Revision != 1 {
		t.Fatal(v, err)
	}
	if _, err = s.save(id, "demo", d); err == nil {
		t.Fatal("overwrote a newer draft")
	}
	d.Revision = 1
	d.Answers[1] = "Б"
	d.Submit = true
	var wg sync.WaitGroup
	saved := make(chan Progress, 2)
	for range 2 {
		wg.Go(func() {
			copyDraft := d
			copyDraft.Answers = append([]string(nil), d.Answers...)
			if p, err := s.save(id, "demo", copyDraft); err == nil {
				saved <- p
			}
		})
	}
	wg.Wait()
	if len(saved) != 1 {
		t.Fatal("expected exactly one submission")
	}
	if got := <-saved; got.Correct != 2 || got.Mark != 5 {
		t.Fatal(got)
	}
	name, err := s.backup()
	if err != nil || name == "" {
		t.Fatal(name, err)
	}
}

func TestStudentBoundary(t *testing.T) {
	s, id := testSchool(t)
	_, network, _ := net.ParseCIDR("192.168.1.0/24")
	h := s.handler(false, "192.168.1.2:8080", network)
	run := func(method, path, origin, ip string, want int) string {
		t.Helper()
		r := httptest.NewRequest(method, "http://192.168.1.2:8080"+path, strings.NewReader("{}"))
		r.RemoteAddr = ip + ":3456"
		r.Header.Set("Content-Type", "application/json")
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s: %d, %s", method, path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	ip := "192.168.1.3"
	path := "/api/students/" + id + "/works/demo"
	b := run("GET", path, "", ip, 200)
	if !json.Valid([]byte(b)) || strings.Contains(b, "123.5") || strings.Contains(b, "secret") || strings.Contains(b, `"answer":`) {
		t.Fatal("exposed the key or invalid JSON")
	}
	for _, path := range []string{"/admin", "/teacher.js", "/api/teacher/classes/9", "/data/school.sqlite", "/api/teacher/works/demo"} {
		run("GET", path, "", ip, 404)
	}
	run("GET", path, "", "192.168.2.1", 403)
	run("PUT", path, "https://external.example", ip, 403)
	if err := s.setSubjects(9, []string{"cs"}, ""); err != nil {
		t.Fatal(err)
	}
	run("GET", path, "", ip, 404)
}
