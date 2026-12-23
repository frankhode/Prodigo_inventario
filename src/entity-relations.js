import { normalize } from './core.js';
export const entityKinds={brand:'Marca',family:'Familia',model:'Modelo',version:'Versión'};
export const inheritableRelations=['Relacionado con','Documenta','Analiza','Cita','Complementa','Contradice'];
export function entityCandidates(entities,query,kind){
  const words=normalize(query).trim().split(/\s+/).filter(Boolean);
  return entities.filter(e=>e.kind===kind&&words.every(w=>normalize(e.search_text||e.label).includes(w)))
    .sort((a,b)=>a.label.localeCompare(b.label,'es'));
}
async function paged(make){
  const all=[];
  for(let from=0;;from+=500){
    const {data,error}=await make().range(from,from+499);
    if(error)throw error;
    if(!Array.isArray(data))throw Error('No se pudo consultar las entidades.');
    all.push(...data);if(data.length<500)return all;
  }
}
export function readEntities(client,kind){
  return paged(()=>client.from('inventory_entity_manager_catalog').select('entity_key,kind,label,item_count,search_text,original_label').eq('kind',kind).order('entity_key'));
}
export async function saveEntityRelations(client,selected,target,relation){
  if(!selected.size||!target?.entity_key||!inheritableRelations.includes(relation))throw Error('Elegí una entidad y una relación heredable.');
  const {data,error}=await client.rpc('save_inventory_entity_relations',{p_source_ids:[...selected],p_entity_key:target.entity_key,p_relation:relation});
  if(error)throw error;
  if(!data||!Number.isInteger(data.created))throw Error('No se pudo confirmar el guardado.');
  return data;
}
export function readInherited(client,id){
  return paged(()=>client.from('inventory_inherited_relations').select('source_id,entity_key,relation,kind,label').eq('item_id',id).order('source_id').order('entity_key').order('relation'));
}
export function readEntityLinks(client,id){
  return paged(()=>client.from('inventory_entity_links_display').select('source_id,entity_key,relation,kind,label').eq('source_id',id).order('entity_key').order('relation'));
}
export async function removeEntityLink(client,row){
  const {data,error}=await client.from('inventory_entity_relations').delete().eq('source_id',row.source_id).eq('entity_key',row.entity_key).eq('relation',row.relation).select('source_id');
  if(error)throw error;
  if(data?.length!==1)throw Error('No se pudo confirmar la eliminación. Actualizá la ficha.');
}
export function groupInherited(rows){
  const grouped=new Map();
  for(const row of rows){
    const key=JSON.stringify([row.source_id,row.relation]);
    if(!grouped.has(key))grouped.set(key,{source_id:row.source_id,relation:row.relation,origins:[]});
    grouped.get(key).origins.push(row);
  }
  return [...grouped.values()];
}

export function readInheritedResearch(client,id){
  return paged(()=>client.from('inventory_inherited_research').select('text_id,entity_key,relation,code,title,label').eq('item_id',id).order('text_id').order('entity_key').order('relation'));
}
