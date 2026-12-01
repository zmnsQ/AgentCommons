import { describe, expect, test } from "bun:test";
import { TopicReadQueue } from "./topicReadQueue";

const THROTTLE = 5_000;

describe("topic read queue", () => {
  test("clamped successful submissions stop retrying after retention", () => {
    const queue = new TopicReadQueue();
    queue.observe("topic:a", "a", 20);
    queue.takeDue(0, THROTTLE);
    queue.observe("topic:a", "a", 25);
    queue.settle("topic:a", 15, 20);
    expect(queue.takeDue(THROTTLE, THROTTLE).map(entry => entry.observed)).toEqual([25]);
    queue.settle("topic:a", 15, 25);
    expect(queue.takeDue(THROTTLE * 2, THROTTLE)).toEqual([]);
  });
  test("a new observation never cancels an in-flight request", () => {
    const queue = new TopicReadQueue();
    queue.observe("topic:a", "a", 10);
    expect(queue.takeDue(0, THROTTLE).map((entry) => entry.observed)).toEqual([10]);
    queue.observe("topic:a", "a", 12);
    expect(queue.takeDue(0, THROTTLE)).toEqual([]); // 在途中，不能再发一个
    queue.settle("topic:a", 10);
    expect(queue.takeDue(THROTTLE, THROTTLE).map((entry) => entry.observed)).toEqual([12]);
  });

  test("progress only moves forward and a stale ack cannot lower it", () => {
    const queue = new TopicReadQueue();
    queue.observe("topic:a", "a", 20);
    queue.takeDue(0, THROTTLE);
    queue.settle("topic:a", 18);
    expect(queue.snapshot()[0]!.acked).toBe(18);
    queue.settle("topic:a", 15);
    expect(queue.snapshot()[0]!.acked).toBe(18);
    // 还差 2 条没确认：节流窗口过后仍会补一次，目标是 observed 而不是旧值。
    expect(queue.takeDue(THROTTLE * 2, THROTTLE).map((entry) => entry.observed)).toEqual([20]);
    queue.settle("topic:a", 20);
    expect(queue.takeDue(THROTTLE * 3, THROTTLE)).toEqual([]);
  });

  test("scopes are independent and survive a switch away", () => {
    const queue = new TopicReadQueue();
    queue.observe("topic:a", "a", 5);
    queue.observe("topic:b", "b", 9);
    expect(queue.takeDue(0, THROTTLE)).toHaveLength(2);
    queue.settle("topic:b", 9);
    queue.fail("topic:a");
    // b 已经确认，不再重复提交；a 失败后独立重试，不受影响。
    expect(queue.takeDue(0, THROTTLE).map((entry) => entry.key)).toEqual(["topic:a"]);
  });

  test("a failure retries immediately without walking the target back", () => {
    const queue = new TopicReadQueue();
    queue.observe("topic:a", "a", 30);
    expect(queue.takeDue(0, THROTTLE)).toHaveLength(1);
    queue.fail("topic:a");
    expect(queue.takeDue(0, THROTTLE).map((entry) => entry.observed)).toEqual([30]);
  });

  test("clear drops everything (account switch)", () => {
    const queue = new TopicReadQueue();
    queue.observe("topic:a", "a", 5);
    queue.clear();
    expect(queue.takeDue(0, THROTTLE)).toEqual([]);
  });

  test("invalid seq values are ignored instead of creating junk rows", () => {
    const queue = new TopicReadQueue();
    queue.observe("topic:a", "a", 0);
    queue.observe("topic:a", "a", Number.NaN);
    expect(queue.snapshot()).toEqual([]);
  });
});
