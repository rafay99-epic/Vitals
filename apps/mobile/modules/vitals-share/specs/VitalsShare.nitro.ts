import type { HybridObject } from "react-native-nitro-modules";

/** One file a native recent query found. Times are epoch ms. */
export interface NativeEntry {
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly modifiedAt: number;
}

export interface NativePage {
  readonly entries: NativeEntry[];
  readonly more: boolean;
}

export interface PhotosPage {
  readonly entries: NativeEntry[];
  readonly more: boolean;
  readonly total: number;
}

export type PhotosAccess = "full" | "limited" | "ask" | "denied";
export type FolderRole = "downloads" | "documents" | "other";
export type RecentKind = "photos" | "screenshots" | "documents";
export type PhotosKind = "photos" | "screenshots" | "all";

/** A folder picked in Files on iPhone, readable through its bookmark. */
export interface SharedFolder {
  readonly id: string;
  readonly role: FolderRole;
  readonly name: string;
  readonly path: string;
}

/** A folder's visible entries as parallel arrays. Times are epoch ms. */
export interface NativeListing {
  readonly names: string[];
  /** 1 for a folder, 0 for a file. Not boolean[]: Nitro 0.37 can't carry a bool array inside a struct on Android. */
  readonly dirs: number[];
  readonly sizes: number[];
  readonly times: number[];
}

/** Part of a file as base64: `read` bytes of a `total`-byte file. */
export interface NativeChunk {
  readonly data: string;
  readonly read: number;
  readonly total: number;
}

/** A photo copied out of PhotoKit into a file this app can read. */
export interface ExportedPhoto {
  readonly uri: string;
  readonly name: string;
  readonly size: number;
}

/** Reading files and drawing PDF pages off the JS thread, on both platforms. */
export interface VitalsFiles extends HybridObject<{ ios: "swift"; android: "kotlin" }> {
  list(path: string): Promise<NativeListing>;
  readChunk(path: string, offset: number, length: number): Promise<NativeChunk>;
  /** Each page's height over its width. */
  pdfPages(path: string): Promise<number[]>;
  /** A `file://` PNG of one page, `width` pixels wide. */
  pdfPage(path: string, index: number, width: number): Promise<string>;
  pdfClose(): Promise<void>;
}

/** The Android half: background serving, MediaStore recents, thumbnails, battery limits. */
export interface VitalsShareAndroid extends HybridObject<{ android: "kotlin" }> {
  /** Starts the link service and a headless task that keeps JS running while the app is closed. */
  start(): Promise<boolean>;
  stop(): Promise<void>;
  /** The link notification's title and line, e.g. the Mac's name and "Connected over Wi-Fi". */
  update(title: string, text: string): void;
  /** Called when the link service stops on its own (Disconnect in the notification, Android). */
  onLinkStopped(listener: () => void): void;
  recent(kind: RecentKind, offset: number, limit: number): Promise<NativePage>;
  thumbnail(path: string, px: number): Promise<string | undefined>;
  toBack(): Promise<boolean>;
  /** All files access; undefined before Android 11. */
  fullStorage(): boolean | undefined;
  /** Opens Vitals' own All files access switch. False when it couldn't. */
  openFullStorage(): Promise<boolean>;
  /** Whether Android leaves Vitals out of its battery limits. */
  unrestricted(): boolean;
  /** Shows Android's prompt to lift those limits. False when it couldn't. */
  askUnrestricted(): Promise<boolean>;
  /** Holds the CPU awake for `ms`, restarting the clock each call. */
  stayAwake(ms: number): void;
}

/** The iPhone half: PhotoKit and folders picked in Files. */
export interface VitalsShareIos extends HybridObject<{ ios: "swift" }> {
  photosAccess(): Promise<PhotosAccess>;
  askPhotos(): Promise<PhotosAccess>;
  photos(kind: PhotosKind, offset: number, limit: number): Promise<PhotosPage>;
  thumbnail(path: string, px: number): Promise<string | undefined>;
  exportPhoto(path: string): Promise<ExportedPhoto>;
  folders(): Promise<SharedFolder[]>;
  pickFolder(role: FolderRole): Promise<SharedFolder | undefined>;
  removeFolder(id: string): Promise<void>;
}
