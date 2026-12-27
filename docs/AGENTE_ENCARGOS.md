# Encargos del asistente (agente proactivo)

**Estado: NO aplicado.** Migración, función y cron están escritos y probados con tests, pero nada se aplicó ni se desplegó.

## Qué hace

La persona le pide algo a Moni en el chat (app o WhatsApp), por ejemplo «seguime el presupuesto de Brasil y avisame si me paso». Moni crea un **encargo** y sigue revisándolo con el chat cerrado. Cuando algo cambia, le manda una **notificación push** sin que se lo pida:

> Jon, ya usaste el 83% del presupuesto de «Brasil»: $1.000.000 de $1.200.000 (dato de las 14:30). Te quedan $200.000; conviene frenar los gastos grandes que no sean imprescindibles.

Además, el asistente tiene un tono nuevo: usa el nombre de la persona (de `profiles.display_name`) en la primera línea y en los momentos clave, arranca diciendo qué va a hacer o qué encontró, da el dato principal con su número exacto, aclara de cuándo es el dato y cierra con un solo próximo paso o advertencia útil.

## Tipos de encargo

| Tipo | Qué sigue | Avisa en |
|---|---|---|
| `trip_budget` | Presupuesto de un viaje personal o de un viaje de grupo (solo en pesos) | 50%, 80% y cuando se pasa |
| `category_month_limit` | Límite mensual de una categoría de gastos | 80% y cuando se pasa, todos los meses |
| `goal_reached` | Una meta de ahorro | Cuando llega al objetivo (después el encargo se cierra) |

Se usan **las mismas cuentas que la app**: lo gastado en un viaje es lo mismo que muestra la pantalla del viaje (`tripFinance.ts`), el límite de categoría es lo mismo que `get_budget_status` y la meta es lo reservado (`savings_goal_reserved`). «Se pasó» quiere decir gastado **mayor** que el presupuesto, igual que el estado «over» de Presupuesto.

Máximo **10 encargos activos** por persona. El asistente busca el viaje, grupo, categoría o meta **por nombre** (sin importar mayúsculas ni tildes). Si hay más de uno parecido, hace una sola pregunta.

## Cómo funcionan los avisos

- Cada 30 minutos, entre las 8:00 y las 22:00 (hora de Argentina), la función `evaluate-watches` revisa los encargos activos. **No llama a ningún modelo**: los números los calcula la base y el texto sale de plantillas fijas en español.
- Cada umbral se avisa **una sola vez**. Lo que ya era cierto cuando se creó el encargo no se avisa (el asistente ya lo dijo en el chat). Si se saltan dos umbrales juntos, llega un solo aviso, por el más alto.
- **Horario silencioso** de 22:00 a 08:00: no se manda nada; lo que cruzó de noche se avisa a las 8.
- **Máximo 3 avisos por persona por día**; lo que sobra queda para el día siguiente.
- **Días que faltan en los avisos de viaje**: si el viaje tiene fechas y está en curso, el aviso suma los días que faltan (hoy cuenta; «hoy es el último día») y, mientras no se haya pasado, cuánto queda por día. Los datos salen de la migración `20270113000000_watch_facts_trip_dates.sql` (envuelve `private.assistant_watch_facts` y agrega `starts_on`/`ends_on`; sin aplicarla el aviso sale como antes, sin días). Un encargo de viaje no se crea solo: lo pide la persona.
- Solo para personas con **Moni Plus**, al menos un dispositivo con notificaciones y la cuenta sin suspender.
- Con «ocultar detalles» activado, el aviso no dice montos, nombres ni a quién va: «Hay novedades en algo que me pediste seguir. Abrí Moni para verlo.»
- No se duplica con el aviso diario de presupuesto (`moni-budget-reminders`): cada uno anota lo que ya avisó en el registro del otro.
- Si el viaje, la meta o el límite ya no existen, el encargo se cierra solo, sin aviso.

### WhatsApp: por ahora NO

Moni solo puede escribir por WhatsApp como **respuesta** a un mensaje de la persona: el repo no tiene plantillas aprobadas por Meta ni un envío que respete la ventana de 24 horas (fuera de la ventana Kapso/Meta responde 422, código 131047; ver `docs/WHATSAPP.md`). Por eso los encargos **solo avisan por push**, aunque se hayan pedido por WhatsApp. El asistente lo dice al confirmar.

**TODO (WhatsApp proactivo):** para avisar por WhatsApp hace falta una plantilla de mensaje aprobada en Meta/Kapso (categoría «utility»), un envío de plantilla en `_shared` y guardar la hora del último mensaje de la persona para saber si la ventana de 24 h está abierta. Hasta tener eso, no se manda texto libre por WhatsApp.

## Qué tiene que aplicar el dueño (en este orden, con respaldo previo)

1. **Migración** `supabase/migrations/20270111000000_assistant_watches.sql` (después de `20270110000000`). Crea la tabla, las funciones y deja el cron registrado **apagado** (`admin_settings.assistant_watches_enabled = false`). Si no se quiere ni registrar el cron, borrar la sección 7 del archivo antes de aplicarlo.
2. **Funciones** (el asistente usa las herramientas nuevas y el tono nuevo recién al desplegarlas):
   ```sh
   supabase functions deploy insights-chat --use-api
   supabase functions deploy kapso-whatsapp-webhook --use-api   # el asistente de WhatsApp comparte el prompt y las herramientas
   supabase functions deploy generate-insight-push --use-api    # solo si se quiere: movimos firstNameFrom a _shared, sin cambio de comportamiento
   supabase functions deploy evaluate-watches --use-api
   ```
3. **Secretos** (el valor no pasa por el chat ni queda en el historial):
   ```sh
   NEW=$(openssl rand -hex 32)
   supabase secrets set WATCH_EVAL_CRON_SECRET="$NEW" --project-ref ovgzwbhfvyjwpqhyilpq
   supabase db query --linked "select private.set_app_secret('assistant_watches_cron_secret', '$NEW')"
   unset NEW
   ```
   Opcional, para probar a mano: `WATCH_EVAL_ADMIN_SECRET`. La función reusa `PUSH_CRON_SECRET`, `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`, que ya existen.
4. **Probar a mano** (no manda nada en horario silencioso):
   ```sh
   curl -X POST "$SUPABASE_URL/functions/v1/evaluate-watches" -H "x-moni-watch-secret: $WATCH_EVAL_ADMIN_SECRET" \
     -H 'Content-Type: application/json' -d '{"job":"evaluate_watches"}'
   ```
   Responde un resumen: `checked`, `notified`, `delivered`, `rateLimited`, `conflicts`, `failed`.
5. **Prender el cron** cuando esté probado:
   ```sql
   update public.admin_settings set enabled = true where key = 'assistant_watches_enabled';
   ```
   Para apagarlo, lo mismo con `false`.

Si `insights-chat` se despliega antes que la migración, crear un encargo falla con un error de herramienta y el asistente dice que no pudo; el resto del chat sigue igual.

## Riesgos y límites conocidos

- **Nada se probó contra una base real.** El SQL no se ejecutó (no hay Postgres local en este entorno); los tests cubren la lógica en TypeScript y que las constantes del SQL coincidan. Conviene probar la migración en una rama o copia antes de producción.
- Para calcular el límite de categoría de otra persona se reusa `private.budget_status_for_user`, que fija `request.jwt.claim.sub` dentro de la transacción (el mismo truco que ya usa el aviso diario de presupuesto).
- Igual que el aviso diario de presupuesto: lo que cruza el último día del mes después de las 22:00 se evalúa el día 1 contra el mes nuevo y no se avisa.
- Los viajes de grupo en dólares no se pueden seguir todavía (la app tampoco convierte ese total).
- Si se borra el límite de una categoría, el encargo se cierra; volver a crear el límite no lo reabre (hay que pedirlo de nuevo).
- Un aviso se marca como enviado antes de mandarlo (así dos corridas nunca avisan dos veces). Si el push falla, ese aviso no se reintenta.
- La negrita del ejemplo de referencia **no** se usa: el chat de la app muestra texto plano y el servidor quita los asteriscos (`stripMarkdown`). Para usar negrita habría que renderizarla en `AssistantConversation` y convertirla a `*texto*` en WhatsApp.
- No hay pantalla para ver o borrar encargos en la app; por ahora se gestionan desde el chat («¿qué me estás siguiendo?», «dejá de seguir Brasil»).
