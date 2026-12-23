const { esSuper } = require('./tipos-rol');
const pantallasBase = [
  { clave: 'dashboard', nombre: 'Dashboard', editable: false },
  { clave: 'arreglos', nombre: 'Arreglos', editable: true, edicionEditable: true },
  { clave: 'agenda', nombre: 'Agenda', editable: true },
  { clave: 'clientes', nombre: 'Clientes', editable: true },
  { clave: 'informes', nombre: 'Informes', editable: false },
];
const pantallas = [
  ...pantallasBase,
  { clave: 'pedidos', nombre: 'Pedidos', editable: true, edicionEditable: true },
  { clave: 'productos', nombre: 'Productos', editable: true },
  { clave: 'series-documentos', nombre: 'Facturas y remisiones', editable: true },
];
const legacy = pantallasBase.flatMap(p => [p.clave + ':ver', ...(p.editable ? [p.clave + ':gestionar'] : [])]);
const EDITAR_ARREGLO = 'arreglos:editar';
const EDITAR_PEDIDO = 'pedidos:editar';
const permitidos = [...pantallas.flatMap(p => [p.clave + ':ver', ...(p.editable ? [p.clave + ':gestionar'] : [])]), EDITAR_ARREGLO, EDITAR_PEDIDO];
const allowed = new Set(permitidos);
function normalizar(permisos) {
  if (!Array.isArray(permisos) || permisos.length > allowed.size || permisos.some(p => !allowed.has(p))) {
    throw Object.assign(new Error('Selecciona permisos válidos de las pantallas disponibles.'), { status: 400 });
  }
  const set = new Set(permisos);
  for (const permiso of set) if (permiso.endsWith(':gestionar')) set.add(permiso.split(':')[0] + ':ver');
  for (const modulo of ['arreglos','pedidos']) if (set.has(modulo+':editar') && !set.has(modulo+':gestionar')) {
    throw Object.assign(new Error('Editar requiere gestionar el módulo correspondiente.'), { status: 400 });
  }
  return permitidos.filter(p => set.has(p));
}
function efectivos(rol, raw) {
  if (esSuper(rol)) return [...permitidos];
  // Conserva el comportamiento anterior hasta que el admin edite el perfil Empleado.
  if (raw == null) return rol === 'Empleado' ? [...legacy, EDITAR_ARREGLO] : [];
  try { return normalizar(typeof raw === 'string' ? JSON.parse(raw) : raw); }
  catch { return []; } // Nunca otorgar acceso ante datos corruptos.
}
module.exports = { pantallas, normalizar, efectivos, EDITAR_ARREGLO, EDITAR_PEDIDO };
