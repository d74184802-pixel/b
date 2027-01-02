import { z } from "zod";

export const dayMs = 86400000;
const offset = 330 * 60000;
export const istDay = (now:number) => Math.floor((now+offset)/dayMs);
export const midnight = (day:number) => day*dayMs-offset;
export function inRewardWindow(now:number) {
  const hour = (now-midnight(istDay(now)))/3600000;
  return hour >= 11 && hour < 19;
}

const amount = z.number().int().min(1).max(10000);
const task = z.object({ enabled:z.boolean(), amount, target:z.number().int().positive().max(10000000) });
const multiplier = z.number().min(1).max(100);
export const settingsSchema = z.object({
  enabled:z.boolean(), requireDeposit:z.boolean(), minimum:amount,
  days:z.array(amount).length(6), min:amount, max:amount,
  checkMultiplier:multiplier, taskMultiplier:multiplier,
  daily:z.array(task).length(4), starter:z.array(task).length(3),
  referral:z.object({enabled:z.boolean(),amount}),
}).refine(s=>s.min<=s.max, "Day 7 minimum cannot exceed the maximum")
  .refine(s=>s.daily.reduce((a,t)=>a+t.amount,0)<=96, "Daily task rewards cannot exceed ₹96")
  .refine(s=>s.daily.every((t,i)=>!i || t.target>s.daily[i-1].target), "Daily targets must increase at each tier");
export const defaults:z.infer<typeof settingsSchema> = {
  enabled:true, requireDeposit:true, minimum:250, days:[3,3,5,5,7,7], min:5,max:10,
  checkMultiplier:1.5, taskMultiplier:1.5,
  daily:[200,500,1500,5000].map((target,i)=>({target,amount:[3,8,20,65][i],enabled:true})),
  starter:[100,1,10].map((target,i)=>({target,amount:[15,5,5][i],enabled:true})),
  referral:{enabled:true,amount:150},
};

export function readPlan(value:string) {
  const stored=JSON.parse(value);
  const plan=settingsSchema.parse(stored);
  if(stored.checkInRevision===2) return plan;
  // Upgrade legacy check-in values without resetting unrelated admin settings.
  return {...plan,days:defaults.days,minimum:defaults.minimum,min:defaults.min,max:defaults.max};
}

export function streakDay(today:number, last?:{period:number;streak:number}) {
  if (!last) return 1;
  if (last.period===today) return last.streak;
  return last.period===today-1 && last.streak<7 ? last.streak+1 : 1;
}

// Merge chronologically so turnover before a claim or already used cannot unlock it.
export function outstanding(events:{at:number;paise:number}[]) {
  return events.sort((a,b)=>a.at-b.at || a.paise-b.paise)
    .reduce((due,e)=>Math.max(0,due+e.paise),0)/100;
}
