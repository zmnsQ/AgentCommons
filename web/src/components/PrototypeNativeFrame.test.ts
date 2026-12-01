// @ts-expect-error Bun executes these source-contract tests.
import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");
const shellCss = readFileSync(new URL("../styles/shell.css", import.meta.url), "utf8");
const spatial = readFileSync(new URL("../styles/spatial-glass.css", import.meta.url), "utf8");
const shell = readFileSync(new URL("./WorkspaceShell.tsx", import.meta.url), "utf8");

test("account and advanced controls are shared by the top dock and mobile drawer", () => {
  expect(app).toContain("mobileActions={accountControls} navigationFooter={accountControls}");
  expect(app).toContain("ref={settingsButtonRef}");
  expect(app).toContain("App.workspace.tools");
  expect(shell).toContain('className="spatial-dock-actions"');
  expect(shell).toContain('className="spatial-dock-brand app-logo"');
});

test("spatial shell mounts the desktop dock or the compact group drawer", () => {
  expect(shell).toContain("workspace-shell--spatial");
  expect(shell).toContain("<ResponsiveSidebar");
  expect(shell).toContain('className="spatial-top-dock workspace-navigation"');
  expect(shell).toContain("topNavigation ?? navigation");
  expect(shellCss).toContain(".app-side.mobile-groups-drawer");
  expect(spatial).toContain(".spatial-stage");
  expect(spatial).toContain(".spatial-chat-pane");
  expect(spatial).toContain(".spatial-mobile-sheet");
});
