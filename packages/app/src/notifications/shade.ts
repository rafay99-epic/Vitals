import * as Notifications from "expo-notifications";

/** Which notifications in the shade are about one thing: by identifier, or by the data the Mac's push carries. */
export type ShadeMatch = (identifier: string, data: Readonly<Record<string, unknown>>) => boolean;

const presented = async (match: ShadeMatch): Promise<ReadonlyArray<Notifications.Notification>> =>
  (await Notifications.getPresentedNotificationsAsync()).filter((item) => match(item.request.identifier, item.request.content.data ?? {}));

/** Whether the shade already shows it, say because the Mac pushed it while Vitals was closed. If the shade can't be read, it posts. */
export const inShade = async (match: ShadeMatch): Promise<boolean> => (await presented(match).catch(() => [])).length > 0;

/** Takes it out of the shade, whether Vitals posted it or the Mac pushed it. Rejects when the shade can't be read, so callers retry. */
export const clearFromShade = async (match: ShadeMatch): Promise<void> => {
  await Promise.all((await presented(match)).map((item) => Notifications.dismissNotificationAsync(item.request.identifier)));
};
