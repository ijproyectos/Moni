# Play Console — Seguridad de los datos (borrador de respuestas)

Hoja de trabajo para el formulario **Contenido de la app → Seguridad de los datos**. Todo sale del código del
repo; lo marcado **confirmar** no se pudo verificar desde el código (lo decide o lo revisa el titular).
Fecha: 18/12/2026. Si cambia el código, cambian las respuestas.

Convenciones: "Tránsito cifrado" = HTTPS hacia Supabase y los proveedores (todas las llamadas son `https://`).
"Borrable" = se elimina con «Eliminar cuenta» (`supabase/migrations/20261210000000_delete_account.sql`, función
`delete-account`), salvo que se indique otra cosa.

## Tabla por tipo de dato

| Dato | Se recopila | Se comparte con terceros (procesador) | Finalidad | Opcional / obligatorio | Efímero o almacenado | Cifrado en tránsito | Borrable por la persona | Verificación |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Email, nombre y foto (login Google/Apple) | Sí | Supabase Auth (alojamiento); Google/Apple como emisores del login | Cuenta y autenticación | Obligatorio | Almacenado | Sí | Sí | Verificado: `src/features/auth`, tabla `profiles` |
| Datos financieros ingresados (movimientos, medios de pago, presupuestos, ahorros, metas, categorías) | Sí | Supabase (base de datos) | Funcionalidad principal | Obligatorio para usar la app | Almacenado | Sí | Sí | Verificado: migraciones, `delete_account` |
| Gastos compartidos en grupos | Sí | Otras personas del grupo (nombre, foto, gastos) | Repartir cuentas | Opcional | Almacenado | Sí | Sí, pero lo cargado en grupos queda como «Ex integrante» (sin nombre) | Verificado: `delete_account` |
| Fotos y PDF de tickets/facturas | Sí (se envían) | Anthropic (lectura con IA) | Cargar un gasto desde un ticket | Opcional | Efímero: no se guarda ni en Storage ni en base | Sí | N/A (no se guarda) | Verificado: `docs/RECEIPT_SCAN.md`, `supabase/functions/parse-receipt`. Confirmar la política de retención de Anthropic para la cuenta API |
| Audio de voz | Sí, solo si el reconocimiento del dispositivo no sirve (Plus) | OpenAI (transcripción `whisper-1`); el reconocimiento nativo del navegador/dispositivo lo hace el proveedor del sistema | Dictar gastos | Opcional | Efímero: la función nunca guarda el audio | Sí | N/A | Verificado: `supabase/functions/transcribe-audio/lib.ts`. Confirmar qué envía el reconocimiento del WebView de Android |
| Texto del Asistente y notas (memoria) | Sí | Anthropic (IA) | Responder consultas, personalizar | Opcional (requiere consentimiento de IA) | Conversación: no se guarda. Notas cortas: almacenadas | Sí | Sí (notas, desde Configuración, y con la cuenta) | Verificado: `docs/ASSISTANT.md`, `assistant_memories` |
| Suscripciones push (endpoint, claves, user agent) | Sí | Servicio push del navegador/sistema (FCM, Apple, Mozilla) | Notificaciones | Opcional | Almacenado | Sí | Sí | Verificado: migración `20261113000000_web_push.sql`. En Android nativo el push queda fuera del v1 |
| Número de WhatsApp y mensajes enviados a Moni | Sí, si vincula | Meta (WhatsApp Cloud API) y/o Kapso/Twilio, según el transporte; Anthropic para interpretar | Cargar gastos por WhatsApp | Opcional | Almacenado (vínculo y registro de mensajes) | Sí | Vínculo: sí. **Registro `whatsapp_inbound_messages`: no se borra con la cuenta** | Verificado: migraciones `20261127000000`, `20270103000000`. **Confirmar** transporte definitivo y decisión sobre el registro |
| Conexión Mercado Pago (tokens) y movimientos importados | Sí, si conecta | Mercado Pago | Importar pagos | Opcional | Almacenado (tokens en columnas `*_enc`) | Sí | Sí (se borra la vinculación; el permiso se quita también desde Mercado Pago) | Verificado: `20261112000000_mp_expense_autoimport.sql`, `DeleteAccountDialog.tsx` |
| Información de compra (Play Billing) | Sí | Google Play; RevenueCat (identificador de usuario de Moni y estado de la suscripción) | Cobrar y activar Plus | Opcional | Almacenado (`plus_entitlements`, `revenuecat_events`) | Sí | Sí en Moni; en RevenueCat/Google no lo borra Moni | Verificado: `revenueCat.ts`, `revenuecat-webhook`. **Confirmar** con RevenueCat qué recopila el SDK |
| Identificadores de dispositivo/app | Probable | RevenueCat (SDK) y Google Play | Compras, antifraude | Obligatorio si se usa Plus nativo | Lo gestiona el proveedor | Sí | No lo gestiona Moni | **Confirmar** (documentación de RevenueCat y de Play) |
| Publicidad / analítica / crashes | No | Ninguno | N/A | N/A | N/A | N/A | N/A | Verificado: ninguna SDK de analítica, ads ni crash reporting en `package.json`, `index.html` ni `android/` |

## Respuestas para Play Console

- **URL de solicitud de eliminación de datos:** `https://ij-moni.netlify.app/legal/eliminar-cuenta` (página pública, sin login).
  Marcar que la app también ofrece eliminación dentro de la app (Perfil > Configuración > Eliminar cuenta).
  Requisito previo: desplegar el sitio con esa ruta y aplicar en producción la migración `20261210000000` y la función
  `delete-account` (hoy la migración dice "NO aplicada en producción": **confirmar**).
- **URL de política de privacidad:** `https://ij-moni.netlify.app/legal/privacidad`.
- **¿Recopila o comparte datos?** Sí. **¿Todos cifrados en tránsito?** Sí. **¿Se puede pedir su eliminación?** Sí.
- **Declaración de información financiera** (confirmar redacción final en la consola): marcar *Información financiera
  del usuario* (movimientos y datos de pago ingresados por la persona) y *Información de compra*. Finalidad:
  funcionalidad de la app y gestión de cuentas. Moni no pide número de tarjeta ni claves bancarias.
- **Otras categorías a marcar:** *Información personal* (nombre, email), *Fotos* (ticket, efímero), *Audio* (voz, efímero),
  *Mensajes* (WhatsApp y Asistente), *ID de dispositivo u otros* (RevenueCat/push). Marcar "Compartido" donde hay
  procesadores que reciben contenido de la persona (Anthropic, OpenAI, Mercado Pago, Meta); revisar con el titular si
  Play los considera "proveedores de servicios" (no cuentan como compartir) en cada caso.
- **Funciones de IA:** la app usa IA generativa de terceros (Anthropic, OpenAI para audio) para leer tickets, dictado y
  Asistente; hay una hoja de consentimiento (`AiConsentSheet.tsx`). Declararlo en la ficha y en la política.
- **Anuncios:** No contiene anuncios.
- **Clasificación de contenido (IARC):** categoría *Utilidad/Productividad/Finanzas*, sin violencia, sexo, juego de azar
  ni contenido generado por usuarios visible a desconocidos (los grupos son entre personas invitadas). Responder el
  cuestionario con "no" salvo "usuarios que interactúan o comparten información" (grupos) y "compras" (Plus).
  **Confirmar** el resultado final en la consola.
- **Público objetivo:** mayores de 18 (app financiera; no dirigida a niños). **Confirmar.**
- **Declaración de app financiera** (si Play la pide por la categoría Finanzas): no es préstamo, billetera ni
  servicio de inversión; es un registro personal de gastos. **Confirmar** el formulario vigente.
