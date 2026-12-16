package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"math"
	"strings"
)

const maxAssignment = 12 << 20
const maxPicture = 512 << 10

type Reading struct {
	Title string `json:"title"`
	Text  string `json:"text"`
	Image string `json:"image,omitempty"`
	Alt   string `json:"alt,omitempty"`
}

type Scale struct {
	Min  float64 `json:"min"`
	Max  float64 `json:"max"`
	Step float64 `json:"step"`
}

// Work on a fixed grid so decimal steps like 0.1 include both endpoints.
func tick(v float64) (int64, bool) {
	if math.IsNaN(v) || math.Abs(v) > 1e6 {
		return 0, false
	}
	n := math.Round(v * 10000)
	return int64(n), math.Abs(v*10000-n) < 1e-5
}
func (r Scale) includes(value float64) bool {
	lo, ok1 := tick(r.Min)
	hi, ok2 := tick(r.Max)
	step, ok3 := tick(r.Step)
	n, ok4 := tick(value)
	return ok1 && ok2 && ok3 && ok4 && hi > lo && step > 0 && (hi-lo)%step == 0 && (hi-lo)/step <= 1000 && n >= lo && n <= hi && (n-lo)%step == 0
}

// Only imports and teacher previews use inline data. During a lesson a
// question contains a short digest; the browser requests its picture on demand.
func splitPictures(doc *Assignment) (map[string]string, error) {
	pictures := make(map[string]string)
	store := func(src *string, alt string) error {
		if alt != "" && !label(alt, 240) {
			return errors.New("проверьте подпись к рисунку")
		}
		if *src == "" {
			return nil
		}
		prefix, encoded, ok := strings.Cut(*src, ",")
		if !ok || (prefix != "data:image/jpeg;base64" && prefix != "data:image/png;base64") || len(encoded) > base64.StdEncoding.EncodedLen(maxPicture) {
			return errors.New("ожидается PNG или JPEG до 512 Кбайт")
		}
		buf, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil || len(buf) > maxPicture {
			return errors.New("проверьте данные изображения")
		}
		config, kind, err := image.DecodeConfig(bytes.NewReader(buf))
		if err != nil || prefix != "data:image/"+kind+";base64" || config.Width > 2400 || config.Height > 2400 || config.Height < 1 || config.Width < 1 {
			return errors.New("нужен рисунок PNG или JPEG до 2400 пикселей по каждой стороне")
		}
		digest := sha256.Sum256(buf)
		key := hex.EncodeToString(digest[:])
		pictures[key] = *src
		*src = key
		return nil
	}
	doc.Theory = append([]Reading(nil), doc.Theory...)
	for i := range doc.Theory {
		b := &doc.Theory[i]
		if err := store(&b.Image, b.Alt); err != nil {
			return nil, invalid(fmt.Sprintf("Теория %d — %s", i+1, err))
		}
	}
	doc.Questions = append([]Question(nil), doc.Questions...)
	for i := range doc.Questions {
		q := &doc.Questions[i]
		if err := store(&q.Image, q.Alt); err != nil {
			return nil, invalid(fmt.Sprintf("Вопрос %d — %s", i+1, err))
		}
	}
	return pictures, nil
}

func (s *school) restorePictures(doc *Assignment) error {
	rows, err := s.db.Query("SELECT id,src FROM work_images WHERE work=?", doc.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	pics := make(map[string]string)
	for rows.Next() {
		var id, src string
		if err = rows.Scan(&id, &src); err != nil {
			return err
		}
		pics[id] = src
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for i, b := range doc.Theory {
		doc.Theory[i].Image = pics[b.Image]
	}
	for i, q := range doc.Questions {
		doc.Questions[i].Image = pics[q.Image]
	}
	return nil
}
