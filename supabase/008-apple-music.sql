-- What you've played in Apple Music (run once in Supabase). Only adds things; safe to run again.
-- One row per album: matched to a release here, or not in the Archive yet. Replaced on every update from the Mac,
-- so it isn't in the nightly backup: the Music app itself is the original.
create table if not exists apple_music (
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,            -- the release's id, or "new:artist|album" when it isn't in the Archive
  release_id text,
  title text not null,
  artist text not null,
  plays int not null default 0,
  songs int not null default 0,
  loved int not null default 0,
  last_played timestamptz,
  tracks jsonb not null default '{}',  -- track id → [plays, loved 0/1, last played]
  synced_at timestamptz not null default now(),
  primary key (owner, id)
);
alter table apple_music enable row level security;
drop policy if exists owner_all on apple_music;
create policy owner_all on apple_music for all to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
revoke all on apple_music from anon;
grant select, insert, update, delete on apple_music to authenticated, service_role;

-- A code is for one job only: "quick" (search and add) or "apple" (send play counts)
alter table quick_codes add column if not exists scope text not null default 'quick' check (scope in ('quick', 'apple'));
