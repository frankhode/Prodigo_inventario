-- Allow prospective descriptive identities, even without physical exemplars.
begin;
create function public.create_inventory_entity_identity(p_kind text,p_name text,p_parent text default null,p_category text default null)
returns text language plpgsql security invoker set search_path='' as $$
declare k text; n text; normalized text; parent_record public.inventory_entities; brand_record public.inventory_entities; family_key text; cat text; label_value text;
begin
 if not coalesce(public.inventory_is_member(),false) then raise exception 'No tenés acceso'; end if;
 n=btrim(p_name); normalized=lower(regexp_replace(n,'[[:space:]]+',' ','g'));
 if n is null or length(n) not between 1 and 120 or normalized in ('?','-','s/m','sin marca','sin modelo','sin versión','sin version','desconocido','no identificado','n/a') then raise exception 'Ingresá una denominación válida'; end if;
 if p_kind='brand' then
  if p_parent is not null then raise exception 'Una marca no tiene entidad superior'; end if;
  k=jsonb_build_array('brand',normalized)::text;label_value=n;
 elsif p_kind in ('model','version') then
  if p_parent is null then raise exception 'Elegí una entidad superior'; end if;
  perform public.materialize_inventory_entities(array[p_parent]);
  select * into parent_record from public.inventory_entities where entity_key=p_parent and not exists(select 1 from public.inventory_entity_aliases where alias_key=p_parent);
  if not found then raise exception 'Elegí una entidad principal'; end if;
  if p_kind='model' then
   if parent_record.kind='family' then
    family_key=parent_record.entity_key;
    select * into brand_record from public.inventory_entities where entity_key=coalesce((select canonical_key from public.inventory_entity_aliases where alias_key=parent_record.parent_key),parent_record.parent_key);
   elsif parent_record.kind='brand' then brand_record=parent_record;
   else raise exception 'El modelo debe pertenecer a una marca o familia'; end if;
   cat=lower(btrim(p_category));
   if cat is null or cat not in ('máquina de escribir','otros tipos de máquinas','mobiliario','otros objetos de oficina','cámara fotográfica','equipo o accesorio fotográfico') then raise exception 'Elegí el tipo de material'; end if;
   k=jsonb_build_array('model',brand_record.entity_key::jsonb->>1,cat,normalized)::text;
   p_parent=brand_record.entity_key;label_value=brand_record.name||' · '||n||' ('||btrim(p_category)||')';
  else
   if parent_record.kind<>'model' or (parent_record.entity_key::jsonb->>2) not in ('máquina de escribir','máquinas de escribir','maquina de escribir','maquinas de escribir') then raise exception 'La versión corresponde a un modelo de máquina de escribir'; end if;
   k=jsonb_build_array('version',parent_record.entity_key::jsonb->>1,parent_record.entity_key::jsonb->>2,parent_record.entity_key::jsonb->>3,normalized)::text;
   label_value=parent_record.label||' · '||n;
  end if;
 else raise exception 'Nivel no disponible'; end if;
 if exists(select 1 from public.inventory_entity_catalog where entity_key=k) then raise exception 'Ya existe esa entidad; buscala en el gestor'; end if;
 insert into public.inventory_entities(entity_key,parent_key,kind,name,label) values(k,p_parent,p_kind,n,label_value);
 if family_key is not null then insert into public.inventory_entity_model_families(model_key,family_key) values(k,family_key);end if;
 return k;
end $$;
revoke all on function public.create_inventory_entity_identity(text,text,text,text) from public,anon,authenticated;
grant execute on function public.create_inventory_entity_identity(text,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
