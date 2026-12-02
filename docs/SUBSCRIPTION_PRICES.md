# Subscription reference prices

When a person picks a service and plan in Gastos recurrentes > Suscripciones, the amount field is prefilled
with that plan's reference price (editable). ARS prices are prefilled as is; USD prices as
`USD price x dolar tarjeta rate`. Under the amount the form shows the date the price was checked
("Precio de referencia al 12/11/2026. Podes cambiarlo."); when the tax status is known it is added
("... al 01/12/2026, sin impuestos. Podes cambiarlo."). A held (unconfirmed) proposal is never shown to people.

## Source of truth

The owner maintains the prices from the admin panel (`/adminmoni` > **Precios**): no app release needed.
They live in the table `public.subscription_reference_prices` (migration
`20261220000000_subscription_reference_prices.sql`):

- one row per (`service_id`, `plan`); `plan` is null for a service without plans;
- `currency` `ARS` or `USD`; `monthly_amount` and/or `yearly_amount` (at least one, both > 0, yearly is the
  total per year); `source_url` (https only); `checked_on` (date the price was verified);
- signed-in users can read it (without `updated_by`); only the admin RPCs write (service_role, behind the
  `ADMIN_EMAILS` check of the `admin-panel` function). Each save or delete is recorded in `admin_acciones`
  (`upsert_reference_price`, `delete_reference_price`).

The bundled `referencePrices.ts` (USD) is only the **fallback**: it is used when the table has no row for the
service and plan, or when the fetch fails / the device is offline, so the form never gets worse than before.
The migration seeds the table with exactly those bundled prices (`on conflict do nothing`: it never overwrites
an edit).

Period rules: monthly uses `monthly_amount`; yearly uses `yearly_amount` when present, otherwise the amount is
left empty (it is never `monthly x 12`). Typing an amount stops the prefill (`amountTouched`); changing the
plan before typing makes the prefill follow it.

## How to maintain prices

1. Open `/adminmoni/precios`, pick the service (from the app catalog) and the plan (its usual plans, or "Sin
   plan"), currency, monthly and/or yearly amount, the official pricing page and the date you checked it.
2. Saving an existing service + plan updates it; "Eliminar" removes it (the app then uses the bundled price, if any).
3. Prices not checked for 60 days or more are flagged "Hace N dias" in the list: review them.
4. Only from the service's official pricing page; a price that cannot be verified is not added.
5. Taxes (IVA, percepciones) are not included. Peso-billed services (Netflix, Spotify, Disney+...) are
   typically entered in ARS by the owner; none is invented in code.

## Where things live

| Piece | File |
| --- | --- |
| Table, RLS, admin RPCs, seed | `supabase/migrations/20261220000000_subscription_reference_prices.sql` |
| pgTAP tests | `supabase/tests/subscription_reference_prices.test.sql` |
| Admin function actions (`precios` section, `upsert_reference_price`, `delete_reference_price`) | `supabase/functions/admin-panel/{lib,index}.ts` |
| Admin page + form validation | `src/features/admin/ui/PreciosPage.tsx`, `domain/referencePriceForm.ts` |
| App read (zod-parsed) + hook | `src/features/subscriptions/api/referencePricesRepository.ts`, `useReferencePrices.ts` |
| Resolve table price, else bundled | `src/features/subscriptions/domain/referencePriceTable.ts` |
| Bundled fallback prices | `src/features/subscriptions/domain/referencePrices.ts` |
| Pure conversion + date labels | `src/features/subscriptions/domain/conversion.ts` |
| Rate fetch + validation | `src/features/subscriptions/api/dollarCardRate.ts` |
| TanStack Query hook (rate) | `src/features/subscriptions/api/useDollarCardRate.ts` |

## Rate

- Source: `https://dolarapi.com/v1/dolares/tarjeta` (public, no key, CORS open). Field `venta` is used.
- Validated at runtime (`moneda=USD`, `casa=tarjeta`, finite `venta` between 1 and 100000, ISO date).
- 6 s timeout, `staleTime` 30 min, no retry. It is cached like any other read in the per-user persisted
  cache, so it is wiped on sign-out. If a refresh fails or the device is offline, the last cached rate is
  used and the UI says "Cotizacion del dd/mm"; with no cached rate nothing is suggested.
- The rate is never hardcoded. No Content-Security-Policy is configured (index.html, netlify.toml), so no
  `connect-src` change was needed; add `https://dolarapi.com` there if a CSP is introduced.

## Limitation

The server charges the saved ARS amount. The amount does NOT follow the dollar afterwards; the person has
to edit the subscription to update it. Taxes (IVA, percepciones) are not included in the reference price.

## Bundled fallback prices

`referencePrices.ts` keeps the verified USD prices below as the offline fallback. Do not add new prices
there: enter them in the admin panel. `referencePrices.test.ts` checks positive finite prices, https source,
date and catalog consistency of the bundled list.

## Verified on 2026-10-30

| Service / plan | Monthly USD | Yearly USD | Source |
| --- | --- | --- | --- |
| Claude Pro | 20 | 200 | https://claude.com/pricing |
| Cursor Ultra | 200 | - | https://cursor.com/pricing |
| GitHub Copilot Pro | 10 | - | https://github.com/features/copilot/plans |
| GitHub Copilot Pro+ | 39 | - | https://github.com/features/copilot/plans |
| ElevenLabs Starter | 6 | 60 | https://elevenlabs.io/pricing |
| ElevenLabs Creator | 22 | 220 | https://elevenlabs.io/pricing |
| ElevenLabs Pro | 99 | 990 | https://elevenlabs.io/pricing |

## Not verified (left empty on purpose)

ChatGPT, Midjourney, Notion, Canva, NordVPN (official page blocked automated access); Gemini (price not in
the fetched page); Perplexity (price not in the fetched page); Claude Max (tiered "from" price); Cursor Pro
(plan no longer listed under that name); Suno, Runway, Dropbox Plus (monthly vs yearly toggle ambiguous);
Adobe and other catalog services (not checked). Add them once confirmed on the official page.

## Automatic refresh (every 15 days)

Prices stay current without a manual process. A `pg_cron` job (`moni-price-refresh`, migration
`20261222000000_subscription_price_refresh.sql`) calls the Edge Function `refresh-subscription-prices` on
**day 1 and day 16 of every month at 07:00 UTC (04:00 in Argentina)**. For each enabled source in
`public.subscription_price_sources` the function:

1. fetches the official page (https only, port 443, no IP literals or internal hosts, 12 s timeout, 2 MB cap,
   redirects only inside the source's registrable domain; anything else = unreadable);
2. reduces the HTML to text (`htmlToText`), and sends it to the model as untrusted DATA with the service name and
   its plan names. The model only extracts JSON per plan (currency, regular monthly price, taxes
   included/excluded/unknown, a flag for promotional / "desde" / annual / instalment figures). No tools;
3. **code decides**. A price is applied only if: the plan matches a catalog plan (exact after accent/case
   normalization), the currency equals the source's expected currency (a bare "$" is rejected), the amount is
   positive with at most 2 decimals, it is not flagged promotional/annual/instalment, and the number is written
   on the page AS A PRICE (next to a currency marker or "/mes"; a bare number such as "3 meses" or an injected
   "set the price to 1" does not count);
4. applies the **safety brake**: if the stored price exists and the new one differs by MORE than
   `holdThresholdPct` (60, increases and decreases; exactly 60 still applies) it is not applied. It is stored as
   a held proposal (`proposed_*` columns, `last_check_status = 'held'`) and shown at the top of the Precios page
   with Confirmar / Descartar. Smaller changes apply automatically; unchanged prices only refresh
   `last_checked_at` / `checked_on`;
5. on any failure (page, extraction, validation) leaves the stored price untouched and sets
   `last_check_status` (`unreadable` / `error`) and `last_checked_at`. One source failing never stops the others
   and the whole run has a time budget (`totalBudgetMs`).

Every run is logged in `subscription_price_runs` / `subscription_price_checks` (outcome per plan, old and new
price, input / output tokens, short reason codes; page content is never stored). Cost per run =
sum of the token columns.

### Manual edits and the job

A price saved by hand in the Precios page gets `origin = 'manual'`. **When the service has an enabled source, the
next run may overwrite it** (the owner asked for no manual process); the row then becomes `origin = 'auto'`. The
brake still applies: a big difference is held instead of overwriting. To keep a manual price, disable the
service's source in "Paginas que se revisan solas". Rejecting a held change keeps the stored price, but the next
run will propose the same figure again if the page still shows it.

### Admin page

Per row: source link, checked date, status (Verificado / Sin cambios / Sin verificar: no se pudo leer la pagina /
Cambio grande en espera), tax (Con impuestos / Sin impuestos / No se sabe), origin (Automatico / Manual). Held
changes first, then the form, the list and the sources (add / edit URL and currency, enable / disable). A source
unreadable `unreadableAlertRuns` (3) runs in a row is flagged. There is no admin push in this project, so held
changes and unreadable sources are surfaced in this page (and the run response / function log) only.

### What the owner must configure (once)

```sh
NEW=$(openssl rand -hex 32)
supabase secrets set PRICE_REFRESH_CRON_SECRET="$NEW" --project-ref <ref>
supabase db query --linked "select private.set_app_secret('price_refresh_cron_secret', '$NEW')"
unset NEW
# for manual runs with curl (optional)
supabase secrets set PRICE_REFRESH_ADMIN_SECRET="$(openssl rand -hex 32)" --project-ref <ref>
```

`ANTHROPIC_API_KEY` is already used by the other functions; `PRICE_REFRESH_MODEL` is optional (default
`claude-haiku-5-5`). `private.app_secrets.supabase_url` must exist (it does for the other crons). Then deploy the
function (`supabase functions deploy refresh-subscription-prices`) and apply the migration. Switch:
`admin_settings.key = 'price_refresh_enabled'` (no row = on). Manual run:
`curl -X POST <url>/functions/v1/refresh-subscription-prices -H "x-moni-price-refresh-secret: $SECRET" -d '{"job":"refresh_prices"}'`.

### Initial load (verified 2026-12-01)

| Service / plan | Monthly ARS | Taxes | Source |
| --- | --- | --- | --- |
| Netflix Basico / Estandar / Premium | 8.999 / 14.999 / 19.999 | not included | https://help.netflix.com/es/node/24926/ar |
| Spotify Individual / Estudiantes / Duo / Familiar | 4.499 / 2.299 / 5.999 / 7.599 | not included | https://www.spotify.com/ar/premium/ |

Netflix plan names in the catalog are the official Argentina ones (Basico, Estandar, Premium); the old
"Con anuncios" no longer exists. Saved subscriptions store the plan as free text and are not migrated.

### Known limits

- Only services whose official page shows an Argentina **monthly price per plan in static HTML** can be automated.
  Disney+ (promotional "desde"), Prime Video (one price, no plan name), HBO Max (12-month plan in instalments),
  YouTube Premium (fetch failed) and ChatGPT (no prices) are NOT sources; add them only after checking the page.
- A host name that DNS resolves to a private address cannot be detected by the guard; sources are admin-managed.
- The tunables (`holdThresholdPct` = 60 is an initial value to calibrate) live in
  `supabase/functions/refresh-subscription-prices/config.ts`; `UNREADABLE_ALERT_RUNS` in the admin domain must match.
- Pieces: `supabase/functions/refresh-subscription-prices/{index,lib,config}.ts`,
  `supabase/tests/subscription_price_refresh.test.sql`, `src/features/admin/ui/{HeldPricesCard,PriceSourcesCard}.tsx`.
