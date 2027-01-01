# @markwhen/mw (deprecated)

Use the **[desktop mw CLI](https://docs.markwhen.com/cli)** included with Ante Meridiem and Meridiem 1.0.38 or later. Open the Command Palette and run **Install 'mw' command in PATH**.

[Migration guide](https://docs.markwhen.com/cli#migrating-from-npm) covers the new commands and flags. In particular, `-o` now sets the output file. Use `--view` to choose a visualization.

## Usage

The following examples describe the legacy npm CLI for existing scripts.

### Output HTML

```sh
mw [serve] <input_file> [<destination>] [-o <outputType>] [-d <destination>] [-p <port>] [-s <socket_port>]
```

| Option        | Description                                                                                                                                                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serve`       | If provided, will start a server at the specified `port` and watch the `input_file` for changes                                                                                                                                   |
| `outputType`  | one of `json` \| `timeline` \| `calendar` \| `resume`                                                                                                                                                                             |
| `destination` | File to write to. Output type can be inferred from the filename if `outputType` is not specified; i.e., files ending in `timeline.html` will produce the timeline view, files ending in `json` will produce the raw parse output. |
| `port`        | If serving, port to serve from                                                                                                                                                                                                    |
| `socketPort`  | If serving, socket port to serve from                                                                                                                                                                                             |

Parse markwhen document and output json:

```sh
mw project.mw
# -> outputs timeline.mw.json
```

Render a timeline view:

```sh
mw my_markwhen_file.mw timeline.html
# -> outputs timeline.html (timeline+gantt view)
```

Render a calendar view:

```sh
mw ThingsToDo.mw ThingsToDo-calendar.html
# -> outputs ThingsToDo-calendar.html (calendar view - inferred from the filename)
```

### Theme an export in the legacy source build

Use the same built-in themes and JSON files as Ante Meridiem. The default is
Default Light. A custom theme with a single variant uses that variant.

```sh
mw project.mw -o timeline -d project.html --theme paper --light
mw project.mw -o calendar -d calendar.html --theme nord --dark
mw project.mw -o resume -d resume.html --theme ./my.theme.json
```

### Start a server and watch file

`mw serve <input_file>` will start a server and reflect changes to the input file.

Watch `projects.mw` and get immediate updates in `localhost:3000`:

```sh
mw serve projects.mw -o calendar
```
