## Unreleased

- Deprecated the standalone `@markwhen/mw` package. See the [desktop CLI migration guide](https://docs.markwhen.com/cli#migrating-from-npm).

## 1.2.4
- Bump parser and calendar

## 1.2.3

- Update timeline

## 1.2.2

- Bump deps

## 1.2.1
- Very basic ical -> markwhen conversion

Usage: `mw calendar.ical` -> outputs calendar.mw

## 1.2.0
- Bump parser

## 1.1.2

- Allow documents to specify a `preferredView` in their header that will be abided by if `outputType` is not specified

## 1.1.1

- Fix watch (we weren't rereading the file)
- Default watch to timeline view

## 1.1.0

- Support for watching files (resume)

## 1.0.1

- Support live serving with sockets
- Fix https://github.com/mark-when/markwhen/issues/107
