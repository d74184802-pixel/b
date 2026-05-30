import { Router } from "express";
import {
  addMoneyAgentMiddleware,
  approveAddMoneyRequest,
  getAgentDashboard,
  getAgentPendingRequests,
  rejectAddMoneyRequest,
  updateAgentUpi,
} from "../controllers/addMoney.controller";
import { authMiddleware } from "../middleware/auth.middleware";

const router = Router();

router.use(authMiddleware, addMoneyAgentMiddleware);

router.get("/dashboard", getAgentDashboard);
router.get("/pending-requests", getAgentPendingRequests);
router.post("/approve-request", approveAddMoneyRequest);
router.post("/approve-request/:id", approveAddMoneyRequest);
router.post("/reject-request", rejectAddMoneyRequest);
router.post("/reject-request/:id", rejectAddMoneyRequest);
router.put("/update-upi", updateAgentUpi);

export default router;
