-- Descriptive identities and explicitly inheritable documentary relations.
-- No writes to inventory_items, collection_items or existing relations.
begin;

create table public.inventory_entities (
  entity_key text primary key,
  parent_key text references public.inventory_entities(entity_key),
  kind text not null check (kind in ('brand','model','version')),
  name text not null check (btrim(name) <> ''),
  label text not null,
  created_at timestamptz not null default now(),
  check (entity_key <> parent_key),
  check ((kind = 'brand') = (parent_key is null))
);
create index inventory_entities_parent_idx on public.inventory_entities(parent_key);
create table public.inventory_entity_relations (
  source_id uuid not null references public.inventory_items(id) on delete cascade,
  entity_key text not null references public.inventory_entities(entity_key),
  relation text not null check (relation in ('Relacionado con','Documenta','Analiza','Cita','Complementa','Contradice')),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  primary key (source_id,entity_key,relation)
);
create index inventory_entity_relations_entity_idx on public.inventory_entity_relations(entity_key);
alter table public.inventory_entities enable row level security;
alter table public.inventory_entity_relations enable row level security;
revoke all on public.inventory_entities, public.inventory_entity_relations from public,anon,authenticated;
grant select,insert on public.inventory_entities to authenticated;
grant select,insert,delete on public.inventory_entity_relations to authenticated;
create policy entity_member_read on public.inventory_entities for select to authenticated using ((select public.inventory_is_member()));
create policy entity_member_insert on public.inventory_entities for insert to authenticated with check ((select public.inventory_is_member()));
create policy entity_relation_member_read on public.inventory_entity_relations for select to authenticated using ((select public.inventory_is_member()));
create policy entity_relation_member_insert on public.inventory_entity_relations for insert to authenticated with check ((select public.inventory_is_member()) and created_by=(select auth.uid()));
create policy entity_relation_member_delete on public.inventory_entity_relations for delete to authenticated using ((select public.inventory_is_member()));

-- Normalize only case and surrounding/repeated whitespace, never infer synonyms.
create view public.inventory_entity_paths with (security_invoker=true) as
with raw as (
  select id as item_id,btrim(brand) as brand,btrim(model) as model,btrim(type) as version,
    btrim(category) as category,
    lower(regexp_replace(btrim(brand),'[[:space:]]+',' ','g')) as b,
    lower(regexp_replace(btrim(model),'[[:space:]]+',' ','g')) as m,
    lower(regexp_replace(btrim(type),'[[:space:]]+',' ','g')) as v,
    lower(btrim(category)) as c,
    coalesce((guided_details->'fields') ? 'Tipo',false) as explicit_version
  from public.inventory_items
  where lower(btrim(category)) in ('máquina de escribir','máquinas de escribir','maquina de escribir','maquinas de escribir',
    'otros tipos de máquinas','otros tipos de maquinas','mobiliario','otros objetos de oficina',
    'cámara fotográfica','camara fotografica','equipo o accesorio fotográfico','equipo o accesorio fotografico')
), keys as (
  select *, jsonb_build_array('brand',b)::text as bk,
    jsonb_build_array('model',b,c,m)::text as mk,
    jsonb_build_array('version',b,c,m,v)::text as vk,
    m not in ('','?','-','s/m','sin modelo','desconocido','no identificado','n/a') as has_model
  from raw where b not in ('','?','-','s/m','sin marca','desconocido','no identificado','n/a')
)
select item_id,bk as entity_key,null::text as parent_key,'brand'::text as kind,brand as name,brand as label from keys
union all
select item_id,mk,bk,'model',model,brand||' · '||model||' ('||category||')' from keys where has_model
union all
select item_id,vk,mk,'version',version,brand||' · '||model||' · '||version||' ('||category||')'
from keys where has_model and explicit_version and c in ('máquina de escribir','máquinas de escribir','maquina de escribir','maquinas de escribir')
and v not in ('','?','-','s/m','sin versión','sin version','desconocido','no identificado','n/a');

-- Persistent entity records, including those with no remaining exemplars.
-- Future new identities appear immediately through the paths view; persist on first link.
insert into public.inventory_entities(entity_key,parent_key,kind,name,label)
select entity_key,parent_key,kind,min(name),min(label) from public.inventory_entity_paths group by entity_key,parent_key,kind;

create view public.inventory_entity_catalog with (security_invoker=true) as
with live as (
 select entity_key,parent_key,kind,min(name) as name,min(label) as label,count(*)::integer as item_count
 from public.inventory_entity_paths group by entity_key,parent_key,kind
)
select coalesce(e.entity_key,l.entity_key) as entity_key,coalesce(e.parent_key,l.parent_key) as parent_key,
  coalesce(e.kind,l.kind) as kind,coalesce(e.name,l.name) as name,coalesce(e.label,l.label) as label,
  coalesce(l.item_count,0) as item_count
from public.inventory_entities e full join live l using(entity_key);

create view public.inventory_entity_links_display with (security_invoker=true) as
select r.source_id,r.entity_key,r.relation,e.kind,e.label
from public.inventory_entity_relations r join public.inventory_entities e using(entity_key);

create view public.inventory_inherited_relations with (security_invoker=true) as
select p.item_id,r.source_id,r.entity_key,r.relation,e.kind,e.label
from public.inventory_entity_paths p join public.inventory_entity_relations r using(entity_key)
join public.inventory_entities e using(entity_key)
where p.item_id <> r.source_id;

revoke all on public.inventory_entity_paths,public.inventory_entity_catalog,public.inventory_entity_links_display,public.inventory_inherited_relations from public,anon,authenticated;
grant select on public.inventory_entity_paths,public.inventory_entity_catalog,public.inventory_entity_links_display,public.inventory_inherited_relations to authenticated;

-- Atomic, idempotent bulk save, validating all sources and the chosen target.
create function public.save_inventory_entity_relations(p_source_ids uuid[],p_entity_key text,p_relation text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare n integer; inserted integer;
begin
 if not coalesce(public.inventory_is_member(),false) then raise exception 'No tenés acceso'; end if;
 if p_source_ids is null or cardinality(p_source_ids)=0 or array_position(p_source_ids,null) is not null then raise exception 'Elegí al menos un objeto'; end if;
 if p_relation is null or p_relation not in ('Relacionado con','Documenta','Analiza','Cita','Complementa','Contradice') then raise exception 'Esa relación no se puede heredar'; end if;
 select count(distinct s) into n from unnest(p_source_ids) s;
 if (select count(*) from public.inventory_items where id=any(p_source_ids))<>n then raise exception 'Cambió el inventario. Actualizá la selección'; end if;
 if not exists(select 1 from public.inventory_entity_catalog where entity_key=p_entity_key) then raise exception 'La entidad ya no está disponible'; end if;
 -- A source may itself be a member; it must not inherit its own relationship.
 with recursive ancestors as (
   select entity_key,parent_key,kind,name,label from public.inventory_entity_catalog where entity_key=p_entity_key
   union
   select c.entity_key,c.parent_key,c.kind,c.name,c.label from public.inventory_entity_catalog c join ancestors a on c.entity_key=a.parent_key
 )
 insert into public.inventory_entities(entity_key,parent_key,kind,name,label)
 select entity_key,parent_key,kind,name,label from ancestors on conflict(entity_key) do nothing;
 insert into public.inventory_entity_relations(source_id,entity_key,relation)
 select distinct s,p_entity_key,p_relation from unnest(p_source_ids) s
 on conflict do nothing;
 get diagnostics inserted = row_count;
 return jsonb_build_object('created',inserted,'existing',n-inserted);
end $$;
revoke all on function public.save_inventory_entity_relations(uuid[],text,text) from public,anon,authenticated;
grant execute on function public.save_inventory_entity_relations(uuid[],text,text) to authenticated;
notify pgrst,'reload schema';
commit;
