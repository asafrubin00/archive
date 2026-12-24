-- A private place for the copy of your Apple Music library (run once in Supabase). Only adds things; safe to run again.
-- No access rules on purpose: only the server (api/_appleLibrary.ts) can open it.
insert into storage.buckets (id, name, public, file_size_limit) values ('apple', 'apple', false, 5242880) on conflict (id) do nothing;
