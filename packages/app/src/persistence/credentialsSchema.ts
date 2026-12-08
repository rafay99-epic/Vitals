import { DeviceId, LanEndpoint, LanKey, LanTls, MacInfo, Scope } from "@vitals/contracts";
import * as Schema from "effect/Schema";

export const Credentials = Schema.Struct({
  baseUrl: Schema.NullOr(Schema.String),
  token: Schema.NullOr(Schema.String),
  deviceId: DeviceId,
  scopes: Schema.Array(Scope),
  pairedAt: Schema.Number,
  macKey: Schema.optional(Schema.NullOr(LanKey)),
  lan: Schema.optional(Schema.Array(LanEndpoint)),
  owner: Schema.optional(Schema.NullOr(Schema.String)),
  lanBound: Schema.optional(Schema.Boolean),
  builtInTailscale: Schema.optional(Schema.Boolean),
  tls: Schema.optional(LanTls),
  /** The Mac as it last introduced itself, so its name shows before the connection is up. */
  mac: Schema.optional(MacInfo),
});
export type Credentials = typeof Credentials.Type;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Credentials));

export const decodeCredentials = (raw: string | null): Credentials | null => {
  if (raw === null) return null;
  const decoded = decode(raw);
  return decoded._tag === "Some" ? decoded.value : null;
};
