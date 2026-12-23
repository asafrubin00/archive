-- Movies, TV and Games (run once in Supabase: SQL Editor → paste → Run). Only adds new tables; safe to run again.
create table if not exists md_items (
  owner uuid not null default auth.uid(),
  id text not null,
  kind text not null check (kind in ('movie', 'tv', 'game')),
  title text not null,
  date date,
  year int,
  status text,
  rating numeric(2,1) check (rating between 0.5 and 5),
  -- TV only: your rating so far, while the final one waits until you finish
  rating_so_far numeric(2,1) check (rating_so_far between 0.5 and 5),
  favorite boolean not null default false,
  review text,
  notes text,
  poster_url text,
  creator text,    -- director, or a show's creator
  studio text,     -- film studio, TV network or game developer
  franchise text,  -- film or game series, or a show's universe
  genres text[] not null default '{}',
  progress jsonb not null default '{}',  -- TV: {"1": [1,2,3]} = season → episodes watched
  links jsonb not null default '{}',
  ext jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner, id)
);
-- Diary: each time you watched or played something
create table if not exists md_log (
  owner uuid not null default auth.uid(),
  id text not null,
  item_id text not null,
  date date not null,
  rating numeric(2,1) check (rating between 0.5 and 5),
  note text,
  again boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (owner, id)
);
create table if not exists md_lists (
  owner uuid not null default auth.uid(),
  id text not null,
  kind text not null check (kind in ('movie', 'tv', 'game')),
  name text not null,
  description text,
  ranked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner, id)
);
create table if not exists md_list_items (
  owner uuid not null default auth.uid(),
  id text not null,
  list_id text not null,
  item_id text not null,
  position int not null default 0,
  primary key (owner, id)
);
do $$
declare t text;
begin
  foreach t in array array['md_items','md_log','md_lists','md_list_items']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists owner_all on %I', t);
    -- Signed-in owner only; the select() lets Postgres check it once per query instead of once per row
    execute format('create policy owner_all on %I for all to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()))', t);
    execute format('revoke all on %I from anon', t);
    execute format('grant select, insert, update, delete on %I to authenticated, service_role', t);
  end loop;
end $$;
