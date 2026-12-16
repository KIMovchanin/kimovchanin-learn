//go:build !windows

package main

import "net"

func adapterDetails(nic net.Interface) (string, bool) { return "", false }
