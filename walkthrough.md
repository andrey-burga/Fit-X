# Security Summary

Se ejecutó una auditoría integral de seguridad aplicativa y hardening para producción sobre el backend Express (`server/src/`), el frontend React (`src/`) y la configuración de despliegue en Vercel (`vercel.json`) de **VigorCore** (`https://app.vigorcore.lat` + Render + Neon PostgreSQL).

## Controles Aplicados y Verificados

1. **Cabeceras HTTP de Seguridad y Políticas PWA (`server/src/server/advancedIoApp.ts`, `server/src/index.ts`, `vercel.json`)**
   - Tanto Express como Vercel emiten de forma uniforme:
     - `X-Content-Type-Options: nosniff`
     - `X-Frame-Options: DENY`
     - `Referrer-Policy: strict-origin-when-cross-origin`
     - `Permissions-Policy: camera=(), microphone=(self), geolocation=()`
     - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
   - Adicionalmente, las respuestas de la API incluyen `Cache-Control: no-store` y `Pragma: no-cache`, mientras que en `vercel.json` se mantienen intactas las reglas específicas para `/sw.js` (`no-cache, no-store, must-revalidate`, `Service-Worker-Allowed: /`) y `/manifest.webmanifest` (`application/manifest+json; charset=utf-8`).
   - Se deshabilitó la cabecera `X-Powered-By` y se configuró `app.set('trust proxy', 1)` para interpretar correctamente el proxy inverso de Render/Vercel.

2. **CORS Estricto y Cookies de Sesión (`server/src/security/httpSecurityPolicy.ts`, `server/src/auth/cleanSlateAuthGuard.ts`)**
   - Se acepta configuración de orígenes mediante `VIGOR_ALLOWED_ORIGINS`, `ALLOWED_ORIGINS` o `CORS_ORIGIN`, rechazando cualquier origen comodín `*` con credenciales.
   - Todo origen no incluido en la lista blanca recibe rechazo inmediato `403 CORS_ORIGIN_REJECTED`.
   - En producción bajo proxy mismo-origen (`/api/v1/*` vía `vercel.json`), la cookie `vigor_session` se emite con `HttpOnly; Secure; SameSite=Lax; Path=/` (con opción controlada `SameSite=None; Secure; HttpOnly` únicamente cuando `VIGOR_CROSS_SITE_COOKIES=true`).
   - Todas las mutaciones (`POST`, `PUT`, `PATCH`, `DELETE`) exigen verificación de `Origin`, Fetch Metadata (`Sec-Fetch-Site`) y token CSRF firmado (`X-Vigor-CSRF` vinculado a `uid`/`sid`/`ep`) o `X-Vigor-Requested-With` en el intercambio previo a sesión.

3. **Protección contra Fuerza Bruta y Límite de Carga (`server/src/security/authRateLimiter.ts`, `server/src/server/advancedIoApp.ts`, `server/src/routes/apiRouterSchema.ts`)**
   - Se redujo el límite del cuerpo JSON en Express a `300kb`, devolviendo `413 PAYLOAD_TOO_LARGE` ante cargas excesivas.
   - Se implementó `SlidingWindowAuthRateLimiter` con respuesta HTTP `429 RATE_LIMIT_EXCEEDED` y cabecera `Retry-After` en:
     - `POST /api/v1/auth/login`: máximo 25 intentos por IP y 8 intentos fallidos por correo en ventana de 15 minutos (el contador por correo se restablece tras un inicio de sesión exitoso).
     - `POST /api/v1/auth/register-invite`: máximo 15 intentos por IP y 10 por `inviteId` en 15 minutos.
     - `POST /api/v1/auth/change-password`: máximo 20 intentos por IP y 8 por `uid` autenticado en 15 minutos.
   - Los endpoints de IA (`/api/v1/ai/*`) mantienen su límite de 25 solicitudes por hora por `uid`.

4. **Aislamiento de Identidad, Autorización y Consultas SQL (`server/src/`)**
   - `assertNoIdentitySpoofing` bloquea con `403 IDENTITY_SPOOFING_REJECTED` cualquier parámetro, cabecera o campo de identidad controlado por el cliente (`uid`, `userId`, `user_id`, `pk`, `role`, `sessionEpoch`, `roleVersion`, `accountStatus`, `x-user-*`, `x-role-*`).
   - Todas las rutas de `/api/v1/athlete/*` y `/api/v1/ai/*` derivan la identidad únicamente desde `actor.catalystUserId` verificado criptográficamente (HMAC-SHA256 en cookie `HttpOnly`) y contrastado contra `users` y `system_control`.
   - Las rutas `/api/v1/admin/*` validan rol `admin`/`superadmin` y protegen la degradación o revocación de un `superadmin`.
   - Todas las consultas SQL sobre Neon PostgreSQL utilizan enlaces parametrizados (`$1, $2...`) sin interpolación de entradas de usuario.

5. **Higiene de Secretos, Registros y Artefactos de Compilación (`server/src/db/authQueries.ts`, `server/src/sdk/catalystSdkBridge.ts`, `dist/`)**
   - Se eliminó la impresión del correo en texto plano del evento de arranque `VIGORCORE_SUPERADMIN_BOOTSTRAPPED`.
   - Se amplió `redactSecretsFromString` para enmascarar claves de API (`AIza...`), cadenas de conexión PostgreSQL (`postgresql://...`) y hashes `scrypt$...` en errores y registros.
   - Se verificó que `GEMINI_API_KEY`, `DATABASE_URL` y `VIGOR_SESSION_HMAC_SECRET` residan únicamente en el servidor (`0` fugas de credenciales en el bundle cliente `dist/`) y `npm --prefix server audit --omit=dev` reportó `0` vulnerabilidades.

---

## PoC Verification

Todas las pruebas siguientes se ejecutaron directamente contra la compilación de producción del servidor Express (`server/dist/server/advancedIoApp.js`) y la compilación del cliente (`dist/`):

1. **Verificación de Cabeceras HTTP de Seguridad**
   - Petición: `GET /api/v1/health` en entorno `production`.
   - Resultado observado: HTTP `200`, `x-powered-by: null`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: strict-origin-when-cross-origin`, `permissions-policy: camera=(), microphone=(self), geolocation=()`, `strict-transport-security: max-age=31536000; includeSubDomains`, `cache-control: no-store`.

2. **Rechazo de Origen CORS no Autorizado vs. Origen Permitido**
   - Petición maliciosa con cabecera `Origin: https://evil.example.com` -> HTTP `403` (`CORS_ORIGIN_REJECTED`), sin cabecera `Access-Control-Allow-Origin`.
   - Petición legítima con cabecera `Origin: https://app.vigorcore.lat` -> HTTP `200`, `Access-Control-Allow-Origin: https://app.vigorcore.lat`, `Access-Control-Allow-Credentials: true`.

3. **Bloqueo de Carga JSON Sobredimensionada (> 300 kb)**
   - Petición `POST /api/v1/auth/login` con cuerpo JSON de ~320 KB -> HTTP `413` (`PAYLOAD_TOO_LARGE`).

4. **Protección contra Fuerza Bruta en Autenticación (`429` + `Retry-After`)**
   - 11 intentos consecutivos sobre `POST /api/v1/auth/register-invite` para un mismo `inviteId`: el intento #11 respondió HTTP `429` (`RATE_LIMIT_EXCEEDED`, `Retry-After: 899`).
   - 26 intentos consecutivos sobre `POST /api/v1/auth/login` desde una misma IP: el intento #26 respondió HTTP `429` (`RATE_LIMIT_EXCEEDED`, `Retry-After: 899`).
   - 9 intentos consecutivos sobre `POST /api/v1/auth/change-password` con sesión y token CSRF válidos: el intento #9 respondió HTTP `429` (`RATE_LIMIT_EXCEEDED`, `Retry-After: 900`).

5. **Bloqueo de Suplantación de Identidad y Atributos de Cookie**
   - Petición `POST /api/v1/auth/login` inyectando `"uid": "victim_uid"` en el cuerpo -> HTTP `403` (`IDENTITY_SPOOFING_REJECTED`).
   - Emisión de cookie de sesión en producción verificada con `assertStrictCookieAttributes`: `vigor_session=[TOKEN]; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200`.

6. **Redacción de Secretos y Escaneo de Bundle Cliente**
   - `redactSecretsFromString` enmascaró claves Google, URLs de PostgreSQL, hashes `scrypt$` y cookies `vigor_session` como `[REDACTED_*]`.
   - Compilaciones limpias (`npm --prefix server run build`, `npx tsc --noEmit`, `npm run build`) y análisis del directorio `dist/` confirmaron cero credenciales o secretos expuestos en el cliente.
