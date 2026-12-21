-- Selección editorial para el futuro catálogo estático; no concede acceso público.
alter table public.inventory_items
  add column if not exists web_selected boolean not null default false;

alter table public.inventory_items
  add constraint inventory_web_selection_museum
  check (not web_selected or destination is not distinct from 'museo');

create function public.clear_inventory_web_selection() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.destination is distinct from 'museo' then new.web_selected := false; end if;
  return new;
end;
$$;
revoke execute on function public.clear_inventory_web_selection() from public, anon, authenticated;
create trigger inventory_clear_web_selection before update of destination on public.inventory_items
for each row when (old.destination is distinct from new.destination)
execute function public.clear_inventory_web_selection();

-- Mantener el modelo de escritura del inventario: solo RPC autorizadas,
-- sin conceder UPDATE directo sobre las fichas.
create schema if not exists inventory_private;
revoke all on schema inventory_private from public, anon, authenticated;
grant usage on schema inventory_private to authenticated;

create function inventory_private.set_web_selection(p_items jsonb, p_selected boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  entry record;
  requested_count integer;
  locked_count integer := 0;
begin
  if actor is null or not public.inventory_is_member() then
    raise exception 'No tenés acceso a este inventario.' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' or p_selected is null then
    raise exception 'Selección Web inválida.' using errcode = '22023';
  end if;
  requested_count := jsonb_array_length(p_items);
  if requested_count < 1 or requested_count > 5000 or
     (select count(distinct r.id) from jsonb_to_recordset(p_items) as r(id uuid, revision integer)) <> requested_count then
    raise exception 'Selección Web inválida.' using errcode = '22023';
  end if;
  for entry in
    select i.id, i.destination, i.revision, r.revision as expected_revision
    from public.inventory_items i
    join jsonb_to_recordset(p_items) as r(id uuid, revision integer) on i.id = r.id
    order by i.id for update of i
  loop
    locked_count := locked_count + 1;
    if entry.revision is distinct from entry.expected_revision or entry.destination is distinct from 'museo' then
      raise exception 'Cambió una ficha o su destino. Actualizá la selección antes de continuar.' using errcode = '40001';
    end if;
  end loop;
  if locked_count <> requested_count then
    raise exception 'Una ficha ya no está disponible. Actualizá la selección.' using errcode = '40001';
  end if;
  update public.inventory_items i
  set web_selected = p_selected, revision = i.revision + 1, updated_at = now(), updated_by = actor
  from jsonb_to_recordset(p_items) as r(id uuid, revision integer)
  where i.id = r.id and i.web_selected is distinct from p_selected;
  return (
    select jsonb_agg(jsonb_build_object('id',i.id,'revision',i.revision,'web_selected',i.web_selected,'updated_at',i.updated_at,'updated_by',i.updated_by) order by i.id)
    from public.inventory_items i
    join jsonb_to_recordset(p_items) as r(id uuid, revision integer) on r.id = i.id
  );
end;
$$;
revoke all on function inventory_private.set_web_selection(jsonb, boolean) from public, anon, authenticated;
grant execute on function inventory_private.set_web_selection(jsonb, boolean) to authenticated;

create function public.set_inventory_web_selection(p_items jsonb, p_selected boolean)
returns jsonb
language sql security invoker set search_path = '' as $$
  select inventory_private.set_web_selection(p_items, p_selected);
$$;
revoke all on function public.set_inventory_web_selection(jsonb, boolean) from public, anon, authenticated;
grant execute on function public.set_inventory_web_selection(jsonb, boolean) to authenticated;
