package main

import (
	"regexp"
	"strconv"
	"strings"
)

type Class struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

func (s *school) classes() ([]Class, error) {
	rows, err := s.db.Query("SELECT id,name FROM classes ORDER BY id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	entries := []Class{}
	for rows.Next() {
		var c Class
		if err = rows.Scan(&c.ID, &c.Name); err != nil {
			return nil, err
		}
		entries = append(entries, c)
	}
	return entries, rows.Err()
}

func (s *school) requireClass(id int) error {
	var found bool
	if err := s.db.QueryRow("SELECT EXISTS(SELECT 1 FROM classes WHERE id=?)", id).Scan(&found); err != nil {
		return err
	}
	if !found {
		return invalid("Такого класса нет. Сначала добавьте его в панели учителя.")
	}
	return nil
}

var sectionName = regexp.MustCompile(`^([0-9]{1,2})[ -]?([А-Яа-яЁёA-Za-z])$`)
var digitsOnly = regexp.MustCompile(`^[0-9]+$`)

func (s *school) addClass(name string, copyFrom int) (Class, error) {
	name = normalize(name)
	if !label(name, 24) {
		return Class{}, invalid("Введите название класса длиной до 24 символов")
	}
	if parts := sectionName.FindStringSubmatch(name); parts != nil {
		name = parts[1] + strings.ToUpper(parts[2])
	}
	if copyFrom != 0 {
		if err := s.requireClass(copyFrom); err != nil {
			return Class{}, err
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Class{}, err
	}
	defer tx.Rollback()
	// Keep numeric identifiers stable for pre-existing assignments. Named
	// sections have a separate key space so 9, 9А and 9Б never share records.
	c := Class{Name: name}
	if digitsOnly.MatchString(name) {
		c.ID, err = strconv.Atoi(name)
		if err != nil || c.ID < 1 || c.ID > 99 {
			return Class{}, invalid("Номер класса должен быть от 1 до 99")
		}
		c.Name = strconv.Itoa(c.ID)
	} else if err = tx.QueryRow("SELECT max(100,coalesce(max(id),0)+1) FROM classes").Scan(&c.ID); err != nil {
		return Class{}, err
	}
	res, err := tx.Exec("INSERT INTO classes(id,name,name_key) VALUES(?,?,?) ON CONFLICT DO NOTHING", c.ID, c.Name, strings.ToLower(c.Name))
	if err != nil {
		return Class{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Class{}, conflict("Такой класс уже существует")
	}
	if copyFrom != 0 {
		if _, err = tx.Exec("INSERT INTO subjects(grade,id,name) SELECT ?,id,name FROM subjects WHERE grade=? AND enabled=1", c.ID, copyFrom); err != nil {
			return Class{}, err
		}
	}
	return c, tx.Commit()
}
