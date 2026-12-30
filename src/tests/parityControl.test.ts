import { beforeEach, expect, it, vi } from "vitest";
import { getTimedColorRound } from "../services/timedColorSchedule";
import router from "../routes/adminTimedResults.routes";

const mocks = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(), $queryRaw: vi.fn(),
    timedColorRound: {createMany:vi.fn()},
    appSetting: {findUnique:vi.fn(),upsert:vi.fn()},
    auditLog: {create:vi.fn()},
  };
  return {tx, emit:vi.fn(), emitTimed:vi.fn(), emitQueue:vi.fn(), transaction:vi.fn((run:(db:typeof tx)=>Promise<unknown>)=>run(tx))};
});
vi.mock("../config/prisma",()=>({prisma:{$transaction:mocks.transaction}}));
vi.mock("../socket/socket",()=>({
  emitParityChange:mocks.emit,
  emitTimedChanged:mocks.emitTimed,
  emitTimedQueueUpdated:mocks.emitQueue,
}));
vi.mock("../services/patternEngine.service",()=>({}));
vi.mock("../services/paritySettlement.service",()=>({
  calculateParityReferralTotals:vi.fn().mockResolvedValue({totalStake:0,totalPlatformFee:0,totalSystemShare:0}),
  evaluateAllParityOutcomes:vi.fn().mockReturnValue([]),
}));
vi.mock("../services/systemWallet.service",()=>({
  getSystemWalletId:()=>"house-wallet-parity",
}));

const {tx,emit,emitTimed,emitQueue} = mocks;
const now = 180000 * 10;
const scheduled = {game:"PARITY",id:getTimedColorRound("PARITY",now+180000).id,
  expected:null, number:0, reason:"Scheduled event"};
async function put(path:string, body:unknown) {
  const handler = router.stack.find(layer=>layer.route?.path===path && layer.route.stack[0].method==="put")!.route.stack[0].handle;
  const response = {status:vi.fn().mockReturnThis(),json:vi.fn(),sendStatus:vi.fn()};
  await handler({body,user:{userId:"operator"}},response);
  return response;
}
beforeEach(()=>{
  vi.clearAllMocks();
  vi.spyOn(Date,"now").mockReturnValue(now);
  tx.$queryRaw.mockResolvedValue([{resultNumber:null}]);
  tx.$executeRaw.mockResolvedValue(1);
});
it("rejects current periods and edits without a reason",async()=>{
  expect((await put("/",{...scheduled,id:"PARITY-10"})).status).toHaveBeenCalledWith(409);
  expect((await put("/",{...scheduled,reason:" "})).status).toHaveBeenCalledWith(400);
  expect(mocks.transaction).not.toHaveBeenCalled();
});
it("rejects stale edits and rounds opening during the transaction",async()=>{
  expect((await put("/",{...scheduled,expected:5})).status).toHaveBeenCalledWith(409);
  tx.$executeRaw.mockResolvedValueOnce(0);
  expect((await put("/",scheduled)).status).toHaveBeenCalledWith(409);
  expect(tx.auditLog.create).not.toHaveBeenCalled();
  expect(emit).not.toHaveBeenCalled();
});
it("audits the previous mode, new digit and actor before publishing",async()=>{
  expect((await put("/",scheduled)).sendStatus).toHaveBeenCalledWith(204);
  const data = tx.auditLog.create.mock.calls[0][0].data;
  expect(data).toMatchObject({userId:"operator",resource:scheduled.id});
  expect(JSON.parse(data.metadata)).toEqual({before:null,after:0,reason:scheduled.reason});
  expect(emitTimed).toHaveBeenCalledWith("PARITY","control");
  expect(emitQueue).toHaveBeenCalledWith("PARITY");
});
it("does not broadcast if the audit write fails",async()=>{
  tx.auditLog.create.mockRejectedValueOnce(new Error("audit failed"));
  await expect(put("/",scheduled)).rejects.toThrow("audit failed");
  expect(emitTimed).not.toHaveBeenCalled();
});
it("records pause and resume without touching round results",async()=>{
  for (const paused of [true,false]) {
    tx.appSetting.findUnique.mockResolvedValueOnce({value:String(!paused)});
    await put("/parity/pause",{paused,reason:"Maintenance"});
    expect(tx.appSetting.upsert).toHaveBeenCalledWith(expect.objectContaining({update:{value:String(paused)}}));
  }
  expect(tx.auditLog.create).toHaveBeenCalledTimes(2);
  expect(tx.timedColorRound.createMany).not.toHaveBeenCalled();
});
it("blocks editing current round result during the final 5 seconds",async()=>{
  const lockedNow = 180000 * 11 - 4000;
  vi.spyOn(Date,"now").mockReturnValue(lockedNow);
  const currentId = getTimedColorRound("PARITY",lockedNow).id;
  const handler = router.stack.find(layer=>layer.route?.path==="/:game/current" && layer.route.stack[0].method==="put")!.route.stack[0].handle;
  const response = {status:vi.fn().mockReturnThis(),json:vi.fn(),sendStatus:vi.fn()};
  await handler({params:{game:"PARITY"},body:{roundId:currentId,number:3,color:"GREEN",reason:"Correction"},user:{userId:"operator"}},response);
  expect(response.status).toHaveBeenCalledWith(409);
  expect(mocks.transaction).not.toHaveBeenCalled();
});
it("allows editing current round result before the final 5 seconds with audit log",async()=>{
  const openNow = 180000 * 10 + 10000;
  vi.spyOn(Date,"now").mockReturnValue(openNow);
  const handler = router.stack.find(layer=>layer.route?.path==="/:game/current" && layer.route.stack[0].method==="put")!.route.stack[0].handle;
  const response = {status:vi.fn().mockReturnThis(),json:vi.fn(),sendStatus:vi.fn()};
  mocks.transaction.mockImplementationOnce(run=>run(tx));
  const prismaMod = await import("../config/prisma");
  Object.assign(prismaMod.prisma,{
    bet:{findMany:vi.fn().mockResolvedValue([])},
    systemWallet:{findUnique:vi.fn().mockResolvedValue({balance:500})},
  });
  await handler({params:{game:"SAPRE"},body:{roundId:getTimedColorRound("SAPRE",openNow).id,number:5,color:"VIOLET",reason:"Manual correction"},user:{userId:"operator"}},response);
  expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  expect(tx.auditLog.create.mock.calls[0][0].data).toMatchObject({action:"SAPRE_CONTROL",userId:"operator"});
  expect(emitTimed).toHaveBeenCalledWith("SAPRE","control");
  expect(emitQueue).toHaveBeenCalledWith("SAPRE");
  expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ok:true,safe:true}));
});
it("toggles follow queue per game and emits realtime updates",async()=>{
  tx.appSetting.findUnique.mockResolvedValueOnce({value:"false"});
  const handler = router.stack.find(layer=>layer.route?.path==="/:game/follow-queue" && layer.route.stack[0].method==="put")!.route.stack[0].handle;
  const response = {status:vi.fn().mockReturnThis(),json:vi.fn(),sendStatus:vi.fn()};
  await handler({params:{game:"SAPRE"},body:{enabled:true},user:{userId:"operator"}},response);
  expect(tx.appSetting.upsert).toHaveBeenCalledWith(expect.objectContaining({where:{key:"followQueue:SAPRE"},update:{value:"true"}}));
  expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  expect(emitTimed).toHaveBeenCalledWith("SAPRE","control");
  expect(emitQueue).toHaveBeenCalledWith("SAPRE");
  expect(response.json).toHaveBeenCalledWith(expect.objectContaining({followQueueResult:true}));
});
