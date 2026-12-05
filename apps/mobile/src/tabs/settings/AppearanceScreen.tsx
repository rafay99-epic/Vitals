import { useStore } from "@vitals/app/state/useStore.ts";
import { View } from "react-native";

import { Choice, Screen } from "../../kit/parts.tsx";
import { type Appearance, appearance, setAppearance } from "../../kit/theme.ts";

const OPTIONS: ReadonlyArray<{ readonly value: Appearance; readonly label: string; readonly detail?: string }> = [
  { value: "system", label: "Match phone", detail: "Follows your phone's light or dark setting" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function AppearanceScreen() {
  const choice = useStore(appearance);
  return (
    <Screen>
      <View style={{ gap: 8 }} accessibilityRole="radiogroup">
        {OPTIONS.map((option) => (
          <Choice key={option.value} label={option.label} detail={option.detail} on={choice === option.value} onPress={() => setAppearance(option.value)} />
        ))}
      </View>
    </Screen>
  );
}
