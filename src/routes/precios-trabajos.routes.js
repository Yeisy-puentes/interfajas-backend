const {Router}=require('express');
const pool=require('../config/db');
const {requirePermission}=require('../middlewares/auth.middleware');
const {trans}=require('../utils/ventas');
const {editar:editarArreglo}=require('../services/edicion-arreglo');
const {editarPedido}=require('../services/edicion-pedido');
const router=Router();
router.patch('/arreglos/:id',requirePermission('arreglos:editar'),(req,res,next)=>trans(pool,res,next,async c=>{
 const resultado=await editarArreglo(c,req.params.id,{precio:req.body?.precio},req.usuario,{legacy:true});
 return [200,{valor:resultado.precio}];
},{lecturaConfirmada:true}));
router.patch('/pedidos/:id',requirePermission('pedidos:editar'),(req,res,next)=>trans(pool,res,next,async c=>{
 const resultado=await editarPedido(c,req.params.id,{precio:req.body?.precio},req.usuario,{legacy:true});
 return [200,{valor:resultado.valor}];
},{lecturaConfirmada:true}));
module.exports=router;
