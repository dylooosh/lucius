#!/bin/sh
set -eu
# OCI metadata is an administrative interface. Leave link-local DNS, NTP and
# storage traffic alone; only root may access the HTTP metadata endpoint.
if ! /usr/sbin/iptables -C OUTPUT -p tcp -d 169.254.169.254 --dport 80 -m owner ! --uid-owner 0 -j REJECT --reject-with tcp-reset 2>/dev/null; then
 /usr/sbin/iptables -I OUTPUT 1 -p tcp -d 169.254.169.254 --dport 80 -m owner ! --uid-owner 0 -j REJECT --reject-with tcp-reset
fi
