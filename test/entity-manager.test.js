import test from 'node:test';
import assert from 'node:assert/strict';
import {entityRoot,searchManagerEntities,aliasCandidates} from '../src/entity-manager.js';
const brand=JSON.stringify(['brand','olivetti']),family=JSON.stringify(['family','id']),a=JSON.stringify(['model','olivetti','máquina de escribir','lettera 22']),b=JSON.stringify(['model','olivetti','máquina de escribir','l22']),c=JSON.stringify(['model','olivetti','otros tipos de máquinas','22']);
const rows=[{entity_key:brand,kind:'brand',name:'Olivetti',label:'Olivetti'},{entity_key:family,parent_key:brand,kind:'family',name:'Lettera',label:'Olivetti · Lettera'},{entity_key:a,parent_key:family,kind:'model',name:'Lettera 22',label:'Olivetti · Lettera · Lettera 22',search_text:'Olivetti Lettera 22 Pluma'},{entity_key:b,parent_key:brand,kind:'model',name:'L22',label:'Olivetti · L22'},{entity_key:c,parent_key:brand,kind:'model',name:'22',label:'Olivetti · 22'}];
test('El árbol identifica la marca incluso dentro de una familia; búsqueda incluye alias',()=>{
 const index=new Map(rows.map(n=>[n.entity_key,n]));
 assert.equal(entityRoot(index,a),brand);
 assert.deepEqual(searchManagerEntities(rows,'olivetti pluma').map(n=>n.entity_key),[a]);
 assert.deepEqual(aliasCandidates(rows,rows[2]).map(n=>n.entity_key),[b]);
});
