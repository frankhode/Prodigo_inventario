import test from 'node:test';
import assert from 'node:assert/strict';
import {BarcodeScanner,inventoryBarcode} from '../src/barcode-scanner.js';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise,resolve}; };
function fixture(options = {}) {
  let stopped = 0;
  const stream = {getTracks:() => [{stop:() => stopped++}]};
  const video = {play:async () => {},pause() {},srcObject:null,videoWidth:1280,videoHeight:720};
  const scanner = new BarcodeScanner(video,{mediaDevices:{getUserMedia:async () => stream},Detector:null,...options});
  return {scanner,video,stream,stopped:() => stopped};
}

test('acepta solo códigos completos de Pródigo sin inferir números ni enlaces',() => {
  assert.equal(inventoryBarcode(' p001294\r\n'),'P001294');
  for (const value of ['1294','P1294','P000000','P0012940','P001294 resto','1234567','https://sitio/P001294',''])
    assert.throws(() => inventoryBarcode(value),/no es una etiqueta/);
});
test('libera la cámara si se cierra mientras está pendiente el permiso',async () => {
  const permission = deferred();
  const f = fixture({mediaDevices:{getUserMedia:() => permission.promise}});
  const pending = f.scanner.start(() => assert.fail('No debe leer después de cerrar'));
  f.scanner.stop(); permission.resolve(f.stream);
  assert.equal(await pending,false);
  assert.equal(f.stopped(),1); assert.equal(f.video.srcObject,null);
});
test('ignora una detección tardía después de cerrar y no confirma automáticamente',async () => {
  const detection = deferred();
  class Detector { static async getSupportedFormats() { return ['code_128','code_39']; } detect() { return detection.promise; } }
  const f = fixture({Detector}); let reads = 0;
  await f.scanner.start(() => reads++);
  f.scanner.stop(); detection.resolve([{rawValue:'P001294'}]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reads,0); assert.equal(f.stopped(),1);
});
test('una lectura nativa detiene el video y entrega un solo código',async () => {
  class Detector { static async getSupportedFormats() { return ['code_128','code_39']; } async detect() { return [{rawValue:'P001294'}]; } }
  const f = fixture({Detector}); const results = [];
  await f.scanner.start(code => results.push(code));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(results,['P001294']); assert.equal(f.stopped(),1); assert.equal(f.video.srcObject,null);
});
test('usa el lector incluido cuando no hay lector nativo y cuando falla detect()',async () => {
  for (const Detector of [null,class { static async getSupportedFormats() { return ['code_128','code_39']; } async detect() { throw Error('Unsupported'); } }]) {
    let decoded = 0;
    const f = fixture({Detector,
      createCanvas:() => ({getContext:() => ({drawImage() {}})}),
      loadReader:async () => ({BrowserMultiFormatReader:class { decodeFromCanvas() { decoded++; return {getText:() => 'P000042'}; } }})
    });
    const result = deferred();
    await f.scanner.start(result.resolve,assert.fail);
    assert.equal(await result.promise,'P000042'); assert.equal(decoded,1); assert.equal(f.stopped(),1);
  }
});
test('cancelar la carga del lector alternativo evita iniciar otra lectura',async () => {
  const loading = deferred();
  const f = fixture({loadReader:() => loading.promise});
  const pending = f.scanner.start(assert.fail,assert.fail);
  await new Promise(resolve => setImmediate(resolve));
  f.scanner.stop();
  loading.resolve({BrowserMultiFormatReader:class { constructor() { assert.fail('Cancelado'); } }});
  assert.equal(await pending,false); assert.equal(f.stopped(),1);
});
