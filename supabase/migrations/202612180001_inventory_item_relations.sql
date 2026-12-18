-- Direct object-to-object relationships independent of inventory series and cataloguer.
begin;
create table public.inventory_item_relations (
  source_id uuid not null references public.inventory_items(id) on delete cascade,
  target_id uuid not null references public.inventory_items(id) on delete cascade,
  relation text not null check (relation in ('Relacionado con','Documenta','Analiza','Cita','Complementa','Contradice','Es parte de','Pertenece al ejemplar','No pertenece al ejemplar')),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid(),
  primary key (source_id,target_id,relation),
  check (source_id <> target_id)
);
create index inventory_item_relations_target_idx on public.inventory_item_relations (target_id);
alter table public.inventory_item_relations enable row level security;
revoke all on public.inventory_item_relations from public, anon, authenticated;
grant select, insert on public.inventory_item_relations to authenticated;
create policy inventory_relations_member_read on public.inventory_item_relations for select to authenticated
  using ((select public.inventory_is_member()));
create policy inventory_relations_member_insert on public.inventory_item_relations for insert to authenticated
  with check ((select public.inventory_is_member()) and created_by=(select auth.uid()));
notify pgrst,'reload schema';
commit;
