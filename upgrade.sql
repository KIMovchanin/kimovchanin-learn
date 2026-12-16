-- v3: the subject code belongs to its class. Keep every existing attempt,
-- including those for subjects which were switched off before the upgrade.
ALTER TABLE attempts RENAME TO old_attempts;
ALTER TABLE works RENAME TO old_works;
ALTER TABLE students RENAME TO old_students;
ALTER TABLE subjects RENAME TO old_subjects;
DROP INDEX work_class;
DROP INDEX attempts_work;

CREATE TABLE students (
    id TEXT PRIMARY KEY,
    grade INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
    UNIQUE(grade, name)
);
INSERT INTO students SELECT * FROM old_students ORDER BY rowid;

CREATE TABLE subjects (
    grade INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
    PRIMARY KEY(grade,id),
    UNIQUE(grade,name)
);
CREATE UNIQUE INDEX subject_code ON subjects(grade,id COLLATE NOCASE);
INSERT INTO subjects(grade,id,name,enabled)
 SELECT refs.grade,s.id,s.name,c.grade IS NOT NULL
 FROM (SELECT grade,subject FROM class_subjects UNION SELECT grade,subject FROM old_works) refs
 JOIN old_subjects s ON s.id=refs.subject
 LEFT JOIN class_subjects c ON c.grade=refs.grade AND c.subject=refs.subject
 ORDER BY refs.grade,s.rowid;

CREATE TABLE works (
    id TEXT PRIMARY KEY,
    grade INTEGER NOT NULL,
    subject TEXT NOT NULL,
    title TEXT NOT NULL,
    total INTEGER NOT NULL CHECK(total>0),
    mode INTEGER NOT NULL CHECK(mode BETWEEN 1 AND 6),
    published INTEGER NOT NULL DEFAULT 1 CHECK(published IN (0,1)),
    content TEXT NOT NULL CHECK(json_valid(content)),
    FOREIGN KEY(grade,subject) REFERENCES subjects(grade,id)
        ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE INDEX work_class ON works(grade,subject);
INSERT INTO works SELECT * FROM old_works ORDER BY rowid;

CREATE TABLE attempts (
    student TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    work TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    answers TEXT NOT NULL CHECK(json_valid(answers)),
    position INTEGER NOT NULL,
    filled INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    updated TEXT NOT NULL,
    submitted TEXT,
    correct INTEGER,
    mark INTEGER CHECK(mark BETWEEN 2 AND 5),
    PRIMARY KEY (student, work),
    CHECK ((submitted IS NULL AND mark IS NULL AND correct IS NULL)
        OR (submitted IS NOT NULL AND mark IS NOT NULL AND correct IS NOT NULL))
);
CREATE INDEX attempts_work ON attempts(work);
INSERT INTO attempts SELECT * FROM old_attempts;

DROP TABLE old_attempts;
DROP TABLE old_works;
DROP TABLE old_students;
DROP TABLE class_subjects;
DROP TABLE old_subjects;

-- An old JSON seed must not undo an explicit edit or deletion on restart.
CREATE TABLE local_edits (work TEXT PRIMARY KEY);
CREATE TRIGGER work_removed AFTER DELETE ON works BEGIN
    INSERT INTO local_edits VALUES(OLD.id) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER work_edited AFTER UPDATE OF subject,title ON works BEGIN
    INSERT INTO local_edits VALUES(NEW.id) ON CONFLICT DO NOTHING;
    UPDATE works SET content=json_set(content,'$.subject',NEW.subject,'$.title',NEW.title) WHERE id=NEW.id;
END;

UPDATE subjects AS s SET id='pe'
 WHERE name='Физическая культура' AND length(id)=26
 AND NOT EXISTS (SELECT 1 FROM subjects t WHERE t.grade=s.grade AND t.id='pe');

CREATE TABLE work_images (
    work TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    src TEXT NOT NULL,
    PRIMARY KEY(work,id)
);

PRAGMA user_version=3;
