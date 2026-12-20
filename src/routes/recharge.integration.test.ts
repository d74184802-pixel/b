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
it.skipIf(!url)("allocates fairly using uncommitted agent balance, claims UTRs, rejects and expires exactly once",async()=>{
  const db=await database();
  const {allocateRecharge,submitRecharge,cancelRecharge}=await import("../services/recharge.service");
  const {expirePendingAddMoneyRequests}=await import("../services/addMoneyExpiry.service");
  const {rejectAddMoneyRequest}=await import("../controllers/addMoney.controller");
  const users=await Promise.all(Array.from({length:7},(_,i)=>db.user.create({data:{name:"r"+i,email:"r"+i+"@fixture.invalid",
    phone:"r"+i,password:"unused",referralCode:"r"+i,role:i<2?"Agent":"USER"}})));
  const agents=await Promise.all(users.slice(0,2).map(u=>db.agent.create({data:{userId:u.id,name:u.name,phone:u.phone,upiId:"fixture@upi",
    available:true,currentBalance:600}})));
  const [primary, fallback] = agents;
  await db.agent.update({where:{id:fallback.id},data:{isActive:false,currentBalance:1000}});
  const preferred = await allocateRecharge(users[2].id,100);
  expect(preferred.agentId).toBe(primary.id);
  await db.agent.update({where:{id:primary.id},data:{isActive:false}});
  const richest = await allocateRecharge(users[3].id,550);
  expect(richest.agentId).toBe(fallback.id);
  // The first agent has 500 free, the second now has only 450.
  const next = await allocateRecharge(users[4].id,100);
  expect(next.agentId).toBe(primary.id);
  await Promise.all([[users[2],preferred],[users[3],richest],[users[4],next]].map(
    ([user,request])=>cancelRecharge(user.id,request.id)
  ));
  await db.agent.updateMany({where:{id:{in:agents.map(a=>a.id)}},data:{isActive:true,currentBalance:600}});
  const start=Date.now();
  const [a,b]=await Promise.all([allocateRecharge(users[2].id,500),allocateRecharge(users[3].id,500)]);
  expect(a.agentId).not.toBe(b.agentId);
  expect(a.expiresAt!.getTime()-start).toBeGreaterThanOrEqual(600000);
  expect((await allocateRecharge(users[2].id,500)).id).toBe(a.id);
  const lowBalance = await allocateRecharge(users[4].id,101);
  expect(agents.map(agent=>agent.id)).toContain(lowBalance.agentId);
  await cancelRecharge(users[4].id,lowBalance.id);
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
  expect(a.paymentQr).toBeNull();
  const unfunded = await allocateRecharge(users[4].id,700);
  expect(agents.map(agent=>agent.id)).toContain(unfunded.agentId);
  await cancelRecharge(users[4].id,unfunded.id);
  const c=await allocateRecharge(users[4].id,400);
  const d=await allocateRecharge(users[5].id,400);
  expect(c.agentId).not.toBe(d.agentId);
  const reservedFallback = await allocateRecharge(users[6].id,300);
  expect(agents.map(agent=>agent.id)).toContain(reservedFallback.agentId);
  await cancelRecharge(users[6].id,reservedFallback.id);
  await db.agent.update({where:{id:c.agentId},data:{available:false}});
  await db.user.update({where:{id:agents.find(x=>x.id===d.agentId)!.userId!},data:{accountStatus:"BLOCKED"}});
  expect((await allocateRecharge(users[6].id,100)).agentId).toBe(c.agentId);
  await expect(cancelRecharge(users[6].id,c.id)).rejects.toThrow("not found");
  await expect(cancelRecharge(users[3].id,b.id)).rejects.toThrow("payment window");
  await Promise.all([cancelRecharge(users[4].id,c.id),cancelRecharge(users[4].id,c.id)]);
  expect(await db.auditLog.count({where:{resource:c.id,action:"Recharge cancelled"}})).toBe(1);
  await expect(submitRecharge(users[4].id,c.id,"123456789014")).rejects.toThrow("no longer");

});
it.skipIf(!url||process.env.LIVE_QR_TEST!=="1")("uploads, previews, replaces and deletes an agent payment QR in Cloudinary",async()=>{
  const db=await database();
  const {default:settings,paymentAdmin}=await import("./paymentSettings.routes");
  const u=await db.user.create({data:{name:"qr",phone:"qr",email:"qr@fixture.invalid",password:"unused",referralCode:"qr",role:"Agent"}});
  const a=await db.agent.create({data:{userId:u.id,name:"qr",phone:"qr",upiId:"different@upi"}});
  const app=express();app.use(express.json());
  app.use(async(req:AuthRequest,_res,next)=>{req.user={userId:u.id,role:"Agent",tokenVersion:1};req.addMoneyAgent=await db.agent.findUniqueOrThrow({where:{id:a.id}});next();});
  app.use("/settings",settings);app.use("/admin",paymentAdmin);
  const server=app.listen(0,"127.0.0.1");await new Promise<void>(ok=>server.once("listening",ok));
  const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
  const patch=(path:string,body:unknown)=>fetch(base+path,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const png=await readFile(resolve("src/routes/fixtures/payment-qr.png"));
  const upload=(body:Buffer)=>fetch(base+"/settings/qr",{method:"PUT",headers:{"Content-Type":"image/png"},body:new Uint8Array(body)});
  try{
    expect((await patch("/settings",{available:true})).status).toBe(200);
    expect((await upload(Buffer.from("invalid"))).status).toBe(400);
    const first=await upload(png);expect(first.status).toBe(200);const qr=await first.json();
    expect(qr.qrUrl).toMatch(/^https:/);
    expect((await fetch(qr.qrUrl)).ok).toBe(true);
    expect((await patch("/admin/"+u.id,{isActive:true,expiryMinutes:10})).status).toBe(204);
    expect((await patch("/settings",{available:true})).status).toBe(200);
    const replaced=await upload(png);expect(replaced.status).toBe(200);
    const next=await replaced.json();expect(next.qrPublicId).not.toBe(qr.qrPublicId);expect(next.available).toBe(true);
  }finally{
    const removed=await fetch(base+"/settings/qr",{method:"DELETE"});
    server.close();expect(removed.status).toBe(200);
    expect((await removed.json()).qrPublicId).toBeNull();
  }
},90000);

it.skipIf(!url)("submits an authenticated withdrawal without OTP and debits once",async()=>{
  const db=await database();
  const {default:wallet}=await import("./wallet.routes");
  const {signAccessToken}=await import("../utils/security/jwt");
  const create=(name:string,role:"USER"|"WITHDRAW_AGENT")=>db.user.create({data:{
    name,role,email:name+"@fixture.invalid",phone:name,password:"unused",referralCode:name,balance:1000
  }});
  const user=await create("withdraw_customer","USER");
  const agent=await create("withdraw_agent","WITHDRAW_AGENT");
  await db.user.update({where:{id:user.id},data:{withdrawableWinnings:1000}});
  const seller=await db.agent.create({data:{name:"withdraw_fixture",phone:"withdraw_fixture",upiId:"fixture@upi"}});
  await db.addMoneyRequest.create({data:{userId:user.id,agentId:seller.id,requestId:"withdraw_fixture",amount:500,status:"APPROVED"}});
  await db.bet.create({data:{userId:user.id,type:"NUMBER",number:1,amount:200,roundId:"fixture",status:"LOST"}});
  const app=express();app.use(express.json());app.use("/wallet",wallet);
  const server=app.listen(0,"127.0.0.1");await new Promise<void>(ok=>server.once("listening",ok));
  const endpoint="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/wallet/withdraw";
  const token=signAccessToken({userId:user.id,role:user.role,tokenVersion:user.tokenVersion});
  const send=(amount:number,auth=true)=>fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json",...(auth?{Authorization:"Bearer "+token}:{})},
    body:JSON.stringify({amount,upiId:"fixture@upi"})});
  try {
    expect((await send(500,false)).status).toBe(401);
    expect((await send(2000)).status).toBe(400);
    const submitted=await send(500);
    expect(submitted.status).toBe(201);
    expect((await submitted.json()).withdrawal.withdrawalAgentId).toBe(agent.id);
    expect((await send(500)).status).toBe(409);
    expect((await db.user.findUniqueOrThrow({where:{id:user.id}})).balance).toBe(500);
    expect(await db.withdrawalRequest.count({where:{userId:user.id,status:"PENDING"}})).toBe(1);
  } finally {server.close();}
});

it.skipIf(!url||process.env.LIVE_QR_TEST!=="1")("serves authenticated Cloudinary proof only to its permitted viewers",async()=>{
  const db=await database();
  const {default:proof}=await import("./rechargeProof.routes");
  const {cloud}=await import("../services/cloudinary.service");
  const {v2:cdn}=await import("cloudinary");
  const make=(id:string,role:"USER"|"Agent")=>db.user.create({data:{name:id,phone:id,email:id+"@fixture.invalid",password:"unused",referralCode:id,role}});
  const owner=await make("proof-owner","USER"),seller=await make("proof-agent","Agent");
  const agent=await db.agent.create({data:{userId:seller.id,name:"proof",phone:"proof",upiId:"proof@upi"}});
  const row=await db.addMoneyRequest.create({data:{requestId:"proof-request",userId:owner.id,agentId:agent.id,amount:100,status:"PENDING_PAYMENT",expiresAt:new Date(Date.now()+600000)}});
  const app=express();app.use((req:AuthRequest,_res,next)=>{
    const who=req.get("viewer");req.user={userId:who==="owner"?owner.id:who==="agent"?seller.id:"other",role:who==="admin"||who==="unverified"?"ADMIN":who==="agent"?"Agent":"USER",adminVerified:who==="admin",tokenVersion:1};next();
  });app.use(proof);
  const server=app.listen(0,"127.0.0.1");await new Promise<void>(ok=>server.once("listening",ok));
  const endpoint="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/"+row.id+"/proof";
  try{
    const img=await readFile(resolve("src/routes/fixtures/payment-qr.png"));
    expect((await fetch(endpoint,{method:"PUT",headers:{viewer:"owner","Content-Type":"image/png"},body:new Uint8Array(img)})).status).toBe(204);
    for(const viewer of ["owner","agent","admin","other","unverified"]){
      const response=await fetch(endpoint,{headers:{viewer}});
      expect(response.status).toBe(["other","unverified"].includes(viewer)?404:200);
    }
    const saved=await db.addMoneyRequest.findUniqueOrThrow({where:{id:row.id}});
    expect((await fetch(cdn.url(saved.screenshotUrl!,{type:"authenticated",format:"jpg",secure:true}))).ok).toBe(false);
  }finally{
    server.close();const saved=await db.addMoneyRequest.findUniqueOrThrow({where:{id:row.id}});
    if(saved.screenshotUrl) await cloud().destroy(saved.screenshotUrl,{type:"authenticated",invalidate:true});
  }
},90000);
