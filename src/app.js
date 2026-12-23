import { webEligible, webSelected, webMatches, webPlan, saveWebSelection } from './web-selection.js';
import {relationTypes,relationCandidates,saveItemRelations,readItemRelations} from './item-relations.js';
import {entityKinds,inheritableRelations,entityCandidates,readEntities,saveEntityRelations,readInherited,readEntityLinks,removeEntityLink,groupInherited,readInheritedResearch} from './entity-relations.js';
import {mountEntityManager} from './entity-manager.js';
import { attachSuggestions } from './suggestions.js';
import {isTypewriter,machineDetails,typewriterForm,typewriterTypes,operatingSystems} from './machine-details.js';
import { createGuidedIntake, materialFields, materialGroup } from './guided-intake.js';
import { connect } from './data.js';
import { destinations, normalize, title, validate, csv, exportRecord, photoFiles } from './core.js';
import { compressPhoto, compressFrame } from './photos.js';
import { Camera, cameraError } from './camera.js';
import { createCropEditor, cropThumbnail, validCrop } from './photo-crop.js';
import { orderedBatchImages } from './batch.js';
import { mountBulkWorkflow } from './bulk-workflow.js';
import { unlinkedBulkEntries } from './bulk-list.js';
import { mountLabelScan } from './label-scan.js';
import { Zip, ZipPassThrough, strToU8 } from 'fflate';

const $ = selector => document.querySelector(selector);
const seriesField = document.createElement('label');
seriesField.innerHTML = 'Pertenencia<select id="inventory-series"><option value="P">Pródigo · P</option><option value="E">Externo · E</option></select>';
$('#inventory-title-field').prepend(seriesField);
const seriesFilter = document.createElement('label');
seriesFilter.className = 'sort';
seriesFilter.innerHTML = '<select aria-label="Filtrar por pertenencia" id="series-filter"><option value="">Todos los ítems</option><option value="P">Pródigo · P</option><option value="E">Externos · E</option></select>';
$('#collection-filter').closest('label').before(seriesFilter);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = {items:[],pendingBulk:[],terms:[],voids:[],destination:'',limit:24,current:null,draftId:null,photo:null,photoPath:null,photoUrl:null,crop:null,gallery:[],dirty:false,busy:false,loading:false,user:null};
const config = globalThis.PRODIGO_CONFIG;
let db;
let collectionLinks=new Map(), collectionDraft=null;
function checkedCollection(result){if(result.error)throw result.error;return result.data;}
async function loadCollections(){
  const options=checkedCollection(await db.client.from('collections').select('id,name').order('name'));
  const links=new Map();
  for(let offset=0;;offset+=500){const rows=checkedCollection(await db.client.from('collection_items').select('item_id,collection_id').order('item_id').order('collection_id').range(offset,offset+499));for(const row of rows){if(!links.has(row.item_id))links.set(row.item_id,new Set());links.get(row.item_id).add(row.collection_id);}if(rows.length<500)break;}
  collectionLinks=links;
  const select=$('#collection-filter'), previous=select.value;select.replaceChildren(new Option('Todas las colecciones',''),new Option('Sin colección','none'),...options.map(c=>new Option(c.name,c.id)));if([...select.options].some(o=>o.value===previous))select.value=previous;
}

function collectionSlug(value){
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim()
    .replace(/^coleccion(?:\s+|$)/,'').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
}
function collectionEditor(panel,draft,options){
  const selected=new Set(draft.initial);
  const chips=element('div','collection-chips'), search=element('input'), results=element('div','collection-results'), status=element('div','hint');
  search.type='search';search.autocomplete='off';search.placeholder='Buscar o crear colección…';
  search.setAttribute('aria-label','Buscar o crear colección');
  status.setAttribute('role','status');
  panel.replaceChildren(chips,search,results,status);
  function button(text,click){
    const b=element('button','',text);b.type='button';b.onclick=click;return b;
  }
  function draw(){
    chips.replaceChildren();
    for(const c of options.filter(c=>selected.has(c.id))){
      const b=button(c.name+'  ×',()=>{
        selected.delete(c.id);state.dirty=true;status.textContent='';draw();suggest();search.focus();
      });
      b.setAttribute('aria-label','Quitar '+c.name);chips.append(b);
    }
    draft.selected=selected;
  }
  function choose(c){
    selected.add(c.id);state.dirty=true;search.value='';draw();suggest();search.focus();
  }
  async function create(name,slug){
    if(draft.creating||state.busy)return;
    draft.creating=true;search.disabled=true;results.replaceChildren();status.textContent='Creando colección…';
    try{
      const {data,error}=await db.client.from('collections').insert({name,slug,is_public:false}).select('id,name,slug').single();
      if(collectionDraft!==draft)return;
      if(error){
        status.textContent=error.code==='23505'?'La colección ya existe. Volvé a abrir la ficha o probá otro nombre.':'No se pudo crear. Volvé a intentar.';
        suggest(true);return;
      }
      options.push(data);
      $('#collection-filter').add(new Option(data.name,data.id));
      choose(data);status.textContent='Colección creada. Guardá el objeto para vincularlo.';
    }catch{if(collectionDraft===draft){suggest(true);status.textContent='No se pudo confirmar la creación. Revisá la conexión.';}}
    finally{draft.creating=false;search.disabled=false;if(collectionDraft===draft)search.focus();}
  }
  function suggest(keep=false){
    results.replaceChildren();if(!keep)status.textContent='';
    const raw=search.value.trim().replace(/\s+/g,' '),slug=collectionSlug(raw);
    if(!slug)return;
    const same=options.find(c=>c.slug===slug||collectionSlug(c.name)===slug);
    const matches=options.filter(c=>!selected.has(c.id)&&(c===same||collectionSlug(c.name).includes(slug)))
      .sort((a,b)=>Number(b===same)-Number(a===same));
    for(const c of matches.slice(0,6))results.append(button('+ '+c.name,()=>choose(c)));
    if(matches.length>6)results.append(element('span','hint','Hay más resultados. Afiná la búsqueda.'));
    if(!same){
      const name='Colección '+raw.replace(/^colecci[oó]n\s+/i,'');
      const add=button('+ Crear «'+name+'»',()=>create(name,slug));
      add.className='collection-create';results.append(add);
    }else if(selected.has(same.id))status.textContent='Ya está seleccionada.';
  }
  search.oninput=e=>{e.stopPropagation();suggest();};
  search.onkeydown=e=>{
    if(e.key==='Enter'||e.key==='ArrowDown'){e.preventDefault();results.querySelector('button')?.focus();}
    if(e.key==='Escape'&&search.value){e.preventDefault();e.stopPropagation();search.value='';suggest();}
  };
  draw();
}

async function openCollections(item){
  const draft={id:state.draftId,ready:false,initial:new Set()};collectionDraft=draft;
  const panel=$('#item-collections');panel.replaceChildren(element('p','hint','Cargando colecciones…'));
  try{const [options,rows]=await Promise.all([db.client.from('collections').select('id,name,slug').order('name'),item?db.client.from('collection_items').select('collection_id').eq('item_id',item.id):Promise.resolve({data:[]})]);const available=checkedCollection(options), selected=checkedCollection(rows);if(collectionDraft!==draft)return;draft.initial=new Set(selected.map(r=>r.collection_id));collectionEditor(panel,draft,available);draft.ready=true;}catch(error){if(collectionDraft===draft)panel.replaceChildren(element('p','error','No se pudieron cargar las colecciones. Cerrá y volvé a abrir la ficha.'));}
}
async function saveCollections(id,selected){const draft=collectionDraft;if(!draft?.ready||draft.id!==id)throw Error('No se cargaron las colecciones.');const add=[...selected].filter(x=>!draft.initial.has(x));const remove=[...draft.initial].filter(x=>!selected.has(x));if(add.length){checkedCollection(await db.client.from('collection_items').upsert(add.map(collection_id=>({item_id:id,collection_id})),{onConflict:'collection_id,item_id',ignoreDuplicates:true}));}if(remove.length){checkedCollection(await db.client.from('collection_items').delete().eq('item_id',id).in('collection_id',remove));}draft.initial=selected;collectionLinks.set(id,selected);}

const derivedRequest=new URLSearchParams(location.search).get('derived');
let derivedPending=Boolean(window.opener&&/^[a-f0-9-]{36}$/.test(derivedRequest||''));
let bulkWorkflow;
let labelScan;
let batch = null;
let batchEditing = false;
let referenceUrl = null;
const inviteParams = new URLSearchParams(location.hash.slice(1));
const invitedUsername = inviteParams.get('alta');
const invitedCode = inviteParams.get('codigo');
let hasInvitation = ['aleProdigo','maxiProdigo'].includes(invitedUsername) && /^[a-f0-9]{32}$/.test(invitedCode || '');
function element(tag,className,text) {
  const node = document.createElement(tag); if (className) node.className = className;
  if (text !== undefined) node.textContent = text; return node;
}
function toast(message) {
  $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('#toast').hidden = true,5000);
}
function errorText(error) {
  if (/user already registered/i.test(error.message)) return 'Ese correo ya tiene una cuenta. Ingresá con ella o usá otro correo para esta invitación.';
  if (/signups not allowed|signup.*disabled/i.test(error.message)) return 'El alta de cuentas todavía no está habilitada. Consultá a Pródigo.';
  if (/invalid login/i.test(error.message) || error.code === 'invalid_credentials') return 'Usuario, correo o contraseña incorrectos.';
  if (error.status === 401 || /JWT expired|refresh token/i.test(error.message)) return 'La sesión venció. Ingresá nuevamente en otra pestaña y reintentá; conservá esta ficha abierta.';
  if (/fetch|network|load failed/i.test(error.message)) return 'No se pudo conectar. Conservá esta ficha abierta y volvé a intentar.';
  return error.message || 'No se pudo completar la operación.';
}
function showAuth() { $('#loading').hidden = true; $('#app').hidden = true; $('#auth').hidden = false; }
function signupMode(enabled) {
  $('#login-form').hidden = enabled; $('#signup-form').hidden = !enabled;
  if (enabled && hasInvitation) {
    $('#signup-username').value = invitedUsername; $('#signup-username').disabled = true;
    $('#signup-code').value = invitedCode; $('#signup-code-label').hidden = true;
  } else if (enabled) {
    $('#signup-username').disabled = false; $('#signup-code-label').hidden = false;
  }
}
$('#open-signup').addEventListener('click',() => signupMode(true));
$('#back-to-login').addEventListener('click',() => signupMode(false));
$('#signup-form').addEventListener('submit',async event => {
  event.preventDefault(); const form = event.currentTarget;
  if ($('#signup-submit').disabled) return;
  $('#signup-error').textContent = '';
  if ($('#signup-password').value !== $('#signup-repeat').value) { $('#signup-error').textContent = 'Las contraseñas no coinciden.'; return; }
  $('#signup-submit').disabled = true; $('#back-to-login').disabled = true;
  try {
    const result = await db.register({username:$('#signup-username').value,email:$('#signup-email').value,
      password:$('#signup-password').value,invitationCode:$('#signup-code').value});
    if (!result.session) {
      $('#login-error').textContent = 'Cuenta creada. Revisá tu correo para confirmar el acceso y después ingresá.';
      signupMode(false);
    } else {
      signupMode(false);
      try { await enterApp(); toast('Tu cuenta está lista. Ya podés cargar objetos.'); }
      catch (error) { showAuth(); $('#login-error').textContent = 'La cuenta se creó. Volvé a ingresar para cargar el inventario. '+errorText(error); }
    }
    form.reset(); hasInvitation = false; history.replaceState(null,'',location.pathname+location.search);
  } catch (error) {
    $('#signup-error').textContent = /database error saving new user/i.test(error.message)
      ? 'No se pudo completar el alta. Comprobá que el enlace siga vigente y no se haya utilizado; si persiste, consultá a Pródigo.'
      : errorText(error);
  } finally { $('#signup-submit').disabled = false; $('#back-to-login').disabled = false; }
});
async function enterApp() {
  const [snapshot,groups] = await Promise.all([db.load(),db.pendingBulkCatalog()]);
  Object.assign(state,snapshot,{pendingBulk:unlinkedBulkEntries(groups)});
  $('#member-name').textContent = snapshot.member.display_name;
  $('#auth').hidden = true; $('#loading').hidden = true; $('#app').hidden = false;
  await loadCollections(); updateCategoryFilter(); render();
  if(derivedPending&&!$('#editor').open)await openEditor();
}
async function refresh(duringSave = false) {
  if (state.loading || (state.busy && duringSave !== true)) return;
  state.loading = true; $('#refresh').disabled = true;
  try {
    const [snapshot,groups] = await Promise.all([db.load(),db.pendingBulkCatalog()]);
    Object.assign(state,snapshot,{pendingBulk:unlinkedBulkEntries(groups)});
    await loadCollections(); $('#list-error').hidden = true; updateCategoryFilter(); render();
  } catch (error) { $('#list-error').textContent = errorText(error); $('#list-error').hidden = false; }
  finally { state.loading = false; $('#refresh').disabled = false; }
}
$('#login-form').addEventListener('submit',async event => {
  event.preventDefault(); const form = event.currentTarget; $('#login-submit').disabled = true; $('#login-error').textContent = '';
  try {
    await db.login(form.elements.identity.value.trim(),form.elements.password.value);
    await enterApp(); form.reset();
  } catch (error) { $('#login-error').textContent = errorText(error); }
  finally { $('#login-submit').disabled = false; }
});
$('#logout').addEventListener('click',async () => {
  labelScan?.close();
  try { await db.logout(); picking=false;picked.clear();$('#pick-items').hidden=false;$('#pick-bar').hidden=true;$('#pick-message').hidden=true; batch = null; renderBatchControls(); state.items = []; state.pendingBulk = []; state.terms = []; state.voids = []; state.user = null; $('#items').replaceChildren(); showAuth(); }
  catch (error) { toast(errorText(error)); }
});
$('#refresh').addEventListener('click',refresh);
function updateCategoryFilter() {
  const selected = $('#category-filter').value;
  const values = [...new Set([...state.items,...state.pendingBulk].map(i => i.category))].sort((a,b) => a.localeCompare(b,'es'));
  $('#category-filter').replaceChildren(new Option('Todos los objetos',''),...values.map(v => new Option(v,v)));
  if (values.includes(selected)) $('#category-filter').value = selected;
}
function visibleItems() {
  const query=normalize($('#search').value.trim()),category=$('#category-filter').value;
  const label=$('#label-filter').value;
  const visible=[...state.items,...state.pendingBulk].filter(item=>{
    if(state.destination&&item.destination!==state.destination)return false;
    if(category&&item.category!==category)return false;
    if(!webMatches(item,$('#web-filter').value))return false;
    const series=$('#series-filter').value;
    if(series && !activeCode(item)?.startsWith(series)) return false;
    const collection=$('#collection-filter').value, memberships=collectionLinks.get(item.id);if(collection==='none'&&memberships?.size)return false;if(collection&&collection!=='none'&&!memberships?.has(collection))return false;
    if(label==='done'&&(!item.label_confirmed_at||item.isBulkUnlinked))return false;
    if(label==='pending'&&item.label_confirmed_at)return false;
    if(label==='unlinked'&&!item.isBulkUnlinked)return false;
    return !query||normalize([
      item.code,item.alternate_code,item.category,item.brand,item.model,item.manufacture_date,
      item.original_number,item.type,item.notes,item.original_filename,
      item.catalog_source?.collection_name,
      JSON.stringify(item.catalog_source?.record||{}),
      destinations[item.destination], item.guided_details?.group, ...Object.values(item.guided_details?.fields ?? {})
    ].join(' ')).includes(query);
  });
  const sort=$('#sort').value;
  if(sort==='year-asc'||sort==='year-desc'){
    const year=item=>{const match=String(item.manufacture_date||'').match(/\b\d{4}\b/);return match?Number(match[0]):null;};
    return visible.sort((a,b)=>{
      const ay=year(a),by=year(b);
      if(ay===null||by===null)return ay===by?Number(a.number||0)-Number(b.number||0):ay===null?1:-1;
      return (sort==='year-asc'?ay-by:by-ay)||Number(a.number||0)-Number(b.number||0);
    });
  }
  if(sort==='brand')return visible.sort((a,b)=>
    (a.brand||'').localeCompare(b.brand||'','es')
    ||(a.model||'').localeCompare(b.model||'','es')
    ||(a.original_filename||'').localeCompare(b.original_filename||'','es')
    ||Number(a.number||0)-Number(b.number||0));
  const order=(a,b)=>{
    if(a.isBulkUnlinked!==b.isBulkUnlinked)return a.isBulkUnlinked?-1:1;
    if(a.isBulkUnlinked&&b.isBulkUnlinked)
      return (b.created_at||'').localeCompare(a.created_at||'')
        ||(a.original_filename||'').localeCompare(b.original_filename||'','es');
    return Number(b.number)-Number(a.number);
  };
  visible.sort(order);
  return sort==='old'?[...visible].reverse():visible;
}

const picked=new Set(), pickDialog=$('#pick-dialog');
let picking=false, assigning=false, targetCollection=null;
let relating=false,relationTarget=null,relationLimit=24,relationSelection=new Set();
function activeCode(item){return item?.current_code || item?.code;}
function previousCode(item){return item?.alternate_code && (item.current_code===item.code?item.alternate_code:item.code);}
function seriesExport(item){return item.current_code?{...item,origin_code:item.code,previous_code:previousCode(item),code:activeCode(item)}:item;}
$('#pick-items').textContent='Seleccionar';
const changeSeries=element('button','button secondary','Cambiar pertenencia');
changeSeries.type='button';
$('#pick-relate').before(changeSeries);
const seriesModal=element('dialog','confirm-dialog');
seriesModal.setAttribute('aria-label','Cambiar pertenencia');
seriesModal.style.maxHeight='90dvh';seriesModal.style.overflow='auto';
seriesModal.innerHTML=`<h2>Cambiar pertenencia</h2>
<p id="series-total"></p>
<label>Nueva pertenencia<select id="series-to"><option value="E">Externo · E</option><option value="P">Pródigo · P</option></select></label>
<p id="series-status" role="status"></p>
<div id="series-list" style="max-height:34dvh;overflow:auto;line-height:1.65"></div>
<p>El código anterior queda reservado y se puede buscar en el inventario. Las etiquetas físicas no cambian.</p>
<div class="pick-actions"><button type="button" class="button secondary" id="series-cancel">Cancelar</button><button type="button" class="button primary" id="series-save" disabled>Confirmar</button></div>`;
document.body.append(seriesModal);
let seriesIds=[],proposal=[],requestId=0,sending=false;
const targetSeries=$('#series-to'),seriesSave=$('#series-save'),seriesStatus=$('#series-status');
function seriesCall(confirm){
  return db.client.rpc('inventory_change_series',{p_ids:seriesIds,p_target:targetSeries.value,p_confirm:confirm}).then(checkedCollection);
}
async function previewSeries(){
  const request=++requestId;
  seriesSave.disabled=true;proposal=[];
  const list=$('#series-list');list.replaceChildren();seriesStatus.textContent='Calculando numeración…';
  try{
    const plan=await seriesCall(null);
    if(request!==requestId)return;
    const items=new Map(state.items.map(i=>[i.id,i])),visible=new Set(visibleItems().map(i=>i.id));
    for(const row of plan){
      const i=items.get(row.id);
      if(!i||i.revision!==row.revision)throw Error('Actualizá el inventario antes de continuar.');
      const line=element('div');
      line.append(element('strong','',row.before+' → '+row.after),document.createTextNode(' · '+title(i)+(visible.has(i.id)?'':' · Fuera del filtro')));
      list.append(line);
    }
    proposal=plan;
    seriesStatus.textContent=plan.length+' cambios · '+(seriesIds.length-plan.length)+' sin cambios';
    seriesSave.disabled=!plan.length;
  }catch(err){if(request===requestId)seriesStatus.textContent=err.message;}
}
changeSeries.onclick=()=>{
  if(!picked.size||assigning||sending)return;
  seriesIds=[...picked];$('#series-total').textContent=$('#pick-count').textContent;
  targetSeries.value=state.items.some(i=>picked.has(i.id)&&activeCode(i).startsWith('P'))?'E':'P';
  seriesModal.showModal();previewSeries();
};
targetSeries.onchange=previewSeries;
$('#series-cancel').onclick=()=>seriesModal.close();
seriesModal.oncancel=e=>{if(sending)e.preventDefault();};
seriesSave.onclick=async()=>{
  if(!proposal.length||sending)return;
  sending=seriesSave.disabled=targetSeries.disabled=$('#series-cancel').disabled=true;
  seriesStatus.textContent='Guardando cambios…';
  try{
    const rows=await seriesCall(proposal);
    const changes=new Map(rows.map(row=>[row.id,row]));
    for(const item of state.items){
      const row=changes.get(item.id);if(!row)continue;
      item.alternate_code??=row.after;item.current_code=row.after;item.revision=row.revision+1;
    }
    seriesModal.close();pickMode(false);toast('Pertenencia actualizada · '+rows.length+' ítems');
    await refresh();
  }catch(err){seriesStatus.textContent=err.message+' Cerrá y volvé a revisar la selección.';}
  finally{sending=targetSeries.disabled=$('#series-cancel').disabled=false;}
};
function pickUpdate(rows=visibleItems()){
  const eligible=rows.filter(i=>!i.isBulkUnlinked);
  const outside=picked.size-eligible.filter(i=>picked.has(i.id)).length;
  $('#pick-count').textContent=picked.size+' seleccionados'+(outside?' · '+outside+' fuera del filtro':'');
  $('#pick-all').textContent='Sumar resultados ('+eligible.length+')';
  $('#pick-all').disabled=!eligible.length;
  $('#pick-web').disabled=!webPlan(state.items,picked).eligible.length;
  $('#pick-relate').disabled=changeSeries.disabled=$('#pick-add').disabled=$('#pick-clear').disabled=!picked.size;
  for(const card of $$('#items [data-pick]')){
    const selected=picked.has(card.dataset.pick);
    card.setAttribute('aria-pressed',String(selected));
    card.querySelector('.card-edit').textContent=selected?'Seleccionado':'Seleccionar';
  }
}
function pickMode(on){
  picking=on;picked.clear();
  $('#pick-items').hidden=on;$('#pick-bar').hidden=!on;$('#pick-message').hidden=true;
  render();
}
$('#pick-items').onclick=()=>pickMode(true);
$('#pick-end').onclick=()=>pickMode(false);
$('#pick-all').onclick=()=>{
  for(const item of visibleItems())if(!item.isBulkUnlinked)picked.add(item.id);
  pickUpdate();
};
$('#pick-clear').onclick=()=>{picked.clear();pickUpdate();};
function pickOptions(){
  const list=$('#pick-options'), q=collectionSlug($('#pick-search').value);
  list.replaceChildren();targetCollection=null;$('#pick-save').disabled=true;$('#pick-confirm').textContent='';
  const matches=Array.from($('#collection-filter').options).filter(o=>o.value&&o.value!=='none'&&collectionSlug(o.text).includes(q));
  for(const o of matches.slice(0,6)){
    const b=element('button','',o.text);b.type='button';b.setAttribute('aria-pressed','false');
    b.onclick=()=>{
      targetCollection={id:o.value,name:o.text};
      for(const entry of list.querySelectorAll('button'))entry.setAttribute('aria-pressed',String(entry===b));
      const n=[...picked].filter(id=>collectionLinks.get(id)?.has(o.value)).length;
      $('#pick-confirm').textContent=o.text+' · '+(picked.size-n)+' para sumar · '+n+' ya asignados';
      $('#pick-save').disabled=n===picked.size;
    };
    list.append(b);
  }
  if(!matches.length||matches.length>6)list.append(element('p','hint',matches.length?'Escribí para ver otras colecciones.':'Sin coincidencias.'));
}
$('#pick-search').oninput=pickOptions;
$('#pick-add').onclick=()=>{
  $('#pick-summary').textContent=$('#pick-count').textContent+'. Se mantienen las demás colecciones.';
  $('#pick-search').value='';pickOptions();pickDialog.showModal();$('#pick-search').focus();
};
$('#pick-cancel').onclick=()=>pickDialog.close();
pickDialog.oncancel=e=>{if(assigning)e.preventDefault();};
$('#pick-save').onclick=async()=>{
  if(assigning||!targetCollection||!picked.size)return;
  const {id:collection_id,name}=targetCollection;
  const rows=[...picked].map(item_id=>({item_id,collection_id}));
  assigning=true;
  const controls=pickDialog.querySelectorAll('input,button');
  controls.forEach(c=>c.disabled=true);
  $('#pick-confirm').textContent='Asignando…';
  try{
    checkedCollection(await db.client.from('collection_items').upsert(rows,{onConflict:'collection_id,item_id',ignoreDuplicates:true}));
    for(const {item_id} of rows){
      if(!collectionLinks.has(item_id))collectionLinks.set(item_id,new Set());
      collectionLinks.get(item_id).add(collection_id);
    }
    pickDialog.close();pickMode(false);
    $('#pick-message').textContent='Asignación confirmada · '+name+' · '+rows.length+' ítems seleccionados.';
    $('#pick-message').hidden=false;
  }catch(error){
    $('#pick-confirm').textContent='No se pudo confirmar la asignación. Podés reintentar sin duplicar vínculos. '+errorText(error);
  }finally{assigning=false;controls.forEach(c=>c.disabled=false);}
};

const webDialog=$('#web-dialog');
let webSending=false, webSelection=[];
function webApplyRows(rows){
  const changes=new Map(rows.map(row=>[row.id,row]));
  state.items=state.items.map(item=>changes.has(item.id)?{...item,...changes.get(item.id)}:item);
  if(state.current&&changes.has(state.current.id))state.current={...state.current,...changes.get(state.current.id)};
}
$('#pick-web').onclick=()=>{
  if(webSending||assigning||sending||relating)return;
  const plan=webPlan(state.items,picked);
  if(!plan.eligible.length)return;
  webSelection=plan.eligible;
  $('#web-summary').textContent=plan.eligible.length+' ítems de Museo · '+plan.marked+' ya marcados Web'+(plan.excluded?' · '+plan.excluded+' fuera de Museo (no se modificarán)':'')+'.';
  $('#web-message').textContent='La selección prepara el catálogo estático; no publica los objetos.';
  $('#web-add').disabled=plan.eligible.length===plan.marked;
  $('#web-remove').disabled=!plan.marked;
  webDialog.showModal();
};
$('#web-cancel').onclick=()=>webDialog.close();
webDialog.oncancel=e=>{if(webSending)e.preventDefault();};
async function applyWebSelection(selected){
  if(webSending)return;
  webSending=true;
  const controls=[...webDialog.querySelectorAll('button')];
  controls.forEach(c=>c.disabled=true);
  $('#web-message').textContent='Guardando…';
  try{
    const rows=await saveWebSelection(db.client,webSelection,selected);
    webApplyRows(rows);webDialog.close();pickMode(false);
    $('#pick-message').textContent=(selected?'Marcados Web: ':'Retirados de Web: ')+rows.length+' ítems.';
    $('#pick-message').hidden=false;
  }catch(error){$('#web-message').textContent=errorText(error)+' Si cambió una ficha, actualizá el inventario.';}
  finally{
    webSending=false;$('#web-cancel').disabled=false;
    $('#web-add').disabled=webSelection.every(webSelected);
    $('#web-remove').disabled=!webSelection.some(webSelected);
  }
}
$('#web-add').onclick=()=>applyWebSelection(true);
$('#web-remove').onclick=()=>applyWebSelection(false);

const relateDialog=$('#relate-dialog');
let relationScope='item', relationEntities=[], relationLoad=0, relationLoading=false, relationLoadError='', relationFromEditor=false;
function populateRelationTypes(){
  const select=$('#relate-type'),old=select.value;
  const types=relationScope==='item'?relationTypes:inheritableRelations;
  select.replaceChildren(new Option('Elegir tipo de relación',''),...types.map(v=>new Option(v,v)));
  if(types.includes(old))select.value=old;
}
populateRelationTypes();
function relationPreview(item,detail){
  const photo=element('span','relate-photo',item.photo_path?'Cargando…':'Sin foto');
  if(item.photo_path){
    const img=element('img');img.alt='';img.loading='lazy';
    const path=item.photo_path,thumb=/^[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9]{64}\.jpg$/.test(path)?path.replace(/\.jpg$/,'.webp'):null;
    (async()=>{
      let url;
      if(thumb){const {data,error}=await db.client.storage.from('inventory-thumbnails').createSignedUrl(thumb,300);if(!error)url=data.signedUrl;}
      return url||db.photoUrl(path);
    })().then(url=>{if(photo.isConnected){img.onerror=()=>{db.photoUrl(path).then(original=>{if(original!==img.src)img.src=original;else photo.textContent='Sin foto';}).catch(()=>photo.textContent='Sin foto');};img.src=url;photo.replaceChildren(img);}}).catch(()=>photo.textContent='Sin foto');
  }
  const info=element('span','relate-info');info.append(element('strong','',activeCode(item)+' · '+title(item)),element('small','',detail||[item.category,item.manufacture_date,item.original_number].filter(Boolean).join(' · ')));
  return [photo,info];
}
function relationTargetName(){return relationScope==='item'?activeCode(relationTarget):relationTarget?.label;}
function entityPreview(entity){
  const info=element('span','relate-info');
  info.append(element('strong','',entity.label),element('small','',entityKinds[entity.kind]+' · '+entity.item_count+' ejemplares actuales'+(entity.original_label&&entity.original_label!==entity.label?' · '+entity.original_label:'')));
  return [info];
}
function relationTargetPreview(target){return relationScope==='item'?relationPreview(target):entityPreview(target);}
function updateRelationConfirm(){
  const relation=$('#relate-type').value;
  const types=relationScope==='item'?relationTypes:inheritableRelations;
  $('#relate-save').disabled=relating||relationLoading||!relationTarget||!types.includes(relation);
  $('#relate-status').textContent=relationTarget&&relation?relationSelection.size+' objetos → '+relationTargetName()+' · '+relation+
    (relationScope==='item'?'':' · Se heredará en los ejemplares actuales y futuros.'):'';
}
function drawRelationResults(){
  const results=$('#relate-results');
  if(relationLoading||relationLoadError){
    results.replaceChildren();
    $('#relate-count').textContent=relationLoading?'Cargando entidades…':relationLoadError;
    $('#relate-more').hidden=true;return;
  }
  const direct=relationScope==='item';
  const matches=direct?relationCandidates(state.items,relationSelection,$('#relate-search').value):entityCandidates(relationEntities,$('#relate-search').value,relationScope);
  const visible=matches.slice(0,relationLimit);
  const key=item=>direct?item?.id:item?.entity_key;
  results.replaceChildren(...visible.map(item=>{
    const b=element('button','relate-row');b.type='button';
    b.setAttribute('aria-pressed',String(key(relationTarget)===key(item)));b.append(...relationTargetPreview(item));
    b.onclick=()=>{relationTarget=item;const row=element('div','relate-row');row.append(...relationTargetPreview(item));$('#relate-target').replaceChildren(row);$('#relate-target').hidden=false;for(const entry of results.children)entry.setAttribute('aria-pressed',String(entry===b));updateRelationConfirm();};return b;
  }));
  $('#relate-count').textContent=matches.length?'Mostrando '+visible.length+' de '+matches.length:'Sin coincidencias';
  $('#relate-more').hidden=visible.length===matches.length;
}
async function setRelationScope(scope){
  const request=++relationLoad;
  relationScope=scope;relationTarget=null;relationLimit=24;relationEntities=[];relationLoadError='';
  $('#relate-target').hidden=true;$('#relate-target').replaceChildren();
  $('#relate-search-label').textContent=scope==='item'?'Objeto de destino':entityKinds[scope]+' de destino';
  $('#relate-search').placeholder=scope==='item'?'Buscar por código, título, marca…':'Buscar marca, modelo o versión…';
  populateRelationTypes();
  relationLoading=scope!=='item';
  drawRelationResults();updateRelationConfirm();
  if(scope==='item')return;
  try{
    const entities=await readEntities(db.client,scope);
    if(request===relationLoad)relationEntities=entities;
  }catch(error){if(request===relationLoad)relationLoadError='No se pudieron cargar las entidades. Cambiá el alcance y volvé a intentar.';}
  finally{if(request===relationLoad){relationLoading=false;drawRelationResults();updateRelationConfirm();}}
}
function openRelationDialog(selected,fromEditor=false){
  if(!selected.size||relating)return;
  relationSelection=new Set(selected);relationFromEditor=fromEditor;
  $('#relate-summary').textContent=relationSelection.size+' ítems seleccionados. Elegí el alcance y el destino.';
  $('#relate-search').value='';$('#relate-type').value='';$('#relate-scope').value='item';
  relateDialog.showModal();void setRelationScope('item');$('#relate-search').focus();
}
$('#pick-relate').onclick=()=>{if(!picked.size||assigning||sending||relating)return;openRelationDialog(picked);};
$('#item-relate').onclick=()=>{if(state.current?.id&&!state.busy)openRelationDialog(new Set([state.current.id]),true);};
$('#relate-scope').onchange=()=>void setRelationScope($('#relate-scope').value);
$('#relate-search').oninput=()=>{relationLimit=24;drawRelationResults();};
$('#relate-more').onclick=()=>{relationLimit+=24;drawRelationResults();};
$('#relate-type').onchange=updateRelationConfirm;
$('#relate-cancel').onclick=()=>relateDialog.close();
relateDialog.oncancel=e=>{if(relating)e.preventDefault();};
$('#relate-save').onclick=async()=>{
  const relation=$('#relate-type').value,scope=relationScope,target=relationTarget;
  const types=scope==='item'?relationTypes:inheritableRelations;
  if(relating||relationLoading||!target||!types.includes(relation))return;
  const name=relationTargetName(),controls=[...relateDialog.querySelectorAll('input,select,button')];relating=true;controls.forEach(c=>c.disabled=true);
  $('#relate-status').textContent='Guardando relaciones…';
  try{
    const result=scope==='item'?await saveItemRelations(db.client,relationSelection,target.id,relation):await saveEntityRelations(db.client,relationSelection,target,relation);
    relateDialog.close();
    const message='Relaciones confirmadas: '+result.created+' nuevas · '+result.existing+' ya existentes · '+name+'.';
    if(relationFromEditor){void showItemRelations(state.current);toast(message);}
    else{pickMode(false);$('#pick-message').textContent=message;$('#pick-message').hidden=false;}
  }catch(error){$('#relate-status').textContent='No se pudo confirmar. Podés reintentar sin duplicar relaciones. '+errorText(error);}
  finally{relating=false;controls.forEach(c=>c.disabled=false);$('#relate-save').disabled=!relationTarget||!types.includes($('#relate-type').value);}
};
let relationRead=0;
async function showItemRelations(item){
  const request=++relationRead;
  const section=$('#item-relations-section'),panel=$('#item-relations');section.hidden=!item;panel.replaceChildren();if(!item)return;
  panel.textContent='Cargando…';
  const results=await Promise.allSettled([readItemRelations(db.client,item.id),readInherited(db.client,item.id),readEntityLinks(db.client,item.id),readInheritedResearch(db.client,item.id)]);
  if(request!==relationRead||state.current?.id!==item.id||!$('#editor').open)return;
  const items=new Map(state.items.map(i=>[i.id,i]));panel.replaceChildren();
  const [direct,inherited,links,research]=results;
  function heading(text){panel.append(element('h4','relation-group',text));}
  if(direct.status==='fulfilled'){
    const rows=direct.value.filter(row=>items.has(row.source_id===item.id?row.target_id:row.source_id));
    if(rows.length)heading('Directas');
    for(const row of rows){
      const outgoing=row.source_id===item.id,other=items.get(outgoing?row.target_id:row.source_id);
      const line=element('div','relate-row');line.append(...relationPreview(other,(outgoing?'→':'←')+' '+row.relation));panel.append(line);
    }
  }else panel.append(element('p','hint','No se pudieron consultar las relaciones directas.'));
  if(inherited.status==='fulfilled'){
    const rows=groupInherited(inherited.value).filter(row=>items.has(row.source_id));
    if(rows.length)heading('Heredadas');
    for(const row of rows){
      const line=element('div','relate-row inherited-row');
      line.append(...relationPreview(items.get(row.source_id),row.relation+' · '+row.origins.map(o=>'Por '+entityKinds[o.kind].toLowerCase()+': '+o.label).join(' / ')));
      panel.append(line);
    }
  }else panel.append(element('p','hint','No se pudieron consultar las relaciones heredadas.'));
  if(links.status==='fulfilled'){
    if(links.value.length)heading('Entidades vinculadas');
    for(const row of links.value){
      const line=element('div','relate-row entity-link-row'),info=element('span','relate-info');
      info.append(element('strong','',row.label),element('small','',entityKinds[row.kind]+' · '+row.relation+' · Heredable'));
      const remove=element('button','text-button','Quitar');remove.type='button';
      remove.onclick=async()=>{
        if(!window.confirm('¿Quitar este vínculo con '+row.label+'? Dejará de heredarse en todos sus ejemplares.'))return;
        remove.disabled=true;
        try{await removeEntityLink(db.client,row);if(state.current?.id===item.id)void showItemRelations(item);}
        catch(error){remove.disabled=false;toast(errorText(error));}
      };
      line.append(info,remove);panel.append(line);
    }
  }else panel.append(element('p','hint','No se pudieron consultar las entidades vinculadas.'));
  if(research.status==='fulfilled'){
    const rows=groupInherited(research.value.map(r=>({...r,source_id:r.text_id})));
    if(rows.length)heading('Investigaciones heredadas');
    for(const row of rows){const first=row.origins[0],info=element('span','relate-info');info.append(element('strong','',first.code+' · '+first.title),element('small','',row.relation+' · '+row.origins.map(o=>o.label).join(' / ')));const line=element('div','relate-row inherited-row');line.append(info);panel.append(line);}
  }else panel.append(element('p','hint','No se pudieron consultar las investigaciones heredadas.'));
  if(!panel.children.length)panel.textContent='Sin relaciones.';
}

const entityManager=mountEntityManager({getClient:()=>db.client,getItems:()=>state.items,preview:relationPreview,openItem:item=>openEditor(item),errorText});
$('#entity-manager-open').onclick=()=>void entityManager.open();
$('#editor').addEventListener('close',()=>{if($('#entity-manager').open)void entityManager.refresh();});
function render() {
  const all=[...state.items,...state.pendingBulk];
  $('#count-total').textContent=all.length;
  $('#count-unlabeled').textContent=all.filter(i=>!i.label_confirmed_at).length;
  $('#count-labeled').textContent=state.items.filter(i=>Boolean(i.label_confirmed_at)).length;
  $('#count-bulk-unlinked').textContent=state.pendingBulk.length;
  $('#count-voids').textContent=state.voids.length;
  for(const key of Object.keys(destinations)) $(
    `#count-${key}`).textContent=all.filter(i=>i.destination===key).length;
  $('#web-filter').querySelector('option[value=selected]').textContent='Web · '+state.items.filter(webSelected).length;
  const visible=visibleItems();$('#result-count').textContent=visible.length;
  $('#items').replaceChildren(...visible.slice(0,state.limit).map(card));
  $('#empty').hidden=all.length>0;
  $('#no-results').hidden=!all.length||visible.length>0;
  if(picking){
    const valid=new Set(state.items.map(i=>i.id));
    for(const id of picked)if(!valid.has(id))picked.delete(id);
    pickUpdate(visible);
  }
  $('#more-items').hidden=visible.length<=state.limit;
  $('#footer-count').textContent=`${state.items.length} fichas numeradas · ${state.pendingBulk.length} fotografías en lote pendientes de asociación`;
}
function card(item) {
  const unlinked=Boolean(item.isBulkUnlinked);
  const label=unlinked?'En lote · Sin número':item.label_confirmed_at?'Etiquetado':'Sin etiquetar';
  const button=element('button','card'+(unlinked?' card-unlinked':''));
  button.type='button';
  button.setAttribute('aria-label',unlinked
    ?`Abrir fotografía de lote ${item.original_filename}`
    :`Editar ${activeCode(item)}, ${title(item)}`);
  const picture=element('div','card-image'),img=element('img');
  img.alt=title(item);img.loading='lazy';
  if (item.photo_path) picture.append(cropThumbnail(img,item.photo_crop));
  else picture.append(element('span','card-no-photo','Sin foto'));
  if(webSelected(item))picture.append(element('span','web-chip','Web'));
  picture.append(element('span',`label-chip ${unlinked?'unlinked':item.label_confirmed_at?'labeled':'pending'}`,label));
  if (item.photo_path) db.photoUrl(item.photo_path).then(url=>{
    if(button.isConnected)img.src=url;
  }).catch(()=>{img.alt='Foto no disponible. Probá Actualizar.';});
  const body=element('div','card-body');
  const machineForm=isTypewriter(item.category)?typewriterForm(item):null;
  body.append(element('span','card-code',unlinked?'SIN N.º ASOCIADO':activeCode(item)?.startsWith('E') ? activeCode(item)+' · Externo' : activeCode(item)),
    element('h3','',title(item)),
    element('p','card-meta',[
      item.category,item.manufacture_date,machineForm?.fields.Tipo,machineForm?machineForm.version:item.type,
      item.original_number&&`N.º ${item.original_number}`
    ].filter(Boolean).join(' · ')));
  const bottom=element('div','card-bottom');
  bottom.append(element('span',`badge ${item.destination}`,destinations[item.destination] || 'Sin destino'),
    element('span','card-edit',unlinked?'Abrir lote ↗':'Editar ficha ↗'));
  if(item.catalog_source?.collection_name)
    body.append(element('span','catalog-source-chip',item.catalog_source.collection_name));
  if(unlinked)body.append(element('span','catalog-source-chip',
    `Rango reservado P${String(item.bulkRange.start).padStart(6,'0')}–P${String(item.bulkRange.end).padStart(6,'0')}`));
  body.append(bottom);button.append(picture,body);
  if(picking){
    button.disabled=unlinked;
    button.querySelector('.card-edit').textContent=unlinked?'Sin número':'Seleccionar';
    button.setAttribute('aria-label',unlinked?'Pendiente de inventario':'Seleccionar '+activeCode(item)+' '+title(item));
    if(!unlinked){
      button.dataset.pick=item.id;
      button.onclick=()=>{if(picked.has(item.id))picked.delete(item.id);else picked.add(item.id);pickUpdate();};
    }
    return button;
  }
  button.addEventListener('click',()=>unlinked
    ?bulkWorkflow?.openBatchFromCatalog(item.bulkBatchId,item.id)
    :openEditor(item));
  return button;
}
for (const id of ['search','sort','category-filter','label-filter','collection-filter','series-filter','web-filter']) $(`#${id}`).addEventListener(id === 'search' ? 'input' : 'change',() => { state.limit = 24; render(); });
$$('.filter').forEach(button => button.addEventListener('click',() => {
  state.destination = button.dataset.destination; state.limit = 24;
  $$('.filter').forEach(b => { b.classList.toggle('active',b === button); b.setAttribute('aria-pressed',b === button); }); render();
}));
$('#reset-filters').addEventListener('click',() => { $('#search').value = ''; $('#category-filter').value = ''; $('#collection-filter').value=''; $('#series-filter').value=''; $('#web-filter').value=''; $('#label-filter').value = 'all'; $('.filter[data-destination=""]').click(); });
$('#show-unlabeled').addEventListener('click',() => { $('#label-filter').value = 'pending'; state.limit = 24; render(); document.querySelector('.collection').scrollIntoView({behavior:'smooth',block:'start'}); });
$('#show-bulk-unlinked').addEventListener('click',() => {
  $('#label-filter').value='unlinked';
  state.limit=24;render();
  document.querySelector('.collection').scrollIntoView({behavior:'smooth',block:'start'});
});
$('#more-items').addEventListener('click',() => { state.limit += 24; render(); });
$('#show-voids').addEventListener('click',() => {
  const list = $('#void-history-list');
  list.replaceChildren();
  const records = [...state.voids].sort((a,b) => b.number - a.number);
  if (!records.length) list.append(element('p','hint','Todavía no hay números anulados desde que se activó el historial.'));
  for (const record of records) {
    const row = element('article','void-history-row');
    row.append(element('strong','',record.code));
    const old = record.snapshot || {};
    row.append(element('span','',title(old)));
    row.append(element('p','',record.reason));
    row.append(element('small','',new Date(record.voided_at).toLocaleString('es-AR')));
    list.append(row);
  }
  $('#void-history').showModal();
});
$('#close-void-history').addEventListener('click',() => $('#void-history').close());

const thumbnailSizes = ['tiny','small','medium','large'];
function setThumbnailSize(value) {
  const size = thumbnailSizes.includes(value) ? value : 'small';
  $('#items').dataset.size = size;
  $('#thumbnail-size').value = size;
  try { localStorage.setItem('prodigo-thumbnail-size',size); } catch {}
}
let savedThumbnailSize;
try { savedThumbnailSize = localStorage.getItem('prodigo-thumbnail-size'); } catch {}
setThumbnailSize(savedThumbnailSize);
$('#thumbnail-size').addEventListener('change',event => setThumbnailSize(event.target.value));

const combos = ['category','brand','model','type'];
function comboValue(field) { return $(`#${field}-input`).value.trim(); }
function optionsFor(field) {
  const category = comboValue('category'), brand = comboValue('brand');
  if(field==='type'&&isTypewriter(category)){
    return state.items.filter(item=>isTypewriter(item.category)).map(item=>typewriterForm(item).version).filter(Boolean);
  }
  return state.terms.filter(t => t.kind === field && (field === 'category' || normalize(t.category) === normalize(category))
    && (field !== 'model' || normalize(t.parent_name) === normalize(brand))).map(t => t.name);
}
function updateModelAvailability() {
  const model = $('#model-input');
  model.disabled = !intake.active && !state.current?.guided_details && !comboValue('brand');
  $('#model-help').textContent = model.disabled ? 'Elegí una marca para habilitar el modelo.' : '';
}
const closeSuggestions = {};
const committedTerms = {};
function fillCombo(field,value = '') {
  const known = optionsFor(field).find(option => normalize(option) === normalize(value));
  $(`#${field}-input`).value = known || value;
  committedTerms[field] = normalize(known || value);
  closeSuggestions[field]();
  if (field === 'model') updateModelAvailability();
}
for (const field of combos) {
  const input = $(`#${field}-input`);
  closeSuggestions[field] = attachSuggestions(input,$(`#${field}-suggestions`),() => optionsFor(field));
  input.addEventListener('change',() => {
    const previous = committedTerms[field];
    fillCombo(field,comboValue(field));
    if (previous !== committedTerms[field]) {
      if (field === 'category') {
        fillCombo('brand'); fillCombo('model'); fillCombo('type');
        renderMaterialFields(detailValues());
      }
      if (field === 'brand') fillCombo('model');
    }
    state.dirty = true;
  });
}
const standardMaterialFields = {
  brand:'[data-field="brand"]', model:'[data-field="model"]',
  date:'#date-field', number:'#number-field', type:'[data-field="type"]',
};
function detailValues() {
  return Object.fromEntries($$('#inventory-title, #guided-details input, #guided-details select')
    .map(input => [input.dataset.intakeField,input.value.trim()])
    .filter(([name,value]) => value || name==='Tipo' || name==='Distribución del teclado' || name==='Sistema de funcionamiento'));
}
function renderMaterialFields(saved = {}) {
  $('#inventory-title').value = saved.Título ?? $('#inventory-title').value;
  const category = comboValue('category');
  const fields = materialFields(category);
  const machine=isTypewriter(category);
  $('[for=type-input]').textContent = machine ? 'Versión' : 'Tipo';
  $('#number-label').textContent=machine?'Número de serie':'Numeración original';
  if(machine)saved=machineDetails(saved);
  const details = $('#guided-details');
  details.classList.toggle('machine-details',machine);
  const onlyMaterial = intake.active || Boolean(state.current?.guided_details);
  $('[data-field="category"]').closest('section').hidden = intake.active && Boolean(intake.material);
  for (const [key,selector] of Object.entries(standardMaterialFields)) {
    const control = $(selector);
    const wrapper = ['date','number'].includes(key) ? control : control.closest('section');
    const existingValue = key === 'date' || key === 'number' ? control.querySelector('input').value : comboValue(key);
    wrapper.hidden = onlyMaterial && !fields.includes(key) && !existingValue;
  }
  const extra = onlyMaterial || materialGroup(category)
    ? fields.filter(field => !Object.hasOwn(standardMaterialFields,field)) : [];
  details.replaceChildren(...[...new Set([...extra,...Object.keys(saved)])].filter(name => name !== 'Título').map((name,index) => {
    const machineLabels = {'País':'País de fabricación'};
    const label = element('label','',machine ? machineLabels[name] ?? name : name);
    const fixedSystem=machine&&name==='Sistema de funcionamiento';
    const input = element(fixedSystem?'select':'input');
    if(fixedSystem){
      for(const value of ['',...operatingSystems,...(saved[name]&&!operatingSystems.includes(saved[name])?[saved[name]]:[])]){
        const option=element('option','',value||'Sin especificar');option.value=value;input.append(option);
      }
    }
    input.value = saved[name] ?? '';
    input.maxLength = 240;
    input.dataset.intakeField = name;
    if(machine&&['Distribución del teclado','Versión / país (dato anterior)'].includes(name)){
      // Keep cataloguer data even though keyboard layout is not an intake field.
      input.type='hidden';
      return input;
    }
    input.id = `material-field-${index}`;
    label.htmlFor = input.id;
    const field = element('div','combo');
    const list = element('div','field-suggestions');
    list.id = `${input.id}-suggestions`;
    field.append(label,input);
    if(fixedSystem)return field;
    field.append(list);
    if(machine&&name==='Tipo') input.placeholder='Portátil, Escritorio…';
    attachSuggestions(input,list,() => [
      ...(machine&&name==='Tipo'?typewriterTypes:[]),
      ...state.items.filter(item => machine?isTypewriter(item.category):normalize(item.category)===normalize(category))
        .map(item => (machine?typewriterForm(item).fields:item.guided_details?.fields)?.[name]).filter(value => typeof value === 'string' && value)
    ]);
    return field;
  }));
  details.hidden = !details.children.length;
}
const intake = createGuidedIntake({$,onMaterial(material) {
  const current = comboValue('category');
  if (material !== current) {
    $('#original-number').value = '';
    for (const field of combos) fillCombo(field,field === 'category' ? material : '');
    state.dirty = true;
  }
  renderMaterialFields(material === current ? detailValues() : {});
}});
function values() {
  return {category:comboValue('category'),brand:comboValue('brand'),model:comboValue('model'),type:comboValue('type'),
    manufacture_date:$('#manufacture-date').value.trim(),original_number:$('#original-number').value.trim(),destination:$('#item-form').elements.destination.value,notes:$('#notes').value.trim()};
}
function clearExtraPhotos() {
  for (const photo of state.gallery) if (photo.url) URL.revokeObjectURL(photo.url);
  state.gallery = [];
  $('#extra-photos-list').replaceChildren();
}
function updateExtraPhotoControls() {
  $('#add-extra-photos').disabled = state.busy;
  $('#extra-photos-count').textContent = `${state.gallery.length} adicionales`;
}
function renderExtraPhotos() {
  $('#extra-photos-list').replaceChildren(...state.gallery.map((photo,index) => {
    const card = element('div','extra-photo');
    const link = element('a');
    link.target = '_blank';
    link.rel = 'noopener';
    const image = element('img');
    image.alt = `Foto adicional ${index + 1}`;
    link.append(image);
    const show = url => { image.src = url; link.href = url; };
    if (photo.url) show(photo.url);
    else db.photoUrl(photo.path).then(url => { if (card.isConnected) show(url); })
      .catch(() => { image.alt = 'Foto no disponible'; });
    const principal = element('button','text-button','Hacer principal');
    principal.type = 'button';
    principal.disabled = state.busy;
    principal.setAttribute('aria-label',`Usar foto adicional ${index + 1} como principal`);
    principal.addEventListener('click',() => makePrincipal(index));
    const remove = element('button','text-button','Quitar');
    remove.type = 'button';
    remove.disabled = state.busy;
    remove.setAttribute('aria-label',`Quitar foto adicional ${index + 1}`);
    remove.addEventListener('click',() => {
      if (state.busy) return;
      state.gallery.splice(index,1);
      if (photo.url) URL.revokeObjectURL(photo.url);
      state.dirty = true;
      renderExtraPhotos();
      $('#add-extra-photos').focus();
    });
    card.append(link,principal,remove);
    return card;
  }));
  updateExtraPhotoControls();
}

async function makePrincipal(index) {
  if (state.busy) return;
  const selected = state.gallery[index];
  if (!selected) return;
  busy(true);
  $('#form-error').textContent = '';
  try {
    const preview = selected.url ?? await db.photoUrl(selected.path);
    const previous = state.photo
      ? {blob:state.photo,url:state.photoUrl,crop:state.crop}
      : state.photoPath ? {path:state.photoPath,crop:state.crop} : null;
    state.gallery.splice(index,1,...(previous ? [previous] : []));
    state.photo = selected.blob ?? null;
    state.photoPath = selected.path ?? null;
    state.photoUrl = selected.url ?? null;
    state.crop = selected.crop ?? null;
    showPhoto(preview);
    state.dirty = true;
    $('#photo-status').textContent = 'Foto principal seleccionada. Guardá la ficha para confirmar el cambio.';
  } catch (error) { $('#form-error').textContent = errorText(error); }
  finally { busy(false); renderExtraPhotos(); }
}

$('#add-extra-photos').addEventListener('click',() => $('#extra-photos-input').click());
$('#extra-photos-input').addEventListener('change',async event => {
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length || state.busy) return;
  busy(true);
  $('#form-error').textContent = '';
  try {
    for (const file of files) {
      const blob = await compressPhoto(file);
      state.gallery.push({blob,url:URL.createObjectURL(blob)});
      state.dirty = true;
    }
  } catch (error) { $('#form-error').textContent = errorText(error); }
  finally { busy(false); renderExtraPhotos(); }
});

function renderCatalogSource(item) {
  const panel=$('#catalog-source-section');
  const source=item?.catalog_source;
  const record=source?.record;
  panel.hidden=source?.system!=='prodigo-catalogador'||!record;
  panel.open=false;
  const details=$('#catalog-source-details');
  details.replaceChildren();
  if(panel.hidden)return;
  $('#catalog-source-collection').textContent=source.collection_name||'';
  const terms=[
    ['Colección',source.collection_name],
    ['Archivo original',source.original_filename],
    ['N.º original',record.number],
    ['Identificador',record.identifier],
    ['Autor / fotógrafo',record.author],
    ['Fecha',record.date],
    ['Tipo de imagen',record.kind],
    ['Tipo de retrato',record.portrait],
    ['Encuadre',record.frame],
    ['Posición',record.direction],
    ['Ambiente',record.environment],
    ['Color',record.color],
    ['Firma',record.signature],
    ['Descripción de firma',source.signature_label],
    ['Personas',record.people],
    ['Personas identificadas',record.identifiedPeople],
    ['Objetos',record.objects],
    ['Destacados',record.highlights],
    ['Notas',record.notes]
  ];
  const dl=element('dl','catalog-source-list');
  for(const [name,value] of terms) {
    const label=Array.isArray(value)?value.join(', '):typeof value==='object'&&value
      ?JSON.stringify(value):String(value??'');
    if(!label.trim())continue;
    dl.append(element('dt','',name),element('dd','',label));
  }
  details.append(dl);
  const parts=Array.isArray(source.parts)?source.parts:[];
  if(parts.length) {
    details.append(element('h4','',`Imágenes vinculadas (${parts.length})`));
    for(const part of parts) {
      const info=element('div','catalog-source-part');
      info.append(element('strong','',`${part.record?.side||'Otra parte'} · ${part.original_filename||''}`));
      for(const key of ['number','date','notes']) {
        if(part.record?.[key])info.append(element('p','',`${key==='number'?'N.º original':key==='date'?'Fecha':'Notas'}: ${part.record[key]}`));
      }
      details.append(info);
    }
  }
  details.append(element('p','hint','Estos datos proceden de una copia de la ficha del catalogador. Las modificaciones posteriores del catalogador no se sincronizan automáticamente.'));
}

function saveLabel() { return state.current ? 'Guardar cambios' : 'Guardar objeto'; }
function renderLabelControls() {
  const item = state.current;
  $('#label-panel').hidden = !item;
  if (!item) return;
  $('#label-status').textContent = item.label_confirmed_at
    ? `Etiqueta confirmada · ${new Date(item.label_confirmed_at).toLocaleDateString('es-AR')}`
    : 'Pendiente de etiqueta física';
  $('#label-status').classList.toggle('confirmed',Boolean(item.label_confirmed_at));
  $('#label-toggle').textContent = item.label_confirmed_at ? 'Revertir confirmación' : 'Confirmar etiqueta colocada';
}
$('#label-toggle').addEventListener('click',async () => {
  if (!state.current || state.busy) return;
  if (state.dirty) { toast('Guardá los cambios de la ficha antes de confirmar la etiqueta.'); return; }
  const previous = state.current;
  busy(true);
  try {
    const saved = await db.setLabel({id:previous.id,revision:previous.revision,labeled:!previous.label_confirmed_at});
    state.current = saved;
    state.items = state.items.map(item => item.id === saved.id ? saved : item);
    renderLabelControls(); render();
    toast(saved.label_confirmed_at ? `${activeCode(saved)}: etiqueta confirmada.` : `${activeCode(saved)}: vuelve a pendiente de etiquetado.`);
  } catch (error) { toast(errorText(error)); }
  finally { busy(false); }
});
function renderWebControls(){
  const item=state.current;
  $('#web-panel').hidden=!webEligible(item);
  if(!webEligible(item))return;
  $('#web-status').textContent=webSelected(item)?'Seleccionado para Web':'Sin seleccionar para Web';
  $('#web-toggle').textContent=webSelected(item)?'Quitar Web':'Marcar Web';
}
$('#web-toggle').onclick=async()=>{
  const item=state.current;
  if(state.busy||!webEligible(item))return;
  if(state.dirty){toast('Guardá los cambios de la ficha antes de modificar la selección Web.');return;}
  busy(true);
  try{
    const selected=!webSelected(item);
    const rows=await saveWebSelection(db.client,[item],selected);
    webApplyRows(rows);renderWebControls();render();
    $('#item-dates').textContent='Alta: '+new Date(state.current.created_at).toLocaleDateString('es-AR')+' · Revisión '+state.current.revision;
    toast(selected?'Marcado para Web.':'Retirado de Web.');
  }catch(error){toast(errorText(error));}
  finally{busy(false);}
};
function showForm() {
  $('#form-error').textContent = '';
  $('#step-caption').textContent = state.current ? 'Editar objeto' : 'Nuevo objeto';
  $('#next-step').textContent = saveLabel();
  $('#editor').scrollTop = 0;
}
async function openEditor(item = null) {
  state.current = item; state.draftId = item?.id || (batchEditing ? (batch.draftId ??= crypto.randomUUID()) : crypto.randomUUID()); state.photo = null;
  state.photoPath = item?.photo_path ?? null;
  clearExtraPhotos();
  state.gallery = (item?.extra_photos ?? []).map(path => ({path}));
  state.crop = validCrop(item?.photo_crop) ? item.photo_crop : null;
  $('#crop-button').hidden = true;
  $('#delete-item').hidden = !item;
  renderLabelControls();
  renderWebControls();
  renderCatalogSource(item);
  if (state.photoUrl) URL.revokeObjectURL(state.photoUrl); state.photoUrl = null;
  state.dirty = false; $('#item-form').reset();
  const assisted = !item && !batchEditing && !derivedPending;
  $('#manufacture-date').value = item?.manufacture_date || ''; $('#original-number').value = item?.original_number || ''; $('#notes').value = item?.notes || '';
  $('#destination-required').hidden = Boolean(item?.guided_details) || assisted;
  $('#clear-destination').hidden = !item?.guided_details && !assisted;
  if (item) $('#item-form').elements.destination.value = item.destination ?? '';
  else if(derivedPending) $('#item-form').elements.destination.value='museo';
  $('#editor-code').textContent = (activeCode(item)||'')+(previousCode(item)?' · Antes '+previousCode(item):'');
  $('#editor-code').hidden = !item;
  $('#editor').setAttribute('aria-label',item ? `Editar ${activeCode(item)}, ${title(item)}` : 'Ficha de inventario');
  $('#item-dates').textContent = item ? `Alta: ${new Date(item.created_at).toLocaleDateString('es-AR')} · Revisión ${item.revision}` : '';
  $('#photo-stage').replaceChildren(element('span','',item?.photo_path ? 'Cargando foto…' : 'Sin foto'));
  $('#photo-status').textContent = 'La portada se usa en la grilla.';
  renderExtraPhotos();
  renderBatchReference();
  const machineForm=isTypewriter(item?.category)?typewriterForm(item):null;
  for (const field of combos) fillCombo(field,field==='type'&&machineForm?machineForm.version:item?.[field]||'');
  $('#editor').showModal(); showForm();
  void openCollections(item);
  void showItemRelations(item);
  intake.start(assisted);
  $('#inventory-series').value = activeCode(item)?.startsWith('E') ? 'E' : 'P';
  $('#inventory-series').disabled = Boolean(item);
  fillCombo('model',item?.model || '');
  renderMaterialFields(machineForm?.fields??item?.guided_details?.fields);
  if (item?.photo_path) {
    try { const url = await db.photoUrl(item.photo_path); if ($('#editor').open && state.current?.id === item.id && state.photoPath === item.photo_path && !state.photo) showPhoto(url); }
    catch { $('#photo-status').textContent = 'No se pudo mostrar la foto. Podés conservarla o reemplazarla.'; }
  }
}
function updateCropButton() {
  $('#crop-button').textContent = state.crop ? 'Editar recorte de la grilla' : 'Recortar para la grilla';
}
function showPhoto(url) {
  const img = element('img');
  img.src = url;
  img.alt = 'Foto del objeto';
  $('#photo-stage').replaceChildren(img);
  updateCropButton();
  $('#crop-button').hidden = false;
}
const openCrop = createCropEditor($('#crop-dialog'), crop => {
  state.crop = crop;
  state.dirty = true;
  updateCropButton();
});
$('#crop-button').addEventListener('click',() => {
  const photo = $('#photo-stage img');
  if (!state.busy && photo) openCrop(photo.src,state.crop);
});
function busy(value) {
  state.busy = value;
  $$('#item-form button, #item-form input, #item-form select, #item-form textarea').forEach(control => control.disabled = value);
  updateExtraPhotoControls();
  if (!value) updateModelAvailability();
}
$('#new-item').addEventListener('click',() => openEditor()); $('#empty-new').addEventListener('click',() => openEditor());
$('#clear-destination').addEventListener('click',() => {
  $('#item-form').elements.destination.value = '';
  state.dirty = true;
});
$('#item-form').addEventListener('input',event => {
  if (event.target !== $('#batch-is-object')) state.dirty = true;
});

function renderBatchControls() {
  $('#batch-start').hidden = Boolean(batch) || !('webkitdirectory' in $('#batch-folder'));
  $('#batch-files-button').hidden = Boolean(batch);
  $('#batch-resume').hidden = !batch;
  $('#batch-end').hidden = !batch;
  if (batch) $('#batch-resume').textContent = `Continuar lote · foto ${batch.index + 1} de ${batch.files.length}`;
}

function renderBatchReference() {
  if (referenceUrl) URL.revokeObjectURL(referenceUrl);
  referenceUrl = null;
  $('#batch-reference').hidden = !batchEditing;
  $('#editor').classList.toggle('has-batch',batchEditing);
  const preview = $('#batch-reference-image');
  const link = $('#batch-reference-open');
  preview.removeAttribute('src');
  link.removeAttribute('href');
  if (!batchEditing) return;
  const { files, index, nextIsObject } = batch;
  const candidate = files[index + 1];
  $('#batch-position').textContent = `Foto del objeto ${index + 1} de ${files.length} · ${files[index].name}`;
  $('#batch-is-object-label').hidden = !candidate;
  $('#batch-is-object').checked = nextIsObject;
  $('#batch-reference-name').textContent = candidate
    ? (nextIsObject ? `Siguiente objeto · ${candidate.name}` : candidate.name)
    : 'No queda una foto de ficha para este objeto.';
  const hasReference = Boolean(candidate && !nextIsObject);
  link.hidden = !hasReference;
  $('#batch-reference-error').hidden = true;
  if (hasReference) {
    referenceUrl = URL.createObjectURL(candidate);
    link.href = referenceUrl;
    preview.src = referenceUrl;
  }
}

async function openBatchItem() {
  if (!batch || state.busy || $('#editor').open) return;
  batchEditing = true;
  const file = batch.files[batch.index];
  const opening = openEditor();
  busy(true);
  try {
    await opening;
    setPhoto(await compressPhoto(file));
    state.dirty = false;
  } catch (error) {
    $('#form-error').textContent = `${file.name}: ${errorText(error)}`;
  } finally { busy(false); }
}

$('#batch-start').addEventListener('click',() => $('#batch-folder').click());
$('#batch-files-button').addEventListener('click',() => $('#batch-files').click());
for (const input of [$('#batch-folder'),$('#batch-files')]) input.addEventListener('change',() => {
  const files = orderedBatchImages(input.files);
  input.value = '';
  if (!files.length) { toast('No se encontraron imágenes en la selección.'); return; }
  if (batch || $('#editor').open) return;
  batch = { files, index:0, nextIsObject:false };
  renderBatchControls();
  openBatchItem();
});
$('#batch-resume').addEventListener('click',openBatchItem);
$('#batch-end').addEventListener('click',() => {
  if (!window.confirm('¿Cerrar el lote? Los objetos ya guardados quedan en el inventario.')) return;
  batch = null;
  renderBatchControls();
});
$('#batch-is-object').addEventListener('change',event => {
  batch.nextIsObject = event.currentTarget.checked;
  renderBatchReference();
});
$('#batch-reference-image').addEventListener('error',event => {
  if (event.currentTarget.getAttribute('src') === referenceUrl) $('#batch-reference-error').hidden = false;
});
renderBatchControls();

async function closeEditor() {
  if (state.busy) return;
  if (state.dirty) {
    $('#confirm').returnValue = ''; $('#confirm').showModal();
    const discard = await new Promise(resolve => $('#confirm').addEventListener('close',() => resolve($('#confirm').returnValue === 'discard'),{once:true}));
    if (!discard) return;
  }
  $('#editor').close(); state.dirty = false;
  clearExtraPhotos();
  batchEditing = false; renderBatchReference();
  if (state.photoUrl) URL.revokeObjectURL(state.photoUrl); state.photoUrl = null;
}
$$('.close-editor').forEach(button => button.addEventListener('click',closeEditor));
$('#editor').addEventListener('cancel',event => { event.preventDefault(); closeEditor(); });
$('#delete-item').addEventListener('click',async () => {
  if (state.busy || !state.current) return;
  const item = state.current;
  $('#delete-description').textContent = `Se anulará ${activeCode(item)} · ${title(item)}. Su número y el motivo quedarán en el historial, pero la ficha y sus fotos saldrán del catálogo. Esta acción no se puede deshacer.`;
  $('#void-reason').value = '';
  $('#delete-confirm').returnValue = ''; $('#delete-confirm').showModal();
  const confirmed = await new Promise(resolve => $('#delete-confirm').addEventListener('close',() => resolve($('#delete-confirm').returnValue === 'delete'),{once:true}));
  if (!confirmed) return;
  busy(true); $('#form-error').textContent = '';
  try {
    const {photoCleanupFailed} = await db.remove({id:item.id,revision:item.revision,photoPath:item.photo_path,extraPhotos:item.extra_photos,reason:$('#void-reason').value.trim()});
    state.items = state.items.filter(row => row.id !== item.id);
    state.dirty = false; state.photo = null; $('#editor').close();
    clearExtraPhotos();
    if (state.photoUrl) URL.revokeObjectURL(state.photoUrl); state.photoUrl = null;
    updateCategoryFilter(); render(); toast(`${activeCode(item)} anulado. El número queda conservado en el historial.`);
    await refresh(true);
    if (photoCleanupFailed) {
      $('#list-error').textContent = 'El inventario quedó anulado, pero quedaron fotos pendientes de quitar del almacenamiento.'; $('#list-error').hidden = false;
    }
  } catch (error) { $('#form-error').textContent = errorText(error); }
  finally { busy(false); }
});
window.addEventListener('beforeunload',event => { if (batch || state.dirty || state.busy) { event.preventDefault(); event.returnValue = ''; } });
const camera = new Camera($('#camera-video'));
let cameraRatio = '1:1';
document.querySelectorAll('[data-camera-ratio]').forEach(button => button.addEventListener('click',() => {
  if (state.busy) return;
  cameraRatio = button.dataset.cameraRatio;
  $('#camera-frame').dataset.ratio = cameraRatio;
  document.querySelectorAll('[data-camera-ratio]').forEach(option => option.setAttribute('aria-pressed',String(option === button)));
}));
function closeCamera() { camera.stop(); if ($('#camera-dialog').open) $('#camera-dialog').close(); }
$('#camera-dialog').addEventListener('close',() => camera.stop());
$('#camera-dialog').addEventListener('cancel',event => { event.preventDefault(); if (!state.busy) closeCamera(); });
$('#cancel-camera').addEventListener('click',closeCamera);
$('#camera-button').addEventListener('click',async () => {
  if (state.busy || $('#camera-dialog').open) return;
  $('#camera-message').textContent = 'Activando cámara…'; $('#camera-message').className = 'hint';
  $('#take-photo').disabled = true; $('#camera-dialog').showModal();
  try {
    if (await camera.start()) {
      $('#camera-message').textContent = 'Encuadrá el objeto y tomá la foto.'; $('#take-photo').disabled = false;
    }
  } catch (error) { $('#camera-message').textContent = cameraError(error); $('#camera-message').className = 'error'; }
});
$('#camera-gallery').addEventListener('click',() => { closeCamera(); $('#gallery-input').click(); });
$('#native-camera').addEventListener('click',() => { closeCamera(); $('#camera-input').click(); });
$('#take-photo').addEventListener('click',async () => {
  if (state.busy) return;
  busy(true); $$('#camera-dialog button').forEach(button => button.disabled = true);
  $('#camera-message').textContent = 'Preparando foto…';
  try {
    const video = $('#camera-video');
    const photo = await compressFrame(video,video.videoWidth,video.videoHeight,cameraRatio);
    if ($('#camera-dialog').open) { setPhoto(photo); closeCamera(); }
  } catch (error) { $('#camera-message').textContent = errorText(error); $('#camera-message').className = 'error'; }
  finally { busy(false); $$('#camera-dialog button').forEach(button => button.disabled = false); }
});
document.addEventListener('visibilitychange',() => { if (document.hidden) closeCamera(); });
window.addEventListener('pagehide',closeCamera);
$('#gallery-button').addEventListener('click',() => $('#gallery-input').click());
function setPhoto(photo) {
  if (state.photoUrl) URL.revokeObjectURL(state.photoUrl);
  state.crop = null;
  state.photo = photo; state.photoUrl = URL.createObjectURL(photo); showPhoto(state.photoUrl); state.dirty = true;
  $('#form-error').textContent = '';
  $('#photo-status').textContent = `Portada · ${Math.ceil(photo.size/1024)} KB. Podés reemplazarla antes de guardar.`;
}
for (const input of [$('#camera-input'),$('#gallery-input')]) input.addEventListener('change',async () => {
  const file = input.files[0]; input.value = ''; if (!file) return;
  busy(true); $('#form-error').textContent = '';
  try {
    setPhoto(await compressPhoto(file));
  } catch (error) { $('#form-error').textContent = errorText(error); }
  finally { busy(false); }
});
$('#item-form').addEventListener('submit',async event => {
  event.preventDefault(); if (state.busy) return;
  if (intake.choosing) return;
  if (!collectionDraft?.ready) { $('#form-error').textContent='Las colecciones todavía no están disponibles. Volvé a abrir la ficha.'; return; }
  if(collectionDraft.creating)return;
  const selectedCollections=new Set(collectionDraft.selected);
  let continueBatch = false;
  try {
    const guided = intake.active || Boolean(state.current?.guided_details);
    if (!guided && !state.photo && !state.photoPath) throw Error('Tomá o elegí una foto.');
    const entered = values();
    if (intake.active && !entered.category) entered.category = 'Sin clasificar';
    const record = {...validate(entered,{guided}),photo_crop:state.crop};
    if(!state.current) record.inventory_series = $('#inventory-series').value;
    const specifics = detailValues();
    if (guided || Object.keys(specifics).length) {
      record.guided_details = {
        group:materialGroup(entered.category) || intake.group || state.current?.guided_details?.group || '',
        fields:specifics,
      };
    }
    if (!state.photo && !state.photoPath && state.gallery.length) throw Error('Elegí una de las fotos como principal.');
    busy(true); $('#next-step').textContent = 'Guardando…';
    const saved = await db.save({id:state.draftId,revision:state.current?.revision || 0,values:record,photo:state.photo,photoPath:state.photoPath,previousPhotoPath:state.current?.photo_path,userId:state.user.id,
      gallery:state.gallery,previousExtraPhotos:state.current?.extra_photos});
    state.items = [...state.items.filter(i => i.id !== saved.id),saved];
    try { await saveCollections(saved.id,selectedCollections); } catch(error) { state.current=saved; state.photo=null; state.photoPath=saved.photo_path; state.gallery=(saved.extra_photos||[]).map(path=>({path})); throw Error('Objeto '+saved.code+' guardado; falta guardar colecciones. Reintentá. '+errorText(error)); }
    if(derivedPending&&!state.current&&!batchEditing){derivedPending=false;window.opener?.postMessage({type:'prodigo-inventory-created',request:derivedRequest,code:saved.code},location.origin);}
    const savedFromBatch = batchEditing;
    if (savedFromBatch) {
      batch.index += batch.nextIsObject ? 1 : 2;
      batch.nextIsObject = false;
      batch.draftId = null;
      if (batch.index >= batch.files.length) batch = null;
      continueBatch = Boolean(batch);
      batchEditing = false; renderBatchReference(); renderBatchControls();
    }
    state.dirty = false;
    clearExtraPhotos();
    if (state.photoUrl) URL.revokeObjectURL(state.photoUrl); state.photoUrl = null;
    updateCategoryFilter(); render();
    toast(savedFromBatch && !continueBatch ? `${activeCode(saved)} guardado. Lote terminado.` : `${activeCode(saved)} guardado.`);
    // Recuperar los vocabularios antes de abrir la ficha siguiente.
    if (savedFromBatch) await refresh(true);
    $('#editor').close();
    if (!savedFromBatch) { busy(false); await refresh(); }
  } catch (error) { $('#form-error').textContent = errorText(error); }
  finally { busy(false); $('#next-step').textContent = saveLabel(); }
  if (continueBatch) await openBatchItem();
});

function download(blob,name) {
  const url = URL.createObjectURL(blob), link = element('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url),30000);
}
const stamp = () => new Date().toISOString().slice(0,10);
$('#export-csv').addEventListener('click',() => download(new Blob([csv(state.items.map(seriesExport))],{type:'text/csv;charset=utf-8'}),`prodigo-${stamp()}.csv`));
$('#export-json').addEventListener('click',async () => {
  if (state.busy) return;
  state.busy=true;
  try {
    const bulk=await db.bulkBackupSnapshot();
    download(new Blob([JSON.stringify({
      format:'prodigo-inventario-v3',exported_at:new Date().toISOString(),
      items:state.items.map(seriesExport).map(exportRecord),terms:state.terms,voids:state.voids,bulk
    },null,2)],{type:'application/json'}),`prodigo-${stamp()}.json`);
  } catch(error){toast(errorText(error));}
  finally{state.busy=false;}
});
$('#export-backup').addEventListener('click',async () => {
  if (state.busy) return;
  state.busy = true; const button = $('#export-backup'), status = $('#export-status'); button.disabled = true; status.hidden = false;
  const streaming = !!window.showSaveFilePicker;
  // En teléfonos, un ZIP de 5.000 fotos podría agotar la memoria. Descargar por partes.
  let snapshot;
  try {
    snapshot = state.backup || {
      items:structuredClone(state.items),terms:structuredClone(state.terms),
      voids:structuredClone(state.voids),bulk:await db.bulkBackupSnapshot(),offset:0
    };
  } catch(error) {
    state.busy=false;button.disabled=false;
    status.textContent=errorText(error);return;
  }
  const {terms,voids,bulk} = snapshot; const items=snapshot.items.map(seriesExport);
  const linkedIds=new Set(bulk.slots.map(slot=>slot.image_id).filter(Boolean));
  const pendingPhotos=bulk.images.filter(image=>!linkedIds.has(image.id))
    .map(image=>({path:image.photo_path,name:`lotes/${image.batch_id}/${image.id}.jpg`}));
  const photos=[...items.flatMap(photoFiles),...pendingPhotos];
  const batch = streaming ? photos : photos.slice(snapshot.offset,snapshot.offset+200);
  const part = Math.floor(snapshot.offset/200)+1, parts = Math.max(1,Math.ceil(photos.length/200));
  let sink, chunks = [], zip, zipError;
  try {
    // En navegadores compatibles, escribir directamente en disco evita acumular el ZIP.
    if (streaming) {
      const handle = await window.showSaveFilePicker({suggestedName:`prodigo-${stamp()}.zip`,types:[{description:'Respaldo ZIP',accept:{'application/zip':['.zip']}}]});
      sink = await handle.createWritable();
    }
    let writing = Promise.resolve();
    zip = new Zip((error,data) => {
      if (error) { zipError = error; return; }
      if (sink) writing = writing.then(() => sink.write(data)); else chunks.push(data);
    });
    function add(name,data) { const entry = new ZipPassThrough(name); zip.add(entry); entry.push(data,true); }
    add('inventario.json',strToU8(JSON.stringify({format:'prodigo-inventario-v3',exported_at:new Date().toISOString(),items:items.map(exportRecord),terms,voids,bulk},null,2)));
    add('inventario.csv',strToU8(csv(items)));
    const failures = [];
    for (let index = 0; index < batch.length; index++) {
      status.textContent = `Preparando respaldo: ${index+1} de ${batch.length} fotos${streaming ? '' : ` · parte ${part} de ${parts}`}… Mantené esta página abierta.`;
      try { const blob = await db.photoBlob(batch[index].path); add(batch[index].name,new Uint8Array(await blob.arrayBuffer())); }
      catch { failures.push(batch[index].name); }
      await writing; if (zipError) throw zipError;
    }
    if (failures.length) add('FOTOS_FALTANTES.txt',strToU8('Respaldo incompleto. No se pudieron descargar estas fotos:\n'+failures.join('\n')));
    zip.end(); await writing; if (zipError) throw zipError;
    if (sink) await sink.close(); else download(new Blob(chunks,{type:'application/zip'}),`prodigo-${stamp()}-parte-${String(part).padStart(3,'0')}-de-${parts}${failures.length ? '-incompleto' : ''}.zip`);
    if (!streaming && !failures.length && snapshot.offset+batch.length < photos.length) {
      state.backup = {...snapshot,offset:snapshot.offset+batch.length};
      button.textContent = `Descargar parte ${part+1} de ${parts}`;
      status.textContent = `Parte ${part} de ${parts} descargada. Continuá con la siguiente para completar el respaldo.`;
    } else if (failures.length) {
      state.backup = snapshot;
      status.textContent = `Respaldo incompleto: faltan ${failures.length} fotos. Revisá FOTOS_FALTANTES.txt y reintentá esta parte.`;
    } else {
      state.backup = null; button.textContent = 'Respaldo con fotos';
      status.textContent = `Respaldo completo: ${items.length} fichas, ${bulk.batches.length} lotes, números anulados e imágenes pendientes${streaming ? '' : ` en ${parts} archivo(s)`}.`;
    }
  } catch (error) {
    zip?.terminate(); if (sink) await sink.abort().catch(() => {});
    status.textContent = error.name === 'AbortError' ? 'Respaldo cancelado.' : errorText(error);
  } finally { chunks = []; state.busy = false; button.disabled = false; }
});

document.addEventListener('visibilitychange',() => { if (!document.hidden && !$('#app').hidden && !$('#editor').open) refresh(); });
setInterval(() => { if (!document.hidden && !$('#app').hidden && !$('#editor').open) refresh(); },60000);
labelScan=mountLabelScan({
  getDb:()=>db,
  getUser:()=>state.user,
  onInventoryChanged:saved=>{
    state.items=[...state.items.filter(item=>item.id!==saved.id),saved];
    updateCategoryFilter();render();
  },
  notify:toast
});
bulkWorkflow=mountBulkWorkflow({
  getDb:()=>db,
  getUser:()=>state.user,
  getTerms:()=>state.terms,
  onInventoryChanged:async saved=>{
    state.items=[...state.items.filter(item=>item.id!==saved.id),saved];
    state.pendingBulk=state.pendingBulk.filter(item=>item.id!==saved.id);
    updateCategoryFilter();render();
  },
  onBatchCreated:async()=>{await refresh(true);},
  notify:toast
});
async function start() {
  try {
    db = connect(config);
    if (!db) { $('#loading').hidden = true; $('#configuration').hidden = false; }
    else if (hasInvitation) { showAuth(); signupMode(true); }
    else if (await db.session()) await enterApp();
    else showAuth();
  } catch (error) {
    if (db) {
      showAuth();
      $('#login-error').textContent = errorText(error);
    } else {
      $('#loading-message').textContent = errorText(error);
      $('#loading-retry').hidden = false;
    }
  }
}
start();
