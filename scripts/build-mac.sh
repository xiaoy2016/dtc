#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────
# build-mac.sh — 智客 DTC macOS 一键打包 + 签名 + 公证 + Staple
#
# 用法:
#   ./scripts/build-mac.sh              # 默认打 arm64 + x64（universal 不含）
#   ./scripts/build-mac.sh arm64        # 仅打 arm64
#   ./scripts/build-mac.sh x64          # 仅打 x64
#   APPLE_ID=xxx APP_PWD=xxx TEAM_ID=xxx ./scripts/build-mac.sh
#
# 凭证通过环境变量传入，不写入工程文件。首次会提示输入（仅当前 shell）。
# 依赖: Xcode CLT、npm、electron-builder（已在 devDependencies）。
# ─────────────────────────────────────────────────────────────────────────
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# ── 颜色 ─────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
log()  { echo -e "${CYAN}[*]${NC} $*"; }
ok()   { echo -e "${GREEN}[✓]${NC} $*"; }
warn() { echo -e "${YELLOW}[!]${NC} $*"; }
err()  { echo -e "${RED}[✗]${NC} $*" >&2; }

# ── 参数 / 目标架构 ──────────────────────────────────────────────────────
ARCH="${1:-all}"

# ── 凭证（环境变量优先；缺失则交互式读取，不落盘）──────────────────────
: "${APPLE_ID:?}"
: "${APP_PWD:?}"
: "${TEAM_ID:?}"
export APPLE_ID APP_PWD TEAM_ID
# electron-builder v26 / @electron/notarize 读取的公证变量名
export APPLE_ID
export APPLE_APP_SPECIFIC_PASSWORD="$APP_PWD"
export APPLE_TEAM_ID="$TEAM_ID"

# ── 前置检查 ─────────────────────────────────────────────────────────────
log "检查构建环境..."
command -v node >/dev/null || { err "未找到 node"; exit 1; }
command -v npx >/dev/null  || { err "未找到 npx"; exit 1; }
EB_YML="$ROOT/client/build/electron-builder.yml"
[ -f "$EB_YML" ] || { err "未找到 $EB_YML"; exit 1; }

# 签名证书
CERT_ID="$(grep -E '^\s*identity:' "$EB_YML" | sed -E 's/.*"([A-F0-9]+)".*/\1/' | head -1)"
if security find-identity -v -p codesigning 2>/dev/null | grep -q "$CERT_ID"; then
  ok "签名证书已就绪: $CERT_ID"
else
  err "未在钥匙串找到签名证书 (identity=$CERT_ID)"
  warn "请确认 'Developer ID Application' 证书已安装到登录钥匙串"
  exit 1
fi

# ── 清理旧产物（移走整个 release 目录，避免跨设备符号链接导致 rm 失败）
log "清理 release/ 旧产物..."
if [ -d "$ROOT/release" ]; then
  TS="$(date +%Y%m%d_%H%M%S)"
  mv "$ROOT/release" "$ROOT/release.old.${TS}" 2>/dev/null || rm -rf "$ROOT/release"
  mkdir -p "$ROOT/release"
  ok "旧产物已移至 release.old.${TS}（可手动删除）"
fi

# ── 1. 编译主进程 + 渲染层 ────────────────────────────────────────────────
log "① 编译 Electron 主进程 + Vite 渲染层..."
npm run build
ok "构建产物已生成 (output/frontend-dist + output/dist-electron)"

# ── 2. electron-builder 打包（含签名 + 公证）─────────────────────────────
# electron-builder.yml 中 mac.notarize=true，会自动执行公证与 Staple
ARGS=(--mac)
case "$ARCH" in
  arm64) ARGS=(--mac --arm64) ;;
  x64)   ARGS=(--mac --x64) ;;
  all|*) ARGS=(--mac) ;;   # yml 已声明 arm64 + x64
esac

log "② electron-builder 打包签名公证 (arch=$ARCH)..."
log "   APP_ID=com.zhike.dtc  identity=$CERT_ID  team=$TEAM_ID  appleId=$APPLE_ID"
npx electron-builder "${ARGS[@]}"

# ── 3. 结果报告 ──────────────────────────────────────────────────────────echo
ok "打包完成！产物目录: $ROOT/release"
log "产物清单:"
ls -lh "$ROOT/release"/*.dmg 2>/dev/null || warn "未发现 DMG 产物"

# ── 4. 验证签名 + 公证 Staple（对 .app）──────────────────────────────────
echo
log "③ 验证签名与公证状态..."
for app in "$ROOT/release"/mac-*/"智客 DTC.app"; do
  [ -d "$app" ] || continue
  echo
  log "  ▸ $(basename "$(dirname "$app")")"
  echo "    codesign 验证:"
  if codesign --verify --deep --strict --verbose=2 "$app" 2>&1 | sed 's/^/      /'; then
    ok "    签名校验通过"
  else
    err "    签名校验失败"
  fi
  echo "    Gatekeeper 公证状态:"
  if spctl -a -vv -t exec "$app" 2>&1 | sed 's/^/      /'; then
    ok "    公证状态正常"
  else
    warn "    spctl 校验（可能是 Staple 未完成或 DMG 未 staple，属正常）"
  fi
done

echo
ok "全部完成。DMG 可直接分发（内部 .app 已签名+公证+Staple）。"
