-- Additive only: the earlier Stillroom interface keeps working with this schema.
alter table stillroom_private.media
  add column duration_s double precision check (duration_s between 0 and 1000000),
  add column width integer check (width between 0 and 20000),
  add column height integer check (height between 0 and 20000),
  add column poster_at timestamptz,
  add column board_at timestamptz;

alter table stillroom_private.sessions add column keep boolean not null default false;

create table stillroom_private.member_media (
  member_id uuid not null references stillroom_private.members(id) on delete cascade,
  media_id uuid not null references stillroom_private.media(id) on delete cascade,
  position_s double precision not null default 0 check (position_s between 0 and 1000000),
  done boolean not null default false,
  watched_at timestamptz,
  later_at timestamptz,
  primary key (member_id, media_id)
);
create index stillroom_member_media_item on stillroom_private.member_media (media_id);

create table stillroom_private.playlists (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);
create unique index stillroom_playlist_name on stillroom_private.playlists (lower(name));

create table stillroom_private.playlist_items (
  playlist_id uuid not null references stillroom_private.playlists(id) on delete cascade,
  media_id uuid not null references stillroom_private.media(id) on delete cascade,
  position integer not null check (position >= 0),
  primary key (playlist_id, media_id)
);
create index stillroom_playlist_items_media on stillroom_private.playlist_items (media_id);

create table stillroom_private.pairings (
  code_digest bytea primary key check (octet_length(code_digest) = 32),
  device_digest bytea not null unique check (octet_length(device_digest) = 32),
  member_id uuid references stillroom_private.members(id) on delete cascade,
  expires_at timestamptz not null
);
create index stillroom_pairings_member on stillroom_private.pairings (member_id);

alter table stillroom_private.member_media enable row level security;
alter table stillroom_private.playlists enable row level security;
alter table stillroom_private.playlist_items enable row level security;
alter table stillroom_private.pairings enable row level security;
grant select, insert, update, delete on stillroom_private.member_media, stillroom_private.playlists,
  stillroom_private.playlist_items, stillroom_private.pairings to service_role;

create function stillroom_private.playlist_json(list_id uuid)
returns jsonb language sql stable set search_path = ''
return (select jsonb_build_object('id', p.id, 'name', p.name, 'items', coalesce((
    select jsonb_agg(i.media_id order by i.position) from stillroom_private.playlist_items i
      join stillroom_private.media m on m.id = i.media_id and m.status = 'ready' where i.playlist_id = p.id), '[]'::jsonb))
  from stillroom_private.playlists p where p.id = list_id);

create function stillroom_private.media_ids(value jsonb, max_items integer)
returns uuid[] language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(value) is distinct from 'array' or jsonb_array_length(value) > max_items or exists (
    select from jsonb_array_elements(value) e
      where jsonb_typeof(e) <> 'string' or e #>> '{}' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  ) then
    raise sqlstate 'PT400' using message = 'Choose up to ' || max_items || ' library items.';
  end if;
  return array(select (e.item)::uuid from (
    select t.item, min(t.ord) as ord from jsonb_array_elements_text(value) with ordinality t(item, ord) group by t.item
  ) e order by e.ord);
end;
$$;

-- Like stillroom_dispatch, this is service-role only and every action is gated by the bridge key.
create function public.stillroom_library(p_bridge text, p_session text, p_action text, p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  member stillroom_private.members;
  pairing stillroom_private.pairings;
  list_id uuid;
  item_id uuid;
  ids uuid[];
  clean_name text;
  spot double precision;
  stamp timestamptz;
  checked_at timestamptz;
  kept boolean := false;
  changed integer;
begin
  -- A television has no session yet, so pairing is checked before any member lookup.
  if p_action = 'library_pair_start' then
    perform public.stillroom_dispatch(p_bridge, null, 'throttle', jsonb_build_object('ip', p_data->>'ip'));
    delete from stillroom_private.pairings where expires_at <= now();
    insert into stillroom_private.pairings (code_digest, device_digest, expires_at)
      values (stillroom_private.digest(p_data->>'code'), stillroom_private.digest(p_data->>'device'), now() + interval '10 minutes')
      returning expires_at into stamp;
    return jsonb_build_object('expires', (extract(epoch from stamp) * 1000)::bigint);
  end if;
  if p_action = 'library_pair_claim' then
    if coalesce(p_bridge, '') !~ '^[A-Za-z0-9_-]{43}$' or not exists (
      select from stillroom_private.bridge_keys where digest = stillroom_private.digest(p_bridge)
    ) then raise sqlstate 'PT403' using message = 'Bridge access denied.'; end if;
    -- The same lock as revocation, so a revoked guest cannot receive a new session.
    perform pg_advisory_xact_lock(216401, 1);
    checked_at := clock_timestamp();
    select * into pairing from stillroom_private.pairings
      where device_digest = stillroom_private.digest(p_data->>'device') and expires_at > checked_at for update;
    if not found then raise sqlstate 'PT404' using message = 'This code has expired.'; end if;
    if pairing.member_id is null then return jsonb_build_object('pending', true); end if;
    delete from stillroom_private.pairings where code_digest = pairing.code_digest;
    select * into member from stillroom_private.members where id = pairing.member_id;
    if member.id is null or (member.role = 'guest' and not exists (
      select from stillroom_private.invites where email = member.email and status = 'active'
    )) then raise sqlstate 'PT401' using message = 'This account no longer has access.'; end if;
    delete from stillroom_private.sessions where expires_at <= checked_at;
    insert into stillroom_private.sessions (digest, member_id, expires_at, keep)
      values (stillroom_private.digest(p_data->>'token'), member.id, checked_at + interval '30 days', true);
    return jsonb_build_object('user', jsonb_build_object('email', member.email, 'role', member.role));
  end if;

  perform public.stillroom_dispatch(p_bridge, p_session, case when p_action in (
    'library_home', 'library_keep', 'library_progress', 'library_forget', 'library_later', 'library_pair_approve', 'library_preview_read'
  ) then 'require_member' else 'require_owner' end, '{}'::jsonb);
  select m.* into strict member from stillroom_private.sessions s join stillroom_private.members m on m.id = s.member_id
    where s.digest = stillroom_private.digest(p_session);

  if p_action in ('library_keep', 'library_home') then
    -- A remembered device stays signed in while it is used at least once every 30 days.
    update stillroom_private.sessions set keep = true, expires_at = now() + interval '30 days'
      where digest = stillroom_private.digest(p_session) and (p_action = 'library_keep' or keep) and expires_at < now() + interval '29 days';
    kept := found;
    if p_action = 'library_keep' then return '{}'::jsonb; end if;
    return jsonb_build_object(
      'kept', kept,
      'items', coalesce((select jsonb_agg(stillroom_private.public_media(m, member.role = 'owner') || jsonb_build_object(
          'duration', m.duration_s, 'width', m.width, 'height', m.height,
          'poster', (extract(epoch from m.poster_at) * 1000)::bigint, 'board', (extract(epoch from m.board_at) * 1000)::bigint,
          'position', coalesce(w.position_s, 0), 'done', coalesce(w.done, false),
          'watched', (extract(epoch from w.watched_at) * 1000)::bigint, 'later', (extract(epoch from w.later_at) * 1000)::bigint
        ) order by m.created_at desc, m.id)
        from stillroom_private.media m left join stillroom_private.member_media w on w.media_id = m.id and w.member_id = member.id
        where m.status = 'ready'), '[]'::jsonb),
      'collections', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by lower(c.name))
        from stillroom_private.collections c), '[]'::jsonb),
      'playlists', coalesce((select jsonb_agg(stillroom_private.playlist_json(p.id) order by lower(p.name))
        from stillroom_private.playlists p), '[]'::jsonb)
    );
  end if;

  if p_action = 'library_pair_approve' then
    perform public.stillroom_dispatch(p_bridge, null, 'throttle', jsonb_build_object('ip', 'pair:' || member.id));
    update stillroom_private.pairings set member_id = member.id
      where code_digest = stillroom_private.digest(p_data->>'code') and member_id is null and expires_at > now();
    if not found then raise sqlstate 'PT404' using message = 'That code is not valid. Check the code on your TV.'; end if;
    return '{}'::jsonb;
  end if;

  if p_action = 'library_forget' then
    update stillroom_private.member_media set position_s = 0, done = false, watched_at = null
      where member_id = member.id and (p_data->>'id' is null or media_id = (p_data->>'id')::uuid);
    return '{}'::jsonb;
  end if;

  if p_action in ('library_progress', 'library_later', 'library_preview_read', 'library_preview_begin', 'library_preview_saved') then
    select id into item_id from stillroom_private.media where id = (p_data->>'id')::uuid and status = 'ready';
    if item_id is null then raise sqlstate 'PT404' using message = 'Media item not found.'; end if;
    if p_action = 'library_progress' then
      if jsonb_typeof(p_data->'position') is distinct from 'number' or jsonb_typeof(p_data->'done') is distinct from 'boolean' or
          (p_data->>'position')::numeric not between 0 and 1000000 then
        raise sqlstate 'PT400' using message = 'Invalid watch position.';
      end if;
      spot := (p_data->>'position')::double precision;
      insert into stillroom_private.member_media (member_id, media_id, position_s, done, watched_at)
        values (member.id, item_id, spot, (p_data->>'done')::boolean, now())
        on conflict (member_id, media_id) do update set position_s = excluded.position_s, done = excluded.done, watched_at = excluded.watched_at;
      return '{}'::jsonb;
    elsif p_action = 'library_later' then
      if jsonb_typeof(p_data->'on') is distinct from 'boolean' then raise sqlstate 'PT400' using message = 'Invalid Watch later setting.'; end if;
      stamp := case when (p_data->>'on')::boolean then now() end;
      insert into stillroom_private.member_media (member_id, media_id, later_at) values (member.id, item_id, stamp)
        on conflict (member_id, media_id) do update set later_at = excluded.later_at;
      return jsonb_build_object('later', (extract(epoch from stamp) * 1000)::bigint);
    elsif p_action = 'library_preview_read' then
      perform stillroom_private.charge_r2(0, 1);
      return '{}'::jsonb;
    elsif p_action = 'library_preview_begin' then
      perform stillroom_private.charge_r2(1, 0);
      return '{}'::jsonb;
    end if;
    update stillroom_private.media set
      poster_at = case when p_data->>'kind' = 'poster' then now() else poster_at end,
      board_at = case when p_data->>'kind' = 'board' then now() else board_at end,
      duration_s = coalesce((p_data->>'duration')::double precision, duration_s),
      width = coalesce((p_data->>'width')::integer, width),
      height = coalesce((p_data->>'height')::integer, height)
      where id = item_id;
    return jsonb_build_object('version', (extract(epoch from now()) * 1000)::bigint);
  end if;

  if p_action = 'library_bulk' then
    ids := stillroom_private.media_ids(p_data->'ids', 200);
    if p_data->'trash' = 'true'::jsonb then
      perform pg_advisory_xact_lock(216401, 2);
      update stillroom_private.media set status = 'trashed' where id = any(ids) and status = 'ready' and not removal_pending;
      get diagnostics changed = row_count;
    elsif p_data ? 'collectionId' or p_data ? 'favourite' then
      foreach item_id in array ids loop
        perform public.stillroom_dispatch(p_bridge, p_session, 'edit_media', (p_data - 'ids' - 'trash' - 'title' - 'description') || jsonb_build_object('id', item_id));
      end loop;
      changed := coalesce(array_length(ids, 1), 0);
    else
      raise sqlstate 'PT400' using message = 'Choose what to change.';
    end if;
    return jsonb_build_object('changed', changed);
  end if;

  if p_action = 'library_delete_collection' then
    delete from stillroom_private.collections where id = (p_data->>'id')::uuid;
    if not found then raise sqlstate 'PT404' using message = 'Collection not found.'; end if;
    return '{}'::jsonb;
  end if;
  if p_action = 'library_delete_playlist' then
    delete from stillroom_private.playlists where id = (p_data->>'id')::uuid;
    if not found then raise sqlstate 'PT404' using message = 'Playlist not found.'; end if;
    return '{}'::jsonb;
  end if;
  if p_action = 'library_save_playlist' then
    list_id := (p_data->>'id')::uuid;
    if list_id is null or p_data ? 'name' then
      clean_name := btrim(p_data->>'name');
      if jsonb_typeof(p_data->'name') is distinct from 'string' or coalesce(clean_name, '') = '' or char_length(clean_name) > 80 or clean_name ~ '[[:cntrl:]]' then
        raise sqlstate 'PT400' using message = 'Enter a playlist name of up to 80 characters.';
      end if;
    end if;
    begin
      if list_id is null then
        insert into stillroom_private.playlists (name) values (clean_name) returning id into list_id;
      else
        update stillroom_private.playlists set name = coalesce(clean_name, name) where id = list_id;
        if not found then raise sqlstate 'PT404' using message = 'Playlist not found.'; end if;
      end if;
    exception when unique_violation then
      raise sqlstate 'PT409' using message = 'A playlist already has that name.';
    end;
    if p_data ? 'items' then
      ids := stillroom_private.media_ids(p_data->'items', 400);
      delete from stillroom_private.playlist_items where playlist_id = list_id;
      insert into stillroom_private.playlist_items (playlist_id, media_id, position)
        select list_id, m.id, t.ord - 1 from unnest(ids) with ordinality t(id, ord)
          join stillroom_private.media m on m.id = t.id and m.status in ('ready', 'trashed');
    end if;
    return stillroom_private.playlist_json(list_id);
  end if;
  raise sqlstate 'PT404' using message = 'Page not found.';
end;
$$;

revoke execute on function stillroom_private.playlist_json(uuid), stillroom_private.media_ids(jsonb, integer) from public, anon, authenticated;
grant execute on function stillroom_private.playlist_json(uuid), stillroom_private.media_ids(jsonb, integer) to service_role;
revoke execute on function public.stillroom_library(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.stillroom_library(text, text, text, jsonb) to service_role;
