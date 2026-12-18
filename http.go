package main

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	qrcode "github.com/skip2/go-qrcode"
)

//go:embed web/*.html web/*.css web/*.js web/assets/*.woff2 web/assets/*.webp web/assets/*.svg web/assets/OFL.txt web/katex
var public embed.FS

type problem struct {
	code    int
	message string
}

func (p problem) Error() string     { return p.message }
func invalid(message string) error  { return problem{400, message} }
func conflict(message string) error { return problem{409, message} }

type response = map[string]any
type endpoint func(*http.Request) (any, error)

func api(fn endpoint) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		limit := maxBody
		if r.Pattern == "POST /api/teacher/ai/generate" {
			// The outbound request has a shorter timeout. Keep the usual deadline for classroom traffic.
			_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(4 * time.Minute))
		}
		if r.Pattern == "POST /api/teacher/works" {
			limit = maxAssignment
		}
		r.Body = http.MaxBytesReader(w, r.Body, int64(limit))
		data, err := fn(r)
		if err != nil {
			var p problem
			var diagnostic *generationError
			switch {
			case errors.As(err, &diagnostic):
				p = problem{502, diagnostic.Reason}
			case errors.As(err, &p):
			case errors.Is(err, errNoRows):
				p = problem{404, "Запись недоступна. Обновите список."}
			default:
				log.Printf("Ошибка %s — %v", r.Pattern, err)
				p = problem{500, "Не удалось выполнить запрос. Проверьте сервер."}
			}
			w.WriteHeader(p.code)
			data = response{"error": p.message}
			if diagnostic != nil {
				data.(response)["diagnostic"] = diagnostic
			}
		}
		if data == nil {
			data = response{"ok": true}
		}
		_ = json.NewEncoder(w).Encode(data)
	}
}

func decode(r *http.Request, v any) error {
	if err := parseJSON(r.Body, v); err != nil {
		return invalid("Проверьте формат JSON и размер данных")
	}
	return nil
}

func (s *school) byGrade(fn func(int, *http.Request) (any, error)) http.HandlerFunc {
	return api(func(r *http.Request) (any, error) {
		n, err := strconv.Atoi(r.PathValue("grade"))
		if err != nil {
			return nil, invalid("Нужен код класса")
		}
		if err = s.requireClass(n); err != nil {
			return nil, err
		}
		return fn(n, r)
	})
}

func static(file string) http.HandlerFunc {
	data, err := public.ReadFile("web/" + file)
	if err != nil {
		panic(err)
	}
	tag := fmt.Sprintf(`"%x"`, sha256.Sum256(data))
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("ETag", tag)
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeContent(w, r, file, time.Time{}, bytes.NewReader(data))
	}
}

func (s *school) handler(local bool, host string, network *net.IPNet) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", static("index.html"))
	mux.HandleFunc("GET /katex/{file}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("file")
		if name != "katex.min.js" && name != "katex.min.css" {
			http.NotFound(w, r)
			return
		}
		static("katex/"+name)(w, r)
	})
	mux.HandleFunc("GET /katex/fonts/{font}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("font")
		if !strings.HasSuffix(name, ".woff2") {
			http.NotFound(w, r)
			return
		}
		b, err := public.ReadFile("web/katex/fonts/" + name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "font/woff2")
		w.Write(b)
	})
	mux.HandleFunc("GET /materials.js", static("materials.js"))
	mux.HandleFunc("GET /motion.js", static("motion.js"))
	for _, file := range []string{"app.js", "ui.js", "style.css", "assets/glass.webp", "assets/icon.svg", "assets/golos-latin.woff2", "assets/golos-cyrillic.woff2", "assets/OFL.txt"} {
		mux.HandleFunc("GET /"+file, static(file))
	}
	mux.HandleFunc("GET /api/classes", api(func(_ *http.Request) (any, error) { return s.classes() }))
	mux.HandleFunc("GET /api/classes/{grade}", s.byGrade(func(g int, _ *http.Request) (any, error) { return s.roster(g, false) }))
	mux.HandleFunc("POST /api/logout", api(s.access.logout))
	mux.HandleFunc("POST /api/students/{student}/login", api(s.studentLogin))
	student := func(fn endpoint) http.Handler { return s.access.guard(false, api(fn)) }
	mux.Handle("GET /api/students/{student}", student(s.dashboard))
	mux.Handle("GET /api/students/{student}/works/{work}", student(s.exercise))
	mux.Handle("GET /api/students/{student}/works/{work}/images/{image}", student(func(r *http.Request) (any, error) {
		var src string
		err := s.db.QueryRow(`SELECT i.src FROM work_images i JOIN works w ON w.id=i.work
        JOIN students s ON s.grade=w.grade JOIN subjects sub ON sub.grade=w.grade AND sub.id=w.subject
        WHERE s.id=? AND s.archived=0 AND w.published=1 AND sub.enabled=1 AND i.work=? AND i.id=?`,
			r.PathValue("student"), r.PathValue("work"), r.PathValue("image")).Scan(&src)
		return response{"image": src}, err
	}))
	mux.Handle("PUT /api/students/{student}/works/{work}", student(func(r *http.Request) (any, error) {
		var d Draft
		if err := decode(r, &d); err != nil {
			return nil, err
		}
		return s.save(r.PathValue("student"), r.PathValue("work"), d)
	}))
	if local {
		s.teacherRoutes(mux)
	}

	protected := http.NewCrossOriginProtection().Handler(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		remote, _, _ := net.SplitHostPort(r.RemoteAddr)
		addr := net.ParseIP(remote)
		matches := r.Host == host || (strings.HasSuffix(host, ":80") && r.Host == strings.TrimSuffix(host, ":80"))
		allowed := matches && network != nil && network.Contains(addr)
		if local {
			_, port, _ := net.SplitHostPort(host)
			allowed = addr.IsLoopback() && (r.Host == host || r.Host == "localhost:"+port)
		}
		if !allowed {
			http.Error(w, "Доступ закрыт", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !strings.EqualFold(strings.TrimSpace(strings.SplitN(r.Header.Get("Content-Type"), ";", 2)[0]), "application/json") {
			http.Error(w, "Ожидается JSON", http.StatusUnsupportedMediaType)
			return
		}
		protected.ServeHTTP(w, r)
	})
}

func (s *school) dashboard(r *http.Request) (any, error) {
	id := r.PathValue("student")
	st := Student{ID: id}
	if err := s.db.QueryRow("SELECT name,grade FROM students WHERE id=? AND archived=0", id).Scan(&st.Name, &st.Grade); err != nil {
		return nil, err
	}
	subjects, err := s.subjects(st.Grade, false)
	if err != nil {
		return nil, err
	}
	works, err := s.works(st.Grade, id)
	if err != nil {
		return nil, err
	}
	progress, err := s.progress(st.Grade, id)
	if err != nil {
		return nil, err
	}
	return response{"student": st, "subjects": subjects, "works": works, "progress": progress}, nil
}

func (s *school) exercise(r *http.Request) (any, error) {
	a, v, err := readAttempt(s.db, r.PathValue("student"), r.PathValue("work"), false)
	if err != nil {
		return nil, err
	}
	if v.Submitted != "" {
		return response{"title": a.Title, "total": len(a.Questions), "attempt": v.Progress}, nil
	}
	tasks := make([]Task, len(a.Questions))
	for i, q := range a.Questions {
		tasks[i] = q.Task
	}
	return response{"title": a.Title, "note": a.Note, "theory": a.Theory, "questions": tasks, "attempt": v}, nil
}

func (s *school) teacherRoutes(m *http.ServeMux) {
	m.HandleFunc("POST /api/teacher/login", api(s.teacherLogin))
	m.HandleFunc("GET /admin", static("admin.html"))
	m.HandleFunc("GET /teacher.js", static("teacher.js"))
	m.HandleFunc("GET /math-editor.js", static("math-editor.js"))
	m.HandleFunc("GET /builder.js", static("builder.js"))
	m.HandleFunc("GET /ai.js", static("ai.js"))
	m.HandleFunc("GET /teacher.css", static("teacher.css"))
	private := http.NewServeMux()
	m.Handle("/api/teacher/", s.access.guard(true, private))
	m = private
	m.HandleFunc("GET /api/teacher/ai/settings", api(s.aiSettings))
	m.HandleFunc("GET /api/teacher/ai/catalog", api(s.aiCatalog))
	m.HandleFunc("POST /api/teacher/ai/check", api(s.aiCheck))
	m.HandleFunc("PUT /api/teacher/ai/settings", api(s.aiSettings))
	m.HandleFunc("DELETE /api/teacher/ai/settings", api(s.aiSettings))
	m.HandleFunc("POST /api/teacher/ai/generate", api(s.aiGenerate))
	m.HandleFunc("GET /api/teacher/classes/{grade}/subjects", s.byGrade(func(g int, _ *http.Request) (any, error) {
		return s.subjects(g, false)
	}))
	m.HandleFunc("GET /api/teacher/classes/{grade}/pins", s.byGrade(func(g int, _ *http.Request) (any, error) {
		list, err := s.roster(g, false)
		if err != nil {
			return nil, err
		}
		return s.access.codes(list, time.Now()), nil
	}))
	m.HandleFunc("GET /api/teacher/networks", api(func(_ *http.Request) (any, error) { return s.networks.list(), nil }))
	m.HandleFunc("GET /api/teacher/qr.png", func(w http.ResponseWriter, r *http.Request) {
		points := s.networks.list()
		address := r.URL.Query().Get("address")
		var target string
		for _, p := range points {
			if address == "" || address == p.Address {
				target = p.URL
				break
			}
		}
		if target == "" {
			http.NotFound(w, r)
			return
		}
		b, err := qrcode.Encode(target, qrcode.Medium, 360)
		if err != nil {
			http.Error(w, "QR", 500)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(b)
	})
	m.HandleFunc("POST /api/teacher/classes", api(func(r *http.Request) (any, error) {
		var input struct {
			Name     string `json:"name"`
			CopyFrom int    `json:"copyFrom"`
		}
		if err := decode(r, &input); err != nil {
			return nil, err
		}
		return s.addClass(input.Name, input.CopyFrom)
	}))
	m.HandleFunc("GET /api/teacher/classes/{grade}", s.byGrade(s.classroom))
	m.HandleFunc("POST /api/teacher/classes/{grade}/students", s.byGrade(func(g int, r *http.Request) (any, error) {
		var input struct {
			Names []string `json:"names"`
		}
		if err := decode(r, &input); err != nil {
			return nil, err
		}
		n, err := s.addStudents(g, input.Names)
		return response{"added": n}, err
	}))
	m.HandleFunc("PATCH /api/teacher/classes/{grade}/students/{student}", s.byGrade(func(g int, r *http.Request) (any, error) {
		var input struct {
			Name     string `json:"name"`
			Archived bool   `json:"archived"`
		}
		if err := decode(r, &input); err != nil {
			return nil, err
		}
		return nil, s.editStudent(g, r.PathValue("student"), input.Name, input.Archived)
	}))
	putSubject := s.byGrade(func(g int, r *http.Request) (any, error) {
		var input subjectInput
		if err := decode(r, &input); err != nil {
			return nil, err
		}
		return nil, s.putSubject(g, r.PathValue("subject"), input)
	})
	m.HandleFunc("POST /api/teacher/classes/{grade}/subjects", putSubject)
	m.HandleFunc("PATCH /api/teacher/classes/{grade}/subjects/{subject}", putSubject)
	m.HandleFunc("DELETE /api/teacher/classes/{grade}", s.byGrade(func(g int, _ *http.Request) (any, error) {
		return nil, s.change("DELETE FROM classes WHERE id=?", g)
	}))
	m.HandleFunc("DELETE /api/teacher/classes/{grade}/students/{student}", s.byGrade(func(g int, r *http.Request) (any, error) {
		return nil, s.change("DELETE FROM students WHERE grade=? AND id=?", g, r.PathValue("student"))
	}))
	m.HandleFunc("DELETE /api/teacher/classes/{grade}/subjects/{subject}", s.byGrade(func(g int, r *http.Request) (any, error) {
		return nil, s.change("DELETE FROM subjects WHERE grade=? AND id=?", g, r.PathValue("subject"))
	}))
	m.HandleFunc("POST /api/teacher/works/{work}/copy", api(func(r *http.Request) (any, error) {
		var body struct {
			Targets   []copyTarget `json:"targets"`
			Published bool         `json:"published"`
		}
		if err := decode(r, &body); err != nil {
			return nil, err
		}
		return nil, s.copyWork(r.PathValue("work"), body.Targets, body.Published)
	}))
	m.HandleFunc("DELETE /api/teacher/works/{work}", api(func(r *http.Request) (any, error) {
		return nil, s.change("DELETE FROM works WHERE id=?", r.PathValue("work"))
	}))
	m.HandleFunc("POST /api/teacher/backup", api(func(_ *http.Request) (any, error) {
		name, err := s.backup()
		return response{"name": name}, err
	}))
	m.HandleFunc("POST /api/teacher/works", api(func(r *http.Request) (any, error) {
		var a Assignment
		if err := decode(r, &a); err != nil {
			return nil, err
		}
		added, err := s.importWork(a)
		return response{"added": added, "grade": a.Grade}, err
	}))
	m.HandleFunc("GET /api/teacher/works/{work}", api(func(r *http.Request) (any, error) {
		var raw string
		err := s.db.QueryRow("SELECT content FROM works WHERE id=?", r.PathValue("work")).Scan(&raw)
		if err != nil {
			return nil, err
		}
		var a Assignment
		if err = json.Unmarshal([]byte(raw), &a); err != nil {
			return nil, err
		}
		err = s.restorePictures(&a)
		return a, err
	}))
	m.HandleFunc("PATCH /api/teacher/works/{work}", api(func(r *http.Request) (any, error) {
		var body struct {
			Published *bool   `json:"published"`
			Title     *string `json:"title"`
		}
		if err := decode(r, &body); err != nil {
			return nil, err
		}
		id := r.PathValue("work")
		if body.Title != nil && body.Published == nil {
			title := normalize(*body.Title)
			if !label(title, 160) {
				return nil, invalid("Введите название теста длиной до 160 символов")
			}
			return nil, s.change("UPDATE works SET title=? WHERE id=?", title, id)
		}
		if body.Published == nil || body.Title != nil {
			return nil, invalid("Укажите название или доступность теста")
		}
		return nil, s.change("UPDATE works SET published=? WHERE id=?", *body.Published, id)
	}))
	m.HandleFunc("GET /api/teacher/works/{work}/results/{student}", api(func(r *http.Request) (any, error) {
		a, v, err := readAttempt(s.db, r.PathValue("student"), r.PathValue("work"), true)
		if err != nil {
			return nil, err
		}
		if err = s.restorePictures(&a); err != nil {
			return nil, err
		}
		checks := make([]bool, len(a.Questions))
		for i, q := range a.Questions {
			_, checks[i] = q.check(v.Answers[i])
		}
		return response{"assignment": a, "attempt": v, "checks": checks}, nil
	}))
	changeResult := api(func(r *http.Request) (any, error) {
		var body struct {
			Revision int `json:"revision"`
		}
		if err := decode(r, &body); err != nil {
			return nil, err
		}
		query := "UPDATE attempts SET revision=revision+1,submitted=NULL,correct=NULL,mark=NULL"
		if r.Method == http.MethodDelete {
			query = "DELETE FROM attempts"
		}
		res, err := s.db.Exec(query+" WHERE student=? AND work=? AND revision=? AND submitted IS NOT NULL", r.PathValue("student"), r.PathValue("work"), body.Revision)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil, conflict("Результат изменился. Обновите журнал.")
		}
		return nil, nil
	})
	m.HandleFunc("DELETE /api/teacher/works/{work}/results/{student}/mark", changeResult)
	m.HandleFunc("POST /api/teacher/works/{work}/results/{student}/reopen", changeResult)
}

func (s *school) classroom(g int, _ *http.Request) (any, error) {
	people, err := s.roster(g, true)
	if err != nil {
		return nil, err
	}
	subjects, err := s.subjects(g, true)
	if err != nil {
		return nil, err
	}
	works, err := s.works(g, "")
	if err != nil {
		return nil, err
	}
	progress, err := s.progress(g, "")
	if err != nil {
		return nil, err
	}
	points := s.networks.list()
	var primary string
	if len(points) > 0 {
		primary = points[0].URL
	}
	return response{"students": people, "subjects": subjects, "works": works, "progress": progress, "lan": primary, "networks": points}, nil
}
