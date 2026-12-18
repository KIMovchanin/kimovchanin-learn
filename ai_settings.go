package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

var aiProviders = []struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Default string `json:"defaultModel"`
}{
	{"openai", "OpenAI", "gpt-4.1-mini"},
	{"google", "Google AI · Gemini", "gemini-3.5-flash-lite"},
	{"claude", "Anthropic · Claude", "claude-sonnet-4-6"},
	{"mistral", "Mistral", "mistral-small-latest"},
	{"openrouter", "OpenRouter", "openai/gpt-4.1-mini"},
}

type aiConnection struct {
	Model string `json:"model"`
	Key   string `json:"key"`
}
type aiConfig struct {
	Active   string
	Accounts map[string]aiConnection
}
type aiState struct {
	mu         sync.Mutex
	generation sync.Mutex
	volatile   []byte
	transport  http.RoundTripper
	prices     [2]catalogCache
}

func (s *school) aiClient(timeout time.Duration) *http.Client {
	return &http.Client{Timeout: timeout, Transport: s.ai.transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func validateAPIKey(provider, key string) error {
	if provider == "openai" && key != "" {
		id := strings.ToLower(key)
		switch {
		case strings.HasPrefix(id, "key_"), strings.HasPrefix(id, "key-"), strings.HasPrefix(id, "tracking"):
			return invalid("Похоже, это Tracking ID. Вставьте Secret Key из окна создания ключа OpenAI.")
		case strings.Contains(key, "..."), strings.ContainsAny(key, "…*•"):
			return invalid("Часть ключа скрыта. Вставьте полный Secret Key из окна создания ключа OpenAI.")
		case strings.HasPrefix(id, "bearer "):
			return invalid("Вставьте только Secret Key без слова Bearer.")
		}
	}
	if key == "" || len(key) > 4096 || strings.IndexFunc(key, func(r rune) bool { return r < 33 || r > 126 }) != -1 {
		return invalid("Укажите ключ API без пробелов")
	}
	return nil
}

func knownProvider(id string) bool {
	for _, p := range aiProviders {
		if p.ID == id {
			return true
		}
	}
	return false
}

func (s *school) readAI() (aiConfig, error) {
	cfg := aiConfig{Accounts: make(map[string]aiConnection)}
	b := s.ai.volatile
	if persistentAI {
		sealed, err := os.ReadFile(filepath.Join(s.dir, "ai.key"))
		if os.IsNotExist(err) {
			return cfg, nil
		}
		if err != nil {
			return cfg, err
		}
		b, err = protectAI(sealed, true)
		if err != nil {
			return cfg, problem{409, "Не удалось расшифровать data/ai.key для этой учётной записи Windows. Переместите этот файл в закрытую папку и настройте ИИ заново."}
		}
	}
	if len(b) > 0 {
		if err := json.Unmarshal(b, &cfg); err != nil {
			return cfg, err
		}
	}
	return cfg, nil
}

func (s *school) writeAI(cfg aiConfig) error {
	raw, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	if !persistentAI {
		s.ai.volatile = raw
		return nil
	}
	sealed, err := protectAI(raw, false)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(s.dir, "ai-*.key")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(sealed)
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), filepath.Join(s.dir, "ai.key"))
}

var modelName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,159}$`)

// Never send stored secrets back to the teacher's browser.
func (s *school) aiSettings(r *http.Request) (any, error) {
	var form struct {
		Provider string `json:"provider"`
		aiConnection
	}
	if r.Method != http.MethodGet {
		if err := decode(r, &form); err != nil {
			return nil, err
		}
		if !knownProvider(form.Provider) {
			return nil, invalid("Выберите сервис ИИ")
		}
	}
	s.ai.mu.Lock()
	defer s.ai.mu.Unlock()
	cfg, err := s.readAI()
	if err != nil {
		return nil, err
	}
	if r.Method != http.MethodGet {
		if r.Method == http.MethodDelete {
			delete(cfg.Accounts, form.Provider)
			if cfg.Active == form.Provider {
				cfg.Active = ""
			}
		} else {
			c := form.aiConnection
			c.Model = strings.TrimSpace(c.Model)
			if !modelName.MatchString(c.Model) || (form.Provider == "google" && strings.ContainsAny(c.Model, "/:")) {
				return nil, invalid("Проверьте идентификатор модели")
			}
			c.Key = strings.TrimSpace(c.Key)
			if c.Key == "" {
				c.Key = cfg.Accounts[form.Provider].Key
			}
			if err := validateAPIKey(form.Provider, c.Key); err != nil {
				return nil, err
			}
			cfg.Active = form.Provider
			cfg.Accounts[form.Provider] = c
		}
		if err = s.writeAI(cfg); err != nil {
			return nil, err
		}
	}
	models := map[string]string{}
	for id, c := range cfg.Accounts {
		models[id] = c.Model
	}
	return response{"active": cfg.Active, "providers": aiProviders, "models": models, "persistent": persistentAI}, nil
}
