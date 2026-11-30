#!/bin/bash
# Runs after `systemctl stop pa24`: a file-level backup of the whole instance in two places with verified digests,
# then the product's own joint backup with an isolated restore drill (the older helper script, pointed at the
# host that is still installed). Nothing here restarts the service.
set -u
W=/root/pa24-upgrade-20261130; L="$W/backup.log"; B=/DSH/24-PA/backups/pre-0.2.3-alpha.2.2-20261130; A=/root/pa24-archive
log() { echo "$(date '+%F %T') $*" | tee -a "$L"; }
[ "$(systemctl is-active pa24)" = "inactive" ] || { log "ABORT: pa24 is $(systemctl is-active pa24)"; exit 1; }
mkdir -p "$B" "$A"; chmod 700 "$B" "$A"
cd /DSH/24-PA || exit 1
node "$W/ledger-precheck.mjs" > "$B/ledger-before.json" 2>&1
log "ledger before: $(node -e 'const j=require(process.argv[1]);console.log("integrity="+j.integrity+" schema="+j.schema.version+" tables="+j.tableCount+" outbox="+JSON.stringify(j.pa24_outbox))' "$B/ledger-before.json")"
T="$B/instance.tar.gz"
tar --exclude='home/profiles/web/node_modules' --exclude='home/.local' --exclude='home/.cache' --exclude='home/.npm' --exclude='home/cache' --exclude='npm-cache' -czf "$T" home workspace start.sh
rc=$?; log "tar exit=$rc; entries=$(tar -tzf "$T" | wc -l); size=$(du -h "$T" | cut -f1)"
[ $rc -eq 0 ] || exit 1
S=$(sha256sum "$T" | cut -d' ' -f1); echo "$S  instance.tar.gz" > "$B/instance.tar.gz.sha256"
cp -p "$T" "$A/pre-0.2.3-alpha.2.2-20261130-instance.tar.gz"
S2=$(sha256sum "$A/pre-0.2.3-alpha.2.2-20261130-instance.tar.gz" | cut -d' ' -f1)
log "sha256 on /DSH: $S"; log "copy on the system disk has the same digest: $([ "$S" = "$S2" ] && echo yes || echo NO)"
log "contents: $(tar -tzf "$T" | awk -F/ '{print $1"/"$2}' | sort | uniq -c | awk '{printf "%s(%s) ", $2, $1}')"
log "ledger file inside the backup: $(tar -tzf "$T" | grep -c 'workspace/data/pa24.db$')"
# The product's joint backup and an isolated restore drill, through the plugin's own classes.
S1="$W/backup-check-adapted.mjs"
sed -e "s#deployments/dsh-0.2.1-rc.5/node_modules#deployments/dsh-0.2.2-rc.3/node_modules#" \
    -e "s#^const root = .*#const root = \`$B/product-backup\`;#" \
    -e "s#^const target = .*#const target = \`$W/restore-drill-\${Date.now()}\`;#" \
    /DSH/24-PA/deployments/backup-check.mjs > "$S1"
grep -n "dsh-0.2.2-rc.3/node_modules\|^const root\|^const target" "$S1" | cut -c1-170 | tee -a "$L"
( cd /DSH/24-PA/deployments && node "$S1" --preflight ) > "$W/backup-preflight.json" 2>&1; log "product backup: native readers preflight exit=$? $(head -c 160 "$W/backup-preflight.json")"
( cd /DSH/24-PA/deployments && node "$S1" ) > "$W/product-backup.json" 2> "$W/product-backup.err"; log "product joint backup + restore drill exit=$?"
head -c 1800 "$W/product-backup.json" | tee -a "$L"; echo | tee -a "$L"
tail -c 500 "$W/product-backup.err" | tee -a "$L"
log "end; pa24: $(systemctl is-active pa24)"
