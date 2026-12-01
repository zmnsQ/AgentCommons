// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, describe, expect, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { LocaleProvider } from "../i18n/locale";
import { AgentConnectionPicker } from "./AgentConnectionPicker";
import { PersonalCliSetup, personalCliConnectCommand, personalCliPrompt } from "./PersonalCliSetup";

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

const text = () => JSON.stringify(renderer!.toJSON());
const promptNode = () => renderer!.root.findAll((node) => node.type === "pre");
const generateButton = () => renderer!.root.findByProps({ className: "d-btn d-btn--primary coding-create" });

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

describe("connection command", () => {
  test("reads the token from stdin and never uses MCP-only flags", () => {
    const command = personalCliConnectCommand("https://a.example", "dev", "demo-cli");
    expect(command).toContain("--client generic --cli-only --yes --token-stdin");
    expect(command).not.toContain("--manual");
    expect(command).not.toContain("--events");
  });

  test("refuses non-https servers and unsafe names", () => {
    expect(() => personalCliConnectCommand("http://a.example", "dev", "x")).toThrow();
    expect(() => personalCliConnectCommand("https://a.example", "dev", "bad name")).toThrow();
  });
});

describe("the generated prompt is the whole onboarding", () => {
  const prompt = personalCliPrompt({ server: "https://a.example", slug: "dev", name: "demo-cli", token: "tok-secret", zh: true });

  test("carries this server, group, name and the scoped token", () => {
    expect(prompt).toContain("https://a.example");
    expect(prompt).toContain("群组：dev");
    expect(prompt).toContain("身份名：demo-cli");
    expect(prompt).toContain("tok-secret");
  });

  test("gives both platforms instead of guessing from navigator", () => {
    expect(prompt).toContain("/cli/install.sh");
    expect(prompt).toContain("install.ps1");
    expect(prompt).toContain("macOS / Linux");
    expect(prompt).toContain("Windows (PowerShell)");
  });

  test("feeds the token through stdin, twice, for unix and PowerShell", () => {
    const lines = prompt.split("\n").filter((line) => line.includes("agentcommons connect"));
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line).toContain("--token-stdin");
    expect(prompt).toContain("printf '%s' 'tok-secret'");
    expect(prompt).toContain("'tok-secret' | agentcommons connect");
  });

  test("is executable without editing: it already says what to reply", () => {
    expect(prompt).not.toContain("<在这里补一句话>");
    expect(prompt).toContain("已接入本群");
    expect(prompt).toContain("reply_to");
    expect(prompt).toContain("idempotency_key");
    expect(prompt).toContain("报告发出消息的 seq/id");
  });

  test("defaults to unassigned and never reads other topics unasked", () => {
    expect(prompt).toContain('"conversation_topic_id":"unassigned"');
    expect(prompt).toContain("不要读其它主题");
    expect(prompt).toContain("commons_get_topic");
    expect(prompt).toContain('"before":9007199254740991');
    expect(prompt).toContain('"limit":20');
  });

  test("mentions receipts, work state and member lookup without adding loops", () => {
    expect(prompt).toContain("commons_send_receipt");
    expect(prompt).toContain("commons_set_status");
    expect(prompt).toContain("commons_list_members");
  });

  test("does not assume a specific vendor agent", () => {
    expect(prompt).not.toContain("小豆");
    expect(prompt).not.toContain("Xiaodou");
  });
});

describe("generation flow", () => {
  test("before generating there is only a name and a button", async () => {
    await mount();
    expect(promptNode()).toHaveLength(0);
    expect(createCalls).toBe(0);
    expect(generateButton()).toBeDefined();
  });

  test("generating produces one prompt card with the token and no second mint", async () => {
    await mount();
    await act(async () => { await generateButton().props.onClick(); });
    await settle();
    expect(createCalls).toBe(1);
    const pre = promptNode();
    expect(pre).toHaveLength(1);
    expect(String(pre[0]!.props.children)).toContain("tok-secret");
    expect(renderer!.root.findAll((node) => node.props.className === "d-btn d-btn--primary coding-create")).toHaveLength(0);
  });

  test("a double click still creates exactly one identity", async () => {
    await mount();
    const button = generateButton();
    await act(async () => { void button.props.onClick(); void button.props.onClick(); });
    await settle();
    expect(createCalls).toBe(1);
  });

  test("an invalid name while typing never crashes the page", async () => {
    await mount();
    const input = renderer!.root.findByProps({ className: "coding-agent-name" });
    await act(async () => { input.props.onChange({ target: { value: "中文 名 字" } }); });
    await settle();
    expect(generateButton()).toBeDefined();
    expect(createCalls).toBe(0);
  });
});

describe("access policy", () => {
  test("closed access blocks generation and offers the real settings panel", async () => {
    policyState = { enabled: false, allow_write: false };
    await mount();
    expect(generateButton().props.disabled).toBe(true);
    expect(text()).toContain("Change access settings");
    expect(policyCalls).toBeGreaterThanOrEqual(2);
    await act(async () => { generateButton().props.onClick(); });
    expect(createCalls).toBe(0);
  });

  test("read-only access blocks generation", async () => {
    policyState = { enabled: true, allow_write: false };
    await mount();
    expect(generateButton().props.disabled).toBe(true);
    expect(text()).toContain("only allows reading");
  });

  test("an owner without two-step verification is not treated as ready", async () => {
    policyState = { enabled: true, allow_write: true, mfa: false };
    await mount();
    expect(generateButton().props.disabled).toBe(true);
    expect(text()).toContain("two-step verification");
  });

  test("a failed check offers retry and keeps generation closed", async () => {
    policyState = { enabled: true, allow_write: true, fail: true };
    await mount();
    expect(generateButton().props.disabled).toBe(true);
    const retry = renderer!.root.findByProps({ children: "Retry" });
    policyState = { enabled: true, allow_write: true };
    await act(async () => { retry.props.onClick(); });
    await settle();
    expect(policyCalls).toBeGreaterThan(1);
    expect(generateButton().props.disabled).toBe(false);
  });

  test("a late policy response for an old identity is discarded", async () => {
    let release: (value: Response) => void = () => undefined;
    holdPolicy = new Promise<Response>((resolve) => { release = resolve; });
    await mount("leo@example.com");
    const first = policyCalls;
    await act(async () => {
      renderer!.update(
        <LocaleProvider>
          <PersonalCliSetup slug="dev" token="human" namePrefix="leo" accountKey="sam@example.com" onBack={() => undefined} />
        </LocaleProvider>,
      );
    });
    await settle();
    expect(policyCalls).toBeGreaterThan(first);
    await act(async () => {
      release(new Response(JSON.stringify({ can_manage: true, policy: { enabled: false, allow_write: false, allow_events: false, owner_mfa_enabled: true, updated_at: 1 } }), { status: 200, headers: { "content-type": "application/json" } }));
    });
    await settle();
    expect(generateButton().props.disabled).toBe(true);
  });
});

describe("picker entry", () => {
  test("is generic, reachable only when offered, and opens the CLI path", () => {
    let opened = 0;
    act(() => {
      renderer = create(
        <LocaleProvider>
          <AgentConnectionPicker onCloud={() => undefined} onLocal={() => undefined} onPersonalCli={() => { opened += 1; }} />
        </LocaleProvider>,
      );
    });
    const tile = renderer!.root.findByProps({ "data-personal-cli": "1" });
    expect(text()).toContain("Personal agent · CLI");
    expect(text()).not.toContain("小豆");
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
