-- VAULT: SEALED NOTES (Jon, 2026-12-23: "audit and revamp the vault system").
--
-- Notes on a login were kept as readable text (vault_items.description) and arrived with the list. They often
-- hold the second half of a login: a security answer, a door code, an account PIN. They are now encrypted with
-- the same key as the password, in this column, and are read only when the item is opened, which is logged.
--
-- Additive: one nullable column. The app seals the notes already stored the next time the owner unlocks the
-- vault (lib/vault sealOldNotes); this file moves no data.
alter table public.vault_items add column if not exists notes_cipher text;
comment on column public.vault_items.notes_cipher is 'Notes, AES-256-GCM with VAULT_KEY. Read only by app/api/vault/reveal, which logs it.';

notify pgrst, 'reload schema';
