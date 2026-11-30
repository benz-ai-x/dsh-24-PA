#!/bin/bash
# Installs the alpha.2 line into the production profile while the service is stopped: official connectors first,
# then the companion plugins, then 24私助 itself, each with its exit code checked. Does not start anything.
set -u
W=/root/pa24-upgrade-20261130; L="$W/install.log"; REG=https://registry.npmjs.org; T=pre-alpha2-20261130
log() { echo "$(date '+%F %T') $*" | tee -a "$L"; }
[ -f /DSH/24-PA/backups/pre-0.2.3-alpha.2.2-20261130/instance.tar.gz.sha256 ] || { log "ABORT: no verified backup"; exit 1; }
[ "$(systemctl is-active pa24)" = "inactive" ] || { log "ABORT: pa24 is not inactive"; exit 1; }
BIN=/DSH/24-PA/deployments/dsh-0.2.3-alpha.2/node_modules/.bin/dsh
export DSH_HOME=/DSH/24-PA/home HOME=/DSH/24-PA/home npm_config_cache=/DSH/24-PA/npm-cache DSH_TELEMETRY_DISABLED=1
P="$DSH_HOME/profiles/web"
for f in package.json pnpm-workspace.yaml pnpm-lock.yaml cordis.patch.yml; do [ -f "$P/$f" ] && cp -p "$P/$f" "$P/$f.bak-$T"; done
log "profile files backed up: $(ls "$P" | grep -c "bak-$T")"
grep -q "'@larksuite/cli'" "$P/pnpm-workspace.yaml" || printf "  '@larksuite/cli': true\n" >> "$P/pnpm-workspace.yaml"
log "pnpm-workspace.yaml tail:"; tail -4 "$P/pnpm-workspace.yaml" | tee -a "$L"
add() { local spec="$1" name rc; name=$(echo "$spec" | tr '/@' '__'); node "$BIN" plugin --profile web add "$spec" --registry="$REG" > "$W/add-$name.log" 2>&1; rc=$?; log "add $spec exit=$rc"; if [ $rc -ne 0 ]; then tail -8 "$W/add-$name.log" | sed -E 's/(ou_|oc_|on_|cli_|wor)[A-Za-z0-9]{6,}/[id]/g' | tee -a "$L"; return 1; fi; }
add "@deepseek-ai/dsh-feishu@0.2.3-alpha.2" || exit 1
add "@deepseek-ai/dsh-wecom@0.2.3-alpha.2" || exit 1
add "@benz-ai-x/dsh-research-graph@0.2.3-alpha.2" || exit 1
add "@deepseek-ai/dsh-mcp-client@0.2.3-alpha.2" || exit 1
add "@deepseek-ai/dsh-subagent-codex@0.2.3-alpha.2" || exit 1
add "@deepseek-ai/dsh-subagent-claude-code@0.2.3-alpha.2" || exit 1
add "@benz-ai-x/dsh-24pa@0.2.3-alpha.2.2" || exit 1
node -e 'const p=require(process.argv[1]);console.log(JSON.stringify({dependencies:p.dependencies,bundles:p.dsh.profile.bundles},null,1))' "$P/package.json" | tee -a "$L"
log "installed 24pa: $(node -e 'console.log(require(process.argv[1]).version)' "$P/node_modules/@benz-ai-x/dsh-24pa/package.json")"
log "managed lark-cli: $("$P/node_modules/@larksuite/cli/bin/lark-cli" --version 2>&1 | head -1); managed wecom-cli: $("$P/node_modules/@wecom/cli-linux-arm64/bin/wecom-cli" --version 2>&1 | head -1)"
log "end; pa24: $(systemctl is-active pa24)"
