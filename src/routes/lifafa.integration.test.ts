import express from "express";
import {randomUUID} from "node:crypto";
import type {AddressInfo} from "node:net";
import {expect,it,vi} from "vitest";
import type {AuthRequest} from "../middleware/auth.middleware";

vi.mock("../middleware/auth.middleware",()=>({authMiddleware:(req:AuthRequest,_res:express.Response,next:express.NextFunction)=>{req.user={userId:req.get("viewer")!,role:"USER",tokenVersion:0};next();}}));
it.skipIf(!process.env.RECHARGE_TEST_DATABASE_URL)("reserves once, serializes claims and checks expiry",async()=>{
  const url=process.env.RECHARGE_TEST_DATABASE_URL!;
  if(url!==process.env.DATABASE_URL||new URL(url).hostname!=="127.0.0.1"||new URL(url).pathname!=="/agent_commission_test")throw Error("Requires isolated local database");
  const {prisma}=await import("../config/prisma");
  const {lifafa,lifafaAdmin}=await import("./lifafa.routes");
  const {paymentHistory}=await import("./paymentHistory.routes");
  const users=await Promise.all(["owner","one","two","three"].map(name=>prisma.user.create({data:{name,phone:name,email:name+"@fixture.invalid",referralCode:name,password:"unused"}})));
  await prisma.systemWallet.upsert({where:{id:"system-treasury"},create:{id:"system-treasury",balance:100},update:{balance:100}});
  const app=express();app.use(express.json());app.use("/create",(req:AuthRequest,_res,next)=>{req.user={userId:users[0].id,role:"ADMIN",tokenVersion:0};next();},lifafaAdmin);app.use("/gift",lifafa);app.use("/history",paymentHistory);
  const server=app.listen(0,"127.0.0.1");await new Promise<void>(r=>server.once("listening",r));
  const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
  const create=(key:string,paise:number)=>fetch(base+"/create",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({requestId:key,paise,slots:2})});
  try{
    const key=randomUUID();
    const [a,b]=await Promise.all([create(key,8000),create(key,8000)]);
    expect(a.status).toBe(200);const {id}=await a.json();expect((await b.json()).id).toBe(id);
    expect((await create(randomUUID(),8000)).status).toBe(409);
    const claim=(i:number,gift=id)=>fetch(base+"/gift/"+gift+"/claim",{method:"POST",headers:{viewer:users[i].id}});
    const preview=await fetch(base+"/gift/"+id,{headers:{viewer:users[1].id}});
    expect(await preview.json()).toEqual({status:"open"});
    for(const response of await Promise.all([claim(1),claim(1)]))expect(await response.json()).toEqual({amount:40});
    const race=await Promise.all([claim(2),claim(3)]);expect(race.map(r=>r.status).sort()).toEqual([200,409]);
    expect(await prisma.lifafaClaim.count({where:{lifafaId:id}})).toBe(2);
    expect((await prisma.user.findUniqueOrThrow({where:{id:users[1].id}})).balance-users[1].balance).toBe(40);
    expect((await prisma.systemWallet.findUniqueOrThrow({where:{id:"system-treasury"}})).balance).toBe(20);
    const second=await (await create(randomUUID(),200)).json();
    await prisma.lifafa.update({where:{id:second.id},data:{expiresAt:new Date(0)}});
    expect((await claim(1,second.id)).status).toBe(409);
    for(const kind of ["Recharge","Withdrawal"])expect((await fetch(base+"/history?kind="+kind)).status).toBe(200);
  }finally{server.close();}
});