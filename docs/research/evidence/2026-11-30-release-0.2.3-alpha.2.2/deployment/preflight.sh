#!/bin/bash
# Pre-flight for upgrading the 8010 instance: prepares the new host next to the running one and builds an
# isolated profile with the official connectors and the new plugin. The production service is not touched.
# usage: bash preflight.sh ; log: /root/pa24-upgrade-20261130/preflight.log
set -u
W=/root/pa24-upgrade-20261130; mkdir -p "$W"; cd "$W" || exit 1
REG=https://registry.npmjs.org; L="$W/preflight.log"
log() { echo "$(date '+%F %T') $*" | tee -a "$L"; }
log "start; node $(node -v), npm $(npm -v), pnpm $(pnpm -v 2>/dev/null || echo missing); pa24 service: $(systemctl is-active pa24)"
# 1. The host, pre-installed next to the running deployment.
D=/DSH/24-PA/deployments/dsh-0.2.3-alpha.2; mkdir -p "$D"; cd "$D" || exit 1
[ -f package.json ] || printf '%s\n' '{"name":"dsh-deployment","private":true,"dependencies":{"@deepseek-ai/dsh":"0.2.3-alpha.2"}}' > package.json
npm install --no-audit --no-fund --registry="$REG" > "$W/host-npm-install.log" 2>&1; log "host npm install exit=$?"
BIN="$D/node_modules/.bin/dsh"
log "new dsh --version: $(node "$BIN" --version 2>&1 | head -1)"
ls "$D/node_modules/@deepseek-ai" > "$W/host-packages.txt"
log "host deployment: $(wc -l < "$W/host-packages.txt") @deepseek-ai packages, $(du -sh "$D" | cut -f1)"
for b in dsh-base dsh-web-app dsh-sdk-minimal dsh-subprocess dsh-cli-account dsh-experimental-badge-skill-bundle dsh-experimental-ralph-bundle dsh-experimental-session-search dsh-experimental-auto-review; do
  if grep -qx "$b" "$W/host-packages.txt"; then log "  present: $b"; else log "  MISSING: $b"; fi
done
# 2. An isolated profile with the official connectors and the new plugin, per the initialization guide.
export DSH_HOME="$W/preflight-home" npm_config_cache="$W/npm-cache" DSH_TELEMETRY_DISABLED=1
node "$BIN" --profile pf --from-default-profile web --dump-config > "$W/pf-init.log" 2>&1; log "profile init exit=$?"
PF="$DSH_HOME/profiles/pf"
printf '\nallowBuilds:\n  protobufjs: true\n  '"'"'@larksuite/cli'"'"': true\n' >> "$PF/pnpm-workspace.yaml"
for spec in "@deepseek-ai/dsh-feishu@0.2.3-alpha.2" "@deepseek-ai/dsh-wecom@0.2.3-alpha.2"; do
  node "$BIN" plugin --profile pf add "$spec" --registry="$REG" > "$W/pf-add-${spec##*/}.log" 2>&1; log "add $spec exit=$?"
done
node "$BIN" plugin --profile pf add "file://$W/benz-ai-x-dsh-24pa-0.2.3-alpha.2.2.tgz" --registry="$REG" > "$W/pf-add-24pa.log" 2>&1; log "add 24pa tgz exit=$?"
log "profile dependencies: $(node -e 'const p=require(process.argv[1]);console.log(JSON.stringify(p.dependencies))' "$PF/package.json")"
log "profile bundles: $(node -e 'const p=require(process.argv[1]);console.log(p.dsh.profile.bundles.join(" "))' "$PF/package.json")"
log "installed 24pa: $(node -e 'console.log(require(process.argv[1]).version)' "$PF/node_modules/@benz-ai-x/dsh-24pa/package.json")"
# 3. Boot it once on a random port and read readiness.
node "$W/preflight-boot.mjs" "$BIN" "$DSH_HOME" pf "$W/preflight-workspace" "$PF/node_modules/@benz-ai-x/dsh-24pa" > "$W/pf-boot.jsonl" 2> "$W/pf-boot.stderr"; log "boot check exit=$?"
cat "$W/pf-boot.jsonl"
log "end; pa24 service: $(systemctl is-active pa24)"
