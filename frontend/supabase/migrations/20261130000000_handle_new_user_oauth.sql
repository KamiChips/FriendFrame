-- Make handle_new_user work for OAuth sign-ups (Google).
-- Email/password sign-up sends full_name and username in user metadata,
-- but Google sends name / full_name / avatar_url / picture and no username.
-- public.users.full_name and username are NOT NULL, so without fallbacks the
-- insert fails and Supabase returns "Database error saving new user".
-- Also copy email_confirmed_at on insert: OAuth users are confirmed at creation,
-- so the UPDATE trigger (sync_email_confirmation_status) never fires for them.

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $$
declare
  email_local text := split_part(coalesce(new.email, ''), '@', 1);
  v_full_name text;
  v_username  text;
begin
  v_full_name := coalesce(
    nullif(trim(new.raw_user_meta_data->>'full_name'), ''),
    nullif(trim(new.raw_user_meta_data->>'name'), ''),
    nullif(email_local, ''),
    'User'
  );

  v_username := nullif(trim(new.raw_user_meta_data->>'username'), '');
  if v_username is null then
    -- e.g. "kami.chips" -> "kami_chips_1a2b3c"
    v_username := left(
      coalesce(nullif(regexp_replace(lower(email_local), '[^a-z0-9_]', '_', 'g'), ''), 'user'),
      43
    ) || '_' || left(replace(new.id::text, '-', ''), 6);
  end if;

  insert into public.users (user_id, email, full_name, username, profile_pic, email_confirmed_at)
  values (
    new.id,
    new.email,
    left(v_full_name, 120),
    left(v_username, 50),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture'),
    new.email_confirmed_at
  );
  return new;
end;
$$;
