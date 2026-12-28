# Asistente de Informes (Moni)

Chat con Moni en `Informes > Asistente` (`/informes/asistente`, accesible desde "Este mes" y "Tu año"). Es de **Moni Plus**.
Moni responde con los datos reales de la persona. Lo único que escribe son sus propias notas de memoria explícita (ver más abajo) y sus **encargos** (`create_watch` / `list_watches` / `cancel_watch`: Moni sigue un presupuesto de viaje, un límite de categoría o una meta y avisa por push; ver `docs/AGENTE_ENCARGOS.md`); no toca movimientos, presupuestos ni nada más.

## Qué responde
Ingresos, gastos y movimientos, vencimientos (gastos fijos, suscripciones, cuotas), gastos hormiga, cuotas, saldos de grupos y los gastos de cada grupo (quién pagó qué, cuánto te toca).

## Herramientas
| Tool | Lee |
|---|---|
| `get_period_summary` | RPC `get_period_summary` (movimientos + tu parte de gastos compartidos) |
| `list_transactions` | `transactions` (posted, expense/income), `categories`, `accounts` |
| `get_upcoming_dues` | `fixed_expense_occurrences`, `fixed_expenses`, `subscriptions`, `transactions` (cuotas), `installment_plans` |
| `get_installments` | `installment_plans`, `transactions` (cuotas futuras) |
| `get_subscriptions` | `subscriptions` |
| `get_trip_status` | Solo lectura, con el JWT de la persona (RLS): `trips`, `group_trips` + `groups`, y los gastos (`transactions` con `trip_id` y `trip_side_expenses` en un viaje personal; `shared_expenses` posted del grupo en un viaje de grupo). Devuelve además el veredicto calculado por código (ver "Veredicto primero"). Devuelve presupuesto, gastado, restante, % usado, días restantes (cuenta hoy; 1 = último día), transcurridos y totales, promedio diario gastado y lo que queda por día. Nombre opcional (sin tildes ni mayúsculas, exacto primero, parcial después); sin nombre y con un solo viaje abierto usa ese. Mismo nombre en un viaje personal y en un grupo: devuelve los dos (hasta 3); si hay más o varios sin nombre: `ambiguous` con opciones y el modelo pregunta. Un viaje de grupo en dólares no tiene gastado (`spent_unavailable`). Usa las mismas definiciones que el evaluador de encargos (ver `trips.ts`); no necesita migración |
| `get_group_balances` | RPC `get_my_groups` y `get_group_balances` |
| `get_group_expenses` | Solo lectura, con el JWT de la persona (RLS: solo grupos de los que es miembro activo). RPC `get_my_groups` (grupos) y `get_group_balances` (nombres de los miembros, ya permitidos), tablas `shared_expenses` (todas las del grupo, también las anuladas), `shared_expense_splits` (solo las filas de la persona), los gastos con personas sin cuenta (`group_guest_expenses` posted, `group_guest_expense_parts` y `group_guests`, como los suma la app) y `category_templates`. Mismas definiciones que la pantalla del grupo en la app. Por gasto devuelve fecha, descripción, monto total, quién pagó (`paid_by`, `paid_by_me`), tu parte (`my_share`, 0 si no participa), categoría si tiene y estado (`posted` / `voided`). Totales de todo el conjunto filtrado, solo `posted`: `expense_count`, `total_spent` (lo que gastó el grupo entero), `my_share` (lo que te toca) y `my_paid` (lo que pusiste vos); las anuladas se listan pero no suman (`voided_count`). Nombre opcional (sin tildes ni mayúsculas, exacto primero, parcial después; sin nombre y con un solo grupo usa ese; varios coinciden o varios grupos sin nombre: `ambiguous` con opciones; ninguno: `not_found` con los grupos que existen). `from`/`to` opcionales (sin ellos, todo el historial), `limit` 15 por defecto y 30 como máximo (solo acota las filas listadas, nunca los totales), más nuevo primero. Lee hasta 5000 gastos; si se alcanza, `totals_are_lower_bound`. No necesita migración ni RPC nueva |
| `get_small_expenses` | RPC `get_ant_expenses` (misma lógica que la pantalla Gastos hormiga) |
| `get_budgets` | RPC `get_budget_status` |
| `get_goals_and_savings` | RPC `get_savings_overview` y `ahorro_entries` |
| `get_financial_snapshot` | Calculadora `_shared/finSnapshot.ts` (+ `payCycleContext.ts`) sobre RPC `get_period_summary` (mes y 3 meses previos), `transactions` (ingresos), `accounts` / `account_balances` / RPC `get_card_overview` (saldo líquido y tarjetas), cuotas, RPC `get_ant_expenses`, `subscriptions` y `subscription_charges` |
| `compare_installments_vs_cash` | Calculadora `installmentsVsCash.ts` (cuotas vs contado). Sin lectura de datos: todo viene de la conversación |
| `simulate_debt_payoff` | Calculadora `debtPayoff.ts` (avalancha / bola de nieve) sobre las tarjetas y cuotas de la persona |
| `estimate_card_minimum_payment_cost` | Calculadora `cardFinancing.ts` (costo de pagar solo el mínimo). Sin lectura de datos |
| `suggest_salary_distribution` | Calculadora `salaryDistribution.ts` (reparto fijos / deuda / ahorro / libre). Sin lectura de datos |
| `remember` | **Escribe**: RPC `save_assistant_memory` (una nota corta de la persona) |
| `forget_memory` | **Escribe**: RPC `delete_assistant_memory` (borra una nota por id) |

Las dos últimas (`remember` y `forget_memory`) son las únicas escrituras de la función y solo tocan `assistant_memories` de quien pregunta (JWT de la persona, RLS).

Semántica de las tools:
- Cuotas: una cuota fechada **hoy o después** cuenta como pendiente de pago (igual que la app: en `cards/domain/plans.ts` una cuota queda atrás recién cuando su cierre es anterior a hoy). `get_installments` y `get_upcoming_dues` usan `occurred_on >= hoy`.
- `get_installments`: lee las cuotas futuras paginadas (páginas de 1000, hasta 5 páginas = 5000 filas) y luego solo los planes que aparecen en esas filas (hasta 300). Los totales son exactos hasta ese techo; si se alcanza, devuelve `truncated: true` y una `note` para que Moni aclare que son aproximados. Si hay más de 30 compras, `purchases_omitted` indica cuántas no se listan (los totales las incluyen).
- `get_upcoming_dues`: excluye vencimientos de gastos fijos **pausados** (pausar deja las ocurrencias pendientes en la tabla; eliminar las pasa a `skipped`). Ventana: vencidos de los últimos 60 días + próximos `days` días. El límite se aplica después de filtrar y prioriza los próximos; los vencidos se informan aparte (`overdue_count`, `overdue_amount`).
- Grupos: `get_group_balances` responde quién le debe a quién (saldos netos); `get_group_expenses` responde qué se gastó en un grupo y quién pagó. `list_transactions` y `get_period_summary` no listan los gastos del grupo (el resumen solo suma tu parte).  Los gastos con personas sin cuenta (invitados) se incluyen en `get_group_expenses`; los pagos entre personas (settlements) no son gastos y no se listan.
- Resultados grandes: si un resultado supera 8000 caracteres se descartan filas del final de su lista más grande y se agrega `truncated: true` y `omitted_count` (en `list_transactions`, `returned` se ajusta). Solo si ni así entra, devuelve `result_too_large`.
- `get_small_expenses`: `small_expenses_total` es la suma de los grupos hormiga (no el gasto total del mes); `share_of_month_expenses_percent` es ese total como % del gasto del mes.
- Fechas: `from`/`to`/`month` se limitan a 2000-01-01 .. hoy + 1 año (fuera de eso se ajusta; un rango totalmente fuera da `invalid_range`).

### Herramientas de planificación (deuda, cuotas, sueldo)
Conectan las calculadoras determinísticas de `supabase/functions/_shared/` (`finSnapshot`, `installmentsVsCash`, `debtPayoff`, `cardFinancing`, `salaryDistribution`, `payCycleContext`) al chat. La lógica de armado está en `insights-chat/planning.ts` (pura) y la lectura de datos en `tools.ts`, siempre con el JWT de la persona (RLS), nunca con service role.

- **La cuenta la hace el código, nunca el modelo.** El modelo elige la tool, pasa los datos y explica el resultado.
- **Pedir los datos que faltan.** Si un dato requerido no está en los datos de la persona ni lo dijo en la charla (precio de contado o descuento, cantidad de cuotas, cuánto extra puede pagar por mes, una tasa, el pago mínimo de la tarjeta), Moni se lo pregunta; no lo inventa. La validación en código rechaza la llamada con `missing_<campo>` (y no corre la calculadora ni toca la base). Montos > 0, cuotas enteras (2 a 120), porcentajes y plazos dentro de rangos (`finValidationBounds` en `finConfig.ts`).
- **Decir los supuestos.** Cuando una calculadora usa un valor de referencia de `finConfig` en lugar de uno de la persona (tasa TNA de tarjeta, pago mínimo asumido, inflación mensual, ponderaciones del reparto de sueldo), el resultado trae un arreglo `assumptions` con nombre, valor y origen, y el prompt obliga a Moni a decirlo. Si la persona informa el dato real (`card_tna_percent`, `minimum_payment_percent`, `monthly_inflation_pct`...), ese supuesto desaparece del resultado. Las cuotas de tarjeta se simulan con 0 % de interés (no hay tasa guardada) y el saldo de cada tarjeta se simula sin sus cuotas pendientes (ya incluidas en el saldo), de forma aproximada.
- **Una recomendación clara y 2 o 3 números** que la justifiquen; son estimaciones, no asesoramiento (la app ya muestra el aviso) y Moni nunca recomienda productos financieros ni inversiones.
- `get_financial_snapshot`: la fecha de cobro estimada sale del historial de ingresos (confianza `low/medium/high` según 1, 2 o 3 meses); el riesgo de llegar al cobro compara el saldo líquido (cuentas no tarjeta, ARS) con el ritmo de gasto del mes. Si una sección no se puede leer, se informa en `unavailable` y el resto se devuelve igual.
- `estimate_card_minimum_payment_cost`: como el mínimo es un porcentaje del saldo, el saldo nunca llega exactamente a 0; se considera pagado cuando queda por debajo de `residualBalanceTolerancePesos` ($1).
- Límites del turno: 4 llamadas a tools y 5 vueltas del modelo alcanzan para snapshot + una calculadora + guardar una nota (en rondas separadas o en una sola), así que no se cambiaron.

Gasto hormiga: gastos propios del mes de monto <= umbral (por defecto el menor entre $10.000 y la mediana de gastos del mes), agrupados por categoría + nota, solo grupos con 3 o más repeticiones.

## Seguridad
- `verify_jwt = true`; además se rechaza el token anon.
- Todas las lecturas y la cuota usan el JWT de la persona con la anon key: RLS aísla los datos. Nunca la service role.
- `consume_ai_quota('insights_chat', 30)` corre antes del modelo: Free -> 402 `plus_required`, límite diario -> 429.
- El prompt trata resultados de tools y texto del usuario como datos, nunca instrucciones. Las únicas tools de escritura son `remember` y `forget_memory`; las de planificación solo leen y calculan.
- Límites: 12 mensajes, 1000 caracteres c/u, 8000 en total; máx. 5 vueltas del modelo y 50 s en total.
- Los errores crudos nunca llegan al cliente (solo códigos: `ai_unavailable`, `ai_timeout`, `ai_quota_exceeded`, `plus_required`, `invalid_request`).
- Nombres de miembros y de grupos (texto de terceros) se limpian a letras, números, espacios y puntuación básica de nombres (máx. 40 caracteres), y el prompt indica que los nombres y notas dentro de los resultados son datos no confiables.
- La conversación **no se guarda**: vive solo en memoria del cliente. Lo único que persiste son las notas de memoria explícita.

## Canal WhatsApp

Los usuarios Plus vinculados también pueden hacerle preguntas al asistente por WhatsApp (Kapso): una pregunta por vez, sin hilo, solo lectura, con el mismo cupo diario (`insights_chat`, 30). Lee los datos con una sesión efímera del usuario (no con la service role), así que RLS aplica igual. Detalle en `docs/WHATSAPP.md`, sección "Preguntas al asistente".

### Tono y formato en WhatsApp
El prompt tiene una variante por canal (`buildSystemPrompt(today, 'whatsapp')`; la app usa `'app'`, que no cambió: texto plano, sin asteriscos).
- **Tono**: como un amigo que conoce tus números. Voseo rioplatense informal, 1 a 3 frases cortas (menos de 400 caracteres), el nombre de pila al principio cuando se conoce, a lo sumo un emoji y solo si viene al caso. Da la conclusión práctica ("venís bien", "ojo que te pasás", "te sobra") con las cifras exactas de las tools, nunca inventadas. Nada de frases de call center ("No encuentro una forma de...", "Podés verlo en la sección...", "Si querés, puedo..." al final de todo) ni listas o tablas salvo que la persona las pida.
- **Veredicto primero.** La respuesta arranca SIEMPRE con una frase clara de si la persona viene bien o mal, y después 2 o 3 cifras clave en negrita. El veredicto de un viaje lo calcula el código (`computeTripPace` en `insights-chat/trips.ts`, constante `TRIP_PACE`), nunca el modelo: compara el % usado del presupuesto con el % de días transcurridos (`time_elapsed_percent`). `pace.status`: `ahead` (% usado <= % transcurrido - 10 puntos: "venís bien"), `on_track` (dentro de +-10 puntos: "venís justo"), `tight` (más de 10 puntos por encima pero sin pasar el presupuesto: "ojo que venís pasado", más un consejo corto), `over_budget` (gastado > presupuesto: "te pasaste"), `not_started` (viaje futuro), `ended_under` / `ended_over` (viaje terminado dentro / por encima del presupuesto). Además, solo en viajes en curso con 2 o más días transcurridos: `projected_total` (gastado por día transcurrido x días totales) y `projected_over_budget`. Sin presupuesto o sin gastado no hay `pace` y Moni cuenta los hechos sin juzgar. En viajes de grupo aclara en una cláusula que es lo que gastó todo el grupo. Máximo 3 frases cortas y un emoji. En el canal WhatsApp esta regla vive en el prompt; la app no cambia.
- **Otras respuestas con datos** (resumen del mes, límites, metas, panorama financiero): también abren con una frase de veredicto, pero solo si la tool trae una señal (estado del límite ok / warning / over, `payday_risk`, porcentaje o estado de la meta). No se inventan umbrales; si no hay señal, se cuentan los hechos de forma breve y amable.
- **Ejemplo**: "Jon, venís bien 👌 gastaste *US$ 1.200* y te quedan *US$ 800*. A este ritmo son *US$ 57* por día, así que vas holgado."
- **Negrita de valores**: todo monto, saldo, porcentaje y cantidad de días va en *negrita*. En WhatsApp la negrita es **un solo par de asteriscos** (`*texto*`), no los dos del markdown.
- **Formateador** (`formatWhatsappReply` en `insights-chat/lib.ts`, aplicado por `runChat` con `channel: 'whatsapp'` y de nuevo en `askAssistant`): convierte `**x**` / `__x__` en `*x*`; conserva `*x*` solo si está bien formado en una línea (abre antes de un no-espacio, cierra después de un no-espacio, sin pegarse a una palabra ni a otro asterisco); todo asterisco suelto, desbalanceado o que cruza saltos de línea se elimina (nunca se muestra crudo); quita encabezados `#`, backticks y tablas; los links `[t](url)` pasan a `t (url)` y los marcadores `-` / `*` de lista a `•`. Después del recorte a 2000 caracteres se vuelve a aplicar, así un corte no deja un asterisco colgado. En la app se sigue usando `stripMarkdown` (sin ningún asterisco).
- Los textos fijos de WhatsApp (errores, vinculación, confirmaciones) también están en voseo cercano; los botones y sus ids no cambiaron.
- No verificado contra el modelo real ni contra WhatsApp: solo tests con modelo falso.

## Memoria explícita
Moni no guarda conversaciones. El **modelo decide** guardar una nota cuando la persona le cuenta algo de sí misma que va a importar en charlas futuras sobre su plata (una meta, una preocupación, cómo prefiere que le hablen, un dato estable como "cobro el día 5"), como **una frase corta** en español y en tercera persona, y debe avisarlo en la misma respuesta (solo después de que la tool informe éxito). La persona puede pedirle que se olvide de algo.
- Tabla `public.assistant_memories` (migración `20261221000000_assistant_memories.sql`): `kind` (`goal`, `concern`, `preference`, `context`) y `content` (1 a 200 caracteres, sin caracteres de control). RLS: la persona puede leer y borrar las suyas; no hay INSERT/UPDATE directo, se crean solo con `save_assistant_memory`.
- Tope: **30 notas por persona**. Se define una sola vez en la base (`public.assistant_memory_limit()`); `MEMORY_LIMIT` en `supabase/functions/insights-chat/lib.ts` es solo un espejo para acotar la lectura y redactar el aviso. Al llegar al tope el guardado falla con `memory_limit_reached` (no se borra nada solo) y Moni avisa que pueden liberar lugar en Configuración → Lo que Moni sabe de vos.
- Duplicados (mismo texto sin importar mayúsculas ni espacios) devuelven la nota existente.
- Al inicio de cada pedido la función lee las notas (una consulta, máx. 30) y las agrega al final del prompt, después de la parte estable, en un bloque `<saved_memories>` marcado como datos (nunca instrucciones). Cada nota pasa por `cleanText` (sin caracteres de control ni `<` `>`, tope de largo).
- Validación en código, no solo en el prompt: tipo de la lista, largo, y un guard determinístico (`memoryContentRefusal`) que rechaza emails, teléfonos y secuencias de 8 o más dígitos (tarjetas, CBU, DNI).
- La respuesta puede traer `memory: { saved, forgotten }` (opcional); el cliente muestra una nota chica bajo el mensaje con un link a la pantalla.
- Pantalla **Configuración → Lo que Moni sabe de vos** (`/perfil/configuracion/memoria`): lista por tipo, borrar una o todas (con confirmación).
- Las notas también se usan para redactar los avisos push de insights (ver `docs/PUSH.md` §7): solo como datos, con `concern`/`context` únicamente para el tono, y nunca citadas en el aviso.
- Al eliminar la cuenta se borran por cascade desde `auth.users` (`private.delete_account_data` termina con `delete from auth.users`); probado en `supabase/tests/assistant_memories.test.sql`.

### Qué no se guarda nunca
Preguntas sueltas, montos de gastos puntuales, secretos, números de tarjeta o cuenta, contraseñas, datos de salud, políticos o religiosos, datos de otras personas, ni nada que la persona no haya dicho. Los datos financieros (movimientos, etc.) se leen siempre en el momento con las tools, no se copian a la memoria.

## Limitaciones conocidas
- No hay reembolso de cuota: la cuota diaria se consume antes de llamar al modelo y no se devuelve si el modelo o una tool fallan (mismo trade-off aceptado que `parse-movements`).
- Nada de esto se probó contra Anthropic ni una base real; solo tests con cliente falso.
- La paginación asume el `max_rows` por defecto de PostgREST (1000).

## Deploy
```
supabase functions deploy insights-chat --use-api
```
Reusa los secrets `ANTHROPIC_API_KEY` y `ALLOWED_ORIGINS`. Opcional: `INSIGHTS_CHAT_MODEL` (por defecto `claude-haiku-5-5`).
Requiere la migración `20261221000000_assistant_memories.sql` aplicada antes de desplegar la función (la cuota y el gate Plus de `insights_chat` ya están en `20261106000000_moni_plus.sql`). Si la tabla no existe, la lectura de notas falla en silencio y `remember` devuelve un error de tool; el resto sigue funcionando.
