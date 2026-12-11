import {BarcodeScanner,inventoryBarcode,barcodeCameraError} from './barcode-scanner.js';
import {title,destinations} from './core.js';
import {isTypewriter} from './machine-details.js';

export function mountLabelScan({getDb,getUser,onInventoryChanged,notify}) {
  const $ = selector => document.querySelector(selector);
  const dialog = $('#label-scan-dialog');
  const scanner = new BarcodeScanner($('#label-scan-video'));
  let generation = 0, current = null, saving = false;
  const message = text => { $('#label-scan-message').textContent = text; };
  const error = text => { $('#label-scan-error').textContent = text; };
  function clear() {
    current = null;
    $('#label-scan-result').hidden = true;
    $('#label-scan-photo').hidden = true;
    $('#label-scan-photo').removeAttribute('src');
    error('');
  }
  function lock(value) {
    saving = value;
    for (const id of ['label-scan-close','label-scan-next','label-scan-retry','label-scan-search','label-scan-code'])
      $('#'+id).disabled = value;
    $('#label-scan-confirm').disabled = value || !current || !!current.label_confirmed_at;
  }
  function stop() {
    generation++;
    scanner.stop();
    $('#label-scan-camera').hidden = true;
  }
  async function showItem(item, request) {
    current = item;
    $('#label-scan-result').hidden = false;
    $('#label-scan-item-code').textContent = item.code;
    $('#label-scan-title').textContent = title(item);
    const details = $('#label-scan-details');
    details.replaceChildren();
    for (const [label,value] of [
      ['Objeto',item.category],['Marca',item.brand],['Modelo',item.model],['Fecha',item.manufacture_date],
      [isTypewriter(item.category)?'N.º de serie':'Numeración original',item.original_number],
      ['Destino',destinations[item.destination]]
    ]) {
      if (!value) continue;
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label; dd.textContent = value; details.append(dt,dd);
    }
    $('#label-scan-status').textContent = item.label_confirmed_at
      ? `Etiqueta confirmada · ${new Date(item.label_confirmed_at).toLocaleString('es-AR')}`
      : '¿Confirmás que esta etiqueta está pegada en el objeto o su sobre?';
    $('#label-scan-confirm').hidden = !!item.label_confirmed_at;
    $('#label-scan-confirm').disabled = saving || !!item.label_confirmed_at;
    const photo = $('#label-scan-photo');
    photo.hidden = true; photo.removeAttribute('src');
    if (item.photo_path) {
      try {
        const url = await getDb().photoUrl(item.photo_path);
        if (request !== generation || !dialog.open) return;
        photo.src = url; photo.hidden = false;
      } catch { /* La ficha sigue disponible si la foto no se puede cargar. */ }
    }
  }
  async function lookup(value) {
    if (saving || !dialog.open) return;
    stop(); clear();
    const request = generation;
    try {
      const code = inventoryBarcode(value);
      $('#label-scan-code').value = code;
      message(`Buscando ${code}…`);
      const item = await getDb().itemByCode(code);
      if (request !== generation || !dialog.open) return;
      if (!item) throw Error(`${code} no está disponible en el inventario. Revisá el código; podría no existir o haber sido anulado.`);
      message('Compará la foto y los datos con el objeto que tenés delante.');
      void showItem(item,request);
    } catch (failure) {
      if (request !== generation || !dialog.open) return;
      message('Podés escanear otra vez o ingresar el código.'); error(failure.message);
    }
  }
  async function start() {
    if (saving) return;
    stop(); clear();
    $('#label-scan-code').value = '';
    $('#label-scan-camera').hidden = false;
    message('Apuntá al código de barras de la etiqueta.');
    const request = generation;
    const failed = failure => {
      if (request !== generation || !dialog.open) return;
      $('#label-scan-camera').hidden = true;
      message('Podés reintentar o ingresar el código.'); error(barcodeCameraError(failure));
    };
    try { await scanner.start(value => { if (request === generation) void lookup(value); },failed); }
    catch (failure) { failed(failure); }
  }
  $('#label-scan-open').addEventListener('click',() => {
    if (!getUser()) return;
    dialog.showModal(); void start();
  });
  $('#label-scan-close').addEventListener('click',() => { if (!saving) { stop(); dialog.close(); } });
  dialog.addEventListener('cancel',event => { if (saving) event.preventDefault(); else stop(); });
  dialog.addEventListener('close',() => { stop(); clear(); });
  $('#label-scan-retry').addEventListener('click',start);
  $('#label-scan-next').addEventListener('click',start);
  $('#label-scan-form').addEventListener('submit',event => {
    event.preventDefault(); void lookup($('#label-scan-code').value);
  });
  $('#label-scan-code').addEventListener('input',() => {
    if (saving) return;
    stop(); clear(); message('Ingresá el código completo y tocá “Buscar código”.');
  });
  $('#label-scan-photo').addEventListener('error',() => { $('#label-scan-photo').hidden = true; });
  $('#label-scan-confirm').addEventListener('click',async () => {
    if (saving || !current || current.label_confirmed_at) return;
    const previous = current, request = generation;
    lock(true); error(''); message('Guardando confirmación…');
    try {
      const saved = await getDb().setLabel({id:previous.id,revision:previous.revision,labeled:true});
      onInventoryChanged(saved);
      if (request !== generation || !dialog.open) return;
      void showItem(saved,request);
      message('Confirmación guardada. Podés continuar con otra etiqueta.');
      notify(`${saved.code}: etiqueta confirmada.`);
    } catch (failure) {
      if (request !== generation || !dialog.open) return;
      // Una respuesta perdida puede ocurrir después del guardado. Volver a leer
      // también permite revisar una modificación concurrente antes de reintentar.
      current = null;
      try {
        const fresh = await getDb().itemByCode(previous.code);
        if (request !== generation || !dialog.open) return;
        if (fresh) { onInventoryChanged(fresh); void showItem(fresh,request); }
        else $('#label-scan-result').hidden = true;
      } catch { $('#label-scan-result').hidden = true; }
      message('Revisá el estado actualizado antes de continuar.');
      error(failure.message || 'No se pudo verificar la confirmación. Volvé a buscar el código.');
    } finally { lock(false); }
  });
  document.addEventListener('visibilitychange',() => {
    if (document.hidden && dialog.open) {
      // No interrumpir el guardado: solo liberar cámara y búsquedas pendientes.
      if (saving) scanner.stop();
      else { stop(); message('Escáner pausado. Tocá “Activar cámara” para continuar.'); }
    }
  });
  window.addEventListener('pagehide',() => scanner.stop());
  return {close() { stop(); dialog.close(); clear(); }};
}
