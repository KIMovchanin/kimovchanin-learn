package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type aiRoundTrip func(*http.Request) (*http.Response, error)

func (f aiRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestGenerationFormatAndUsage(t *testing.T) {
	s, _ := testSchool(t)
	c := aiConnection{Model: "gpt-6-luna", Key: rand.Text()}
	calls := 0
	s.ai.transport = aiRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		var payload struct {
			Input string
			Text  struct{ Format struct{ Type string } }
		}
		if json.NewDecoder(r.Body).Decode(&payload) != nil || !strings.Contains(payload.Input, "JSON") {
			t.Fatal("missing JSON instruction")
		}
		status := 400
		body := `{"error":{"message":"unsupported text.format json_schema"}}`
		switch calls {
		case 1:
			if payload.Text.Format.Type != "json_schema" {
				t.Fatal("schema missing")
			}
		case 2:
			if payload.Text.Format.Type != "json_object" {
				t.Fatal("missing compatibility mode")
			}
			status = 200
			body = `{"output":[{"content":[{"type":"output_text","text":"OK"}]}],"usage":{"input_tokens":1200,"output_tokens":456}}`
		default:
			status = 401
			body = `{"error":{"message":"` + c.Key + `"}}`
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	value, u, err := s.callModel(context.Background(), "openai", c, "test", "five")
	if err != nil || value != "OK" || u == nil || u.Input != 1200 || u.Output != 456 || calls != 2 {
		t.Fatal("failed fallback", err)
	}
	_, _, err = s.callModel(context.Background(), "openai", c, "test", "five")
	raw, _ := json.Marshal(err)
	if err == nil || strings.Contains(string(raw), c.Key) || calls != 3 || !strings.Contains(string(raw), "401") {
		t.Fatal("unsafe diagnostic or retry")
	}
	google := readUsage("google", []byte(`{"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":7,"thoughtsTokenCount":3,"totalTokenCount":60}}`))
	router := readUsage("openrouter", []byte(`{"usage":{"prompt_tokens":10,"completion_tokens":30,"cost":0.002}}`))
	if google.Output != 10 || *router.Cost != 0.002 {
		t.Fatal("usage")
	}
}

func TestModelLookupAndPricing(t *testing.T) {
	s, _ := testSchool(t)
	key := rand.Text()
	models := map[string]string{
		"api.openai.com":                    `{"data":[{"id":"gpt-test"},{"id":"text-embedding-3-small"}]}`,
		"generativelanguage.googleapis.com": `{"models":[{"name":"models/gemini-test","supportedGenerationMethods":["generateContent"]},{"name":"models/other","supportedGenerationMethods":["embedContent"]}]}`,
		"api.anthropic.com":                 `{"data":[{"id":"claude-test"}]}`,
		"api.mistral.ai":                    `{"data":[{"id":"mistral-test","aliases":["mistral-latest"]},{"id":"other","capabilities":{"completion_chat":false}}]}`,
		"openrouter.ai":                     `{"data":{"label":"private"}}`,
	}
	s.ai.transport = aiRoundTrip(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.URL.Scheme != "https" || strings.Contains(r.URL.String(), key) {
			t.Fatal("unsafe lookup")
		}
		h := map[string]string{"api.anthropic.com": "x-api-key", "generativelanguage.googleapis.com": "x-goog-api-key"}[r.URL.Host]
		if h == "" {
			h = "Authorization"
		}
		if !strings.HasSuffix(r.Header.Get(h), key) {
			t.Fatal("missing credentials")
		}
		if r.URL.Host == "openrouter.ai" && r.URL.Path != "/api/v1/key" {
			t.Fatal("public endpoint cannot verify key")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(models[r.URL.Host]))}, nil
	})
	for _, p := range aiProviders {
		data, _ := json.Marshal(map[string]string{"provider": p.ID, "key": key})
		v, err := s.aiCheck(httptest.NewRequest("POST", "/", strings.NewReader(string(data))))
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(v)
		if strings.Contains(string(raw), "private") || strings.Contains(string(raw), key) || strings.Contains(string(raw), "other") || strings.Contains(string(raw), "embedding") {
			t.Fatal("unexpected model metadata")
		}
		if p.ID != "openrouter" && !strings.Contains(string(raw), "-test") {
			t.Fatal(p.ID)
		}
	}
	router := parseCatalog([]byte(`{"data":[{"id":"vendor/test","pricing":{"prompt":"0.000002","completion":"0.000005"}},{"id":"z/free","pricing":{"prompt":"0","completion":"0"}},{"id":"z/unknown","pricing":{"prompt":"-1","completion":"-1"}}]}`), true)["openrouter"]
	if router["vendor/test"][0].Input != 2 || router["vendor/test"][0].Output != 5 || len(router["z/free"]) != 1 || len(router["z/unknown"]) != 0 {
		t.Fatal("incorrect per-million prices")
	}
	direct := parseCatalog([]byte(`{"anthropic":{"models":{"claude-test":{"cost":{"input":3,"output":15,"tiers":[{"tier":{"type":"context","size":5000},"input":4,"output":18}]}}}}}`), false)["claude"]
	if len(direct["claude-test"]) != 2 || direct["claude-test"][1].Over != 5000 {
		t.Fatal("missing context tier")
	}
}

func TestTeacherAI(t *testing.T) {
	s, _ := testSchool(t)
	h := s.handler(true, "127.0.0.1:8080", nil)
	token := s.access.create(teacherIdentity, time.Now())
	key := rand.Text()
	call := func(method, path, body string, status int) string {
		t.Helper()
		req := httptest.NewRequest(method, "http://127.0.0.1:8080/api/teacher/"+path, strings.NewReader(body))
		req.RemoteAddr = "127.0.0.1:3333"
		req.Header.Set("Content-Type", "application/json")
		if status != 401 {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if strings.Contains(w.Body.String(), key) {
			t.Fatal("key exposed")
		}
		if w.Code != status {
			t.Fatalf("unexpected %s %d %s", path, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	call("GET", "ai/settings", "", 401)
	call("POST", "ai/check", "{}", 401)
	call("GET", "ai/catalog?provider=openai", "", 401)
	call("POST", "ai/generate", "{}", 401)
	call("PUT", "ai/settings", `{"provider":"other","model":"x","key":"ignored"}`, 400)
	s.ai.transport = aiRoundTrip(func(*http.Request) (*http.Response, error) {
		t.Fatal("metadata or masked key sent to provider")
		return nil, nil
	})
	for _, input := range []string{"key_" + key, "sk-proj-..." + key} {
		call("POST", "ai/check", `{"provider":"openai","key":"`+input+`"}`, 400)
		call("PUT", "ai/settings", `{"provider":"openai","model":"valid","key":"`+input+`"}`, 400)
	}
	s.ai.transport = aiRoundTrip(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 401, Body: io.NopCloser(strings.NewReader(`{"error":{"message":"Missing scopes: api.model.read ` + key + `"}}`))}, nil
	})
	if !strings.Contains(call("POST", "ai/check", `{"provider":"openai","key":"`+key+`"}`, 403), "List models") {
		t.Fatal("restricted key misclassified")
	}
	sample, _ := json.Marshal(aiExample)
	var draft Assignment
	for _, tc := range []struct{ id, host, header, body string }{
		{"openai", "api.openai.com", "Authorization", `{"output":[{"content":[{"type":"output_text","text":` + string(sample) + `}]}]}`},
		{"google", "generativelanguage.googleapis.com", "x-goog-api-key", `{"candidates":[{"content":{"parts":[{"text":` + string(sample) + `}]}}]}`},
		{"claude", "api.anthropic.com", "x-api-key", `{"content":[{"type":"text","text":` + string(sample) + `}]}`},
		{"mistral", "api.mistral.ai", "Authorization", `{"choices":[{"message":{"content":` + string(sample) + `}}]}`},
		{"openrouter", "openrouter.ai", "Authorization", `{"choices":[{"message":{"content":` + string(sample) + `}}]}`},
	} {
		s.ai.transport = aiRoundTrip(func(r *http.Request) (*http.Response, error) {
			b, _ := io.ReadAll(r.Body)
			if r.URL.Host != tc.host || r.URL.Scheme != "https" || !strings.HasSuffix(r.Header.Get(tc.header), key) || strings.Contains(string(b), key) || !strings.Contains(string(b), "questions") || !strings.Contains(string(b), "Физика") || strings.Contains(string(b), "secret") {
				t.Fatal("bad provider contract", tc.id)
			}
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(tc.body))}, nil
		})
		call("PUT", "ai/settings", `{"provider":"`+tc.id+`","model":"valid","key":"`+key+`"}`, 200)
		if persistentAI {
			raw, err := os.ReadFile(filepath.Join(s.dir, "ai.key"))
			if err != nil || strings.Contains(string(raw), key) {
				t.Fatal("unprotected API key")
			}
		}
		call("GET", "ai/settings", "", 200)
		body := `{"provider":"` + tc.id + `","model":"valid","grade":7,"subject":"physics","title":"Свой тест","prompt":"Два задания"}`
		var out struct{ Draft Assignment }
		if err := json.Unmarshal([]byte(call("POST", "ai/generate", body, 200)), &out); err != nil {
			t.Fatal(err)
		}
		draft = out.Draft
		if draft.Grade != 7 || draft.Title != "Свой тест" || draft.ID == "example-physics-9" || draft.Mode != 6 || len(draft.Questions) != 2 {
			t.Fatal("wrong draft")
		}
	}
	if w, _ := s.works(7, ""); len(w) != 0 {
		t.Fatal("auto-published")
	}
	raw, _ := json.Marshal(draft)
	call("POST", "works", string(raw), 200)
	if w, _ := s.works(7, ""); len(w) != 1 || !w[0].Published {
		t.Fatal("publish failed")
	}
	call("POST", "ai/generate", `{"grade":7,"subject":"missing","prompt":"hi"}`, 400)
	if v, err := parseAI(strings.Replace(aiExample, `"answer": "10"`, `"answer": "?"`, 1), aiInput{Grade: 7, Subject: "physics"}); err != nil || v.(response)["issues"].([]string)[0] == "" {
		t.Fatal("bad answer accepted")
	}
	call("DELETE", "ai/settings", `{"provider":"openrouter"}`, 200)
	call("POST", "ai/generate", `{"grade":7,"subject":"physics","prompt":"hi"}`, 409)
}
