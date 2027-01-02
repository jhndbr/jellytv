#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="/tmp/jellytv-web.pid"
LOG_FILE="/tmp/jellytv-web.log"
WEB_PORT="${WEB_PORT:-8920}"

get_lan_ip() {
  ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -n1 || hostname -I | awk '{print $1}'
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
    echo "[✓] JellyTV Web ya está corriendo (PID: $(cat "$PID_FILE"))."
    cmd_urls
    return 0
  fi

  # Limpiar cualquier proceso previo en los puertos utilizados
  fuser -k "${WEB_PORT}/tcp" 2>/dev/null || true
  rm -f /tmp/xuper-standalone.pid

  # Rotar log si supera 10 MB para evitar crecimiento infinito
  if [[ -f "$LOG_FILE" ]]; then
    local log_size
    log_size="$(stat -c%s "$LOG_FILE" 2>/dev/null || echo 0)"
    if (( log_size > 10485760 )); then
      mv -f "$LOG_FILE" "${LOG_FILE}.1" 2>/dev/null || true
    fi
  fi

  echo "[*] Iniciando JellyTV Plataforma Web..."
  cd "$DIR"
  setsid node "$DIR/standalone-server.js" </dev/null >"$LOG_FILE" 2>&1 &
  local pid=$!
  echo "$pid" > "$PID_FILE"
  sleep 2

  if is_running; then
    echo "[✓] JellyTV Web levantado correctamente (PID: $pid)."
    cmd_urls
  else
    echo "[✗] Error al iniciar JellyTV Web. Últimas líneas del log:"
    tail -n 30 "$LOG_FILE"
    exit 1
  fi
}

cmd_stop() {
  if is_running; then
    local pid
    pid="$(cat "$PID_FILE")"
    echo "[*] Deteniendo JellyTV Web (PID: $pid)..."
    kill -TERM "$pid" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.4
    done
    kill -9 "$pid" 2>/dev/null || true
    rm -f "$PID_FILE"
    echo "[✓] Servicio detenido."
  else
    echo "[i] Limpiando puerto ${WEB_PORT}..."
    fuser -k "${WEB_PORT}/tcp" 2>/dev/null || true
    rm -f "$PID_FILE" /tmp/xuper-standalone.pid
  fi
}

cmd_status() {
  if is_running; then
    echo "[✓] JELLYTV WEB: ACTIVO (PID: $(cat "$PID_FILE"))"
  else
    echo "[✗] JELLYTV WEB: DETENIDO (ejecuta: ./manage.sh start)"
  fi
  echo ""
  cmd_urls
  if is_running; then
    echo ""
    echo "--- /health ---"
    curl -s "http://127.0.0.1:${WEB_PORT}/health" | jq '{ok, version, uptime, vaapi, ffprobe, discoveredTvs, activeCast, streams, caches, session: {ready: .session.ready}}' 2>/dev/null || true
  fi
}

cmd_urls() {
  local ip
  ip="$(get_lan_ip)"
  echo "================================================================="
  echo "  JELLYTV — PLATAFORMA WEB (Películas, Series, Catálogos & Cast)"
  echo "     -> En esta PC   : http://localhost:${WEB_PORT}"
  echo "     -> En red local : http://${ip}:${WEB_PORT}"
  echo "     -> Health       : http://${ip}:${WEB_PORT}/health"
  echo "================================================================="
}

cmd_logs() {
  echo "[*] Logs en tiempo real ($LOG_FILE) — Ctrl+C para salir"
  touch "$LOG_FILE"
  tail -n 50 -f "$LOG_FILE"
}

case "${1:-help}" in
  start|up)    cmd_start ;;
  stop|down)   cmd_stop ;;
  restart)     cmd_stop; cmd_start ;;
  status)      cmd_status ;;
  urls)        cmd_urls ;;
  logs)        cmd_logs ;;
  *)
    echo "Uso: $0 {start|stop|restart|status|urls|logs}"
    exit 1
    ;;
esac
