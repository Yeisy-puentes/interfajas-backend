const pool = require('../config/db');
const {comoLike,metadatos,desplazamiento}=require('../utils/paginacion');
const { siguienteNumeroTrabajo } = require('../utils/consecutivos-trabajo');

// Como en Agenda, las fechas DATE son días de calendario, no instantes UTC.
const SELECT_BASE = `
  SELECT
    a.id_arreglo, a.descripcion,
    DATE_FORMAT(a.fecha_ingreso, '%Y-%m-%d') AS fecha_ingreso, a.hora_ingreso,
    DATE_FORMAT(a.fecha_entrega, '%Y-%m-%d') AS fecha_entrega, a.hora_entrega, a.valor,
    a.id_cliente, a.id_estado, a.id_usuario,
    CAST(COALESCE(a.numero_operativo, a.referencia_anterior, a.id_arreglo) AS CHAR) AS numero_visible,
    DATE_FORMAT(a.fecha_real_entrega, '%Y-%m-%d') AS fecha_real_entrega,
    IF(LOWER(a.estado_anterior)='archivado' AND e.nombre_estado='Entregado', 'Archivado', NULL) estado_visible,
    p.nombre_completo, p.cedula, p.correo, p.telefono,
    e.nombre_estado, e.orden AS estado_orden,
    u.nombre_completo AS usuario_nombre,
    COALESCE(pg.pagado, 0) AS pagado,
    IF(a.saldo_verificable AND a.valor>=COALESCE(pg.pagado,0), a.valor - COALESCE(pg.pagado,0), NULL) AS saldo_pendiente
  FROM arreglos a
  JOIN clientes p ON p.id_cliente = a.id_cliente
  JOIN estados e ON e.id_estado = a.id_estado
  LEFT JOIN usuarios u ON u.id_usuario = a.id_usuario
  LEFT JOIN (
    SELECT id_arreglo, SUM(monto) AS pagado FROM pagos GROUP BY id_arreglo
  ) pg ON pg.id_arreglo = a.id_arreglo
`;

function buildFiltros({ id_estado, id_cliente, fecha_entrega, q, activos=false }) {
  const condiciones = [];
  const params = [];
  if(activos)condiciones.push("e.nombre_estado IN ('Pendiente','En Proceso','Listo')");

  if (id_estado) {
    condiciones.push('a.id_estado = ?');
    params.push(id_estado);
  }
  if (id_cliente) {
    condiciones.push('a.id_cliente = ?');
    params.push(id_cliente);
  }
  if (fecha_entrega) {
    condiciones.push('a.fecha_entrega = ?');
    params.push(fecha_entrega);
  }
  if (q) {
    condiciones.push('(p.nombre_completo LIKE ? OR p.cedula LIKE ? OR a.descripcion LIKE ? OR a.id_arreglo LIKE ? OR COALESCE(a.numero_operativo, a.referencia_anterior, a.id_arreglo) LIKE ?)');
    params.push(...Array(5).fill('%'+q+'%'));
  }

  return {
    where: condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '',
    params,
  };
}

const estadosGestion={
 pendiente:['Pendiente'],en_proceso:['En Proceso','En Taller'],
 listo:['Listo'],entregado:['Entregado'],dado_de_baja:['Dado de baja'],
};
const grupoEstado = `CASE e.nombre_estado WHEN 'Pendiente' THEN 'pendiente' WHEN 'En Proceso' THEN 'en_proceso'
 WHEN 'En Taller' THEN 'en_proceso' WHEN 'Listo' THEN 'listo' WHEN 'Entregado' THEN 'entregado'
 WHEN 'Dado de baja' THEN 'dado_de_baja' ELSE 'otro' END`;
async function consultarPagina(solicitud, {q,fecha,estado,cliente,vista,desde,hasta,exacto,conSaldo}) {
 const filtros=[], args=[];
 if(cliente){filtros.push('a.id_cliente=?');args.push(cliente);}
 const historial=vista==='historial', activos=vista==='activos-cliente';
 const debe = `IF(a.saldo_verificable AND a.valor>=COALESCE(pg.pagado,0), a.valor-COALESCE(pg.pagado,0), NULL)`;
 const saldoJoin = ' LEFT JOIN (SELECT z.id_arreglo,SUM(z.monto) pagado FROM pagos z JOIN arreglos az USING(id_arreglo) WHERE az.id_cliente=? GROUP BY z.id_arreglo) pg USING(id_arreglo)';
 if(vista==='resumen-cliente'){
   const [[r]]=await pool.query(`SELECT COUNT(*) total, COALESCE(SUM(saldo>0),0) cantidad, COALESCE(SUM(saldo),0) pendiente,
     COALESCE(SUM(saldo IS NULL),0) porConciliar FROM (SELECT ${debe} saldo FROM arreglos a ${saldoJoin} WHERE a.id_cliente=?) saldos`,[cliente,cliente]);
   return {items:[],conteos:{all:Number(r.total)},resumen:r,paginacion:metadatos(0,solicitud,0)};
 }
 if (activos) filtros.push("e.nombre_estado IN ('Pendiente','En Proceso','En Taller','Listo')");
 if(desde){filtros.push('a.fecha_ingreso>=?');args.push(desde);}
 if(hasta){filtros.push('a.fecha_ingreso<=?');args.push(hasta);}
 if(exacto){filtros.push('a.id_arreglo=?');args.push(exacto);}
 if(conSaldo) filtros.push(debe+' > 0');
 if(fecha){filtros.push('(a.fecha_entrega=? OR a.fecha_ingreso=?)');args.push(fecha,fecha);}
 else if(q && historial) {
   filtros.push(`(CAST(a.id_arreglo AS CHAR) LIKE ? ESCAPE '=' OR CONCAT('R', COALESCE(a.numero_operativo,a.referencia_anterior,a.id_arreglo)) LIKE ? ESCAPE '=')`);
   args.push(comoLike(q),comoLike(q));
 }
 else if(q){
  filtros.push(`(p.nombre_completo LIKE ? ESCAPE '=' OR p.cedula LIKE ? ESCAPE '=' OR a.descripcion LIKE ? ESCAPE '='
     OR CAST(a.id_arreglo AS CHAR) LIKE ? ESCAPE '='
     OR CONCAT('R',COALESCE(a.numero_operativo,a.referencia_anterior,a.id_arreglo)) LIKE ? ESCAPE '=')`);
  args.push(...Array(5).fill(comoLike(q)));
 }
 const origen='FROM arreglos a JOIN clientes p USING(id_cliente) JOIN estados e USING(id_estado)'+(conSaldo?saldoJoin:'');
 if(conSaldo) args.unshift(cliente);
 const where=lista=>lista.length?' WHERE '+lista.join(' AND '):'';
 const [grupos]=await pool.query(`SELECT ${grupoEstado} estado,COUNT(*) total ${origen}${where(filtros)} GROUP BY estado`,args);
 const conteos=Object.fromEntries(grupos.map(x=>[x.estado,Number(x.total)]));
 conteos.all=grupos.reduce((n,x)=>n+Number(x.total),0);
 const total=estado==='all'?conteos.all:(conteos[estado]??0);
 if(estado!=='all'){filtros.push('e.nombre_estado IN (?)');args.push(estadosGestion[estado]);}
 const d=estado==='pendiente'?'ASC':'DESC';
 const orden=activos ? " ORDER BY COALESCE(a.fecha_entrega,'9999-12-31'), COALESCE(a.hora_entrega,'23:59:59'),a.id_arreglo"
 : historial ? ' ORDER BY COALESCE(a.fecha_entrega,a.fecha_ingreso) DESC,ABS(a.id_arreglo) DESC,a.id_arreglo DESC'
 : ` ORDER BY COALESCE(a.fecha_entrega,a.fecha_ingreso) ${d}, COALESCE(a.hora_entrega,'00:00:00') ${d},
   ABS(a.id_arreglo) ${d},a.id_arreglo ${d}`;
 const select=SELECT_BASE.replace('SELECT','SELECT (SELECT tp.tipo_pago FROM pagos z LEFT JOIN tipo_pago tp USING(id_tipo_pago) WHERE z.id_arreglo=a.id_arreglo ORDER BY z.fecha_pago DESC,z.id_pago DESC LIMIT 1) ultimo_metodo,')
   .replace('FROM arreglos a','FROM seleccion JOIN arreglos a USING(id_arreglo)')
   .replace('FROM pagos GROUP BY id_arreglo','FROM pagos JOIN seleccion USING(id_arreglo) GROUP BY id_arreglo');
 const [items]=await pool.query(`WITH seleccion AS (SELECT a.id_arreglo ${origen}${where(filtros)}${orden} LIMIT ? OFFSET ?) ${select}${orden}`,
   [...args,solicitud.porPagina,desplazamiento(total,solicitud)]);
 return {items,conteos,paginacion:metadatos(total,solicitud,items.length)};
}
async function findAll(filtros = {}) {
  const { where, params } = buildFiltros(filtros);
  const [rows] = await pool.query(
    `${SELECT_BASE} ${where} ORDER BY a.fecha_ingreso DESC, COALESCE(a.numero_operativo, a.referencia_anterior, a.id_arreglo) DESC, a.id_arreglo DESC`,
    params
  );
  return rows;
}

async function findById(id, db = pool) {
  const [rows] = await db.query(`${SELECT_BASE} WHERE a.id_arreglo = ?`, [id]);
  return rows[0];
}

/** Inserta y devuelve el id. `conn` permite usarlo dentro de una transacción. */
async function insert({ descripcion, fecha_ingreso, hora_ingreso, fecha_entrega, hora_entrega, valor, id_cliente, id_estado, id_usuario }, conn) {
  const numero = await siguienteNumeroTrabajo(conn, 'arreglo');
  const [result] = await conn.query(
    `INSERT INTO arreglos (descripcion, fecha_ingreso, hora_ingreso, fecha_entrega, hora_entrega, valor, id_cliente, id_estado, id_usuario, numero_operativo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [descripcion, fecha_ingreso, hora_ingreso, fecha_entrega, hora_entrega, valor, id_cliente, id_estado, id_usuario, numero]
  );
  return result.insertId;
}

async function create(data) {
  const conn = await pool.getConnection();
  let id;
  try {
    await conn.beginTransaction();
    id = await insert(data, conn);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
  return findById(id);
}

async function update(id, { descripcion, fecha_ingreso, hora_ingreso, fecha_entrega, hora_entrega, id_cliente, id_estado, id_usuario, nombre_estado }, db = pool) {
  await db.query(
    `UPDATE arreglos
     SET fecha_real_entrega = IF(id_estado<>? AND ?='Entregado',DATE(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')),fecha_real_entrega),
         hora_real_entrega = IF(id_estado<>? AND ?='Entregado',TIME(CONVERT_TZ(UTC_TIMESTAMP(),'+00:00','-05:00')),hora_real_entrega),
         descripcion = ?, fecha_ingreso = ?, hora_ingreso = ?, fecha_entrega = ?, hora_entrega = ?,
         id_cliente = ?, id_estado = ?, id_usuario = ?
     WHERE id_arreglo = ? AND id_estado NOT IN (SELECT id_estado FROM estados WHERE nombre_estado='Dado de baja')`,
    [id_estado, nombre_estado, id_estado, nombre_estado, descripcion, fecha_ingreso, hora_ingreso, fecha_entrega, hora_entrega, id_cliente, id_estado, id_usuario, id]
  );
  return findById(id, db);
}

async function remove(id) {
  const [result] = await pool.query("DELETE FROM arreglos WHERE id_arreglo = ? AND id_estado NOT IN (SELECT id_estado FROM estados WHERE nombre_estado='Dado de baja')", [id]);
  return result.affectedRows > 0;
}

module.exports = { consultarPagina, insert, findAll, findById, create, update, remove };
