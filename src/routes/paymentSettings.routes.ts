import express,{Router} from "express";
import {z} from "zod";
import sharp from "sharp";
import jsQR from "jsqr";
import {v2 as cloudinary} from "cloudinary";
import {prisma} from "../config/prisma";
import type {AuthRequest} from "../middleware/auth.middleware";
import {outstanding,RechargeError} from "../services/recharge.service";

const router=Router();
export const paymentAdmin=Router();
const upi=z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{2,256}@[a-z]{2,64}$/);
const fields={id:true,upiId:true,qrUrl:true,qrPublicId:true,available:true,isActive:true,upiVerified:true,maxPending:true,maxReserved:true,currentBalance:true} as const;
async function settings(id:string){
  const agent=await prisma.agent.findUniqueOrThrow({where:{id},select:fields});
  const load=await prisma.addMoneyRequest.aggregate({where:{agentId:id,status:{in:[...outstanding]}},_sum:{amount:true},_count:true});
  const reserved=load._sum.amount??0;
  return {...agent,reserved,pending:load._count,remaining:Math.max(0,Math.min(agent.maxReserved,agent.currentBalance)-reserved)};
}

router.get("/",async(req:AuthRequest,res)=>res.json(await settings(req.addMoneyAgent!.id)));
function cloud(){
  const name=process.env.CLOUDINARY_CLOUD_NAME ?? process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const key=process.env.CLOUDINARY_API_KEY ?? process.env.NEXT_PUBLIC_CLOUDINARY_API_KEY;
  cloudinary.config({secure:true,...(name && {cloud_name:name}),
    ...(key && {api_key:key}),
    ...(process.env.CLOUDINARY_API_SECRET && {api_secret:process.env.CLOUDINARY_API_SECRET})});
  const cfg=cloudinary.config();
  if(!cfg.cloud_name||!cfg.api_key||!cfg.api_secret)throw new RechargeError(503,"Cloudinary is not configured on the server");
  return cloudinary.uploader;
}
async function replaceDetails(id:string,expectedUpi:string,data:{upiId?:string;qrUrl:string|null;qrPublicId:string|null}){
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "Agent" WHERE id=${id} FOR UPDATE`;
    const old=await tx.agent.findUniqueOrThrow({where:{id}});
    if(old.upiId!==expectedUpi || !old.isActive)throw new RechargeError(409,"Payment settings changed. Reload and try again");
    const unpaid=await tx.addMoneyRequest.count({where:{agentId:id,status:"PENDING_PAYMENT",expiresAt:{gt:new Date()}}});
    if(unpaid)throw new RechargeError(409,"Wait until outstanding payment links expire or receive a UTR");
    await tx.agent.update({where:{id},data:{...data,upiVerified:false,available:false}});
    return old.qrPublicId;
  });
}
async function discard(id:string|null){
  if(id) await cloud().destroy(id,{invalidate:true}).catch(()=>console.error("Cloudinary QR cleanup failed",id));
}
router.patch("/",async(req:AuthRequest,res)=>{
  const agent=req.addMoneyAgent!;
  const input=z.union([z.object({upiId:upi}).strict(),z.object({available:z.boolean()}).strict()]).safeParse(req.body);
  if(!input.success)return res.status(400).json({message:"Invalid payment settings"});
  if("upiId" in input.data){
    if(input.data.upiId!==agent.upiId)await discard(await replaceDetails(agent.id,agent.upiId,{upiId:input.data.upiId,qrPublicId:null,qrUrl:null}));
  }else{
    const enabled=input.data.available;
    const changed=await prisma.agent.updateMany({where:{id:agent.id,...(enabled?{upiVerified:true,qrUrl:{not:null},isActive:true}:{})},data:{available:enabled}});
    if(!changed.count)throw new RechargeError(409,"Admin verification and a QR code are required");
  }
  res.json(await settings(agent.id));
});
router.put("/qr",express.raw({type:["image/png","image/jpeg"],limit:"2mb"}),async(req:AuthRequest,res)=>{
  const agent=req.addMoneyAgent!;
  if(!Buffer.isBuffer(req.body)||!upi.safeParse(agent.upiId).success)return res.status(400).json({message:"Save a UPI ID and choose a PNG or JPEG QR image"});
  let png:Buffer;
  try {
    const image=sharp(req.body,{limitInputPixels:12000000});
    const metadata=await image.metadata();
    if(!["png","jpeg"].includes(metadata.format??""))throw Error();
    png=await image.resize({width:1000,height:1000,fit:"inside",withoutEnlargement:true}).png().toBuffer();
    const {data,info}=await sharp(png).toColourspace("srgb").ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const code=jsQR(new Uint8ClampedArray(data),info.width,info.height);
    const uri=new URL(code?.data??"");
    if(uri.protocol!=="upi:"||uri.hostname!=="pay"||uri.searchParams.get("pa")?.toLowerCase()!==agent.upiId.toLowerCase()||Number(uri.searchParams.get("am"))!==0)throw Error();
  }catch{return res.status(400).json({message:"Upload a readable PNG or JPEG UPI QR for this UPI ID without a fixed amount"});}
  const uploaded=await cloud().upload("data:image/png;base64,"+png.toString("base64"),{folder:"recharge-qr",resource_type:"image"});
  let old:string|null;
  try{old=await replaceDetails(agent.id,agent.upiId,{qrPublicId:uploaded.public_id,qrUrl:uploaded.secure_url});}
  catch(e){await discard(uploaded.public_id);throw e;}
  await discard(old);
  res.json(await settings(agent.id));
});
router.delete("/qr",async(req:AuthRequest,res)=>{
  const a=req.addMoneyAgent!;
  await discard(await replaceDetails(a.id,a.upiId,{qrPublicId:null,qrUrl:null}));
  res.json(await settings(a.id));
});
paymentAdmin.get("/:owner",async(req,res)=>{
  const agent=await prisma.agent.findUniqueOrThrow({where:{userId:String(req.params.owner)}});
  const history=await prisma.addMoneyRequest.findMany({where:{agentId:agent.id},orderBy:{createdAt:"desc"},take:50,select:{requestId:true,amount:true,status:true,createdAt:true}});
  const pendingRequests=await prisma.addMoneyRequest.findMany({where:{agentId:agent.id,status:{in:[...outstanding]}},orderBy:{createdAt:"asc"},select:{requestId:true,amount:true,status:true}});
  const setting=await prisma.appSetting.findUnique({where:{key:"rechargeExpiryMinutes"}});
  res.json({...await settings(agent.id),history,pendingRequests,expiryMinutes:Number(setting?.value??10)});
});
paymentAdmin.patch("/:owner",async(req:AuthRequest,res)=>{
  const input=z.object({upiId:upi,qrPublicId:z.string().nullable(),upiVerified:z.boolean(),isActive:z.boolean(),maxPending:z.number().int().min(1).max(1000),maxReserved:z.number().min(0).max(100000000),expiryMinutes:z.number().int().min(1).max(1440)}).strict().safeParse(req.body);
  if(!input.success)return res.status(400).json({message:"Invalid agent limits or payment details"});
  const {upiId,qrPublicId,expiryMinutes,...changes}=input.data;
  if(changes.upiVerified&&!qrPublicId)return res.status(400).json({message:"Review the QR before verification"});
  await prisma.$transaction(async tx=>{
    const result=await tx.agent.updateMany({where:{userId:String(req.params.owner),upiId,qrPublicId},data:{...changes,...(!changes.upiVerified||!changes.isActive?{available:false}:{})}});
    if(!result.count)throw new RechargeError(409,"Payment details changed. Review again");
    await tx.appSetting.upsert({where:{key:"rechargeExpiryMinutes"},create:{key:"rechargeExpiryMinutes",value:String(expiryMinutes)},update:{value:String(expiryMinutes)}});
    await tx.auditLog.create({data:{userId:req.user!.userId,action:"Agent payment settings updated",resource:String(req.params.owner),metadata:JSON.stringify(input.data)}});
  });
  res.sendStatus(204);
});
function errors(e:unknown,_req:express.Request,res:express.Response,next:express.NextFunction){
  if(e instanceof RechargeError)return res.status(e.status).json({message:e.message});
  next(e);
}
router.use(errors);
paymentAdmin.use(errors);
export default router;
