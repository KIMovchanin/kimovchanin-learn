package main

import (
	"crypto/rand"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schema string
var errNoRows = sql.ErrNoRows

type school struct {
	db       *sql.DB
	dir      string
	networks connections
}
type Student struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Grade    int    `json:"grade"`
	Archived bool   `json:"archived,omitempty"`
}
type Subject struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
}
type Work struct {
	ID        string `json:"id"`
	Subject   string `json:"subject"`
	Title     string `json:"title"`
	Total     int    `json:"total"`
	Mode      int    `json:"mode"`
	Published bool   `json:"published"`
}
type Progress struct {
	Student   string `json:"student,omitempty"`
	Work      string `json:"work"`
	Position  int    `json:"position"`
	Revision  int    `json:"revision"`
	Filled    int    `json:"filled"`
	Submitted string `json:"submitted"`
	Correct   int    `json:"correct"`
	Mark      int    `json:"mark"`
}
type Draft struct {
	Answers  []string `json:"answers"`
	Position int      `json:"position"`
	Revision int      `json:"revision"`
	Submit   bool     `json:"submit"`
}
type attempt struct {
	Progress
	Answers []string `json:"answers"`
}

func openSchool(dir string) (*school, error) {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(abs, 0700); err != nil {
		return nil, err
	}
	p := filepath.ToSlash(filepath.Join(abs, "school.sqlite"))
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	uri := url.URL{Scheme: "file", Path: p}
	db, err := sql.Open("sqlite", uri.String()+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=synchronous(FULL)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	// Keep read/modify/write operations short. A single writer is sufficient for a class.
	db.SetMaxOpenConns(1)
	s := &school{db: db, dir: abs}
	if err = s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

const initialSubjects = `
INSERT INTO subjects VALUES
    ('physics','Физика'), ('cs','Информатика'),
    ('algebra','Алгебра'), ('geometry','Геометрия');
INSERT INTO class_subjects VALUES
    (7,'physics'), (7,'cs'), (8,'physics'), (8,'cs'),
    (8,'algebra'), (8,'geometry'), (9,'physics'), (9,'cs');
`

// Version 1 restricted class identifiers to 4..11 using CHECK constraints.
// Rebuild all four related tables in one transaction, including their indexes.
const oldTables = `
ALTER TABLE attempts RENAME TO previous_attempts;
ALTER TABLE works RENAME TO previous_works;
ALTER TABLE students RENAME TO previous_students;
ALTER TABLE class_subjects RENAME TO previous_subjects;
DROP INDEX work_class;
DROP INDEX attempts_work;
`
const moveData = `
INSERT INTO students SELECT * FROM previous_students ORDER BY rowid;
INSERT INTO class_subjects SELECT * FROM previous_subjects;
INSERT INTO works SELECT * FROM previous_works ORDER BY rowid;
INSERT INTO attempts SELECT * FROM previous_attempts;
DROP TABLE previous_attempts;
DROP TABLE previous_works;
DROP TABLE previous_students;
DROP TABLE previous_subjects;
`

func (s *school) migrate() error {
	var version int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	var script string
	switch version {
	case 0:
		script = schema + initialSubjects
	case 1:
		if _, err := s.backup(); err != nil {
			return fmt.Errorf("резервная копия перед обновлением — %w", err)
		}
		script = oldTables + schema + moveData
	case 2:
		return nil
	default:
		return fmt.Errorf("версия базы %d новее программы", version)
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(script); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *school) backup() (string, error) {
	dir := filepath.Join(s.dir, "backups")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	name := "school-" + time.Now().Format("20060102-150405") + "-" + rand.Text()[:5] + ".sqlite"
	_, err := s.db.Exec("VACUUM INTO ?", filepath.Join(dir, name))
	return name, err
}

func (s *school) roster(grade int, admin bool) ([]Student, error) {
	rows, err := s.db.Query("SELECT id,name,grade,archived FROM students WHERE grade=? AND (archived=0 OR ?) ORDER BY rowid", grade, admin)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Student{}
	for rows.Next() {
		var st Student
		if err := rows.Scan(&st.ID, &st.Name, &st.Grade, &st.Archived); err != nil {
			return nil, err
		}
		list = append(list, st)
	}
	return list, rows.Err()
}
func normalize(s string) string { return strings.Join(strings.Fields(s), " ") }
func (s *school) addStudents(grade int, names []string) (int, error) {
	if len(names) == 0 || len(names) > 200 {
		return 0, invalid("Добавьте от 1 до 200 имён")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	added := 0
	for _, name := range names {
		name = normalize(name)
		if !label(name, 120) {
			return 0, invalid("Проверьте ФИО. Допустимо до 120 символов.")
		}
		res, err := tx.Exec("INSERT INTO students(id,grade,name) VALUES(?,?,?) ON CONFLICT(grade,name) DO NOTHING", rand.Text(), grade, name)
		if err != nil {
			return 0, err
		}
		n, _ := res.RowsAffected()
		added += int(n)
	}
	return added, tx.Commit()
}
func (s *school) editStudent(grade int, id, name string, archived bool) error {
	name = normalize(name)
	if !label(name, 120) {
		return invalid("Проверьте ФИО. Допустимо до 120 символов.")
	}
	res, err := s.db.Exec("UPDATE OR IGNORE students SET name=?, archived=? WHERE id=? AND grade=?", name, archived, id, grade)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return conflict("Такое имя уже занято или ученик не найден")
	}
	return nil
}

func (s *school) setSubjects(grade int, ids []string, add string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	add = normalize(add)
	if add != "" {
		if !label(add, 60) {
			return invalid("Название предмета длиннее 60 символов")
		}
		var id string
		err = tx.QueryRow("SELECT id FROM subjects WHERE name=?", add).Scan(&id)
		if errors.Is(err, errNoRows) {
			id = rand.Text()
			if _, err = tx.Exec("INSERT INTO subjects(id,name) VALUES(?,?)", id, add); err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		ids = append(ids, id)
	}
	if _, err = tx.Exec("DELETE FROM class_subjects WHERE grade=?", grade); err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			continue
		}
		seen[id] = true
		result, err := tx.Exec("INSERT INTO class_subjects(grade,subject) SELECT ?,id FROM subjects WHERE id=?", grade, id)
		if err != nil {
			return err
		}
		if n, _ := result.RowsAffected(); n == 0 {
			return invalid("Неизвестный предмет")
		}
	}
	return tx.Commit()
}

func (s *school) subjects(grade int, admin bool) ([]Subject, error) {
	rows, err := s.db.Query(`SELECT s.id,s.name,c.grade IS NOT NULL FROM subjects s
 LEFT JOIN class_subjects c ON c.subject=s.id AND c.grade=?
 WHERE ? OR c.grade IS NOT NULL ORDER BY s.rowid`, grade, admin)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Subject{}
	for rows.Next() {
		var v Subject
		if err := rows.Scan(&v.ID, &v.Name, &v.Enabled); err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, rows.Err()
}

func (s *school) works(grade int, student string) ([]Work, error) {
	rows, err := s.db.Query(`SELECT w.id,w.subject,w.title,w.total,w.mode,w.published FROM works w
 LEFT JOIN class_subjects c ON c.subject=w.subject AND c.grade=w.grade
 WHERE w.grade=? AND (?='' OR (c.grade IS NOT NULL AND (w.published OR EXISTS
 (SELECT 1 FROM attempts WHERE work=w.id AND student=? AND submitted IS NOT NULL)))) ORDER BY w.rowid DESC`, grade, student, student)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Work{}
	for rows.Next() {
		var v Work
		if err := rows.Scan(&v.ID, &v.Subject, &v.Title, &v.Total, &v.Mode, &v.Published); err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, rows.Err()
}

func (s *school) progress(grade int, student string) ([]Progress, error) {
	rows, err := s.db.Query(`SELECT a.student,work,position,revision,filled,coalesce(submitted,''),coalesce(correct,0),coalesce(mark,0)
 FROM attempts a JOIN works w ON a.work=w.id
 LEFT JOIN class_subjects c ON w.grade=c.grade AND c.subject=w.subject
 WHERE w.grade=? AND (?='' OR (a.student=? AND c.grade IS NOT NULL AND (w.published OR a.submitted IS NOT NULL)))`, grade, student, student)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Progress{}
	for rows.Next() {
		var v Progress
		if err := rows.Scan(&v.Student, &v.Work, &v.Position, &v.Revision, &v.Filled, &v.Submitted, &v.Correct, &v.Mark); err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, rows.Err()
}

type queryer interface{ QueryRow(string, ...any) *sql.Row }

func readAttempt(db queryer, student, work string, admin bool) (Assignment, attempt, error) {
	var doc, answers string
	var a Assignment
	var v attempt
	v.Student = student
	v.Work = work
	err := db.QueryRow(`SELECT w.content,coalesce(a.answers,'[]'),coalesce(a.position,0),coalesce(a.revision,0),
 coalesce(a.filled,0),coalesce(a.submitted,''),coalesce(a.correct,0),coalesce(a.mark,0)
 FROM works w JOIN students s ON s.grade=w.grade
 LEFT JOIN class_subjects c ON c.grade=w.grade AND c.subject=w.subject
 LEFT JOIN attempts a ON a.student=s.id AND a.work=w.id
 WHERE w.id=? AND s.id=? AND (? OR (s.archived=0 AND c.grade IS NOT NULL AND (w.published OR a.submitted IS NOT NULL)))`,
		work, student, admin).Scan(&doc, &answers, &v.Position, &v.Revision, &v.Filled, &v.Submitted, &v.Correct, &v.Mark)
	if err != nil {
		return a, v, err
	}
	if err = json.Unmarshal([]byte(doc), &a); err != nil {
		return a, v, err
	}
	if v.Revision == 0 {
		v.Answers = make([]string, len(a.Questions))
	} else {
		err = json.Unmarshal([]byte(answers), &v.Answers)
	}
	return a, v, err
}

func (s *school) save(student, work string, d Draft) (Progress, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return Progress{}, err
	}
	defer tx.Rollback()
	a, previous, err := readAttempt(tx, student, work, false)
	if err != nil {
		return Progress{}, err
	}
	if previous.Submitted != "" || previous.Revision != d.Revision {
		return Progress{}, conflict("Работа уже изменилась. Откройте сохранённую версию.")
	}
	n := len(a.Questions)
	if len(d.Answers) != n || d.Position < 0 || d.Position >= n {
		return Progress{}, invalid("Проверьте число ответов")
	}
	p := Progress{Student: student, Work: work, Position: d.Position, Revision: d.Revision + 1}
	for i, q := range a.Questions {
		answer := strings.TrimSpace(d.Answers[i])
		d.Answers[i] = answer
		if answer != "" {
			p.Filled++
		}
		valid, right := q.check(answer)
		if !valid {
			return Progress{}, invalid(fmt.Sprintf("Проверьте формат ответа в задаче %d", i+1))
		}
		if d.Submit && right {
			p.Correct++
		}
	}
	now := time.Now().UTC().Format(time.RFC3339)
	var submitted, correct, grade any
	if d.Submit {
		p.Submitted = now
		p.Mark = mark(p.Correct, n)
		submitted, correct, grade = now, p.Correct, p.Mark
	}
	raw, err := json.Marshal(d.Answers)
	if err != nil {
		return Progress{}, err
	}
	_, err = tx.Exec(`INSERT INTO attempts(student,work,answers,position,filled,revision,updated,submitted,correct,mark)
 VALUES(?,?,?,?,?,?,?,?,?,?)
 ON CONFLICT(student,work) DO UPDATE SET answers=excluded.answers,position=excluded.position,
 filled=excluded.filled,revision=excluded.revision,updated=excluded.updated,submitted=excluded.submitted,
 correct=excluded.correct,mark=excluded.mark`, student, work, string(raw), p.Position, p.Filled, p.Revision, now, submitted, correct, grade)
	if err != nil {
		return Progress{}, err
	}
	return p, tx.Commit()
}
