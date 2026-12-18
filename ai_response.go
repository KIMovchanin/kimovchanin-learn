package main

import (
	"encoding/json"
	"io"
	"net/http"
	"sort"
	"strings"
)

// Each alternative is closed and requires all of its own fields.
func testSchema() response {
	obj := func(fields response) response {
		names := make([]string, 0, len(fields))
		for name := range fields {
			names = append(names, name)
		}
		sort.Strings(names)
		return response{"type": "object", "properties": fields, "required": names, "additionalProperties": false}
	}
	arr := func(item response) response { return response{"type": "array", "items": item} }
	str := response{"type": "string"}
	num := response{"type": "number"}
	question := func(extra response) response {
		for _, name := range []string{"topic", "text", "solution", "answer"} {
			extra[name] = str
		}
		extra["level"] = response{"type": "integer", "enum": []int{1, 2, 3, 4, 5}}
		return obj(extra)
	}
	format := func(v string) response { return response{"type": "string", "enum": []string{v}} }
	variants := []response{
		question(response{"options": arr(str)}),
		question(response{"unit": str, "tolerance": num}),
		question(response{"format": format("text")}),
		question(response{"format": format("math")}),
		question(response{"format": format("slider"), "unit": str, "range": obj(response{"min": num, "max": num, "step": num})}),
	}
	return obj(response{"message": str, "title": str, "note": str, "theory": arr(obj(response{"title": str, "text": str})), "questions": arr(response{"anyOf": variants})})
}

func supportsSchema(id, model string) bool {
	switch id {
	case "openai":
		for _, prefix := range []string{"gpt-4o", "gpt-4.1", "gpt-5", "gpt-6", "o3", "o4"} {
			if strings.HasPrefix(model, prefix) {
				return true
			}
		}
	case "google":
		return strings.HasPrefix(model, "gemini-")
	case "claude":
		return strings.HasPrefix(model, "claude-") && !strings.HasPrefix(model, "claude-3")
	case "mistral", "openrouter":
		return true
	}
	return false
}

type usageInfo struct {
	Input  int      `json:"input"`
	Output int      `json:"output"`
	Cost   *float64 `json:"cost,omitempty"`
}

func readUsage(provider string, body []byte) *usageInfo {
	var data struct {
		Usage struct {
			Input      *int     `json:"input_tokens"`
			Output     *int     `json:"output_tokens"`
			Read       int      `json:"cache_read_input_tokens"`
			Write      int      `json:"cache_creation_input_tokens"`
			Prompt     *int     `json:"prompt_tokens"`
			Completion *int     `json:"completion_tokens"`
			Cost       *float64 `json:"cost"`
		}
		UsageMetadata struct {
			PromptTokenCount, CandidatesTokenCount, TotalTokenCount *int
			ThoughtsTokenCount                                      int
		}
	}
	if json.Unmarshal(body, &data) != nil {
		return nil
	}
	u, g := data.Usage, data.UsageMetadata
	in, out := u.Input, u.Output
	var cost *float64
	switch provider {
	case "google":
		in, out = g.PromptTokenCount, g.CandidatesTokenCount
		if in != nil && g.TotalTokenCount != nil && *g.TotalTokenCount >= *in {
			n := *g.TotalTokenCount - *in
			out = &n
		} else if out != nil {
			*out += g.ThoughtsTokenCount
		}
	case "openrouter", "mistral":
		in, out = u.Prompt, u.Completion
		if provider == "openrouter" {
			cost = u.Cost
		}
	case "claude":
		if in != nil {
			*in += u.Read + u.Write
		}
	}
	if in == nil || out == nil || *in < 0 || *out < 0 {
		return nil
	}
	return &usageInfo{*in, *out, cost}
}

// No response text, authorization headers, prompts or identifiers from the school.
type generationError struct {
	Provider string     `json:"provider"`
	Model    string     `json:"model"`
	Status   int        `json:"status"`
	Code     string     `json:"code"`
	Reason   string     `json:"reason"`
	Usage    *usageInfo `json:"usage,omitempty"`
}

func (e *generationError) Error() string { return e.Reason }

func providerFailure(res *http.Response, info *generationError) bool {
	var body struct {
		Error struct {
			Code                         json.RawMessage
			Type, Status, Message, Param string
		}
	}
	_ = json.NewDecoder(io.LimitReader(res.Body, 32768)).Decode(&body)
	e := body.Error
	msg := strings.ToLower(e.Message + " " + e.Param)
	code := strings.Trim(string(e.Code), "\"")
	info.Status = res.StatusCode
	info.Code = "request_rejected"
	info.Reason = "Проверьте формат запроса и доступ к модели."
	formatIssue := strings.Contains(msg, "json_schema") || strings.Contains(msg, "response_format") || strings.Contains(msg, "text.format") || strings.Contains(msg, "responsejsonschema") || strings.Contains(msg, "output_config") || strings.Contains(msg, "response_schema")
	switch {
	case res.StatusCode == 404 && strings.Contains(msg, "no endpoints") && strings.Contains(msg, "parameters"):
		info.Code = "unsupported_format"
		info.Reason = "Для модели нет маршрута с указанными параметрами."
		return true
	case code == "model_not_found" || res.StatusCode == 404:
		info.Code = "model_not_found"
		info.Reason = "Модель не найдена или недоступна проекту. Выберите другую модель."
	case strings.Contains(msg, "missing scopes") || res.StatusCode == 403 || e.Type == "permission_error":
		info.Code = "permission_denied"
		info.Reason = "Нет права на генерацию. Проверьте разрешения ключа и проекта для этой модели."
	case res.StatusCode == 401 || code == "invalid_api_key":
		info.Code = "authentication_failed"
		info.Reason = "Сервис отклонил авторизацию. Проверьте секретный ключ."
	case code == "insufficient_quota" || code == "api_key_spend_limit_exceeded" || res.StatusCode == 402:
		info.Code = "insufficient_quota"
		info.Reason = "Исчерпан баланс или лимит расходов. Проверьте оплату и квоту проекта."
	case res.StatusCode == 429:
		info.Code = "rate_limit"
		info.Reason = "Превышен лимит запросов или токенов. Проверьте квоту и повторите позже."
	case code == "context_length_exceeded" || strings.Contains(msg, "context length") || res.StatusCode == 413:
		info.Code = "context_length_exceeded"
		info.Reason = "Контекст слишком длинный. Сократите запрос или начните новый диалог."
	case strings.Contains(msg, "word") && strings.Contains(msg, "json"):
		info.Code = "json_instruction"
		info.Reason = "Сервис требует явную инструкцию JSON во входном сообщении."
	case formatIssue && (res.StatusCode == 400 || res.StatusCode == 422):
		info.Code = "unsupported_format"
		info.Reason = "Модель отклонила формат структурированного ответа. Выберите другую модель."
		return true
	case res.StatusCode >= 500:
		info.Code = "service_unavailable"
		info.Reason = "Сервис временно недоступен. Повторите позже."
	}
	return false
}
