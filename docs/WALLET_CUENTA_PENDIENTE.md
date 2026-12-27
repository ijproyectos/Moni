# Apple Pay sin cuenta: el pago queda pendiente

Antes, si el nombre de la tarjeta no coincidía con ninguna cuenta y no había una cuenta elegida para Apple Pay (ni una
cuenta principal en el perfil), el pago se **descartaba** y el iPhone decía «Elegí la cuenta para Apple Pay en Moni.».
Caso real: la tarjeta «Cocos» sin una cuenta llamada Cocos perdió un pago.

Ahora el pago se guarda como **pendiente** y decidís vos. Moni nunca crea una cuenta sin preguntarte.

## Cómo funciona

1. El atajo manda el pago como siempre. Si Moni no encuentra dónde cargarlo (ninguna cuenta coincide con la tarjeta, o
   coinciden varias, y no hay cuenta elegida), lo guarda como pendiente. No crea ningún movimiento ni ninguna cuenta.
2. El iPhone muestra: «Guardé el pago de Netflix, falta elegir la cuenta: abrí Moni.».
3. Llega un push («Pago de $1.200 con Cocos: ¿lo cargamos en una cuenta?»; con «ocultar detalles» solo avisa que hay un
   pago pendiente) que abre **Inicio**, donde aparece una tarjeta: «Pagaste $1.200 en Netflix con Cocos y no tenés una
   cuenta con ese nombre.» con tres opciones:
   - **Crear cuenta «Cocos» y cargar**: crea una cuenta de billetera en pesos con saldo inicial 0 y el nombre de la
     tarjeta (máximo 40 caracteres) y carga el gasto ahí. Si ya existe una cuenta activa con ese nombre (sin importar
     mayúsculas, acentos ni signos), usa esa en vez de duplicarla. Solo aparece si el pago trae el nombre de la tarjeta.
   - **Cargar en otra cuenta**: elegís una de tus cuentas y carga el gasto ahí. Solo aparece si tenés cuentas.
   - **Descartar**: el pago no se carga.
4. Al cargar, el gasto queda igual que uno automático: misma categoría de respaldo («Otros» o la más antigua), misma
   nota (en moneda extranjera, «Padaria · R$ 42,50» en pesos, sin aviso de dólares) y fecha de Buenos Aires del pago.
   Se refrescan saldos, movimientos e Inicio.
5. Desde entonces, los pagos con esa tarjeta ya coinciden con la cuenta y se cargan solos.

## Repetidos e idempotencia

- Si el atajo manda el mismo pago dos veces (misma tarjeta, monto y comercio en la misma ventana de 2 minutos, la misma
  regla de los pagos normales), la segunda vez responde «Ya estaba registrado.» y no se crea otro pendiente. Lo mismo
  vale si el pendiente ya se resolvió o se descartó.
- Resolver dos veces el mismo pendiente (doble toque, dos dispositivos) no crea un segundo movimiento ni una segunda
  cuenta: la fila se bloquea y una ya resuelta se devuelve tal cual. Al cargar se registra la fila `posted` en
  `wallet_imports` con la misma clave de deduplicación; si ya existiera, solo se vincula.
- Si no hay ninguna categoría de gastos, no se carga nada (ni se crea la cuenta) y el pendiente sigue ahí; la app avisa
  que hay que crear una categoría.
- Se mantienen igual el rechazo por falta de categoría, el límite de 60 por hora, Moni Plus y las tarjetas de Mercado Pago.

## Qué tenés que aplicar (con autorización y respaldo previo)

1. **Migración** `supabase/migrations/20270114000000_wallet_pending_account.sql` (después de
   `20270112000000_wallet_foreign_currency.sql`). Crea `wallet_pending_payments`, `list_wallet_pending_payments` y
   `resolve_wallet_pending_payment`, y actualiza `private.wallet_ingest_core` (misma firma y permisos). Test:
   `supabase/tests/wallet_pending_account.test.sql`. Rollback en el encabezado de la migración.
2. **Desplegar la función** `wallet-ingest` (`supabase functions deploy wallet-ingest`).
3. **App**: el despliegue normal del cliente (tarjeta en Inicio). Sin la migración aplicada, la app no muestra nada.

No hace falta ningún secreto nuevo.

Orden recomendado: primero la migración y después la función. Si la función nueva se despliega antes, nada se rompe:
el pago se sigue descartando con el mensaje de antes hasta aplicar la migración. Si la migración va primero y la función
vieja sigue activa, un pago pendiente responde «Moni no pudo registrar el pago» (la función vieja no conoce el estado nuevo),
aunque el pago queda guardado y aparece en Inicio.
