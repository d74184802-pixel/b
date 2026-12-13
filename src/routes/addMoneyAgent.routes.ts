import { agentCommissionHistory } from "../controllers/agentCommissionHistory.controller";
import paymentSettings from "./paymentSettings.routes";
import { Router } from "express";
import {
  addMoneyAgentMiddleware,
  approveAddMoneyRequest,
  getAgentDashboard,
  getAgentPendingRequests,
  rejectAddMoneyRequest,

} from "../controllers/addMoney.controller";
import { authMiddleware } from "../middleware/auth.middleware";

const router = Router();

router.use(authMiddleware, addMoneyAgentMiddleware);

router.get("/commissions", agentCommissionHistory("Recharge"));
router.get("/dashboard", getAgentDashboard);
router.get("/pending-requests", getAgentPendingRequests);
router.post("/approve-request", approveAddMoneyRequest);
router.post("/approve-request/:id", approveAddMoneyRequest);
router.post("/reject-request", rejectAddMoneyRequest);
router.post("/reject-request/:id", rejectAddMoneyRequest);
router.use("/payment-settings", paymentSettings);

export default router;
