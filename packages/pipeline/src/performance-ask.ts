import { ASK_SYSTEM_PROMPT, AskAnswer, askUserMessage, type askContext } from "@ai-ads/performance";
import { chatJson } from "./llm.js";

/** One LLM call: answers a question about the ad account from the delimited snapshot built by askContext. */
export async function askPerformance(question: string, context: ReturnType<typeof askContext>): Promise<AskAnswer> {
  return chatJson({ schema: AskAnswer, schemaName: "performance_answer", system: ASK_SYSTEM_PROMPT, user: askUserMessage(question, context) });
}
