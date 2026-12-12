import { Router } from "express";
//import { getStagesById } from "../../controller/production/StageWiseController.js"; // Adjust path
import { testValidateStageQa } from "../../controller/production/StageQAController.js"; // Adjust path
import {
  checkStageCompletion,
} from "../../controller/production/StageCompletionController.js";


const router = Router();

// GET /api/production/owi/:id/stages?icnNo=ICN-2026-001
//router.get("/:id/stages", getStagesById);
router.post("/stages/validateqa", testValidateStageQa);

// Stage Lot Quantity & Completion Check (updates status to COMPLETED / SCHEDULED)
router.post("/check-completion", checkStageCompletion);
router.get("/check-completion", checkStageCompletion);


export default router;