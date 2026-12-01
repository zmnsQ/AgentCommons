// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

// 入口接线只有两行，值不值得挂整棵 AgentJoin 树另说；这里守住"它接在 personal 分支、不在 MCP 分支"。
const source = readFileSync(new URL("./AgentJoin.tsx", import.meta.url), "utf8");

describe("personal CLI wiring in the add-agent dialog", () => {
  test("the picker entry opens the personal CLI setup, not the MCP wizard", () => {
    expect(source).toContain("onPersonalCli={()=>{setPersonalCli(true);setLocalChosen(true);}}");
    expect(source).toContain("personalCli ? <PersonalCliSetup");
    expect(source.indexOf("personalCli ? <PersonalCliSetup")).toBeLessThan(source.indexOf("nativeClient!==null ? <CodingAgentSetup"));
  });

  test("back returns to the picker instead of leaving the dialog on a dead branch", () => {
    expect(source).toContain("onBack={()=>{setPersonalCli(false);setLocalChosen(false);}}");
  });
});
