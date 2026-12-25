#!/bin/sh
# Run as postgres with a custom-format pg_dump on stdin. No network, no
# production connection, no persistent copy of the restored data.
set -eu
umask 077
test "$(id -un)" = postgres
bin=$(pg_config --bindir)
base=$(mktemp -d /tmp/lucius-check.XXXXXXXX)
cleanup(){
 if [ -f "$base/db/postmaster.pid" ];then "$bin/pg_ctl" -D "$base/db" -m immediate -w stop >/dev/null || return; fi
 rm -rf "$base"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
cd "$base"
"$bin/initdb" --no-sync --auth-local=trust --auth-host=reject -D "$base/db" > /dev/null
"$bin/pg_ctl" -D "$base/db" -l "$base/server.log" -o "-F -c listen_addresses='' -k $base" -w start >/dev/null
"$bin/pg_restore" -h "$base" -U postgres -d postgres --exit-on-error --no-owner --no-acl
test "$("$bin/psql" -XAt -h "$base" -U postgres -d postgres -v ON_ERROR_STOP=1 -c 'SELECT count(*)=1 AND EXISTS(SELECT FROM schema_migrations) AND NOT EXISTS(SELECT FROM transactions t LEFT JOIN owners o ON t.owner_id=o.id WHERE o.id IS NULL) FROM owners')" = t
echo 'Isolated restore verified'
