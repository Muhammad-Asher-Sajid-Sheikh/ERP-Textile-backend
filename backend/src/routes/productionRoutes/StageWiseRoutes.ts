import { Router } from "express";
import {
  getAllStages,
  createStage,
  updateStage,
  deleteStage,
} from "../../controller/production/StageWiseController.js";

const router = Router();

// Mounted at e.g. /api/production/owi/stages

// 1. Get all stages (accepts ?postgresOwiId=... or /:icnNo or body)
router.get("/", getAllStages);
router.get("/:icnNo", getAllStages);

// 2. Create stage (accepts postgresOwiId in body, or :icnNo param)
router.post("/", createStage);
router.post("/:icnNo", createStage);

// 3. Update stage (accepts postgresOwiId + stageName in body, or :icnNo param)
router.patch("/", updateStage);
router.patch("/:icnNo", updateStage);
router.put("/", updateStage);
router.put("/:icnNo", updateStage);

// 4. Delete stage (accepts postgresOwiId + stageCode/stageName/sequence in body/query, or :icnNo param)
router.delete("/", deleteStage);
router.delete("/:icnNo", deleteStage);


export default router;