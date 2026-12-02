-- pgTAP: run with `supabase test db` (after 20261223000000_insight_push_personalization.sql).
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'a@example.com');

select has_column('public', 'insight_push_log', 'text_source', 'text_source exists');
select has_column('public', 'insight_push_log', 'fallback_reason', 'fallback_reason exists');
select has_column('public', 'insight_push_log', 'model_input_tokens', 'model_input_tokens exists');
select has_column('public', 'insight_push_log', 'model_output_tokens', 'model_output_tokens exists');

-- Existing-style insert (no new columns) still works and defaults to the template.
insert into public.insight_push_log (user_id, insight_kind, dedup_key)
values ('11111111-1111-1111-1111-111111111111', 'ant_expenses', 'ants:2026-12');
select is((select text_source from public.insight_push_log), 'template', 'legacy rows default to template');
select is((select fallback_reason from public.insight_push_log), null, 'no reason by default');

insert into public.insight_push_log (user_id, insight_kind, dedup_key, text_source, model_input_tokens, model_output_tokens)
values ('11111111-1111-1111-1111-111111111111', 'payday_risk', 'payday:1', 'model', 900, 60);
select is((select count(*)::int from public.insight_push_log where text_source = 'model'), 1, 'a model row is stored');

select throws_ok($$insert into public.insight_push_log (user_id, insight_kind, dedup_key, text_source)
  values ('11111111-1111-1111-1111-111111111111', 'payday_risk', 'x', 'llm')$$, '23514', null, 'unknown text_source is rejected');
select throws_ok($$insert into public.insight_push_log (user_id, insight_kind, dedup_key, text_source, fallback_reason)
  values ('11111111-1111-1111-1111-111111111111', 'payday_risk', 'x', 'model', 'timeout')$$, '23514', null,
  'a model row cannot carry a fallback reason');
select throws_ok($$insert into public.insight_push_log (user_id, insight_kind, dedup_key, fallback_reason)
  values ('11111111-1111-1111-1111-111111111111', 'payday_risk', 'x', 'Not A Code!')$$, '23514', null,
  'fallback_reason must be a short snake_case code');
select throws_ok($$insert into public.insight_push_log (user_id, insight_kind, dedup_key, model_input_tokens)
  values ('11111111-1111-1111-1111-111111111111', 'payday_risk', 'x', -1)$$, '23514', null, 'negative tokens are rejected');
select lives_ok($$insert into public.insight_push_log (user_id, insight_kind, dedup_key, fallback_reason)
  values ('11111111-1111-1111-1111-111111111111', 'payday_risk', 'y', 'hide_details')$$, 'a template row with a reason is fine');

-- No client access to the table or any of its columns.
select is(has_table_privilege('authenticated', 'public.insight_push_log', 'SELECT'), false, 'authenticated has no SELECT');
select is(has_column_privilege('authenticated', 'public.insight_push_log', 'text_source', 'SELECT'), false, 'authenticated cannot read text_source');
select is(has_column_privilege('anon', 'public.insight_push_log', 'fallback_reason', 'SELECT'), false, 'anon cannot read fallback_reason');

-- Kill switch: starts off.
select is((select enabled from public.admin_settings where key = 'insight_push_personalization_enabled'), false,
  'the personalization switch starts OFF');
select is(has_table_privilege('authenticated', 'public.admin_settings', 'SELECT'), false, 'admin_settings stays service-role only');

select * from finish();
rollback;
