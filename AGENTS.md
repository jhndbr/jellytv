# JellyTV — Agent Guidelines

Proyecto: **JellyTV / XuperTV** (`com.webosflux.xuptertv.fidelity.service`) — Resolvedor de catálogo/reproducción, proxy de streams, exportador `.strm` e integración con Jellyfin.

## Arquitectura y Archivos Clave
- **Runtime:** Node.js (CommonJS, sin paso de build ni transpilación), `ffmpeg` del sistema y Docker Compose (`xupertv-jellyfin` en `network_mode: host`).
- **Entrada y servidores:** `standalone-server.js` (servidor principal), `index.js` (servicio/entrada), `proxy.js` (proxy HTTP/HLS/TS), `ffmpeg-relay.js` (relay/transcodificación con `ffmpeg`).
- **Fuentes y catálogo:** `magis.js`, `tvplus.js`, `upstream.js`, `services.json`, `seeds-fallback.json`, `export-strm.js` (genera `.strm` en `media-library/Movies` y `media-library/Shows`), `ts-indexer.js`.
- **Red y operación:** `dnsx.js`, `netdiag.js`, `updater.js`, `manage.sh`, `docker-compose.yml`.

## Comandos de Verificación
- Chequeo sintáctico rápido: `npm test` (`node --check standalone-server.js && node --check export-strm.js && node --check index.js`).
  - Al editar otros archivos `.js`, validar también con `node --check <archivo>.js`.
- Iniciar servidor: `npm start`
- Exportar librería `.strm`: `npm run export-strm`
- Gestión de servicios: `./manage.sh` y `docker compose ps` / `docker compose logs -f jellyfin`.

## Reglas de Calidad y Seguridad
1. **Procesos y recursos:** Cualquier spawn de `ffmpeg` o socket/stream en `proxy.js` / `ffmpeg-relay.js` debe tener timeouts explícitos, manejo de `error`/`close` y limpieza para evitar procesos zombis o fugas de descriptores.
2. **Secretos:** Nunca commitear credenciales, tokens de sesión, cookies ni listas/URLs privadas.
3. **Cambios acotados:** Mantener compatibilidad con Node.js puro sin introducir dependencias pesadas salvo necesidad justificada.
4. **Diagnóstico primero:** Ante fallos de reproducción o resolución, reproducir y diagnosticar (revisar `netdiag.js`, logs HTTP/ffmpeg y respuestas upstream) antes de parchear a ciegas.

## Flujo de Trabajo y Skills Recomendados
- **Debugging / fallos de stream o red:** activar `agent-skills:debugging-and-error-recovery`.
- **Nuevas funcionalidades / refactors:** `agent-skills:incremental-implementation` y `agent-skills:code-simplification` (especialmente en archivos grandes como `magis.js` y `proxy.js`).
- **Seguridad y observabilidad:** `agent-skills:security-and-hardening` (validación de URLs/SSRF en proxy, sanitización de argumentos a `ffmpeg`) y `agent-skills:observability-and-instrumentation`.
- **Revisión final:** `agent-skills:code-review-and-quality` + ejecutar `npm test` y `node --check` sobre todos los archivos modificados.
