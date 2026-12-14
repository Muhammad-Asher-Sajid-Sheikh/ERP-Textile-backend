import express from 'express';
const router = express.Router();

import {
  createPostgresOWI,
  createOWI,
  getAllOWI,
  getAllPostgresOWI,
  getOWIbyId,
  updateOWI,
  deleteOWI,
  lockOWI,
  unlockOWI,
} from '../../controller/Merchandise/OWIController.js';

// Import your authentication middleware so req.user is populated for AuditLog
// const { authenticate } = require('../middlewares/authMiddleware');
// router.use(authenticate);
// 1. Create PostgreSQL OrderWorkingInstruction record (mongoPayloadId left blank)

router.post("/postgres", createPostgresOWI);

// 2. Create MongoDB OWI record linked to PostgreSQL record
router.post("/", createOWI);

// 3. Get all MongoDB OWI records
router.get("/", getAllOWI);

// 4. Get all PostgreSQL OrderWorkingInstruction records
router.get("/postgres", getAllPostgresOWI);

// 5. Get single OWI by ID (PostgreSQL ID, mongoPayloadId, or MongoDB _id)
router.get("/:id", getOWIbyId);

// 6. Update OWI across PostgreSQL and/or MongoDB (blocked if locked)
router.patch("/:id", updateOWI);

// 7. Delete OWI records by icnNo across PostgreSQL and MongoDB
router.delete("/:icnNo", deleteOWI);

// 8. Lock & Unlock OWI records (isActive = false to lock; new incremented version with isActive = true to unlock)
router.patch("/:id/lock", lockOWI);
router.patch("/:id/unlock", unlockOWI);

export default router;