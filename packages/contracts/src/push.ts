import * as Schema from "effect/Schema";

import { DropId } from "./drop.ts";

/** The three Vitals Remote apps. A Mac only pushes to these, so its key can't be aimed at anything else. */
export const PUSH_TOPICS = ["com.syntaxlabtechnology.vitals.remote", "com.syntaxlabtechnology.vitals.remote.nightly", "com.syntaxlabtechnology.vitals.remote.dev"] as const;

const Token = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64,400}$/));

/** Where Apple delivers a token's pushes: Xcode builds use the sandbox, TestFlight and the App Store production. */
export const PushEnvironment = Schema.Literals(["sandbox", "production"]);
export type PushEnvironment = typeof PushEnvironment.Type;

export const PushTarget = Schema.Struct({
  token: Token,
  environment: PushEnvironment,
  topic: Schema.Literals(PUSH_TOPICS),
});
export type PushTarget = typeof PushTarget.Type;

/** A drop's Live Activity push token, so the Mac can move it on the Lock Screen while the app sleeps. */
export const DropActivityInput = Schema.Struct({ id: DropId, ...PushTarget.fields });
export type DropActivityInput = typeof DropActivityInput.Type;
