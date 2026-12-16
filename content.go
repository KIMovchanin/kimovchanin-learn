package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const maxBody = 1 << 20

var identifier = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$`)
var decimal = regexp.MustCompile(`^[+-]?([0-9]+([.,][0-9]*)?|[.,][0-9]+)$`)

// Only these fields are served to students. Never serialize a Question there.
type Task struct {
	Format  string   `json:"format,omitempty"`
	Topic   string   `json:"topic"`
	Text    string   `json:"text"`
	Level   int      `json:"level"`
	Unit    string   `json:"unit,omitempty"`
	Options []string `json:"options,omitempty"`
}
type Question struct {
	Task
	Answer    string  `json:"answer"`
	Tolerance float64 `json:"tolerance,omitempty"`
	Solution  string  `json:"solution,omitempty"`
}
type Assignment struct {
	ID        string     `json:"id"`
	Grade     int        `json:"grade"`
	Subject   string     `json:"subject"`
	Title     string     `json:"title"`
	Note      string     `json:"note,omitempty"`
	Mode      int        `json:"mode"`
	Questions []Question `json:"questions"`
}

func parseJSON(r io.Reader, v any) error {
	d := json.NewDecoder(r)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return err
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return errors.New("ожидается один объект JSON")
	}
	return nil
}

func number(s string) (float64, bool) {
	s = strings.ReplaceAll(strings.TrimSpace(s), "−", "-")
	if len(s) > 48 || !decimal.MatchString(s) {
		return 0, false
	}
	v, err := strconv.ParseFloat(strings.ReplaceAll(s, ",", "."), 64)
	return v, err == nil && !math.IsInf(v, 0) && !math.IsNaN(v)
}

func (q Question) check(answer string) (valid, correct bool) {
	if answer == "" {
		return true, false
	}
	if q.Format == "text" {
		return label(answer, 250), strings.EqualFold(normalize(answer), normalize(q.Answer))
	}
	if len(q.Options) > 0 {
		for _, o := range q.Options {
			if answer == o {
				return true, answer == q.Answer
			}
		}
		return false, false
	}
	v, ok := number(answer)
	key, _ := number(q.Answer)
	return ok, ok && (v == key || (q.Tolerance > 0 && math.Abs(key-v) <= q.Tolerance+1e-12*q.Tolerance))
}

func mark(correct, total int) int {
	switch {
	case correct*100 >= total*85:
		return 5
	case correct*100 >= total*65:
		return 4
	case correct*100 >= total*45:
		return 3
	default:
		return 2
	}
}

func label(s string, max int) bool {
	return strings.TrimSpace(s) != "" && utf8.RuneCountInString(s) <= max && strings.IndexFunc(s, unicode.IsControl) == -1
}

func (a Assignment) validate() error {
	if !identifier.MatchString(a.ID) || !identifier.MatchString(a.Subject) || a.Grade < 1 || !label(a.Title, 160) || len(a.Note) > 4096 {
		return errors.New("проверьте код работы, класс, предмет и название")
	}
	if a.Mode < 1 || a.Mode > 6 || len(a.Questions) < 1 || len(a.Questions) > 100 {
		return errors.New("укажите режим от 1 до 6 и от 1 до 100 задач")
	}
	for i, q := range a.Questions {
		bad := func(why string) error { return fmt.Errorf("задача %d — %s", i+1, why) }
		if !label(q.Topic, 120) || strings.TrimSpace(q.Text) == "" || len(q.Text) > 12000 || len(q.Solution) > 12000 || len(q.Unit) > 80 {
			return bad("проверьте тему, условие и единицу измерения")
		}
		if q.Level < 1 || q.Level > 5 || (a.Mode != 6 && q.Level != a.Mode) {
			return bad("уровень должен быть от 1 до 5 и соответствовать режиму")
		}
		if q.Format != "" && (q.Format != "text" || len(q.Options) > 0 || q.Tolerance != 0 || q.Unit != "") {
			return bad("для короткого текста используйте только формат text без вариантов, единицы и погрешности")
		}
		if len(q.Options) > 0 {
			if len(q.Options) < 2 || len(q.Options) > 8 || q.Unit != "" || q.Tolerance != 0 {
				return bad("нужно от 2 до 8 вариантов без единиц и допуска")
			}
			seen := map[string]bool{}
			for _, o := range q.Options {
				if !label(o, 500) || seen[o] || o != strings.TrimSpace(o) {
					return bad("варианты должны быть непустыми и разными, без пробелов по краям")
				}
				seen[o] = true
			}
		}
		if valid, _ := q.check(q.Answer); !valid || q.Answer == "" || q.Tolerance < 0 {
			return bad("нужен корректный ключ и неотрицательный допуск")
		}
	}
	return nil
}

// Immutable IDs prevent old attempts silently acquiring new grading rules.
func (s *school) importWork(a Assignment) (bool, error) {
	if err := s.requireClass(a.Grade); err != nil {
		return false, err
	}
	if err := a.validate(); err != nil {
		return false, invalid(err.Error())
	}
	raw, err := json.Marshal(a)
	if err != nil {
		return false, err
	}
	result, err := s.db.Exec(`INSERT OR IGNORE INTO works(id,grade,subject,title,total,mode,content)
 SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM subjects WHERE id=?)`,
		a.ID, a.Grade, a.Subject, a.Title, len(a.Questions), a.Mode, string(raw), a.Subject)
	if err != nil {
		return false, err
	}
	if n, _ := result.RowsAffected(); n == 1 {
		return true, nil
	}
	var prev string
	err = s.db.QueryRow("SELECT content FROM works WHERE id=?", a.ID).Scan(&prev)
	if errors.Is(err, errNoRows) {
		return false, invalid("Предмет с таким кодом не найден")
	}
	if err != nil {
		return false, err
	}
	if prev != string(raw) {
		return false, conflict("Этот код уже занят. Для новой версии измените id работы.")
	}
	return false, nil
}

func (s *school) loadFiles() error {
	dir := filepath.Join(s.dir, "assignments")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if entry.IsDir() || !strings.EqualFold(filepath.Ext(entry.Name()), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			return err
		}
		if len(raw) > maxBody {
			return fmt.Errorf("%s превышает 1 МиБ", entry.Name())
		}
		var a Assignment
		err = parseJSON(bytes.NewReader(raw), &a)
		if err == nil {
			_, err = s.importWork(a)
		}
		if err != nil {
			return fmt.Errorf("%s — %w", entry.Name(), err)
		}
	}
	return nil
}
