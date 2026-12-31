/** The problems, then the commands that repair them, as one message of the logger. */
export function withRepair(problems: readonly string[], commands: readonly string[]): string {
  const repair = commands.length > 0 ? ["To repair, run:"] : [];
  return [...problems, ...repair, ...commands.map((each) => `  ${each}`)].join("\n    ");
}
