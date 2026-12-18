package main

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

const persistentAI = true

// Use the current Windows user's DPAPI scope. No machine-wide decryption.
func protectAI(raw []byte, decrypt bool) ([]byte, error) {
	in := windows.DataBlob{Size: uint32(len(raw)), Data: unsafe.SliceData(raw)}
	var out windows.DataBlob
	var err error
	if decrypt {
		err = windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, out.Size)...), nil
}
