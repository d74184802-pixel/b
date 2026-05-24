import { Router } from "express";
import {
  createTransfer,
  getTransferAccess,
  getTransferHistory,
  getTransferableUsers,
} from "../controllers/transfer.controller";
import { authMiddleware } from "../middleware/auth.middleware";

const router = Router();

router.use(authMiddleware);

router.get("/access", getTransferAccess);
router.post("/", createTransfer);
router.get("/", getTransferHistory);
router.get("/users", getTransferableUsers);

export default router;
