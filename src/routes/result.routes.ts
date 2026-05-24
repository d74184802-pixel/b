import express from "express";
import { getResultHistory } from "../controllers/result.controller";
import { getCurrentRound } from "../controllers/round.controller";

const router = express.Router();

router.get("/current-round", getCurrentRound);
router.get("/history", getResultHistory);

export default router;
