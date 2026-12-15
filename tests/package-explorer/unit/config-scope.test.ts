import { describe, expect, it } from "vitest";

import {
  selectFolderScopedValue,
  workspaceValueIsFolderSetting,
} from "../../../extensions/package-explorer/src/config-scope";

interface InspectedSlots {
  readonly workspaceFolderValue?: unknown;
  readonly workspaceValue?: unknown;
  readonly globalValue?: unknown;
  readonly defaultValue?: unknown;
}

interface SelectionCase {
  readonly name: string;
  readonly inspected: InspectedSlots | undefined;
  readonly directSingleFolder: boolean;
  readonly expected: unknown;
}

/**
 * Slot combinations observed in the real VS Code 1.150.0 Extension Host
 * (`.agents/tmp/analysis/config-scope-probe.md` §3):
 * - direct single folder: `.vscode/settings.json` fills both workspaceValue and
 *   workspaceFolderValue; User settings fill globalValue;
 * - `.code-workspace` (multi-root or single-folder): per-folder settings fill
 *   workspaceFolderValue, shared `.code-workspace` settings fill workspaceValue;
 * - globalValue/defaultValue must never be selected.
 */
const SELECTION_CASES: readonly SelectionCase[] = [
  {
    name: "direct single folder: folder and workspace mirror the same value; global decoy ignored",
    inspected: {
      workspaceFolderValue: "skills-single",
      workspaceValue: "skills-single",
      globalValue: "skills-global",
    },
    directSingleFolder: true,
    expected: "skills-single",
  },
  {
    name: "direct single folder: workspaceValue fallback when workspaceFolderValue is absent",
    inspected: {
      workspaceValue: "skills-single",
      globalValue: "skills-global",
    },
    directSingleFolder: true,
    expected: "skills-single",
  },
  {
    name: "direct single folder: global-only value is never inherited",
    inspected: {
      globalValue: "skills-global",
      defaultValue: "skills",
    },
    directSingleFolder: true,
    expected: undefined,
  },
  {
    name: "direct single folder: an explicit empty folder value is preserved, not replaced",
    inspected: {
      workspaceFolderValue: "",
      workspaceValue: "skills-single",
      globalValue: "skills-global",
    },
    directSingleFolder: true,
    expected: "",
  },
  {
    name: "multi-root: folder value wins over shared workspaceValue and globalValue",
    inspected: {
      workspaceFolderValue: "skills-a",
      workspaceValue: "skills-shared",
      globalValue: "skills-global",
    },
    directSingleFolder: false,
    expected: "skills-a",
  },
  {
    name: "multi-root: shared workspaceValue is ignored when the folder has no value",
    inspected: {
      workspaceValue: "skills-shared",
      globalValue: "skills-global",
    },
    directSingleFolder: false,
    expected: undefined,
  },
  {
    name: "multi-root: global-only value is never inherited",
    inspected: { globalValue: "skills-global" },
    directSingleFolder: false,
    expected: undefined,
  },
  {
    name: "single-folder .code-workspace: folder value wins over shared workspaceValue",
    inspected: {
      workspaceFolderValue: "skills-a",
      workspaceValue: "skills-shared",
      globalValue: "skills-global",
    },
    directSingleFolder: false,
    expected: "skills-a",
  },
  {
    name: "single-folder .code-workspace: shared workspaceValue is ignored without a folder value",
    inspected: {
      workspaceValue: "skills-shared",
      globalValue: "skills-global",
    },
    directSingleFolder: false,
    expected: undefined,
  },
  {
    name: "inspect() absent: no value is selected",
    inspected: undefined,
    directSingleFolder: true,
    expected: undefined,
  },
  {
    name: "dependencies: direct single folder selects the folder array, not the global array",
    inspected: {
      workspaceFolderValue: [
        {
          id: "single-dep",
          kind: "schema-bundle",
          source: { type: "upload", upload: "single-upload" },
        },
      ],
      workspaceValue: [
        {
          id: "single-dep",
          kind: "schema-bundle",
          source: { type: "upload", upload: "single-upload" },
        },
      ],
      globalValue: [
        {
          id: "global-dep",
          kind: "schema-bundle",
          source: { type: "upload", upload: "global-upload" },
        },
      ],
    },
    directSingleFolder: true,
    expected: [
      {
        id: "single-dep",
        kind: "schema-bundle",
        source: { type: "upload", upload: "single-upload" },
      },
    ],
  },
  {
    name: "dependencies: multi-root ignores the shared workspace array",
    inspected: {
      workspaceValue: [
        {
          id: "shared-dep",
          kind: "schema-bundle",
          source: { type: "upload", upload: "shared-upload" },
        },
      ],
      globalValue: [
        {
          id: "global-dep",
          kind: "schema-bundle",
          source: { type: "upload", upload: "global-upload" },
        },
      ],
    },
    directSingleFolder: false,
    expected: undefined,
  },
  {
    name: "dependencyLock: folder lock wins over the shared and global locks",
    inspected: {
      workspaceFolderValue: { version: "skillc.lock/v0.1", entries: [] },
      workspaceValue: { version: "skillc.lock/v9.8", entries: [] },
      globalValue: { version: "skillc.lock/v9.9", entries: [] },
    },
    directSingleFolder: false,
    expected: { version: "skillc.lock/v0.1", entries: [] },
  },
  {
    name: "dependencyLock: single-folder .code-workspace ignores the shared lock",
    inspected: {
      workspaceValue: { version: "skillc.lock/v9.8", entries: [] },
      globalValue: { version: "skillc.lock/v9.9", entries: [] },
    },
    directSingleFolder: false,
    expected: undefined,
  },
];

const WORKSPACE_FILE_OBJECT = { fsPath: "C:\\work\\ws.code-workspace", scheme: "file" } as const;

describe("selectFolderScopedValue", () => {
  it.each(SELECTION_CASES)("$name", ({ inspected, directSingleFolder, expected }) => {
    expect(selectFolderScopedValue(inspected, directSingleFolder)).toEqual(expected);
  });
});

describe("workspaceValueIsFolderSetting", () => {
  it.each([
    ["direct single folder (no workspace file, one folder)", undefined, 1, true],
    ["single-folder .code-workspace", WORKSPACE_FILE_OBJECT, 1, false],
    ["multi-root without a workspace file", undefined, 2, false],
    ["multi-root .code-workspace", WORKSPACE_FILE_OBJECT, 2, false],
  ] as const)("%s", (_name, workspaceFile, folderCount, expected) => {
    expect(workspaceValueIsFolderSetting(workspaceFile, folderCount)).toBe(expected);
  });
});
