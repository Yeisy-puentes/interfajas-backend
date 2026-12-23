const test=require('node:test');const assert=require('node:assert/strict');
const {editarPedido}=require('../src/services/edicion-pedido');
const user={sub:42,nombre_rol:'Ventas',permisos:['pedidos:gestionar','pedidos:editar']};
const esperado={observaciones:'Nota',prevista:'2026-12-23',hora:'17:00',precio:'20000.00',cantidad:2,descuento:'5000.00',estado:'Pendiente'};
function fixture(row={}){
 const calls=[];return {calls,conn:{async execute(sql,args){calls.push({sql,args});if(sql.includes('FOR UPDATE'))return [[{...esperado,hora:'17:00:00',precio_unitario:'20000.00',valor:'40000.00',saldo_verificable:1,ingreso:'2026-12-22',...row}]];
 if(sql.includes('SUM(monto)'))return [[{pagado:'10000.00'}]];return [{}];}}};
}
test('pedido: actualiza precio unitario, observaciones y entrega conservando descuento y pagos',async()=>{
 const f=fixture();const r=await editarPedido(f.conn,'13',{esperado,precio:'25000',observaciones:'Añadir detalle',prevista:'2026-12-24',hora:'15:30'},user);
 assert.equal(r.valor,'50000.00');assert.equal(r.precio,'25000.00');assert.equal(r.descuento,'5000.00');assert.equal(r.cantidad,2);assert.equal(r.observaciones,'Añadir detalle');
 assert.deepEqual(f.calls.find(x=>x.sql.startsWith('UPDATE')).args,['Añadir detalle','2026-12-24','15:30:00','25000.00','50000.00','13']);
 assert.equal(f.calls.find(x=>x.sql.startsWith('INSERT INTO auditoria')).args[1],42);
 assert(!f.calls.some(x=>/^(UPDATE|INSERT|DELETE).*(pagos|inventario)/.test(x.sql)));
});
test('pedido: no permite precio inferior a pagos más descuento, entregado, permiso revocado o edición obsoleta',async()=>{
 for(const [row,actor,data,status] of [
  [{},user,{precio:'7499.99',esperado},400],
  [{entrega:'2026-12-23'},user,{precio:'25000',esperado},409],
  [{}, {...user,permisos:['pedidos:gestionar']},{observaciones:'Otra',esperado},403],
  [{},user,{observaciones:'Otra',esperado:{...esperado,cantidad:3}},409],
  [{saldo_verificable:0},user,{precio:'30000',esperado},409]
 ]){
  const f=fixture(row);await assert.rejects(editarPedido(f.conn,'13',data,actor),e=>e.status===status);
  assert(!f.calls.some(x=>/^(UPDATE|INSERT)/.test(x.sql)));
 }
});
