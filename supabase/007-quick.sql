-- Codes for adding to the Archive from outside it (the "Add to Archive" shortcut). Run once in Supabase; safe to run again.
-- Only a fingerprint (SHA-256) of each code is kept. A code can search and add, nothing else; deleting its row switches it off.
create table if not exists quick_codes (
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  name text not null,
  hash text not null unique check (hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (owner, id)
);
alter table quick_codes enable row level security;
drop policy if exists owner_read on quick_codes;
drop policy if exists owner_remove on quick_codes;
create policy owner_read on quick_codes for select to authenticated using (owner = (select auth.uid()));
create policy owner_remove on quick_codes for delete to authenticated using (owner = (select auth.uid()));
revoke all on quick_codes from anon, authenticated;
grant select, delete on quick_codes to authenticated;
grant select, insert, update, delete on quick_codes to service_role;
