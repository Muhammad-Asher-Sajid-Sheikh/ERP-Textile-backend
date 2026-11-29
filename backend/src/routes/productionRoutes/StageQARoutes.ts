import { Router } from "express";
//import { getStagesById } from "../../controller/production/StageWiseController.js"; // Adjust path
import { testValidateStageQa } from "../../controller/production/StageQAController.js"; // Adjust path

const router = Router();

// GET /api/production/owi/:id/stages?icnNo=ICN-2026-001
//router.get("/:id/stages", getStagesById);
router.post("/stages/validateqa", testValidateStageQa);

export default router;