import { expect, it,vi } from "vitest";
import type {Request,Response,NextFunction} from "express";
import {istDay,midnight,streakDay,defaults,settingsSchema,inRewardWindow,outstanding} from "../services/rewardRules";

it("resets at IST midnight, resets missed streaks and restarts after day seven",()=>{
  const start=Date.parse("2027-01-01T18:30:00Z");
  const today=istDay(start);
  expect(midnight(today)).toBe(start);
  expect(istDay(start-1)).toBe(today-1);
  expect(streakDay(today,{period:today-1,streak:6})).toBe(7);
  expect(streakDay(today,{period:today-1,streak:7})).toBe(1);
  expect(streakDay(today,{period:today-2,streak:4})).toBe(1);
  expect(inRewardWindow(start+11*3600000)).toBe(true);
  expect(inRewardWindow(start+19*3600000)).toBe(false);
});
it("validates budgets and does not reuse earlier play",()=>{
  expect(settingsSchema.safeParse(defaults).success).toBe(true);
  expect(settingsSchema.safeParse({...defaults,max:11}).success).toBe(false);
  expect(outstanding([{at:1,paise:-10000},{at:2,paise:150},{at:3,paise:-100},{at:4,paise:300}])).toBe(3.5);
});

vi.mock("../middleware/auth.middleware",()=>({authMiddleware:(req:Request,_res:Response,next:NextFunction)=>{
  Object.assign(req,{user:{userId:"tester",role:"USER"}});next();
}}));

it.skipIf(process.env.DATABASE_URL!=="postgresql://reward_test@127.0.0.1:57439/postgres")("checks claims with PostgreSQL",async()=>{
  const {prisma}=await import("../config/prisma");
  const {default:express}=await import("express");
  const {rewards,rewardAdmin}=await import("../routes/rewards.routes");
  const app=express();
  app.use(express.json());
  app.use("/admin",rewardAdmin);
  app.use(rewards);
  const {cancelWithdrawalRequest}=await import("../controllers/wallet.controller");
  app.post("/cancel/:id",cancelWithdrawalRequest);
  const server=app.listen(0,"127.0.0.1");
  await new Promise(resolve=>server.once("listening",resolve));
  const address=server.address();
  if(!address||typeof address==="string")throw Error();
  const url="http://127.0.0.1:"+address.port;
  const claim=(code:string)=>fetch(url+"/claim",{method:"POST",headers:{"Content-Type":"application/json","X-Reward-Device":"11111111-1111-1111-1111-111111111111"},body:JSON.stringify({code,today:istDay(Date.now())})});
  try {
    expect((await fetch(url+"/admin")).status).toBe(403);
    await prisma.user.create({data:{id:"tester",email:"example@example.invalid",phone:"9000000000",name:"Test",password:"unused",referralCode:"test"}});
    expect((await claim("check")).status).toBe(409);
    await prisma.agent.create({data:{id:"agent",name:"test",phone:"9000000001",upiId:"test@local"}});
    await prisma.addMoneyRequest.create({data:{userId:"tester",agentId:"agent",amount:250,status:"APPROVED",requestId:"r"}});
    const results=await Promise.all([claim("check"),claim("check")]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    expect((await claim("starter0")).status).toBe(200);
    expect((await claim("starter0")).status).toBe(409);
    await prisma.bet.createMany({data:["RED","GREEN","RED"].map((color,i)=>({color,userId:"tester",roundId:i===2?"other":"same",type:"COLOR" as const,status:"LOSS",amount:200}))});
    const state=await (await fetch(url)).json();
    expect(state).toMatchObject({daily:200,balance:16,pocket:16,due:0});
    expect((await claim("daily0")).status).toBe(200);
    await prisma.user.update({where:{id:"tester"},data:{balance:2}});
    const user=await prisma.user.update({where:{id:"tester"},data:{balance:102}});
    expect(user.rewardPocket).toBe(2);
    await prisma.withdrawalRequest.create({data:{id:"refund",userId:"tester",amount:250,
      rewardDebited:10,winningsDebited:240,upiId:"test@local",accountHolderName:"",accountNumber:"",bankName:"",ifscCode:""}});
    expect((await fetch(url+"/cancel/refund",{method:"POST"})).status).toBe(200);
    expect((await fetch(url+"/cancel/refund",{method:"POST"})).status).toBe(409);
    expect(await prisma.user.findUnique({where:{id:"tester"}})).toMatchObject({rewardPocket:12,withdrawableWinnings:240,balance:352});
    await prisma.instantBet.create({data:{userId:"tester",game:"ROULETTE",amount:20,choice:{bet:"red"},outcome:{},status:"win"}});
    await prisma.bet.create({data:{userId:"tester",roundId:"void",amount:500,type:"COLOR",color:"GREEN",status:"CANCELLED"}});
    expect(await (await fetch(url)).json()).toMatchObject({daily:220,due:0});
    expect(await prisma.walletMovement.count({where:{walletId:"tester",source:{in:["TASK_REWARD","DAILY_CHECK_IN"]}}})).toBe(3);
  } finally {server.close();await prisma.$disconnect();}
},30000);
