const {money,decimal,fecha,assert}=require('../utils/ventas');
const {normalizarHora}=require('../utils/hora');
const {estadoPedidoSQL}=require('../utils/estado-pedido');
const {SUPERADMIN}=require('./tipos-rol');
const {EDITAR_PEDIDO}=require('./permisos');
const activos=['Pendiente','En confección','Listo'];
const has=(o,k)=>Object.hasOwn(o,k);
const formato=v=>v==null?null:decimal(money(String(v)));
const permite=u=>u?.nombre_rol===SUPERADMIN||u?.permisos?.includes('pedidos:gestionar')&&u.permisos.includes(EDITAR_PEDIDO);
async function editarPedido(c,id,body,user,{legacy=false}={}){
 assert(/^[1-9]\d{0,14}$/.test(String(id)),400,'Identificador de pedido inválido.');
 assert(permite(user)&&Number.isSafeInteger(Number(user?.sub))&&Number(user.sub)>0,403,'Tu rol no tiene permiso de editar pedidos.');
 assert(body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).every(k=>['observaciones','prevista','hora','precio','esperado'].includes(k)),400,'Campos de edición inválidos.');
 const [[p]]=await c.execute(`SELECT p.observaciones,DATE_FORMAT(p.fecha_prevista,'%Y-%m-%d') prevista,p.hora_prevista hora,
 DATE_FORMAT(p.fecha_ingreso,'%Y-%m-%d') ingreso,p.precio_unitario,p.valor,p.cantidad,p.descuento,p.saldo_verificable,
 p.fecha_entrega entrega,${estadoPedidoSQL} estado FROM pedidos_producto p WHERE p.id_pedido=? FOR UPDATE`,[id]);
 assert(p,404,'Pedido no encontrado.');
 assert(!p.entrega&&activos.includes(p.estado),409,'Solo puedes modificar un pedido activo sin entregar.');
 const anterior={observaciones:p.observaciones??'',prevista:p.prevista??null,hora:p.hora??null,precio:formato(p.precio_unitario),
   valor:formato(p.valor),cantidad:Number(p.cantidad),descuento:formato(p.descuento??'0'),estado:p.estado};
 if(!legacy){
   const e=body.esperado;
   assert(e&&e.observaciones===anterior.observaciones&&(e.prevista||null)===anterior.prevista&&
    normalizarHora(e.hora,'hora')===anterior.hora&&(e.precio==null?anterior.precio==null:money(e.precio)!==null&&decimal(money(e.precio))===anterior.precio)&&
    e.estado===anterior.estado&&Number(e.cantidad)===anterior.cantidad&&money(e.descuento??'0')===money(anterior.descuento),409,'El pedido cambió. Vuelve a abrirlo antes de guardar.');
 }
 const nuevo={...anterior};
 if(has(body,'observaciones')){
   assert(typeof body.observaciones==='string'&&body.observaciones.length<=12000,400,'Revisa las observaciones.');
   nuevo.observaciones=body.observaciones.trim();
 }
 if(has(body,'prevista')||has(body,'hora')){
   const dia=has(body,'prevista')?(body.prevista||null):anterior.prevista;
   const hora=has(body,'hora')?normalizarHora(body.hora,'hora prevista'):anterior.hora;
   if(dia!==anterior.prevista||hora!==anterior.hora){
    assert(fecha(dia)&&hora&&(!p.ingreso||dia>=p.ingreso),400,'Verifica la fecha y hora de entrega.');
   }
   nuevo.prevista=dia;nuevo.hora=hora;
 }
 if(has(body,'precio')){
   const precio=money(body.precio);
   assert(precio!==null&&Number.isSafeInteger(anterior.cantidad)&&anterior.cantidad>0,400,'Ingresa un precio unitario válido.');
   assert(Number(p.saldo_verificable)===1,409,'El saldo requiere conciliación antes de cambiar el precio.');
   const total=precio*BigInt(anterior.cantidad);
   assert(total<=99999999999999n,400,'El subtotal supera el máximo permitido.');
   const [[suma]]=await c.execute('SELECT CAST(COALESCE(SUM(monto),0) AS CHAR) pagado FROM pagos_pedido_producto WHERE id_pedido=?',[id]);
   const pagado=money(suma.pagado),descuento=money(anterior.descuento);
   assert(pagado!==null&&descuento!==null,409,'No se pudo verificar el saldo.');
   assert(total>=pagado+descuento,400,'El nuevo total debe cubrir los pagos y el descuento ya registrados.');
   nuevo.precio=decimal(precio);nuevo.valor=decimal(total);
 }
 if(JSON.stringify(nuevo)===JSON.stringify(anterior))return nuevo;
 await c.execute('UPDATE pedidos_producto SET observaciones=?,fecha_prevista=?,hora_prevista=?,precio_unitario=?,valor=? WHERE id_pedido=?',
   [nuevo.observaciones||null,nuevo.prevista,nuevo.hora,nuevo.precio,nuevo.valor,id]);
 await c.execute('INSERT INTO auditoria_edicion_pedido(id_pedido,id_usuario,fecha_utc,anterior,nuevo) VALUES (?,?,UTC_TIMESTAMP(6),?,?)',
   [id,user.sub,JSON.stringify(anterior),JSON.stringify(nuevo)]);
 return nuevo;
}
module.exports={editarPedido,permite};
