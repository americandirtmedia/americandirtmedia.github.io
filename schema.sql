-- Optional Team Garage Pro Cloud Sync Schema for Supabase (PostgreSQL + RLS)
-- Paste into Supabase Dashboard -> SQL Editor -> Run.
-- Then set CONFIG.cloudSync = { enabled: true, provider: "supabase", url: "https://YOUR_PROJECT.supabase.co", anonKey: "YOUR_ANON_KEY" } in app.js.

create table if not exists public.team_garage_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  updated_at timestamptz not null default now(),
  team_logs jsonb not null default '[]'::jsonb,
  car_profiles jsonb not null default '[]'::jsonb,
  garage_parts jsonb not null default '[]'::jsonb,
  pit_notes jsonb not null default '{}'::jsonb,
  fav_tracks jsonb not null default '[]'::jsonb,
  pick_ids jsonb not null default '[]'::jsonb
);

alter table public.team_garage_state enable row level security;

create policy "Users manage their own garage state"
  on public.team_garage_state
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
