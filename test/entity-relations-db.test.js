import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('Entidades: herencia descendente, permisos, cambios, altas y eliminación',async()=>{
 const db=new PGlite();
 const ids=Array.from({length:9},(_,i)=>'00000000-0000-0000-0000-'+String(i+1).padStart(12,'0'));
 const [member,outsider,manual,a,b,c,d,newModel,photo]=ids;
 const setup=async()=>db.exec(`
 create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create function public.inventory_is_member() returns boolean language sql stable as $$ select auth.uid()='${member}'::uuid $$;
 create table public.inventory_items(id uuid primary key,category text,brand text,model text,type text,guided_details jsonb);
 grant usage on schema public,auth to authenticated,anon;
 grant select on public.inventory_items to authenticated;
 alter table public.inventory_items enable row level security;
 create policy member_read on public.inventory_items for select to authenticated using(public.inventory_is_member());
 insert into public.inventory_items values
 ('${manual}','Manual','','','',null),
 ('${a}','Máquina de escribir','Underwood','No. 5','A','{"fields":{"Tipo":"Escritorio"}}'),
 ('${b}','Máquina de escribir',' underwood ','No.  5','B','{"fields":{"Tipo":"Escritorio"}}'),
 ('${c}','Máquina de escribir','Underwood','Universal','Portátil',null),
 ('${d}','Otros tipos de máquinas','Underwood','No. 5','Mecánica',null),
 ('${photo}','Fotografía','Underwood','','',null);
 `);
 const as=async(user,role='authenticated')=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role '+role);};
 const rows=async(sql,args=[]) => (await db.query(sql,args)).rows;
 const inherited=async(id)=>rows('select * from inventory_inherited_relations where item_id=$1 order by kind',[id]);
 const link=async(s,key,type='Documenta')=>(await rows('select save_inventory_entity_relations($1::uuid[],$2,$3) as result',[s,key,type]))[0].result;
 try{
  await setup();
  await db.exec(await readFile(new URL('../supabase/migrations/20261222230000_inventory_entities.sql',import.meta.url),'utf8'));
  const catalog=await rows('select * from inventory_entity_catalog');
  const brand=catalog.find(x=>x.kind==='brand'),model=catalog.find(x=>x.kind==='model'&&x.label.includes('Máquina de escribir')&&x.name.includes('5')),version=catalog.find(x=>x.kind==='version'&&x.name==='A');
  assert.equal(brand.item_count,4);assert.equal(model.item_count,2);assert.equal(version.item_count,1);
  await as('','anon');await assert.rejects(rows('select * from inventory_entity_catalog'),/permission denied/);
  await as(outsider);assert.equal((await rows('select * from inventory_entity_catalog')).length,0);await assert.rejects(link([manual],brand.entity_key),/No tenés acceso/);
  await as(member);assert.deepEqual(await link([manual],brand.entity_key),{created:1,existing:0});
  assert.deepEqual(await link([manual],brand.entity_key),{created:0,existing:1});
  await assert.rejects(link([manual],brand.entity_key,'Pertenece al ejemplar'),/no se puede heredar/);
  await assert.rejects(link([manual,'00000000-0000-0000-0000-000000000099'],brand.entity_key),/Cambió/);
  assert.deepEqual(await link([manual],model.entity_key),{created:1,existing:0});
  assert.deepEqual(await link([manual],version.entity_key),{created:1,existing:0});
  assert.deepEqual((await inherited(a)).map(x=>x.kind),['brand','model','version']);
  assert.deepEqual((await inherited(b)).map(x=>x.kind),['brand','model']);
  assert.deepEqual((await inherited(c)).map(x=>x.kind),['brand']);
  assert.deepEqual((await inherited(d)).map(x=>x.kind),['brand']);
  assert.equal((await inherited(photo)).length,0);
  assert.equal((await inherited(manual)).length,0);
  // New objects inherit with no materialized copies and new entities can be linked.
  await db.exec('reset role');
  await db.query("insert into inventory_items values ($1,'Máquina de escribir','Underwood','New Model','',null)",[newModel]);
  await as(member);assert.deepEqual((await inherited(newModel)).map(x=>x.kind),['brand']);
  const newEntity=(await rows("select * from inventory_entity_catalog where name='New Model'"))[0];
  assert.deepEqual(await link([manual],newEntity.entity_key),{created:1,existing:0});
  assert.deepEqual((await inherited(newModel)).map(x=>x.kind),['brand','model']);
  assert.deepEqual(await link([a],brand.entity_key),{created:1,existing:0});
  assert.equal((await inherited(a)).filter(x=>x.source_id===a).length,0);
  // Changing descriptive data recalculates membership; deleting a link removes only that inheritance.
  await db.exec('reset role');await db.query("update inventory_items set brand='Royal' where id=$1",[b]);
  await as(member);assert.equal((await inherited(b)).length,0);
  await db.query('delete from inventory_entity_relations where source_id=$1 and entity_key=$2',[manual,model.entity_key]);
  assert.deepEqual((await inherited(a)).filter(x=>x.source_id===manual).map(x=>x.kind),['brand','version']);
  assert.equal((await rows('select * from inventory_entity_links_display where source_id=$1',[manual])).length,3);
  await db.exec('reset role');await db.query('delete from inventory_items where id=$1',[manual]);
  await as(member);assert.equal((await inherited(newModel)).filter(x=>x.source_id===manual).length,0);
 }finally{await db.close();}
});
