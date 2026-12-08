# Seguimiento de mejoras

Lista pedida el 02/12/2026. Estados: **Aplicado** (hecho, verificado y publicado), **Listo** (hecho y verificado, sin publicar), **En curso**, **Pendiente**, **Respondida** (era una pregunta, ya tiene respuesta).

Regla de trabajo: una tanda por vez; todo valor mostrado debe estar fundamentado en datos registrados; las cuentas las hace el código, no el modelo.

| # | Pedido | Tanda | Estado | Notas |
|---|--------|-------|--------|-------|
| 1 | Poder editar todos los datos, incluido el nombre de los gastos | 2 | Aplicado | El campo "Nota" pasa a llamarse "Nombre". Los gastos pagados desde ahorro y las compras en cuotas ahora se pueden renombrar. Los gastos de grupo ya se podían editar por completo (anulan el viejo y crean uno nuevo). |
| 2 | Filtro por categoría que también cambie "Gastos Dic vs Nov" | 2 | Aplicado | La comparación y los totales del calendario ahora respetan la categoría elegida, en los dos meses. |
| 3 | Tarjetas: los montos deben ser reales y estar fundamentados | 1 | Aplicado | Diagnosticado: cada monto se rastrea hasta movimientos registrados (3 importados de Mercado Pago y 5 cargados a mano). El desvío es que el saldo inicial vale $0 y el resultado se muestra como si fuera el saldo real. Aplicado: las tarjetas sin día de cierre ya no muestran falsos resúmenes y el techo del 20% se presenta como referencia. Los saldos de Medios de pago ahora dicen "Según tus movimientos", avisan cuando quedan en negativo y ofrecen "Ajustar al saldo real". |
| 4 | Poder definir una tarjeta predeterminada | 2 | Aplicado | Se guarda en el perfil y sincroniza entre dispositivos. Se marca desde el detalle de la cuenta y la lista muestra "Predeterminada". Lo usan el formulario manual, los borradores de voz, tickets y asistente, y la importación de Excel. También lo usan los formularios de gastos fijos, suscripciones, pago de deudas, comprobantes y conversión de grupo, metas de ahorro y fondos de viaje, solo si ese formulario ofrece la cuenta. |
| 5 | Íconos de bancos reales | 2 | Aplicado (parcial) | 14 de 17 con logo. Nuevos: Ualá, Cuenta DNI, Brubank, Lemon, Naranja X, BBVA, ICBC, Galicia y Santander, de los sitios oficiales y con la fuente anotada. Sin logo: Banco Nación (sus términos lo prohíben), Macro y Banco Provincia (no se pudo obtener un archivo). El logo de Santander se mantiene por decisión del dueño (ver ATTRIBUTION.md). |
| 6 | Saldo real de la cuenta de Mercado Pago | 5 | Respondida | La documentación no muestra un saldo en tiempo real; solo un reporte asíncrono que puede no coincidir. |
| 7 | Para qué sirven "Mis reservas" y cómo categorizar un gasto de viaje | 5 | Respondida | Ver abajo. Falta el selector de viaje al crear un gasto. |
| 8 | Puntaje de salud financiera ampliado, que varíe con las acciones y avise por push | 3 | Aplicado (parcial) | Publicado el 02/12: factor 'Colchón de ahorro' (meses de gastos cubiertos por lo registrado en Ahorros y Metas, solo pesos; meta 3 meses; solo el mes actual). El push por cambio de puntaje quedó fuera: el puntaje se calcula solo en el cliente y duplicarlo en el servidor arriesga avisos falsos. Lo cubren los avisos de presupuesto y de cuotas. |
| 9 | La "tasa de ahorro" aparece sin tener ahorro cargado | 1 | Aplicado | Ahora se llama "Margen del mes" y hay una línea aparte con el ahorro registrado. No cambió la cuenta del puntaje. |
| 10 | Cómo pasar saldo de un ingreso a ahorro | 5 | Respondida | Ver abajo. Falta un acceso directo. |
| 11 | "Mis logros": las cards no tienen sentido | 1 | Aplicado | Reconstruido: 9 logros calculados con datos registrados (primer gasto, racha de 7 días, mes con margen, presupuestos al día, primer ahorro, hábito de ahorro, colchón de 1 y 3 meses, meta cumplida). Cada uno muestra la regla exacta y el avance real. Las insignias viejas de la base ya no se muestran. |
| 12 | Globos del agente según el tema, y respuestas con cards | 4 | Aplicado | Globos contextuales (solo aparecen si hay un dato real detrás) y cards de presupuestos, cuotas y metas armadas con datos calculados por el código. Requiere la función insights-chat desplegada. |
| 13 | Emojis propios del teléfono y más colores en categorías | 5 | Aplicado | Cualquier emoji del teclado como ícono de categoría y 29 colores más un selector propio. |
| 14 | Push al llegar al umbral de una categoría, y otros avisos útiles | 3 | Aplicado | Push al 80% y al superar el presupuesto de una categoría, una vez por mes y por umbral (migración 20261227, cron 09:05 Argentina). Respeta "ocultar detalles" y el aviso de presupuestos. |
| 15 | Achicar la card "todavía no tenés metas" | 6 | Aplicado | |
| 16 | Más espacio entre el nombre, el saldo y la carga de gastos en el inicio | 6 | Aplicado | |
| 17 | Que el agente lea facturas en PDF y cargue el gasto | 4 | Aplicado | Solo Plus: el servidor exige el plan por la cuota de IA. Tope de 5 MB y 10 páginas. Requiere parse-receipt desplegada. |

## Detalle de lo respondido

**Mis reservas (viajes).** Es una lista opcional de reservas de un viaje (vuelos, alojamiento, otros) con total, pagado y pendiente. Un gasto se vincula a una reserva y el pendiente se calcula solo. Desde adentro de un viaje, "Agregar gasto" ya lo categoriza como "Viajes". Desde el formulario normal de gasto nuevo no hay selector de viaje: solo aparece al editar.

**Pasar saldo de un ingreso a ahorro.** Hoy hay dos libros separados, Ahorros y Metas, y ninguno crea un movimiento ni cambia el saldo de la cuenta: solo reservan plata. Camino actual: Más → Ahorros y metas → Aportar. No hay acceso desde el ingreso ni desde el inicio.

## Cambios aplicados (publicados el 02/12)

- **02/12 — Tarjetas sin día de cierre (parte del #3).** Un día de compra ya no se muestra como "Resumen" ni como "Próximo resumen": aparece "Consumos sin resumen" y se pide cargar el día de cierre. Las cifras de deuda no cambiaron.
- **02/12 — Techo del 20% (parte del #3).** Se muestra como "Referencia: 20% de tus ingresos estimados", con una aclaración de que no es un dato ni un límite.
- **02/12 — Saldos de Medios de pago (parte del #3).** Efectivo, banco y billetera muestran "Según tus movimientos". Si el saldo es negativo aparece "Revisá este saldo" y, en el detalle, un aviso con el botón "Ajustar al saldo real" (el ajuste existente). La billetera de Mercado Pago aclara que no es el saldo de la cuenta de Mercado Pago. Ajustar un saldo no modifica los ingresos ni los gastos del mes. Limitación: la billetera de Mercado Pago se reconoce por su nombre, porque el cliente no recibe el id de la cuenta vinculada.
- **02/12 — Margen del mes (#9).** "Tasa de ahorro" pasa a "Margen del mes" en puntaje, palancas, sugerencia y proyección. Nueva sección "Tus ahorros" con el ahorro registrado del mes, calculado solo con lo cargado en Ahorros y en Metas (neto de retiros, solo pesos).

Un cambio pasa a **Aplicado** cuando está publicado.

## Tanda 2 y cuotas confirmables (publicadas el 02/12)

- **02/12 — Comparación por categoría (#2).** Ver la fila 2.
- **02/12 — Nombres editables (#1).** Campo "Nombre", renombrar gastos pagados desde ahorro y compras en cuotas (migración `20261224000000_rename_installment_plan`).
- **02/12 — Logos de bancos (#5).** Ver la fila 5 y `src/assets/brands/ATTRIBUTION.md`.
- **02/12 — Medio de pago predeterminado (#4).** Migración `20261225000000_default_account`; ver la fila 4.

- **02/12 — Siete formularios con medio predeterminado.** Gastos fijos, suscripciones, pago de deudas, comprobantes y conversión de grupo, metas de ahorro y fondos de viaje.
- **02/12 — Cuotas futuras confirmables (pedido aparte).** Las cuotas posteriores a la actual quedan "programadas" y no cuentan como deuda ni como gasto hasta que se confirman, desde su fecha de cierre y pudiendo corregir el monto. Siguen restando del "Disponible" de la tarjeta y se muestran como "por confirmar". Una cuota se aplica el día que se confirma. Migración `20261226000000_installment_confirmation`.

## Tandas 3 a 6 (publicadas el 02/12)

- **Aviso push de "cuota lista para confirmar"**: un resumen por día, repite si cambió la cantidad o el total o pasaron 3 días.
- **Entorno de tests**: `npx vitest run` funciona sin variables de entorno y la suite completa pasa.
- Pendiente: push por cambio de puntaje (#8), card del colchón y globo de cierre de cobro en el asistente, y rotar los secretos expuestos.

## Ajustes pedidos el 03/12 (publicados el 03/12)

- **Billeteras sin saldo**: las cuentas de tipo billetera no muestran saldo ni "Según tus movimientos"; solo lo reservado para metas. Efectivo y banco no cambian.
- **Insignia del usuario**: la corona pasa a una etiqueta "Plus"; la campanita de notificaciones queda en la esquina superior derecha.
- **Editar un gasto**: ya no aparece "Te falta saldo"; editar solo guarda o cancela. Las verificaciones de fondos corren solo al crear.
- **Grupos compartidos**: se puede quitar a una persona mientras se crea el grupo; todos los grupos dividen por partes iguales, porcentaje o monto, con validación en vivo y partes editables.
- **Gasto compartido y egresos**: "Pagado desde" viene con la cuenta predeterminada, se muestra cuánto hay registrado y se avisa (sin bloquear) si el gasto lo supera. La comparación mensual y el calendario de Actividad incluyen la parte del gasto grupal. Limitación: con filtro de categoría o en Ingresos siguen mostrando solo movimientos personales.
- **Ahorro como egreso (decisión del dueño, 03/12)**: la plata que se aparta de una cuenta es un egreso. Un depósito en Ahorros o Metas baja el saldo de la cuenta y suma a los egresos como "Ahorro"; un retiro vuelve a la cuenta sin contar como ingreso. Los depósitos en pesos exigen elegir cuenta; lo que ya se tenía se carga como "Lo que ya tenía" (ni egreso ni ingreso). El "Margen del mes" y el colchón excluyen el ahorro. Las reservas anteriores quedan como estaban. Consecuencia aceptada: gastar desde el ahorro (viajes, gastos compartidos) cuenta como egreso otra vez. Migración `20261228000000_savings_as_expense`, con dos revisiones independientes.
- **Aviso push de gastos de Mercado Pago**: un solo aviso por lote al importar gastos nuevos (últimas 36 horas), solo de 8 a 23 hs, máximo uno cada 10 minutos, sin avisar al importar historial ni transferencias a personas. Los gastos que caen fuera de horario o del límite quedan pendientes para el próximo aviso. Interruptor en preferencias. El aviso anterior nunca llegaba (tipo de push inválido) y además había pisado la cuarentena de pagos defectuosos: migración `20261229000000_mp_import_push_v2`, que restaura la cuarentena (`mp_import_poison` pasa de 10 a 17 de 17).
- **Viajes en movimientos (05/12)**: el resumen y el detalle de un gasto ofrecen "Agregar a un viaje" solo si hay viajes próximos o en curso (no archivados ni terminados) y el gasto es personal, ya cargado y sin viaje, grupo ni cuotas; no cambia el monto ni la cuenta, solo el viaje. En Actividad, el filtro suma un chip por cada viaje que tenga gastos vinculados, además del chip de categoría "Viajes".
- **Versionado común (06/12)**: la versión sale de `package.json` (0.6.0) más el commit del despliegue, se publica en `/version.json` (sin caché, fuera del service worker) y Ajustes tiene "Buscar actualización", que compara y aplica la versión nueva. Android deriva `versionName` y `versionCode` de `package.json` desde Gradle (reemplaza el script `sync-android-version.mjs`). Cada publicación se etiqueta `vX.Y.Z`. Sin verificar: el build de Android (no se pudo correr Gradle).
- **Ícono de Mercado Pago en gastos importados (06/12)**: los gastos que entraron por la importación de Mercado Pago muestran el logo de Mercado Pago en lugar del ícono de la categoría, en Inicio, Actividad, el resumen y el detalle. La categoría se sigue asignando sola y se ve en el texto; el logo se mantiene aunque se edite o se recategorice. El origen se lee de la tabla de pagos importados (sin migración); se actualiza al minuto. Si el volumen crece, el paso siguiente es una columna de origen en los movimientos.
- **Diagnóstico de pagos descartados de Mercado Pago (06/12)**: la importación registra, solo con datos técnicos (tipo de operación, estado, motivo, monto, fecha; sin comercios ni nombres), los pagos que descarta, para entender por qué algunas transferencias no se importan. Tabla privada `mp_dropped_payments` con borrado a los 30 días e interruptor `mp_dropped_diagnostic_enabled` (migración `20261230000000`). Es temporal: se retira cuando se resuelva el caso.
- **Decoración navideña (08/12)**: del 1 de diciembre al 6 de enero (hora de Argentina) se ve una guirnalda propia en la tarjeta del saldo del inicio y en la bienvenida, "¡Felices fiestas!" en el saludo, gorro navideño en el gato y en el asistente, y mensajes festivos que alternan con los habituales (sin números ni datos inventados). Fuera de esa fecha todo vuelve solo a como estaba. Arte original en SVG, sin copiar el de ningún banco.
- **Logos de apps conocidas (08/12)**: los gastos e ingresos de Uber, Rappi, Netflix, Spotify, Disney+, HBO Max, Prime Video, YouTube, PlayStation, Xbox, Apple, Google, Steam, Shell, Starbucks, McDonald's, Burger King, Airbnb y Booking muestran el logo de la app; si además vinieron de Mercado Pago, llevan una marquita de MP. Logos de Simple Icons (CC0). Sin logo por no estar disponible con licencia libre: Cabify, DiDi, PedidosYa, Mercado Libre, YPF, Axion, Despegar, Aerolíneas Argentinas y Flybondi.
- **Transferencias de Mercado Pago pagadas con el banco (08/12)**: las cargas de saldo por DEBIN (`operation_fund`) se importan solas como gasto "Transferencia enviada". Se descarta una carga que paga un gasto de Mercado Pago del mismo monto en los 15 minutos siguientes (cada pago descarta una sola carga) y esa decisión queda guardada para no reevaluarla (migración `20261231000000`, resultado `skipped_fund`). Si el banco revierte la carga, el gasto se anula. Límite conocido: si Mercado Pago tarda más de 15 minutos en mostrar un pago, esa carga puede contarse dos veces.
- **Logos oficiales de comercios (08/12)**: decisión del dueño de usar el logo del sitio oficial cuando no está en Simple Icons. Sumados: Cabify, DiDi, PedidosYa, Mercado Libre y Aerolíneas Argentinas (fuentes en ATTRIBUTION.md). No adoptados: YPF y Axion (sus términos prohíben usar el logo), Despegar y Flybondi (bloquean el acceso automático). La etiqueta Plus sobre el avatar se achicó para no superar el ancho del círculo.
- **Ahorros y metas (tope previo)**: el formulario muestra "Tenés registrado $X · libre para ahorrar $Y" y no deja ahorrar más de lo libre, incluso sin cuenta elegida. Decisión: el ahorro no se registra como egreso (no cambia el "Margen del mes"); se limita contra el dinero libre. Pendiente: el mismo tope en la base de datos (hoy lo exigen solo los clientes actualizados) y `ContributeSheet`, que usa datos de ejemplo.
