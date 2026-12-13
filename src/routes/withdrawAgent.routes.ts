import { agentCommissionHistory } from "../controllers/agentCommissionHistory.controller";
import { Router } from "express";
import {
  approveWithdrawalRequest,
  getAssignedWithdrawals,
  rejectWithdrawalRequest,
  withdrawAgentMiddleware,
} from "../controllers/withdrawAgent.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import { withdrawAgentAuditMiddleware } from "../middleware/audit.middleware";

const router = Router();

router.use(authMiddleware, withdrawAgentMiddleware, withdrawAgentAuditMiddleware);

router.get("/commissions", agentCommissionHistory("Withdrawal"));
router.get("/requests", getAssignedWithdrawals);
router.put("/requests/:id/approve", approveWithdrawalRequest);
router.put("/requests/:id/reject", rejectWithdrawalRequest);

export default router;
