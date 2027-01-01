#!/usr/bin/env node

import yargs from "yargs";
import { hideBin } from "yargs/helpers";
import { parse, type ParseResult } from "@markwhen/parser";
import type {
  DocumentState,
  InteractionState,
  ViewThemePayload,
} from "@markwhen/view-client";
import { readFileSync, writeFileSync, watch, type FSWatcher } from "fs";
import { fileURLToPath } from "url";
import path from "path";
import express from "express";
import { WebSocketServer } from "ws";
import ICAL from "ical.js";
import { DateTime } from "luxon";
import { dateRangeToString } from "./dateTimeUtilities.js";
import { BUILTIN_THEME_NAMES, resolveCliTheme } from "./theme.js";
import { createDocumentState, injectViewBootstrap } from "./bootstrap.js";
import {
  createDocumentPushEvent,
  createThemePushEvent,
  handleWatchClientMessage,
} from "./watchProtocol.js";

const er = (m: string) => {
  process.stderr.write(m.endsWith("\n") ? m : `${m}\n`);
  process.exit(1);
};

type ViewType = "timeline" | "calendar" | "resume" | "json";

const deprecationNotice =
  "@markwhen/mw is deprecated. Use the mw CLI included with Ante Meridiem or Meridiem Desktop. See https://docs.markwhen.com/cli#migrating-from-npm";

const argv = yargs(hideBin(process.argv))
  .epilog(deprecationNotice)
  .usage("$0 <inputFile> [-o <outputType>] [-d <destination>] [--theme <name|path>] [--dark|--light]")
  .option("outputType", {
    alias: "o",
    choices: ["json", "timeline", "calendar", "resume"],
    desc: 'Output type. Defaults to simply parsing the document and returning json. Specify a view like "timeline" to produce an html document.',
  })
  .option("destination", {
    alias: "d",
    string: true,
    description:
      'Output destination, e.g., "timeline.html". If "output" is not specified, will infer the output from the filename. For example, "MyTimeline.json" will produce json, "product_calendar.html" will produce the calendar view, "personal_timeline.html" will produce the timeline view, etc.',
  })
  .option("theme", {
    alias: "t",
    string: true,
    description: `Built-in theme (${BUILTIN_THEME_NAMES.join(
      ", "
    )}) or path to a custom theme.json file`,
  })
  .option("dark", {
    boolean: true,
    description: "Render exported or served views using the dark theme variant",
  })
  .option("light", {
    boolean: true,
    description: "Render exported or served views using the light theme variant",
  })
  .option("port", {
    alias: "p",
    number: true,
    description: "If serving, port to serve from",
    default: 3000,
  })
  .option("socketPort", {
    alias: "s",
    number: true,
    desc: "If serving, port to serve socket from",
    default: 3001,
  })
  .demandCommand(1, "Provide an input markwhen file").argv;

function getParseFromFile(inputFileName: string) {
  const content = readFileSync(inputFileName, "utf-8");
  const parsed = parse(content);
  return { parsed, rawText: content };
}

function templateHtml(viewType: Exclude<ViewType, "json">) {
  const currentPath = path.dirname(fileURLToPath(import.meta.url));
  return readFileSync(
    path.resolve(currentPath, `../view-templates/${viewType}.html`),
    "utf-8"
  );
}

function buildDocState(
  inputFileName: string,
  parsed: ParseResult,
  rawText: string,
  tagPalette?: readonly string[]
): DocumentState {
  return createDocumentState(parsed, rawText, {
    key: path.basename(inputFileName),
    path: inputFileName,
    tagPalette,
  });
}

function getInitialHtml(
  inputFileName: string,
  parsed: ParseResult,
  rawText: string,
  viewType: ViewType,
  theme: ViewThemePayload,
  tagPalette?: readonly string[],
  wssUrl?: string
) {
  if (viewType === "json") {
    return JSON.stringify(parsed);
  }

  const docState = buildDocState(inputFileName, parsed, rawText, tagPalette);
  return injectViewBootstrap(templateHtml(viewType), {
    theme,
    document: docState,
    wssUrl,
  });
}

async function main() {
  const args = await argv;
  if (process.stderr.isTTY) process.stderr.write(deprecationNotice + "\n");
  if (args.dark && args.light) {
    er("Cannot specify both --dark and --light.");
  }

  let inputFileName = "" + args._[0];
  let serving = false;
  if (inputFileName === "serve") {
    serving = true;
    inputFileName = "" + args._[1];
    if (!inputFileName) {
      er("Provide an input markwhen file");
    }
  }

  if (
    [".ical", ".ics", ".ifb", ".icalendar"].some((ext) =>
      inputFileName.endsWith(ext)
    )
  ) {
    const content = readFileSync(inputFileName, "utf-8");
    let markwhenText = "";
    const icalParse = ICAL.parse(content);
    const component = new ICAL.Component(icalParse);
    const vevents = component.getAllSubcomponents("vevent");
    for (const vevent of vevents) {
      const event = new ICAL.Event(vevent);

      const timezone =
        component
          .getFirstSubcomponent("vtimezone")
          ?.getFirstPropertyValue<string>("tzid") || "";

      const fromDateTime = timezone
        ? DateTime.fromISO(event.startDate.toString(), { zone: timezone })
        : DateTime.fromMillis(event.startDate.toUnixTime() * 1000);

      const toDateTime = timezone
        ? DateTime.fromISO(event.startDate.toString(), { zone: timezone })
        : DateTime.fromMillis(event.endDate.toUnixTime() * 1000);

      markwhenText += `${dateRangeToString(
        {
          fromDateTime,
          toDateTime,
        },
        "day",
        undefined
      )}: ${event.summary}\n`;
      if (event.description) {
        const adjustedDescription = event.description
          .split("\n")
          .filter((line) => !line.startsWith("-::~:~"))
          .join("\n");
        markwhenText += `${adjustedDescription}\n`;
      }
    }
    const fileName =
      inputFileName.substring(0, inputFileName.lastIndexOf(".")) + ".mw";
    writeFileSync(fileName, markwhenText);
    return;
  }

  const resolveCurrentTheme = () => {
    const resolved = resolveCliTheme({
      theme: args.theme,
      dark: args.dark,
      light: args.light,
    });
    for (const warning of resolved.warnings) {
      process.stderr.write(`[mw theme] ${warning}\n`);
    }
    return resolved;
  };

  let resolvedTheme = resolveCurrentTheme();
  const { parsed, rawText } = getParseFromFile(inputFileName);

  const destinationArgsIndex = serving ? 2 : 1;
  if (args.destination && args._[destinationArgsIndex]) {
    er(
      `Ambiguous output - ${args.destination} & ${args._[destinationArgsIndex]}`
    );
    return;
  }

  let destination: string | undefined;
  if (args.destination) {
    destination = args.destination;
  } else if (args._[destinationArgsIndex]) {
    destination = `${args._[destinationArgsIndex]}`;
  }

  let outputType = args.outputType as ViewType | undefined;
  if (!args.outputType) {
    const options = [
      [".json", "json"],
      ["timeline.html", "timeline"],
      ["calendar.html", "calendar"],
      ["resume.html", "resume"],
    ] as [string, typeof outputType][];

    for (const option of options) {
      if (destination?.endsWith(option[0])) {
        outputType = option[1];
      }
    }
  }

  if (serving) {
    if (outputType === "json") {
      console.log(
        "Specify a view to serve with --output: `mw serve file.mw --output timeline`"
      );
      return;
    }

    let currentDoc = buildDocState(
      inputFileName,
      parsed,
      rawText,
      resolvedTheme.tagPalette
    );

    const wsPort =
      parseInt(process.env.SOCKET_PORT || "0") || args.socketPort || 3001;
    const wss = new WebSocketServer({ port: wsPort });

    wss.on("connection", (ws) => {
      let interactionState: InteractionState = {};

      ws.on("message", (data) => {
        const text = typeof data === "string" ? data : data.toString("utf-8");
        interactionState = handleWatchClientMessage(
          ws,
          text,
          {
            getTheme: () => resolvedTheme.theme,
            getDocument: () => currentDoc,
            getInteraction: () => interactionState,
          },
          interactionState
        );
      });

      const watchers: FSWatcher[] = [];

      let docTimer: ReturnType<typeof setTimeout> | null = null;
      const docWatcher = watch(path.join("" + inputFileName), "utf-8", () => {
        if (docTimer) {
          clearTimeout(docTimer);
        }
        docTimer = setTimeout(() => {
          console.log("Updating...");
          try {
            const next = getParseFromFile(inputFileName);
            currentDoc = buildDocState(
              inputFileName,
              next.parsed,
              next.rawText,
              resolvedTheme.tagPalette
            );
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify(createDocumentPushEvent(currentDoc)));
            }
          } catch (err) {
            process.stderr.write(
              `[mw watch] Failed to re-parse ${inputFileName}: ${
                err instanceof Error ? err.message : String(err)
              }\n`
            );
          }
        }, 30);
      });
      watchers.push(docWatcher);

      if (resolvedTheme.sourcePath) {
        let themeTimer: ReturnType<typeof setTimeout> | null = null;
        const themeWatcher = watch(resolvedTheme.sourcePath, "utf-8", () => {
          if (themeTimer) {
            clearTimeout(themeTimer);
          }
          themeTimer = setTimeout(() => {
            resolvedTheme = resolveCurrentTheme();
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify(createThemePushEvent(resolvedTheme.theme)));
            }
            try {
              const next = getParseFromFile(inputFileName);
              currentDoc = buildDocState(
                inputFileName,
                next.parsed,
                next.rawText,
                resolvedTheme.tagPalette
              );
              if (ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify(createDocumentPushEvent(currentDoc)));
              }
            } catch {
              // Keep serving last good document if file read fails mid-edit.
            }
          }, 30);
        });
        watchers.push(themeWatcher);
      }

      ws.on("close", () => {
        if (docTimer) {
          clearTimeout(docTimer);
        }
        for (const watcher of watchers) {
          watcher.close();
        }
      });
    });

    const app = express();
    app.get("/", (req, res) => {
      if (!outputType) {
        const headerPreferredView = parsed.header?.preferredView;
        if (
          headerPreferredView &&
          ["timeline", "resume", "calendar"].includes(headerPreferredView)
        ) {
          outputType = headerPreferredView as Exclude<ViewType, "json">;
        } else {
          outputType = "timeline";
        }
      }
      const latest = getParseFromFile(inputFileName);
      currentDoc = buildDocState(
        inputFileName,
        latest.parsed,
        latest.rawText,
        resolvedTheme.tagPalette
      );
      const html = getInitialHtml(
        inputFileName,
        latest.parsed,
        latest.rawText,
        outputType,
        resolvedTheme.theme,
        resolvedTheme.tagPalette,
        `ws://localhost:${wsPort}`
      );
      res.status(200).send(html);
    });

    const port = process.env.PORT || args.port || 3000;
    app.listen(port);
    console.log(`Server running at http://localhost:${port}`);
  } else if (outputType === "json") {
    const asJson = JSON.stringify(parsed);
    writeFileSync(destination || "timeline.mw.json", asJson);
    return;
  } else {
    if (!outputType) {
      const headerPreferredView = parsed.header?.preferredView;
      if (
        headerPreferredView &&
        ["timeline", "resume", "calendar"].includes(headerPreferredView)
      ) {
        outputType = headerPreferredView as Exclude<ViewType, "json">;
      } else {
        outputType = "timeline";
      }
    }
    const initialHtml = getInitialHtml(
      inputFileName,
      parsed,
      rawText,
      outputType,
      resolvedTheme.theme,
      resolvedTheme.tagPalette
    );
    writeFileSync(destination || `${outputType}.html`, initialHtml);
  }
}

main();
