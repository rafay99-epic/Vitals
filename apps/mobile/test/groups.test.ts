import { describe, expect, test } from "bun:test";

import { endAll } from "../src/tabs/alerts/groups.ts";

const refs = (count: number) => Array.from({ length: count }, (_, index) => ({ pid: index + 1, startTimeMs: 1000 + index }));

describe("ending every process of a program", () => {
  test("one command carries every process", () => {
    const commands = endAll(refs(3), "terminate");
    expect(commands).toEqual([{ _tag: "Processes", actions: refs(3).map((target) => ({ target, action: "terminate" })) }]);
  });

  test("more than 64 processes split into commands of at most 64", () => {
    const commands = endAll(refs(130), "kill");
    expect(commands.map((command) => (command._tag === "Processes" ? command.actions.length : 0))).toEqual([64, 64, 2]);
  });
});
