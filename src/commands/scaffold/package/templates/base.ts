import { genExport, genImport, genObjectFromRaw, genTypeImport } from "knitwork";
import type { PackageType } from "../options.js";
import { codeTemplate, textTemplate, type GeneratedTemplate } from "./render.js";
import { moduleBindingName, moduleImportPath } from "../../../../utils/module-value.js";

// ─── Name helpers ─────────────────────────────────────────────────────────────

/** "my-plugin" → "MyPlugin" */
export function toPascalCase(name: string): string {
  return name
    .split(/[-_\s]+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

/** "my-plugin" → "myPlugin" */
export function toCamelCase(name: string): string {
  const pascal = toPascalCase(name);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

/**
 * Returns the full npm package name.
 *
 * @param name  - The package name in kebab-case (e.g. `"gwen-my-plugin"` or `"my-plugin"`)
 * @param scope - Optional npm scope without `@` (e.g. `"monorg"`)
 * @returns `@scope/name` if scope is provided and non-empty, otherwise `name`
 *
 * @example
 * toPackageName("gwen-my-plugin", "monorg") // "@monorg/gwen-my-plugin"
 * toPackageName("gwen-my-plugin")           // "gwen-my-plugin"
 * toPackageName("my-plugin", "monorg")      // "@monorg/my-plugin"
 * toPackageName("my-plugin")                // "my-plugin"
 */
export function toPackageName(name: string, scope?: string): string {
  return scope ? `@${scope}/${name}` : name;
}

// ─── Templates ────────────────────────────────────────────────────────────────

const knitworkOptions = { singleQuotes: true } as const;

/** Exact versions of the framework packages a scaffolded package builds and tests against. */
export const FRAMEWORK_DEV_PINS = {
  "@gwenjs/core": "1.0.0-alpha.0",
  "@gwenjs/kit": "1.0.0-alpha.0",
  "@gwenjs/plugin-conformance": "1.0.0-alpha.0",
  "@gwenjs/renderer-core": "1.0.0-alpha.0",
  "@gwenjs/schema": "1.0.0-alpha.0",
  "@gwenjs/vite": "1.0.0-alpha.0",
} as const;

/** The range of the CLI itself, which formats the files: another version can want another format. */
export const OXFMT_RANGE = "^0.80.0";

/** Peer range of `@gwenjs/schema`: it is versioned with core. */
export const SCHEMA_PEER_RANGE = "^1.0.0-alpha.0";

function statement(line: string): string {
  return line.replace(/;$/, "");
}

function interfaceWithComment(name: string, comment: string): string {
  return `export interface ${name} {\n  ${comment}\n}`;
}

export function packageJsonTemplate(
  name: string,
  gwenVersion: string,
  scope?: string,
): GeneratedTemplate {
  return textTemplate(
    JSON.stringify(
      {
        name: toPackageName(name, scope),
        version: "0.1.0",
        description: `${toPascalCase(name)} plugin for GWEN`,
        repository: {
          type: "git",
          url: "https://github.com/your-project",
        },
        type: "module",
        sideEffects: false,
        files: ["dist"],
        exports: {
          ".": {
            types: "./dist/index.d.ts",
            import: "./dist/index.js",
          },
          "./module": {
            types: "./dist/module.d.ts",
            import: "./dist/module.js",
          },
        },
        main: "./dist/index.js",
        types: "./dist/index.d.ts",
        scripts: {
          dev: "vite build --watch",
          build: "vite build",
          test: "vitest run",
          typecheck: "tsc --noEmit",
          lint: "oxlint src/",
          format: "oxfmt src/",
          "format:check": "oxfmt --check src/",
        },
        license: "MIT",
        peerDependencies: {
          "@gwenjs/core": gwenVersion,
          "@gwenjs/kit": gwenVersion,
          "@gwenjs/schema": SCHEMA_PEER_RANGE,
        },
        gwen: { type: "plugin", provides: [name] },
        devDependencies: {
          "@gwenjs/core": FRAMEWORK_DEV_PINS["@gwenjs/core"],
          "@gwenjs/kit": FRAMEWORK_DEV_PINS["@gwenjs/kit"],
          "@gwenjs/plugin-conformance": FRAMEWORK_DEV_PINS["@gwenjs/plugin-conformance"],
          "@gwenjs/schema": FRAMEWORK_DEV_PINS["@gwenjs/schema"],
          typescript: "^6.0.0",
          vite: "^8.0.0",
          "vite-plugin-dts": "^4.0.0",
          vitest: "^4.0.0",
          oxlint: "latest",
          oxfmt: OXFMT_RANGE,
        },
      },
      null,
      2,
    ),
  );
}

export function tsconfigTemplate(): GeneratedTemplate {
  return textTemplate(
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "bundler",
          strict: true,
          declaration: true,
          declarationMap: true,
          sourceMap: true,
          outDir: "./dist",
          rootDir: "./src",
          skipLibCheck: true,
        },
        include: ["src/**/*"],
        exclude: ["node_modules", "dist", "tests"],
      },
      null,
      2,
    ),
  );
}

/**
 * Generates a TypeScript configuration file for type-checking including tests.
 *
 * @returns The content of `tsconfig.test.json`.
 */
export function tsconfigTestTemplate(): GeneratedTemplate {
  return textTemplate(
    JSON.stringify(
      {
        extends: "./tsconfig.json",
        compilerOptions: {
          rootDir: ".",
          noEmit: true,
          declaration: false,
          declarationMap: false,
        },
        include: ["src/**/*", "tests/**/*"],
      },
      null,
      2,
    ),
  );
}

export function viteConfigTemplate(): GeneratedTemplate {
  return codeTemplate(
    [
      statement(genImport("node:path", ["resolve", "dirname"], knitworkOptions)),
      statement(genImport("node:url", ["fileURLToPath"], knitworkOptions)),
      statement(genImport("vite", ["defineConfig"], knitworkOptions)),
      statement(genImport("vite-plugin-dts", "dts", knitworkOptions)),
      "",
      "const __dirname = dirname(fileURLToPath(import.meta.url))",
      "",
      "export default defineConfig({",
      "  plugins: [",
      "    dts({",
      "      include: ['src'],",
      "      outDir: 'dist',",
      "      rollupTypes: false,",
      "    }),",
      "  ],",
      "  build: {",
      "    lib: {",
      "      entry: {",
      "        index: resolve(__dirname, 'src/index.ts'),",
      "        module: resolve(__dirname, 'src/module.ts'),",
      "      },",
      "      formats: ['es'],",
      "    },",
      "    rollupOptions: {",
      "      external: [",
      "        '@gwenjs/core',",
      "        '@gwenjs/kit',",
      "        /^@gwenjs\\/.*/,",
      "      ],",
      "    },",
      "  },",
      "})",
    ].join("\n"),
  );
}

/**
 * Generates the vitest configuration file.
 *
 * A renderer needs a DOM, and Vite to load `@gwenjs/renderer-core`: its built files import the
 * engine as `#gwen/<entry>`, an id that Node refuses and that `engineEntryAliases` resolves.
 *
 * @param type - The package type: `"standard"` or `"renderer"`.
 * @returns The content of `vitest.config.ts`.
 */
export function vitestConfigTemplate(type: PackageType = "standard"): GeneratedTemplate {
  const renderer = type === "renderer";
  return codeTemplate(
    [
      statement(genImport("vitest/config", ["defineConfig"], knitworkOptions)),
      ...(renderer
        ? [statement(genImport("@gwenjs/vite", ["engineEntryAliases"], knitworkOptions))]
        : []),
      "",
      "export default defineConfig({",
      ...(renderer ? ["  resolve: { alias: engineEntryAliases() },"] : []),
      "  test: {",
      `    environment: '${renderer ? "happy-dom" : "node"}',`,
      "    include: ['tests/**/*.test.ts'],",
      ...(renderer
        ? [
            "    // Vite loads them, not Node: the aliases apply, and the tests share one copy of each package.",
            "    server: { deps: { inline: ['@gwenjs/renderer-core', '@gwenjs/plugin-conformance'] } },",
          ]
        : []),
      "    typecheck: {",
      "      tsconfig: './tsconfig.test.json',",
      "    },",
      "  },",
      "})",
    ].join("\n"),
  );
}

/**
 * Generates a basic test file scaffold for the package.
 *
 * @param name - The package name in kebab-case.
 * @param scope - Optional npm scope without `@`
 * @returns The content of `tests/<name>.test.ts`.
 */
export function testFileTemplate(name: string, scope?: string): GeneratedTemplate {
  const pkg = toPackageName(name, scope);
  return codeTemplate(
    [
      statement(genImport("vitest", ["describe", "it", "expect"], knitworkOptions)),
      "",
      `describe('${name}', () => {`,
      "  it('is importable', async () => {",
      `    // TODO: import from '${pkg}' and test your plugin`,
      "    expect(true).toBe(true)",
      "  })",
      "})",
    ].join("\n"),
  );
}

export function typesTemplate(name: string, scope?: string): GeneratedTemplate {
  const Pascal = toPascalCase(name);
  const pkg = toPackageName(name, scope);
  return codeTemplate(
    [
      "/**",
      ` * Public types for ${pkg}.`,
      " */",
      "",
      interfaceWithComment(`${Pascal}Config`, "// Add your plugin configuration options here"),
      "",
      interfaceWithComment(`${Pascal}Service`, "// Add your service methods here"),
    ].join("\n"),
  );
}

export function augmentTemplate(name: string, scope?: string): GeneratedTemplate {
  const Pascal = toPascalCase(name);
  const pkg = toPackageName(name, scope);
  return codeTemplate(
    [
      "/**",
      ` * Declaration merging — types engine.inject('${name}') as ${Pascal}Service.`,
      ` * Activated as a side-effect when importing from '${pkg}'.`,
      " */",
      "",
      statement(genTypeImport("./types.js", [`${Pascal}Service`], knitworkOptions)),
      "",
      "declare module '@gwenjs/schema' {",
      "  interface GwenProvides {",
      `    '${name}': ${Pascal}Service`,
      "  }",
      "}",
    ].join("\n"),
  );
}

export function pluginTemplate(name: string, scope?: string): GeneratedTemplate {
  const Pascal = toPascalCase(name);
  const pkg = toPackageName(name, scope);
  return codeTemplate(
    [
      statement(genImport("@gwenjs/kit/plugin", ["definePlugin"], knitworkOptions)),
      statement(genImport("./augment.js", undefined, knitworkOptions)),
      statement(genTypeImport("./types.js", [`${Pascal}Service`], knitworkOptions)),
      "",
      `export const ${Pascal}Plugin = definePlugin(`,
      `  { provides: ['${name}'], options: { defaults: {} } },`,
      "  () => {",
      `    let service: ${Pascal}Service | null = null`,
      "",
      "    return {",
      `      name: '${pkg}',`,
      "",
      "      setup(engine) {",
      "        // TODO: implement your service",
      `        service = {} as ${Pascal}Service`,
      `        engine.provide('${name}', service)`,
      "      },",
      "",
      "      teardown() {",
      "        service = null",
      "      },",
      "    }",
      "  },",
      ")",
    ].join("\n"),
  );
}

export function composablesTemplate(name: string, scope?: string): GeneratedTemplate {
  const Pascal = toPascalCase(name);
  const camel = toCamelCase(name);
  const pkg = toPackageName(name, scope);
  return codeTemplate(
    [
      statement(
        genImport("@gwenjs/core", ["useEngine", "GwenPluginNotFoundError"], knitworkOptions),
      ),
      statement(genTypeImport("./types.js", [`${Pascal}Service`], knitworkOptions)),
      statement(genImport("./augment.js", undefined, knitworkOptions)),
      "",
      "/**",
      ` * Returns the ${Pascal} service registered by ${Pascal}Plugin.`,
      " *",
      ` * @throws {GwenPluginNotFoundError} If ${Pascal}Plugin is not registered.`,
      " */",
      `export function use${Pascal}(): ${Pascal}Service {`,
      `  const engine = useEngine('use${Pascal}')`,
      `  const ${camel} = engine.tryInject('${name}')`,
      `  if (${camel}) return ${camel}`,
      "  throw new GwenPluginNotFoundError({",
      `    pluginName: '${pkg}',`,
      `    hint: "Add '${pkg}' to modules in gwen.config.ts",`,
      "  })",
      "}",
    ].join("\n"),
  );
}

export function moduleTemplate(name: string, scope?: string): GeneratedTemplate {
  const Pascal = toPascalCase(name);
  const pkg = toPackageName(name, scope);
  const binding = moduleBindingName(pkg);
  const autoImport = genObjectFromRaw(
    { name: `'use${Pascal}'`, from: `'${pkg}'` },
    "      ",
    knitworkOptions,
  );
  return codeTemplate(
    [
      "/**",
      ` * Build-time module for ${pkg}.`,
      " *",
      " * Add to gwen.config.ts:",
      ` *   import ${binding} from '${moduleImportPath(pkg)}'`,
      ` *   modules: [${binding}()]`,
      " *",
      " * IMPORTANT: This file must never import from './index.js'.",
      " * It declares where the plugin lives; it never imports the plugin.",
      " */",
      "",
      statement(genImport("@gwenjs/kit/module", ["defineGwenModule"], knitworkOptions)),
      statement(genTypeImport("./types.js", [`${Pascal}Config`], knitworkOptions)),
      "",
      `export type { ${Pascal}Config } from './types.js'`,
      "",
      `export default defineGwenModule<${Pascal}Config>({`,
      `  meta: { name: '${pkg}' },`,
      "  defaults: {},",
      "  setup(options, kit) {",
      "    kit.addPlugin({",
      `      src: '${pkg}',`,
      `      export: '${Pascal}Plugin',`,
      `      name: '${pkg}',`,
      `      provides: ['${name}'],`,
      "      options,",
      "    })",
      "",
      "    kit.addAutoImports([",
      `      ${autoImport},`,
      "    ])",
      "  },",
      "})",
    ].join("\n"),
  );
}

export function indexTemplate(name: string): GeneratedTemplate {
  const Pascal = toPascalCase(name);
  return codeTemplate(
    [
      `// Side-effect: activates typed engine.inject('${name}') in manual mode`,
      statement(genImport("./augment.js", undefined, knitworkOptions)),
      "",
      "// Plugin factory — for manual registration in plugins: []",
      statement(genExport("./plugin.js", [`${Pascal}Plugin`], knitworkOptions)),
      "",
      `// Composables — use${Pascal}() for runtime access`,
      statement(genExport("./composables.js", [`use${Pascal}`], knitworkOptions)),
      "",
      "// Public types",
      `export type { ${Pascal}Config, ${Pascal}Service } from './types.js'`,
      "",
      "// The build-time module is exported via the './module' package export.",
      "// Do NOT re-export it here — that would create a circular dependency.",
    ].join("\n"),
  );
}

export function gitignoreTemplate(): GeneratedTemplate {
  return textTemplate(
    `node_modules/
dist/
*.local
.DS_Store`,
  );
}

// ─── Conformance files ────────────────────────────────────────────────────────

/** The options type of the module: `src/index.ts` and `src/module.ts` export it. */
function optionsTypeName(name: string, type: PackageType): string {
  return `${toPascalCase(name)}${type === "renderer" ? "Options" : "Config"}`;
}

/** Names `src/index.ts` exports, split into runtime values and types, in sorted order. */
function exportedNames(name: string, type: PackageType): { values: string[]; types: string[] } {
  const Pascal = toPascalCase(name);
  return {
    values: [`${Pascal}Plugin`, `use${Pascal}`].sort(),
    types: [optionsTypeName(name, type), `${Pascal}Service`].sort(),
  };
}

/**
 * Generates `tests/plugin.conformance.test.ts`: the runtime rows of `@gwenjs/plugin-conformance`.
 * They load the built package, so `pnpm build` runs before `pnpm test`.
 *
 * @param name - The package name in kebab-case.
 * @param scope - Optional npm scope without `@`
 * @param type - A renderer is installed on the render host, as the engine installs it.
 */
export function pluginConformanceTestTemplate(
  name: string,
  scope?: string,
  type: PackageType = "standard",
): GeneratedTemplate {
  const Pascal = toPascalCase(name);
  const pkg = toPackageName(name, scope);
  const isRenderer = type === "renderer";
  return codeTemplate(
    [
      "/**",
      ` * Runtime conformance of ${pkg}: the same rows as \`gwen-conformance check --profile plugin\`.`,
      " * Run `pnpm build` first — the rows load the built package.",
      " */",
      "",
      statement(
        genImport(
          "@gwenjs/plugin-conformance/vitest",
          ["describePluginConformance"],
          knitworkOptions,
        ),
      ),
      ...(isRenderer
        ? [statement(genImport("@gwenjs/renderer-core", ["RenderHostPlugin"], knitworkOptions))]
        : []),
      "",
      "describePluginConformance({",
      `  packageName: '${pkg}',`,
      `  factories: [{ export: '${Pascal}Plugin' }],`,
      ...(isRenderer
        ? [
            "  // The render host provides layerManager, as the engine installs it before a renderer.",
            "  frameworkProviders: [() => RenderHostPlugin()],",
          ]
        : []),
      "})",
    ].join("\n"),
  );
}

/**
 * Generates `public-api.snap.json`: the names the package exports, per subpath of `exports`.
 *
 * @param name - The package name in kebab-case.
 * @param type - The package type.
 */
export function publicApiSnapshotTemplate(
  name: string,
  type: PackageType = "standard",
): GeneratedTemplate {
  return textTemplate(
    JSON.stringify(
      {
        ".": exportedNames(name, type),
        "./module": { values: ["default"], types: [optionsTypeName(name, type)] },
      },
      null,
      2,
    ),
  );
}

/**
 * Generates `README.md`. The conformance check requires it to mention every exported name.
 *
 * @param name - The package name in kebab-case.
 * @param scope - Optional npm scope without `@`
 * @param type - The package type.
 */
export function readmeTemplate(
  name: string,
  scope?: string,
  type: PackageType = "standard",
): GeneratedTemplate {
  const Pascal = toPascalCase(name);
  const pkg = toPackageName(name, scope);
  const { values, types } = exportedNames(name, type);
  const binding = moduleBindingName(pkg);
  const call =
    type === "renderer" ? `${binding}({ layers: { main: { order: 0 } } })` : `${binding}()`;
  return textTemplate(
    [
      `# ${pkg}`,
      "",
      `${Pascal} ${type === "renderer" ? "renderer" : "plugin"} for GWEN.`,
      "",
      "## Install",
      "",
      "```sh",
      `pnpm add ${pkg}`,
      "```",
      "",
      "## Usage",
      "",
      "Import the module in `gwen.config.ts` and call it in `modules`. Its options are the argument of the call:",
      "",
      "```ts",
      "import { defineConfig } from '@gwenjs/app'",
      `import ${binding} from '${moduleImportPath(pkg)}'`,
      "",
      "export default defineConfig({",
      `  modules: [${call}],`,
      "})",
      "```",
      "",
      "## API",
      "",
      `- Values: ${values.map((value) => `\`${value}\``).join(", ")}`,
      `- Types: ${types.map((value) => `\`${value}\``).join(", ")}`,
      "",
      "## License",
      "",
      "MIT",
    ].join("\n"),
  );
}

/**
 * Generates the MIT `LICENSE` file.
 *
 * @param name - The package name, used as the holder of the copyright.
 * @param scope - Optional npm scope without `@`
 */
export function licenseTemplate(name: string, scope?: string): GeneratedTemplate {
  const holder = toPackageName(name, scope);
  return textTemplate(
    `MIT License

Copyright (c) ${new Date().getFullYear()} ${holder} contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`,
  );
}
