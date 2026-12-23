// Exclusivamente un contenedor local efímero, sin bases ni conexiones de producción.
const mysql=require('mysql2/promise');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {editar}=require('../src/services/edicion-arreglo');
const {editarPedido}=require('../src/services/edicion-pedido');
const {efectivos}=require('../src/services/permisos');
async function main(){
 const {TEST_DB_PORT:port,TEST_DB_PASSWORD:password}=process.env;
 assert(/^[0-9]+$/.test(port)&&password&&password.length>20,'Se exige fixture local.');
 const c=await mysql.createConnection({host:'127.0.0.1',port:Number(port),user:'root',password,database:'interfajas_edicion_test',multipleStatements:true});
 try{
  await c.query(`
  CREATE TABLE roles(id_rol INT PRIMARY KEY,nombre_rol VARCHAR(50));
  CREATE TABLE rol_permisos(id_rol INT PRIMARY KEY,permisos JSON NOT NULL);
  INSERT INTO roles VALUES (1,'Administrador'),(2,'Recepción'),(3,'Ventas'),(4,'Consulta'),(5,'Empleado');
  INSERT INTO rol_permisos VALUES (2,'["arreglos:gestionar","pedidos:gestionar"]'),(3,'["pedidos:gestionar"]'),(4,'["arreglos:ver"]');
  CREATE TABLE estados(id_estado INT PRIMARY KEY,nombre_estado VARCHAR(50));
  INSERT INTO estados VALUES(1,'Pendiente');
  CREATE TABLE arreglos(id_arreglo INT PRIMARY KEY,descripcion TEXT,fecha_ingreso DATE,hora_ingreso TIME,fecha_entrega DATE,hora_entrega TIME,valor DECIMAL(14,2),saldo_verificable BOOL,fecha_real_entrega DATE,id_estado INT);
  INSERT INTO arreglos VALUES (7,'Silicona','2026-12-22','12:00','2026-12-23','17:00',18000,1,NULL,1),(8,'Sin precio','2026-12-22','12:00','2026-12-23','17:00',0,1,NULL,1);
  CREATE TABLE pagos(id_pago INT PRIMARY KEY,id_arreglo INT,monto DECIMAL(14,2));
  INSERT INTO pagos VALUES(1,7,10000);
  CREATE TABLE pedidos_producto(id_pedido BIGINT UNSIGNED PRIMARY KEY,observaciones TEXT,fecha_prevista DATE,hora_prevista TIME,fecha_ingreso DATE,precio_unitario DECIMAL(14,2),valor DECIMAL(14,2),cantidad INT,descuento DECIMAL(14,2),saldo_verificable BOOL,fecha_entrega DATE,estado_original VARCHAR(50));
  INSERT INTO pedidos_producto VALUES(13,'Nota','2026-12-23','17:00','2026-12-22',20000,40000,2,5000,1,NULL,'Pendiente');
  CREATE TABLE pagos_pedido_producto(id_pago INT PRIMARY KEY,id_pedido BIGINT UNSIGNED,monto DECIMAL(14,2));
  INSERT INTO pagos_pedido_producto VALUES(1,13,10000);
  `);
  const migration=fs.readFileSync('sql/migracion_edicion_arreglos.sql','utf8');await c.query(migration);
  const [roles]=await c.query('SELECT nombre_rol,permisos FROM roles LEFT JOIN rol_permisos USING(id_rol) ORDER BY id_rol');
  const perms=roles.map(r=>efectivos(r.nombre_rol,r.permisos));
  assert(perms[1].includes('arreglos:editar')&&perms[1].includes('pedidos:editar'));
  assert(perms[2].includes('pedidos:editar')&&!perms[2].includes('arreglos:editar'));
  assert(!perms[3].includes('arreglos:editar'));assert(perms[4].includes('arreglos:editar'));
  const actor={sub:42,nombre_rol:'Recepción',permisos:perms[1]};
  async function tx(fn){await c.beginTransaction();try{const res=await fn();await c.commit();return res;}catch(e){await c.rollback();throw e;}}
  const esperado={descripcion:'Silicona',fecha_entrega:'2026-12-23',hora_entrega:'17:00:00',precio:'18000.00',estado:'Pendiente'};
  await tx(()=>editar(c,'7',{esperado,descripcion:'Silicona y encaje',precio:'45000'},actor));
  await assert.rejects(tx(()=>editar(c,'7',{esperado:{...esperado,descripcion:'Silicona y encaje',precio:'45000.00'},precio:'9999'},actor)),e=>e.status===400);
  await tx(()=>editar(c,'8',{esperado:{...esperado,descripcion:'Sin precio',precio:'0.00'},precio:'23000'},actor));
  const ep={observaciones:'Nota',prevista:'2026-12-23',hora:'17:00',precio:'20000.00',cantidad:2,descuento:'5000.00',estado:'Pendiente'};
  await tx(()=>editarPedido(c,'13',{esperado:ep,observaciones:'Cambio',precio:'25000'},actor));
  await assert.rejects(tx(()=>editarPedido(c,'13',{esperado:{...ep,observaciones:'Cambio',precio:'25000.00'},precio:'7499.99'},actor)),e=>e.status===400);
  const [[a]]=await c.query('SELECT valor,descripcion FROM arreglos WHERE id_arreglo=7');
  const [[p]]=await c.query('SELECT valor,precio_unitario,descuento,observaciones FROM pedidos_producto WHERE id_pedido=13');
  assert.deepEqual(a,{valor:'45000.00',descripcion:'Silicona y encaje'});
  assert.deepEqual(p,{valor:'50000.00',precio_unitario:'25000.00',descuento:'5000.00',observaciones:'Cambio'});
  assert.deepEqual((await c.query('SELECT monto FROM pagos'))[0],[{monto:'10000.00'}]);
  assert.deepEqual((await c.query('SELECT monto FROM pagos_pedido_producto'))[0],[{monto:'10000.00'}]);
  assert.equal((await c.query('SELECT * FROM auditoria_edicion_arreglo'))[0].length,2);
  assert.equal((await c.query('SELECT * FROM auditoria_edicion_pedido'))[0].length,1);
  // Concurrencia real: precio 50.000, abono previo 15.000.
  // Una reducción a 25.000 y un abono nuevo de 20.000 no pueden coexistir.
  const other=await mysql.createConnection({host:'127.0.0.1',port:Number(port),user:'root',password,database:'interfajas_edicion_test'});
  async function race(kind,priceFirst,id){
    const isRepair=kind==='arreglo', table=isRepair?'arreglos':'pedidos_producto',payment=isRepair?'pagos':'pagos_pedido_producto',field=isRepair?'id_arreglo':'id_pedido';
    if(isRepair)await c.execute("INSERT INTO arreglos VALUES (?,'Prueba concurrente','2026-12-22','12:00','2026-12-23','17:00',50000,1,NULL,1)",[id]);
    else await c.execute("INSERT INTO pedidos_producto VALUES (?,'Prueba concurrente','2026-12-23','17:00','2026-12-22',50000,50000,1,0,1,NULL,'Pendiente')",[id]);
    await c.execute("INSERT INTO "+payment+" VALUES (?,?,15000)",[id,id]);
    const expected=isRepair?{descripcion:'Prueba concurrente',fecha_entrega:'2026-12-23',hora_entrega:'17:00:00',precio:'50000.00',estado:'Pendiente'}:{observaciones:'Prueba concurrente',prevista:'2026-12-23',hora:'17:00',precio:'50000.00',cantidad:1,descuento:'0.00',estado:'Pendiente'};
    const change=conn=>isRepair?editar(conn,String(id),{esperado:expected,precio:'25000'},actor):editarPedido(conn,String(id),{esperado:expected,precio:'25000'},actor);
    async function pay(conn){
      const [[row]]=await conn.execute("SELECT valor FROM "+table+" WHERE "+field+"=? FOR UPDATE",[id]);
      const [[sum]]=await conn.execute("SELECT COALESCE(SUM(monto),0) pagado FROM "+payment+" WHERE "+field+"=?",[id]);
      if(Number(row.valor)-Number(sum.pagado)<20000)throw Error('Saldo insuficiente');
      await conn.execute("INSERT INTO "+payment+" VALUES (?,?,20000)",[id+1000,id]);
    }
    await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await other.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await c.beginTransaction();await other.beginTransaction();
    try{
     await (priceFirst?change(c):pay(c));
     const second=(priceFirst?pay(other):change(other)).then(async()=>{await other.commit();return true},async()=>{await other.rollback();return false});
     await c.commit();
     assert.equal(await second,false);
     const [[final]]=await c.query("SELECT valor FROM "+table+" WHERE "+field+"=?",[id]);
     const [[paid]]=await c.query("SELECT SUM(monto) pagado FROM "+payment+" WHERE "+field+"=?",[id]);
     const [[audit]]=await c.query("SELECT COUNT(*) n FROM auditoria_edicion_"+kind+" WHERE "+field+"=?",[id]);
     assert.equal(Number(final.valor),priceFirst?25000:50000);
     assert.equal(Number(paid.pagado),priceFirst?15000:35000);
     assert.equal(Number(audit.n),priceFirst?1:0);
    }catch(e){await c.rollback();await other.rollback();throw e;}
  }
  try{await race('arreglo',true,101);await race('arreglo',false,102);await race('pedido',true,103);await race('pedido',false,104);}finally{await other.end();}
  console.log('Cuatro carreras concurrentes: solo una operación válida por orden; auditoría coherente.');
  // Revocar explícitamente y reejecutar la migración: jamás concederla de nuevo.
  await c.query("UPDATE rol_permisos SET permisos='[\"arreglos:gestionar\",\"pedidos:gestionar\"]' WHERE id_rol=2");
  await c.query(migration);
  const [[r]]=await c.query('SELECT permisos FROM rol_permisos WHERE id_rol=2');
  const revocado={...actor,permisos:efectivos('Recepción',r.permisos)};
  assert(!revocado.permisos.includes('arreglos:editar')&&!revocado.permisos.includes('pedidos:editar'));
  await assert.rejects(tx(()=>editar(c,'7',{esperado,descripcion:'No autorizado'},revocado)),e=>e.status===403);
  await assert.rejects(tx(()=>editarPedido(c,'13',{esperado:ep,observaciones:'No autorizado'},revocado)),e=>e.status===403);
  console.log('MariaDB 10.6: migración y revocación idempotentes; edición y auditoría transaccionales; pagos intactos.');
 }finally{await c.end();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
