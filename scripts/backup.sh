#!/bin/sh
set -eu
umask 077
exec 9>/run/lucius-backup.lock
flock -n 9 || exit 0
stage=$(mktemp -d /var/lib/lucius-backups/staging.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT INT TERM
chmod 700 "$stage"
runuser -u postgres -- pg_dump -Fc lucius > "$stage/database.dump"
set -- etc/lucius var/lib/lucius/auth var/lib/lucius/bank-auth var/lib/lucius/sip-auth var/lib/lucius/.linq var/lib/lucius/host-id
if [ -d /var/lib/lucius/sheets-sync ]; then set -- "$@" var/lib/lucius/sheets-sync; fi
tar -C / -cf "$stage/credentials.tar" "$@"
tar -C "$stage" -cf "$stage/backup.tar" database.dump credentials.tar
stamp=$(date -u +%Y%m%dT%H%M%SZ)
/usr/local/bin/node /opt/lucius/scripts/backup-crypto.mjs encrypt "$stage/backup.tar" "/var/lib/lucius-backups/$stamp.sealed" /etc/lucius/backup-public.pem
ln -sfn "$stamp.sealed" /var/lib/lucius-backups/latest.sealed
runuser -u postgres -- psql -d lucius -v ON_ERROR_STOP=1 -q -c "INSERT INTO provider_health(owner_id,provider,status,checked_at) SELECT id,'backup','encrypted_local_export',now() FROM owners ON CONFLICT(owner_id,provider) DO UPDATE SET status=excluded.status,checked_at=excluded.checked_at,error_class=NULL"
find /var/lib/lucius-backups -maxdepth 1 -name '*.sealed' -type f -mtime +7 -delete
# Verify the precise dump in the archive before discarding staging data.
# The owner's decryption key never leaves their own device.
status=verified
if ! runuser -u postgres -- /bin/sh -c "$(cat /opt/lucius/scripts/check-restore.sh)" < "$stage/database.dump" >/dev/null 2>&1; then status=failed; fi
runuser -u postgres -- psql -d lucius -v ON_ERROR_STOP=1 -q -c "INSERT INTO provider_health(owner_id,provider,status,checked_at) SELECT id,'backup_restore','$status',now() FROM owners ON CONFLICT(owner_id,provider) DO UPDATE SET status=excluded.status,checked_at=now(),error_class=NULL"
test "$status" = verified
