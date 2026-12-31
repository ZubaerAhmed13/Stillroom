-- A lighter copy of a heavy video. The original always stays. Additive, so the previous Worker keeps working.
alter table stillroom_private.media
  add column smooth_at timestamptz,
  add column smooth_bytes bigint check (smooth_bytes > 0);

-- The storage limit and the library list must include the copies.
do $patch$
declare
  source text;
  changed text;
begin
  source := pg_get_functiondef('public.stillroom_storage(text, text, text, jsonb)'::regprocedure);
  changed := replace(source, 'sum(size)', 'sum(size + coalesce(smooth_bytes, 0))');
  if (length(changed) - length(source)) / length(' + coalesce(smooth_bytes, 0)') <> 5 then
    raise exception 'stillroom_storage has an unexpected definition';
  end if;
  execute changed;
  source := pg_get_functiondef('public.stillroom_library(text, text, text, jsonb)'::regprocedure);
  changed := replace(source, $a$'duration', m.duration_s,$a$, $b$'smooth', (extract(epoch from m.smooth_at) * 1000)::bigint, 'duration', m.duration_s,$b$);
  if changed = source then raise exception 'stillroom_library has an unexpected definition'; end if;
  execute changed;
end;
$patch$;

create function public.stillroom_smooth(p_bridge text, p_session text, p_action text, p_data jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  item stillroom_private.media;
  file_size bigint;
begin
  perform public.stillroom_dispatch(p_bridge, p_session,
    case when p_action = 'smooth_read' then 'require_member' else 'require_owner' end, '{}'::jsonb);
  if p_action not in ('smooth_read', 'smooth_begin', 'smooth_finish') then
    raise sqlstate 'PT404' using message = 'Page not found.';
  end if;
  if p_action <> 'smooth_read' then perform pg_advisory_xact_lock(216401, 2); end if;
  select * into item from stillroom_private.media where id = (p_data->>'id')::uuid and status = 'ready' and not removal_pending;
  if not found then raise sqlstate 'PT404' using message = 'Media item not found.'; end if;
  if p_action = 'smooth_read' then
    if item.smooth_at is null then raise sqlstate 'PT404' using message = 'This version is not ready yet.'; end if;
    perform stillroom_private.charge_r2(0, 1);
    return jsonb_build_object('size', item.smooth_bytes, 'mime', 'video/mp4');
  end if;
  file_size := (p_data->>'size')::bigint;
  if item.mime not like 'video/%' or file_size is null or file_size not between 1 and 2000000000 then
    raise sqlstate 'PT400' using message = 'Invalid video version.';
  end if;
  if (select coalesce(sum(size + case when id = item.id then 0 else coalesce(smooth_bytes, 0) end), 0) from stillroom_private.media) + file_size >
      (select max_bytes from stillroom_private.storage_limits) then
    raise sqlstate 'PT409' using message = 'There is not enough storage for a smooth version.', detail = 'storage_limit';
  end if;
  if p_action = 'smooth_begin' then
    -- One write for each 8 MiB part, plus starting and completing the upload.
    perform stillroom_private.charge_r2((ceil(file_size / 8388608.0) + 2)::integer, 0);
    return '{}'::jsonb;
  end if;
  update stillroom_private.media set smooth_at = now(), smooth_bytes = file_size where id = item.id;
  return jsonb_build_object('smooth', (extract(epoch from now()) * 1000)::bigint);
end;
$$;
revoke execute on function public.stillroom_smooth(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.stillroom_smooth(text, text, text, jsonb) to service_role;
