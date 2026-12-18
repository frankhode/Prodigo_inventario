import test from 'node:test';
import assert from 'node:assert/strict';
import {relationCandidates,relationRows,saveItemRelations} from '../src/item-relations.js';
const items=[{id:'a',code:'P000001',category:'Publicidad',brand:'Underwood'},{id:'b',code:'P000002',current_code:'E000001',brand:'Olivetti',guided_details:{fields:{'Título':'Máquina portátil'}}},{id:'c',code:'P000003',brand:'Olivetti',isBulkUnlinked:true}];
test('busca por todos los términos, incluye series E/P y no incluye los seleccionados ni pendientes',()=>{
 assert.deepEqual(relationCandidates(items,new Set(['a']),'portatil olivetti').map(x=>x.id),['b']);
 assert.deepEqual(relationCandidates(items,new Set(),'P000002').map(x=>x.id),['b']);
 assert.deepEqual(relationCandidates(items,new Set(),'E000001').map(x=>x.id),['b']);
 assert.deepEqual(relationCandidates(items,new Set(['a','b']),'').map(x=>x.id),[]);
});
test('prepara vínculos dirigidos y rechaza autorrelación o tipo inválido',()=>{
 assert.deepEqual(relationRows(new Set(['a','b']),'c','Documenta'),[{source_id:'a',target_id:'c',relation:'Documenta'},{source_id:'b',target_id:'c',relation:'Documenta'}]);
 assert.throws(()=>relationRows(new Set(['a']),'a','Documenta'));
 assert.throws(()=>relationRows(new Set(['a']),'b','Inventado'));
});
test('guarda en una sola operación sin alterar tipos anteriores y reporta duplicados',async()=>{
 const client={from(table){assert.equal(table,'inventory_item_relations');return {upsert(rows,opts){assert.equal(rows.length,2);assert.deepEqual(opts,{onConflict:'source_id,target_id,relation',ignoreDuplicates:true});return {select:async()=>({data:[{source_id:'a'}]})}}}}};
 assert.deepEqual(await saveItemRelations(client,new Set(['a','b']),'c','Documenta'),{created:1,existing:1});
});
