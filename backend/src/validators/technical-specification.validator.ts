import { z } from "zod";
import { text, uuid } from "./common.validator.js";

const value = z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()]);
export const technicalField = z.strictObject({
  fieldId: z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9_.:-]+$/),
  value,
  unit: z.string().trim().max(80).nullable().optional(),
  source: text.max(1000),
  verificationStatus: z.enum(["UNVERIFIED", "VERIFIED", "NOT_APPLICABLE"]),
  calculationReference: z.string().trim().max(500).nullable().optional(),
});

export const createSnapshotInput = z.strictObject({
  subjectType: z.enum(["INQUIRY", "SDAR_VERSION", "SAMPLE", "PO_LINE", "SKU"]),
  subjectId: uuid,
  specClass: z.enum(["B3", "B4"]),
  productFamily: z.string().trim().min(1).max(120).nullable().optional(),
  revision: z.number().int().positive(),
  fields: z.array(technicalField).min(1).max(500),
  notes: z.string().trim().max(4000).nullable().optional(),
}).superRefine((input, ctx) => {
  const ids = input.fields.map((field) => field.fieldId);
  if (new Set(ids).size !== ids.length) {
    ctx.addIssue({ code: "custom", path: ["fields"], message: "Field identifiers must be unique within a snapshot" });
  }
});

export const snapshotIdParams = z.strictObject({ id: uuid });
export const snapshotSubjectParams = z.strictObject({ subjectType: z.string().min(1), subjectId: uuid });
export type CreateSnapshot = z.infer<typeof createSnapshotInput>;
