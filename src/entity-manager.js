import {normalize,title} from './core.js';
import {relationCandidates} from './item-relations.js';
import {entityKinds,inheritableRelations,saveEntityRelations,removeEntityLink} from './entity-relations.js';

export function entityRoot(index,key){
  const seen=new Set();
  while(key&&!seen.has(key)){seen.add(key);const n=index.get(key);if(!n)return null;if(!n.parent_key)return n.entity_key;key=n.parent_key;}
  return null;
}
export function searchManagerEntities(rows,query){
  const words=normalize(query).trim().split(/\s+/).filter(Boolean);
  return rows.filter(e=>words.every(w=>normalize(e.search_text||e.label).includes(w))).sort((a,b)=>a.label.localeCompare(b.label,'es'));
}
export function aliasCandidates(rows,entity){
  const index=new Map(rows.map(e=>[e.entity_key,e]));
  return rows.filter(e=>e.entity_key!==entity.entity_key&&e.kind===entity.kind&&e.kind!=='family'&&!e.aliases?.length&&
    (e.kind==='brand'||(e.kind==='model'&&entityRoot(index,e.entity_key)===entityRoot(index,entity.entity_key)&&JSON.parse(e.entity_key)[2]===JSON.parse(entity.entity_key)[2])||
    (e.kind==='version'&&e.parent_key===entity.parent_key)));
}
function categoryLabel(n){
  if(n.kind!=='model'&&n.kind!=='version')return '';
  try{const c=JSON.parse(n.entity_key)[2]||'';return c.charAt(0).toUpperCase()+c.slice(1);}catch{return '';}
}
const code=i=>i.current_code||i.code;
const el=(tag,className,text)=>{const n=document.createElement(tag);if(className)n.className=className;if(text!==undefined)n.textContent=text;return n;};
const button=(text,fn,cls='button secondary')=>{const b=el('button',cls,text);b.type='button';b.onclick=fn;return b;};
function control(label,input){const l=el('label');l.append(el('span','',label),input);return l;}
function input(value='',placeholder='',type='text'){const n=el('input');n.type=type;n.value=value;n.placeholder=placeholder;n.autocomplete='off';return n;}
function textarea(value=''){const n=el('textarea');n.value=value;n.rows=4;n.maxLength=20000;return n;}
function select(options,value=''){const n=el('select');for(const [v,t] of options)n.add(new Option(t,v));n.value=value;return n;}
function data(result){if(result.error)throw result.error;return result.data;}
async function paged(make){const rows=[];for(let offset=0;;offset+=500){const page=data(await make().range(offset,offset+499));if(!Array.isArray(page))throw Error('No se pudo leer el gestor.');rows.push(...page);if(page.length<500)return rows;}}
export function mountEntityManager({getClient,getItems,preview,openItem,errorText}){
 const $=id=>document.getElementById(id);
 const dialog=$('entity-manager'),tree=$('entity-manager-tree'),detail=$('entity-manager-detail'),search=$('entity-manager-search'),message=$('entity-manager-message');
 let creatingBrand=false,rows=[],index=new Map(),children=new Map(),expanded=new Set(),selected=null,tab='profile',dirty=false,busy=false,loadId=0,detailId=0,treeLimit=40;
 const say=text=>{message.textContent=text;};
 const client=()=>getClient();
 async function rpc(name,args){return data(await client().rpc(name,args));}
 async function materialize(keys){await rpc('materialize_inventory_entities',{p_keys:keys});}
 function guard(){return !dirty||window.confirm('¿Descartar los cambios sin guardar de esta ficha de entidad?');}
 function active(){return selected?index.get(selected):null;}
 function setBusy(value){busy=value;$('entity-manager-refresh').disabled=value;$('entity-manager-close').disabled=value;dialog.querySelectorAll('input,select,textarea,button').forEach(n=>{if(n.id!=='entity-manager-close'&&n.id!=='entity-manager-refresh'){if(value){n.dataset.wasDisabled=n.disabled?'1':'0';n.disabled=true;}else if(n.dataset.wasDisabled!==undefined){n.disabled=n.dataset.wasDisabled==='1';delete n.dataset.wasDisabled;}}});}
 async function run(action,{next=selected,success='Guardado.'}={}){
  if(busy)return;setBusy(true);say('Guardando…');
  try{const result=await action();dirty=false;creatingBrand=false;selected=typeof next==='function'?next(result):next;await refresh(false);say(success);}
  catch(error){say(errorText(error));}
  finally{setBusy(false);}
 }
 function buildIndex(){
  index=new Map(rows.map(e=>[e.entity_key,e]));children=new Map();
  for(const n of rows){const p=n.parent_key||'';if(!children.has(p))children.set(p,[]);children.get(p).push(n);}
  for(const group of children.values())group.sort((a,b)=>(a.kind==='family'?0:1)-(b.kind==='family'?0:1)||a.name.localeCompare(b.name,'es'));
 }
 function revealAncestors(key){const seen=new Set();while(key&&!seen.has(key)){seen.add(key);const n=index.get(key);if(!n)break;expanded.add(key);key=n.parent_key;}}
 function choose(key){
  if(busy||!index.has(key)||!guard())return;dirty=false;creatingBrand=false;selected=key;tab='profile';say('');revealAncestors(key);renderTree();renderDetail();
  dialog.classList.add('entity-has-selection');
 }
 function renderTree(){
  tree.replaceChildren();
  const query=search.value.trim();
  function line(n,depth,flat){
   const row=el('div','entity-tree-row');row.style.setProperty('--depth',String(depth));
   const has=(children.get(n.entity_key)||[]).length>0,open=expanded.has(n.entity_key);
   if(!flat){const toggle=button(has?(open?'▾':'▸'):'',()=>{if(busy||!has)return;if(open)expanded.delete(n.entity_key);else expanded.add(n.entity_key);renderTree();},'entity-tree-toggle');toggle.disabled=!has;toggle.setAttribute('aria-label',(open?'Contraer ':'Expandir ')+n.name);toggle.setAttribute('aria-expanded',String(open));row.append(toggle);}
   const b=button('',()=>choose(n.entity_key),'entity-tree-node');b.setAttribute('aria-current',String(selected===n.entity_key));const caption=el('span','entity-tree-caption');caption.append(el('strong','',flat?n.label:n.name));if(categoryLabel(n))caption.append(el('span','entity-tree-category',categoryLabel(n)));b.append(caption,el('small','',String(n.item_count)));b.title=n.original_label||n.label;row.append(b);tree.append(row);
  }
  if(query){
   const found=searchManagerEntities(rows,query);
   for(const n of found.slice(0,treeLimit))line(n,0,true);
   if(!found.length)tree.append(el('p','hint','Sin coincidencias.'));
   if(found.length>treeLimit)tree.append(button('Ver más ('+found.length+')',()=>{treeLimit+=40;renderTree();},'text-button'));
  }else{
   const roots=children.get('')||[];
   function branch(n,depth){line(n,depth,false);if(expanded.has(n.entity_key))for(const child of children.get(n.entity_key)||[])branch(child,depth+1);}
   for(const n of roots.slice(0,treeLimit))branch(n,0);
   if(roots.length>treeLimit)tree.append(button('Ver más marcas ('+roots.length+')',()=>{treeLimit+=40;renderTree();},'text-button'));
   if(!roots.length)tree.append(el('p','hint','Sin entidades.'));
  }
 }
 async function refresh(check=true){
  if(check&&(busy||!guard()))return;
  if(check)dirty=false;
  const seq=++loadId;
  try{
   const fresh=await paged(()=>client().from('inventory_entity_manager_catalog').select('entity_key,parent_key,kind,name,original_name,original_label,preferred_name,historical_date,description,notes,label,item_count,aliases,search_text').order('entity_key'));
   if(seq!==loadId||!dialog.open)return;
   rows=fresh;buildIndex();if(selected&&!index.has(selected))selected=null;
   $('entity-manager-total').textContent=rows.length+' entidades principales';
   if(selected)revealAncestors(selected);
   dialog.classList.toggle('entity-has-selection',Boolean(selected)||creatingBrand);renderTree();renderDetail();
  }catch(error){if(seq===loadId){say(errorText(error));if(!rows.length)tree.replaceChildren(el('p','hint','No se pudieron cargar las entidades.'));}throw error;}
 }
 function group(label){const block=el('section','entity-section');block.append(el('h3','',label));return block;}
 function picker({placeholder,find,label,onPick,multi=false}){
  const box=el('div','entity-selector'),q=input('',placeholder,'search'),results=el('div','entity-selector-results'),chosen=el('div','hint');
  q.setAttribute('aria-label',placeholder);box.append(q,chosen,results);
  const selectedItems=new Map();
  function draw(){
   results.replaceChildren();if(!q.value.trim()){chosen.textContent=selectedItems.size?selectedItems.size+' seleccionados':'';return;}
   const matches=find(q.value);
   for(const item of matches.slice(0,12)){
    const key=item.entity_key||item.id;
    const b=button(label(item),()=>{if(!multi)selectedItems.clear();if(multi&&selectedItems.has(key))selectedItems.delete(key);else selectedItems.set(key,item);draw();onPick([...selectedItems.values()]);},'');
    b.setAttribute('aria-pressed',String(selectedItems.has(key)));results.append(b);
   }
   if(!matches.length)results.append(el('span','hint','Sin resultados.'));
   chosen.textContent=selectedItems.size?(multi?selectedItems.size+' seleccionados':label([...selectedItems.values()][0])):'';
  }
  q.oninput=draw;return box;
 }
 function renderProfile(n,body){
  const form=el('form','entity-fields');const name=input(n.preferred_name,n.original_name),date=input(n.historical_date,'Año, ca. o período');
  name.maxLength=160;date.maxLength=120;const description=textarea(n.description),notes=textarea(n.notes);
  const fields=el('div','entity-form-row');fields.append(control('Nombre preferido',name),control('Fecha / período',date));
  form.append(fields,control('Descripción e historia',description),control('Notas internas',notes));
  const save=el('button','button primary','Guardar ficha');save.type='submit';form.append(save);
  form.oninput=()=>{dirty=true;};
  form.onsubmit=e=>{e.preventDefault();void run(async()=>{await materialize([n.entity_key]);const payload={entity_key:n.entity_key,preferred_name:name.value.trim(),historical_date:date.value.trim(),description:description.value.trim(),notes:notes.value.trim(),updated_at:new Date().toISOString()};const saved=data(await client().from('inventory_entity_profiles').upsert(payload,{onConflict:'entity_key'}).select('entity_key'));if(saved?.length!==1)throw Error('No se confirmó el guardado.');});};
  body.append(form);
  const hierarchy=group('Jerarquía');
  if(n.kind==='brand'||n.kind==='family'){
   const row=el('div','entity-fields'),model=input('','Nombre del nuevo modelo');model.maxLength=120;
   const categories=['Máquina de escribir','Otros tipos de máquinas','Mobiliario','Otros objetos de oficina','Cámara fotográfica','Equipo o accesorio fotográfico'];
   const category=select(categories.map(v=>[v,v]),categories[0]);category.setAttribute('aria-label','Tipo de material del modelo');
   const add=button('Crear modelo',()=>{if(!model.value.trim()||!guard())return;void run(()=>rpc('create_inventory_entity_identity',{p_kind:'model',p_name:model.value.trim(),p_parent:n.entity_key,p_category:category.value}),{next:k=>k,success:'Modelo creado.'});});
   const inline=el('div','entity-inline');inline.append(model,category,add);row.append(inline);hierarchy.append(row);
  }
  if(n.kind==='model'&&['maquina de escribir','maquinas de escribir'].includes(normalize(categoryLabel(n)))){
   const row=el('div','entity-inline'),version=input('','Nombre de la nueva versión');version.maxLength=120;
   row.append(version,button('Crear versión',()=>{if(!version.value.trim()||!guard())return;void run(()=>rpc('create_inventory_entity_identity',{p_kind:'version',p_name:version.value.trim(),p_parent:n.entity_key,p_category:null}),{next:k=>k,success:'Versión creada.'});}));hierarchy.append(row);
  }
  if(n.kind==='brand'){
   const row=el('div','entity-inline'),family=input('','Nombre de la familia');family.maxLength=160;
   const add=button('Crear familia',()=>{if(!family.value.trim()||!guard())return;void run(()=>rpc('create_inventory_entity_family',{p_brand:n.entity_key,p_name:family.value.trim()}),{next:k=>k,success:'Familia creada.'});});
   row.append(family,add);hierarchy.append(row);
  }
  if(n.kind==='model'){
   const root=entityRoot(index,n.entity_key),families=rows.filter(e=>e.kind==='family'&&entityRoot(index,e.entity_key)===root);
   const current=index.get(n.parent_key)?.kind==='family'?n.parent_key:'';
   const field=select([['','Sin familia'],...families.map(f=>[f.entity_key,f.name])],current);
   const row=el('div','entity-inline');row.append(field,button('Asignar familia',()=>{if(!guard()||field.value===current)return;void run(()=>rpc('set_inventory_entity_family',{p_model:n.entity_key,p_family:field.value||null}),{success:'Jerarquía actualizada.'});}));hierarchy.append(row);
  }
  if(n.kind==='family'){
   const root=entityRoot(index,n.entity_key);let chosen=[];
   const list=picker({placeholder:'Buscar modelo de esta marca',find:q=>searchManagerEntities(rows,q).filter(e=>e.kind==='model'&&entityRoot(index,e.entity_key)===root&&e.parent_key!==n.entity_key),label:e=>e.label,onPick:x=>{chosen=x;add.disabled=!x.length;}});
   const add=button('Incorporar modelo',()=>{if(!chosen.length||!guard())return;void run(()=>rpc('set_inventory_entity_family',{p_model:chosen[0].entity_key,p_family:n.entity_key}),{success:'Modelo incorporado.'});});add.disabled=true;hierarchy.append(list,add);
  }
  const nested=children.get(n.entity_key)||[];
  for(const child of nested){const row=el('div','entity-line');row.append(button(child.name+' · '+child.item_count,()=>choose(child.entity_key),'text-button'),el('span','hint',entityKinds[child.kind]));hierarchy.append(row);}
  if(!nested.length&&n.kind==='version')hierarchy.append(el('p','hint','Último nivel de la jerarquía.'));
  body.append(hierarchy);
  if(n.kind!=='family'){
   const aliases=group('Denominaciones equivalentes');
   aliases.append(el('p','hint','Original: '+n.original_label));
   for(const a of n.aliases||[]){const row=el('div','entity-line');row.append(el('span','',a.label),button('Separar',()=>{if(!guard()||!window.confirm('¿Separar '+a.label+'? Sus relaciones volverán a tener su alcance original.'))return;void run(()=>rpc('set_inventory_entity_alias',{p_alias:a.entity_key,p_canonical:null}),{success:'Denominación separada.'});},'text-button'));aliases.append(row);}
   let chosen=[];
   const selector=picker({placeholder:'Buscar otra denominación existente',find:q=>searchManagerEntities(aliasCandidates(rows,n),q),label:e=>e.original_label+' · '+e.item_count+' ejemplares',onPick:x=>{chosen=x;add.disabled=!x.length;}});
   const add=button('Unificar con esta entidad',()=>{if(!chosen.length||!guard())return;const a=chosen[0];if(!window.confirm('¿Unificar '+a.label+' con '+n.label+'? Compartirán ejemplares y relaciones. Los nombres originales y las fichas se conservarán.'))return;void run(()=>rpc('set_inventory_entity_alias',{p_alias:a.entity_key,p_canonical:n.entity_key}),{success:'Denominaciones unificadas.'});});add.disabled=true;aliases.append(selector,add,el('p','hint','No se modifican las fichas originales del inventario. La equivalencia se puede separar.'));body.append(aliases);
  }
 }
 async function renderMembers(n,body,seq){
  body.append(el('p','hint','Cargando ejemplares…'));
  try{
   const members=await paged(()=>client().from('inventory_entity_memberships').select('item_id').eq('entity_key',n.entity_key).order('item_id'));
   if(seq!==detailId)return;const all=new Map(getItems().map(i=>[i.id,i]));const items=members.map(x=>all.get(x.item_id)).filter(Boolean);
   const q=input('','Buscar entre los ejemplares','search'),list=el('div','entity-list');let limit=30;
   const more=button('Ver más',()=>{limit+=30;draw();},'text-button');
   const count=el('p','hint');body.replaceChildren(q,count,list,more);
   function draw(){const found=relationCandidates(items,new Set(),q.value);list.replaceChildren();count.textContent=found.length+' ejemplares';for(const item of found.slice(0,limit)){const b=button('',()=>{if(!busy)openItem(item);},'relate-row');b.append(...preview(item));list.append(b);}more.hidden=found.length<=limit;}
   q.oninput=()=>{limit=30;draw();};draw();
  }catch(error){if(seq===detailId)body.replaceChildren(el('p','hint',errorText(error)));}
 }
 async function renderRelations(n,body,seq){
  body.append(el('p','hint','Cargando relacionados…'));
  try{
   const [docs,txs,txOptions]=await Promise.all([
    paged(()=>client().from('inventory_entity_manager_documents').select('link_key,source_id,relation,kind,label,inherited').eq('entity_key',n.entity_key).order('source_id').order('link_key').order('relation')),
    paged(()=>client().from('inventory_entity_manager_research').select('link_key,text_id,relation,code,title,label,inherited').eq('entity_key',n.entity_key).order('text_id').order('link_key').order('relation')),
    paged(()=>client().from('research_texts').select('id,code,title').order('code'))
   ]);
   if(seq!==detailId)return;
   const all=new Map(getItems().map(i=>[i.id,i]));body.replaceChildren();
   const documents=group('Documentos y objetos');const list=el('div','entity-list');
   if(!docs.length)list.append(el('p','hint','Sin documentos vinculados.'));
   for(const r of docs){const item=all.get(r.source_id);if(!item)continue;const line=el('div','entity-line');const b=button('',()=>{if(!busy)openItem(item);},'relate-row');b.append(...preview(item,r.relation+' · '+(r.inherited?'Heredado de '+r.label:r.label)));line.append(b);
    if(!r.inherited)line.append(button('Quitar',()=>{if(!window.confirm('¿Quitar este vínculo?'))return;void run(()=>removeEntityLink(client(),{...r,entity_key:r.link_key}),{success:'Vínculo retirado.'});},'text-button'));list.append(line);}
   documents.append(list);
   let picked=[];const type=select(inheritableRelations.map(v=>[v,v]),'Documenta');
   const selector=picker({placeholder:'Buscar objeto por código, título o marca',find:q=>relationCandidates(getItems(),new Set(),q),label:i=>code(i)+' · '+title(i),multi:true,onPick:x=>{picked=x;add.disabled=!x.length;}});
   const add=button('Vincular objetos seleccionados',()=>{if(!picked.length)return;void run(()=>saveEntityRelations(client(),new Set(picked.map(i=>i.id)),n,type.value),{success:'Objetos vinculados.'});});add.disabled=true;documents.append(selector,control('Tipo de relación',type),add);body.append(documents);
   const research=group('Investigaciones (TX)');
   if(!txs.length)research.append(el('p','hint','Sin investigaciones vinculadas.'));
   for(const r of txs){const line=el('div','entity-line'),info=el('span','relate-info');info.append(el('strong','',r.code+' · '+r.title),el('small','',r.relation+' · '+(r.inherited?'Heredado de ':'')+r.label));line.append(info);
    if(!r.inherited)line.append(button('Quitar',()=>{if(!window.confirm('¿Quitar este vínculo con la investigación?'))return;void run(async()=>{const res=data(await client().from('inventory_entity_research_links').delete().eq('text_id',r.text_id).eq('entity_key',r.link_key).eq('relation',r.relation).select('text_id'));if(res?.length!==1)throw Error('No se confirmó la baja.');},{success:'Investigación desvinculada.'});},'text-button'));research.append(line);}
   let pickedTx=[];const txType=select(inheritableRelations.map(v=>[v,v]),'Documenta');
   const txPicker=picker({placeholder:'Buscar título o número TX',find:q=>{const words=normalize(q).trim().split(/\s+/);return txOptions.filter(t=>words.every(w=>normalize(t.code+' '+t.title).includes(w)));},label:t=>t.code+' · '+t.title,multi:true,onPick:x=>{pickedTx=x;addTx.disabled=!x.length;}});
   const addTx=button('Vincular investigaciones',()=>{if(!pickedTx.length)return;void run(async()=>{await materialize([n.entity_key]);data(await client().from('inventory_entity_research_links').upsert(pickedTx.map(t=>({text_id:t.id,entity_key:n.entity_key,relation:txType.value})),{onConflict:'text_id,entity_key,relation',ignoreDuplicates:true}));},{success:'Investigaciones vinculadas.'});});addTx.disabled=true;research.append(txPicker,control('Tipo de relación',txType),addTx);body.append(research);
  }catch(error){if(seq===detailId)body.replaceChildren(el('p','hint',errorText(error)));}
 }
 function renderDetail(){
  const seq=++detailId,n=active();detail.replaceChildren();
  if(!n){
   if(creatingBrand){detail.append(el('h2','','Nueva marca'));const form=el('form','entity-fields'),name=input('','Nombre de la marca');name.required=true;name.maxLength=120;const submit=el('button','button primary','Crear marca');submit.type='submit';form.append(control('Denominación',name),submit);form.oninput=()=>{dirty=true;};form.onsubmit=e=>{e.preventDefault();if(!name.value.trim())return;void run(()=>rpc('create_inventory_entity_identity',{p_kind:'brand',p_name:name.value.trim(),p_parent:null,p_category:null}),{next:k=>k,success:'Marca creada.'});};detail.append(form);return;}
   detail.append(el('p','hint','Elegí una marca o buscá una entidad para ver su ficha.'));return;
  }
  detail.append(el('p','entity-path',n.label),el('h2','',n.name));
  const meta=el('div','entity-count-line');meta.append(el('span','',entityKinds[n.kind]),el('span','',categoryLabel(n)||''),el('span','',n.item_count+' ejemplares'),el('span','',(n.aliases?.length||0)+' equivalencias'));detail.append(meta);
  const tabs=el('div','entity-detail-tabs');tabs.setAttribute('role','tablist');
  for(const [key,label] of [['profile','Ficha'],['items','Ejemplares'],['relations','Relacionados']]){
   const b=button(label,()=>{if(busy||tab===key||!guard())return;dirty=false;tab=key;say('');renderDetail();},'');b.setAttribute('role','tab');b.setAttribute('aria-selected',String(tab===key));tabs.append(b);
  }
  detail.append(tabs);const body=el('section');detail.append(body);
  if(tab==='profile')renderProfile(n,body);
  if(tab==='items')void renderMembers(n,body,seq);
  if(tab==='relations')void renderRelations(n,body,seq);
 }
 async function open(){
  if(dialog.open)return;creatingBrand=false;selected=null;tab='profile';dirty=false;expanded=new Set();search.value='';treeLimit=40;dialog.classList.remove('entity-has-selection');tree.replaceChildren(el('p','hint','Cargando entidades…'));detail.replaceChildren();say('');dialog.showModal();
  try{await refresh(false);}catch{}search.focus();
 }
 function close(){if(!busy&&guard()){dirty=false;loadId++;detailId++;dialog.close();}}
 $('entity-manager-close').onclick=close;
 dialog.oncancel=e=>{e.preventDefault();close();};
 $('entity-manager-back').onclick=()=>{if(busy||!guard())return;dirty=false;creatingBrand=false;selected=null;detailId++;say('');dialog.classList.remove('entity-has-selection');renderTree();renderDetail();search.focus();};
 $('entity-manager-new-brand').onclick=()=>{if(busy||!guard())return;creatingBrand=true;dirty=false;selected=null;tab='profile';say('');dialog.classList.add('entity-has-selection');renderTree();renderDetail();};
 $('entity-manager-refresh').onclick=()=>{if(!busy)void refresh().catch(()=>{});};
 search.oninput=()=>{treeLimit=40;renderTree();};
 return {open,refresh:()=>refresh().catch(()=>{})};
}
