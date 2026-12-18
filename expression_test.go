package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestEquivalentExpressions(t *testing.T) {
	for _, pair := range [][2]string{
		{"2(x+3)", "2x+6"}, {"3/4", "0,75"}, {"(a-b)^2", "a²-2ab+b²"},
		{"(x^2-1)/(x-1)", "x+1"}, {"sqrt(8)", "2√2"}, {"sqrt(1/2)", "1/sqrt(2)"},
		{"x^-2", "1/x²"}, {"\\frac{3}{4}", "0.75"},
	} {
		if ok, right := expressionCheck(pair[0], pair[1]); !ok || !right {
			t.Errorf("expected equivalent %v", pair)
		}
	}
	for _, s := range []string{"2/0", "1/(x-x)", "(x+y)^999", "sqrt(-1)", "0^0", "2+", "?", "sqrt(x)"} {
		if valid, _ := expressionCheck(s, "1"); valid {
			t.Errorf("accepted %s", s)
		}
	}
	if valid, right := expressionCheck("x^2+1", "(x+1)^2"); !valid || right {
		t.Error("different polynomials")
	}
}

func TestPartialDraftAndLocalCopy(t *testing.T) {
	raw := `{"title":"Algebra","questions":[
 {"topic":"A","text":"A","level":3,"answer":"3/4","solution":"ok"},
 {"topic":"B","text":"B","level":3,"answer":"?","solution":"bad"},
 {"topic":"C","text":"C","level":3,"answer":12,"solution":"ok"}]}`
	s := school{dir: t.TempDir()}
	s.archiveAI(raw)
	paths, _ := filepath.Glob(filepath.Join(s.dir, "ai-responses", "*.txt"))
	if len(paths) != 1 {
		t.Fatal("missing copy")
	}
	if data, err := os.ReadFile(paths[0]); err != nil || string(data) != raw {
		t.Fatal("copy not identical")
	}
	v, err := parseAI(raw, aiInput{Grade: 8, Subject: "algebra"})
	if err != nil {
		t.Fatal(err)
	}
	a := v.(response)["draft"].(Assignment)
	issues := v.(response)["issues"].([]string)
	if len(a.Questions) != 3 || a.Questions[0].Format != "math" || issues[0] != "" || issues[1] == "" || issues[2] != "" || a.validate() == nil {
		t.Fatal("expected one bad question", issues)
	}
	a.Questions[1].Answer = "2"
	if err := a.validate(); err != nil {
		t.Fatal(err)
	}
}
