export const webEligible = item => Boolean(item && !item.isBulkUnlinked && item.destination === 'museo');
export const webSelected = item => webEligible(item) && item.web_selected === true;
export function webMatches(item, filter) {
  if (filter === 'selected') return webSelected(item);
  if (filter === 'unselected') return webEligible(item) && !webSelected(item);
  return true;
}
export function webPlan(items, ids) {
  const selected = items.filter(item => ids.has(item.id) && webEligible(item));
  return {eligible: selected, excluded: ids.size-selected.length,
    marked: selected.filter(webSelected).length};
}
export async function saveWebSelection(client, items, selected) {
  if (!items.length || items.some(i => !webEligible(i))) throw Error('Seleccioná fichas con destino Museo.');
  const wanted = items.filter(item => webSelected(item) !== selected);
  if (!wanted.length) return [];
  const {data,error} = await client.rpc('set_inventory_web_selection',{
    p_items:wanted.map(({id,revision})=>({id,revision})),p_selected:selected
  });
  if (error) throw error;
  if (!Array.isArray(data) || data.length !== wanted.length ||
      new Set(data.map(i=>i.id)).size !== wanted.length ||
      wanted.some(item=>!data.some(row=>row.id===item.id && row.web_selected===selected)))
    throw Error('No se pudo verificar el resultado. Actualizá el inventario antes de continuar.');
  return data;
}
