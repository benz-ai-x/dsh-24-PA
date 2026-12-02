#!/bin/bash
# Runs after install.sh, while the service is still stopped: the product's own joint backup and its isolated restore
# drill, run by the plugin that was just installed, so the session step's in-use/history split and its warning are
# read on the real instance. The pre-install drill in backup.sh runs the old plugin and is the "before" reading.
# Exit codes: 0 = drill complete; 2 = the drill ran and reports complete=false; 1 = the check itself failed.
set -u
W=/root/pa24-upgrade-20261202-a; L="$W/drill-after.log"; cd "$W" || exit 1
log() { echo "$(date '+%F %T') $*" | tee -a "$L"; }
[ "$(systemctl is-active pa24)" = "inactive" ] || { log "ABORT: pa24 is $(systemctl is-active pa24); this check runs while stopped"; exit 1; }
P=/DSH/24-PA/home/profiles/web
log "plugin installed in the profile: $(node -e 'console.log(require(process.argv[1]).version)' "$P/node_modules/@benz-ai-x/dsh-24pa/package.json"); lib/backup-restore.js sha256: $(sha256sum "$P/node_modules/@benz-ai-x/dsh-24pa/lib/backup-restore.js" | cut -c1-16)…"
S1="$W/backup-check-after.mjs"
node "$W/adapt-backup-check.mjs" /DSH/24-PA/deployments/backup-check.mjs "$S1" "$W/product-backup-after" "$W/restore-drill-after-\${Date.now()}" > "$W/adapt-after.log" 2>&1 || { log "ABORT: adapting the backup check failed"; cat "$W/adapt-after.log" | tee -a "$L"; exit 1; }
cat "$W/adapt-after.log" | tee -a "$L"
T0=$(date +%s); ( cd /DSH/24-PA/deployments && node "$S1" ) > "$W/product-backup-after.json" 2> "$W/product-backup-after.err"; rc=$?
log "product joint backup + restore drill with the installed plugin: exit=$rc, $(( $(date +%s) - T0 ))s"
node -e 'const j=require(process.argv[1]);const s=(j.steps||[]).find(x=>x.id==="sessions");console.log("  restore drill: complete="+j.complete+" productionReady="+j.productionReady+" steps="+(j.steps||[]).map(x=>x.id+":"+x.status+(x.warning?"+warning":"")).join(" "));if(s&&s.evidence){console.log("  sessions step message: "+String(s.message).slice(0,300));console.log("  sessions evidence: checked="+s.evidence.checked+" required="+s.evidence.required+" failures="+s.evidence.failures.length+" missing="+JSON.stringify(s.evidence.missing)+" warnings="+(s.evidence.warnings||[]).length);}}' "$W/product-backup-after.json" | tee -a "$L"
[ -s "$W/product-backup-after.err" ] && tail -4 "$W/product-backup-after.err" | tee -a "$L"
log "end; pa24: $(systemctl is-active pa24)"
exit $rc
