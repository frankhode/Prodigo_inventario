import test from 'node:test';
import assert from 'node:assert/strict';
import {entityCandidates,saveEntityRelations,groupInherited} from '../src/entity-relations.js';
test('Busca entidades por nombre de marca/modelo y agrupa procedencias',()=>{
 const a={entity_key:'1',kind:'brand',label:'Underwood'},b={entity_key:'2',kind:'model',label:'Underwood · Nº 5 (Máquina de escribir)'};
 assert.deepEqual(entityCandidates([a,b],'underwood maquina','model'),[b]);
 assert.deepEqual(entityCandidates([a,b],'underwood','brand'),[a]);
 const relation={source_id:'doc',relation:'Documenta'};
 assert.deepEqual(groupInherited([{...relation,...a},{...relation,...b}]),[{...relation,origins:[{...relation,...a},{...relation,...b}]}]);
});
test('Guardado en una sola llamada, excluye relaciones exclusivas del ejemplar',async()=>{
 const selected=new Set(['a','b']),target={entity_key:'key'};
 const client={rpc:async(name,args)=>{assert.equal(name,'save_inventory_entity_relations');assert.deepEqual(args,{p_source_ids:['a','b'],p_entity_key:'key',p_relation:'Documenta'});return {data:{created:2,existing:0}};}};
 assert.deepEqual(await saveEntityRelations(client,selected,target,'Documenta'),{created:2,existing:0});
 await assert.rejects(saveEntityRelations(client,selected,target,'Pertenece al ejemplar'));
});
