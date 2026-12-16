package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPinAndAdminSessions(t *testing.T) {
	s, id := testSchool(t)
	if err := s.setPassword("test-pass"); err != nil {
		t.Fatal(err)
	}
	handler := s.handler(true, "127.0.0.1:8080", nil)
	call := func(method, path, body, token string, status int) map[string]any {
		t.Helper()
		req := httptest.NewRequest(method, "http://127.0.0.1:8080/api/"+path, strings.NewReader(body))
		req.RemoteAddr = "127.0.0.1:3456"
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != status {
			t.Fatalf("%s %s: got %d, want %d", method, path, res.Code, status)
		}
		var data map[string]any
		if err := json.Unmarshal(res.Body.Bytes(), &data); err != nil {
			t.Fatal(err)
		}
		return data
	}
	pins := "teacher/classes/9/pins"
	call("GET", pins, "", "", 401)
	call("DELETE", "teacher/classes/9", "{}", "", 401)
	call("POST", "teacher/login", `{"password":"incorrect"}`, "", 401)
	admin := call("POST", "teacher/login", `{"password":"test-pass"}`, "", 200)["token"].(string)
	login := "students/" + id + "/login"
	old := s.access.codes([]Student{{ID: id}}, time.Now().Add(-time.Minute))["codes"].(map[string]string)[id]
	call("POST", login, `{"pin":"`+old+`"}`, "", 401)
	codes := call("GET", pins, "", admin, 200)
	if codes["remaining"].(float64) < 200 {
		time.Sleep(220 * time.Millisecond)
		codes = call("GET", pins, "", admin, 200)
	}
	pin := codes["codes"].(map[string]any)[id].(string)
	if len(pin) != 6 {
		t.Fatal("wrong PIN format")
	}
	token := call("POST", login, `{"pin":"`+strings.ToLower(pin)+`"}`, "", 200)["token"].(string)
	call("GET", pins, "", token, 401)
	call("GET", "students/"+id, "", admin, 401)
	s.access.codes(nil, time.Now().Add(time.Minute))
	call("GET", "students/"+id, "", token, 200)
	call("POST", "logout", "{}", token, 200)
	call("GET", "students/"+id, "", token, 401)
	call("POST", "logout", "{}", admin, 200)
	call("GET", pins, "", admin, 401)
}

func TestIllustratedSlider(t *testing.T) {
	s, id := testSchool(t)
	img := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
	q := Question{Task: Task{Text: "Число", Topic: "Шкала", Level: 3, Format: "slider", Range: &Scale{-1, 1, 0.1}, Image: img}, Answer: "0.3"}
	a := Assignment{ID: "scale", Title: "Шкала", Grade: 9, Subject: "cs", Mode: 3, Theory: []Reading{{Title: "Теория", Image: img}}, Questions: []Question{q}}
	if _, err := s.importWork(a); err != nil {
		t.Fatal(err)
	}
	if _, err := s.save(id, a.ID, Draft{Answers: []string{"0.32"}}); err == nil {
		t.Fatal("out-of-grid answer")
	}
	grade, err := s.save(id, a.ID, Draft{Answers: []string{"0,3"}, Submit: true})
	if err != nil || grade.Mark != 5 {
		t.Fatal(grade, err)
	}
	doc, _, err := readAttempt(s.db, id, a.ID, false)
	if err != nil {
		t.Fatal(err)
	}
	key := doc.Questions[0].Image
	if len(key) != 64 || key != doc.Theory[0].Image {
		t.Fatal("image not deduplicated")
	}
	if err = s.restorePictures(&doc); err != nil || doc.Theory[0].Image != img {
		t.Fatal("missing image", err)
	}
	handler := s.handler(true, "127.0.0.1:8080", nil)
	request := httptest.NewRequest("GET", "http://127.0.0.1:8080/api/students/"+id+"/works/scale/images/"+key, nil)
	request.RemoteAddr = "127.0.0.1:3354"
	request.Header.Set("Authorization", "Bearer "+s.access.create(id, time.Now()))
	get := func(want int) {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, request)
		if w.Code != want {
			t.Fatal("image status", w.Code)
		}
	}
	get(200)
	if err = s.change("UPDATE works SET published=0 WHERE id=?", a.ID); err != nil {
		t.Fatal(err)
	}
	get(404)
}
