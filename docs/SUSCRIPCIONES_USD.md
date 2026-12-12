# Suscripciones en dólares

Una suscripción puede cargarse en **pesos** (como siempre) o en **dólares**. Una suscripción en dólares guarda su precio real en US$ y cada cobro lo convierte a pesos al **dólar tarjeta del día**. Así se puede ver si el servicio subió de verdad (en US$) y no confundirlo con el movimiento del dólar.

Migración: `supabase/migrations/20270105000000_usd_subscriptions.sql` (NO aplicada en producción). Test pgTAP: `supabase/tests/usd_subscriptions.test.sql` (no ejecutado todavía).

## Flujo

1. **Cotización diaria.** Un cron (`moni-dollar-rate-refresh`, 08:30, 10:30 y 12:30 hora Argentina) llama a la Edge Function `refresh-dollar-card-rate`. La función consulta `dolarapi.com/v1/dolares/tarjeta` (campo `venta`), valida la respuesta (moneda USD, casa tarjeta, entre 1 y 100.000, fecha ISO) y guarda **una cotización por día** en `public.fx_rates_daily` (`USD_ARS_CARD`). Si el día ya tiene cotización no vuelve a consultar: las corridas siguientes son solo reintentos. La primera cotización del día no se pisa.
2. **Alta / edición.** `create_subscription` y `update_subscription` reciben dos parámetros nuevos con valor por defecto (`p_currency`, `p_usd_amount`); los clientes viejos siguen funcionando (sin moneda = pesos al crear, "mantener la moneda" al editar). Con USD el servidor calcula `amount = round(usd × última cotización conocida, 2)`. Si todavía no hay ninguna cotización guardada usa la estimación en pesos que manda la app (`p_amount`); sin ninguna de las dos devuelve el error `fx_unavailable`. Cambiar la moneda o el monto en dólares vale solo para los cobros futuros.
3. **Cobro.** `process_subscriptions_core` busca la cotización de la fecha del cobro (`due_on`). Si no hay, usa la más reciente anterior y marca el cobro `fx_estimated = true` (la app muestra "≈"). El gasto se registra en pesos (`round(usd × cotización, 2)`) con `original_amount` / `original_currency` / `fx_rate` (mismo formato que los movimientos en dólares) y el cobro guarda además `fx_rate_day`. `subscriptions.amount` queda siempre como el equivalente en pesos del último cobro, para que estimados, avisos e insights sigan funcionando.
4. **Sin cotización.** Si no hay ninguna cotización anterior, el cobro queda `failed` con motivo `fx_unavailable` y la serie **no avanza**: la próxima corrida lo reintenta (mismo cobro, `unique (subscription_id, due_on)`). El resto de las suscripciones no se ve afectado.
5. **Cobro del día, a la mañana.** El job de suscripciones corre cada hora (00:05 en adelante) y la cotización llega a las 08:30. Para no usar la de ayer en todos los cobros, un cobro de **hoy** sin cotización de hoy espera hasta que llegue o hasta las 12:00 hora Argentina; recién ahí cae en la cotización anterior (estimado "≈").
6. **Aumentos.** `detectSubscriptionIncreases` (Edge Functions de insights y push) y `subscriptionInsights` (app) comparan los **dólares** de dos cobros consecutivos cuando ambos son en dólares; un aumento solo en pesos por el dólar no cuenta. Si cambió la moneda entre dos cobros no se comparan.
7. **Aviso push.** El texto del cobro registrado dice `US$ 20 (≈ $27.000)`.

## Decisiones y límites

- **dolarapi publica la cotización sin impuestos.** El banco suele cobrar más (percepciones). La app lo dice: "Sin impuestos: ajustalo a lo que te cobra tu banco". El cobro registrado puede diferir del real; "Anular cobro" y la edición de movimientos siguen disponibles.
- La cotización de un día no se modifica una vez guardada (auditable). `job_upsert_dollar_card_rate` solo acepta hoy, ayer o mañana (hora Argentina).
- El **recordatorio del día anterior** sigue mostrando el equivalente en pesos del último cobro (estimado), no los dólares.
- La app consulta la cotización de hoy directo a dolarapi (solo para mostrar "Equivale a ≈ $X"); el cobro real usa siempre la cotización guardada en el servidor.
- Las metas, estimados mensuales/anuales y el panel suman el equivalente en pesos actual (`amount`).

## Configuración manual (requiere autorización)

Nada de esto está hecho. En este orden y con respaldo previo, solo con autorización explícita:

1. Aplicar la migración `20270105000000_usd_subscriptions.sql`.
2. Definir los secretos de la Edge Function (Supabase > Edge Functions > Secrets): `DOLLAR_RATE_CRON_SECRET` (el cron) y, si querés correrla a mano con curl, `DOLLAR_RATE_ADMIN_SECRET`.
3. Guardar el mismo valor del cron en la base: `private.app_secrets` con nombre `dollar_rate_cron_secret` (junto al `supabase_url` que ya usan los otros crons; mismo manejo que `price_refresh_cron_secret`).
4. Desplegar la función: `supabase functions deploy refresh-dollar-card-rate` (`verify_jwt = false` ya está en `supabase/config.toml`).
5. Probar a mano (con el secreto de admin):
   `curl -X POST "$SUPABASE_URL/functions/v1/refresh-dollar-card-rate" -H "x-moni-dollar-rate-secret: $DOLLAR_RATE_ADMIN_SECRET" -H "Content-Type: application/json" -d '{"job":"refresh_dollar_rate"}'`
   y verificar `select * from public.fx_rates_daily order by day desc limit 3;`.
6. El cron se crea en la migración si `pg_cron` está habilitado (`select jobname, schedule from cron.job where jobname = 'moni-dollar-rate-refresh';`). Llave de apagado: `update public.admin_settings set enabled = false where key = 'dollar_rate_refresh_enabled';`.
7. Recién después, publicar la app (la app nueva manda `p_currency` / `p_usd_amount`; con la base sin migrar, esos parámetros no existen y el alta falla). Orden: migración, secretos, función, prueba manual, app.

Opcional: cargar a mano la cotización de hoy antes de la primera corrida del cron (`select public.job_upsert_dollar_card_rate(null, 1350, 'manual');`, solo con service role).

## Rollback

Ver el encabezado de la migración. Solo es válido mientras no exista ninguna suscripción en dólares.
