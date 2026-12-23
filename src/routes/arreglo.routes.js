const { Router } = require('express');
const controller = require('../controllers/arreglo.controller');

const { requirePermission } = require('../middlewares/auth.middleware');
const router = Router();

router.get('/', controller.getAll);
router.get('/:id', requirePermission('arreglos:ver', 'clientes:ver'), controller.getById);
router.post('/', controller.create);
router.put('/:id', (req,res,next)=>{
  if(Object.keys(req.body||{}).some(k=>k!=='id_estado'))return requirePermission('arreglos:editar')(req,res,next);
  return next();
}, controller.update);
router.patch('/:id/edicion', requirePermission('arreglos:editar'), require('./edicion-arreglo.handler'));
router.delete('/:id', controller.remove);
router.post('/:id/notificar', controller.notificar);

module.exports = router;
