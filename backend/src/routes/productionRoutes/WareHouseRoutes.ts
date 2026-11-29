import { Router } from "express";
import {
  createStoreItem,
  getAllStoreItems,
  getStoreItemById,
  updateStoreItem,
  deleteStoreItem,
} from "../../controller/production/WarehouseController.js"; // Adjust path to your controller

const router = Router();

router.post("/", createStoreItem);
router.get("/", getAllStoreItems);
router.get("/:id", getStoreItemById);
router.put("/:id", updateStoreItem);
router.patch("/:id", updateStoreItem);
router.delete("/:id", deleteStoreItem);

export default router;