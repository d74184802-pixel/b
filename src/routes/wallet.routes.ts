import { Router } from "express";
import {
  createWithdrawalRequest,
  getWalletTransactions,
  getWithdrawAgents,
} from "../controllers/wallet.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import { withdrawRateLimiter } from "../middleware/rateLimit.middleware";
import { preventDuplicateWithdrawalMiddleware } from "../middleware/withdrawSecurity.middleware";

const router = Router();

router.use(authMiddleware);

router.get("/withdraw-agents", getWithdrawAgents);
router.get("/transactions", getWalletTransactions);
router.post(
  "/withdraw",
  withdrawRateLimiter,
  preventDuplicateWithdrawalMiddleware,
  createWithdrawalRequest
);

export default router;
