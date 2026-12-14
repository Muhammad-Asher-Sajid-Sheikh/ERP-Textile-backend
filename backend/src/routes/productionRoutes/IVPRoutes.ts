import express from 'express';
import {
    getBomByIcnNo,
    getOwiByIcnNo,
    getTaByIcnNo
} from '../../controller/production/InitialValidationPropsController.js';

const router = express.Router();

router.get("/production/bom/:icnNo", getBomByIcnNo);
router.get("/production/owi/:icnNo", getOwiByIcnNo);
router.get("/production/ta/:icnNo", getTaByIcnNo);

export default router;