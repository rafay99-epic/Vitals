import type { PushTarget } from "@vitals/contracts";

export const pushTarget: Omit<PushTarget, "token"> | null = null;

export const devicePushToken = async (): Promise<string | null> => null;
