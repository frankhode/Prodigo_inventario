import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('Web: permisos, integridad, cambios de destino y concurrencia',async()=>{
 const db=new PGlite();
 const member='00000000-0000-0000-0000-000000000001', other='00000000-0000-0000-0000-000000000002';
 const a='00000000-0000-0000-0000-000000000003',b='00000000-0000-0000-0000-000000000004';
 try{
  await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
  create function public.inventory_is_member() returns boolean language sql stable as $$ select auth.uid() = '${member}'::uuid $$;
  create table public.inventory_items(id uuid primary key,destination text,revision integer not null default 1,updated_at timestamptz,updated_by uuid);
  grant usage on schema public, auth to authenticated,anon;
  grant select on public.inventory_items to authenticated;
  alter table public.inventory_items enable row level security;
  create policy members_read_items on public.inventory_items for select to authenticated using (public.inventory_is_member());
  insert into public.inventory_items(id,destination) values('${a}','museo'),('${b}','tienda');
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261221165929_inventory_web_selection.sql',import.meta.url),'utf8'));
  const as=async(user,role='authenticated')=>{
    await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]); await db.exec('set role '+role);
  };
  const set=(items, selected)=>db.query('select public.set_inventory_web_selection($1::jsonb,$2) as result',[JSON.stringify(items),selected]);
  await as('', 'anon');await assert.rejects(set([{id:a,revision:1}],true),/permission denied/);
  await as(other);await assert.rejects(set([{id:a,revision:1}],true),/No tenés acceso/);
  await as(member);await assert.rejects(db.query("update public.inventory_items set web_selected=true"),/permission denied/);
  await assert.rejects(set([{id:a,revision:1},{id:b,revision:1}],true),/Cambió/);
  assert.equal((await db.query('select web_selected from public.inventory_items where id=$1',[a])).rows[0].web_selected,false);
  let rows=(await set([{id:a,revision:1}],true)).rows[0].result;
  assert.equal(rows[0].web_selected,true);assert.equal(rows[0].revision,2);
  await assert.rejects(set([{id:a,revision:1}],false),/Cambió/);
  rows=(await set([{id:a,revision:2}],false)).rows[0].result;assert.equal(rows[0].revision,3);assert.equal(rows[0].web_selected,false);
  await set([{id:a,revision:3}],true);
  await db.exec('reset role');
  await db.query("update public.inventory_items set destination='tienda' where id=$1",[a]);
  assert.equal((await db.query("select web_selected from public.inventory_items where id=$1",[a])).rows[0].web_selected,false);
  await assert.rejects(db.query("update public.inventory_items set web_selected=true where id=$1",[a]),/check constraint/);
 }finally{await db.close();}
});
