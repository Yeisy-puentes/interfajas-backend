const pool = require('../config/db');
const repo = require('../repositories/arreglo.repository');
const pagosRepo = require('../repositories/pagos.repository');
const tipoPagoRepo = require('../repositories/tipoPago.repository');
const estadoRepo = require('../repositories/estado.repository');
const emailService = require('../services/email.service');
const { normalizarHora } = require('../utils/hora');

const relojRecepcion = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function recepcionActual() {
  const { year,month,day,hour,minute,second } = Object.fromEntries(relojRecepcion.formatToParts(new Date()).map(p => [p.type,p.value]));
  return {fecha_ingreso: year+'-'+month+'-'+day, hora_ingreso: hour+':'+minute+':'+second};
}

const ESTADO_INICIAL = 'Pendiente';
const ESTADO_LISTO = 'Listo';

function notFoundError() {
  const err = new Error('Arreglo no encontrado');
  err.status = 404;
  return err;
}

function badRequest(mensaje) {
  const err = new Error(mensaje);
  err.status = 400;
  return err;
}

async function getAll(filtros) {
  return repo.findAll(filtros);
}

async function getById(id) {
  const item = await repo.findById(id);
  if (!item) throw notFoundError();
  return item;
}

async function resolverIdEstado(id_estado) {
  if (!id_estado) {
    const inicial = await estadoRepo.findByNombre(ESTADO_INICIAL);
    if (!inicial) throw badRequest(`No existe el estado inicial "${ESTADO_INICIAL}" en la tabla estado`);
    return inicial.id_estado;
  }
  const estado = await estadoRepo.findById(id_estado);
  if (!estado) throw badRequest('id_estado inválido');
  if (estado.nombre_estado === 'Dado de baja') throw badRequest('Usa la opción Dar de baja.');
  return estado.id_estado;
}

async function notificarSiListo(arregloActualizado, idEstadoAnterior) {
  const estadoListo = await estadoRepo.findByNombre(ESTADO_LISTO);
  const paseAListo = estadoListo
    && arregloActualizado.id_estado === estadoListo.id_estado
    && idEstadoAnterior !== estadoListo.id_estado;

  if (!paseAListo) return null;

  return emailService.enviarArregloListo({
    cliente: {
      nombre_completo: arregloActualizado.nombre_completo,
      correo: arregloActualizado.correo,
    },
    arreglo: arregloActualizado,
    saldoPendiente: Number(arregloActualizado.saldo_pendiente),
  });
}

/** 'YYYY-MM-DD' de un DATE que puede venir como string o como Date (mysql2). */
function claveFecha(fecha) {
  if (!fecha) return null;
  if (fecha instanceof Date) {
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    return `${fecha.getFullYear()}-${mes}-${dia}`;
  }
  return String(fecha).slice(0, 10);
}

/** Si la entrega es el mismo día del ingreso, la hora de entrega no puede ser anterior. */
function validarHoras({ fecha_ingreso, hora_ingreso, fecha_entrega, hora_entrega }) {
  const mismoDia = fecha_entrega && claveFecha(fecha_ingreso) === claveFecha(fecha_entrega);
  if (mismoDia && hora_ingreso && hora_entrega && hora_entrega < hora_ingreso) {
    throw badRequest('La hora de entrega no puede ser anterior a la hora de ingreso el mismo día');
  }
}

function validarFechaEntrega(fecha) {
  const match = typeof fecha === 'string' && /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(fecha);
  if (!match || new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])).toISOString().slice(0, 10) !== fecha) {
    throw badRequest('Ingresa una fecha de entrega válida.');
  }
  return fecha;
}

async function create(data) {
  const requeridos = ['valor', 'id_cliente'];
  const faltante = requeridos.find((campo) => !data[campo] && data[campo] !== 0);
  if (faltante) throw badRequest(`${faltante} es requerido`);
  if (Number(data.valor) < 0) throw badRequest('valor debe ser mayor o igual a 0');

  const fecha_entrega = validarFechaEntrega(data.fecha_entrega);
  const {fecha_ingreso, hora_ingreso} = recepcionActual();
  const hora_entrega = normalizarHora(data.hora_entrega, 'hora_entrega');
  if (!hora_entrega) throw badRequest('Ingresa la hora estimada de entrega.');
  if (fecha_entrega < fecha_ingreso) {
    throw badRequest('La fecha de entrega no puede ser anterior a la fecha de ingreso.');
  }
  validarHoras({ fecha_ingreso, hora_ingreso, fecha_entrega, hora_entrega });
  const id_estado = await resolverIdEstado(data.id_estado);

  const abono = await validarAbonoInicial(data.abono_inicial, Number(data.valor), fecha_ingreso);

  // El arreglo y su abono se guardan juntos: si falla el abono, no queda el arreglo a medias.
  const conn = await pool.getConnection();
  let id;
  try {
    await conn.beginTransaction();
    id = await repo.insert({
      descripcion: data.descripcion ?? null,
      fecha_ingreso,
      hora_ingreso,
      fecha_entrega,
      hora_entrega,
      valor: data.valor,
      id_cliente: data.id_cliente,
      id_estado,
      id_usuario: data.id_usuario ?? null,
    }, conn);
    if (abono) await pagosRepo.insert({ ...abono, id_arreglo: id }, conn);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return repo.findById(id);
}

/** Abono opcional al crear el arreglo: { monto, id_tipo_pago }. Devuelve null si no hay abono. */
async function validarAbonoInicial(abono, valor, fechaIngreso) {
  if (!abono || !Number(abono.monto)) return null;

  const monto = Number(abono.monto);
  if (monto < 0) throw badRequest('El abono debe ser mayor a 0');
  if (monto > valor) throw badRequest('El abono no puede ser mayor al valor del arreglo');
  if (!abono.id_tipo_pago) throw badRequest('Selecciona el método de pago del abono');

  const tipoPago = await tipoPagoRepo.findById(abono.id_tipo_pago);
  if (!tipoPago) throw badRequest('id_tipo_pago inválido');

  return {
    monto,
    id_tipo_pago: tipoPago.id_tipo_pago,
    fecha_pago: fechaIngreso,
  };
}

async function update(id, data, usuario) {
  // Los cambios de estado (incluso de un cliente anterior) se serializan con
  // los cambios de precio y abonos; una lectura obsoleta no pisa la descripción.
  const conn=await pool.getConnection();
  let actual, actualizado;
  try {
    await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await conn.beginTransaction();
    const [[locked]]=await conn.execute('SELECT id_arreglo FROM arreglos WHERE id_arreglo=? FOR UPDATE',[id]);
    if(!locked)throw notFoundError();
    actual=await repo.findById(id,conn);
    if(!actual)throw notFoundError();
    if (actual.nombre_estado === 'Dado de baja') throw badRequest('El arreglo ya está dado de baja.');
    const id_estado = data.id_estado ? await resolverIdEstado(data.id_estado) : actual.id_estado;
  
    // Clientes anteriores pueden seguir enviando el valor sin cambios.
    if (data.valor != null && (actual.valor == null || Number(data.valor) !== Number(actual.valor))) {
      throw badRequest('Para cambiar el valor usa la acción Editar precio.');
    }
  
    const {fecha_ingreso, hora_ingreso} = actual;
    const hora_entrega = data.hora_entrega !== undefined
      ? normalizarHora(data.hora_entrega, 'hora_entrega')
      : actual.hora_entrega;
    const fecha_entrega = data.fecha_entrega ?? actual.fecha_entrega;
    if (claveFecha(fecha_entrega) !== claveFecha(actual.fecha_entrega) || hora_entrega !== actual.hora_entrega) {
      if (fecha_entrega && fecha_ingreso && claveFecha(fecha_entrega) < claveFecha(fecha_ingreso)) {
        throw badRequest('La fecha de entrega no puede ser anterior a la fecha de ingreso.');
      }
      validarHoras({ fecha_ingreso, hora_ingreso, fecha_entrega, hora_entrega });
    }
  
    actualizado = await repo.update(id, {
      descripcion: data.descripcion ?? actual.descripcion,
      fecha_ingreso,
      hora_ingreso,
      fecha_entrega,
      hora_entrega,
      id_cliente: data.id_cliente ?? actual.id_cliente,
      id_estado,
      nombre_estado: (await estadoRepo.findById(id_estado))?.nombre_estado,
      // Quien registró el arreglo no cambia al editarlo.
      id_usuario: actual.id_usuario,
    }, conn);
  

    // El editor histórico sigue disponible para cliente/estado; las correcciones
    // de datos hechas por él también se registran, sin alterar el autor inicial.
    const foto=r=>({descripcion:r.descripcion,fecha_entrega:claveFecha(r.fecha_entrega),hora_entrega:r.hora_entrega,
      precio:r.valor==null?null:String(r.valor),id_cliente:r.id_cliente,estado:r.nombre_estado});
    const anterior=foto(actual), nuevo=foto(actualizado);
    const cambioDatos=['descripcion','fecha_entrega','hora_entrega','id_cliente'].some(k=>String(anterior[k]??'')!==String(nuevo[k]??''));
    if(cambioDatos) {
      if(!Number.isSafeInteger(Number(usuario))||Number(usuario)<=0)throw badRequest('Sesión inválida.');
      await conn.execute('INSERT INTO auditoria_edicion_arreglo(id_arreglo,id_usuario,fecha_utc,anterior,nuevo) VALUES (?,?,UTC_TIMESTAMP(6),?,?)',
        [id,usuario,JSON.stringify(anterior),JSON.stringify(nuevo)]);
    }
    await conn.commit();
  } catch(error) {await conn.rollback();throw error;}
  finally{conn.release();}
  const resultadoCorreo = await notificarSiListo(actualizado, actual.id_estado);
  return { ...actualizado, notificacion_correo: resultadoCorreo };
}

async function notificarListo(id) {
  const arreglo = await getById(id);
  if (arreglo.nombre_estado === 'Dado de baja') throw badRequest('El arreglo ya está dado de baja.');
  return emailService.enviarArregloListo({
    cliente: { nombre_completo: arreglo.nombre_completo, correo: arreglo.correo },
    arreglo,
    saldoPendiente: Number(arreglo.saldo_pendiente),
  });
}

async function remove(id) {
  if ((await getById(id)).nombre_estado === 'Dado de baja') throw badRequest('Un arreglo dado de baja conserva su historial.');
  await getById(id);
  return repo.remove(id);
}

module.exports = { getAll, getById, create, update, remove, notificarListo };
