import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import type { Config } from "./config.ts";
import { CODE_BLOCK_PLACEHOLDER } from "./text.ts";

export interface Correction {
  kind: "error" | "suggestion";
  original: string;
  corrected: string;
  category: string;
  explanation: string;
}

const reviewTemplate = readFileSync(new URL("./prompts/review.md", import.meta.url), "utf8").replaceAll("\r\n", "\n").trimEnd();

export function reviewPrompt(config: Pick<Config, "includeSuggestions">): string {
  return reviewTemplate
    .replace(/\{\{#if includeSuggestions\}\}\n([\s\S]*?)\n\{\{else\}\}\n([\s\S]*?)\n\{\{\/if\}\}/g,
      (_, enabled: string, disabled: string) => config.includeSuggestions ? enabled : disabled)
    .replaceAll("{{codeBlock}}", CODE_BLOCK_PLACEHOLDER);
}

export { prepareText } from "./text.ts";

/** Bound the queue even if a provider is slow to acknowledge cancellation. */
export function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason ?? new Error("Review cancelled"));
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise.then((value) => {
      signal.removeEventListener("abort", abort);
      resolve(value);
    }, (error) => {
      signal.removeEventListener("abort", abort);
      reject(error);
    });
  });
}

export function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text).join("\n");
}

export function parseReview(raw: string, source: string, includeSuggestions = false): Correction[] {
  // Accept a single JSON fence, but reject free-form chatter or ungrounded excerpts.
  const text = raw.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, "$1");
  const parsed = JSON.parse(text);
  if (!parsed || !Array.isArray(parsed.corrections)) {
    throw new Error("Reviewer returned an invalid corrections array");
  }
  const seen = new Set<string>();
  const result: Correction[] = [];
  for (const item of parsed.corrections) {
    if (!item || !["error", "suggestion"].includes(item.kind)) throw new Error("Invalid correction kind");
    for (const key of ["original", "corrected", "category", "explanation"]) {
      if (typeof item[key] !== "string" || !item[key].trim() || item[key].length > 1200) {
        throw new Error(`Invalid correction ${key}`);
      }
    }
    if (!source.includes(item.original)) throw new Error("Reviewer cited an excerpt absent from the input");
    if (item.original === item.corrected || (item.kind === "suggestion" && !includeSuggestions)) continue;
    // Do not let a correction remove or introduce a stand-in for omitted code.
    if (item.original.split(CODE_BLOCK_PLACEHOLDER).length !== item.corrected.split(CODE_BLOCK_PLACEHOLDER).length) continue;
    const key = JSON.stringify([item.original, item.corrected]);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ kind: item.kind, original: item.original, corrected: item.corrected,
      category: item.category, explanation: item.explanation });
  }
  return result;
}

export function safeLine(text: string): string {
  return stripVTControlCharacters(text).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ");
}

export function feedbackLines(corrections: Correction[]): string[] {
  return corrections.flatMap((item) => [
    `${item.kind === "suggestion" ? "Suggestion" : "Correction"}: “${safeLine(item.original)}” → “${safeLine(item.corrected)}”`,
    `  ${safeLine(item.explanation)}`,
  ]);
}
