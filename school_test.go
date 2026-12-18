package main

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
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
	for _, v := range [][3]int{{18, 19, 0}, {19, 20, 1}, {20, 20, 1}, {47, 50, 0}, {48, 50, 1}} {
		p := Progress{Mark: mark(v[0], v[1]), Correct: v[0]}
		p.setPlus(v[1])
		if p.Plus != (v[2] == 1) {
			t.Errorf("%d/%d plus=%t", v[0], v[1], p.Plus)
		}
	}
	for _, v := range [][3]int{{0, 20, 2}, {8, 20, 2}, {9, 20, 3}, {12, 20, 3}, {13, 20, 4}, {16, 20, 4}, {17, 20, 5}, {20, 20, 5}, {4, 9, 2}} {
		if got := mark(v[0], v[1]); got != v[2] {
			t.Errorf("%d/%d -> %d", v[0], v[1], got)
		}
	}
}

func TestRemovingMarkFollowsClass(t *testing.T) {
	s, id := testSchool(t)
	if _, err := s.addStudents(9, []string{"Второй"}); err != nil {
		t.Fatal(err)
	}
	var other string
	if err := s.db.QueryRow("SELECT id FROM students WHERE id<>?", id).Scan(&other); err != nil {
		t.Fatal(err)
	}
	a, _, err := readAttempt(s.db, id, "demo", true)
	if err != nil {
		t.Fatal(err)
	}
	a.ID = "second"
	if _, err = s.importWork(a); err != nil {
		t.Fatal(err)
	}
	for _, pair := range [][2]string{{id, "demo"}, {other, "demo"}, {id, "second"}, {other, "second"}} {
		if _, err := s.save(pair[0], pair[1], Draft{Answers: []string{"123.5", "Б"}, Submit: true}); err != nil {
			t.Fatal(err)
		}
	}
	h := s.handler(true, "127.0.0.1:8080", nil)
	token := s.access.create(teacherIdentity, time.Now())
	call := func(method, path, body string, want int) {
		t.Helper()
		req := httptest.NewRequest(method, "http://127.0.0.1:8080/api/teacher/works/demo/results/"+id+"/"+path, strings.NewReader(body))
		req.RemoteAddr = "127.0.0.1:3456"
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatal(rec.Code, rec.Body.String())
		}
	}
	call("DELETE", "mark", `{"revision":0}`, 409)
	call("DELETE", "mark", `{"revision":1}`, 200)
	call("DELETE", "mark", `{"revision":1}`, 409)
	if _, p, err := readAttempt(s.db, id, "demo", false); err != nil || p.Revision != 0 || p.Answers[0] != "" {
		t.Fatal(p, err)
	}
	for _, pair := range [][2]string{{id, "second"}, {other, "demo"}} {
		if _, p, err := readAttempt(s.db, pair[0], pair[1], false); err != nil || !p.Plus {
			t.Fatal(p, err)
		}
	}
	if _, err := s.save(id, "demo", Draft{Answers: []string{"123.5", "Б"}, Submit: true}); err != nil {
		t.Fatal(err)
	}
	if err := s.change("UPDATE works SET published=0 WHERE id='demo'"); err != nil {
		t.Fatal(err)
	}
	call("DELETE", "mark", `{"revision":1}`, 200)
	if _, _, err := readAttempt(s.db, id, "demo", false); err != errNoRows {
		t.Fatal(err)
	}
	if list, err := s.progress(9, id); err != nil || len(list) != 1 {
		t.Fatal(list, err)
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
	if got := <-saved; got.Correct != 2 || got.Mark != 5 || !got.Plus {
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
	token := ""
	run := func(method, path, origin, ip string, want int) string {
		t.Helper()
		r := httptest.NewRequest(method, "http://192.168.1.2:8080"+path, strings.NewReader("{}"))
		r.RemoteAddr = ip + ":3456"
		r.Header.Set("Content-Type", "application/json")
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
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
	run("GET", path, "", ip, 401)
	run("PUT", path, "", ip, 401)
	token = s.access.create("someone-else", time.Now())
	run("GET", path, "", ip, 401)
	token = s.access.create(id, time.Now())
	b := run("GET", path, "", ip, 200)
	if !json.Valid([]byte(b)) || strings.Contains(b, "123.5") || strings.Contains(b, "secret") || strings.Contains(b, `"answer":`) {
		t.Fatal("exposed the key or invalid JSON")
	}
	for _, path := range []string{"/admin", "/teacher.js", "/builder.js", "/api/teacher/networks", "/api/teacher/classes/9", "/data/school.sqlite", "/api/teacher/works/demo"} {
		run("GET", path, "", ip, 404)
	}
	run("GET", path, "", "192.168.2.1", 403)
	run("PUT", path, "https://external.example", ip, 403)
	if err := s.putSubject(9, "physics", subjectInput{ID: "physics", Name: "Физика", Enabled: false}); err != nil {
		t.Fatal(err)
	}
	run("GET", path, "", ip, 404)
}

func TestSeparateClasses(t *testing.T) {
	s, student := testSchool(t)
	c, err := s.addClass("9 а", 9)
	if err != nil || c.Name != "9А" || c.ID == 9 {
		t.Fatal(c, err)
	}
	if _, err = s.addClass("9А", 0); err == nil {
		t.Fatal("duplicate class")
	}
	subjects, err := s.subjects(c.ID, false)
	if err != nil || len(subjects) != 2 {
		t.Fatal(subjects, err)
	}
	if _, err = s.addStudents(c.ID, []string{"Тест"}); err != nil {
		t.Fatal(err)
	}
	people, err := s.roster(c.ID, false)
	if err != nil || len(people) != 1 || people[0].ID == student {
		t.Fatal(people, err)
	}
	a := Assignment{ID: "named", Grade: c.ID, Subject: "cs", Title: "Тест", Mode: 1, Questions: []Question{
		{Task: Task{Topic: "Термины", Text: "Напишите термин", Format: "text", Level: 1}, Answer: "Системный блок"},
	}}
	if _, err = s.importWork(a); err != nil {
		t.Fatal(err)
	}
	if _, _, err = readAttempt(s.db, student, a.ID, false); err != errNoRows {
		t.Fatal("test visible in another class", err)
	}
	p, err := s.save(people[0].ID, "named", Draft{Answers: []string{"  сИстемный   Блок   "}, Submit: true})
	if err != nil || p.Mark != 5 {
		t.Fatal(p, err)
	}
}

func TestWiFiAndHotspot(t *testing.T) {
	if classify("Local Area Connection* 2", "Microsoft Wi-Fi Direct Virtual Adapter #2", true, "192.168.137.1") != "Хотспот" ||
		classify("Wi-Fi", "Wireless LAN", true, "192.168.1.22") != "Wi-Fi" ||
		classify("Ethernet 2", "VirtualBox Host-Only Ethernet Adapter", false, "192.168.56.1") != "" {
		t.Fatal("wrong adapter selection")
	}
	s, _ := testSchool(t)
	ip, subnet, _ := net.ParseCIDR("192.168.137.1/24")
	h := s.handler(false, net.JoinHostPort(ip.String(), "80"), subnet)
	for _, host := range []string{"192.168.137.1", "192.168.137.1:80"} {
		req := httptest.NewRequest("GET", "http://"+host+"/api/classes/9", nil)
		req.RemoteAddr = "192.168.137.34:35512"
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != 200 {
			t.Fatal("plain IP not accepted", host, w.Code)
		}
	}
	// Exercise the same listener lifecycle without changing host network settings.
	tmp, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := tmp.Addr().(*net.TCPAddr).Port
	tmp.Close()
	m := lanManager{s, port, map[string]*site{}}
	defer m.shutdown(t.Context())
	testLAN := func(label, address string) classroomLAN {
		return classroomLAN{label, &net.IPNet{IP: net.ParseIP(address), Mask: net.CIDRMask(8, 32)}}
	}
	home, hotspot := testLAN("Wi-Fi", "127.0.0.1"), testLAN("Хотспот", "127.0.0.2")
	for _, step := range [][]classroomLAN{{home}, {home, hotspot}, {hotspot}, nil} {
		m.refresh(step)
		points := s.networks.list()
		if len(points) != len(step) {
			t.Fatalf("%d point(s) for %d interfaces", len(points), len(step))
		}
		for _, p := range points {
			resp, err := http.Get(p.URL + "api/classes/9")
			if err != nil {
				t.Fatal(err)
			}
			resp.Body.Close()
			if resp.StatusCode != 200 {
				t.Fatal(p.URL, resp.StatusCode)
			}
		}
	}
}

func TestCopyWork(t *testing.T) {
	s, student := testSchool(t)
	img := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
	a := Assignment{ID: "source", Grade: 9, Subject: "physics", Title: "Original", Mode: 3, Theory: []Reading{{Title: "Theory", Image: img}}, Questions: []Question{{Task: Task{Level: 3, Topic: "Math", Text: "2+2"}, Answer: "4", Solution: "2+2=4"}}}
	if _, err := s.importWork(a); err != nil {
		t.Fatal(err)
	}
	if _, err := s.save(student, a.ID, Draft{Answers: []string{"4"}, Submit: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.db.Exec("UPDATE works SET title='Updated',published=0 WHERE id='source'"); err != nil {
		t.Fatal(err)
	}
	targets := []copyTarget{{7, "physics"}, {8, "algebra"}}
	for _, bad := range []copyTarget{{9, "physics"}, {7, "cs"}, {8, "missing"}} {
		if s.copyWork(a.ID, []copyTarget{targets[0], bad}, true) == nil {
			t.Fatal("invalid destination")
		}
	}
	if err := s.copyWork(a.ID, targets, true); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.db.QueryRow("SELECT count(*) FROM attempts WHERE work='source' AND mark=5").Scan(&n); err != nil || n != 1 {
		t.Fatal("original result", n, err)
	}
	if _, err := s.db.Exec("DELETE FROM works WHERE id='source'"); err != nil {
		t.Fatal(err)
	}
	for _, dest := range targets {
		list, err := s.works(dest.Grade, "")
		if err != nil || len(list) != 1 || !list[0].Published {
			t.Fatal("copies", list, err)
		}
		var raw string
		var doc Assignment
		if err = s.db.QueryRow("SELECT content FROM works WHERE id=?", list[0].ID).Scan(&raw); err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal([]byte(raw), &doc); err != nil {
			t.Fatal(err)
		}
		if err = s.restorePictures(&doc); err != nil {
			t.Fatal(err)
		}
		if doc.ID != list[0].ID || doc.Grade != dest.Grade || doc.Subject != dest.Subject || doc.Title != "Updated" || doc.Theory[0].Image != img || doc.Questions[0].Solution != "2+2=4" {
			t.Fatal("incomplete copy")
		}
	}
}
