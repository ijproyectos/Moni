# Android — generar el AAB firmado y subirlo a Google Play Console

Moni es una app React + Vite envuelta con **Capacitor** (no React Native ni Expo/EAS). El shell nativo
Android vive en `android/`, generado con `npx cap add android`. `versionCode`/`versionName` de
`android/app/build.gradle` se derivan solos de `package.json` (el propio `build.gradle` lo lee al compilar)
(ver `docs/RELEASING.md` para cómo se corta una versión).

Package name (`applicationId`): **`moni.app`** — coincide con `appId` en `capacitor.config.ts` y con el
nombre que ya quedó fijado como definitivo en el listado de Google Play Console. El paquete interno de
Java/Kotlin (`namespace` en `build.gradle`, donde vive `MainActivity.java`) sigue siendo
`com.ijproyectos.moni` — no tiene que coincidir con el `applicationId`, Android los trata por separado.
No se cambia el `applicationId` de nuevo sin decisión explícita: Google Play liga el listado de la app a
este id para siempre, apenas se confirma.

## 1. Crear el keystore de firma (una sola vez, lo hacés vos)

Nunca compartas el `.jks` ni sus contraseñas, y nunca los subas al repo (`android/.gitignore` ya los
ignora). Si lo perdés, no vas a poder volver a publicar actualizaciones de la misma app en Play Store.

```sh
keytool -genkeypair -v -keystore moni-release.keystore -alias moni \
  -keyalg RSA -keysize 2048 -validity 10000
```

Guardá `moni-release.keystore` en un lugar seguro fuera del repo (o dentro de `android/`, que ya lo
ignora Git).

## 2. Completar `android/keystore.properties`

Copiá `android/keystore.properties.example` a `android/keystore.properties` (no versionado) y completá:

```properties
storeFile=../moni-release.keystore
storePassword=<la que elegiste>
keyAlias=moni
keyPassword=<la que elegiste>
```

`storeFile` es relativo a `android/app/`. Sin este archivo, `build.gradle` arma el build de `release`
sin firmar (sirve para `cap sync`/debug, no para subir a Play Console).

## 3. Generar el AAB firmado

```sh
npm run build          # build web
npx cap sync android    # copia el build web + sincroniza plugins nativos
cd android
./gradlew bundleRelease
```

El archivo queda en `android/app/build/outputs/bundle/release/app-release.aab`.

## 4. Google Play Billing (RevenueCat)

`@revenuecat/purchases-capacitor` (hoy `^14.1.2`) trae como dependencia nativa
`com.revenuecat.purchases:purchases-hybrid-common:20.10.0`, que a su vez resuelve la Play Billing
Library que necesita — **no hace falta agregar nada a mano en `build.gradle`** para eso.

Lo que sí es un paso aparte, en la consola web de Google Play (no en el código):
- La app tiene que existir como listado en Play Console y tener subido al menos un AAB a un canal
  (interno alcanza) antes de poder probar compras reales.
- Los productos de suscripción (igual nombre/id que uses en el dashboard de RevenueCat) se crean en
  Play Console → Monetización → Productos, no en el repo.
- RevenueCat necesita la clave de API de Google Play (Service Account JSON) para verificar compras
  server-side — se configura en el dashboard de RevenueCat, no acá.

Las API keys públicas de RevenueCat para el cliente van en `.env` (`VITE_REVENUECAT_ANDROID_API_KEY`,
ver `.env.example`), no en `build.gradle`.

## 5. Subir a pruebas internas

1. [Play Console](https://play.google.com/console) → tu app (creala si todavía no existe, con el
   mismo `applicationId`) → **Testing → Internal testing**.
2. **Create new release**, subí el `.aab` del paso 3.
3. Agregá testers (lista de emails o un grupo de Google Groups) en la pestaña **Testers** de ese canal.
4. Guardá y publicá el release de pruebas internas — Google no revisa manualmente este canal, suele
   estar disponible en minutos.

## 6. Login nativo (Google / Apple)

Dentro de la app el origen del WebView es `https://localhost` y Google bloquea OAuth en WebViews embebidos.
Por eso, en Android/iOS el login abre el navegador del sistema (Custom Tabs) y vuelve a la app por un
deep link con esquema propio. En web no cambia nada (sigue `window.location.origin/auth/callback`).

- Esquema: `moni://auth/callback` (constante `NATIVE_OAUTH_REDIRECT` en `src/features/auth/api/nativeOAuth.ts`;
  intent-filter en `AndroidManifest.xml`, sin `autoVerify` porque es un esquema propio).
- Flujo PKCE (el cliente de Supabase ya usa `flowType: 'pkce'`): la app recibe `?code=...` y llama a
  `exchangeCodeForSession`. Solo se acepta exactamente `moni://auth/callback`; cualquier otro esquema, host o
  path se ignora. Cerrar el navegador sin terminar el login no muestra error.
- Arranque en frío (Android mató la app mientras estabas en el navegador): se resuelve con `App.getLaunchUrl`.

Pasos manuales fuera del repo (los hacés vos):
1. Supabase → Authentication → URL Configuration → **Redirect URLs**: agregar `moni://auth/callback`
   (sin esto Supabase ignora el `redirectTo` y vuelve al Site URL).
2. El cliente OAuth de Google queda como está hoy (Authorized redirect URI = la callback de Supabase,
   `https://<proyecto>.supabase.co/auth/v1/callback`); no hay que agregar el esquema `moni` en Google.
3. Probar en un dispositivo: el round trip real (botón → Custom Tab → Google → vuelve a la app con sesión).
   Para simular solo el deep link (la app tiene que estar abierta o instalada):
   `adb shell am start -W -a android.intent.action.VIEW -d "moni://auth/callback?code=test" moni.app`
   (con un `code` falso el intercambio falla, que es lo esperado; sirve para ver que la app se abre/vuelve).
4. Después de `npm install` / cambios de plugins: `npm run build && npx cap sync android`.

iOS: el proyecto `ios/` todavía no existe en el repo. Cuando se agregue, registrar el URL scheme `moni`
en `Info.plist` (`CFBundleURLTypes`) para que el mismo flujo funcione.

## 7. Permisos y backup

- `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS`: el dictado por voz usa `getUserMedia({ audio })`. El
  `BridgeWebChromeClient` de Capacitor pide ambos permisos en runtime cuando el WebView los solicita.
- `CAMERA` **no** se declara: el input `capture="environment"` lanza `MediaStore.ACTION_IMAGE_CAPTURE`, que no
  requiere permiso, y Capacitor solo pide `CAMERA` si el manifest lo declara. Si algún día se declara, hay que
  pedirlo en runtime. Micrófono y cámara van como `uses-feature required="false"`.
- `POST_NOTIFICATIONS`: **decisión pendiente**. Push en Android queda fuera de este primer release.
- Backup: `allowBackup="false"` y además `dataExtractionRules` (API 31+) / `fullBackupContent` (<= 30) que
  excluyen todo. El almacenamiento del WebView guarda la sesión de Supabase y cachés offline (la data real
  vive en el servidor), así que restaurarlo en otro dispositivo solo resucitaría un login viejo. Enumerar rutas
  (`app_webview/`, etc.) es frágil entre versiones de WebView, por eso se excluye todo.
