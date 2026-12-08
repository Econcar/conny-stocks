-- ════════════════════════════════════════════════════════════════
-- Egna inställningar som följer med mellan enheter (js/user-settings.js).
-- En rad per användare och nyckel, med ett JSON-värde:
--   'portfolio'  kassa, importdatum, Avanzas värden vid importen och kontrollen mot dem
--   'cio_pref'   vilken CIO-analys genomlysningen och AI-triagen ska följa, och åldersgränsen
--   'ai_portfolio'  om portföljen ska vägas in i triagen och djupanalysen
--   'profile'    investerarprofilen: horisont, normalläge, risk, minsta affär och sparande (shared/profile.js)
-- Nya inställningar får en ny nyckel – tabellen behöver inte ändras.
-- Kör i Supabase → SQL Editor. Går att köra igen. Utan tabellen fungerar appen, men
-- inställningarna sparas då bara i webbläsaren.
-- ════════════════════════════════════════════════════════════════

create table if not exists public.user_settings (
  user_id    uuid        not null references auth.users(id) on delete cascade,
  key        text        not null,
  value      jsonb,
  updated_at timestamptz not null default now(),   -- när valet gjordes: nyast gäller vid skillnad
  primary key (user_id, key)
);

-- Bara ägaren får läsa och skriva sina egna rader. Supabase är på väg att sluta ge appen åtkomst till
-- nya tabeller automatiskt, så den ges uttryckligen här (bara inloggade).
grant select, insert, update, delete on public.user_settings to authenticated;
alter table public.user_settings enable row level security;

drop policy if exists "user_settings – egna rader" on public.user_settings;
create policy "user_settings – egna rader" on public.user_settings
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Läs om API:ts schema direkt (annars kan det dröja innan tabellen syns för appen).
notify pgrst, 'reload schema';
