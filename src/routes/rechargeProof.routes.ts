import express,{Router} from "express";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import {v2 as cloudinary} from "cloudinary";
import {prisma} from "../config/prisma";
import type {AuthRequest} from "../middleware/auth.middleware";
import {cloud} from "../services/cloudinary.service";

const router=Router();
const prefix="recharge-proofs/";
router.put("/:id/proof",express.raw({type:["image/jpeg","image/png"],limit:"4mb"}),async(req:AuthRequest,res)=>{
  const id=String(req.params.id);
  const where={id,userId:req.user!.userId,status:"PENDING_PAYMENT" as const};
  const row=await prisma.addMoneyRequest.findFirst({where:{...where,expiresAt:{gt:new Date()}},select:{screenshotUrl:true}});
  if(!row)return res.status(409).json({message:"This request is no longer accepting proof"});
  if(!Buffer.isBuffer(req.body))return res.status(400).json({message:"Choose a PNG or JPEG screenshot"});
  let image:Buffer;
  try{
    const input=sharp(req.body,{limitInputPixels:16000000});
    if(!["png","jpeg"].includes((await input.metadata()).format??""))throw Error();
    image=await input.rotate().resize({width:2000,height:2000,fit:"inside",withoutEnlargement:true}).jpeg({quality:85}).toBuffer();
  }catch{return res.status(400).json({message:"Choose a valid PNG or JPEG under 4 MB and 16 megapixels"});}
  const uploader=cloud();
  const key=prefix+randomUUID();
  await uploader.upload("data:image/jpeg;base64,"+image.toString("base64"),{public_id:key,type:"authenticated",resource_type:"image",overwrite:false});
  const remove=(asset:string)=>uploader.destroy(asset,{type:"authenticated",invalidate:true}).catch(()=>console.error("Private proof cleanup failed"));
  try{
    const saved=await prisma.addMoneyRequest.updateMany({where:{...where,screenshotUrl:row.screenshotUrl,expiresAt:{gt:new Date()}},data:{screenshotUrl:key}});
    if(!saved.count){await remove(key);return res.status(409).json({message:"Recharge changed during upload. Refresh before trying again"});}
  }catch(e){await remove(key);throw e;}
  if(row.screenshotUrl?.startsWith(prefix))await remove(row.screenshotUrl);
  res.sendStatus(204);
});
router.get("/:id/proof",async(req:AuthRequest,res)=>{
  res.set("Cache-Control","private, no-store");
  const user=req.user!;
  const row=await prisma.addMoneyRequest.findFirst({where:{id:String(req.params.id),
    ...(user.role==="ADMIN" && user.adminVerified?{}:{OR:[{userId:user.userId},...(user.role==="Agent"?[{agent:{userId:user.userId,isActive:true}}]:[])]})},
    select:{screenshotUrl:true}});
  if(!row?.screenshotUrl?.startsWith(prefix))return res.sendStatus(404);
  cloud();
  const url=cloudinary.url(row.screenshotUrl,{secure:true,type:"authenticated",resource_type:"image",sign_url:true,format:"jpg"});
  const result=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!result.ok)return res.sendStatus(502);
  res.set("X-Content-Type-Options","nosniff").type("image/jpeg").send(Buffer.from(await result.arrayBuffer()));
});
export default router;
