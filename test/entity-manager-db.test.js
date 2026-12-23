import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('Gestor: familias, equivalencias reversibles, fichas, TX, permisos y herencia',async()=>{
 const db=new PGlite();
 const [member,other,doc,a,b,c,tx]=Array.from({length:7},(_,i)=>'00000000-0000-0000-0000-'+String(i+1).padStart(12,'0'));
 const sql=(q,p=[])=>db.query(q,p).then(r=>r.rows);
 const as=async(user,role='authenticated')=>{await db.exec('reset role');await sql("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role '+role);};
 const migration=name=>readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8').then(s=>db.exec(s));
 try{
 await db.exec(`
 create role anon;create role authenticated;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
 create function public.inventory_is_member() returns boolean language sql stable as $$ select auth.uid()='${member}'::uuid $$;
 create table inventory_items(id uuid primary key,category text,brand text,model text,type text,guided_details jsonb);
 create table research_texts(id uuid primary key,code text,title text);
 grant usage on schema public,auth to authenticated,anon;
 grant select on inventory_items,research_texts to authenticated;
 alter table inventory_items enable row level security;
 alter table research_texts enable row level security;
 create policy member_inventory on inventory_items for select to authenticated using(inventory_is_member());
 create policy member_research on research_texts for select to authenticated using(inventory_is_member());
 insert into inventory_items values
 ('${doc}','Manual','','','',null),
 ('${a}','Máquina de escribir','Olivetti','Lettera 22','A','{"fields":{"Tipo":"Portátil"}}'),
 ('${b}','Máquina de escribir','Olivetti S.A.','L22','A','{"fields":{"Tipo":"Portátil"}}'),
 ('${c}','Máquina de escribir','Underwood','No. 5','',null);
 insert into research_texts values ('${tx}','TX000001','Historia de Lettera');
 `);
 await migration('20261223020843_inventory_entities.sql');
 const raw=await sql('select * from inventory_entity_catalog');
 const key=(kind,name)=>raw.find(x=>x.kind===kind&&x.name===name).entity_key;
 const brand=key('brand','Olivetti'),alternate=key('brand','Olivetti S.A.'),underwood=key('brand','Underwood'),model=key('model','Lettera 22'),altModel=key('model','L22'),wrongModel=key('model','No. 5');
 await migration('20261223022135_inventory_entity_manager.sql');
 await migration('20261223022356_inventory_entity_create_identity.sql');
 await as('','anon');await assert.rejects(sql('select * from inventory_entity_manager_catalog'),/permission denied/);
 await as(other);assert.equal((await sql('select * from inventory_entity_manager_catalog')).length,0);
 await assert.rejects(sql("select create_inventory_entity_family($1,'Lettera')",[brand]),/No tenés acceso/);
 await as(member);
 const newBrand=(await sql("select create_inventory_entity_identity('brand','Prospectiva',null,null) as key"))[0].key;
 const newModel=(await sql("select create_inventory_entity_identity('model','Futura',$1,'Máquina de escribir') as key",[newBrand]))[0].key;
 const newVersion=(await sql("select create_inventory_entity_identity('version','A',$1,null) as key",[newModel]))[0].key;
 await assert.rejects(sql("select create_inventory_entity_identity('brand',' prospectiva ',null,null)"),/Ya existe/);
 assert.equal((await sql('select item_count from inventory_entity_manager_catalog where entity_key=$1',[newVersion]))[0].item_count,0);
 const newItem='00000000-0000-0000-0000-000000000008';
 await sql('select save_inventory_entity_relations($1::uuid[],$2,$3)',[[doc],newVersion,'Documenta']);
 await db.exec('reset role');
 await sql("insert into inventory_items values($1,'Máquina de escribir','Prospectiva','Futura','A','{\"fields\":{\"Tipo\":\"Portátil\"}}')",[newItem]);
 await as(member);
 assert.equal((await sql('select item_count from inventory_entity_manager_catalog where entity_key=$1',[newVersion]))[0].item_count,1);
 assert.equal((await sql('select * from inventory_inherited_relations where item_id=$1',[newItem])).length,1);
 const family=(await sql("select create_inventory_entity_family($1,'Lettera') as key",[brand]))[0].key;
 await sql('select set_inventory_entity_family($1,$2)',[model,family]);
 await assert.rejects(sql('select set_inventory_entity_family($1,$2)',[wrongModel,family]),/misma marca/);
 await assert.rejects(sql('select set_inventory_entity_alias($1,$2)',[altModel,model]),/mismo tipo y contexto/);
 await sql('select save_inventory_entity_relations($1::uuid[],$2,$3)',[[doc],altModel,'Documenta']);
 await sql('select save_inventory_entity_relations($1::uuid[],$2,$3)',[[doc],family,'Complementa']);
 await sql('select set_inventory_entity_alias($1,$2)',[alternate,brand]);
 await sql('select set_inventory_entity_alias($1,$2)',[altModel,model]);
 await assert.rejects(sql('select set_inventory_entity_alias($1,$2)',[brand,underwood]),/cadenas/);
 await assert.rejects(sql('select set_inventory_entity_alias($1,null)',[alternate]),/dependientes/);
 const catalog=await sql('select * from inventory_entity_manager_catalog');
 assert.equal(catalog.find(x=>x.entity_key===brand).item_count,2);
 assert.equal(catalog.find(x=>x.entity_key===model).item_count,2);
 assert.equal(catalog.find(x=>x.entity_key===family).item_count,2);
 assert.equal(catalog.find(x=>x.entity_key===model).aliases[0].entity_key,altModel);
 assert.ok(!catalog.some(x=>x.entity_key===altModel));
 const rel=await sql('select relation from inventory_inherited_relations where item_id=$1 order by relation',[a]);
 assert.deepEqual(rel.map(x=>x.relation),['Complementa','Documenta']);
 assert.deepEqual((await sql('select relation from inventory_inherited_relations where item_id=$1 order by relation',[b])).map(x=>x.relation),['Complementa','Documenta']);
 assert.equal((await sql('select * from inventory_inherited_relations where item_id=$1',[c])).length,0);
 assert.equal((await sql('select * from inventory_entity_manager_documents where entity_key=$1',[model])).length,2);
 await sql("insert into inventory_entity_profiles(entity_key,preferred_name,description) values($1,'Lettera 22 (autoridad)','Ficha histórica')",[model]);
 assert.equal((await sql('select name from inventory_entity_manager_catalog where entity_key=$1',[model]))[0].name,'Lettera 22 (autoridad)');
 await sql("insert into inventory_entity_research_links(text_id,entity_key,relation) values($1,$2,'Documenta')",[tx,family]);
 assert.equal((await sql('select * from inventory_inherited_research where item_id=$1',[b])).length,1);
 await sql('select set_inventory_entity_alias($1,null)',[altModel]);
 await sql('select set_inventory_entity_alias($1,null)',[alternate]);
 assert.deepEqual((await sql('select relation from inventory_inherited_relations where item_id=$1',[a])).map(x=>x.relation),['Complementa']);
 assert.equal((await sql('select * from inventory_inherited_research where item_id=$1',[b])).length,0);
 assert.equal((await sql('select * from inventory_entity_relations where entity_key=$1',[altModel])).length,1);
 assert.equal((await sql('select model from inventory_items where id=$1',[a]))[0].model,'Lettera 22');
 await sql('select set_inventory_entity_family($1,null)',[model]);
 assert.equal((await sql('select * from inventory_inherited_relations where item_id=$1',[a])).length,0);
 }finally{await db.close();}
});
