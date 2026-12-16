-- Applied only on a new database, never on top of an edited roster.
CREATE TABLE students (
    id TEXT PRIMARY KEY,
    grade INTEGER NOT NULL CHECK(grade BETWEEN 4 AND 11),
    name TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
    UNIQUE(grade, name)
);
CREATE TABLE subjects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);
CREATE TABLE class_subjects (
    grade INTEGER NOT NULL CHECK(grade BETWEEN 4 AND 11),
    subject TEXT NOT NULL REFERENCES subjects(id),
    PRIMARY KEY (grade, subject)
);
INSERT INTO subjects VALUES
    ('physics','Физика'), ('cs','Информатика'),
    ('algebra','Алгебра'), ('geometry','Геометрия');
INSERT INTO class_subjects VALUES
    (7,'physics'), (7,'cs'), (8,'physics'), (8,'cs'),
    (8,'algebra'), (8,'geometry'), (9,'physics'), (9,'cs');

CREATE TABLE works (
    id TEXT PRIMARY KEY,
    grade INTEGER NOT NULL CHECK(grade BETWEEN 4 AND 11),
    subject TEXT NOT NULL REFERENCES subjects(id),
    title TEXT NOT NULL,
    total INTEGER NOT NULL CHECK(total > 0),
    mode INTEGER NOT NULL CHECK(mode BETWEEN 1 AND 6),
    published INTEGER NOT NULL DEFAULT 1 CHECK(published IN (0,1)),
    content TEXT NOT NULL CHECK(json_valid(content))
);
CREATE INDEX work_class ON works(grade, subject);
CREATE TABLE attempts (
    student TEXT NOT NULL REFERENCES students(id),
    work TEXT NOT NULL REFERENCES works(id),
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
PRAGMA user_version = 1;
