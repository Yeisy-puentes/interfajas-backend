const asyncHandler = require('../utils/asyncHandler');
const service = require('../services/arreglo.service');
const repo = require('../repositories/arreglo.repository');
const {paginado,leerPagina,buscar}=require('../utils/paginacion');
const {fecha:fechaValida}=require('../utils/ventas');

const getAll = asyncHandler(async (req, res) => {
  const { id_estado, id_cliente, fecha_entrega, q } = req.query;
  const user = req.usuario;
  const full = user.nombre_rol === 'Superadministrador' || user.permisos.some(p => ['arreglos:ver', 'clientes:ver'].includes(p));
  if (paginado(req.query)) {
    if (!full) return res.status(403).json({error:'No tienes acceso al listado de arreglos'});
    const {estado='all',id_cliente:cliente,fecha,vista,desde,hasta,id_arreglo:exacto,conSaldo}=req.query;
    const clienteVista= ['historial','activos-cliente','resumen-cliente'].includes(vista);
    if (clienteVista && !cliente || [desde,hasta].some(d=>d!==undefined&&!fechaValida(d))
      || desde && hasta && desde>hasta || exacto!==undefined && (typeof exacto!=='string'||! /^-?[1-9]\d{0,9}$/.test(exacto))
      || conSaldo!==undefined && conSaldo!=='1'
      || !clienteVista && [desde,hasta,exacto,conSaldo].some(v=>v!==undefined)) return res.status(400).json({error:'Filtros inválidos'});
    if (!['all','pendiente','en_proceso','listo','entregado','dado_de_baja'].includes(estado)
        || cliente!==undefined&&(typeof cliente!=='string'||!/^[1-9]\d{0,9}$/.test(cliente))
        || fecha!==undefined&&!fechaValida(fecha)) return res.status(400).json({error:'Filtros inválidos'});
    const response=await repo.consultarPagina(leerPagina(req.query),{q:buscar(req.query.q),fecha,estado,cliente,vista,desde,hasta,exacto,conSaldo});
    return res.set('Cache-Control','no-store').json(response);
  }

  if (req.query.vista === 'tablero') {
    if (!(user.nombre_rol === 'Superadministrador' || user.permisos.includes('dashboard:ver'))) {
      return res.status(403).json({error:'No tienes acceso al tablero'});
    }
    res.set('Cache-Control','no-store');
    const filas = await service.getAll({activos:true});
    const activos = new Set(['Pendiente','En Proceso','Listo']);
    // Proyección del tablero: no envía cédulas, correos, pagos ni saldos.
    return res.json(filas.filter(r => activos.has(r.nombre_estado)).map(r => ({
      id_arreglo:r.id_arreglo, numero_visible:r.numero_visible, id_cliente:r.id_cliente,
      nombre_completo:r.nombre_completo, telefono:r.telefono, descripcion:r.descripcion,
      id_estado:r.id_estado, nombre_estado:r.nombre_estado,
      fecha_ingreso:r.fecha_ingreso, hora_ingreso:r.hora_ingreso, fecha_entrega:r.fecha_entrega, hora_entrega:r.hora_entrega,
    })));
  }

  if (id_cliente !== undefined && (typeof id_cliente !== 'string' || !/^[1-9]\d{0,9}$/.test(id_cliente))
      || q !== undefined && (typeof q !== 'string' || q.length > 100)
      || id_estado !== undefined && (typeof id_estado !== 'string' || !/^[1-9]\d{0,9}$/.test(id_estado))
      || fecha_entrega !== undefined && (typeof fecha_entrega !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fecha_entrega))) {
    return res.status(400).json({error:'Filtros inválidos'});
  }
  res.set('Cache-Control','no-store');
  // Roles de agenda/tablero ven solo su proyección, nunca los datos de la ficha.
  if (!full && !fecha_entrega) return res.status(400).json({error:'Selecciona una fecha o la vista de tablero'});
  const rows = await service.getAll(full ? {id_estado,id_cliente,fecha_entrega,q} : {fecha_entrega});
  if (full) return res.json(rows);
  const agenda = user.permisos.includes('agenda:ver');
  return res.json(rows.map(r => ({
    id_arreglo: r.id_arreglo, numero_visible:r.numero_visible, estado_visible:r.estado_visible, id_cliente: r.id_cliente, nombre_completo: r.nombre_completo,
    telefono: r.telefono, descripcion: r.descripcion, id_estado: r.id_estado, nombre_estado: r.nombre_estado,
    fecha_ingreso: r.fecha_ingreso, hora_ingreso: r.hora_ingreso, fecha_entrega: r.fecha_entrega,
    hora_entrega: r.hora_entrega, ...(agenda && { valor: r.valor, pagado: r.pagado, saldo_pendiente: r.saldo_pendiente }),
  })));
});

const getById = asyncHandler(async (req, res) => {
  res.json(await service.getById(req.params.id));
});

const create = asyncHandler(async (req, res) => {
  // El usuario que registra el arreglo sale del token (req.usuario.sub), no del body.
  const item = await service.create({ ...req.body, id_usuario: req.usuario?.sub ?? null });
  res.status(201).json(item);
});

const update = asyncHandler(async (req, res) => {
  res.json(await service.update(req.params.id, req.body, req.usuario.sub));
});

const remove = asyncHandler(async (req, res) => {
  await service.remove(req.params.id);
  res.status(204).send();
});

const notificar = asyncHandler(async (req, res) => {
  res.json(await service.notificarListo(req.params.id));
});

module.exports = { getAll, getById, create, update, remove, notificar };
