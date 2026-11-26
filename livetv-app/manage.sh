#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="/tmp/livetv-app.pid"
LOG_FILE="/tmp/livetv-app.log"
PORT="${PORT:-8930}"

get_lan_ip() {
  ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -n1 || echo "127.0.0.1"
}

is_running() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  return 1
}

cmd_start() {
  if is_running; then
    echo "[✓] LiveTV Hub ya está corriendo (PID: $(cat "$PID_FILE"))."
    cmd_urls
    return 0
  fi
  fuser -k "${PORT}/tcp" 2>/dev/null || true
  cd "$DIR"
  PORT="$PORT" setsid node "$DIR/server.js" </dev/null >"$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  sleep 1
  if is_running; then
    echo "[✓] LiveTV Hub iniciado (PID: $(cat "$PID_FILE"))."
    cmd_urls
  else
    echo "[✗] Error al iniciar LiveTV Hub:"
    tail -n 20 "$LOG_FILE"
    exit 1
  fi
}

cmd_stop() {
  if is_running; then
    local pid
    pid="$(cat "$PID_FILE")"
    kill "$pid" 2>/dev/null || true
    sleep 1
    kill -9 "$pid" 2>/dev/null || true
    rm -f "$PID_FILE"
    echo "[✓] LiveTV Hub detenido."
  else
    fuser -k "${PORT}/tcp" 2>/dev/null || true
    rm -f "$PID_FILE"
    echo "[i] LiveTV Hub no estaba corriendo."
  fi
}

cmd_urls() {
  local ip
  ip="$(get_lan_ip)"
  echo "  App Web (TV/PC/Celular): http://${ip}:${PORT}"
  echo "  Lista M3U (TiviMate)   : http://${ip}:${PORT}/playlist.m3u"
}

cmd_status() {
  if is_running; then
    echo "[✓] LIVETV HUB: ACTIVO (PID: $(cat "$PID_FILE"))"
    cmd_urls
  else
    echo "[✗] LIVETV HUB: DETENIDO"
  fi
}

case "${1:-status}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  restart) cmd_stop; cmd_start ;;
  status) cmd_status ;;
  logs) tail -n 50 -f "$LOG_FILE" ;;
  *) echo "Uso: $0 {start|stop|restart|status|logs}"; exit 1 ;;
esac
