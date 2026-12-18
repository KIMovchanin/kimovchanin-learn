package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"
)

// Endpoints are fixed. Only the model identifier comes from settings.
func providerRequest(ctx context.Context, id string, c aiConnection, system, input string, strict bool) (*http.Request, error) {
	var endpoint string
	var body response
	jsonMode := response{"type": "json_object"}
	input = "Верни ответ в формате JSON по инструкции. Данные учителя записаны ниже.\n" + input
	if strict {
		system += "\nСоблюдай схему. Для консультации заполни только message, оставь остальные строки и массивы пустыми. Для задач без единиц укажи пустую строку, для точных чисел допуск 0."
	}
	switch id {
	case "openai":
		endpoint = "https://api.openai.com/v1/responses"
		body = response{"model": c.Model, "instructions": system, "input": input, "store": false, "text": response{"format": jsonMode}}
	case "google":
		endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + c.Model + ":generateContent"
		body = response{"systemInstruction": response{"parts": []response{{"text": system}}},
			"contents":         []response{{"role": "user", "parts": []response{{"text": input}}}},
			"generationConfig": response{"responseMimeType": "application/json"}}
	case "claude":
		endpoint = "https://api.anthropic.com/v1/messages"
		body = response{"model": c.Model, "system": system, "max_tokens": 24000, "messages": []response{{"role": "user", "content": input}}}
	case "mistral", "openrouter":
		endpoint = "https://api.mistral.ai/v1/chat/completions"
		if id == "openrouter" {
			endpoint = "https://openrouter.ai/api/v1/chat/completions"
		}
		body = response{"model": c.Model, "messages": []response{{"role": "system", "content": system}, {"role": "user", "content": input}}, "response_format": jsonMode}
	default:
		return nil, invalid("Сначала выберите сервис ИИ")
	}
	if strict {
		schema := testSchema()
		spec := response{"name": "school_test", "schema": schema, "strict": true}
		switch id {
		case "openai":
			spec["type"] = "json_schema"
			body["text"] = response{"format": spec}
		case "google":
			body["generationConfig"].(response)["responseJsonSchema"] = schema
		case "claude":
			body["output_config"] = response{"format": response{"type": "json_schema", "schema": schema}}
		default:
			body["response_format"] = response{"type": "json_schema", "json_schema": spec}
		}
	}
	b, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(b))
	if err != nil {
		return nil, invalid("Проверьте модель")
	}
	req.Header.Set("Content-Type", "application/json")
	authorizeProvider(req, id, c.Key)
	return req, nil
}

func authorizeProvider(req *http.Request, id, key string) {
	switch id {
	case "google":
		req.Header.Set("x-goog-api-key", key)
	case "claude":
		req.Header.Set("x-api-key", key)
		req.Header.Set("anthropic-version", "2023-06-01")
	default:
		req.Header.Set("Authorization", "Bearer "+key)
	}
}

type modelPart struct {
	Type    string
	Text    string
	Thought bool
}

func providerText(id string, b []byte) (string, error) {
	var out struct {
		Status     string
		Output     []struct{ Content []modelPart }
		StopReason string `json:"stop_reason"`
		Content    []modelPart
		Candidates []struct {
			FinishReason string
			Content      struct{ Parts []modelPart }
		}
		Choices []struct {
			FinishReason string `json:"finish_reason"`
			Message      struct{ Content string }
		}
		Error json.RawMessage
	}
	if json.Unmarshal(b, &out) != nil || (len(out.Error) > 0 && string(out.Error) != "null") {
		return "", problem{502, "Сервис не вернул ожидаемый ответ. Проверьте выбранную модель."}
	}
	var result strings.Builder
	var stop string
	switch id {
	case "openai":
		stop = out.Status
		for _, msg := range out.Output {
			for _, p := range msg.Content {
				if p.Type == "output_text" {
					result.WriteString(p.Text)
				}
			}
		}
	case "google":
		if len(out.Candidates) > 0 {
			stop = out.Candidates[0].FinishReason
			for _, p := range out.Candidates[0].Content.Parts {
				if !p.Thought {
					result.WriteString(p.Text)
				}
			}
		}
	case "claude":
		stop = out.StopReason
		for _, p := range out.Content {
			if p.Type == "text" {
				result.WriteString(p.Text)
			}
		}
	default:
		if len(out.Choices) > 0 {
			stop = out.Choices[0].FinishReason
			result.WriteString(out.Choices[0].Message.Content)
		}
	}
	switch strings.ToLower(stop) {
	case "incomplete", "length", "max_tokens", "model_context_window_exceeded":
		return "", problem{502, "Модель не закончила тест. Уменьшите число заданий или выберите другую модель."}
	case "", "completed", "stop", "end_turn", "stop_sequence":
	default:
		return "", problem{502, "Модель остановила генерацию. Уточните запрос."}
	}
	if result.Len() == 0 {
		return "", problem{502, "У модели нет текстового ответа. Попробуйте изменить запрос."}
	}
	return strings.TrimSpace(result.String()), nil
}

func (s *school) callModel(ctx context.Context, id string, c aiConnection, system, input string) (string, *usageInfo, error) {
	strict := supportsSchema(id, c.Model)
	ctx, cancel := context.WithTimeout(ctx, 210*time.Second)
	defer cancel()
	client := s.aiClient(210 * time.Second)
	for {
		info := &generationError{Provider: id, Model: c.Model}
		req, err := providerRequest(ctx, id, c, system, input, strict)
		if err != nil {
			return "", nil, err
		}
		res, err := client.Do(req)
		if err != nil {
			info.Code = "network"
			info.Reason = "Не удалось дождаться ответа ИИ. Проверьте соединение."
			return "", nil, info
		}
		if res.StatusCode != 200 {
			rejected := providerFailure(res, info)
			res.Body.Close()
			if strict && rejected {
				strict = false
				continue
			}
			return "", nil, info
		}
		const max = 4 << 20
		raw, err := io.ReadAll(io.LimitReader(res.Body, max+1))
		res.Body.Close()
		info.Status = 200
		if err != nil || len(raw) > max {
			info.Code = "response_size"
			info.Reason = "Не удалось прочитать ответ. Запросите меньше заданий."
			return "", nil, info
		}
		info.Usage = readUsage(id, raw)
		text, err := providerText(id, raw)
		if err != nil {
			info.Code = "incomplete_response"
			info.Reason = err.Error()
			return "", nil, info
		}
		return text, info.Usage, nil
	}
}
