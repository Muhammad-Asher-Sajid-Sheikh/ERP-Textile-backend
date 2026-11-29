import { z } from "zod";
import { tool } from "@langchain/core/tools";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import { StructuredOutputParser } from "@langchain/core/output_parsers";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";

export interface StageQaValidationResult {
  success: boolean;
  description: string;
}

const qaValidationSchema = z.object({
  success: z
    .boolean()
    .describe(
      "True if stage details satisfy all QA rules/tolerances with no discrepancies; false if any discrepancy or rule violation is found."
    ),
  description: z
    .string()
    .describe(
      'Return "No Errors" if valid, or list the exact discrepancies found.'
    ),
});

const outputParser = StructuredOutputParser.fromZodSchema(qaValidationSchema);

const prompt = ChatPromptTemplate.fromMessages([
  [
    "system",
    [
      "You are a strict textile production stage and QA validator.",
      "Evaluate the stage data against the QA rules/tolerances.",
      "Only check fields present in the stage data and QA definition; do not invent unstated requirements.",
      "If there are no discrepancies, set success to true and description to \"No Errors\".",
      "If there are discrepancies, set success to false and clearly describe every discrepancy in description.",
      "{format_instructions}",
    ].join("\n"),
  ],
  [
    "human",
    [
      "Stage Info:\n{stage_payload}",
      "\nQA Rules / Tolerances:\n{qa_payload}",
    ].join("\n"),
  ],
]);

const llm = new ChatGoogleGenerativeAI({
  model: "gemini-3.6-flash",
  temperature: 0,
  apiKey: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY,
});

const chain = prompt.pipe(llm).pipe(outputParser);

export const validateStageWithQaTool = tool(
  async ({ stage, qa }: { stage: Record<string, unknown>; qa?: Record<string, unknown> }): Promise<StageQaValidationResult> => {
    const resolvedQa = qa ?? (stage.qa as Record<string, unknown>) ?? {};

    const stageSnapshot = {
      stageCode: stage.stageCode ?? null,
      stageName: stage.stageName ?? null,
      sequence: stage.sequence ?? null,
      executionMode: stage.executionMode ?? null,
      details: stage.details ?? stage,
    };

    const parsed = await chain.invoke({
      stage_payload: JSON.stringify(stageSnapshot, null, 2),
      qa_payload: JSON.stringify(resolvedQa, null, 2),
      format_instructions: outputParser.getFormatInstructions(),
    });

    return {
      success: parsed.success,
      description: parsed.description.trim() || (parsed.success ? "No Errors" : "Validation failed"),
    };
  },
  {
    name: "validate_stage_with_qa",
    description:
      "Validates stage fields/details against QA rules and tolerances using gemini-3.6-flash and returns { success, description }.",
    schema: z.object({
      stage: z.record(z.string(), z.unknown()).describe("Full stage object or stage details"),
      qa: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("QA rules/tolerances object; defaults to stage.qa if omitted"),
    }),
  }
);

// Helper if you want to call it directly in a controller/service
export const runStageQaCheck = async (
  stage: Record<string, unknown>,
  qa?: Record<string, unknown>
): Promise<StageQaValidationResult> => {
  return validateStageWithQaTool.invoke({ stage, qa });
};