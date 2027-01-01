import {
  COLORS,
  HUMAN_COLORS,
  RangeType,
  hexToRgb,
  type ParseResult,
} from "@markwhen/parser";
import type { ColorMap } from "@markwhen/view-client";

const resolvePaletteColors = (tagPalette?: readonly string[]): string[] => {
  if (!tagPalette || tagPalette.length === 0) {
    return COLORS;
  }
  const normalized = tagPalette
    .map((entry) => {
      const trimmed = entry.trim();
      if (trimmed.startsWith("#")) {
        return hexToRgb(trimmed) ?? trimmed;
      }
      return trimmed;
    })
    .filter(Boolean);
  return normalized.length > 0 ? normalized : COLORS;
};

export function buildColorMap(
  timeline: ParseResult,
  tagPalette?: readonly string[]
): ColorMap {
  const palette = resolvePaletteColors(tagPalette);
  let colorIndex = 0;
  const map: Record<string, string> = {};

  for (const r of timeline?.ranges ?? []) {
    if (r.type !== RangeType.Tag) {
      continue;
    }
    const tag = r.content?.tag;
    if (!tag) {
      continue;
    }
    if (map[tag]) {
      r.content.color = map[tag];
      continue;
    }

    const headerDefinition = timeline.header?.[")" + tag];
    const tagColorDefinition: string | undefined =
      typeof headerDefinition === "string"
        ? headerDefinition
        : headerDefinition &&
            typeof headerDefinition === "object" &&
            typeof headerDefinition.color === "string"
          ? headerDefinition.color
          : undefined;

    if (tagColorDefinition) {
      const humanColorIndex = HUMAN_COLORS.indexOf(tagColorDefinition);
      if (humanColorIndex === -1) {
        const rgb = hexToRgb(tagColorDefinition.replace(")", ""));
        r.content.color = rgb ?? palette[colorIndex++ % palette.length];
      } else {
        r.content.color = COLORS[humanColorIndex];
      }
    } else {
      r.content.color = palette[colorIndex++ % palette.length];
    }
    map[tag] = r.content.color;
  }

  return { default: map };
}
