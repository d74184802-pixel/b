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
  return {tx, emit:vi.fn(), transaction:vi.fn((run:(db:typeof tx)=>Promise<unknown>)=>run(tx))};
});
vi.mock("../config/prisma",()=>({prisma:{$transaction:mocks.transaction}}));
vi.mock("../socket/socket",()=>({emitParityChange:mocks.emit}));
vi.mock("../services/patternEngine.service",()=>({}));

const {tx,emit} = mocks;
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
  expect(emit).toHaveBeenCalledWith("control");
});
it("does not broadcast if the audit write fails",async()=>{
  tx.auditLog.create.mockRejectedValueOnce(new Error("audit failed"));
  await expect(put("/",scheduled)).rejects.toThrow("audit failed");
  expect(emit).not.toHaveBeenCalled();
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
