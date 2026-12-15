import rechargeRoutes from "./recharge.routes";
import { Router } from "express";
import {
  cancelWithdrawalRequest,
  createWithdrawalRequest,
  getWalletTransactions,
  getWithdrawalHistory,
  getWithdrawAgents,
} from "../controllers/wallet.controller";
import {

  getAddMoneyHistory,
} from "../controllers/addMoney.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import { withdrawRateLimiter } from "../middleware/rateLimit.middleware";
import { preventDuplicateWithdrawalMiddleware } from "../middleware/withdrawSecurity.middleware";

const router = Router();

router.use(authMiddleware);

router.get("/withdraw-agents", getWithdrawAgents);
router.get("/transactions", getWalletTransactions);
router.get("/withdrawal-history", getWithdrawalHistory);
router.put("/withdraw/:id/cancel", cancelWithdrawalRequest);
router.use("/add-money-request", rechargeRoutes);
router.get("/add-money-history", getAddMoneyHistory);
router.post(
  "/withdraw",
  withdrawRateLimiter,
  preventDuplicateWithdrawalMiddleware,
  createWithdrawalRequest
);

export default router;
