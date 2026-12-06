-- ════════════════════════════════════════════════════════════════
-- Exakt starttid för motorn: Supabase startar GitHub-workflowet 05:17 UTC (06:17 svensk
-- vintertid, 07:17 sommartid) i stället för GitHubs egen schemaläggning, som ofta startar
-- 9–13 timmar sent. GitHubs schema (.github/workflows/engine.yml) ligger kvar som reserv –
-- motorn hoppar över jobb som redan körts samma dygn, så två starter kostar inget extra.
--
-- Kräver en GitHub-token (fine-grained) med behörigheten Actions: Read and write på
-- Econcar/conny-stocks. Klistra in den på raden markerad nedan – BARA i Supabase SQL Editor,
-- aldrig i den här filen (repot är publikt). Tokenen sparas krypterad i Supabase Vault.
-- Går att köra igen, t.ex. med en ny token när den gamla gått ut.
-- ════════════════════════════════════════════════════════════════

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1) GitHub-tokenen i Vault (krypterad).
do $$
declare
  v_token text := 'KLISTRA_IN_TOKEN_HÄR';   -- ← byt ut mot din token (börjar med github_pat_)
  v_id uuid;
begin
  if v_token = 'KLISTRA_IN_TOKEN_HÄR' or v_token not like 'github_pat_%' then
    raise exception 'Klistra in din GitHub-token (github_pat_…) på raden v_token innan du kör.';
  end if;
  select id into v_id from vault.secrets where name = 'github_engine_token';
  if v_id is null then
    perform vault.create_secret(v_token, 'github_engine_token', 'GitHub-token som startar motorn (engine.yml)');
  else
    perform vault.update_secret(v_id, v_token);
  end if;
end $$;

-- 2) Startar motorn via GitHubs API (workflow_dispatch). Svaret hamnar i net._http_response
--    (204 = startad). Inte åtkomlig via appens API – bara schemaläggaren och SQL Editor.
create or replace function public.start_engine() returns bigint
language sql
set search_path = ''
as $$
  select net.http_post(
    url := 'https://api.github.com/repos/Econcar/conny-stocks/actions/workflows/engine.yml/dispatches',
    body := jsonb_build_object('ref', 'main'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_engine_token'),
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'conny-stocks-cron',
      'Content-Type', 'application/json')
  );
$$;
revoke execute on function public.start_engine() from public, anon, authenticated;

-- 3) Schemat: varje dag 05:17 UTC (samma tid som ENGINE_CRON_UTC_HOUR/MINUTE i appen).
select cron.schedule('conny-engine-daily', '17 5 * * *', 'select public.start_engine()');

-- ── Prova direkt (valfritt) ─────────────────────────────────────
-- Kör de två raderna nedan var för sig. Den första startar motorn nu; den andra visar
-- GitHubs svar efter några sekunder – status_code 204 betyder att det fungerar.
--   select public.start_engine();
--   select status_code, content, created from net._http_response order by created desc limit 1;
