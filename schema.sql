CREATE TABLE classes (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    name_key TEXT NOT NULL UNIQUE
);
INSERT INTO classes VALUES
    (4,'4','4'), (5,'5','5'), (6,'6','6'), (7,'7','7'),
    (8,'8','8'), (9,'9','9'), (10,'10','10'), (11,'11','11');

CREATE TABLE students (
    id TEXT PRIMARY KEY,
    grade INTEGER NOT NULL REFERENCES classes(id),
    name TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
    UNIQUE(grade, name)
);
CREATE TABLE IF NOT EXISTS subjects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);
CREATE TABLE class_subjects (
    grade INTEGER NOT NULL REFERENCES classes(id),
    subject TEXT NOT NULL REFERENCES subjects(id),
    PRIMARY KEY (grade, subject)
);


CREATE TABLE works (
    id TEXT PRIMARY KEY,
    grade INTEGER NOT NULL REFERENCES classes(id),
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
PRAGMA user_version = 2;
