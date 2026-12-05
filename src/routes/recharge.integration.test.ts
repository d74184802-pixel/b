import express from "express";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import type {AddressInfo} from "node:net";
import {expect,it,vi} from "vitest";
import type {AuthRequest} from "../middleware/auth.middleware";

vi.mock("../socket/socket",()=>({emitWalletPaymentEvent:vi.fn(),emitAgentAddMoneyRequest:vi.fn()}));
const url=process.env.RECHARGE_TEST_DATABASE_URL;
async function database(){
  if(!url||process.env.DATABASE_URL!==url||new URL(url).hostname!=="127.0.0.1"||new URL(url).pathname!=="/agent_commission_test")
    throw Error("Requires isolated local test database");
  return (await import("../config/prisma")).prisma;
}
it.skipIf(!url)("allocates fairly within capacity, claims UTRs, rejects and expires exactly once",async()=>{
  const db=await database();
  const {allocateRecharge,submitRecharge}=await import("../services/recharge.service");
  const {expirePendingAddMoneyRequests}=await import("../services/addMoneyExpiry.service");
  const {rejectAddMoneyRequest}=await import("../controllers/addMoney.controller");
  const users=await Promise.all(Array.from({length:7},(_,i)=>db.user.create({data:{name:"r"+i,email:"r"+i+"@fixture.invalid",
    phone:"r"+i,password:"unused",referralCode:"r"+i,role:i<2?"Agent":"USER"}})));
  const agents=await Promise.all(users.slice(0,2).map(u=>db.agent.create({data:{userId:u.id,name:u.name,phone:u.phone,upiId:"fixture@upi",
    available:true,upiVerified:true,qrUrl:"https://example.invalid/qr",qrPublicId:"fixture",maxPending:1,maxReserved:600,currentBalance:2000}})));
  const start=Date.now();
  const [a,b]=await Promise.all([allocateRecharge(users[2].id,500),allocateRecharge(users[3].id,500)]);
  expect(a.agentId).not.toBe(b.agentId);
  expect(a.expiresAt!.getTime()-start).toBeGreaterThanOrEqual(600000);
  expect((await allocateRecharge(users[2].id,500)).id).toBe(a.id);
  await expect(allocateRecharge(users[4].id,100)).rejects.toThrow("capacity");
  await expect(submitRecharge(users[4].id,a.id,"123456789012")).rejects.toThrow("not found");
  await submitRecharge(users[2].id,a.id,"123456789012");
  await expect(submitRecharge(users[3].id,b.id,"123456789012")).rejects.toMatchObject({code:"P2002"});
  await db.addMoneyRequest.update({where:{id:b.id},data:{expiresAt:new Date(start-1)}});
  await expect(submitRecharge(users[3].id,b.id,"123456789013")).rejects.toThrow("no longer");
  await Promise.all([expirePendingAddMoneyRequests(),expirePendingAddMoneyRequests()]);
  expect(await db.auditLog.count({where:{resource:b.id,action:"Recharge expired"}})).toBe(1);
  const agent=agents.find(x=>x.id===a.agentId)!;
  const reply={status:vi.fn().mockReturnThis(),json:vi.fn()};
  await rejectAddMoneyRequest({params:{id:a.id},body:{},addMoneyAgent:agent} as unknown as AuthRequest,reply as unknown as express.Response);
  expect((await db.addMoneyRequest.findUniqueOrThrow({where:{id:a.id}})).status).toBe("REJECTED");
  await db.agent.updateMany({where:{id:{in:agents.map(x=>x.id)}},data:{maxPending:3}});
  await expect(allocateRecharge(users[4].id,700)).rejects.toThrow("capacity");
  const c=await allocateRecharge(users[4].id,400);
  const d=await allocateRecharge(users[5].id,400);
  expect(c.agentId).not.toBe(d.agentId);
  await expect(allocateRecharge(users[6].id,300)).rejects.toThrow("capacity");
  await db.agent.update({where:{id:c.agentId},data:{available:false}});
  await db.user.update({where:{id:agents.find(x=>x.id===d.agentId)!.userId!},data:{accountStatus:"BLOCKED"}});
  await expect(allocateRecharge(users[6].id,100)).rejects.toThrow("capacity");
});
it.skipIf(!url||process.env.LIVE_QR_TEST!=="1")("uploads, verifies, replaces and deletes an agent payment QR in Cloudinary",async()=>{
  const db=await database();
  const {default:settings,paymentAdmin}=await import("./paymentSettings.routes");
  const u=await db.user.create({data:{name:"qr",phone:"qr",email:"qr@fixture.invalid",password:"unused",referralCode:"qr",role:"Agent"}});
  const a=await db.agent.create({data:{userId:u.id,name:"qr",phone:"qr",upiId:"fixture@upi"}});
  const app=express();app.use(express.json());
  app.use(async(req:AuthRequest,_res,next)=>{req.user={userId:u.id,role:"Agent",tokenVersion:1};req.addMoneyAgent=await db.agent.findUniqueOrThrow({where:{id:a.id}});next();});
  app.use("/settings",settings);app.use("/admin",paymentAdmin);
  const server=app.listen(0,"127.0.0.1");await new Promise<void>(ok=>server.once("listening",ok));
  const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
  const patch=(path:string,body:unknown)=>fetch(base+path,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const png=await readFile(resolve("src/routes/fixtures/payment-qr.png"));
  const upload=(body:Buffer)=>fetch(base+"/settings/qr",{method:"PUT",headers:{"Content-Type":"image/png"},body:new Uint8Array(body)});
  try{
    expect((await patch("/settings",{available:true})).status).toBe(409);
    expect((await upload(Buffer.from("invalid"))).status).toBe(400);
    const first=await upload(png);expect(first.status).toBe(200);const qr=await first.json();
    expect(qr.qrUrl).toMatch(/^https:/);
    expect((await patch("/admin/"+u.id,{upiId:a.upiId,qrPublicId:qr.qrPublicId,isActive:true,upiVerified:true,maxPending:2,maxReserved:1000,expiryMinutes:10})).status).toBe(204);
    expect((await patch("/settings",{available:true})).status).toBe(200);
    const replaced=await upload(png);expect(replaced.status).toBe(200);
    const next=await replaced.json();expect(next.qrPublicId).not.toBe(qr.qrPublicId);expect(next.available).toBe(false);expect(next.upiVerified).toBe(false);
  }finally{
    const removed=await fetch(base+"/settings/qr",{method:"DELETE"});
    server.close();expect(removed.status).toBe(200);
    expect((await removed.json()).qrPublicId).toBeNull();
  }
},90000);
