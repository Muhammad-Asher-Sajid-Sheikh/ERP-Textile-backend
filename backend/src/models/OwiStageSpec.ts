import mongoose, { Schema, Document, Model } from "mongoose";

export type StageExecutionMode = "IN_HOUSE" | "OUTSOURCED";

export type StageStatus =
  | "Checked/Approved"
  | "Checked/Rejected"
  | "Unchecked";

export const STAGE_STATUS_VALUES: readonly StageStatus[] = [
  "Checked/Approved",
  "Checked/Rejected",
  "Unchecked",
] as const;

export interface IStageEntry {
  stageCode: string;
  stageName: string;
  sequence: number;
  executionMode: StageExecutionMode;
  processorId: string | null;
  status: StageStatus;
  allocatedQty: number;
  completedQty?: number | null;
  rejectedQty?: number | null;
  scheduledStartAt?: Date | string | null;
  scheduledEndAt?: Date | string | null;
  details: Record<string, unknown>;
  qa: Record<string, unknown>;
}

export interface IOwiStageSpec extends Document {
  postgresOwiId: string;
  icnNo: string;
  atxScIon: string | null;
  skuId: string;
  version: number;
  isActive: boolean;
  stages: IStageEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const StageEntrySchema = new Schema<IStageEntry>(
  {
    stageCode: {
      type: String,
      required: true,
      trim: true,
    },
    stageName: {
      type: String,
      required: true,
      trim: true,
    },
    sequence: {
      type: Number,
      required: true,
    },
    executionMode: {
      type: String,
      enum: ["IN_HOUSE", "OUTSOURCED"],
      default: "IN_HOUSE",
    },
    processorId: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: STAGE_STATUS_VALUES,
      default: "Unchecked",
      required: true,
    },
    allocatedQty: {
      type: Number,
      required: true,
    },
    completedQty: {
      type: Number,
      default: 0,
    },
    rejectedQty: {
      type: Number,
      default: 0,
    },
    scheduledStartAt: {
      type: Date,
      default: null,
    },
    scheduledEndAt: {
      type: Date,
      default: null,
    },
    details: {
      type: Schema.Types.Mixed,
      default: {},
    },
    qa: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  { _id: false, minimize: false }
);

const OwiStageSpecSchema = new Schema<IOwiStageSpec>(
  {
    postgresOwiId: {
      type: String,
      required: true,
    },
    icnNo: {
      type: String,
      required: true,
      index: true,
    },
    atxScIon: {
      type: String,
      default: null,
      index: true,
    },
    skuId: {
      type: String,
      required: true,
      index: true,
    },
    version: {
      type: Number,
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    stages: {
      type: [StageEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
    collection: "orderworkinginstructions",
    minimize: false,
  }
);

OwiStageSpecSchema.index({ postgresOwiId: 1, version: 1 }, { unique: true });

const OwiStageSpec: Model<IOwiStageSpec> =
  mongoose.models.OwiStageSpec ||
  mongoose.model<IOwiStageSpec>("OwiStageSpec", OwiStageSpecSchema);

export default OwiStageSpec;