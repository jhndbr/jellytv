# JellyTV

**JellyTV** (`v4.0.0`) es una **integración de un backend de servicio de streaming** unificado en un solo servidor Node.js, acompañado de una interfaz web, un motor de streaming/transcodificación y un motor de envío a pantallas (*casting*) multiprotocolo.

El **propósito del proyecto** es ejecutarse en un **servidor** (PC, mini PC o servidor doméstico dentro de la red local) y permitir que **cualquier dispositivo** con navegador (teléfono, tablet o computadora) explore el catálogo y **transmita contenido hacia pantallas Google TV / Chromecast, Samsung Smart TV y Roku**.

---

## Arquitectura general

```text
[ Navegador en cualquier dispositivo (móvil / tablet / PC) ]
                           │
                           ▼  HTTP (:8920)
┌──────────────────────────────────────────────────────────┐
│  JellyTV Server (standalone-server.js)                   │
│   ├─ Backend VOD (magis.js, proxy.js, dnsx.js, upstream) │
│   ├─ Catálogos (catalog-engine.js — Cinemeta / Stremio)  │
│   ├─ Streaming (stream-engine.js — HLS / MPEG-TS / fMP4) │
│   └─ Cast Engine (cast-engine.js — SSDP / mDNS / TCP)    │
└──────────┬───────────────────────┬───────────────────────┘
           │                       │
           ▼                       ▼
  [ Google TV / Chromecast ]  [ Samsung Smart TV ]  [ Roku TV / Stick ]
    Cast v2 (TLS :8009)         DLNA / UPnP           ECP (HTTP :8060)
```

---

## Capacidades principales

- **Integración de backend VOD:** unifica la consulta de catálogo, búsqueda, detalle y resolución de streams (`magis.js`, `proxy.js`, `dnsx.js`) con caché y deduplicación en vuelo.
- **Catálogos estilo Stremio (`catalog-engine.js`):** integra Cinemeta (Populares, Estrenos, Top IMDb) y catálogos de plataformas (Netflix, Prime Video, Max, Disney+, Paramount+, Apple TV+, Hulu, Peacock), cruzados contra el backend y con caché en disco.
- **Streaming y transcodificación (`stream-engine.js`):**
  - Inspección con `ffprobe` (códec, 10-bit, resolución, duración y pistas de audio).
  - HLS unificado (`Direct Copy` H.264, aceleración por hardware **VA-API** o `libx264`) con escritura atómica, `Content-Length`, `Range` y `HEAD` para navegadores, Google TV y Roku.
  - Salida **MPEG-TS** optimizada para Samsung Smart TV / DLNA.
  - Fallback **fMP4** progresivo para navegadores sin MSE.
- **Descubrimiento y envío automático a TV (`cast-engine.js`):** detección en LAN mediante SSDP, mDNS y sondeo TCP `/24`, sin configuración manual ni dependencias externas de npm:
  - **Google TV / Chromecast:** Google Cast v2 sobre TLS `:8009` (Default Media Receiver `CC1AD845`).
  - **Samsung Smart TV:** DLNA / UPnP (`AVTransport:1` + `RenderingControl:1`).
  - **Roku TV / Stick:** Roku ECP sobre HTTP `:8060` (Media Assistant `782875` / PlayOnRoku `15985`).
- **Interfaz web (`public/`):** cliente HTML/CSS/JS servido desde el mismo proceso, listo para usarse desde cualquier dispositivo en la red.

---

## Requisitos

- **Node.js** (CommonJS puro, sin dependencias externas de npm).
- **`ffmpeg`** en el sistema (o en `./ffmpeg`).
- **`ffprobe`** (recomendado para inspección precisa de streams).
- **Opcional:** `/dev/dri/renderD128` para transcodificación acelerada por hardware con **VA-API**.
- Red local compartida entre el servidor y las pantallas destino (los puertos LAN deben ser accesibles desde Google TV, Samsung o Roku).

---

## Inicio rápido

### Con `manage.sh` (recomendado en servidor)

```bash
./manage.sh start    # Inicia el servidor en segundo plano (puerto 8920 por defecto)
./manage.sh status   # Muestra estado, URLs locales y resumen de /health
./manage.sh logs     # Sigue los logs en /tmp/jellytv-web.log
./manage.sh restart  # Reinicia el servicio
./manage.sh stop     # Detiene el servicio
./manage.sh urls     # Imprime las URLs de acceso en PC y red local
```

### Con npm

```bash
npm start            # Ejecuta node standalone-server.js
npm test             # Verifica sintaxis con node --check en los módulos principales
```

Una vez iniciado, abre desde cualquier dispositivo en la misma red:

- Local: `http://localhost:8920`
- Red local: `http://<IP_DEL_SERVIDOR>:8920`
- Estado: `http://<IP_DEL_SERVIDOR>:8920/health`

---

## Variables de entorno

| Variable | Por defecto | Descripción |
| :--- | :--- | :--- |
| `WEB_PORT` | `8920` | Puerto HTTP donde escucha el servidor (`0.0.0.0`). |
| `LAN_IP` | Autodetectada | IP LAN principal usada para construir las URLs enviadas a las TVs. |
| `UPSTREAM_PROXY` | *(sin definir)* | Proxy opcional para solicitudes upstream (`upstream.js`). |
| `JELLYTV_SEED_URL` | Repo `XUPER-HYDRA-PORT-WEBOS` (`seeds/seeds.json`) | Fuente de credenciales/semillas. Acepta URL `http(s)` o ruta local (p. ej. `./credenciales/seeds.json`). Si se define, tiene prioridad sobre el backend Kino. |
| `JELLYTV_SEED_CACHE` | `.cache/xuper-seeds.json` | Caché local del pool de semillas (se crea automáticamente y sobrevive a reinicios). |
| `JELLYTV_SEED_DEAD_CACHE` | `.cache/xuper-seeds-dead.json` | Persistencia de semillas rechazadas por el portal. |
| `JELLYTV_SESSION_CACHE` | `.cache/xuper-session.json` | Sesión activa persistida entre reinicios (también cuando se abrió con una semilla). |
| `JELLYTV_KINO_SEED_URL` | `https://x.xkplugins.site/seed` | Endpoint alternativo de semilla Kino. |
| `JELLYTV_KINO_BEARER` | Valor embebido / `/tmp/xuper-bearer.json` | Bearer para el endpoint Kino. |

### Credenciales al bajar y volver a levantar la app

Al arrancar, `magis.js` valida la caché de semillas (descarta las caducadas o marcadas muertas), restaura la sesión guardada y, a los pocos milisegundos, vuelve a descargar el pool desde `JELLYTV_SEED_URL` para reemplazar credenciales viejas. Si la sesión restaurada es rechazada por el portal (`aaa100027`/`aaa100028`), se limpia y se renueva automáticamente con las semillas nuevas. El estado se puede consultar en `GET /health` (`session` y `seeds.url`, `seeds.live`, `seeds.dead`, `seeds.lastError`).

Ejemplo con credenciales descargadas de otro repo:

```bash
JELLYTV_SEED_URL=./credenciales/seeds.json npm start
# o una URL:
JELLYTV_SEED_URL="https://raw.githubusercontent.com/usuario/repo/seeds/seeds.json" npm start
```

Para que la configuración sobreviva a los reinicios sin exportar variables cada vez, guarda en `.env` (ignorado por git) el valor `JELLYTV_SEED_URL` apuntando al archivo o URL; `standalone-server.js` lo carga automáticamente al arrancar.

```bash
# .env
JELLYTV_SEED_URL=./credenciales/seeds.json
```

---

## Estructura del proyecto

| Archivo / Carpeta | Responsabilidad |
| :--- | :--- |
| `standalone-server.js` | Servidor HTTP unificado, rutas API, estado de usuario y coordinación entre motores. |
| `cast-engine.js` | Descubrimiento automático y control de reproducción para Google TV, Samsung DLNA y Roku. |
| `stream-engine.js` | Transcodificación con `ffmpeg`, inspección `ffprobe`, sesiones HLS, MPEG-TS (DLNA) y fMP4. |
| `catalog-engine.js` | Catálogos Cinemeta / Streaming Catalogs y cruce con el backend con caché persistente. |
| `magis.js` | Integración con el backend VOD. |
| `proxy.js` | Proxy HTTP/HLS interno y retransmisión de streams. |
| `dnsx.js` | Resolución DNS auxiliar para upstream. |
| `upstream.js` | Configuración de salida / proxy hacia upstream. |
| `ts-indexer.js` | Indexación auxiliar de streams TS. |
| `seeds-fallback.json` | Semillas de respaldo para inicialización de fuentes. |
| `public/` | Interfaz web (`index.html`, `app.js`, `style.css`). |
| `manage.sh` | Script de operación del servidor (`start`, `stop`, `restart`, `status`, `urls`, `logs`). |

---

## Endpoints principales

| Ruta | Método | Descripción |
| :--- | :--- | :--- |
| `/health` | `GET` | Estado del servidor, VA-API, `ffprobe`, TVs descubiertas, streams y cachés. |
| `/api/home`, `/api/search`, `/api/detail` | `GET` | Acceso al catálogo, búsqueda y detalle del backend VOD. |
| `/api/catalogs`, `/api/catalog` | `GET` | Listado y páginas de catálogos estilo Stremio. |
| `/api/web-resolve`, `/api/web-hls-start`, `/api/stream-stop` | `GET`/`POST` | Resolución, inicio y parada de sesiones de reproducción web. |
| `/hls/<hlsId>/index.m3u8` | `GET`/`HEAD` | Playlist y segmentos HLS para Web, Google TV y Roku. |
| `/dlna-stream/<token>.ts` | `GET`/`HEAD` | Flujo MPEG-TS servido para Samsung Smart TV / DLNA. |
| `/api/cast/devices` | `GET` | Dispositivos detectados automáticamente en la red local. |
| `/api/cast/play`, `/api/cast/control`, `/api/cast/status` | `POST`/`GET` | Envío, control de reproducción y estado del cast activo. |
| `/api/cast/roku-install` | `POST` | Asistencia para instalar la app receptora en Roku cuando aplica. |
| `/api/user-state` | `GET`/`POST` | Persistencia local de estado de usuario (`user-state.json`). |
| `/api/img` | `GET`/`HEAD` | Proxy de imágenes del catálogo. |
| `/sub`, `/sub-srt` | `GET` | Entrega de subtítulos (WebVTT / SRT). |

---

## Notas operativas y de seguridad

- **Archivos de estado local ignorados por Git:** `user-state.json`, `catalog-cache.json`, `catalog-match-cache.json` y `cast-devices.json` se generan en tiempo de ejecución y están excluidos en `.gitignore`.
- **Red de confianza:** el servidor escucha en `0.0.0.0` para que las pantallas de la LAN puedan leer los streams (`HLS` / `MPEG-TS`) directamente. Úsalo en una red local de confianza y no lo expongas públicamente sin una capa de autenticación y proxy inverso TLS.
- **Verificación:** antes de desplegar cambios, ejecuta `npm test` (y `node --check <archivo>.js` si modificas otros módulos).
