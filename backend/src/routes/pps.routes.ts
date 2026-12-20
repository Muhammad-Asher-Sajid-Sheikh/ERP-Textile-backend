import { Router } from "express";
import { checktoken } from "../middleware/auth.middleware.js";
import { checkApproved, requireRole } from "../middleware/rbac.middleware.js";
import * as pps from "../controllers/pps.controller.js";

const router = Router();
router.use(checktoken, checkApproved);
router.get("/", requireRole("PRODUCTION", "MERCHANDISE", "MARKETING", "MANAGEMENT"), pps.list);
router.get("/:id", requireRole("PRODUCTION", "MERCHANDISE", "MARKETING", "MANAGEMENT"), pps.get);
router.post("/", requireRole("PRODUCTION"), pps.create);
router.post("/:id/qc", requireRole("PRODUCTION"), pps.qc);
router.post("/:id/retention", requireRole("PRODUCTION", "MERCHANDISE"), pps.retain);
export default router;
