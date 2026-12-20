import type { Alert, AlertRuleKind } from "@vitals/contracts";

/** Plain-language names for alert rules, the same in the app and in the notification shade. */
export const ALERT_TITLE: Record<AlertRuleKind, string> = {
  memoryPressure: "Memory is full",
  swapGrowth: "Memory on disk keeps growing",
  cpuSaturated: "CPU is maxed out",
  agentOverload: "Too many agents",
  emulatorStack: "Emulators short on memory",
  thermal: "Mac is slowing itself to cool down",
  overheat: "Mac is running hot",
};

/** What the memory rule is called when it fires at Tight, and what a Tight (not yet Full) memory alert is called. */
export const MEMORY_TIGHT = "Memory is tight";

/** One open alert's name. The Mac raises the memory rule as a warning while memory is tight and as critical once it is full. */
export const alertTitle = (alert: Pick<Alert, "rule" | "severity">): string => (alert.rule === "memoryPressure" && alert.severity === "warning" ? MEMORY_TIGHT : ALERT_TITLE[alert.rule]);
