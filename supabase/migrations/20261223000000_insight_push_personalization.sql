-- Personalized wording for generate-insight-push (see supabase/functions/generate-insight-push/personalize.ts).
-- The model only writes the wording; code decides whether to notify, which insight and every figure, and any text
-- that fails a check is replaced by the fixed template.
--
--   * insight_push_log gets four ADDITIVE columns so the owner can see, per SENT push, whether the text came from
--     the model or the template, why it fell back, and what the call cost. The generated text and any note or goal
--     name are NEVER stored. The table stays service-role only (no grant to anon/authenticated, so the new columns
--     are not readable by the app either).
--   * admin_settings.key = 'insight_push_personalization_enabled': the owner's kill switch, flipped without
--     redeploying. Inserted OFF: the feature starts disabled and the owner turns it on. A missing row also means off
--     (unlike the other scheduled-push switches, where no row = on): it spends money and sends reviewed-by-code text.
--
-- Turn on / off (service role, SQL editor):
--   update public.admin_settings set enabled = true,  updated_at = now() where key = 'insight_push_personalization_enabled';
--   update public.admin_settings set enabled = false, updated_at = now() where key = 'insight_push_personalization_enabled';
--
-- Rollback:
--   delete from public.admin_settings where key = 'insight_push_personalization_enabled';
--   alter table public.insight_push_log
--     drop column text_source, drop column fallback_reason, drop column model_input_tokens, drop column model_output_tokens;

begin;

alter table public.insight_push_log
  add column if not exists text_source text not null default 'template' check (text_source in ('template', 'model')),
  add column if not exists fallback_reason text check (fallback_reason is null or fallback_reason ~ '^[a-z_]{1,40}$'),
  add column if not exists model_input_tokens int check (model_input_tokens is null or model_input_tokens >= 0),
  add column if not exists model_output_tokens int check (model_output_tokens is null or model_output_tokens >= 0);

-- A model text has no fallback reason; a template text may or may not (rows from before this feature have none).
alter table public.insight_push_log
  add constraint insight_push_log_model_no_reason check (text_source <> 'model' or fallback_reason is null);

comment on column public.insight_push_log.text_source is
  'Where the sent text came from: the fixed template or the model. Never the text itself.';
comment on column public.insight_push_log.fallback_reason is
  'Why the template was sent instead of model text (short code, e.g. hide_details, timeout, number_not_in_facts).';

insert into public.admin_settings (key, enabled) values ('insight_push_personalization_enabled', false)
on conflict (key) do nothing;

commit;
