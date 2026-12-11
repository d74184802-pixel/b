import express from "express";
import { randomUUID } from "node:crypto";
import { AddressInfo } from "node:net";
import { expect, it } from "vitest";

const url = process.env.SUPER_TEST_DATABASE_URL;
it.skipIf(!url)("requires assigned admin verification and journals each treasury credit once",async()=>{
  if(new URL(url!).hostname!=="127.0.0.1" || new URL(url!).pathname!=="/super_test" || url!==process.env.DATABASE_URL) throw Error("Isolated database required");
  const {prisma}=await import("../config/prisma");
  const {signAccessToken}=await import("../utils/security/jwt");
  const {authMiddleware}=await import("../middleware/auth.middleware");
  const {adminMiddleware}=await import("../middleware/admin.middleware");
  const {verifyAdminPasscodeHandler}=await import("../controllers/auth.controller");
  const {superConsole}=await import("./superConsole.routes");
  const app=express();app.use(express.json());app.post("/verify",authMiddleware,verifyAdminPasscodeHandler);
  app.use("/super",adminMiddleware,superConsole);
  const server=app.listen(0,"127.0.0.1");
  await new Promise<void>(resolve=>server.once("listening",resolve));
  const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
  const call=(path:string,token:string,body?:object)=>fetch(base+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
  try {
    const create=(role:"ADMIN"|"USER"|"Agent",publicId:number)=>prisma.user.create({data:{id:String(publicId),name:"test",publicId,phone:String(publicId),email:publicId+"@example.invalid",password:"unused",referralCode:String(publicId),role}});
    const owner=await create("ADMIN",100002),admin=await create("ADMIN",900001),user=await create("USER",900002),agent=await create("Agent",900003);
    await prisma.agent.create({data:{id:"float",name:"agent",userId:agent.id,phone:"float",upiId:"test@upi"}});
    await prisma.systemWallet.create({data:{id:"system-treasury",balance:100}});
    const token=(u:typeof owner)=>signAccessToken({userId:u.id,role:u.role,tokenVersion:u.tokenVersion,adminVerified:true});
    const regular=token(admin), initial=token(owner);
    expect((await call("/super/history?view=ledger",regular)).status).toBe(403);
    expect((await call("/super/history?view=ledger",initial)).status).toBe(403);
    expect((await call("/verify",initial,{passcode:"wrong"})).status).toBe(401);
    const verified=await call("/verify",initial,{passcode:process.env.SUPER_ADMIN_PASSCODE});
    expect(verified.status).toBe(200);
    const session=(await verified.json()).token;
    const body={account:user.id,requestId:randomUUID(),amount:25,remarks:"test funding"};
    expect((await call("/super/credits",regular,body)).status).toBe(403);
    expect((await Promise.all([call("/super/credits",session,body),call("/super/credits",session,body)])).map(r=>r.status)).toEqual([200,200]);
    expect((await call("/super/credits",session,{...body,amount:26})).status).toBe(409);
    expect((await call("/super/credits",session,{...body,requestId:randomUUID(),account:agent.id})).status).toBe(200);
    expect((await call("/super/credits",session,{...body,requestId:randomUUID(),amount:200})).status).toBe(409);
    expect((await prisma.user.findUniqueOrThrow({where:{id:user.id}})).balance).toBe(25);
    expect((await prisma.agent.findUniqueOrThrow({where:{id:"float"}})).currentBalance).toBe(25);
    expect((await prisma.systemWallet.findUniqueOrThrow({where:{id:"system-treasury"}})).balance).toBe(50);
    const ledger=await call("/super/history?view=ledger&owner="+user.id,session);
    expect(await ledger.json()).toEqual(expect.arrayContaining([expect.objectContaining({reference:body.requestId,sender:"system-treasury",receiver:user.id,remarks:body.remarks})]));
    for(const view of ["ledger","activity","games"]) expect((await call("/super/history?view="+view,session)).status).toBe(200);
  } finally {server.close();await prisma.$disconnect();}
},30000);
