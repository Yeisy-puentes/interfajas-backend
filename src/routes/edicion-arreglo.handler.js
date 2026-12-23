const pool=require('../config/db');
const repo=require('../repositories/arreglo.repository');
const {trans}=require('../utils/ventas');
const {editar}=require('../services/edicion-arreglo');
module.exports=(req,res,next)=>trans(pool,res,next,async c=>{
 await editar(c,req.params.id,req.body,req.usuario);
 return [200,await repo.findById(req.params.id,c)];
},{lecturaConfirmada:true});
