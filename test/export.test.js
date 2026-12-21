import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csv, exportRecord, validate, title } from '../src/core.js';
const item = {code:'P000042',category:'Fotografía',brand:'',model:'',manufacture_date:'ca. 1930',type:'Retrato',destination:'museo',notes:'Texto; con "comillas"\ny salto',created_by:'u1',updated_by:'u2'};
test('Exportación conserva fecha aproximada, campos vacíos, comillas, saltos y nombre estable de foto',() => {
  const numbered = {...item,original_number:'000127-A'};
  const data = csv([numbered]); assert.match(data,/ca\. 1930/); assert.match(data,/"Texto; con ""comillas""\ny salto"/);
  assert.match(data,/"000127-A"/); assert.equal(exportRecord(numbered).original_number,'000127-A');
  assert.match(data,/P000042\.jpg/); assert.equal(exportRecord(item).photo_file,'fotos/P000042.jpg');
});
test('Excel no ejecuta fórmulas ingresadas en campos de texto',() => {
  assert.ok(csv([{...item,notes:'=HYPERLINK("https://ejemplo")'}]).includes("'=HYPERLINK"));
  assert.ok(csv([{...item,notes:'  @SUM(1)'}]).includes("'  @SUM"));
});
test('Una fotografía no necesita marca ni modelo',() => {
  assert.equal(validate(item).brand,'');
  assert.throws(() => validate({...item,model:'Modelo sin marca'}),/marca antes/);
});
test('El título opcional identifica cualquier material y conserva los nombres anteriores cuando está vacío',() => {
  for (const category of ['Publicidad','Máquina de escribir','Fotografía','Libro','Material nuevo']) {
    const record = {...item,category,brand:'Olivetti',model:'Lettera 22',guided_details:{fields:{Título:'  Publicidad de Olivetti  '}}};
    assert.equal(title(record),'Publicidad de Olivetti');
    assert.equal(title({...record,guided_details:{fields:{Título:'   '}}}),'Olivetti Lettera 22');
    assert.equal(exportRecord(record).guided_details.fields.Título,record.guided_details.fields.Título);
  }
  assert.equal(title({...item,guided_details:{fields:{'Título o descripción':'Descripción anterior'}}}),'Descripción anterior');
  assert.equal(title(item),'Fotografía');
});
test('El CSV exporta el título explícito en una columna propia sin inventarlo para fichas anteriores',() => {
  const lines = csv([{...item,guided_details:{fields:{Título:'Publicidad de Olivetti'}}},item]).split('\r\n');
  assert.ok(lines[0].endsWith(';"Título";"Web"'));
  assert.ok(lines[1].endsWith(';"Publicidad de Olivetti";"No"'));
  assert.ok(lines[2].endsWith(';"";"No"'));
});

test('Exportación conserva la selección Web sin alterar destino ni título',()=>{
  const marked={...item,web_selected:true};
  assert.ok(csv([marked]).endsWith(';"";"Sí"'));
  assert.equal(exportRecord(marked).web_selected,true);
  assert.equal(exportRecord(marked).destination,'museo');
});
