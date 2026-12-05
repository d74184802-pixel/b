import rechargeRoutes from "./recharge.routes";
import { Router } from "express";
import {
  createWithdrawalRequest,
  getWalletTransactions,
  getWithdrawalHistory,
  getWithdrawAgents,
} from "../controllers/wallet.controller";
import {

  getAddMoneyHistory,
} from "../controllers/addMoney.controller";
import {
  sendWalletVerificationOtp,
  verifyWalletVerificationOtp,
} from "../controllers/otp.controller";
import { authMiddleware } from "../middleware/auth.middleware";
import { withdrawRateLimiter } from "../middleware/rateLimit.middleware";
import { preventDuplicateWithdrawalMiddleware } from "../middleware/withdrawSecurity.middleware";
import {
  consumeWalletOtpOnFinish,
  requireWalletOtpMiddleware,
} from "../middleware/walletOtp.middleware";

const router = Router();

router.use(authMiddleware);

router.get("/withdraw-agents", getWithdrawAgents);
router.get("/transactions", getWalletTransactions);
router.get("/withdrawal-history", getWithdrawalHistory);
router.post("/send-otp", sendWalletVerificationOtp);
router.post("/verify-otp", verifyWalletVerificationOtp);
router.use("/add-money-request", rechargeRoutes);
router.get("/add-money-history", getAddMoneyHistory);
router.post(
  "/withdraw",
  withdrawRateLimiter,
  requireWalletOtpMiddleware,
  consumeWalletOtpOnFinish,
  preventDuplicateWithdrawalMiddleware,
  createWithdrawalRequest
);

export default router;
