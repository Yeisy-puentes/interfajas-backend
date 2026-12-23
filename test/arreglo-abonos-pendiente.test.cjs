const test = require('node:test');
const assert = require('node:assert/strict');

test('dos abonos y el pago del resto no entregan un arreglo pendiente', async () => {
  const payments = new Map();
  let commits = 0, rollbacks = 0;
  const conn = {
    async beginTransaction() {},
    async commit() { commits++; },
    async rollback() { rollbacks++; },
    release() {},
    async execute(sql, args) {
      if (sql.includes('FOR UPDATE')) return [[{ valor: '50000.00', saldo_verificable: 1, nombre_estado: 'Pendiente', archivado: 0 }]];
      if (sql.includes('AND operacion')) return [[payments.get(args[1])].filter(Boolean)];
      if (sql.includes('SUM(monto)')) return [[{ monto: String([...payments.values()].reduce((sum, row) => sum + Number(row.monto), 0)) }]];
      if (sql.includes('FROM tipo_pago')) return [[{ id_tipo_pago: 1 }]];
      if (sql.startsWith('INSERT INTO pagos')) {
        const id_pago = payments.size + 1;
        payments.set(args[4], { id_pago, monto: args[0], id_tipo_pago: args[2] });
        return [{ insertId: id_pago }];
      }
      assert.fail('No debe modificar el arreglo al recibir un pago en Pendiente');
    },
  };
  function inject(name, exports) {
    const id = require.resolve(name);
    require.cache[id] = { id, filename: id, loaded: true, exports };
  }
  inject('../src/config/db', { async getConnection() { return conn; } });
  inject('../src/repositories/pagos.repository', { async findById(id) { return [...payments.values()].find(p => p.id_pago === id); } });
  const service = require('../src/services/pagos.service');
  const pay = (monto, digit) => service.create({
    id_arreglo: 8, monto, id_tipo_pago: 1, fecha_pago: '2026-12-14', operacion: digit.repeat(32),
  });

  assert.equal((await pay('15000.00', '1')).id_pago, 1);
  assert.equal((await pay('10000.00', '2')).id_pago, 2);
  assert.equal((await pay('10000.00', '2')).id_pago, 2);
  await assert.rejects(pay('25001.00', '3'), { status: 400 });
  assert.equal((await pay('25000.00', '4')).id_pago, 3);
  await assert.rejects(pay('1.00', '5'), { status: 400 });
  assert.deepEqual([...payments.values()].map(p => p.monto), ['15000.00', '10000.00', '25000.00']);
  assert.equal(commits, 4);
  assert.equal(rollbacks, 2);
});
