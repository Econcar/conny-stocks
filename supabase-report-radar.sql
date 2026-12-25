-- ════════════════════════════════════════════════════════════════
-- Rapportradarn: poäng före rapporten och utfall efter (kör i Supabase → SQL Editor)
-- Fylls av motorn varje natt (engine/lib/radar.js, poängen i engine/lib/radar-score.js). Se docs/beslutslogg.md.
-- Skriptet är idempotent – går att köra om utan fel, och inget data försvinner.
-- ════════════════════════════════════════════════════════════════

-- En rad per bolag och dag som poängen räknades. Rapportdatum kan flyttas, därför ingår
-- det inte i nyckeln. Den sista raden före rapporten låses (locked_at) och är den som utvärderas.
create table if not exists public.report_radar (
  ticker        text        not null,             -- Yahoo-symbol, t.ex. ERIC-B.ST
  as_of         date        not null,             -- dagen poängen räknades
  report_date   date        not null,             -- rapportdagen, som den var känd då
  estimate      boolean     not null default false, -- Yahoos datum är en uppskattning
  name          text        not null default '',
  market_cap    numeric,
  -- Signalerna, 0–25 var, 12,5 = neutralt. null = data saknas (är inte samma sak som 0).
  s_turnaround  numeric check (s_turnaround between 0 and 25),  -- vändningsläge
  s_estimates   numeric check (s_estimates  between 0 and 25),  -- prognosändringar
  s_insider     numeric check (s_insider    between 0 and 25),  -- insynsköp
  s_short       numeric check (s_short      between 0 and 25),  -- minskad blankning
  score         numeric check (score between 0 and 100),        -- null = för lite underlag
  raw           jsonb       not null default '{}'::jsonb,       -- råvärdena bakom signalerna
  version       text        not null,             -- poängmodellens version, så att säsonger går att skilja
  created_at    timestamptz not null default now(),
  locked_at     timestamptz,                      -- satt = raden gäller som radarns besked för rapporten
  -- Utfallet, i procent och mot index i procentenheter. Fylls i efter rapporten.
  ret_day       numeric,                          -- rapportdagen
  ret_day_ix    numeric,
  ret_20d       numeric,                          -- 20 handelsdagar efter rapportdagens stängning
  ret_20d_ix    numeric,
  ret_60d       numeric,                          -- 60 handelsdagar
  ret_60d_ix    numeric,
  primary key (ticker, as_of),
  check (as_of <= report_date),
  -- Minst tre signaler krävs för en poäng.
  check (score is null or num_nonnulls(s_turnaround, s_estimates, s_insider, s_short) >= 3)
);

-- Bara en låst rad per bolag och rapport.
create unique index if not exists report_radar_locked_idx
  on public.report_radar (ticker, report_date) where locked_at is not null;
-- Frågemönster: kommande rapporter, och utvärdering per säsong.
create index if not exists report_radar_date_idx on public.report_radar (report_date);

-- En låst rad får bara få sitt utfall ifyllt. Spärren ligger i databasen och gäller även
-- service-nyckeln, som annars kringgår alla regler.
create or replace function public.report_radar_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  outcome constant text[] := array['ret_day','ret_day_ix','ret_20d','ret_20d_ix','ret_60d','ret_60d_ix'];
begin
  if old.locked_at is not null and (to_jsonb(new) - outcome) is distinct from (to_jsonb(old) - outcome) then
    raise exception 'report_radar: raden för % (%) är låst, bara utfallet får ändras', old.ticker, old.report_date;
  end if;
  return new;
end $$;

drop trigger if exists report_radar_guard on public.report_radar;
create trigger report_radar_guard before update on public.report_radar
  for each row execute function public.report_radar_guard();

-- Row-Level Security: publik läsning (icke-känslig marknadsdata), inga
-- skrivpolicys → bara service-nyckeln kan skriva (service-rollen kringgår RLS).
alter table public.report_radar enable row level security;

drop policy if exists "report_radar – publik läsning" on public.report_radar;
create policy "report_radar – publik läsning"
  on public.report_radar for select
  using (true);

-- Jobbets rad i motorns schema (AI-kostnader → Automatiska analyser), där motorn noterar senaste körningen.
do $$ begin
  if to_regclass('public.engine_settings') is not null then
    insert into public.engine_settings (id, every_days) values ('radar', 1) on conflict (id) do nothing;
  end if;
end $$;

-- Läs om API:ts schema direkt (annars kan det dröja innan tabellen syns för motorn).
notify pgrst, 'reload schema';
