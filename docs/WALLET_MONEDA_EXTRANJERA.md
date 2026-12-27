# Apple Pay en moneda extranjera

Los pagos con Apple Pay en el exterior (dólares, euros, libras o reales) ya no se pierden: Moni los carga en pesos al
dólar tarjeta y después te pregunta si los querés pasar a dólares.

## Cómo funciona

1. El atajo manda el pago como siempre. Moni detecta la moneda del monto (`US$`, `USD`, `U$S`, `€`, `EUR`, `£`, `GBP`,
   `R$`, `BRL`). Cualquier otra moneda se sigue rechazando con un mensaje.
2. Lo registra **en pesos** al toque: dólares × dólar tarjeta (venta); euro, libra y real × su valor en dólares
   (cotización de referencia) × dólar tarjeta. La nota guarda el original: «Padaria · R$ 42,50».
3. El iPhone muestra: «Moni registró $16.200 (R$ 42,50 al dólar tarjeta). Podés pasarlo a dólares desde la app.».
4. Llega un push («Pagaste R$ 42,50 en Padaria. Ya lo cargué en pesos ($16.200). ¿Lo pasás a dólares?»; con «ocultar
   detalles» solo dice que hay un gasto nuevo) y en **Inicio** aparece un aviso con dos opciones:
   - **Dejar en pesos**: cierra el aviso. Es lo mismo que pasa si nunca contestás.
   - **Pasar a dólares**: el movimiento queda con «Original US$ …» (para reales, euros y libras, el equivalente en
     dólares) y el dólar tarjeta usado. Los pesos no cambian.
5. Si no hay cotización (o el dólar tarjeta guardado tiene más de 7 días), **no lo registra** y el iPhone avisa que lo
   cargues a mano.
6. Si el atajo manda el mismo pago dos veces, se cuenta una sola: un movimiento y un solo aviso.

## Qué tenés que aplicar (con autorización y respaldo previo)

1. **Migración** `supabase/migrations/20270112000000_wallet_foreign_currency.sql` (después de
   `20270102000000_wallet_ingest.sql`). Crea `wallet_fx_choices`, la función `ingest_wallet_foreign_transaction` y
   `resolve_wallet_fx_choice`; `ingest_wallet_transaction` mantiene su firma y su comportamiento en pesos. Test:
   `supabase/tests/wallet_foreign_currency.test.sql`.
2. **Desplegar la función** `wallet-ingest` (`supabase functions deploy wallet-ingest`). `push-send` no cambió.
3. **App**: el despliegue normal del cliente (aviso en Inicio). Sin la migración aplicada, la app no muestra nada.

No hace falta ningún secreto nuevo: usa los mismos de siempre (VAPID para el push) y las cotizaciones públicas que ya
usa el conversor de WhatsApp, con el respaldo de `fx_rates_daily`.

Orden recomendado: primero la migración y después la función (la función nueva llama a
`ingest_wallet_foreign_transaction`; si se despliega antes, un pago en moneda extranjera responde «Moni no pudo registrar
el pago» y no se carga).
