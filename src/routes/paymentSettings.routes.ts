import {proofLink} from "../utils/agentPendingPayload";
import express,{Router} from "express";
import {z} from "zod";
import sharp from "sharp";
import jsQR from "jsqr";
import {cloud} from "../services/cloudinary.service";
import {prisma} from "../config/prisma";
import type {AuthRequest} from "../middleware/auth.middleware";
import {outstanding,RechargeError} from "../services/recharge.service";

const router=Router();
export const paymentAdmin=Router();
const upi=z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{2,256}@[a-z]{2,64}$/);
const fields={id:true,upiId:true,qrUrl:true,qrPublicId:true,available:true,isActive:true,currentBalance:true,reportedSecurityDeposit:true} as const;
const depositAmount = z.string().trim().regex(/^\d{1,10}(?:\.\d{1,2})?$/).refine(value => Number(value) > 0);
async function settings(id:string){
  const agent=await prisma.agent.findUniqueOrThrow({where:{id},select:fields});
  const load=await prisma.addMoneyRequest.aggregate({where:{agentId:id,status:{in:[...outstanding]}},_sum:{amount:true},_count:true});
  const reserved=load._sum.amount??0;
  return {...agent,reserved,pending:load._count,remaining:Math.max(0,agent.currentBalance-reserved)};
}

router.get("/",async(req:AuthRequest,res)=>res.json(await settings(req.addMoneyAgent!.id)));
async function replaceDetails(id:string,expectedUpi:string,data:{upiId?:string;qrUrl:string|null;qrPublicId:string|null}){
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "Agent" WHERE id=${id} FOR UPDATE`;
    const old=await tx.agent.findUniqueOrThrow({where:{id}});
    if(old.upiId!==expectedUpi || !old.isActive)throw new RechargeError(409,"Payment settings changed. Reload and try again");
    if(old.qrUrl){
      await tx.addMoneyRequest.updateMany({where:{agentId:id,status:"PENDING_PAYMENT",paymentQr:old.qrUrl},data:{paymentQr:null}});
    }
    await tx.agent.update({where:{id},data});
    return old.qrPublicId;
  });
}
async function discard(id:string|null){
  if(id) await cloud().destroy(id,{invalidate:true}).catch(()=>console.error("Cloudinary QR cleanup failed",id));
}
router.patch("/",async(req:AuthRequest,res)=>{
  const agent=req.addMoneyAgent!;
  const input=z.union([
    z.object({upiId:upi}).strict(),
    z.object({available:z.boolean()}).strict(),
    z.object({reportedSecurityDeposit:depositAmount}).strict(),
  ]).safeParse(req.body);
  if(!input.success)return res.status(400).json({message:"Invalid payment settings"});
  if ("reportedSecurityDeposit" in input.data) {
    const { reportedSecurityDeposit } = input.data;
    await prisma.$transaction(async tx => {
      await tx.agent.update({where:{id:agent.id},data:{reportedSecurityDeposit}});
      await tx.auditLog.create({data:{
        userId:req.user!.userId, action:"SECURITY_DEPOSIT_REPORTED",
        resource:agent.id, metadata:JSON.stringify({reportedSecurityDeposit}),
      }});
    });
  } else if("upiId" in input.data){
    if(input.data.upiId!==agent.upiId)await discard(await replaceDetails(agent.id,agent.upiId,{upiId:input.data.upiId,qrPublicId:null,qrUrl:null}));
  }else{
    const enabled=input.data.available;
    if(enabled && (!upi.safeParse(agent.upiId).success || agent.upiId === "agent-"+agent.userId?.slice(-8)+"@upi")) throw new RechargeError(400,"Save your payment UPI ID first");
    const changed=await prisma.agent.updateMany({where:{id:agent.id,...(enabled?{upiId:agent.upiId,isActive:true}:{})},data:{available:enabled}});
    if(!changed.count)throw new RechargeError(409,"Agent settings changed. Refresh and try again");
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
    png=await image.rotate().resize({width:2400,height:2400,fit:"inside",withoutEnlargement:true}).png().toBuffer();
  }catch{return res.status(400).json({message:"Choose a valid PNG or JPEG image under 2 MB and 12 megapixels"});}
  let payload:string|undefined;
  for(const width of [960,1800,2400]){
    const {data,info}=await sharp(png).resize({width,height:width,fit:"inside",withoutEnlargement:true})
      .toColourspace("srgb").ensureAlpha().raw().toBuffer({resolveWithObject:true});
    payload=jsQR(new Uint8ClampedArray(data),info.width,info.height)?.data;
    if(payload || Math.max(info.width,info.height)<width)break;
  }
  if(!payload)return res.status(400).json({message:"Could not read the QR. Crop around the full code, leave a white margin, and upload again"});
  let uri:URL;
  try {uri=new URL(payload.trim());}catch{return res.status(400).json({message:"This QR does not contain a UPI payment link"});}
  const params=new URLSearchParams();
  uri.searchParams.forEach((value,key)=>params.append(key.toLowerCase(),value.trim()));
  if(uri.protocol!=="upi:"||uri.hostname.toLowerCase()!=="pay"||!params.get("pa"))
    return res.status(400).json({message:"Upload the Receive Money QR from your UPI app"});
  const payees = new Set(params.getAll("pa").map(value => value.toLowerCase()));
  if (payees.size !== 1) return res.status(400).json({message:"This QR lists conflicting payees. Use a QR with one UPI ID."});
  const [payee] = payees;
  if (!upi.safeParse(payee).success) return res.status(400).json({message:"The payment address encoded in this QR is not a valid UPI ID."});
  if(params.getAll("am").some(value=>Number(value)!==0))
    return res.status(400).json({message:"This QR specifies a payment amount. Upload a reusable Receive Money QR instead"});
  const uploader=cloud();
  const uploaded=await uploader.upload("data:image/png;base64,"+png.toString("base64"),{folder:"recharge-qr",resource_type:"image"}).catch(()=>{throw new RechargeError(502,"Cloudinary could not accept the QR image. Check the server credentials and try again");});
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
  const history=await prisma.addMoneyRequest.findMany({where:{agentId:agent.id},orderBy:{createdAt:"desc"},take:50,select:{id:true,screenshotUrl:true,requestId:true,amount:true,status:true,createdAt:true}});
  const pendingRequests=await prisma.addMoneyRequest.findMany({where:{agentId:agent.id,status:{in:[...outstanding]}},orderBy:{createdAt:"asc"},select:{id:true,screenshotUrl:true,requestId:true,amount:true,status:true}});
  const setting=await prisma.appSetting.findUnique({where:{key:"rechargeExpiryMinutes"}});
  res.json({...await settings(agent.id),history:history.map(proofLink),pendingRequests:pendingRequests.map(proofLink),expiryMinutes:Number(setting?.value??10)});
});
paymentAdmin.patch("/:owner",async(req:AuthRequest,res)=>{
  const input=z.object({isActive:z.boolean(),expiryMinutes:z.number().int().min(1).max(1440)}).strict().safeParse(req.body);
  if(!input.success)return res.status(400).json({message:"Invalid agent status or payment deadline"});
  const {expiryMinutes,...changes}=input.data;
  await prisma.$transaction(async tx=>{
    const result=await tx.agent.updateMany({where:{userId:String(req.params.owner)},data:{...changes,...(!changes.isActive?{available:false}:{})}});
    if(!result.count)throw new RechargeError(409,"Agent profile could not be updated");
    await tx.appSetting.upsert({where:{key:"rechargeExpiryMinutes"},create:{key:"rechargeExpiryMinutes",value:String(expiryMinutes)},update:{value:String(expiryMinutes)}});
    await tx.auditLog.create({data:{userId:req.user!.userId,action:"Agent payment settings updated",resource:String(req.params.owner),metadata:JSON.stringify(input.data)}});
  });
  res.sendStatus(204);
});
function errors(e:unknown,_req:express.Request,res:express.Response,next:express.NextFunction){
  if(e instanceof RechargeError)return res.status(e.status).json({message:e.message});
  if((e as {type?:string})?.type==="entity.too.large")return res.status(413).json({message:"Choose an image under 2 MB"});
  next(e);
}
router.use(errors);
paymentAdmin.use(errors);
export default router;
