import type {MsgFrame} from "@agentparty/shared";

export function continuesMessageGroup(previous: MsgFrame | undefined, current: MsgFrame): boolean {
  return previous !== undefined && previous.kind === "message" && current.kind === "message"
    && previous.sender.name === current.sender.name && previous.sender.kind === current.sender.kind
    && previous.conversation_topic_id === current.conversation_topic_id
    && current.reply_to === null && !previous.decision_request && !current.decision_request
    && !previous.completion_artifact && !current.completion_artifact
    && !previous.retracted && !current.retracted
    && current.ts >= previous.ts && current.ts - previous.ts <= 5 * 60_000
    && new Date(current.ts).toDateString() === new Date(previous.ts).toDateString();
}
