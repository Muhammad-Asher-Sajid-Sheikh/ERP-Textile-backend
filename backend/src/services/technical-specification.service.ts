import { randomUUID } from "node:crypto";
import { MongoServerError } from "mongodb";
import { getMongoDb } from "../lib/mongo.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../utils/ApiError.js";
import { businessAudit } from "./business-audit.service.js";
import type { BusinessContext } from "./business-audit.service.js";
import type { CreateSnapshot } from "../validators/technical-specification.validator.js";

const collectionName = "technical_specification_snapshots";
type Snapshot = CreateSnapshot & {
  _id: string;
  createdById: string;
  createdAt: Date;
  fields: Array<CreateSnapshot["fields"][number] & { verifiedById: string | null; verifiedAt: Date | null }>;
};

async function collection() {
  const col = (await getMongoDb()).collection<Snapshot>(collectionName);
  await col.createIndex(
    { subjectType: 1, subjectId: 1, specClass: 1, revision: 1 },
    { unique: true, name: "technical_snapshot_subject_revision" },
  );
  return col;
}

async function assertSubjectExists(input: CreateSnapshot) {
  const exists = input.subjectType === "INQUIRY"
    ? await prisma.inquiry.findUnique({ where: { id: input.subjectId }, select: { id: true } })
    : input.subjectType === "SDAR_VERSION"
      ? await prisma.sampleDevelopmentRequestVersion.findUnique({ where: { id: input.subjectId }, select: { id: true } })
      : input.subjectType === "SAMPLE"
        ? await prisma.developmentSample.findUnique({ where: { id: input.subjectId }, select: { id: true } })
        : input.subjectType === "PO_LINE"
          ? await prisma.purchaseOrderLine.findUnique({ where: { id: input.subjectId }, select: { id: true } })
          : await prisma.products.findUnique({ where: { id: input.subjectId }, select: { id: true } });
  if (!exists) throw new ApiError(404, "Technical specification subject not found", "TECHNICAL_SNAPSHOT_SUBJECT_NOT_FOUND");
}

export async function createTechnicalSnapshot(input: CreateSnapshot, context: BusinessContext) {
  await assertSubjectExists(input);
  const col = await collection();
  const snapshotId = randomUUID();
  const createdAt = new Date();
  const doc: Snapshot = {
    ...input,
    fields: input.fields.map((field) => ({
      ...field,
      verifiedById: field.verificationStatus === "VERIFIED" ? context.actorId : null,
      verifiedAt: field.verificationStatus === "VERIFIED" ? createdAt : null,
    })),
    _id: snapshotId,
    createdById: context.actorId,
    createdAt,
  };
  try {
    await col.insertOne(doc);
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      throw new ApiError(409, "A snapshot already exists for this subject, class and revision", "TECHNICAL_SNAPSHOT_REVISION_EXISTS");
    }
    throw error;
  }
  try {
    await prisma.$transaction(async (tx) => {
      await tx.technicalSpecificationSnapshotReference.create({
        data: {
          snapshotId,
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          specClass: input.specClass,
          revision: input.revision,
          productFamily: input.productFamily,
          createdById: context.actorId,
        },
      });
      await businessAudit(tx, context, "TECHNICAL_SPECIFICATION_SNAPSHOT_CREATED", "TechnicalSpecificationSnapshot", snapshotId, undefined, {
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        specClass: input.specClass,
        revision: input.revision,
      });
    });
  } catch (error) {
    await col.deleteOne({ _id: snapshotId });
    throw error;
  }
  return { ...doc, _id: snapshotId };
}

export async function getTechnicalSnapshot(id: string) {
  const reference = await prisma.technicalSpecificationSnapshotReference.findUnique({ where: { snapshotId: id } });
  if (!reference) throw new ApiError(404, "Technical specification snapshot not found", "TECHNICAL_SNAPSHOT_NOT_FOUND");
  const doc = await (await collection()).findOne({ _id: id });
  if (!doc) throw new ApiError(410, "Registered technical specification snapshot is missing from MongoDB", "TECHNICAL_SNAPSHOT_DOCUMENT_MISSING");
  return doc;
}

export async function listTechnicalSnapshots(subjectType: string, subjectId: string) {
  const refs = await prisma.technicalSpecificationSnapshotReference.findMany({
    where: { subjectType, subjectId },
    orderBy: [{ specClass: "asc" }, { revision: "desc" }],
  });
  if (!refs.length) return [];
  const docs = await (await collection()).find({ _id: { $in: refs.map((ref) => ref.snapshotId) } }).toArray();
  const byId = new Map(docs.map((doc) => [doc._id, doc]));
  return refs.map((ref) => ({ reference: ref, snapshot: byId.get(ref.snapshotId) ?? null }));
}
