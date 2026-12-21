import test from 'node:test';
import assert from 'node:assert/strict';
import {webMatches,webPlan,saveWebSelection} from '../src/web-selection.js';

const items=[{id:'a',revision:1,destination:'museo',web_selected:false},{id:'b',revision:5,destination:'museo',web_selected:true},{id:'c',destination:'tienda',web_selected:true},{id:'d',destination:'museo',isBulkUnlinked:true}];
test('selección Web únicamente de fichas numeradas de Museo',()=>{
  assert.deepEqual(items.filter(i=>webMatches(i,'selected')).map(i=>i.id),['b']);
  assert.deepEqual(items.filter(i=>webMatches(i,'unselected')).map(i=>i.id),['a']);
  assert.deepEqual(webPlan(items,new Set(['a','b','c','d'])),{eligible:items.slice(0,2),excluded:2,marked:1});
});
test('envía únicamente cambios y su revisión; verifica la respuesta',async()=>{
  const rows=[{id:'a',revision:2,web_selected:true}];
  const client={async rpc(name,args){
    assert.equal(name,'set_inventory_web_selection');
    assert.deepEqual(args,{p_items:[{id:'a',revision:1}],p_selected:true});
    return {data:rows};
  }};
  assert.deepEqual(await saveWebSelection(client,items.slice(0,2),true),rows);
  await assert.rejects(saveWebSelection(client,[items[2]],true),/Museo/);
  await assert.rejects(saveWebSelection({rpc:async()=>({data:[]})},[items[0]],true),/verificar/);
  assert.deepEqual(await saveWebSelection(client,[items[1]],true),[]);
});
