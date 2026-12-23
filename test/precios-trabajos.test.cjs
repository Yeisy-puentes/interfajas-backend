const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

test('editar precio respeta rol, estado, descuento y pagos existentes', async () => {
  const updates = [];
  let fila = { estado: 'Listo', cantidad: 3, descuento: '5000.00', valor:'50000.00', precio_unitario:'16666.00', saldo_verificable:1, observaciones:'', prevista:null, hora:null, descripcion:'Prueba', fecha_entrega:null,hora_entrega:null };
  const pool = { async getConnection() {
    let pendiente;
    return {
      async query(){},
      async beginTransaction(){},
      async commit(){ if (pendiente) updates.push(pendiente); },
      async rollback(){ pendiente = null; },
      release(){},
      async execute(sql, args) {
        if (sql.includes('FOR UPDATE')) return [[fila]];
        if (sql.includes('SUM(monto)')) return [[{ pagado: '15000.00' }]];
        if(sql.startsWith('INSERT INTO auditoria_edicion_'))return [{}];
        assert.match(sql, /^UPDATE (arreglos SET descripcion=|pedidos_producto SET observaciones=)/);
        pendiente = sql.includes('arreglos SET')?[args[3],args[4]]:[args[3],args[4],args[5]];
        return [{}];
      },
    };
  }};
  const db = require.resolve('../src/config/db');
  require.cache[db] = { exports: pool };
  const usuarios = require.resolve('../src/repositories/usuario.repository');
  require.cache[usuarios] = { exports: {} };
  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.usuario = { sub:1,nombre_rol: req.get('test-role'), permisos: (req.get('test-permissions') || '').split(',') };
    next();
  }, require('../src/routes/precios-trabajos.routes'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const patch = (ruta, precio, rol='Administrador', permisos='arreglos:gestionar,arreglos:editar,pedidos:gestionar,pedidos:editar') =>
    fetch('http://127.0.0.1:' + server.address().port + ruta, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'test-role': rol, 'test-permissions': permisos },
      body: JSON.stringify({ precio }),
    });
  try {
    assert.equal((await patch('/arreglos/7', '20000', 'Empleado','arreglos:gestionar')).status, 403);
    assert.equal((await patch('/pedidos/8', '20000', 'Administrador', 'pedidos:ver')).status, 403);
    assert.equal((await patch('/arreglos/7', '20000.001')).status, 400);
    assert.equal((await patch('/arreglos/7', '14999.99')).status, 400);
    assert.equal((await patch('/pedidos/8', '6666.66')).status, 400);
    assert.equal(updates.length, 0);
    assert.equal((await patch('/arreglos/7', '15000')).status, 200);
    const pedido = await patch('/pedidos/8', '7100.01', 'Superadministrador', '');
    assert.equal(pedido.status, 200);
    assert.deepEqual(await pedido.json(), { valor:'21300.03' });
    assert.deepEqual(updates, [['15000.00','7'],['7100.01','21300.03','8']]);
    fila.estado = 'Entregado';
    assert.equal((await patch('/arreglos/7', '20000')).status, 409);
    assert.equal((await patch('/pedidos/8', '20000')).status, 409);
    fila.estado = 'Listo'; fila.entrega = '2026-12-09';
    assert.equal((await patch('/pedidos/8', '20000')).status, 409);
    fila = undefined;
    assert.equal((await patch('/arreglos/7', '20000')).status, 404);
    assert.equal(updates.length, 2);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
