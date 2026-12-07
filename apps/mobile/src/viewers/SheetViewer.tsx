import { LegendList } from "@legendapp/list/react-native";
import type { File } from "expo-file-system";
import { useEffect, useMemo, useState } from "react";
import { type LayoutChangeEvent, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";

import { readWorkbook } from "../lib/preview.ts";
import { SHEET_ROWS, type SheetRows, type Workbook } from "../lib/sheet.ts";
import { Txt } from "../kit/Text.tsx";
import { Empty } from "../kit/parts.tsx";
import { useTheme } from "../kit/theme.ts";

type Book = { readonly _tag: "loading" } | { readonly _tag: "failed"; readonly message: string } | { readonly _tag: "loaded"; readonly book: Workbook };

const ROW = 30;
const GUTTER = 40;
const CHAR = 7.4;
const MIN_WIDTH = 56;
const MAX_WIDTH = 220;
/** Rows looked at to size the columns. */
const SAMPLE = 200;

/** A column wide enough for its longest value, within limits. `char` is the font's average character width; Markdown tables size theirs the same way. */
export const columnWidth = (longest: number, char = CHAR): number => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest * char + 16)));

/** Each column as wide as its longest value in the first rows. */
const widthsOf = (sheet: SheetRows): ReadonlyArray<{ readonly id: number; readonly width: number }> =>
  Array.from({ length: sheet.columns }, (_, id) => ({ id, width: columnWidth(Math.max(0, ...sheet.rows.slice(0, SAMPLE).map((row) => (row[id] ?? "").length))) }));

const keyOf = (_row: ReadonlyArray<string>, index: number): string => String(index);

/** One sheet as a grid: row numbers on the left, every cell on one line. Scrolls both ways. */
function Grid({ sheet, bottom }: { readonly sheet: SheetRows; readonly bottom: number }) {
  const theme = useTheme();
  const widths = useMemo(() => widthsOf(sheet), [sheet]);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const width = GUTTER + widths.reduce((sum, column) => sum + column.width, 0);
  const measure = (event: LayoutChangeEvent) => setBox({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height });
  if (sheet.rows.length === 0) return <Empty icon="gridFour" title="Empty" />;
  // The list mounts once its height is known: started at zero, it lays the rows out too low.
  return (
    <View style={styles.fill} onLayout={measure}>
      {box.height === 0 ? null : (
        // Scrolls sideways only when it has to, so a narrow sheet still swipes to the next file.
        <ScrollView horizontal nestedScrollEnabled scrollEnabled={width > box.width} showsHorizontalScrollIndicator={false}>
          <View style={{ width, height: box.height }}>
            <LegendList
              data={sheet.rows}
              keyExtractor={keyOf}
              getFixedItemSize={() => ROW}
              estimatedItemSize={ROW}
              renderItem={({ item, index }) => (
                <View style={[styles.row, { borderColor: theme.line }]}>
                  <Txt variant="footnote" tone="text3" style={{ ...styles.cell, width: GUTTER }}>
                    {String(index + 1)}
                  </Txt>
                  {widths.map((column) => (
                    <Txt key={column.id} variant="footnote" tone="text2" lines={1} style={{ ...styles.cell, ...styles.border, borderColor: theme.line, width: column.width }}>
                      {item[column.id] ?? ""}
                    </Txt>
                  ))}
                </View>
              )}
              ListFooterComponent={
                <View style={{ paddingBottom: bottom }}>
                  {sheet.cut ? (
                    <Txt variant="footnote" tone="text3" style={styles.note}>
                      {`Showing the first ${SHEET_ROWS.toLocaleString()} rows and 60 columns`}
                    </Txt>
                  ) : null}
                </View>
              }
              style={styles.fill}
            />
          </View>
        </ScrollView>
      )}
    </View>
  );
}

/** A spreadsheet: a tab per sheet when there's more than one, then the picked sheet as a grid. */
export function SheetViewer({ file, bottom }: { readonly file: File; readonly bottom: number }) {
  const [book, setBook] = useState<Book>({ _tag: "loading" });
  const [picked, setPicked] = useState(0);

  useEffect(() => {
    let gone = false;
    readWorkbook(file)
      .then((read) => !gone && setBook({ _tag: "loaded", book: read }))
      .catch((cause: unknown) => !gone && setBook({ _tag: "failed", message: cause instanceof Error ? cause.message : "This file didn't open" }));
    return () => {
      gone = true;
    };
  }, [file]);

  const sheet = useMemo(() => (book._tag === "loaded" ? book.book.sheet(picked) : null), [book, picked]);

  if (book._tag === "loading") return <Empty icon="hourglassMedium" title="Opening" />;
  if (book._tag === "failed") return <Empty icon="warningCircle" title="Can't show this file" detail={book.message} />;
  return (
    <View style={styles.fill}>
      {book.book.names.length > 1 ? (
        // Sheet names are unique within a workbook, so each tab is keyed by its name.
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs} accessibilityRole="tablist">
          {book.book.names.map((name, index) => (
            <Pressable key={name} onPress={() => setPicked(index)} accessibilityRole="tab" accessibilityState={{ selected: index === picked }} hitSlop={6}>
              <Txt variant="label" tone={index === picked ? "text" : "text3"}>
                {name}
              </Txt>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {sheet === null ? null : <Grid key={picked} sheet={sheet} bottom={bottom} />}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  tabs: { gap: 18, paddingHorizontal: 16, paddingBottom: 12 },
  row: { flexDirection: "row", height: ROW, borderBottomWidth: StyleSheet.hairlineWidth },
  cell: { paddingHorizontal: 8, fontSize: 13, lineHeight: ROW, fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }) },
  border: { borderLeftWidth: StyleSheet.hairlineWidth },
  note: { paddingHorizontal: 16, paddingTop: 12 },
});
