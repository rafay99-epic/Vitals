import { mkdirSync } from "node:fs";
import { join } from "node:path";

import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";

import * as ActivityLog from "./activity/ActivityLog.ts";
import * as Admin from "./admin/Admin.ts";
import * as Auth from "./auth/Auth.ts";
import * as Bridge from "./bridge/Bridge.ts";
import * as ClipStore from "./clips/ClipStore.ts";
import * as CommandService from "./commands/CommandService.ts";
import { GatewayConfig, type GatewayConfigShape, MAX_FRAME_BYTES } from "./config.ts";
import * as DropStore from "./drop/DropStore.ts";
import { dropRoutes } from "./drop/routes.ts";
import * as EventLog from "./events/EventLog.ts";
import * as FsService from "./fs/FsService.ts";
import * as TerminalService from "./terminal/TerminalService.ts";
import { apiRoutes, staticRoutes } from "./http/routes.ts";
import * as Lan from "./lan/Lan.ts";
import * as Hubs from "./live/Hubs.ts";
import { ACTIVITY_MIGRATIONS, REMOTE_MIGRATIONS } from "./persistence/migrations.ts";
import { openDatabase } from "./persistence/sqlite.ts";
import * as Store from "./persistence/Store.ts";
import * as Push from "./push/Push.ts";
import * as Retention from "./retention/Retention.ts";
import type { ApnsTransport } from "./push/apns.ts";
import * as Serve from "./tailscale/Serve.ts";
import * as Connections from "./ws/Connections.ts";
import { wsRoute } from "./ws/route.ts";

export interface AppDependencies {
  readonly transport: Layer.Layer<Bridge.BridgeTransportService>;
  /** Apple's push API; tests pass a fake. */
  readonly apns?: ApnsTransport;
}

const makeServices = (config: GatewayConfigShape, deps: AppDependencies) => {
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const remoteDb = openDatabase(join(config.dataDir, "remote.db"), REMOTE_MIGRATIONS);
  const activityDb = openDatabase(join(config.dataDir, "activity.db"), ACTIVITY_MIGRATIONS);

  const core = Layer.mergeAll(
    Layer.succeed(GatewayConfig, config),
    ActivityLog.layer(activityDb),
    Store.layer(remoteDb),
    Connections.layer,
    deps.transport,
  );
  const bridged = Bridge.layer.pipe(Layer.provideMerge(core));
  const authed = Auth.layer(config.ownerLogin).pipe(Layer.provideMerge(bridged));
  const dropped = DropStore.layer(remoteDb).pipe(Layer.provideMerge(authed));
  const lanned = Lan.layer.pipe(Layer.provideMerge(dropped));
  const evented = EventLog.layer(activityDb).pipe(Layer.provideMerge(lanned));
  const services = Layer.mergeAll(
    Hubs.layer,
    CommandService.layer,
    Serve.layer,
    ClipStore.layer(remoteDb),
    FsService.layer,
    TerminalService.layer,
    deps.apns === undefined ? Push.layer(remoteDb) : Push.layer(remoteDb, deps.apns),
  ).pipe(Layer.provideMerge(evented));
  const ready = Layer.effectDiscard(
    Effect.gen(function* () {
      const bridge = yield* Bridge.Bridge;
      yield* bridge.send({ t: "hello", v: 1 });
    }),
  );
  return Layer.mergeAll(Admin.layer, ready, Retention.layer(remoteDb)).pipe(Layer.provideMerge(services));
};

const routes = (config: GatewayConfigShape) => Layer.mergeAll(apiRoutes, dropRoutes, wsRoute, staticRoutes(config.webDir));

export const makeApp = (config: GatewayConfigShape, deps: AppDependencies) =>
  HttpRouter.serve(routes(config), { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(
      BunHttpServer.layer({
        port: config.port,
        hostname: "127.0.0.1",
        gracefulShutdownTimeout: "2 seconds",
        idleTimeout: 120,
        websocket: { idleTimeout: 30, perMessageDeflate: false, maxPayloadLength: MAX_FRAME_BYTES },
      }),
    ),
    Layer.provide(makeServices(config, deps)),
  );
