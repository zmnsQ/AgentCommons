// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, describe, expect, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { LocaleProvider } from "../i18n/locale";
import { AgentConnectionPicker } from "./AgentConnectionPicker";
import { PersonalCliSetup, personalCliCapabilityPrompt, personalCliConnectCommand, personalCliPrompt } from "./PersonalCliSetup";

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });

const store = new Map<string, string>([["ap_api_base", "https://a.example"]]);
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});

interface PolicyState { enabled: boolean; allow_write: boolean; mfa?: boolean; fail?: boolean }
let policyState: PolicyState = { enabled: true, allow_write: true };
let policyCalls = 0;
let createCalls = 0;
let holdPolicy: Promise<Response> | null = null;

Object.defineProperty(globalThis, "fetch", {
  configurable: true,
  value: async (input: string) => {
    const url = String(input);
    if (url.endsWith("/mcp-security")) {
      policyCalls += 1;
      if (holdPolicy !== null) return holdPolicy;
      if (policyState.fail === true) throw new Error("network");
      return new Response(JSON.stringify({
        can_manage: true,
        policy: {
          enabled: policyState.enabled,
          allow_write: policyState.allow_write,
          allow_events: false,
          owner_mfa_enabled: policyState.mfa !== false,
          updated_at: 1,
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    createCalls += 1;
    return new Response(JSON.stringify({ name: "leo-cli", token: "tok-secret" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  },
});

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  policyState = { enabled: true, allow_write: true };
  policyCalls = 0;
  createCalls = 0;
  holdPolicy = null;
});

async function settle() {
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
}

async function mount(accountKey = "leo@example.com") {
  await act(async () => {
    renderer = create(
      <LocaleProvider>
        <PersonalCliSetup slug="dev" token="human" namePrefix="leo" accountKey={accountKey} onBack={() => undefined} />
      </LocaleProvider>,
    );
  });
  await settle();
  return renderer!;
}

const text = () => JSON.stringify(renderer!.toJSON());

describe("personal CLI command", () => {
  test("connects with --cli-only and never mixes in MCP-only flags", () => {
    const command = personalCliConnectCommand("https://a.example", "dev", "xiaodou");
    expect(command).toContain("--client generic --cli-only --yes");
    expect(command).not.toContain("--manual");
    expect(command).not.toContain("--events");
  });

  test("refuses non-https servers and unsafe names", () => {
    expect(() => personalCliConnectCommand("http://a.example", "dev", "x")).toThrow();
    expect(() => personalCliConnectCommand("https://a.example", "dev", "bad name")).toThrow();
  });
});

describe("work instruction stays short and operational", () => {
  const body = personalCliPrompt("dev", "xiaodou", true);

  test("six steps, no clause wall", () => {
    expect(body.split("\n").length).toBeLessThanOrEqual(6);
    expect(body).not.toContain("不要");
  });

  test("covers identity, topic choice, progress, recent page, reply and report", () => {
    expect(body).toContain("commons_profile");
    expect(body).toContain("commons_list_topics");
    expect(body).toContain("unassigned");
    expect(body).toContain("commons_get_topic");
    expect(body).toContain('"before":9007199254740991');
    expect(body).toContain('"limit":20');
    expect(body).toContain("reply_to");
    expect(body).toContain("idempotency_key");
    expect(body).toContain("unassigned 跳过");
    expect(body).toContain("重试复用 key");
    expect(body).toContain("成功发送的消息编号");
  });

  test("carries no credential material", () => {
    expect(body).not.toMatch(/ac_[A-Za-z0-9]{8,}/);
    expect(body).not.toMatch(/[A-Za-z0-9_-]{32,}/);
  });
});

describe("capability check", () => {
  test("is short and only reports reality", () => {
    const body = personalCliCapabilityPrompt(true);
    expect(body).toContain("node --version");
    expect(body).toContain("agentcommons --version");
    expect(body.split("\n").length).toBeLessThanOrEqual(3);
  });
});

describe("policy gating", () => {
  test("open access enables minting without a coloured status, and the instruction is available before minting", async () => {
    await mount();
    expect(text()).toContain("commons_profile");
    const button = renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" });
    expect(button.props.disabled).toBe(false);
    // 可用时不铺状态条：只有 loading/blocked 才出提示。
    expect(renderer!.root.findAll((node) => node.props.role === "status" && String(node.props.className).includes("personal-cli-status"))).toHaveLength(0);
  });

  test("an owner without two-step verification is not reported as usable", async () => {
    policyState = { enabled: true, allow_write: true, mfa: false };
    await mount();
    expect(renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" }).props.disabled).toBe(true);
    expect(text()).toContain("two-step verification");
  });

  test("closed access blocks creation and says what to do, without minting", async () => {
    policyState = { enabled: false, allow_write: false };
    await mount();
    const button = renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" });
    expect(button.props.disabled).toBe(true);
    expect(text()).toContain("would be rejected");
    expect(text()).not.toContain("403");
    await act(async () => { button.props.onClick(); });
    expect(createCalls).toBe(0);
  });

  test("read-only access blocks replies before they happen", async () => {
    policyState = { enabled: true, allow_write: false };
    await mount();
    expect(renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" }).props.disabled).toBe(true);
    expect(text()).toContain("only allows reading");
  });

  test("blocked access opens the real security panel instead of a dead end", async () => {
    policyState = { enabled: false, allow_write: false };
    await mount();
    expect(text()).toContain("Change access settings");
    // McpSecurityPanel 自己也会拉一次策略：说明挂的是真面板，不是一句文案。
    expect(policyCalls).toBeGreaterThanOrEqual(2);

    const again = renderer!.root.findByProps({ children: "Check again" });
    const before = policyCalls;
    await act(async () => { await again.props.onClick(); });
    await settle();
    expect(policyCalls).toBeGreaterThan(before);
  });

  test("a failed check offers retry and keeps the create button closed", async () => {
    policyState = { enabled: true, allow_write: true, fail: true };
    await mount();
    expect(renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" }).props.disabled).toBe(true);
    const retry = renderer!.root.findByProps({ children: "Retry" });
    expect(retry).toBeDefined();
    policyState = { enabled: true, allow_write: true };
    await act(async () => { retry.props.onClick(); });
    await settle();
    expect(policyCalls).toBeGreaterThan(1);
    expect(renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" }).props.disabled).toBe(false);
  });

  test("a late policy response for an old identity is discarded", async () => {
    let release: (value: Response) => void = () => undefined;
    holdPolicy = new Promise<Response>((resolve) => { release = resolve; });
    await mount("leo@example.com");
    const firstCalls = policyCalls;

    // 换账号：必须重新读取，旧回包不得决定新身份的可用性。
    await act(async () => {
      renderer!.update(
        <LocaleProvider>
          <PersonalCliSetup slug="dev" token="human" namePrefix="leo" accountKey="sam@example.com" onBack={() => undefined} />
        </LocaleProvider>,
      );
    });
    await settle();
    expect(policyCalls).toBeGreaterThan(firstCalls);

    await act(async () => {
      release(new Response(JSON.stringify({ can_manage: true, policy: { enabled: false, allow_write: false, allow_events: false, owner_mfa_enabled: true, updated_at: 1 } }), { status: 200, headers: { "content-type": "application/json" } }));
    });
    await settle();
    // 旧回包被丢弃后，新请求仍是挂起状态，创建按钮不可用。
    expect(renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" }).props.disabled).toBe(true);
  });
});

describe("typing", () => {
  test("an invalid name while typing never crashes the page", async () => {
    await mount();
    const input = renderer!.root.findByProps({ className: "coding-agent-name" });
    await act(async () => { input.props.onChange({ target: { value: "中文 名 字" } }); });
    await settle();
    // 显示用的指令回落到安全名字，页面仍可用。
    expect(text()).toContain("commons_profile");
    expect(renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" })).toBeDefined();
  });
});

describe("minting", () => {
  test("a double click creates exactly one identity", async () => {
    await mount();
    const button = renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" });
    await act(async () => { void button.props.onClick(); void button.props.onClick(); });
    await settle();
    expect(createCalls).toBe(1);
    expect(text()).toContain("--cli-only");
  });

  test("renders nothing credential-shaped before the user asks", async () => {
    await mount();
    expect(createCalls).toBe(0);
    expect(text()).not.toContain("tok-secret");
  });
});

describe("picker entry", () => {
  test("shows the personal CLI path only when the host offers it", () => {
    let opened = 0;
    act(() => {
      renderer = create(
        <LocaleProvider>
          <AgentConnectionPicker onCloud={() => undefined} onLocal={() => undefined} onPersonalCli={() => { opened += 1; }} />
        </LocaleProvider>,
      );
    });
    const tile = renderer!.root.findByProps({ "data-personal-cli": "1" });
    act(() => tile.props.onClick());
    expect(opened).toBe(1);

    act(() => renderer!.unmount());
    act(() => {
      renderer = create(
        <LocaleProvider>
          <AgentConnectionPicker onCloud={() => undefined} onLocal={() => undefined} />
        </LocaleProvider>,
      );
    });
    expect(renderer!.root.findAll((node) => node.props["data-personal-cli"] === "1")).toHaveLength(0);
  });
});
