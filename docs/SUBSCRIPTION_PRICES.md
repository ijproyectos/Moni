# Subscription reference prices

When a person picks a service and plan in Gastos recurrentes > Suscripciones, the amount field is prefilled
with that plan's reference price (editable). ARS prices are prefilled as is; USD prices as
`USD price x dolar tarjeta rate`. Under the amount the form shows the date the price was checked
("Precio de referencia al 12/11/2026. Podes cambiarlo.").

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
