package main

import (
	"golang.org/x/sys/windows"
	"net"
)

// The adapter description distinguishes Windows Mobile Hotspot from a normal
// wireless interface, even with localized or renamed connection names.
func adapterDetails(nic net.Interface) (string, bool) {
	row := windows.MibIfRow{Index: uint32(nic.Index)}
	if windows.GetIfEntry(&row) != nil {
		return "", false
	}
	return windows.ByteSliceToString(row.Descr[:]), row.Type == windows.IF_TYPE_IEEE80211
}
