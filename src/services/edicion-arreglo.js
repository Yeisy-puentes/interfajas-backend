const {money, decimal, fecha, assert}=require('../utils/ventas');
const {normalizarHora}=require('../utils/hora');
const {EDITAR_ARREGLO}=require('./permisos');
const {SUPERADMIN}=require('./tipos-rol');
const estadosActivos=new Set(['Pendiente','En Proceso','En Taller','Listo']);
const has=(o,k)=>Object.hasOwn(o,k);
const permitePrecio=u=>u?.nombre_rol===SUPERADMIN ||
 (u?.permisos?.includes('arreglos:gestionar') && u.permisos.includes(EDITAR_ARREGLO));
const valorNormalizado=v=>v==null?null:money(String(v));
const snapshot=r=>({
 descripcion:r.descripcion??'', fecha_entrega:r.fecha_entrega??null, hora_entrega:r.hora_entrega??null,
 precio:r.valor==null?null:decimal(valorNormalizado(r.valor)), estado:r.estado,
});
function esperadoIgual(e,a){
 return e && e.descripcion===a.descripcion && (e.fecha_entrega||null)===a.fecha_entrega &&
 normalizarHora(e.hora_entrega,'hora_entrega')===a.hora_entrega &&
 (e.precio==null?a.precio==null:money(e.precio)!==null && decimal(money(e.precio))===a.precio) &&
 e.estado===a.estado;
}
// La edición y los pagos bloquean la misma fila; no se toca ninguna fila de pagos.
async function editar(c,id,body,user,{legacy=false}={}){
 assert(/^-?[1-9]\d{0,9}$/.test(String(id)),400,'Identificador de arreglo inválido.');
 assert(permitePrecio(user),403,'Tu rol no tiene permiso de editar arreglos.');
 assert(Number.isSafeInteger(Number(user?.sub)) && Number(user.sub)>0,403,'Sesión inválida.');
 assert(body && typeof body==='object' && !Array.isArray(body),400,'Datos de edición inválidos.');
 assert(Object.keys(body).every(k=>['descripcion','fecha_entrega','hora_entrega','precio','esperado'].includes(k)),400,'Campos de edición inválidos.');
 const [[r]]=await c.execute(`SELECT a.descripcion, DATE_FORMAT(a.fecha_ingreso,'%Y-%m-%d') fecha_ingreso,
 a.hora_ingreso, DATE_FORMAT(a.fecha_entrega,'%Y-%m-%d') fecha_entrega, a.hora_entrega,
 a.valor,a.saldo_verificable,a.fecha_real_entrega entrega,e.nombre_estado estado
 FROM arreglos a JOIN estados e USING(id_estado) WHERE a.id_arreglo=? FOR UPDATE`,[id]);
 assert(r,404,'No se encontró el arreglo.');
 assert(!r.entrega && estadosActivos.has(r.estado),409,'Solo puedes modificar un arreglo activo sin entregar.');
 const original=snapshot(r);
 assert(legacy||esperadoIgual(body.esperado,original),409,'El arreglo cambió. Vuelve a abrirlo antes de guardar.');
 const nuevo={...original};
 if(has(body,'descripcion')){
  assert(typeof body.descripcion==='string'&&body.descripcion.trim().length>0&&body.descripcion.length<=12000,400,'Escribe una descripción válida.');
  nuevo.descripcion=body.descripcion.trim();
 }
 if(has(body,'fecha_entrega')||has(body,'hora_entrega')){
  const dia=has(body,'fecha_entrega')?(body.fecha_entrega||null):original.fecha_entrega;
  const hora=has(body,'hora_entrega')?normalizarHora(body.hora_entrega,'hora_entrega'):original.hora_entrega;
  if(dia!==original.fecha_entrega||hora!==original.hora_entrega){
   assert(fecha(dia)&&hora,400,'Ingresa fecha y hora estimadas de entrega.');
   assert(!r.fecha_ingreso||dia>=r.fecha_ingreso,400,'La entrega no puede ser anterior a la recepción.');
   assert(dia!==r.fecha_ingreso||!r.hora_ingreso||hora>=r.hora_ingreso,400,'La hora de entrega no puede ser anterior a la recepción.');
  }
  nuevo.fecha_entrega=dia;nuevo.hora_entrega=hora;
 }
 if(has(body,'precio')){
  assert(permitePrecio(user),403,'Tu rol no tiene permiso de editar arreglos.');
  const precio=money(body.precio);
  assert(precio!==null,400,'Ingresa un precio válido.');
  // Nunca se convierte automáticamente un saldo legado por conciliar.
  assert(Number(r.saldo_verificable)===1,409,'El saldo requiere conciliación antes de cambiar el precio.');
  const [[suma]]=await c.execute('SELECT CAST(COALESCE(SUM(monto),0) AS CHAR) pagado FROM pagos WHERE id_arreglo=?',[id]);
  const pagado=money(suma.pagado);
  assert(pagado!==null,409,'No se pudieron verificar los pagos.');
  assert(precio>=pagado,400,'El nuevo total no puede ser menor a lo ya pagado.');
  nuevo.precio=decimal(precio);
 }
 if(JSON.stringify(original)===JSON.stringify(nuevo))return nuevo;
 await c.execute('UPDATE arreglos SET descripcion=?,fecha_entrega=?,hora_entrega=?,valor=? WHERE id_arreglo=?',
  [nuevo.descripcion,nuevo.fecha_entrega,nuevo.hora_entrega,nuevo.precio,id]);
 await c.execute('INSERT INTO auditoria_edicion_arreglo(id_arreglo,id_usuario,fecha_utc,anterior,nuevo) VALUES (?,?,UTC_TIMESTAMP(6),?,?)',
  [id,user.sub,JSON.stringify(original),JSON.stringify(nuevo)]);
 return nuevo;
}
module.exports={editar,permitePrecio};
