import { Router } from "express";
import { getActiveAgents } from "../controllers/addMoney.controller";
import { authMiddleware } from "../middleware/auth.middleware";

const router = Router();

router.get("/", authMiddleware, getActiveAgents);

export default router;
