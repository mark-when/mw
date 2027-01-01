import type { ParseResult } from "@markwhen/parser";
import {
  renderThemeCssVariables,
  type DocumentState,
  type ViewThemePayload,
} from "@markwhen/view-client";
import { parse as parseHtml } from "node-html-parser";
import { buildColorMap } from "./colorMap.js";

export function createDocumentState(
  parsed: ParseResult,
  rawText: string,
  options: { key: string; path?: string; tagPalette?: readonly string[] }
): DocumentState {
  // Parser caches are process-local and are not part of the view snapshot.
  const { cache: _cache, ...snapshot } = parsed;
  return {
    key: options.key,
    ...(options.path ? { path: options.path } : {}),
    rawText,
    parsed: snapshot,
    transformed: parsed.events,
    colorMap: buildColorMap(parsed, options.tagPalette),
  };
}

export function safeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export interface InjectViewBootstrapOptions {
  theme: ViewThemePayload;
  document: DocumentState;
  wssUrl?: string;
}

/**
 * Injects inline `:root` `--mw-*` CSS variables, root theme attributes/class,
 * and `window.__markwhen_initial_theme` / `window.__markwhen_initial_document`
 * (plus `window.__markwhen_wss_url` when serving) into a view HTML template.
 */
export function injectViewBootstrap(
  domString: string,
  options: InjectViewBootstrapOptions
): string {
  const html = parseHtml(domString);
  const rootEl = html.querySelector("html");
  if (rootEl) {
    rootEl.setAttribute("data-theme", options.theme.isDark ? "dark" : "light");
    rootEl.setAttribute("data-mw-theme", options.theme.id);
    if (options.theme.isDark) {
      rootEl.classList.add("dark");
    } else {
      rootEl.classList.remove("dark");
    }
  }

  const cssVarsBlock = renderThemeCssVariables(options.theme, ":root");
  const scriptLines: string[] = [];
  if (options.wssUrl) {
    scriptLines.push(
      `window.__markwhen_wss_url = ${safeJsonForInlineScript(options.wssUrl)};`
    );
  }
  scriptLines.push(
    `window.__markwhen_initial_theme = ${safeJsonForInlineScript(options.theme)};`
  );
  scriptLines.push(
    `window.__markwhen_initial_document = ${safeJsonForInlineScript(
      options.document
    )};`
  );

  const injected = `<style id="mw-theme-vars">\n${cssVarsBlock}\n</style><script>${scriptLines.join(
    "\n"
  )}</script>`;

  const head = html.getElementsByTagName("head")[0];
  if (head) {
    head.innerHTML = injected + head.innerHTML;
  } else {
    return injected + html.toString();
  }
  return html.toString();
}
