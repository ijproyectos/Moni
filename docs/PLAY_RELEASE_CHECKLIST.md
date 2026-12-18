# Play Store — checklist de lanzamiento v1 (go / no-go)

Fecha: 18/12/2026. No hay GO hasta que **todos** los ítems de "Acciones del titular" estén tildados.

## Hecho en el repo

- [x] Login nativo Google/Apple con deep link `moni://auth/callback` (docs/ANDROID_PLAY_STORE.md, sección 6).
- [x] Manifest, permisos (micrófono; sin cámara declarada), `allowBackup=false` y reglas de backup (sección 7).
- [x] Páginas públicas sin login: `/legal/privacidad`, `/legal/terminos`, `/legal/acerca-de`, `/legal/eliminar-cuenta`
      (rutas fuera del `RequireAuth` en `src/app/router.tsx`; fallback SPA `/*` -> `/index.html` en `netlify.toml`).
- [x] Política y términos actualizados (18/12/2026) con IA, voz, WhatsApp, push, Mercado Pago, Play Billing/RevenueCat.
- [x] Eliminación de cuenta dentro de la app (Perfil > Configuración > Eliminar cuenta) y página pública.
- [x] Código de Play Billing con RevenueCat completo (`revenueCat.ts`, `PlusSubscribeNative.tsx`, `revenuecat-webhook`).
- [x] Hoja de Seguridad de los datos: docs/PLAY_DATA_SAFETY.md. Textos de ficha: docs/PLAY_STORE_LISTING.md.
- [x] Ícono 512 y gráfico destacado 1024x500 (docs/store-assets).

## Acciones del titular

### a) Supabase Auth
- [ ] Authentication > URL Configuration > Redirect URLs: agregar `moni://auth/callback`.
- [ ] Desplegar el front (Netlify) con las rutas legales y verificar en una ventana de incógnito que
      `https://ij-moni.netlify.app/legal/eliminar-cuenta` y `/legal/privacidad` cargan sin login.
- [ ] El mail de contacto `hola@soymoniapp.com.ar` y la web `https://ij-moni.netlify.app` ya están fijos en el código
      (`src/features/support/domain/support.ts`; `VITE_SUPPORT_EMAIL` solo lo reemplaza). Falta confirmar que el buzón
      recibe mensajes y cargar el mismo mail en la ficha de Play.
- [x] Verificado en producción el 18/12/2026: migración `20261210000000` + función `delete-account`, y `20261126000000` aplicadas.
- [x] 18/12/2026 (con respaldo): migración `20270109000000` (el borrado de cuenta elimina también los mensajes de WhatsApp del número vinculado) y despliegue de `revenuecat-webhook` (rechaza con 401 sin el header).

### b) RevenueCat
Qué espera el código:
- Entitlement id: `plus` (`PLUS_ENTITLEMENT_ID` en `src/features/plus/api/revenueCat.ts`, con un TODO). Crear en
  RevenueCat un entitlement con identifier exactamente `plus` (es más simple que cambiar la constante).
- Producto/offering: el código **no fija un product id**: compra `offerings.current.monthly` o, si no existe, el
  primer paquete del offering *current*. Crear en Play Console una suscripción mensual (id a elección, p. ej.
  `moni_plus_monthly`), importarla en RevenueCat, adjuntarla al entitlement `plus`, y ponerla en un paquete
  `$rc_monthly` de un offering marcado como *Current*.
- API key pública de Android (Goog) -> `VITE_REVENUECAT_ANDROID_API_KEY` en el `.env` del build del AAB.
- Identidad: `appUserID` = id de usuario de Supabase (lo setea `configureRevenueCat`).
- Webhook: RevenueCat > Integrations > Webhooks, URL
  `https://ovgzwbhfvyjwpqhyilpq.supabase.co/functions/v1/revenuecat-webhook`, con un valor en *Authorization header*;
  el secreto `REVENUECAT_WEBHOOK_AUTH_TOKEN` ya está cargado en Supabase (18/12/2026); el valor exacto del header está en `~/Documents/Moni/backups/revenuecat-webhook-authorization.txt` (fuera del repo). Probar con "Send test webhook" (responde 200 y lo ignora).
- RevenueCat también necesita la Service Account JSON de Google Play para validar compras.
- Prueba sandbox: agregar el Gmail del tester en Play Console > Configuración > Pruebas de licencia; instalar el AAB
  desde pruebas internas con ese Gmail; abrir Plus en la app, comprar (cobra 0 en sandbox), verificar que se activa
  Plus en Moni, que llega el evento al webhook (fila en `revenuecat_events`) y probar "Restaurar compras" y cancelación.

### c) Play Console
- [ ] Crear la app con applicationId `moni.app`; aceptar **Play App Signing**.
- [ ] Guardar el keystore y `keystore.properties` en un gestor de contraseñas y en un respaldo fuera del repo
      (perderlo impide actualizar si no se usa App Signing con clave de subida reemplazable). No se leyeron en esta tarea.
- [ ] Clasificación de contenido, Público objetivo, Seguridad de los datos (usar docs/PLAY_DATA_SAFETY.md), URL de privacidad y de eliminación.
- [ ] Ficha: textos de docs/PLAY_STORE_LISTING.md; ícono 512 y gráfico destacado ya están. **Capturas reales** (las actuales
      son solo bienvenida y "acerca de"): tomar con datos de ejemplo en teléfono (1080x1920), tablet 7" y tablet 10":
      Inicio/resumen, Actividad (lista de movimientos), Cargar gasto (foto/voz), Presupuestos o Metas de ahorro,
      Grupos (cuentas compartidas), Asistente, Plus.
- [ ] Cuentas personales nuevas: verificar en Play Console: suele pedirse un grupo de testers y un período mínimo de prueba
      cerrada antes de poder pasar a producción. Armar la lista de testers (emails o Google Group) en pruebas cerradas.

### d) Push en Android (fuera del v1)
El push actual es Web Push (VAPID) y no llega a la app Capacitor. `POST_NOTIFICATIONS` no se declara. Para después:
FCM con `@capacitor/push-notifications` (requiere `google-services.json`, registro de tokens y enviar por FCM desde
`push-send`), o dejar las notificaciones para la versión web/PWA. No cargar la promesa de notificaciones en la ficha de Android.

### e) Crash reporting
No hay ninguno; solo Play vitals (Android vitals en la consola). Opcional más adelante: Sentry o Firebase Crashlytics
(si se agrega, actualizar Seguridad de los datos y la política de privacidad).

### f) Build del AAB
```sh
npm run build && npx cap sync android
cd android && ./gradlew bundleRelease
# salida: android/app/build/outputs/bundle/release/app-release.aab
```
`versionCode = major*10000 + minor*100 + patch` desde `package.json` (0.6.0 -> 600). Cada subida a Play necesita un
versionCode mayor: subir la versión con `npm version patch|minor` (docs/RELEASING.md) antes de generar el AAB.

### g) QA manual final en dispositivo real
- [ ] Login Google ida y vuelta (Custom Tab -> vuelve a la app con sesión); Apple si aplica.
- [ ] Deep link: `adb shell am start -W -a android.intent.action.VIEW -d "moni://auth/callback?code=test" moni.app`.
- [ ] Dictado por voz (permiso de micrófono) y foto de ticket + subida de PDF.
- [ ] Compra sandbox con licencia de prueba, restaurar compras, Plus se activa.
- [ ] Arranque sin conexión (offline).
- [ ] Eliminar cuenta (con una cuenta de prueba): vuelve a bienvenida y no se puede volver a entrar con esa sesión.
- [ ] Abrir `/legal/privacidad` y `/legal/eliminar-cuenta` desde el navegador del teléfono.

## A revisar por el titular / abogado
- Plazos de retención (copias de seguridad, obligaciones legales): no están definidos en el código; la página de
  eliminación lo dice como "a completar".
- Mensajes de WhatsApp de números que nunca se vincularon no se pueden asociar a una cuenta: solo se borran a pedido por correo.
- Región de Supabase y transferencias internacionales (Anthropic, OpenAI, RevenueCat, Meta): no verificable desde el repo.
- Transporte de WhatsApp definitivo (Meta directo vs Kapso) y que la política lo nombre bien.
- Qué datos de dispositivo recopila el SDK de RevenueCat y qué envía el reconocimiento de voz del WebView.
- Compromiso de verificación de identidad por email en la página de eliminación y plazo de respuesta.
