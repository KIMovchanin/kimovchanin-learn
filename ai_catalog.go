package main

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Lookup and generation use the same fixed hosts, API headers and redirect policy.
// Only authenticated discovery sends a key. Never forward a provider error body.
func (s *school) aiLookup(ctx context.Context, endpoint, provider, key string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, invalid("Некорректный запрос списка моделей")
	}
	req.Header.Set("Accept", "application/json")
	if key != "" {
		authorizeProvider(req, provider, key)
	}
	res, err := s.aiClient(14 * time.Second).Do(req)
	if err != nil {
		return nil, problem{502, "Нет ответа от сервиса. Проверьте интернет и повторите."}
	}
	defer res.Body.Close()
	if provider == "openai" && (res.StatusCode == 400 || res.StatusCode == 401 || res.StatusCode == 403) {
		return nil, openAIModelListError(res)
	}
	switch res.StatusCode {
	case 200:
	case 400, 401:
		return nil, invalid("Сервис отклонил ключ. Проверьте ключ и выбранный сервис.")
	case 403:
		return nil, problem{403, "Нет доступа к списку моделей. Проверьте права ключа и доступность сервиса."}
	case 429:
		return nil, problem{429, "Сервис ограничил частоту запросов. Повторите проверку позже."}
	default:
		return nil, problem{502, "Сервис не вернул список моделей. Повторите позже."}
	}
	const limit = 24 << 20
	b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(b) > limit {
		return nil, problem{502, "Не удалось прочитать каталог моделей"}
	}
	return b, nil
}

// OpenAI may include a fragment of the submitted key in an error. Only return local messages.
func openAIModelListError(res *http.Response) error {
	var body struct {
		Error struct{ Code, Message string }
	}
	_ = json.NewDecoder(io.LimitReader(res.Body, 16<<10)).Decode(&body)
	code := strings.ToLower(body.Error.Code)
	msg := strings.ToLower(body.Error.Message)
	switch {
	case code == "invalid_api_key" || strings.Contains(msg, "incorrect api key"):
		return invalid("OpenAI не принял ключ. Проверьте, что вставили полный Secret Key, а не Tracking ID.")
	case strings.Contains(msg, "model.read") || strings.Contains(msg, "missing scopes") || code == "insufficient_permissions":
		return problem{403, "OpenAI ограничил доступ к списку моделей. Проверьте разрешение List models (Read). Модель можно выбрать из справочника."}
	case code == "ip_not_authorized" || strings.Contains(msg, "ip not authorized") || strings.Contains(msg, "ip allowlist"):
		return problem{403, "OpenAI отклонил IP-адрес. Проверьте список разрешённых адресов проекта или организации."}
	case code == "unsupported_country_region_territory":
		return problem{403, "OpenAI сообщил, что API недоступен в этом регионе."}
	case res.StatusCode == 401:
		return invalid("OpenAI не подтвердил авторизацию (401). Проверьте Secret Key и доступ к проекту. Tracking ID не подходит.")
	case res.StatusCode == 403:
		return problem{403, "OpenAI ограничил доступ к каталогу моделей (403). Проверьте права ключа и проекта."}
	default:
		return problem{502, "OpenAI не принял запрос списка моделей (400). Проверить ключ не удалось."}
	}
}

func textModel(id string) bool {
	if !modelName.MatchString(id) {
		return false
	}
	id = strings.ToLower(id)
	for _, skip := range []string{"embedding", "moderation", "imagegen", "gpt-image", "dall-e", "tts-", "-tts", "-audio", "realtime", "transcribe", "whisper", "sora-", "speech", "imagen-", "veo-", "music-", "native-audio", "-image-", "-image-preview", "-live-", "computer-use", "-search-preview"} {
		if strings.Contains(id, skip) {
			return false
		}
	}
	return true
}

func (s *school) aiCheck(r *http.Request) (any, error) {
	var input struct {
		Provider string `json:"provider"`
		Key      string `json:"key"`
	}
	if err := decode(r, &input); err != nil {
		return nil, err
	}
	provider := input.Provider
	var endpoint string
	switch provider {
	case "openai":
		endpoint = "https://api.openai.com/v1/models"
	case "google":
		endpoint = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000"
	case "claude":
		endpoint = "https://api.anthropic.com/v1/models?limit=100"
	case "mistral":
		endpoint = "https://api.mistral.ai/v1/models"
	case "openrouter":
		endpoint = "https://openrouter.ai/api/v1/key" // /models is public and cannot validate a key
	default:
		return nil, invalid("Выберите сервис ИИ")
	}
	key := strings.TrimSpace(input.Key)
	if key == "" {
		s.ai.mu.Lock()
		cfg, err := s.readAI()
		s.ai.mu.Unlock()
		if err != nil {
			return nil, err
		}
		key = cfg.Accounts[provider].Key
	}
	if err := validateAPIKey(provider, key); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(r.Context(), 14*time.Second)
	defer cancel()
	ids := []string{}
	bad := problem{502, "Неожиданный ответ сервиса. Проверить подключение не удалось."}
	next := endpoint
	for page := 0; next != "" && page < 10; page++ {
		raw, err := s.aiLookup(ctx, next, provider, key)
		if err != nil {
			return nil, err
		}
		if provider == "openrouter" {
			var account struct{ Data struct{ Label string } }
			if json.Unmarshal(raw, &account) != nil || account.Data.Label == "" {
				return nil, bad
			}
			return response{"connected": true}, nil
		}
		var res struct {
			Models []struct {
				Name    string
				Methods []string `json:"supportedGenerationMethods"`
			}
			NextPageToken string
			Data          []struct {
				ID           string
				Aliases      []string
				Capabilities struct {
					Chat *bool `json:"completion_chat"`
				}
			}
			More bool   `json:"has_more"`
			Last string `json:"last_id"`
		}
		if json.Unmarshal(raw, &res) != nil {
			return nil, bad
		}
		next = ""
		if provider == "google" {
			if res.Models == nil {
				return nil, bad
			}
			for _, model := range res.Models {
				if slices.Contains(model.Methods, "generateContent") {
					ids = append(ids, strings.TrimPrefix(model.Name, "models/"))
				}
			}
			if res.NextPageToken != "" {
				next = endpoint + "&pageToken=" + url.QueryEscape(res.NextPageToken)
			}
		} else {
			if res.Data == nil {
				return nil, bad
			}
			for _, model := range res.Data {
				if provider == "mistral" && model.Capabilities.Chat != nil && !*model.Capabilities.Chat {
					continue
				}
				if provider == "openai" && !(strings.HasPrefix(model.ID, "gpt-") || strings.HasPrefix(model.ID, "chatgpt-") || strings.HasPrefix(model.ID, "ft:") || strings.HasPrefix(model.ID, "o") || strings.HasPrefix(model.ID, "codex-")) {
					continue
				}
				ids = append(ids, model.ID)
				if provider == "mistral" {
					ids = append(ids, model.Aliases...)
				}
			}
			if provider == "claude" && res.More && res.Last != "" {
				next = endpoint + "&after_id=" + url.QueryEscape(res.Last)
			}
		}
	}
	ids = slices.DeleteFunc(ids, func(id string) bool { return !textModel(id) })
	slices.Sort(ids)
	return response{"connected": true, "models": slices.Compact(ids)}, nil
}

// Prices are USD per million uncached text tokens. Missing prices are not zero.
type tokenRate struct {
	Input  float64 `json:"input"`
	Output float64 `json:"output"`
	Over   int     `json:"over,omitempty"`
}
type catalog map[string][]tokenRate
type catalogCache struct {
	mu        sync.Mutex
	fetched   time.Time
	providers map[string]catalog
}

func rate(input, output json.RawMessage, scale float64, over int) []tokenRate {
	value := func(raw json.RawMessage) (float64, bool) {
		n, err := strconv.ParseFloat(strings.Trim(string(raw), "\""), 64)
		return n * scale, err == nil && n >= 0 && !math.IsInf(n*scale, 0) && !math.IsNaN(n)
	}
	in, ok := value(input)
	out, valid := value(output)
	if !ok || !valid {
		return nil
	}
	return []tokenRate{{in, out, over}}
}

func parseCatalog(raw []byte, router bool) map[string]catalog {
	result := map[string]catalog{}
	if router {
		var list struct {
			Data []struct {
				ID           string
				Architecture struct {
					Output []string `json:"output_modalities"`
				}
				Pricing struct {
					Prompt, Completion json.RawMessage
					Overrides          []struct {
						Min                int `json:"min_prompt_tokens"`
						Prompt, Completion json.RawMessage
					}
				}
			}
		}
		if json.Unmarshal(raw, &list) != nil {
			return nil
		}
		models := catalog{}
		for _, m := range list.Data {
			if !textModel(m.ID) || (len(m.Architecture.Output) > 0 && !slices.Contains(m.Architecture.Output, "text")) {
				continue
			}
			p := m.Pricing
			rates := rate(p.Prompt, p.Completion, 1e6, 0)
			for _, t := range p.Overrides {
				if len(rates) > 0 && t.Min > 0 {
					rates = append(rates, rate(t.Prompt, t.Completion, 1e6, t.Min)...)
				}
			}
			models[m.ID] = rates
		}
		result["openrouter"] = models
		return result
	}
	var direct map[string]json.RawMessage
	if json.Unmarshal(raw, &direct) != nil {
		return nil
	}
	for provider, source := range map[string]string{"openai": "openai", "claude": "anthropic", "google": "google", "mistral": "mistral"} {
		var entries struct{ Models map[string]json.RawMessage }
		if json.Unmarshal(direct[source], &entries) != nil {
			continue
		}
		models := catalog{}
		for id, entry := range entries.Models {
			var m struct {
				Modalities struct{ Output []string }
				Cost       struct {
					Input, Output json.RawMessage
					Tiers         []struct {
						Input, Output json.RawMessage
						Tier          struct {
							Type string
							Size int
						}
					}
				}
			}
			if !textModel(id) || json.Unmarshal(entry, &m) != nil || (len(m.Modalities.Output) > 0 && !slices.Contains(m.Modalities.Output, "text")) {
				continue
			}
			rates := rate(m.Cost.Input, m.Cost.Output, 1, 0)
			for _, t := range m.Cost.Tiers {
				if len(rates) > 0 && t.Tier.Type == "context" && t.Tier.Size > 0 {
					rates = append(rates, rate(t.Input, t.Output, 1, t.Tier.Size)...)
				}
			}
			models[id] = rates
		}
		result[provider] = models
	}
	return result
}

// Cache public prices separately from account-specific lists. No keys or school data in this cache.
func (s *school) aiCatalog(r *http.Request) (any, error) {
	provider := r.URL.Query().Get("provider")
	if !knownProvider(provider) {
		return nil, invalid("Выберите сервис ИИ")
	}
	router := provider == "openrouter"
	cache := &s.ai.prices[0]
	source := "https://models.dev/api.json"
	if router {
		source = "https://openrouter.ai/api/v1/models"
		cache = &s.ai.prices[1]
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if time.Since(cache.fetched) > time.Hour || len(cache.providers[provider]) == 0 {
		raw, err := s.aiLookup(r.Context(), source, "", "")
		if err == nil {
			parsed := parseCatalog(raw, router)
			if len(parsed[provider]) > 0 {
				cache.providers = parsed
				cache.fetched = time.Now()
			}
		}
	}
	if len(cache.providers[provider]) == 0 {
		return nil, problem{502, "Каталог цен временно недоступен"}
	}
	return response{"models": cache.providers[provider], "fetched": cache.fetched.UTC(), "stale": time.Since(cache.fetched) > time.Hour}, nil
}
