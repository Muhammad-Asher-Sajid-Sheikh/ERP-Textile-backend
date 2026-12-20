import { z } from "zod";
import { text, uuid } from "./common.validator.js";
export const createPpsInput = z.strictObject({ icnNo: text.max(80), owiId: uuid, remarks: z.string().trim().max(3000).nullable().optional() });
export const ppsParams = z.strictObject({ id: uuid });
export const ppsQuery = z.strictObject({ icnNo: text.max(80).optional() });
export const qcInput = z.strictObject({ result: z.enum(["PASSED", "FAILED"]), notes: text.max(2000) });
export const retentionInput = z.strictObject({ sampleCode: text.max(180), rackLocation: text.max(300), custodianId: uuid, markingNotes: z.string().trim().max(1000).nullable().optional(), photographRefs: z.array(text.max(500)).min(1).max(30), supersededReason: z.string().trim().max(1000).nullable().optional() });
export type CreatePps = z.infer<typeof createPpsInput>;
export type PpsRetentionInput = z.infer<typeof retentionInput>;
