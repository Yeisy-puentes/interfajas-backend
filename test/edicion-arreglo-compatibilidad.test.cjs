const test=require('node:test');const assert=require('node:assert/strict');
const eventos=[];
const datos={id_arreglo:7,descripcion:'Descripción recién editada',fecha_ingreso:'2026-12-22',hora_ingreso:'10:00:00',fecha_entrega:'2026-12-23',hora_entrega:'17:00:00',valor:'45000.00',id_cliente:1,id_estado:1,id_usuario:4,nombre_estado:'Pendiente'};
const c={async query(){},async beginTransaction(){eventos.push('begin')},async execute(sql,args){eventos.push({sql,args});return [[{id_arreglo:7}]]},async commit(){eventos.push('commit')},async rollback(){eventos.push('rollback')},release(){eventos.push('release')}};
for(const [path,exports] of [
 ['../src/config/db',{getConnection:async()=>c}],
 ['../src/repositories/arreglo.repository',{findById:async(id,db)=>{assert.equal(db,c);return datos},update:async(id,nuevo,db)=>{assert.equal(db,c);eventos.push({nuevo});return {...datos,...nuevo}}}],
 ['../src/repositories/estado.repository',{findById:async id=>({id_estado:id,nombre_estado:id===1?'Pendiente':'En Proceso'}),findByNombre:async()=>({id_estado:3})}],
 ['../src/services/email.service',{enviarArregloListo:async()=>{throw Error('no debe notificar')}}],
 ])require.cache[require.resolve(path)]={exports};
const service=require('../src/services/arreglo.service');
test('el cambio de estado toma la descripción más reciente bajo bloqueo y no crea auditoría de datos',async()=>{
 eventos.length=0;await service.update('7',{id_estado:2},6);
 assert(eventos[1].sql.includes('FOR UPDATE'));
 assert.equal(eventos.find(x=>x.nuevo).nuevo.descripcion,datos.descripcion);
 assert(!eventos.some(x=>x.sql?.includes('INSERT INTO auditoria')));
 assert(eventos.includes('commit'));
});
test('la edición anterior de descripción registra actor sin alterar autor original',async()=>{
 eventos.length=0;await service.update('7',{descripcion:'Otra descripción'},6);
 const audit=eventos.find(x=>x.sql?.includes('INSERT INTO auditoria'));
 assert.equal(audit.args[1],6);assert.equal(JSON.parse(audit.args[3]).descripcion,'Otra descripción');
 assert.equal(eventos.find(x=>x.nuevo).nuevo.id_usuario,4);assert(eventos.includes('commit'));
});
