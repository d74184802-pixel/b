import {paymentAdmin} from "./paymentSettings.routes";
import management from "./management.routes";
import { rewardAdmin } from "./rewards.routes";
import timedResults from "./adminTimedResults.routes";
import express from "express";

import {
  applyRiskToQueue,
  editUpcomingResult,
  getPatternAnalyticsAdmin,
  getPatternStatus,
  getRiskAnalysis,
  getSystemWallet,
  getUpcomingResults,
  publishUpcomingResult,
  setFollowQueueResult,
} from "../controllers/admin.controller";

import { adminMiddleware } from "../middleware/admin.middleware";
import { adminAuditMiddleware } from "../middleware/audit.middleware";
import { adminBetHistoryRouter } from "./history.routes";
import {
  getAdminTransferRules,
  updateAdminTransferRules,
} from "../controllers/transferRules.controller";
import {
  getAllUsers,
  getAllWithdrawalRequests,
  getUserAccountDetails,
} from "../controllers/adminAccounts.controller";
import {
  createAgent,
  getAdminAgents,
  toggleAgent,
} from "../controllers/addMoney.controller";
import {
  clearAviatorForcedCrashAdmin,
  getAviatorForcedCrashAdmin,
  setAviatorForcedCrashAdmin,
} from "../controllers/aviatorAdmin.controller";

const router = express.Router();

router.use(adminMiddleware, adminAuditMiddleware);
router.use("/rewards", rewardAdmin);

router.get("/access", (_req, res) => res.set("Cache-Control", "no-store").sendStatus(204));
router.use("/timed-results", timedResults);
router.use("/agent-payment-settings",paymentAdmin);
router.use("/management", management);
router.use(adminBetHistoryRouter);

router.get("/transfer-rules", getAdminTransferRules);
router.put("/transfer-rules", updateAdminTransferRules);

router.get("/users", getAllUsers);
router.get("/users/:id", getUserAccountDetails);
router.get("/withdrawals", getAllWithdrawalRequests);
router.get("/agents", getAdminAgents);
router.post("/create-agent", createAgent);
router.patch("/toggle-agent", toggleAgent);
router.patch("/toggle-agent/:id", toggleAgent);

router.get("/system-wallet", getSystemWallet);
router.get("/risk-analysis", getRiskAnalysis);
router.post("/risk-analysis/apply", applyRiskToQueue);

router.get("/pattern/status", getPatternStatus);
router.get("/pattern/analytics", getPatternAnalyticsAdmin);

router.get("/upcoming-results", getUpcomingResults);

router.put("/settings/follow-queue", setFollowQueueResult);

router.put("/edit-result", editUpcomingResult);

router.post("/publish-result", publishUpcomingResult);

router.get("/aviator/forced-crash", getAviatorForcedCrashAdmin);
router.put("/aviator/forced-crash", setAviatorForcedCrashAdmin);
router.delete("/aviator/forced-crash", clearAviatorForcedCrashAdmin);

export default router;
