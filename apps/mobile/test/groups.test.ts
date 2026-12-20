import { describe, expect, test } from "bun:test";

import { forAll } from "../src/tabs/alerts/groups.ts";

const refs = (count: number) => Array.from({ length: count }, (_, index) => ({ pid: index + 1, startTimeMs: 1000 + index }));

describe("one action for every process of a program", () => {
  test("one command carries every process", () => {
    const commands = forAll(refs(3), "terminate");
    expect(commands).toEqual([{ _tag: "Processes", actions: refs(3).map((target) => ({ target, action: "terminate" })) }]);
  });

  test("more than 64 processes split into commands of at most 64", () => {
    const commands = forAll(refs(130), "kill");
    expect(commands.map((command) => (command._tag === "Processes" ? command.actions.length : 0))).toEqual([64, 64, 2]);
  });
});
