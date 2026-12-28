import { basename } from "node:path";

export type TemplateKind = "code" | "text";

export interface GeneratedTemplate {
  kind: TemplateKind;
  content: string;
}

function withTrailingNewline(content: string): string {
  return content.endsWith("\n") ? content : `${content}\n`;
}

/**
 * Use code templates for source files: they are formatted before they are written.
 */
export function codeTemplate(content: string): GeneratedTemplate {
  return { kind: "code", content };
}

/**
 * Use text templates for YAML, JSON, markdown, and other plain-text artifacts.
 */
export function textTemplate(content: string): GeneratedTemplate {
  return { kind: "text", content };
}

/**
 * Finalizes a generated template for writing to disk.
 */
export function finalizeTemplate(template: GeneratedTemplate): string {
  return withTrailingNewline(template.content);
}

/** The code of a file does not parse with the name that the user gave. */
export class InvalidCodeError extends Error {}

/**
 * The text of the file at `filePath`: a code template as `oxfmt` writes it in a package with no
 * config. No template can be right by itself: quotes and line breaks depend on the package name.
 */
export async function formatTemplate(
  filePath: string,
  template: GeneratedTemplate,
): Promise<string> {
  const content = finalizeTemplate(template);
  if (template.kind === "text") return content;
  const { format } = await import("oxfmt");
  const { code, errors } = await format(filePath, content);
  if (errors.length > 0) {
    // A template is right for a usual name: `2d-tools` and `class` give no valid identifier.
    const reasons = errors.map((error) => error.message).join("; ");
    throw new InvalidCodeError(
      `the code for this name is not valid, in ${basename(filePath)}: ${reasons}`,
    );
  }
  return code;
}
