import { Prisma } from "../generated/client.js";
import { ApiError } from "../utils/ApiError.js";

const Decimal = Prisma.Decimal.clone({ precision: 80, rounding: Prisma.Decimal.ROUND_HALF_UP });
export type LossInput = {
  stage: string;
  classification: "PHYSICAL_LOSS" | "COSTING_ALLOWANCE";
  rate: string | Prisma.Decimal;
  denominator: string;
  verificationStatus: "UNVERIFIED" | "PD_PPC_VERIFIED" | "QA_VERIFIED";
  alreadyIncluded: boolean;
  sourceReference: string;
};
export type LossMethod = "ALLOWANCE_MULTIPLICATION" | "SEQUENTIAL_PHYSICAL_YIELD_GROSS_UP";

const aliases: Record<string, string> = {
  pieces: "piece", pcs: "piece", pc: "piece", sets: "set", kilograms: "kg", kilogram: "kg",
  kgs: "kg", grams: "g", gram: "g", pounds: "lb", lbs: "lb", pound: "lb",
  metres: "m", meters: "m", metre: "m", meter: "m", bags: "bag", procurement_bags: "bag",
  yards: "yd", yard: "yd", inches: "in", inch: "in", feet: "ft", foot: "ft",
};
export function normalizeUnit(unit: string) {
  const normalized = aliases[unit.trim().toLowerCase()] ?? unit.trim().toLowerCase();
  if (!normalized) throw new ApiError(422, "Unit is required", "QUANTITY_UNIT_REQUIRED");
  return normalized;
}

const mass: Record<string, string> = { kg: "1", g: "0.001", lb: "0.45359237" };
const length: Record<string, string> = { m: "1", cm: "0.01", mm: "0.001", in: "0.0254", ft: "0.3048", yd: "0.9144" };
export function verifiedUnitFactor(from: string, to: string, options: { allowStandardConversion?: boolean; verifiedFactor?: string | Prisma.Decimal; factorSource?: string } = {}) {
  const source = normalizeUnit(from);
  const target = normalizeUnit(to);
  if (source === target) return new Decimal(1);
  if (options.verifiedFactor !== undefined) {
    const factor = new Decimal(options.verifiedFactor);
    if (!factor.isFinite() || factor.lessThanOrEqualTo(0) || !options.factorSource?.trim()) {
      throw new ApiError(422, "A positive verified conversion factor and source are required", "CONVERSION_FACTOR_UNVERIFIED");
    }
    return factor;
  }
  if (!options.allowStandardConversion) return null;
  // Exact international definitions: pound and yard/inch/foot. No volume, width, count, or pack conversion is inferred.
  for (const units of [mass, length]) {
    if (units[source] && units[target]) return new Decimal(units[source]!).div(units[target]!);
  }
  return null;
}

export function convertQuantity(quantity: string | Prisma.Decimal, from: string, to: string, options: Parameters<typeof verifiedUnitFactor>[2] = {}) {
  const value = new Decimal(quantity);
  if (!value.isFinite() || value.lessThanOrEqualTo(0)) throw new ApiError(422, "Quantity must be positive", "INVALID_QUANTITY");
  const factor = verifiedUnitFactor(from, to, options);
  if (!factor) throw new ApiError(422, `No verified conversion is available from ${from} to ${to}`, "CONVERSION_FACTOR_REQUIRED");
  return value.mul(factor);
}

export function calculateLossAlternatives(baseQuantity: string | Prisma.Decimal, unit: string, adjustments: LossInput[]) {
  const base = new Decimal(baseQuantity);
  if (!base.isFinite() || base.lessThanOrEqualTo(0)) throw new ApiError(422, "Base requirement must be positive", "INVALID_QUANTITY");
  const stageKeys = adjustments.map((item) => `${item.stage.trim().toLowerCase()}:${item.classification}`);
  if (new Set(stageKeys).size !== stageKeys.length) throw new ApiError(422, "An adjustment may be applied only once per stage and classification", "DUPLICATE_LOSS_APPLICATION");
  const commercial = adjustments.filter((item) => item.classification === "COSTING_ALLOWANCE");
  const physical = adjustments.filter((item) => item.classification === "PHYSICAL_LOSS");
  for (const item of adjustments) {
    const rate = new Decimal(item.rate);
    if (!rate.isFinite() || rate.isNegative() || (item.classification === "PHYSICAL_LOSS" && rate.greaterThanOrEqualTo(100))) {
      throw new ApiError(422, `Invalid rate for ${item.stage}`, "INVALID_LOSS_RATE");
    }
    if (!item.denominator.trim() || !item.sourceReference.trim()) throw new ApiError(422, `Basis and source are required for ${item.stage}`, "LOSS_BASIS_REQUIRED");
    if (item.alreadyIncluded) throw new ApiError(422, `${item.stage} is already included upstream and cannot be applied again`, "DUPLICATE_LOSS_APPLICATION");
  }
  const unverifiedPhysical = physical.filter((item) => item.verificationStatus !== "PD_PPC_VERIFIED" && item.verificationStatus !== "QA_VERIFIED");
  const compute = (selected: LossInput[], method: LossMethod) => {
    return selected.reduce((quantity, item) => {
      const rate = new Decimal(item.rate).div(100);
      return method === "ALLOWANCE_MULTIPLICATION"
        ? quantity.mul(new Decimal(1).plus(rate))
        : quantity.div(new Decimal(1).minus(rate));
    }, new Decimal(base));
  };
  const allowanceResult = compute([...physical, ...commercial], "ALLOWANCE_MULTIPLICATION");
  const yieldResult = compute(physical, "SEQUENTIAL_PHYSICAL_YIELD_GROSS_UP");
  return {
    baseQuantity: base.toFixed(), baseUnit: normalizeUnit(unit),
    physicalAdjustments: physical.map((item) => ({ stage: item.stage, rate: new Decimal(item.rate).toFixed(), denominator: item.denominator, sourceReference: item.sourceReference, verificationStatus: item.verificationStatus })),
    commercialAllowances: commercial.map((item) => ({ stage: item.stage, rate: new Decimal(item.rate).toFixed(), denominator: item.denominator, sourceReference: item.sourceReference })),
    allowanceMultiplication: allowanceResult?.toFixed() ?? null,
    sequentialPhysicalYieldGrossUp: yieldResult?.toFixed() ?? null,
    unresolvedPhysicalAdjustments: unverifiedPhysical.map((item) => item.stage),
    unresolvedCommercialAdjustments: commercial.filter((item) => item.verificationStatus === "UNVERIFIED").map((item) => item.stage),
    calculationOnly: true,
    authorizedForProcurement: false,
  };
}

export function roundToProcurementPacks(requirement: string | Prisma.Decimal, requirementUnit: string, packQuantity: string | Prisma.Decimal, packUnit: string, supplierPackReference: string, options: Parameters<typeof verifiedUnitFactor>[2] = {}) {
  const pack = new Decimal(packQuantity);
  if (!pack.isFinite() || pack.lessThanOrEqualTo(0)) throw new ApiError(422, "Supplier pack quantity must be positive", "INVALID_PACK_QUANTITY");
  if (!supplierPackReference.trim()) throw new ApiError(422, "Supplier pack specification is required", "SUPPLIER_PACK_SPEC_REQUIRED");
  const factor = verifiedUnitFactor(packUnit, requirementUnit, options);
  if (!factor) throw new ApiError(422, "A verified supplier pack conversion is required", "CONVERSION_FACTOR_REQUIRED");
  const packInRequirementUnit = pack.mul(factor);
  const quantity = new Decimal(requirement);
  if (!quantity.isFinite() || quantity.lessThanOrEqualTo(0)) throw new ApiError(422, "Procurement requirement must be positive", "INVALID_QUANTITY");
  const packs = quantity.div(packInRequirementUnit).ceil();
  return { requirement: quantity.toFixed(), requirementUnit: normalizeUnit(requirementUnit), packQuantity: pack.toFixed(), packUnit: normalizeUnit(packUnit), supplierPackReference, packCount: packs.toFixed(0), roundedProcurementQuantity: packs.mul(packInRequirementUnit).toFixed(), authorizedForProcurement: false };
}

export function chargeableProcessingQuantity(physicalRequirement: string | Prisma.Decimal, unit: string, minimumChargeable: string | Prisma.Decimal | null, minimumUnit: string | null, options: Parameters<typeof verifiedUnitFactor>[2] = {}) {
  const physical = new Decimal(physicalRequirement);
  if (!physical.isFinite() || physical.lessThanOrEqualTo(0)) throw new ApiError(422, "Physical requirement must be positive", "INVALID_QUANTITY");
  if (minimumChargeable === null) return { physicalRequirement: physical.toFixed(), unit: normalizeUnit(unit), chargeableQuantity: physical.toFixed(), minimumApplied: false };
  if (!minimumUnit) throw new ApiError(422, "Minimum chargeable quantity requires a unit", "PROCESS_MINIMUM_UNIT_REQUIRED");
  const minimum = convertQuantity(minimumChargeable, minimumUnit, unit, options);
  const chargeable = Prisma.Decimal.max(physical, minimum);
  return { physicalRequirement: physical.toFixed(), unit: normalizeUnit(unit), chargeableQuantity: chargeable.toFixed(), minimumApplied: chargeable.greaterThan(physical) };
}
