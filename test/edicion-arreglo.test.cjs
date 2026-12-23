const test=require('node:test');
const assert=require('node:assert/strict');
const {editar,permitePrecio}=require('../src/services/edicion-arreglo');
const {normalizar,efectivos}=require('../src/services/permisos');
const user={sub:7,nombre_rol:'Recepción',permisos:['arreglos:gestionar','arreglos:editar']};
const manager={...user,permisos:['arreglos:gestionar']};
const orig={descripcion:'Cambiar silicona',fecha_entrega:'2026-12-23',hora_entrega:'17:00:00',precio:'18000.00',estado:'En Proceso'};
const fixture=overrides=>{
 const row={...orig,fecha_ingreso:'2026-12-22',hora_ingreso:'10:00:00',valor:orig.precio,saldo_verificable:1,...overrides};
 const queries=[];
 return {row,queries,conn:{async execute(sql,args){
   queries.push({sql,args});
   if(sql.includes('FOR UPDATE'))return [[row]];
   if(sql.includes('SUM(monto)'))return [[{pagado:'10000.00'}]];
   return [{}];
 }}};
};
test('permiso independiente: nunca lo recibe un empleado por gestionar; exige gestionar',()=>{
 assert.equal(permitePrecio(manager),false);assert.equal(permitePrecio(user),true);
 assert.equal(permitePrecio({nombre_rol:'Administrador',permisos:['arreglos:gestionar']}),false);
 assert.equal(permitePrecio({nombre_rol:'Superadministrador',permisos:[]}),true);
 assert(efectivos('Empleado',null).includes('arreglos:editar'));
 assert(!efectivos('Empleado',['arreglos:gestionar']).includes('arreglos:editar'));
 assert.throws(()=>normalizar(['arreglos:editar']));
 assert.deepEqual(normalizar(['arreglos:gestionar','arreglos:editar']),['arreglos:ver','arreglos:gestionar','arreglos:editar']);
});
test('cambia descripción, precio y fecha juntos, conserva pagos y registra auditoría',async()=>{
 const f=fixture();
 const updated=await editar(f.conn,'7',{esperado:orig,descripcion:'Cambiar silicona y encaje',precio:'45000',fecha_entrega:'2026-12-24',hora_entrega:'16:00'},user);
 assert.deepEqual(updated,{...orig,descripcion:'Cambiar silicona y encaje',precio:'45000.00',fecha_entrega:'2026-12-24',hora_entrega:'16:00:00'});
 assert(f.queries[0].sql.includes('FOR UPDATE'));
 assert.equal(f.queries.filter(q=>q.sql.startsWith('UPDATE')).length,1);
 assert.deepEqual(f.queries.find(q=>q.sql.startsWith('UPDATE')).args,['Cambiar silicona y encaje','2026-12-24','16:00:00','45000.00','7']);
 const audit=f.queries.find(q=>q.sql.includes('INSERT INTO auditoria'));
 assert.deepEqual(audit.args.slice(0,2),['7',7]);assert.deepEqual(JSON.parse(audit.args[2]),orig);
 assert.deepEqual(JSON.parse(audit.args[3]),updated);
 assert(!f.queries.some(q=>/^(UPDATE|DELETE|INSERT).*pagos/i.test(q.sql)));
});
test('puede asignar precio olvidado, aumentar o reducir hasta lo pagado',async()=>{
 for(const [before,after] of [['0.00','25000'],['18000.00','10000'],[null,'23000']]){
  const f=fixture({valor:before});
  const actualizado=await editar(f.conn,'7',{esperado:{...orig,precio:before},precio:after},user);
  assert.equal(actualizado.precio,after+'.00');
 }
});
test('rechaza sin escrituras: permiso, precio menor a pagos, entregado, conflicto o fecha anterior',async()=>{
 const cases=[
  [{},manager,{esperado:orig,precio:'40000'},403],
  [{},user,{esperado:orig,precio:'9999.99'},400],
  [{estado:'Entregado'},user,{esperado:orig,precio:'40000'},409],
  [{entrega:'2026-12-23'},user,{esperado:orig,precio:'40000'},409],
  [{},user,{esperado:{...orig,descripcion:'Obsoleta'},precio:'40000'},409],
  [{},user,{esperado:orig,fecha_entrega:'2026-12-21',hora_entrega:'15:00'},400],
  [{saldo_verificable:0},user,{esperado:orig,precio:'40000'},409],
  [{},user,{esperado:orig,id_estado:4},400],
 ];
 for(const [row,actor,body,status] of cases){
  const f=fixture(row);
  await assert.rejects(editar(f.conn,'7',body,actor),e=>e.status===status);
  assert(!f.queries.some(q=>/^(UPDATE|INSERT)/.test(q.sql)));
 }
});
test('gestor revocado no puede modificar descripción; editor sí conserva precio',async()=>{
 const f=fixture();
 await assert.rejects(editar(f.conn,'7',{esperado:orig,descripcion:'Nuevo alcance'},manager),e=>e.status===403);
 const resultado=await editar(f.conn,'7',{esperado:orig,descripcion:'Nuevo alcance'},user);
 assert.equal(resultado.precio,'18000.00');
 assert(!f.queries.some(q=>q.sql.includes('SUM(monto)')));
});
test('edición idéntica no crea auditoría duplicada',async()=>{
 const f=fixture();
 await editar(f.conn,'7',{esperado:orig,descripcion:orig.descripcion},user);
 assert.equal(f.queries.length,1);
});
