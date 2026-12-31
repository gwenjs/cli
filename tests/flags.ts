/** The arguments of a command, as a person types them: `{ preset: "kit" }` is `--preset kit`. */
export const flags = (values: Record<string, string | undefined>): string[] =>
  Object.entries(values).flatMap(([name, value]) =>
    value === undefined ? [] : [`--${name}`, value],
  );
