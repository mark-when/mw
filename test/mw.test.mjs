import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parse } from "@markwhen/parser";
import { VIEW_PROTOCOL_VERSION } from "@markwhen/view-client";
import { BUILTIN_THEME_NAMES, resolveCliTheme } from "../lib/theme.js";
import { createDocumentState, injectViewBootstrap } from "../lib/bootstrap.js";
import {
  createDocumentPushEvent,
  createThemePushEvent,
  handleWatchClientMessage,
} from "../lib/watchProtocol.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");

test("standalone help points users to the desktop CLI migration guide", () => {
  const help = execFileSync(process.execPath, [path.join(pkgRoot, "lib/index.js"), "--help"], {
    encoding: "utf8",
  });
  assert.match(help, /@markwhen\/mw is deprecated/);
  assert.ok(help.includes("https://docs.markwhen.com/cli#migrating-from-npm"));
});

test("all built-in CLI payloads and tag palettes match the host", async () => {
  const { outputFiles } = await build({
    entryPoints: [path.resolve(pkgRoot, "../antemeridiem/src/Theme/index.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
  });
  const host = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
  assert.deepEqual(BUILTIN_THEME_NAMES, host.BUILTIN_THEMES.map(({ id }) => id));
  for (const definition of host.BUILTIN_THEMES) {
    for (const variant of ["light", "dark"]) {
      const expected = host.resolveThemeVariant(definition, variant);
      const actual = resolveCliTheme({ theme: definition.id, [variant]: true });
      assert.deepEqual(actual.theme, host.toViewThemePayload(expected));
      assert.deepEqual(actual.tagPalette, expected.tagPalette);
    }
  }
});

test("every CLI template embeds the v2 handshake and themed bootstrap", () => {
  for (const view of ["timeline", "calendar", "resume"]) {
    const html = readFileSync(path.join(pkgRoot, "view-templates", view + ".html"), "utf8");
    assert.ok(html.includes("mw:view:ready"), view);
    assert.ok(html.includes("__markwhen_initial_theme"), view);
  }
});

test("resolveCliTheme defaults to Default Light and supports --dark and all built-ins", () => {
  const defLight = resolveCliTheme();
  assert.equal(defLight.theme.id, "default:light");
  assert.equal(defLight.theme.isDark, false);
  assert.equal(defLight.theme.colorScheme, "light");
  assert.equal(defLight.theme.tokens["bg-primary"], "#ffffff");
  assert.equal(defLight.warnings.length, 0);

  const defDark = resolveCliTheme({ dark: true });
  assert.equal(defDark.theme.id, "default:dark");
  assert.equal(defDark.theme.isDark, true);
  assert.equal(defDark.theme.colorScheme, "dark");
  assert.equal(defDark.theme.tokens["bg-primary"], "#27272a");

  for (const name of BUILTIN_THEME_NAMES) {
    const light = resolveCliTheme({ theme: name, light: true });
    assert.equal(light.theme.id, `${name}:light`);
    assert.equal(light.theme.isDark, false);

    const dark = resolveCliTheme({ theme: name, dark: true });
    assert.equal(dark.theme.id, `${name}:dark`);
    assert.equal(dark.theme.isDark, true);
  }
});

test("resolveCliTheme validates custom theme.json, drops unsafe CSS values, and falls back safely", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mw-theme-test-"));
  try {
    const validPath = path.join(dir, "custom.theme.json");
    writeFileSync(
      validPath,
      JSON.stringify({
        schemaVersion: 1,
        id: "sunset",
        name: "Sunset",
        variants: {
          dark: {
            isDark: true,
            tokens: {
              "bg-primary": "#211a1e",
              "bg-secondary": "#171115",
              "bg-elevated": "#2f252b",
              "border-default": "#4a3c44",
              "text-primary": "#f7edf0",
              "text-muted": "#b89fa9",
              accent: "#ff6b6b",
              "bg-hover": "url(https://evil.example/x.png)",
            },
            tagPalette: ["#ff6b6b", "#4ecdc4"],
          },
        },
      })
    );

    const resolved = resolveCliTheme({ theme: validPath });
    assert.equal(resolved.theme.id, "sunset:dark");
    assert.equal(resolved.theme.isDark, true);
    assert.equal(resolved.theme.tokens["bg-primary"], "#211a1e");
    assert.equal(resolved.theme.tokens["timeline-bg"], "#211a1e");
    assert.equal(resolved.theme.tokens["accent"], "#ff6b6b");
    // Unsafe value must be rejected and default dark fallback retained
    assert.notEqual(
      resolved.theme.tokens["bg-hover"],
      "url(https://evil.example/x.png)"
    );
    assert.ok(resolved.warnings.some((w) => w.includes("bg-hover")));
    assert.deepEqual(resolved.tagPalette, ["#ff6b6b", "#4ecdc4"]);
    assert.equal(resolved.sourcePath, validPath);

    // Invalid theme file falls back cleanly to Default Dark
    const invalidPath = path.join(dir, "broken.theme.json");
    writeFileSync(invalidPath, JSON.stringify({ schemaVersion: 99, id: "" }));
    const invalidFallback = resolveCliTheme({ theme: invalidPath, dark: true });
    assert.equal(invalidFallback.theme.id, "default:dark");
    assert.equal(invalidFallback.sourcePath, undefined);
    assert.ok(invalidFallback.warnings.length > 0);

    // Missing theme file falls back cleanly to Default Light
    const missingFallback = resolveCliTheme({
      theme: path.join(dir, "does-not-exist.json"),
    });
    assert.equal(missingFallback.theme.id, "default:light");
    assert.ok(missingFallback.warnings.length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("injectViewBootstrap embeds v2 initial globals, inline :root CSS vars, and escapes script tags", () => {
  const rawText = "2025-01-01: Release </script><script>alert(1)</script> #ship";
  const parsed = parse(rawText);
  const { theme, tagPalette } = resolveCliTheme({
    theme: "catppuccin",
    dark: true,
  });
  const doc = createDocumentState(parsed, rawText, {
    key: "release.mw",
    path: "/tmp/release.mw",
    tagPalette,
  });

  const html = injectViewBootstrap(
    "<!doctype html><html><head><title>Test</title></head><body></body></html>",
    { theme, document: doc, wssUrl: "ws://localhost:3001" }
  );

  assert.match(html, /<html[^>]*data-theme="dark"/);
  assert.match(html, /<html[^>]*data-mw-theme="catppuccin:dark"/);
  assert.match(html, /<html[^>]*class="[^"]*\bdark\b/);
  assert.match(html, /<style id="mw-theme-vars">[\s\S]*:root \{[\s\S]*color-scheme: dark;[\s\S]*--mw-bg-primary: #1e1e2e;/);
  assert.match(html, /window\.__markwhen_wss_url = "ws:\/\/localhost:3001";/);
  assert.match(html, /window\.__markwhen_initial_theme = /);
  assert.match(html, /window\.__markwhen_initial_document = /);
  assert.ok(!html.includes("</script><script>alert(1)"));
  assert.ok(doc.colorMap.default.ship);
});

test("watchProtocol speaks View Protocol v2 requests, events, and push envelopes", () => {
  const sent = [];
  const ws = {
    readyState: 1,
    send: (data) => sent.push(JSON.parse(data)),
  };
  const { theme } = resolveCliTheme({ theme: "nord", dark: true });
  const parsed = parse("2025: Demo");
  const doc = createDocumentState(parsed, "2025: Demo", { key: "demo.mw" });
  const callbacks = {
    getTheme: () => theme,
    getDocument: () => doc,
  };

  let interaction = {};
  interaction = handleWatchClientMessage(
    ws,
    JSON.stringify({
      protocolVersion: VIEW_PROTOCOL_VERSION,
      kind: "event",
      type: "setHoveringPath",
      params: [0],
    }),
    callbacks,
    interaction
  );
  assert.deepEqual(interaction, { hoveringPath: [0] });

  handleWatchClientMessage(
    ws,
    JSON.stringify({
      protocolVersion: VIEW_PROTOCOL_VERSION,
      id: "req-1",
      kind: "request",
      type: "getTheme",
    }),
    callbacks,
    interaction
  );
  handleWatchClientMessage(
    ws,
    JSON.stringify({
      protocolVersion: VIEW_PROTOCOL_VERSION,
      id: "req-2",
      kind: "request",
      type: "getDocument",
    }),
    callbacks,
    interaction
  );
  handleWatchClientMessage(
    ws,
    JSON.stringify({
      protocolVersion: VIEW_PROTOCOL_VERSION,
      id: "req-3",
      kind: "request",
      type: "getInteraction",
    }),
    callbacks,
    interaction
  );
  handleWatchClientMessage(
    ws,
    JSON.stringify({
      protocolVersion: VIEW_PROTOCOL_VERSION,
      id: "req-4",
      kind: "request",
      type: "unknownRpc",
    }),
    callbacks,
    interaction
  );

  assert.equal(sent.length, 4);
  assert.equal(sent[0].kind, "response");
  assert.equal(sent[0].id, "req-1");
  assert.equal(sent[0].result.id, "nord:dark");

  assert.equal(sent[1].id, "req-2");
  assert.equal(sent[1].result.key, "demo.mw");

  assert.equal(sent[2].id, "req-3");
  assert.deepEqual(sent[2].result, { hoveringPath: [0] });

  assert.equal(sent[3].id, "req-4");
  assert.equal(sent[3].error.code, "method_not_found");

  const docPush = createDocumentPushEvent(doc);
  assert.equal(docPush.protocolVersion, 2);
  assert.equal(docPush.kind, "event");
  assert.equal(docPush.type, "document");

  const themePush = createThemePushEvent(theme);
  assert.equal(themePush.protocolVersion, 2);
  assert.equal(themePush.kind, "event");
  assert.equal(themePush.type, "theme");
});

test("CLI exports standalone themed HTML with --theme and --dark", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mw-cli-export-"));
  try {
    const outFile = path.join(dir, "out-timeline.html");
    execFileSync(
      process.execPath,
      [
        path.join(pkgRoot, "lib/index.js"),
        path.join(pkgRoot, "test/test.mw"),
        "-o",
        "timeline",
        "-d",
        outFile,
        "--theme",
        "solarized",
        "--dark",
      ],
      { cwd: pkgRoot }
    );

    const exported = readFileSync(outFile, "utf-8");
    assert.match(exported, /data-theme="dark"/);
    assert.match(exported, /data-mw-theme="solarized:dark"/);
    assert.match(exported, /--mw-bg-primary: #002b36;/);
    assert.match(exported, /window\.__markwhen_initial_theme = /);
    assert.match(exported, /window\.__markwhen_initial_document = /);
    assert.ok(!exported.includes("var __markwhen_initial_state"));
    assert.ok(!exported.includes("window.__markwhen_initial_state ="));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI exports standalone HTML with custom theme.json and falls back safely on invalid theme", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mw-cli-custom-"));
  try {
    const customThemePath = path.join(dir, "my.theme.json");
    writeFileSync(
      customThemePath,
      JSON.stringify({
        schemaVersion: 1,
        id: "amber-night",
        name: "Amber Night",
        variants: {
          dark: {
            isDark: true,
            tokens: {
              "bg-primary": "#1c1917",
              "bg-secondary": "#0c0a09",
              "bg-elevated": "#292524",
              "border-default": "#44403c",
              "text-primary": "#fafaf9",
              "text-muted": "#a8a29e",
              accent: "#f59e0b",
            },
          },
        },
      })
    );
    const outFile = path.join(dir, "custom-calendar.html");
    execFileSync(
      process.execPath,
      [
        path.join(pkgRoot, "lib/index.js"),
        path.join(pkgRoot, "test/test.mw"),
        "-o",
        "calendar",
        "-d",
        outFile,
        "--theme",
        customThemePath,
      ],
      { cwd: pkgRoot }
    );

    const exported = readFileSync(outFile, "utf-8");
    assert.match(exported, /data-theme="dark"/);
    assert.match(exported, /data-mw-theme="amber-night:dark"/);
    assert.match(exported, /--mw-bg-primary: #1c1917;/);
    assert.match(exported, /--mw-accent: #f59e0b;/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
