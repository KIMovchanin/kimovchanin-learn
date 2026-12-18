//go:build !windows

package main

import "errors"

// Outside Windows keep credentials only for the lifetime of the process.
const persistentAI = false

func protectAI(raw []byte, decrypt bool) ([]byte, error) {
	return nil, errors.New("защищённое хранилище недоступно")
}
