export const operatorSettingsStorageKey = "controle-carrinhos-operator-settings";
export const operatorSettingsChangeEventName =
  "controle-carrinhos-operator-settings-change";

export type OperatorSettings = {
  volume: number;
  vibration: boolean;
  tone: "classic" | "double" | "soft" | "custom";
  notificationMode: "selection" | "classic";
  customToneName: string;
  customToneUrl: string;
  alarmDurationSeconds: number;
  nativeMovementAlertEnabled: boolean;
};

const defaultOperatorSettings: OperatorSettings = {
  volume: 70,
  vibration: true,
  tone: "classic",
  notificationMode: "selection",
  customToneName: "",
  customToneUrl: "",
  alarmDurationSeconds: 5,
  nativeMovementAlertEnabled: true,
};

export const readOperatorSettings = (): OperatorSettings => {
  if (typeof window === "undefined") return defaultOperatorSettings;
  try {
    const saved = window.localStorage.getItem(operatorSettingsStorageKey);
    if (!saved) return defaultOperatorSettings;
    const parsed = JSON.parse(saved) as Partial<OperatorSettings>;
    return {
      ...defaultOperatorSettings,
      ...parsed,
      notificationMode:
        parsed.notificationMode === "classic" ? "classic" : "selection",
      nativeMovementAlertEnabled:
        parsed.nativeMovementAlertEnabled !== false,
      alarmDurationSeconds: Math.max(
        5,
        Number(parsed.alarmDurationSeconds ?? 5),
      ),
    };
  } catch {
    return defaultOperatorSettings;
  }
};
