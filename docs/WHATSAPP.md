# Cargar gastos por WhatsApp (Moni Plus)

> **ESTADO (11/12/2026):** transporte elegido: **Meta Cloud API**. La migración `20270103000000_whatsapp_link_codes.sql` está aplicada en producción (con respaldo previo) y `whatsapp-webhook` está desplegado con la vinculación por código (versión 13). Los secrets de Meta (`WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`) están cargados, pero el token y el número son de **prueba**. Twilio no se usa y no está desplegado. Pendientes: `VITE_WHATSAPP_NUMBER` en el build, confirmar que Meta no tenga la cuenta bloqueada (error 131031 en noviembre) y pasar a un token permanente y al número dedicado. Los tests pgTAP y los de Deno no se corrieron contra servicios reales.

## Arquitectura

- **Núcleo compartido:** `supabase/functions/_shared/whatsappExpense.ts`. Decide qué significa un mensaje (vincular, deshacer, cargar gasto) sin importar el transporte.
- **Transportes** (solo parsean su formato y envían la respuesta):
  - Meta Cloud API: `supabase/functions/whatsapp-webhook`.
  - Twilio: `supabase/functions/twilio-whatsapp-webhook`.
  - Kapso: `supabase/functions/kapso-whatsapp-webhook` (transporte principal en pruebas).
- **Base de datos:**
  - `whatsapp_links` (número ↔ usuario), `whatsapp_expense_log` (deshacer e idempotencia), `whatsapp_inbound_messages` (bandeja de entrada).
  - Nuevas: `whatsapp_link_codes` (un código vigente por usuario, solo se guarda el hash sha256, vence a los 10 minutos, un solo uso) y `whatsapp_link_attempts` (intentos fallidos por número).
  - RPCs para la app (autenticadas): `request_whatsapp_link_code()` (exige Plus), `whatsapp_link_status()`, `unlink_whatsapp()`.
  - RPC solo `service_role`: `consume_whatsapp_link_code(code, wa_id)` (atómica).
- **Front:** `src/features/whatsapp` (fila "WhatsApp" en Ajustes, hoja de vinculación, consentimiento propio y versionado `moni.whatsappConsent.v1:<userId>`).

### Flujo de vinculación

1. En Ajustes > WhatsApp la persona (Plus) acepta el consentimiento y genera un código de 8 caracteres (10 minutos, un solo uso; generar otro invalida el anterior).
2. Manda `VINCULAR <código>` al número de Moni (mayúsculas/minúsculas y espacios no importan).
3. El webhook (Meta o Twilio) llama al núcleo: si el número no está vinculado, consume el código y crea la fila en `whatsapp_links`. Un código inválido, vencido o usado recibe siempre la misma respuesta.
4. Límite: 5 intentos fallidos por número por hora; superado, ni siquiera se revisa el código.
5. Un número ya vinculado no se re-vincula: primero hay que desvincular desde la app. Desvincular borra la fila; borrar la cuenta borra todo en cascada (`on delete cascade` sobre `auth.users`), y `wipeLocalAccountData` limpia las claves locales que empiezan con `moni`.

## Variables y secrets

**Frontend (público, `.env`):** `VITE_WHATSAPP_NUMBER` = número de WhatsApp de Moni, solo dígitos con código de país y sin `+`. Vacío: la app muestra "Próximamente" y no deja generar códigos.

**Secrets de Edge Functions (`supabase secrets set NOMBRE=...`, nunca en el repo):**

| Transporte | Secrets |
| --- | --- |
| Ambos | `ANTHROPIC_API_KEY` (ya existe) |
| Meta (`whatsapp-webhook`) | `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` |
| Kapso (`kapso-whatsapp-webhook`) | `KAPSO_API_KEY`, `KAPSO_WEBHOOK_SECRET`, opcional `WHATSAPP_BUSINESS_NUMBER` (más `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`, que Supabase ya provee) |
| Twilio (`twilio-whatsapp-webhook`) | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_NUMBER`, `TWILIO_WEBHOOK_URL` (la URL pública exacta configurada en Twilio) |

Se elige un transporte; los otros pueden quedar sin desplegar.

## Kapso

Kapso queda como **transporte principal en pruebas**; Meta directo y Twilio siguen disponibles (el núcleo es el mismo).

- **Endpoint:** `https://ovgzwbhfvyjwpqhyilpq.supabase.co/functions/v1/kapso-whatsapp-webhook` (`verify_jwt = false`).
- **Evento:** solo `whatsapp.message.received`, **sin debounce** (también se procesa el formato con buffering `{ batch: true, data: [...] }`). Cualquier otro evento se responde 200 y se ignora.
- **Firma:** header `X-Webhook-Signature` = HMAC-SHA256 hex del cuerpo crudo con `KAPSO_WEBHOOK_SECRET`; sin firma válida responde 401. Se deduplica por id de mensaje (`whatsapp_inbound_messages.wamid`) y por `X-Idempotency-Key` (en memoria, por instancia).
- **Secrets:** `KAPSO_API_KEY`, `KAPSO_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY` (+ `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`). Si falta alguno responde 500 genérico.
- **Número de producción** (conectado en Kapso): +1 201-409-3990, `phone_number_id` `1514110878447723`.
- **Sandbox:** +56 9 2040 3095, `phone_number_id` `597907523413541`. Solo envía al número registrado y el código de activación vence a los 15 minutos.
- **Advertencia BSUID:** WhatsApp a veces entrega solo un identificador de usuario (BSUID: `from_user_id` / `business_scoped_user_id`) sin teléfono. En ese caso el webhook responde 200 sin procesar (loguea solo un conteo) y esa persona no puede vincularse ni cargar gastos hasta que llegue un evento con número.
- **Envío:** `POST https://api.kapso.ai/meta/whatsapp/v24.0/{phone_number_id}/messages` con `X-API-Key`; el `phone_number_id` sale del propio webhook. Un error al enviar se loguea (sin datos personales) y nunca rompe el 200.
- **Despliegue (requiere autorización del dueño):** `supabase functions deploy kapso-whatsapp-webhook` y `supabase secrets set KAPSO_API_KEY=... KAPSO_WEBHOOK_SECRET=...`.

## Notas de voz y fotos de tickets (solo Kapso, Moni Plus)

Con el transporte Kapso, un usuario Plus puede mandar una **nota de voz** o una **foto de un ticket** y Moni crea el gasto igual que con texto (misma elección de cuenta y categoría, mismo registro para "deshacer" dentro de 10 minutos, misma respuesta con resumen). Meta y Twilio no cambian: a media responden "Por ahora solo entiendo mensajes de texto."

**Cómo funciona**

- **Nota de voz:** se usa la transcripción que manda Kapso (`message.kapso.transcript.text`) y sigue el camino del texto. No hay Whisper ni otro speech-to-text propio: si no llega transcripción, Moni responde "No pude entender el audio, escribilo o mandalo de nuevo." (sin cobrar cuota). El punto de extensión está comentado en `handleMediaMessage` (`whatsappExpense.ts`). El audio no se descarga.
- **Foto:** se baja de Kapso (dos pasos: `GET .../v24.0/{media_id}?phone_number_id=...` con `X-API-Key` devuelve una URL temporal; luego `GET` de esa URL), se validan el tamaño y los magic bytes (jpeg/png/webp) y se lee con Claude con visión, reutilizando el prompt y la validación de `parse-receipt`. Solo pesos (ARS). El texto que acompaña la foto (caption) de la foto se usa como pista (p. ej. la categoría). Se crea directo, sin confirmar, y el resumen ofrece "deshacer".
- **Usuarios Free:** reciben el aviso de función Plus **antes** de descargar nada ni llamar a la IA.
- **Un cobro por mensaje:** voz cobra solo `whatsapp_voice` (en lugar de `whatsapp_expense`, no además) y foto cobra solo `whatsapp_receipt`. La foto se cobra recién cuando el archivo se bajó y es una imagen válida.

**Cuotas diarias (Plus):** `whatsapp_voice` 20 por día, `whatsapp_receipt` 30 por día, `whatsapp_expense` (texto) 30 por día; cada una por separado.

**Límites:** audio 2 MB, imagen 1,5 MB. Se mira el tamaño que anuncia Kapso antes de bajar y se corta la descarga si se pasa. Respuestas: "mandá un audio más corto" / "mandala más liviana".

**Privacidad:** todo se procesa en memoria. No se guarda el archivo (no hay Storage), no se loguea su contenido ni números completos. `whatsapp_inbound_messages` guarda solo el tipo (`audio`/`image`) con el cuerpo vacío.

**Plazo de 10 s de Kapso:** para audio y foto el webhook reserva el mensaje (si el id ya existía, corta sin procesar), responde 200 de inmediato y trabaja en segundo plano (`EdgeRuntime.waitUntil`). Texto sigue síncrono.

**Dependencias e incógnitas a probar con un mensaje real**

1. Que Kapso envíe el transcript en el primer evento `whatsapp.message.received` (la doc no dice cuándo se completa). Si llega vacío, la voz no funciona hasta sumar un speech-to-text propio.
2. Si la descarga de la URL temporal necesita autenticación: se intenta sin `X-API-Key` y, si responde 401/403 en `api.kapso.ai`, se reintenta una vez con la clave.

## Preguntas al asistente (solo Kapso, Moni Plus)

Un usuario Plus vinculado puede **preguntarle** a Moni por WhatsApp (texto o nota de voz) lo mismo que al Asistente de Informes: la respuesta llega por WhatsApp como texto plano.

**Cómo se enruta** (`_shared/routeIntent.ts`, función pura `routeIntent`): va al asistente si el texto es una pregunta (tiene `?`/`¿` o empieza con cuánto/qué/cómo/cuándo/dónde/cuál/quién/por qué/puedo/me alcanza/debo/tengo/hay/resumen/balance/saldo/"gastos de|en"/dame/mostrame/decime...) o si no trae ningún dígito ni número escrito que pueda ser un monto ("hola"). Todo lo demás (hay monto y no es pregunta: "almuerzo 2500", "cobré 50000") sigue como gasto. "deshacer" y "vincular" tienen prioridad; la transcripción de una nota de voz usa la misma regla y nunca es un comando. Un mensaje mal clasificado cuesta como máximo una cuota.

**Solo Kapso:** el núcleo solo enruta preguntas si el transporte le inyecta el puente (`env.assistant`). Meta y Twilio no lo hacen: no pueden esperar hasta ~50 s ni reservan el mensaje antes (un reintento cobraría dos veces), así que siguen leyendo todo texto como gasto.

**Sesión efímera por consulta, y por qué no se firma un JWT:** el asistente lee con el JWT de la persona y la anon key para que RLS aísle los datos. Un mensaje de WhatsApp no tiene JWT y el proyecto firma con una clave asimétrica (ES256) cuya parte privada no existe en las funciones, así que no se puede firmar uno. En su lugar (`_shared/userScopedClient.ts`): `admin.getUserById` -> `admin.generateLink('magiclink')` (no envía mail) -> `verifyOtp(token_hash)` con un cliente anon -> sesión real del usuario. Se **exige** que el `user.id` de la sesión sea exactamente el vinculado por el teléfono (si no, no se ejecuta ninguna tool). Al terminar se revoca esa sesión con `signOut(token, 'local')` (el alcance por defecto, `global`, cerraría la sesión del usuario en todos sus dispositivos). Requiere email confirmado; si falla cualquier paso, responde "No pude consultar tus datos ahora, probá en un rato". Nunca se loguean tokens, emails ni ids.

**Cuota compartida:** `consume_ai_quota_for(usuario, 'insights_chat', 30)`, el mismo cupo diario que la app. Free recibe el aviso de función Plus antes de armar sesión o llamar al modelo.

**Plazo de 10 s de Kapso:** las preguntas (texto y voz) reservan el id del mensaje primero (si ya existía, se corta: un reintento no paga dos veces), responden 200 de inmediato y trabajan en segundo plano (`EdgeRuntime.waitUntil`). El texto de gastos sigue síncrono. El webhook decide con `mayBeAssistantQuestion(texto)` (pura, misma regla que el núcleo).

**Límites:** solo lectura (las tools `remember`/`forget_memory` heredadas del asistente siguen existiendo), una pregunta por vez, sin hilo (un único mensaje de usuario), pregunta máx. 1000 caracteres, respuesta máx. 2000, hasta 5 vueltas del modelo y 50 s. Requiere el secret `SUPABASE_ANON_KEY` (lo provee Supabase) y `ANTHROPIC_API_KEY`; si falta alguno, todo texto se lee como gasto.

## Tarjetas y bienvenida (solo Kapso)

Con el transporte Kapso, Moni suma mensajes enriquecidos **opcionales**. Meta y Twilio no cambian: siguen mandando solo texto (el núcleo usa `env.sendCard` / `env.sendWelcome` solo si el transporte los provee).

**Qué manda**

- **Bienvenida al vincular** (después de la confirmación de siempre): (1) una imagen del gatito (`public/whatsapp/moni-gatito.png`, 512x512, se sirve en `https://ij-moni.netlify.app/whatsapp/moni-gatito.png`) con un caption de presentación ("¡Hola! Soy Moni, tu asistente 🐱 ..."), y (2) una **tarjeta de contacto** "Moni" con el número del negocio para guardarlo.
- **Tarjeta por gasto** (texto, voz o foto): mensaje interactivo compacto, sin imagen ni pie: cuerpo con el monto en negrita, categoría (o "Ingreso"), nota y fecha si no es hoy, y un botón **Deshacer** (`id` = `undo:<id de la transacción>`). Con varios movimientos la tarjeta los resume y el botón dice "Deshacer el último": deshace solo la última, igual que escribir "deshacer" (así funciona `handleUndo`).
- **Botón Deshacer:** Kapso manda `message.type = "interactive"` con `interactive.button_reply.{id,title}`. El núcleo valida que el id tenga forma `undo:<uuid>`, que la transacción esté en `whatsapp_expense_log` **del usuario vinculado** y dentro de los 10 minutos (misma ventana `UNDO_WINDOW_MS`). Ajena, vencida o ya deshecha: "Ya pasó el tiempo para deshacer ese gasto (o ya lo habías deshecho)." Id desconocido: respuesta genérica amable. Número no vinculado: el aviso de vincular. No cobra cuota ni llama a la IA. Un reenvío del mismo mensaje (mismo `wamid`) se descarta.
- Preguntas del asistente y errores siguen en texto plano.

**Fallbacks (nunca rompen lo ya registrado)**

- Bienvenida: si la imagen no responde 2xx, se manda el mismo contenido como texto. Si falla la bienvenida, la vinculación queda igual (ya está confirmada). Sin número de negocio, se omite el contacto sin error.
- Tarjeta de gasto: si el envío interactivo falla, se manda el texto plano de siempre (sin reintento). Un error de red tampoco se reintenta (el primer envío pudo haber llegado).
- Fuera de la ventana de 24 h Kapso/Meta responde 422 (código 131047): como el usuario siempre escribe primero, no debería pasar.

**Secret opcional:** `WHATSAPP_BUSINESS_NUMBER` (solo dígitos, con código de país, p. ej. `12014093990`). Si falta, no se manda la tarjeta de contacto. Hay que cargarlo a mano (`supabase secrets set`), con autorización.

**Despliegue:** la imagen vive en el sitio, así que `public/whatsapp/moni-gatito.png` tiene que estar **desplegado en Netlify** antes de probar; si no, la imagen falla y todo cae al texto/tarjeta sin header. La función `kapso-whatsapp-webhook` también hay que desplegarla (con autorización).

**Incógnitas a probar con un mensaje real**

2. Imágenes y contactos en el **sandbox** de Kapso no están documentados.
3. Que el webhook entrante del botón llegue como `interactive.button_reply` en el evento `whatsapp.message.received`.

## Aviso push al cargar un gasto (Kapso, Meta y Twilio)

Cada mensaje que carga movimientos (texto, voz o foto) manda **un** push web de Moni a los dispositivos del usuario (`push_subscriptions`): "Cargué $2.500 en Comida (almuerzo)". Con varios movimientos en el mismo mensaje, un solo resumen ("Cargué 3 movimientos"). No avisa en "deshacer", preguntas al asistente ni errores.

- **Privacidad:** con `notification_prefs.hide_details` activo (o si no se puede leer la preferencia) el texto es genérico ("Cargué un gasto nuevo"), sin monto ni categoría.
- **Best-effort:** nunca falla ni demora la carga; cuentas suspendidas no reciben nada, las suscripciones muertas (404/410) se podan, y todo tiene un tope de 5 s. Usa los secrets `VAPID_*` de push-send (los secrets son compartidos por proyecto); sin ellos el push queda apagado sin error.
- **Código:** `supabase/functions/_shared/pushUser.ts` (lógica) y `pushUserRuntime.ts` (cableado Deno); el núcleo lo usa vía `env.notifyPush` opcional. No registra nada en `push_messages`.
- **Despliegue (con autorización):** `kapso-whatsapp-webhook`, `whatsapp-webhook` y `twilio-whatsapp-webhook`, más `wallet-ingest` para Apple Pay.

## Pasos de despliegue (en este orden, siempre con respaldo previo)

1. Respaldo de la base de datos.
2. Aplicar la migración `20270103000000_whatsapp_link_codes.sql` y correr `supabase test db` (incluye `supabase/tests/whatsapp_link.test.sql`).
3. Desplegar las funciones del transporte elegido (el núcleo compartido viaja dentro de cada una): `supabase functions deploy whatsapp-webhook` y/o `supabase functions deploy twilio-whatsapp-webhook` (el `verify_jwt = false` ya está en `supabase/config.toml`).
4. Cargar los secrets del transporte (tabla de arriba).
5. Configurar la URL del webhook: `https://<proyecto>.supabase.co/functions/v1/whatsapp-webhook` (Meta, con el verify token) o `.../twilio-whatsapp-webhook` (Twilio, igual a `TWILIO_WEBHOOK_URL`).
6. Definir `VITE_WHATSAPP_NUMBER` en el entorno de build del frontend y publicar la app.

## Checklist de prueba

- [ ] Free: la fila "WhatsApp" abre el promo de Plus; no se puede generar código (la RPC responde `plus_required`).
- [ ] Plus sin `VITE_WHATSAPP_NUMBER`: la hoja dice "Próximamente".
- [ ] Plus: aceptar consentimiento, generar código, ver cuenta regresiva y botón Copiar.
- [ ] Mandar `VINCULAR <código>` desde otro teléfono: llega la confirmación y la hoja pasa sola a "Vinculado ••••1234".
- [ ] Reusar el mismo código, uno vencido o uno inventado: misma respuesta genérica; al 6.º intento fallido en una hora responde que probe más tarde.
- [ ] Mandar "almuerzo 2500": se crea el gasto y llega la confirmación; "deshacer" lo borra.
- [ ] Mandar `VINCULAR` desde un número ya vinculado: responde que ya está vinculado.
- [ ] Desvincular desde la app: el número vuelve a recibir "todavía no vinculé este número".
- [ ] Eliminar la cuenta: no quedan filas en `whatsapp_links`, `whatsapp_link_codes` ni `whatsapp_expense_log`.
- [ ] Repetir con el otro transporte si se despliegan los dos.

## Riesgos conocidos

- Los webhooks guardan el cuerpo de cada mensaje en `whatsapp_inbound_messages` antes de procesarlo, así que `VINCULAR <código>` queda ahí. El código es de un solo uso y vence a los 10 minutos, pero conviene purgar esa tabla o redactar los mensajes `VINCULAR` si se quiere endurecer.
- El consentimiento se guarda solo en el dispositivo; el servidor no lo exige (vincular el número ya es el acto explícito).
