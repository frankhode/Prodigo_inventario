-- Authority manager. Original inventory values and previously saved relationship keys are untouched.
begin;
alter table public.inventory_entities drop constraint inventory_entities_kind_check;
alter table public.inventory_entities add constraint inventory_entities_kind_check check(kind in ('brand','family','model','version'));
create unique index inventory_entity_family_name_idx on public.inventory_entities(parent_key,lower(btrim(name))) where kind='family';

create table public.inventory_entity_profiles(
 entity_key text primary key references public.inventory_entities(entity_key),
 preferred_name text not null default '' check(length(preferred_name)<=160),
 historical_date text not null default '' check(length(historical_date)<=120),
 description text not null default '' check(length(description)<=20000),
 notes text not null default '' check(length(notes)<=20000),
 updated_at timestamptz not null default now(),
 updated_by uuid not null default auth.uid()
);
create table public.inventory_entity_aliases(
 alias_key text primary key references public.inventory_entities(entity_key),
 canonical_key text not null references public.inventory_entities(entity_key),
 created_at timestamptz not null default now(),
 check(alias_key<>canonical_key)
);
create index inventory_entity_alias_canonical_idx on public.inventory_entity_aliases(canonical_key);
create table public.inventory_entity_model_families(
 model_key text primary key references public.inventory_entities(entity_key),
 family_key text not null references public.inventory_entities(entity_key)
);
create index inventory_entity_model_family_idx on public.inventory_entity_model_families(family_key);
create table public.inventory_entity_research_links(
 text_id uuid not null references public.research_texts(id) on delete cascade,
 entity_key text not null references public.inventory_entities(entity_key),
 relation text not null check(relation in ('Relacionado con','Documenta','Analiza','Cita','Complementa','Contradice')),
 created_at timestamptz not null default now(),
 primary key(text_id,entity_key,relation)
);
create index inventory_entity_research_entity_idx on public.inventory_entity_research_links(entity_key);
do $$
declare t text;
begin
 foreach t in array array['inventory_entity_profiles','inventory_entity_aliases','inventory_entity_model_families','inventory_entity_research_links'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert,update,delete on public.%I to authenticated',t);
  execute format('create policy entity_manager_members on public.%I for all to authenticated using ((select public.inventory_is_member())) with check ((select public.inventory_is_member()))',t);
 end loop;
end $$;

create function public.inventory_entity_profile_stamp() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 new.updated_at=now();new.updated_by=auth.uid();return new;
end $$;
revoke all on function public.inventory_entity_profile_stamp() from public,anon;
create trigger inventory_entity_profile_stamp before insert or update on public.inventory_entity_profiles
 for each row execute function public.inventory_entity_profile_stamp();

-- Guard both the alias graph and manual model/family placements, including when undoing aliases.
-- Canonical targets are always roots of equivalence sets; no alias chains or cycles.
create function public.inventory_entity_structure_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if exists(
  select 1 from public.inventory_entity_aliases a
  join public.inventory_entities s on s.entity_key=a.alias_key
  join public.inventory_entities t on t.entity_key=a.canonical_key
  left join public.inventory_entity_aliases sa on sa.alias_key=s.parent_key
  left join public.inventory_entity_aliases ta on ta.alias_key=t.parent_key
  where s.kind<>t.kind or s.kind='family'
     or exists(select 1 from public.inventory_entity_aliases q where q.alias_key=a.canonical_key)
     or (s.kind in ('model','version') and coalesce(sa.canonical_key,s.parent_key) is distinct from coalesce(ta.canonical_key,t.parent_key))
     or (s.kind='model' and (s.entity_key::jsonb->>2) is distinct from (t.entity_key::jsonb->>2))
 ) then raise exception 'Las denominaciones deben tener el mismo tipo y contexto. No se permiten cadenas de equivalencias ni separar una marca o modelo con equivalencias dependientes.'; end if;
 if exists(
  select 1 from public.inventory_entity_model_families f
  join public.inventory_entities m on m.entity_key=f.model_key
  join public.inventory_entities fam on fam.entity_key=f.family_key
  left join public.inventory_entity_aliases ma on ma.alias_key=m.parent_key
  left join public.inventory_entity_aliases fa on fa.alias_key=fam.parent_key
  where m.kind<>'model' or fam.kind<>'family'
  or coalesce(ma.canonical_key,m.parent_key) is distinct from coalesce(fa.canonical_key,fam.parent_key)
 ) then raise exception 'La familia y el modelo deben pertenecer a la misma marca. Revisá sus vinculaciones antes de separar denominaciones.'; end if;
 return null;
end $$;
revoke all on function public.inventory_entity_structure_guard() from public,anon;
create trigger inventory_alias_integrity after insert or update or delete on public.inventory_entity_aliases
 for each statement execute function public.inventory_entity_structure_guard();
create trigger inventory_family_integrity after insert or update or delete on public.inventory_entity_model_families
 for each statement execute function public.inventory_entity_structure_guard();

-- Persist live candidates lazily, with their original names and parent keys.
create function public.materialize_inventory_entities(p_keys text[]) returns void
language plpgsql security invoker set search_path='' as $$
begin
 if not coalesce(public.inventory_is_member(),false) then raise exception 'No tenés acceso'; end if;
 if exists(select 1 from unnest(p_keys) k where not exists(select 1 from public.inventory_entity_catalog c where c.entity_key=k)) then raise exception 'La entidad ya no está disponible'; end if;
 with recursive a as (
  select entity_key,parent_key,kind,name,label from public.inventory_entity_catalog where entity_key=any(p_keys)
  union
  select c.entity_key,c.parent_key,c.kind,c.name,c.label from public.inventory_entity_catalog c join a on c.entity_key=a.parent_key
 )
 insert into public.inventory_entities(entity_key,parent_key,kind,name,label)
 select entity_key,parent_key,kind,name,label from a on conflict(entity_key) do nothing;
end $$;
create function public.create_inventory_entity_family(p_brand text,p_name text) returns text
language plpgsql security invoker set search_path='' as $$
declare k text; b text;
begin
 perform public.materialize_inventory_entities(array[p_brand]);
 if p_name is null or length(btrim(p_name)) not between 1 and 160 then raise exception 'Ingresá un nombre de familia'; end if;
 select e.label into b from public.inventory_entities e where e.entity_key=p_brand and e.kind='brand' and not exists(select 1 from public.inventory_entity_aliases a where a.alias_key=p_brand);
 if not found then raise exception 'Elegí una marca principal'; end if;
 k=jsonb_build_array('family',gen_random_uuid())::text;
 insert into public.inventory_entities(entity_key,parent_key,kind,name,label) values(k,p_brand,'family',btrim(p_name),b||' · '||btrim(p_name));
 return k;
end $$;
create function public.set_inventory_entity_family(p_model text,p_family text) returns void
language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(70711231);
 perform public.materialize_inventory_entities(case when p_family is null then array[p_model] else array[p_model,p_family] end);
 if not exists(select 1 from public.inventory_entities where entity_key=p_model and kind='model') or exists(select 1 from public.inventory_entity_aliases where alias_key=p_model) then raise exception 'Elegí un modelo principal'; end if;
 if p_family is null then delete from public.inventory_entity_model_families where model_key=p_model;
 else insert into public.inventory_entity_model_families(model_key,family_key) values(p_model,p_family)
 on conflict(model_key) do update set family_key=excluded.family_key; end if;
end $$;
create function public.set_inventory_entity_alias(p_alias text,p_canonical text) returns void
language plpgsql security invoker set search_path='' as $$
begin
 perform pg_advisory_xact_lock(70711231);
 perform public.materialize_inventory_entities(case when p_canonical is null then array[p_alias] else array[p_alias,p_canonical] end);
 if p_canonical is null then delete from public.inventory_entity_aliases where alias_key=p_alias;
 else insert into public.inventory_entity_aliases(alias_key,canonical_key) values(p_alias,p_canonical)
 on conflict(alias_key) do update set canonical_key=excluded.canonical_key; end if;
end $$;
revoke all on function public.materialize_inventory_entities(text[]),public.create_inventory_entity_family(text,text),public.set_inventory_entity_family(text,text),public.set_inventory_entity_alias(text,text) from public,anon,authenticated;
grant execute on function public.materialize_inventory_entities(text[]),public.create_inventory_entity_family(text,text),public.set_inventory_entity_family(text,text),public.set_inventory_entity_alias(text,text) to authenticated;

-- Canonical hierarchy. Original aliases are still addressable records and keep their historical links.
create view public.inventory_entity_tree with(security_invoker=true) as
with recursive nodes as materialized (
 select c.entity_key,coalesce(pa.canonical_key,coalesce(f.family_key,c.parent_key)) as parent_key,
 c.kind,coalesce(nullif(p.preferred_name,''),c.name) as name,c.name as original_name,c.label as original_label,
 coalesce(p.preferred_name,'') as preferred_name,coalesce(p.historical_date,'') as historical_date,
 coalesce(p.description,'') as description,coalesce(p.notes,'') as notes
 from public.inventory_entity_catalog c
 left join public.inventory_entity_profiles p using(entity_key)
 left join public.inventory_entity_model_families f on f.model_key=c.entity_key
 left join public.inventory_entity_aliases pa on pa.alias_key=coalesce(f.family_key,c.parent_key)
 where not exists(select 1 from public.inventory_entity_aliases a where a.alias_key=c.entity_key)
), tree as (
 select n.*,n.name::text as label from nodes n where n.parent_key is null
 union all
 select n.*,t.label||' · '||n.name from nodes n join tree t on n.parent_key=t.entity_key
)
select * from tree;

create view public.inventory_entity_memberships with(security_invoker=true) as
with recursive tree as materialized(select entity_key,parent_key from public.inventory_entity_tree),
 members as (
 select p.item_id,coalesce(a.canonical_key,p.entity_key) as entity_key from public.inventory_entity_paths p left join public.inventory_entity_aliases a on a.alias_key=p.entity_key
 union
 select m.item_id,t.parent_key from members m join tree t using(entity_key) where t.parent_key is not null
)
select * from members;

create view public.inventory_entity_ancestors with(security_invoker=true) as
with recursive tree as materialized(select entity_key,parent_key from public.inventory_entity_tree),
 paths as (
 select entity_key,entity_key as origin_key from tree
 union
 select p.entity_key,t.parent_key from paths p join tree t on p.origin_key=t.entity_key where t.parent_key is not null
)
select * from paths;

create view public.inventory_entity_manager_catalog with(security_invoker=true) as
with counts as (select entity_key,count(*)::int as item_count from public.inventory_entity_memberships group by entity_key),
 aliases as (
 select a.canonical_key,jsonb_agg(jsonb_build_object('entity_key',r.entity_key,'name',r.name,'label',r.label) order by r.label) as aliases,
 string_agg(r.label,' ') as alias_text
 from public.inventory_entity_aliases a join public.inventory_entities r on r.entity_key=a.alias_key group by a.canonical_key
)
select t.*,coalesce(c.item_count,0) as item_count,coalesce(a.aliases,'[]'::jsonb) as aliases,
 t.label||' '||t.original_label||' '||coalesce(a.alias_text,'') as search_text
from public.inventory_entity_tree t left join counts c using(entity_key) left join aliases a on a.canonical_key=t.entity_key;

-- Keep the existing inventory relationship surface; expand to equivalences and family ancestry.
create or replace view public.inventory_inherited_relations with(security_invoker=true) as
select m.item_id,r.source_id,r.entity_key,r.relation,t.kind,t.label
from public.inventory_entity_relations r
left join public.inventory_entity_aliases a on a.alias_key=r.entity_key
join public.inventory_entity_memberships m on m.entity_key=coalesce(a.canonical_key,r.entity_key)
join public.inventory_entity_tree t on t.entity_key=m.entity_key
where m.item_id<>r.source_id;

create view public.inventory_entity_manager_documents with(security_invoker=true) as
select p.entity_key,r.entity_key as link_key,r.source_id,r.relation,t.kind,t.label,p.entity_key<>p.origin_key as inherited
from public.inventory_entity_relations r left join public.inventory_entity_aliases a on a.alias_key=r.entity_key
join public.inventory_entity_ancestors p on p.origin_key=coalesce(a.canonical_key,r.entity_key)
join public.inventory_entity_tree t on t.entity_key=p.origin_key;

create view public.inventory_entity_manager_research with(security_invoker=true) as
select p.entity_key,r.entity_key as link_key,r.text_id,r.relation,q.code,q.title,t.label,p.entity_key<>p.origin_key as inherited
from public.inventory_entity_research_links r left join public.inventory_entity_aliases a on a.alias_key=r.entity_key
join public.inventory_entity_ancestors p on p.origin_key=coalesce(a.canonical_key,r.entity_key)
join public.inventory_entity_tree t on t.entity_key=p.origin_key
join public.research_texts q on q.id=r.text_id;

create view public.inventory_inherited_research with(security_invoker=true) as
select m.item_id,r.entity_key,r.text_id,r.relation,q.code,q.title,t.label
from public.inventory_entity_research_links r left join public.inventory_entity_aliases a on a.alias_key=r.entity_key
join public.inventory_entity_memberships m on m.entity_key=coalesce(a.canonical_key,r.entity_key)
join public.inventory_entity_tree t on t.entity_key=m.entity_key
join public.research_texts q on q.id=r.text_id;

revoke all on public.inventory_entity_tree,public.inventory_entity_memberships,public.inventory_entity_ancestors,public.inventory_entity_manager_catalog,public.inventory_entity_manager_documents,public.inventory_entity_manager_research,public.inventory_inherited_research from public,anon,authenticated;
grant select on public.inventory_entity_tree,public.inventory_entity_memberships,public.inventory_entity_ancestors,public.inventory_entity_manager_catalog,public.inventory_entity_manager_documents,public.inventory_entity_manager_research,public.inventory_inherited_research to authenticated;
notify pgrst,'reload schema';
commit;
