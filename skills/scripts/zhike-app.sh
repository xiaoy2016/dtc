#!/usr/bin/env bash
# 智客 DTC 应用生命周期管理：start / start:web / stop / status / open / quit / logs
# 用法：bash scripts/zhike-app.sh <子命令>
# 说明：本脚本位于项目 skills/scripts/（zhike-leads 技能），项目根为智客 DTC 固定路径。
#      若项目移动，设环境变量 ZHIKE_PROJECT_ROOT 覆盖。
set -uo pipefail

ROOT="${ZHIKE_PROJECT_ROOT:-/Users/ttsaite/Desktop/小Y智客}"
LOG=/tmp/zhike-dev.log
PIDFILE=/tmp/zhike-dev.pid

port_up() { lsof -ti tcp:5199 >/dev/null 2>&1; }

electron_pid() { pgrep -f "小Y智客/node_modules/electron/dist" 2>/dev/null | head -1; }

start() {
  if port_up && [ -n "$(electron_pid)" ]; then
    echo "已在运行：渲染层端口 5199，Electron 主进程 PID $(electron_pid)"
    return 0
  fi
  echo "启动智客 DTC（开发模式：vite 5199 + Electron）..."
  (cd "$ROOT" && env -u ELECTRON_RUN_AS_NODE nohup npm run dev > "$LOG" 2>&1 & echo $! > "$PIDFILE")
  for i in $(seq 1 60); do
    if port_up && [ -n "$(electron_pid)" ]; then
      echo "启动完成：Electron PID $(electron_pid)，日志 $LOG"
      return 0
    fi
    sleep 1
  done
  echo "启动超时（60s），请查看日志：bash scripts/zhike-app.sh logs"
  return 1
}

start_web() {
  if port_up; then echo "渲染层已在运行：http://localhost:5199"; return 0; fi
  echo "启动纯浏览器模式（仅渲染层）..."
  (cd "$ROOT" && env -u ELECTRON_RUN_AS_NODE nohup npm run dev:web > "$LOG" 2>&1 & echo $! > "$PIDFILE")
  for i in $(seq 1 30); do port_up && { echo "就绪：http://localhost:5199"; return 0; }; sleep 1; done
  echo "启动超时，请查看日志 $LOG"
  return 1
}

stop() {
  # 只杀本项目相关进程：vite(5199) + 本项目 electron 主进程 + npm 包装进程，不影响其他 Electron 应用
  local killed=0
  if port_up; then lsof -ti tcp:5199 | xargs kill 2>/dev/null; killed=1; fi
  if [ -n "$(electron_pid)" ]; then pkill -f "小Y智客/node_modules/electron/dist" 2>/dev/null; killed=1; fi
  if [ -f "$PIDFILE" ]; then kill "$(cat "$PIDFILE")" 2>/dev/null; rm -f "$PIDFILE"; fi
  [ "$killed" = 1 ] && echo "智客 DTC 已停止" || echo "智客 DTC 未在运行"
}

status() {
  echo "项目根：$ROOT"
  if port_up; then echo "渲染层(vite:5199)：运行中"; else echo "渲染层(vite:5199)：未运行"; fi
  if [ -n "$(electron_pid)" ]; then echo "Electron 主进程：运行中（PID $(electron_pid)）"; else echo "Electron 主进程：未运行"; fi
  local db="$HOME/Library/Application Support/智客 DTC/ops.db"
  [ -f "$db" ] && echo "数据库：$db" || echo "数据库：尚未生成（首次启动应用后创建）"
}

open_app() {
  if open -a "智客 DTC" 2>/dev/null; then echo "已打开已安装的智客 DTC 应用"; else echo "未找到已安装应用，可用 start 启动开发模式"; return 1; fi
}

quit_app() {
  osascript -e 'tell application "智客 DTC" to quit' 2>/dev/null && echo "智客 DTC 已退出" || echo "应用未在运行"
}

logs() { tail -n "${1:-80}" "$LOG" 2>/dev/null || echo "暂无日志"; }

case "${1:-status}" in
  start) start ;;
  start:web) start_web ;;
  stop) stop ;;
  status) status ;;
  open) open_app ;;
  quit) quit_app ;;
  logs) logs "${2:-}" ;;
  *) echo "用法：bash scripts/zhike-app.sh <start|start:web|stop|status|open|quit|logs>" ;;
esac
