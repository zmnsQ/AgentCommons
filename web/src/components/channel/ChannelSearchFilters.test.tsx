// @ts-expect-error Bun executes this test, while the web tsconfig intentionally loads only Vite globals.
import { afterEach, describe, expect, test } from "bun:test";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { SearchHit } from "@agentparty/shared";
import { LocaleProvider } from "../../i18n/locale";
import { AgentFilterPanel, ChannelSearchPanel, readableSenderLabel } from "./ChannelSearchPanel";
import type { IdentityDisplayMap } from "../../lib/identityDisplay";

Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", { configurable: true, value: true });

const emptyFilter = { agents: [], mode: "only" as const, kind: null };

let renderer: ReactTestRenderer | null = null;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

const text = () => JSON.stringify(renderer!.toJSON());

describe("readable sender labels", () => {
  const display: IdentityDisplayMap = {};

  test("an OAuth machine id never reaches the user raw", () => {
    const label = readableSenderLabel("ac-oauth-9f3c2b1a7d4e", "ac-oauth-9f3c2b1a7d4e", "agent", true);
    expect(label).toContain("外部 Agent");
    expect(label).not.toContain("ac-oauth");
    expect(label).toContain("7d4e");
  });

  test("a configured display name wins over the technical name", () => {
    expect(readableSenderLabel("alice", "deployment", "agent", true)).toBe("deployment");
  });

  test("an unknown plain name still renders something usable", () => {
    expect(readableSenderLabel("bob", "", "human", false)).toBe("bob");
  });
});

describe("agent filter panel", () => {
  function mount(overrides: Partial<Parameters<typeof AgentFilterPanel>[0]> = {}) {
    const calls: string[] = [];
    act(() => {
      renderer = create(
        <LocaleProvider>
          <AgentFilterPanel
            senders={["system", "ac-oauth-9f3c2b1a7d4e", "alice", "luis"]}
            identityDisplay={{ alice: { display: "deployment", kind: "agent" }, luis: { display: "Luis", kind: "human" } }}
            filter={emptyFilter}
            visible={3}
            total={31}
            onMode={() => calls.push("mode")}
            onToggle={(name) => calls.push(name)}
            onKind={() => calls.push("kind")}
            onClear={() => calls.push("clear")}
            {...overrides}
          />
        </LocaleProvider>,
      );
    });
    return calls;
  }

  test("starts collapsed so the search box is not buried", () => {
    mount();
    expect(renderer!.root.findAll((node) => node.props.className === "agent-filter-chip")).toHaveLength(0);
    expect(text()).toContain("31 messages");
  });

  test("opening it lists humans first, hides system, and labels OAuth agents readably", () => {
    mount();
    act(() => renderer!.root.findByProps({ className: "d-btn agent-filter-toggle" }).props.onClick());
    const chips = renderer!.root.findAll((node) => {
      const cls = node.props.className;
      return typeof cls === "string" && (cls === "agent-filter-chip" || cls.startsWith("agent-filter-chip "));
    });
    expect(chips).toHaveLength(3);
    const body = text();
    expect(body).not.toContain("\"system\"");
    expect(body).toContain("deployment");
    expect(body).toContain("External agent · 7d4e");
    // 人类排在 agent 前面
    expect(body.indexOf("Luis")).toBeLessThan(body.indexOf("deployment"));
  });

  test("an active filter explains the numbers instead of showing a bare count", () => {
    mount({ filter: { agents: ["alice"], mode: "only", kind: null } });
    expect(text()).toContain("3/31");
  });
});

describe("search filters", () => {
  const hit: SearchHit = {
    type: "search_hit", channel: "ops", query: "deploy", seq: 42,
    sender: { name: "ac-oauth-9f3c2b1a7d4e", kind: "agent" },
    kind: "message", match_field: "body", snippet: "deploy completed", ts: 1_700_000_000_000,
  };

  test("advanced filters stay in one collapsed section and results are labelled", () => {
    act(() => {
      renderer = create(
        <LocaleProvider>
          <ChannelSearchPanel
            search="deploy" query="deploy" searchFrom="" searchSince="0" searchLimit="100"
            senderListId="senders" knownSenders={["alice", "system"]}
            identityDisplay={{ alice: { display: "deployment", kind: "agent" } }}
            searchLoading={false} searchHits={[hit]} visibleSearchHits={[hit]} agentFilterActive={false}
            searchInputError={null} searchError={null}
            onSearch={() => undefined} onSearchFrom={() => undefined} onSearchSince={() => undefined}
            onSearchLimit={() => undefined} onClose={() => undefined} onJump={() => true}
          />
        </LocaleProvider>,
      );
    });
    const details = renderer!.root.findByProps({ className: "chan-search-filters" });
    expect(details.props.open).toBeFalsy();
    expect(text()).toContain("1 results");
    // 结果行显示可读名而不是随机 ID
    expect(text()).toContain("External agent · 7d4e");
    expect(text()).not.toContain("ac-oauth-9f3c2b1a7d4e");
  });
});
