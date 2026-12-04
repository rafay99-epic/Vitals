import type { Database } from "bun:sqlite";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { ActivityLog } from "../activity/ActivityLog.ts";
import { ClipStore } from "../clips/ClipStore.ts";
import { GatewayConfig } from "../config.ts";
import { DropStore } from "../drop/DropStore.ts";

const FIRST_RUN_MS = 60_000;
// Hourly, so the 512 MB activity cap and clip expiry hold as tightly as before; each
// sweep is paged deletes plus an incremental vacuum, cheap when there is little to do.
const EVERY = "1 hour";

/**
 * The one retention sweep: a minute after start, then every hour, each store drops what is past
 * RETENTION_DAYS, and remote.db gives the freed pages back (ActivityLog shrinks activity.db itself).
 * One store failing is logged and doesn't stop the others.
 */
export const layer = (remoteDb: Database) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const config = yield* GatewayConfig;
      const activity = yield* ActivityLog;
      const clips = yield* ClipStore;
      const drops = yield* DropStore;

      const step = (store: string, prune: Effect.Effect<void>) =>
        prune.pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() =>
              activity.record({
                at: Date.now(),
                source: "gateway",
                level: "error",
                kind: "retention.failed",
                data: { store, cause: Cause.pretty(cause).slice(0, 500) },
              }),
            ),
          ),
        );

      const sweep = Effect.all(
        [
          step("activity", activity.prune),
          step("clips", clips.prune),
          step("drops", drops.prune),
          step("remote", Effect.sync(() => remoteDb.run("PRAGMA incremental_vacuum"))),
        ],
        { discard: true },
      );

      yield* Effect.sleep(config.retentionStartMs ?? FIRST_RUN_MS).pipe(
        Effect.andThen(Effect.repeat(sweep, Schedule.spaced(EVERY))),
        Effect.forkScoped,
      );
    }),
  );
