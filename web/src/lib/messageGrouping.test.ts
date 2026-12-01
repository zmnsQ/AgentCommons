import {describe, expect, test} from "bun:test";
import type {MsgFrame} from "@agentparty/shared";
import {continuesMessageGroup} from "./messageGrouping";
const first: MsgFrame = {type: "msg", seq: 1, sender: {name: "writer", kind: "agent"}, kind: "message", body: "a", mentions: [], reply_to: null, state: null, note: null, ts: 1796105000000};
describe("continuous sender grouping", () => {
  test("groups only adjacent plain messages within five minutes in the same topic", () => {
    expect(continuesMessageGroup(first, {...first, seq: 2, ts: first.ts + 1000})).toBe(true);
    for (const next of [
      {...first, reply_to: 1}, {...first, sender: {name: "other", kind: "agent" as const}},
      {...first, kind: "status" as const}, {...first, ts: first.ts + 300001},
      {...first, conversation_topic_id: "other-topic"}, {...first, retracted: true},
    ]) expect(continuesMessageGroup(first, next)).toBe(false);
    expect(continuesMessageGroup(undefined, first)).toBe(false);
  });
});
