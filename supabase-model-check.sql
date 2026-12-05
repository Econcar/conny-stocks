-- ════════════════════════════════════════════════════════════════
-- Modellkollen – motorn jämför Anthropics modellista med appens katalog (shared/ai-models.js)
-- vid varje körning och sparar resultatet här (en rad, id 'latest'). Appen visar det på
-- AI-kostnader → Modeller per analys: nya modeller som inte finns i appen, och modeller som
-- försvunnit. Motorn skapar dessutom ett GitHub-ärende (mejl) per ny modell.
-- Kör i Supabase → SQL Editor. Går att köra igen.
-- ════════════════════════════════════════════════════════════════

create table if not exists public.ai_model_check (
  id          text        primary key,          -- 'latest'
  checked_at  timestamptz not null default now(),
  result      jsonb       not null              -- { new_models, missing, api_count, newest_known, issues }
);

-- Publik läsning (inget känsligt – modellnamn). Bara motorn skriver, med service-nyckeln.
alter table public.ai_model_check enable row level security;
drop policy if exists "ai_model_check – publik läsning" on public.ai_model_check;
create policy "ai_model_check – publik läsning" on public.ai_model_check for select using (true);

notify pgrst, 'reload schema';
