import type { HybridView, HybridViewMethods, HybridViewProps } from "react-native-nitro-modules";

export interface TerminalTheme {
  readonly background: string;
  readonly foreground: string;
  readonly cursor: string;
  readonly palette: string[];
}

export interface TerminalProps extends HybridViewProps {
  fontSize: number;
  theme: TerminalTheme;
  /** Bytes the terminal wants sent to the shell: typing, and its own replies to queries. */
  onInput: (data: string) => void;
  onResize: (cols: number, rows: number) => void;
}

export interface TerminalMethods extends HybridViewMethods {
  feed(data: string): void;
  reset(): void;
  scrollToBottom(): void;
  focus(): void;
  blur(): void;
}

/** A ghostty-vt terminal drawn natively (Android only). */
export type VitalsTerminal = HybridView<TerminalProps, TerminalMethods, { android: "kotlin" }>;
