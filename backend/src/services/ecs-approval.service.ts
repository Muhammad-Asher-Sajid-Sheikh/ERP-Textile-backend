import { Prisma, type Inquiry, type Role } from "../generated/client.js";
import { ApiError } from "../utils/ApiError.js";
import { auditValues, businessAudit } from "./business-audit.service.js";
import { calculateVersion, ecsVersionInclude, type EcsRecord } from "./ecs-calculation.service.js";
import { versionResponse } from "./ecs.service.js";
import { currentActor, requireMarketingOwner, requireRevision, withWorkflow, type WorkflowContext } from "./workflow-access.service.js";
import type { Page } from "../validators/workflow.validator.js";
import type { ApprovalDecision, RequestApproval } from "../validators/ecs-approval.validator.js";

const approvalInclude = {
  submittedBy: { select: { id: true, name: true, role: true } },
  reviewedBy: { select: { id: true, name: true, role: true } },
  articlePrices: {
    include: { ecsArticle: { select: { id: true, articleCode: true } } },
    orderBy: { ecsArticleId: "asc" },
  },
  negotiationLimits: { orderBy: [{ label: "asc" }, { id: "asc" }] },
  ecsVersion: {
    include: {
      ...ecsVersionInclude,
      ecs: { select: { id: true, inquiryId: true } },
    },
  },
  quotationVersion: {
    include: { articles: { orderBy: { articleCode: "asc" } } },
  },
} satisfies Prisma.EcsCommercialApprovalInclude;

type ApprovalRecord = Prisma.EcsCommercialApprovalGetPayload<{ include: typeof approvalInclude }>;

function requireApprovalRead(inquiry: Inquiry, user: { id: string; role: Role }) {
  if (user.role === "MARKETING") {
    requireMarketingOwner(inquiry, user);
    return;
  }
  if (user.role !== "MANAGEMENT") {
    throw new ApiError(403, "Commercial approval access is not permitted", "PERMISSION_DENIED");
  }
}

function findVersion(tx: Prisma.TransactionClient, inquiryId: string, ecsId: string, versionId: string) {
  return tx.ecsVersion.findFirst({
    where: { id: versionId, ecsId, ecs: { inquiryId } },
    include: ecsVersionInclude,
  });
}

function requireReadyForApproval(version: EcsRecord, readiness: Awaited<ReturnType<typeof versionResponse>>) {
  const blockers = [...readiness.approvalBlockers];
  if (version.status !== "READY_FOR_APPROVAL" || !version.preparedAt) {
    blockers.push("ECS_NOT_PREPARED_FOR_APPROVAL");
  }
  if (version.calculatedRevision !== version.revision || !version.calculationSnapshot) {
    blockers.push("ECS_CALCULATION_STALE");
  }
  if (!readiness.readyForInternalApproval || blockers.length > 0) {
    throw new ApiError(
      409,
      "Commercial approval is blocked until the ECS readiness dependencies are resolved",
      "ECS_APPROVAL_BLOCKED",
      [...new Set(blockers)],
    );
  }
}

function verifyApprovedTerms(version: EcsRecord, input: ApprovalDecision, quote: ApprovalRecord["quotationVersion"]) {
  const approvalDecision = ["APPROVED", "APPROVED_WITH_CONDITIONS", "MANAGEMENT_EXCEPTION"].includes(input.decision);
  if (!approvalDecision) return;
  if (input.approvedCurrency !== version.quotationCurrency) {
    throw new ApiError(422, "Approved prices must use the ECS quotation currency", "ECS_APPROVED_CURRENCY_MISMATCH");
  }
  if (!quote || quote.quotationCurrency !== input.approvedCurrency ||
      quote.incoterm !== input.incoterm || quote.paymentMethod !== input.paymentMethod ||
      quote.deliveryBasis !== input.deliveryBasis || quote.priceValidity?.getTime() !== input.priceValidity?.getTime()) {
    throw new ApiError(422, "Approved commercial terms must match the exact quotation version", "QUOTATION_APPROVAL_TERMS_MISMATCH");
  }
  const articleIds = version.articles.map((article) => article.id).sort();
  const priceIds = (input.approvedSellingPrices ?? []).map((price) => price.articleId).sort();
  const rangeIds = (input.approvedNegotiationRange ?? []).map((range) => range.articleId).sort();
  if (JSON.stringify(articleIds) !== JSON.stringify(priceIds) || JSON.stringify(articleIds) !== JSON.stringify(rangeIds)) {
    throw new ApiError(422, "Provide exactly one approved price and negotiation range for every ECS article", "ECS_ARTICLE_APPROVAL_MISMATCH");
  }
  const prices = new Map((input.approvedSellingPrices ?? []).map((price) => [price.articleId, new Prisma.Decimal(price.amount)]));
  for (const range of input.approvedNegotiationRange ?? []) {
    const minimum = new Prisma.Decimal(range.minimumPrice);
    const maximum = new Prisma.Decimal(range.maximumPrice);
    const approved = prices.get(range.articleId);
    if (minimum.greaterThan(maximum) || !approved || approved.lessThan(minimum) || approved.greaterThan(maximum)) {
      throw new ApiError(422, "Negotiation range must contain the approved article price", "INVALID_NEGOTIATION_RANGE");
    }
    const quotedArticle = quote?.articles.find((article) => article.ecsArticleId === range.articleId);
    if (!quotedArticle?.unitPrice || !approved.equals(quotedArticle.unitPrice)) {
      throw new ApiError(422, "Approved price must match the exact quotation version submitted for approval", "QUOTATION_APPROVED_PRICE_MISMATCH");
    }
  }
}

async function findApproval(tx: Prisma.TransactionClient, inquiryId: string, ecsId: string, versionId: string, approvalId: string) {
  const approval = await tx.ecsCommercialApproval.findFirst({
    where: {
      id: approvalId,
      ecsVersionId: versionId,
      ecsVersion: { ecsId, ecs: { inquiryId } },
    },
    include: approvalInclude,
  });
  if (!approval) throw new ApiError(404, "Commercial approval request not found", "ECS_APPROVAL_NOT_FOUND");
  return approval;
}

async function approvalResponse(tx: Prisma.TransactionClient, inquiry: Inquiry, approval: ApprovalRecord) {
  const readiness = await versionResponse(tx, inquiry, approval.ecsVersion);
  const blockers = [...new Set([...readiness.approvalBlockers, "COMMERCIAL_APPROVAL_AUTHORITY_NOT_CONFIGURED"])];
  return {
    ...approval,
    inquiry: { id: inquiry.id, irn: inquiry.irn },
    ecs: { id: approval.ecsVersion.ecsId, versionId: approval.ecsVersionId, version: approval.ecsVersion.version },
    currentEcsRevision: approval.ecsVersion.revision,
    requestRevisionCurrent: approval.ecsVersion.revision === approval.ecsRevision,
    readinessBlockers: blockers,
    readyForCommercialDecision: false,
    commercialApprovalAuthorityConfigured: false,
    calculation: calculateVersion(approval.ecsVersion),
    formalQuotationAllowed: false,
    commercialPriceFrozen: false,
  };
}

export async function requestApproval(inquiryId: string, ecsId: string, versionId: string, input: RequestApproval, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireMarketingOwner(inquiry, user);
    const version = await findVersion(tx, inquiryId, ecsId, versionId);
    if (!version) throw new ApiError(404, "ECS version not found", "ECS_VERSION_NOT_FOUND");
    requireRevision(version.revision, input.expectedRevision);
    const readiness = await versionResponse(tx, inquiry, version);
    requireReadyForApproval(version, readiness);
    const quotationVersion = await tx.quotationVersion.findFirst({
      where: {
        id: input.quotationVersionId,
        ecsVersionId: version.id,
        quotation: { inquiryId },
        status: { in: ["DRAFT", "REVISED"] },
      },
      include: { articles: { orderBy: { articleCode: "asc" } } },
    });
    if (!quotationVersion) throw new ApiError(409, "Approval must target an editable quotation linked to this exact ECS version", "QUOTATION_VERSION_REQUIRED");
    requireRevision(quotationVersion.revision, input.expectedQuotationRevision);
    const existingApproval = await tx.ecsCommercialApproval.findUnique({ where: { quotationVersionId: quotationVersion.id }, select: { id: true } });
    if (existingApproval) throw new ApiError(409, "An approval request already exists for this quotation version", "ECS_APPROVAL_ALREADY_REQUESTED");
    const quotationTermsMatch = quotationVersion.incoterm === input.incoterm &&
      quotationVersion.paymentMethod === input.paymentMethod &&
      quotationVersion.deliveryBasis === input.deliveryBasis &&
      quotationVersion.priceValidity?.getTime() === input.priceValidity.getTime() &&
      quotationVersion.quotationCurrency === version.quotationCurrency &&
      quotationVersion.articles.length === version.articles.length &&
      JSON.stringify(quotationVersion.articles.map((article) => article.ecsArticleId).sort()) === JSON.stringify(version.articles.map((article) => article.id).sort()) &&
      quotationVersion.articles.every((article) => article.unitPrice !== null && article.currency === quotationVersion.quotationCurrency);
    if (!quotationTermsMatch) throw new ApiError(422, "WF-06 inputs must exactly match the quotation version's terms, currency and priced articles", "QUOTATION_APPROVAL_SNAPSHOT_MISMATCH");
    const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));
    if (!supportedCurrencies.has(input.samplingRiskDetails.currency)) {
      throw new ApiError(422, "Sampling investment currency is not a supported ISO currency", "INVALID_CURRENCY");
    }
    if (input.workingCapitalExposure.currency && !supportedCurrencies.has(input.workingCapitalExposure.currency)) {
      throw new ApiError(422, "Working-capital currency is not a supported ISO currency", "INVALID_CURRENCY");
    }
    const {
      sampleInvestment: _sampleInvestment,
      currency: _sampleCurrency,
      ...samplingRiskDetails
    } = input.samplingRiskDetails;
    const commercialSnapshot = {
      ecsId,
      ecsVersionId: version.id,
      ecsVersion: version.version,
      ecsRevision: version.revision,
      quotationVersionId: quotationVersion.id,
      quotationRevision: quotationVersion.revision,
      baselineVersionId: version.baselineVersionId,
      feasibilityId: version.feasibilityId,
      costingCurrency: version.costingCurrency,
      quotationCurrency: version.quotationCurrency,
      exchangeRate: version.exchangeRate,
      paymentTerms: version.paymentTerms,
      commercialAssumptions: version.commercialAssumptions,
      outstandingConditions: version.outstandingConditions,
      costCoverageNotes: version.costCoverageNotes,
      articles: version.articles,
      quotation: quotationVersion,
      calculation: readiness.calculation,
      costingReadiness: {
        readyForInternalApproval: readiness.readyForInternalApproval,
        blockers: readiness.approvalBlockers,
      },
      submittedTerms: {
        incoterm: input.incoterm,
        paymentMethod: input.paymentMethod,
        priceValidity: input.priceValidity,
        deliveryBasis: input.deliveryBasis,
        samplingRiskDetails: input.samplingRiskDetails,
        workingCapitalExposure: input.workingCapitalExposure,
      },
    };
    const approval = await tx.ecsCommercialApproval.create({
      data: {
        ecsVersionId: version.id,
        ecsRevision: version.revision,
        quotationVersionId: quotationVersion.id,
        quotationRevision: quotationVersion.revision,
        submittedById: user.id,
        submissionReason: input.submissionReason,
        submissionSnapshot: auditValues(commercialSnapshot),
        incoterm: input.incoterm,
        paymentMethod: input.paymentMethod,
        priceValidity: input.priceValidity,
        deliveryBasis: input.deliveryBasis,
        samplingRiskDetails: auditValues(samplingRiskDetails),
        sampleInvestment: new Prisma.Decimal(input.samplingRiskDetails.sampleInvestment),
        sampleInvestmentCurrency: input.samplingRiskDetails.currency,
        workingCapitalExposure: input.workingCapitalExposure.amount === null
          ? null
          : new Prisma.Decimal(input.workingCapitalExposure.amount),
        workingCapitalCurrency: input.workingCapitalExposure.currency,
        workingCapitalBasis: input.workingCapitalExposure.basis,
        approvedConditions: [],
      },
      include: approvalInclude,
    });
    await businessAudit(tx, context, "ECS_COMMERCIAL_APPROVAL_REQUESTED", "EcsCommercialApproval", approval.id, undefined, auditValues(approval), input.submissionReason);
    return approvalResponse(tx, inquiry, approval);
  });
}

export async function getVersionApproval(inquiryId: string, ecsId: string, versionId: string, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireApprovalRead(inquiry, user);
    const version = await findVersion(tx, inquiryId, ecsId, versionId);
    if (!version) throw new ApiError(404, "ECS version not found", "ECS_VERSION_NOT_FOUND");
    const records = await tx.ecsCommercialApproval.findMany({
      where: { ecsVersionId: versionId, ecsVersion: { ecsId, ecs: { inquiryId } } },
      include: approvalInclude,
      orderBy: [{ ecsRevision: "desc" }, { createdAt: "desc" }],
    });
    const latest = records[0];
    if (latest) {
      const response = await approvalResponse(tx, inquiry, latest);
      return {
        ...response,
        history: records.map((record) => ({
          id: record.id,
          ecsRevision: record.ecsRevision,
          status: record.status,
          submittedAt: record.submittedAt,
          submittedBy: record.submittedBy,
          reviewedAt: record.reviewedAt,
          reviewedBy: record.reviewedBy,
          decisionReason: record.decisionReason,
          approvedConditions: record.approvedConditions,
        })),
      };
    }
    return {
      ecsId,
      ecsVersionId: versionId,
      status: null,
      history: [],
      formalQuotationAllowed: false,
      commercialPriceFrozen: false,
    };
  });
}

export async function approvalHistory(inquiryId: string, ecsId: string, versionId: string, page: Page, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    requireApprovalRead(inquiry, user);
    const version = await findVersion(tx, inquiryId, ecsId, versionId);
    if (!version) throw new ApiError(404, "ECS version not found", "ECS_VERSION_NOT_FOUND");
    const where = { ecsVersionId: versionId, ecsVersion: { ecsId, ecs: { inquiryId } } };
    const [records, total] = await Promise.all([
      tx.ecsCommercialApproval.findMany({
        where,
        include: approvalInclude,
        orderBy: [{ ecsRevision: "desc" }, { createdAt: "desc" }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
      tx.ecsCommercialApproval.count({ where }),
    ]);
    const data = [];
    for (const record of records) data.push(await approvalResponse(tx, inquiry, record));
    return { data, meta: { ...page, total, totalPages: Math.ceil(total / page.pageSize) } };
  });
}

export async function listManagementApprovals(inquiryId: string, page: Page, status: string | undefined, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry) => {
    const user = await currentActor(tx, context);
    if (user.role !== "MANAGEMENT") throw new ApiError(403, "Management access is required", "PERMISSION_DENIED");
    const where: Prisma.EcsCommercialApprovalWhereInput = {
      ecsVersion: { ecs: { inquiryId } },
      status: status as Prisma.EnumEcsCommercialApprovalStatusFilter["equals"] | undefined,
    };
    const [records, total] = await Promise.all([
      tx.ecsCommercialApproval.findMany({
        where,
        include: {
          submittedBy: { select: { id: true, name: true, role: true } },
          ecsVersion: { select: { id: true, version: true, revision: true, status: true, ecsId: true } },
        },
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        skip: (page.page - 1) * page.pageSize,
        take: page.pageSize,
      }),
      tx.ecsCommercialApproval.count({ where }),
    ]);
    return { data: records, meta: { ...page, total, totalPages: Math.ceil(total / page.pageSize) } };
  });
}

export async function getManagementApproval(inquiryId: string, approvalId: string, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    if (user.role !== "MANAGEMENT") throw new ApiError(403, "Management access is required", "PERMISSION_DENIED");
    const approval = await tx.ecsCommercialApproval.findFirst({
      where: { id: approvalId, ecsVersion: { ecs: { inquiryId } } },
      include: approvalInclude,
    });
    if (!approval) throw new ApiError(404, "Commercial approval request not found", "ECS_APPROVAL_NOT_FOUND");
    return approvalResponse(tx, inquiry, approval);
  });
}

export async function recordDecision(inquiryId: string, approvalId: string, input: ApprovalDecision, context: WorkflowContext) {
  return withWorkflow(inquiryId, context, async (tx, inquiry, user) => {
    if (user.role !== "MANAGEMENT") throw new ApiError(403, "Management access is required", "PERMISSION_DENIED");
    const approval = await tx.ecsCommercialApproval.findFirst({
      where: { id: approvalId, ecsVersion: { ecs: { inquiryId } } },
      include: approvalInclude,
    });
    if (!approval) throw new ApiError(404, "Commercial approval request not found", "ECS_APPROVAL_NOT_FOUND");
    if (approval.status !== "PENDING") throw new ApiError(409, "This approval request already has a decision", "ECS_APPROVAL_ALREADY_DECIDED");
    requireRevision(approval.ecsVersion.revision, approval.ecsRevision);
    const readiness = await versionResponse(tx, inquiry, approval.ecsVersion);
    if (!approval.quotationVersion || approval.quotationVersion.revision !== approval.quotationRevision) {
      throw new ApiError(409, "The quotation revision under review has changed", "STALE_QUOTATION_APPROVAL");
    }
    requireReadyForApproval(approval.ecsVersion, readiness);
    verifyApprovedTerms(approval.ecsVersion, input, approval.quotationVersion);
    if (["APPROVED", "APPROVED_WITH_CONDITIONS", "MANAGEMENT_EXCEPTION"].includes(input.decision)) {
      throw new ApiError(409, "Top Management approval authority is not configured for this account", "COMMERCIAL_APPROVAL_AUTHORITY_NOT_CONFIGURED");
    }

    const isApproval = ["APPROVED", "APPROVED_WITH_CONDITIONS", "MANAGEMENT_EXCEPTION"].includes(input.decision);
    const approvedTerms = isApproval ? {
      incoterm: input.incoterm,
      paymentMethod: input.paymentMethod,
      priceValidity: input.priceValidity,
      deliveryBasis: input.deliveryBasis,
    } : undefined;
    let updated: ApprovalRecord = await tx.ecsCommercialApproval.update({
      where: { id: approval.id },
      data: {
        status: input.decision,
        reviewedById: user.id,
        reviewedAt: new Date(),
        decisionReason: input.decisionReason,
        managementNotes: input.managementNotes,
        approvedCurrency: input.approvedCurrency ?? null,
        approvedCommercialTerms: approvedTerms ? auditValues(approvedTerms) : Prisma.DbNull,
        approvedConditions: input.approvedConditions ?? [],
        exceptionScope: input.exceptionScope ?? null,
        exceptionJustification: input.exceptionJustification ?? null,
        articlePrices: input.approvedSellingPrices && input.approvedNegotiationRange ? {
          create: input.approvedSellingPrices.map((price) => {
            const article = approval.ecsVersion.articles.find((entry) => entry.id === price.articleId)!;
            const range = input.approvedNegotiationRange!.find((entry) => entry.articleId === price.articleId)!;
            return {
              ecsArticleId: price.articleId,
              proposedSellingPrice: article.proposedSellingPrice,
              approvedSellingPrice: new Prisma.Decimal(price.amount),
              minimumNegotiationPrice: new Prisma.Decimal(range.minimumPrice),
              maximumNegotiationPrice: new Prisma.Decimal(range.maximumPrice),
              currency: input.approvedCurrency!,
            };
          }),
        } : undefined,
        negotiationLimits: input.approvedNegotiationLimits ? {
          create: input.approvedNegotiationLimits.map((limit) => ({
            label: limit.limit,
            value: new Prisma.Decimal(limit.value),
            unit: limit.unit,
            scope: limit.scope,
            condition: limit.condition,
          })),
        } : undefined,
      },
      include: approvalInclude,
    });
    if (input.decision === "APPROVED" && approval.quotationVersion) {
      await tx.quotationVersion.update({
        where: { id: approval.quotationVersion.id },
        data: { status: "APPROVED_FOR_ISSUE", revision: approval.quotationVersion.revision + 1 },
      });
      updated = await tx.ecsCommercialApproval.findUniqueOrThrow({ where: { id: approval.id }, include: approvalInclude });
    }
    await businessAudit(tx, context, `ECS_COMMERCIAL_${input.decision}`, "EcsCommercialApproval", approval.id,
      auditValues({ status: approval.status, ecsVersionId: approval.ecsVersionId, ecsRevision: approval.ecsRevision }),
      auditValues(updated), input.decisionReason);
    return approvalResponse(tx, inquiry, updated);
  });
}
