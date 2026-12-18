import { normalize, title } from './core.js';

export const relationTypes = ['Relacionado con','Documenta','Analiza','Cita','Complementa','Contradice','Es parte de','Pertenece al ejemplar','No pertenece al ejemplar'];
export const relationCode = item => item.current_code || item.code;
// Same accent-insensitive, all-terms search used by the shared object picker.
export function relationCandidates(items, selected, query) {
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);
  return items.filter(item => item.id && !item.isBulkUnlinked && !selected.has(item.id) && words.every(word => normalize([
    relationCode(item),item.code,item.alternate_code,item.category,item.brand,item.model,title(item),item.type,
    item.manufacture_date,item.original_number,item.notes,item.destination,
    JSON.stringify(item.guided_details || {}),JSON.stringify(item.catalog_source || {})
  ].join(' ')).includes(word))).sort((a,b)=>relationCode(a).localeCompare(relationCode(b),'es'));
}
export function relationRows(selected, target, relation) {
  if (!target || !relationTypes.includes(relation)) throw Error('Elegí un objeto y un tipo de relación.');
  if (!selected.size || selected.has(target)) throw Error('La selección no puede incluir el propio objeto de destino.');
  return [...selected].map(source_id => ({source_id,target_id:target,relation}));
}
export async function saveItemRelations(client,selected,target,relation) {
  const rows=relationRows(selected,target,relation);
  const {data,error}=await client.from('inventory_item_relations')
    .upsert(rows,{onConflict:'source_id,target_id,relation',ignoreDuplicates:true}).select('source_id');
  if (error) throw error;
  if(!Array.isArray(data)) throw Error('No se pudo confirmar el guardado.');
  return {created:data.length,existing:rows.length-data.length};
}
export async function readItemRelations(client,id) {
  const all=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await client.from('inventory_item_relations').select('source_id,target_id,relation')
      .or(`source_id.eq.${id},target_id.eq.${id}`).order('source_id').order('target_id').order('relation').range(offset,offset+499);
    if(error)throw error;
    all.push(...data);if(data.length<500)return all;
  }
}
