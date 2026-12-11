/** Cheap exclusions before sending anything to a provider; not a secret scrubber.
 * Keep the Node-free plotting equivalent in scripts/review_character_counts.py in sync.
 */
export const CODE_BLOCK_PLACEHOLDER = "[code block]";

export function prepareText(text: string, maxChars: number): string | undefined {
  if (!text.trim() || text.length > maxChars || /^[!/]/.test(text.trim())) return;
  const prose = text
    .replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1[^\n]*(?:\n|$)/gm, `${CODE_BLOCK_PLACEHOLDER}\n`)
    .replace(/^\s*>.*$/gm, "")
    .trim();
  // Inline code and URLs supply grammatical context (e.g. "push to `dev`").
  // Keep them and adjacent punctuation verbatim in the review input; ignore them
  // only when deciding whether there is any prose to review.
  const withoutBlocks = prose.replaceAll(CODE_BLOCK_PLACEHOLDER, "").trim();
  const outsideContext = withoutBlocks
    .replace(/(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  if (!/[a-zA-Z]{2}/.test(outsideContext)) return;
  if (/^(?:yes|no|ok(?:ay)?|thanks|thank you|sure|got it|hold on)[.!\s]*$/i.test(withoutBlocks)) return;
  return prose;
}
