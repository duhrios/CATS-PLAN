const operatorSettingsStorageKey = "controle-carrinhos-operator-settings";

export type OperatorSettings = {
  volume: number;
  vibration: boolean;
  tone: "classic" | "double" | "soft" | "custom";
  notificationMode: "selection" | "classic";
  customToneName: string;
  customToneUrl: string;
  alarmDurationSeconds: number;
};

const defaultOperatorSettings: OperatorSettings = {
  volume: 70,
  vibration: true,
  tone: "classic",
  notificationMode: "selection",
  customToneName: "",
  customToneUrl: "",
  alarmDurationSeconds: 5,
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
      alarmDurationSeconds: Math.max(
        5,
        Number(parsed.alarmDurationSeconds ?? 5),
      ),
    };
  } catch {
    return defaultOperatorSettings;
  }
};
