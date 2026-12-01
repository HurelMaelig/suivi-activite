-- Connexion Garmin (Phase 3) de l'app « Suivi activité ».
-- À coller une seule fois dans Supabase : SQL Editor > New query > Run.
-- Le script peut être relancé sans risque.

-- La clé API personnelle Garmin de chaque compte, et le jeton d'accès temporaire qu'elle donne.
-- Seule la fonction « garmin » (côté serveur) lit et écrit cette table : l'app n'y a jamais accès.
create table if not exists public.garmin_keys (
  user_id uuid primary key references auth.users (id) on delete cascade,
  api_key text not null,
  access_token text,
  token_expires_at timestamptz,
  updated_at timestamptz not null default now()
);

-- RLS activée et aucune règle : personne ne peut lire la table avec la clé publique de l'app.
alter table public.garmin_keys enable row level security;
revoke all on table public.garmin_keys from anon, authenticated;
