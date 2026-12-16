package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestClassChangesAndSeedFiles(t *testing.T) {
	s, id := testSchool(t)
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	a, _, err := readAttempt(s.db, id, "demo", true)
	must(err)
	raw, err := json.Marshal(a)
	must(err)
	seeds := filepath.Join(s.dir, "assignments")
	must(os.MkdirAll(seeds, 0700))
	must(os.WriteFile(filepath.Join(seeds, "demo.json"), raw, 0600))
	_, err = s.save(id, a.ID, Draft{Answers: []string{"5", ""}})
	must(err)
	must(s.change("UPDATE works SET published=0 WHERE id=?", a.ID))
	works, err := s.works(9, id)
	must(err)
	if len(works) != 1 || works[0].Published {
		t.Fatal("closed work is not listed")
	}
	if _, _, err = readAttempt(s.db, id, "demo", false); err != errNoRows {
		t.Fatal("opened a closed draft", err)
	}
	if _, err = s.save(id, "demo", Draft{Revision: 1, Answers: []string{"1", "Б"}, Submit: true}); err != errNoRows {
		t.Fatal("submitted closed work", err)
	}
	must(s.change("UPDATE works SET published=1,title='Изменено' WHERE id=?", a.ID))
	must(s.putSubject(9, "physics", subjectInput{"mechanics", "Механика", true}))
	must(s.loadFiles())
	doc, p, err := readAttempt(s.db, id, "demo", false)
	must(err)
	if p.Answers[0] != "5" || doc.Title != "Изменено" || doc.Subject != "mechanics" {
		t.Fatal("lost draft or edits")
	}
	list, err := s.subjects(7, true)
	must(err)
	if len(list) != 2 || list[0].ID != "physics" {
		t.Fatal("changes leaked between classes")
	}
	must(s.change("DELETE FROM students WHERE id=?", id))
	var n int
	must(s.db.QueryRow("SELECT count(*) FROM attempts").Scan(&n))
	if n != 0 {
		t.Fatal("orphan attempt")
	}
	must(s.change("DELETE FROM classes WHERE id=9"))
	must(s.loadFiles())
	_, err = s.addClass("9", 7)
	must(err)
	must(s.loadFiles())
	works, err = s.works(9, "")
	must(err)
	if len(works) != 0 {
		t.Fatal("deleted work returned from disk")
	}
}

func TestUpgradeWithHiddenWork(t *testing.T) {
	s, id := testSchool(t)
	// Recreate a v2 fixture, without using any school data.
	doc, _, err := readAttempt(s.db, id, "demo", true)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(doc)
	_, err = s.db.Exec(`DROP TABLE work_images; DROP TABLE attempts; DROP TABLE works; DROP TABLE subjects; DROP TABLE students;
 DROP TABLE classes; DROP TABLE local_edits;` + schema + initialSubjects)
	if err != nil {
		t.Fatal(err)
	}
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	mustExec("INSERT INTO students(id,grade,name) VALUES(?,9,'Тест')", id)
	mustExec("INSERT INTO works VALUES('demo',9,'physics','Тест',2,6,1,?)", string(raw))
	mustExec("INSERT INTO attempts VALUES(?,'demo','[\"7\",\"\"]',1,1,1,'now',NULL,NULL,NULL)", id)
	mustExec("DELETE FROM class_subjects WHERE grade=9 AND subject='physics'")
	mustExec("INSERT INTO subjects VALUES('ABCDEFGHIJKLMNOPQRSTUVWXY2','Физическая культура')")
	mustExec("INSERT INTO class_subjects VALUES(7,'ABCDEFGHIJKLMNOPQRSTUVWXY2')")
	if err = s.migrate(); err != nil {
		t.Fatal(err)
	}
	_, p, err := readAttempt(s.db, id, "demo", true)
	if err != nil || p.Answers[0] != "7" {
		t.Fatal("lost old answer", err)
	}
	if _, _, err = readAttempt(s.db, id, "demo", false); err != errNoRows {
		t.Fatal("hidden work exposed", err)
	}
	var code string
	if err = s.db.QueryRow("SELECT id FROM subjects WHERE name='Физическая культура' AND grade=7").Scan(&code); err != nil || code != "pe" {
		t.Fatal(code, err)
	}
	copies, err := filepath.Glob(filepath.Join(s.dir, "backups", "*.sqlite"))
	if err != nil || len(copies) != 1 {
		t.Fatal("missing backup", err)
	}
}
