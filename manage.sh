#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="/tmp/xuper-standalone.pid"
LOG_FILE="/tmp/xuper-standalone.log"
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

ensure_dirs() {
  mkdir -p "$DIR/jellyfin/config" "$DIR/jellyfin/cache" "$DIR/media-library/Movies" "$DIR/media-library/Shows"
}

cmd_start() {
  ensure_dirs
  if is_running; then
    echo "[✓] El backend XuperTV ya está corriendo (PID: $(cat "$PID_FILE"))."
    cmd_urls
    return 0
  fi

  fuser -k 8910/tcp 2>/dev/null || true
  fuser -k 8787/tcp 2>/dev/null || true
  fuser -k "${WEB_PORT}/tcp" 2>/dev/null || true

  echo "[*] Iniciando XuperTV Backend + Media Center..."
  cd "$DIR"
  setsid node "$DIR/standalone-server.js" </dev/null >"$LOG_FILE" 2>&1 &
  local pid=$!
  echo "$pid" > "$PID_FILE"
  sleep 2

  if is_running; then
    echo "[✓] Servicio levantado correctamente (PID: $pid)."
    cmd_urls
  else
    echo "[✗] Error al levantar el servicio. Revisa los logs:"
    tail -n 25 "$LOG_FILE"
    exit 1
  fi
}

cmd_stop() {
  if is_running; then
    local pid
    pid="$(cat "$PID_FILE")"
    echo "[*] Deteniendo servicio (PID: $pid)..."
    kill "$pid" 2>/dev/null || true
    sleep 1
    kill -9 "$pid" 2>/dev/null || true
    rm -f "$PID_FILE"
    echo "[✓] Servicio detenido."
  else
    echo "[i] Limpiando puertos 8910/8787/${WEB_PORT}..."
    fuser -k 8910/tcp 2>/dev/null || true
    fuser -k 8787/tcp 2>/dev/null || true
    fuser -k "${WEB_PORT}/tcp" 2>/dev/null || true
    rm -f "$PID_FILE"
  fi
}

cmd_jellyfin_start() {
  ensure_dirs
  if ! is_running; then
    cmd_start
  fi
  echo "[*] Levantando contenedor Jellyfin en Docker..."
  cd "$DIR"
  docker compose up -d
  local ip
  ip="$(get_lan_ip)"
  echo "[✓] Jellyfin está corriendo en: http://${ip}:8096"
}

cmd_jellyfin_stop() {
  echo "[*] Deteniendo contenedor Jellyfin..."
  cd "$DIR"
  docker compose down
  echo "[✓] Jellyfin detenido."
}

cmd_status() {
  if is_running; then
    echo "[✓] BACKEND XUPERTV: ACTIVO (PID: $(cat "$PID_FILE"))"
  else
    echo "[✗] BACKEND XUPERTV: DETENIDO"
  fi

  if docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^xupertv-jellyfin$'; then
    echo "[✓] JELLYFIN DOCKER : ACTIVO (http://$(get_lan_ip):8096)"
  else
    echo "[✗] JELLYFIN DOCKER : DETENIDO (ejecuta: ./manage.sh jellyfin-start)"
  fi

  echo ""
  cmd_urls
  if is_running; then
    echo ""
    echo "--- Estado de /ping ---"
    curl -s "http://127.0.0.1:8910/ping" | jq '{version, uptime, relayAvailable, seeds: {pool: .seeds.pool, total: .seeds.total}, session}' 2>/dev/null || true
  fi
}

cmd_urls() {
  local ip
  ip="$(get_lan_ip)"
  echo "================================================================="
  echo "  1. JELLYFIN SERVER (Para TV, Celular y Navegador):"
  echo "     -> Panel Jellyfin : http://${ip}:8096"
  echo "     -> Carpeta Pelis  (dentro de Jellyfin): /media/Movies"
  echo "     -> Carpeta Series (dentro de Jellyfin): /media/Shows"
  echo "     -> Sintonizador HDHomeRun (Live TV)   : http://${ip}:${WEB_PORT}"
  echo "     -> Sintonizador M3U (Live TV)         : http://${ip}:${WEB_PORT}/playlist.m3u"
  echo ""
  echo "  2. WEB APP DIRECTA (Navegador de PC o Smart TV):"
  echo "     -> http://${ip}:${WEB_PORT}"
  echo ""
  echo "  3. EXPORTAR / ACTUALIZAR PELÍCULAS Y SERIES (.strm):"
  echo "     -> Ejecuta: ./manage.sh export-strm"
  echo "================================================================="
}

cmd_export_strm() {
  ensure_dirs
  if ! is_running; then
    cmd_start
  fi
  node "$DIR/export-strm.js"
}

cmd_logs() {
  echo "[*] Mostrando logs en tiempo real ($LOG_FILE) - Presiona Ctrl+C para salir"
  touch "$LOG_FILE"
  tail -n 40 -f "$LOG_FILE"
}

case "${1:-help}" in
  start)          cmd_start ;;
  stop)           cmd_stop ;;
  restart)        cmd_stop; cmd_start ;;
  jellyfin-start) cmd_jellyfin_start ;;
  jellyfin-stop)  cmd_jellyfin_stop ;;
  up)             cmd_jellyfin_start ;;
  down)           cmd_jellyfin_stop; cmd_stop ;;
  status)         cmd_status ;;
  urls)           cmd_urls ;;
  export-strm)    cmd_export_strm ;;
  logs)           cmd_logs ;;
  *)
    echo "Uso: $0 {start|stop|restart|jellyfin-start|jellyfin-stop|up|down|status|urls|export-strm|logs}"
    exit 1
    ;;
esac
