-- M1 Google OAuth authorization probe. No health records, jobs or ingestion.
begin;
grant usage on schema vitalis_private to service_role;
-- No password, token, MFA secret, or email columns are granted.
grant select (id,user_id,aal,not_after) on auth.sessions to service_role;
grant select (user_id,status,factor_type) on auth.mfa_factors to service_role;

create table vitalis_private.google_oauth_pending (
 owner_id uuid primary key references public.app_owner(user_id) on delete cascade,
 session_id uuid not null,
 state_hash text not null unique check(state_hash ~ '^[a-f0-9]{64}$'),
 verifier_cipher text not null check(length(verifier_cipher) between 30 and 1024),
 expires_at timestamptz not null
);
create table vitalis_private.google_oauth_connection (
 owner_id uuid primary key references public.app_owner(user_id) on delete cascade,
 identity_tag text not null check(identity_tag ~ '^[a-f0-9]{64}$'),
 token_cipher text not null check(length(token_cipher) between 30 and 16384),
 scopes text[] not null check(cardinality(scopes) between 1 and 3 and scopes <@ array[
 'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
 'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
 'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly']::text[]),
 connected_at timestamptz not null default now(),
 verified_at timestamptz not null default now(),
 refresh_expires_at timestamptz
);
alter table vitalis_private.google_oauth_pending enable row level security;
alter table vitalis_private.google_oauth_connection enable row level security;
revoke all on vitalis_private.google_oauth_pending,vitalis_private.google_oauth_connection from public,anon,authenticated;
grant select,insert,update,delete on vitalis_private.google_oauth_pending,vitalis_private.google_oauth_connection to service_role;

create function vitalis_private.owner_session_ok(p_owner uuid,p_session uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.app_owner o join auth.sessions s on s.user_id=o.user_id
 where o.user_id=p_owner and s.id=p_session and s.aal='aal2'
 and (s.not_after is null or s.not_after>now())
 and exists(select 1 from auth.mfa_factors f where f.user_id=o.user_id and f.status='verified' and f.factor_type='totp'));
$$;
revoke all on function vitalis_private.owner_session_ok(uuid,uuid) from public,anon,authenticated;
grant execute on function vitalis_private.owner_session_ok(uuid,uuid) to service_role;

-- Service-only invoker RPCs. API roles have no execute, no private-schema USAGE,
-- and no grants on underlying rows. Never expose these calls to the browser.
create function public.vitalis_google_session_valid(p_owner uuid,p_session uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select vitalis_private.owner_session_ok(p_owner,p_session);
$$;
create function public.vitalis_google_begin(p_owner uuid,p_session uuid,p_state_hash text,p_verifier_cipher text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 if not vitalis_private.owner_session_ok(p_owner,p_session) then return false; end if;
 insert into vitalis_private.google_oauth_pending(owner_id,session_id,state_hash,verifier_cipher,expires_at)
 values(p_owner,p_session,p_state_hash,p_verifier_cipher,now()+interval '10 minutes')
 on conflict(owner_id) do update set session_id=excluded.session_id,state_hash=excluded.state_hash,verifier_cipher=excluded.verifier_cipher,expires_at=excluded.expires_at;
 return true;
end $$;
create function public.vitalis_google_consume(p_state_hash text)
returns table(owner_id uuid,session_id uuid,verifier_cipher text)
language sql security invoker set search_path='' as $$
 delete from vitalis_private.google_oauth_pending p
 where p.state_hash=p_state_hash and p.expires_at>now()
 and vitalis_private.owner_session_ok(p.owner_id,p.session_id)
 returning p.owner_id,p.session_id,p.verifier_cipher;
$$;
create function public.vitalis_google_load(p_owner uuid,p_session uuid)
returns table(identity_tag text,token_cipher text,scopes text[],connected_at timestamptz,verified_at timestamptz,refresh_expires_at timestamptz)
language sql stable security invoker set search_path='' as $$
 select c.identity_tag,c.token_cipher,c.scopes,c.connected_at,c.verified_at,c.refresh_expires_at
 from vitalis_private.google_oauth_connection c where c.owner_id=p_owner and vitalis_private.owner_session_ok(p_owner,p_session);
$$;
create function public.vitalis_google_save(p_owner uuid,p_session uuid,p_identity_tag text,p_token_cipher text,p_scopes text[],p_refresh_expires_at timestamptz,p_expected_cipher text default null) returns boolean
language plpgsql security invoker set search_path='' as $$
declare changed integer;
begin
 if not vitalis_private.owner_session_ok(p_owner,p_session) then return false; end if;
 if p_expected_cipher is not null then
  update vitalis_private.google_oauth_connection set token_cipher=p_token_cipher,scopes=p_scopes,verified_at=now(),refresh_expires_at=coalesce(p_refresh_expires_at,refresh_expires_at)
  where owner_id=p_owner and identity_tag=p_identity_tag and token_cipher=p_expected_cipher;
 else
  insert into vitalis_private.google_oauth_connection(owner_id,identity_tag,token_cipher,scopes,refresh_expires_at)
  values(p_owner,p_identity_tag,p_token_cipher,p_scopes,p_refresh_expires_at)
  on conflict(owner_id) do update set token_cipher=excluded.token_cipher,scopes=excluded.scopes,verified_at=now(),refresh_expires_at=excluded.refresh_expires_at
  where vitalis_private.google_oauth_connection.identity_tag=excluded.identity_tag;
 end if;
 get diagnostics changed=row_count;
 return changed=1;
end $$;
revoke all on function public.vitalis_google_session_valid(uuid,uuid),public.vitalis_google_begin(uuid,uuid,text,text),public.vitalis_google_consume(text),public.vitalis_google_load(uuid,uuid),public.vitalis_google_save(uuid,uuid,text,text,text[],timestamptz,text) from public,anon,authenticated;
grant execute on function public.vitalis_google_session_valid(uuid,uuid),public.vitalis_google_begin(uuid,uuid,text,text),public.vitalis_google_consume(text),public.vitalis_google_load(uuid,uuid),public.vitalis_google_save(uuid,uuid,text,text,text[],timestamptz,text) to service_role;
commit;
