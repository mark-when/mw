import { existsSync, readFileSync } from "fs";
import path from "path";
import type { ViewThemePayload } from "@markwhen/view-client";
import {
  BUILTIN_THEMES,
  getBuiltinTheme,
  DEFAULT_THEME_DEFINITION,
  parseThemeDefinition,
  resolveThemeVariant,
  toViewThemePayload,
  type ThemeDefinition,
  type ThemeVariantKey,
} from "../../antemeridiem/src/Theme/index";

export const BUILTIN_THEME_NAMES = BUILTIN_THEMES.map(({ id }) => id);

export interface ResolvedCliTheme {
  theme: ViewThemePayload;
  tagPalette?: string[];
  warnings: string[];
  sourcePath?: string;
}

function resolveThemeDefinition(
  definition: ThemeDefinition,
  preferredVariant: ThemeVariantKey,
  explicitMode: boolean
): ResolvedCliTheme {
  const resolved = resolveThemeVariant(definition, preferredVariant);
  const warnings = [...resolved.warnings];
  if (explicitMode && resolved.variant !== preferredVariant) {
    warnings.unshift(
      `Theme "${definition.id}" has no "${preferredVariant}" variant; using "${resolved.variant}".`
    );
  }
  return {
    theme: toViewThemePayload(resolved),
    ...(resolved.tagPalette ? { tagPalette: [...resolved.tagPalette] } : {}),
    warnings,
  };
}

const lookupBuiltinTheme = (name: string) => {
  const normalized = name.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return getBuiltinTheme(normalized === "highcontrast" ? "high-contrast" : normalized);
};

export interface ResolveCliThemeOptions {
  theme?: string;
  dark?: boolean;
  light?: boolean;
  cwd?: string;
}

/**
 * Resolves `--theme <builtin-name | path/to/theme.json>` and `--dark` / `--light`
 * into a validated `ViewThemePayload`, safely falling back to Default Light/Dark
 * if a custom file is missing, unreadable, or invalid.
 */
export function resolveCliTheme(
  options: ResolveCliThemeOptions = {}
): ResolvedCliTheme {
  const explicitMode = Boolean(options.dark || options.light);
  const preferredVariant: ThemeVariantKey = options.dark ? "dark" : "light";
  const requested = options.theme?.trim();

  if (!requested) {
    return resolveThemeDefinition(
      DEFAULT_THEME_DEFINITION,
      preferredVariant,
      explicitMode
    );
  }

  const builtin = lookupBuiltinTheme(requested);
  if (builtin) {
    return resolveThemeDefinition(builtin, preferredVariant, explicitMode);
  }

  const cwd = options.cwd ?? process.cwd();
  const resolvedPath = path.resolve(cwd, requested);
  if (!existsSync(resolvedPath)) {
    const fallback = resolveThemeDefinition(
      DEFAULT_THEME_DEFINITION,
      preferredVariant,
      explicitMode
    );
    fallback.warnings.unshift(
      `Theme "${requested}" is not a built-in theme (${BUILTIN_THEME_NAMES.join(
        ", "
      )}) and file "${resolvedPath}" was not found; falling back to Default ${
        preferredVariant === "dark" ? "Dark" : "Light"
      }.`
    );
    return fallback;
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(readFileSync(resolvedPath, "utf-8"));
  } catch (err) {
    const fallback = resolveThemeDefinition(
      DEFAULT_THEME_DEFINITION,
      preferredVariant,
      explicitMode
    );
    fallback.warnings.unshift(
      `Failed to read/parse theme file "${resolvedPath}" (${
        err instanceof Error ? err.message : String(err)
      }); falling back to Default ${
        preferredVariant === "dark" ? "Dark" : "Light"
      }.`
    );
    return fallback;
  }

  const parsed = parseThemeDefinition(rawJson);
  if (!parsed.ok) {
    const fallback = resolveThemeDefinition(
      DEFAULT_THEME_DEFINITION,
      preferredVariant,
      explicitMode
    );
    fallback.warnings.unshift(
      `Invalid theme file "${resolvedPath}": ${parsed.errors.join(
        " "
      )} Falling back to Default ${
        preferredVariant === "dark" ? "Dark" : "Light"
      }.`,
      ...parsed.warnings
    );
    return fallback;
  }

  const resolved = resolveThemeDefinition(
    parsed.value,
    preferredVariant,
    explicitMode
  );
  return {
    ...resolved,
    warnings: [...parsed.warnings, ...resolved.warnings],
    sourcePath: resolvedPath,
  };
}
