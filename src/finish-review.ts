import { randomUUID } from "node:crypto";
import type { Config } from "./config.ts";
import { appendRecord, type FeedbackRecord } from "./log.ts";
import { feedbackLines, parseReview } from "./review.ts";

export interface ReviewResponse {
  raw: string;
  responseModel?: string;
  usage: unknown;
}

export function finishReview(
  host: NonNullable<FeedbackRecord["host"]>,
  request: Pick<FeedbackRecord, "sessionId" | "sessionPath" | "userMessageId" | "characters" | "rawCharacters">,
  config: Config, text: string, response: ReviewResponse, started: number,
  append = appendRecord,
) {
  const raw = response.raw;
  const corrections = parseReview(raw, text, config.includeSuggestions);
  const record: FeedbackRecord = {
    version: 1, id: randomUUID(), timestamp: new Date().toISOString(), host,
    sessionId: request.sessionId, sessionPath: request.sessionPath, userMessageId: request.userMessageId,
    ...(request.characters !== undefined ? { characters: request.characters, rawCharacters: request.rawCharacters } : {}),
    provider: config.provider, model: config.model, ...(response.responseModel ? { responseModel: response.responseModel } : {}),
    corrections, reviewerMessages: [{ role: "assistant", content: raw }], usage: response.usage,
    durationMs: Date.now() - started,
  };
  const lines = feedbackLines(corrections);
  try {
    append(config.logPath, record);
  } catch {
    // Never lose valid corrections just because the local log could not be written.
    return { lines, warning: "Could not write the private feedback log" };
  }
  return { lines };
}
