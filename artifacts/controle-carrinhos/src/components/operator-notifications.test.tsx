import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OperatorNotifications } from "./operator-notifications";

const mocks = vi.hoisted(() => ({
  useCampusData: vi.fn(),
  useNotificationSettings: vi.fn(),
  getAuthenticatedRole: vi.fn(),
  getAuthenticatedSession: vi.fn(),
  onAuthenticatedSessionChange: vi.fn(() => () => {}),
  updateMovementStatus: vi.fn(),
  markMovementNotAttended: vi.fn(),
  assignMobileAntenna: vi.fn(),
  playOperatorAlert: vi.fn(),
  stopAlarm: vi.fn(),
  readOperatorSettings: vi.fn(),
  operatorSettingsChangeEventName: "controle-carrinhos-operator-settings-change",
  operatorSettingsStorageKey: "controle-carrinhos-operator-settings",
  showBrowserNotification: vi.fn(async () => true),
  probeNativeMovementAlert: vi.fn(async () => false),
  showNativeMovementAlert: vi.fn(async () => false),
  hideNativeMovementAlert: vi.fn(async () => {}),
  nativeAlertEventListener: undefined as
    | ((event: { action: string; alertId: string }) => void)
    | undefined,
}));

vi.mock("@/lib/campus-data", () => ({
  movementChangeEventName: "campus-movement-change",
  movementStorageKey: "campus-movement-storage",
  syncChannelName: "campus-sync",
  hasFixedWifiCoverage: () => true,
  isReservationInProgress: () => true,
  useCampusData: mocks.useCampusData,
}));

vi.mock("@/lib/auth-session", () => ({
  getAuthenticatedRole: mocks.getAuthenticatedRole,
  getAuthenticatedSession: mocks.getAuthenticatedSession,
  onAuthenticatedSessionChange: mocks.onAuthenticatedSessionChange,
}));

vi.mock("@/lib/notification-settings", () => ({
  useNotificationSettings: mocks.useNotificationSettings,
}));

vi.mock("@/lib/browser-notifications", () => ({
  openSyncChannel: () => null,
  showBrowserNotification: mocks.showBrowserNotification,
}));

vi.mock("@/lib/native-movement-alert", () => ({
  probeNativeMovementAlert: mocks.probeNativeMovementAlert,
  showNativeMovementAlert: mocks.showNativeMovementAlert,
  hideNativeMovementAlert: mocks.hideNativeMovementAlert,
  onNativeMovementAlertEvent: (callback: (event: { action: string; alertId: string }) => void) => {
    mocks.nativeAlertEventListener = callback;
    return () => {
      mocks.nativeAlertEventListener = undefined;
    };
  },
}));

vi.mock("@/lib/movement-notifications", () => ({
  isNewTeacherMovementRequest: () => false,
}));

vi.mock("@/lib/operator-audio", () => ({
  enableOperatorAudio: vi.fn(async () => {}),
  playOperatorAlert: mocks.playOperatorAlert,
  subscribeToOperatorAudioErrors: vi.fn(() => () => {}),
}));

vi.mock("@/lib/operator-settings", () => ({
  operatorSettingsChangeEventName: mocks.operatorSettingsChangeEventName,
  operatorSettingsStorageKey: mocks.operatorSettingsStorageKey,
  readOperatorSettings: mocks.readOperatorSettings,
}));

const reservation = {
  id: 700,
  teacher: "Ana Souza",
  segment: "Fundamental 2",
  subject: "Ciências",
  className: "7º ano A",
  room: "Sala 12",
  period: "Manhã",
  date: "2026-11-25",
  start: "15:20",
  end: "16:05",
  cart: "Carrinho A",
  status: "Aguardando",
  kind: "Aula",
  quantity: 1,
} as const;

const loadedNotificationSettings = {
  settings: {
    ti: { "movement-audio": true, "movement-request": true },
  },
  loading: false,
  error: "",
};
const defaultMovementSettings = {
  autoComplete: true,
  alertIntervalMinutes: 10,
  alertRepeat: 4,
  earlyWarningEnabled: true,
  earlyWarningMinutes: 10,
  fullscreenReminderEnabled: true,
};
const defaultCampusData = {
  reservations: [reservation],
  movements: [],
  movementSettings: defaultMovementSettings,
  updateMovementStatus: mocks.updateMovementStatus,
  markMovementNotAttended: mocks.markMovementNotAttended,
  wifiRooms: [],
  wifiPoints: [],
  assignMobileAntenna: mocks.assignMobileAntenna,
};

describe("global movement reminder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 25, 15, 20, 0));
    mocks.getAuthenticatedRole.mockReturnValue("operator");
    mocks.getAuthenticatedSession.mockReturnValue({
      role: "operator",
      name: "Rafael TI",
    });
    mocks.onAuthenticatedSessionChange.mockReturnValue(() => {});
    mocks.useNotificationSettings.mockReturnValue(loadedNotificationSettings);
    mocks.readOperatorSettings.mockReturnValue({
      volume: 55,
      vibration: false,
      tone: "double",
      notificationMode: "selection",
      customToneName: "",
      customToneUrl: "",
      alarmDurationSeconds: 8,
      nativeMovementAlertEnabled: true,
    });
    mocks.playOperatorAlert.mockReturnValue(mocks.stopAlarm);
    mocks.probeNativeMovementAlert.mockResolvedValue(false);
    mocks.showNativeMovementAlert.mockResolvedValue(false);
    mocks.nativeAlertEventListener = undefined;
    mocks.useCampusData.mockReturnValue(defaultCampusData);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("highlights the app icon and title while a movement alert is active", async () => {
    const originalTitle = document.title;
    const originalIcons = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'),
      (link) => link.href,
    );
    render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(document.title).toContain("Alerta de movimentação");
    expect(
      document.querySelector<HTMLLinkElement>('link[rel~="icon"]')?.href,
    ).toContain("brand-logo-alert.svg");

    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(document.title).toBe(originalTitle);
    expect(
      Array.from(
        document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'),
        (link) => link.href,
      ),
    ).toEqual(originalIcons);
  });

  it("switches to the in-app alert when native alerts are disabled", async () => {
    mocks.probeNativeMovementAlert.mockResolvedValue(true);
    mocks.showNativeMovementAlert.mockResolvedValue(true);
    const settings = {
      volume: 55,
      vibration: false,
      tone: "double",
      notificationMode: "selection",
      customToneName: "",
      customToneUrl: "",
      alarmDurationSeconds: 8,
      nativeMovementAlertEnabled: true,
    };
    mocks.readOperatorSettings.mockReturnValue(settings);
    render(<OperatorNotifications />);

    await waitFor(() =>
      expect(mocks.showNativeMovementAlert).toHaveBeenCalledOnce(),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    mocks.readOperatorSettings.mockReturnValue({
      ...settings,
      nativeMovementAlertEnabled: false,
    });
    act(() => {
      window.dispatchEvent(
        new Event("controle-carrinhos-operator-settings-change"),
      );
    });

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.hideNativeMovementAlert).toHaveBeenCalledWith("700");
  });

  it("pulses the installed app badge while an alert is waiting", async () => {
    const setAppBadge = vi.fn().mockResolvedValue(undefined);
    const clearAppBadge = vi.fn().mockResolvedValue(undefined);
    const originalSetAppBadge = Object.getOwnPropertyDescriptor(navigator, "setAppBadge");
    const originalClearAppBadge = Object.getOwnPropertyDescriptor(navigator, "clearAppBadge");
    Object.defineProperty(navigator, "setAppBadge", {
      configurable: true,
      value: setAppBadge,
    });
    Object.defineProperty(navigator, "clearAppBadge", {
      configurable: true,
      value: clearAppBadge,
    });
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    let view: ReturnType<typeof render> | undefined;

    try {
      view = render(<OperatorNotifications />);
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(setAppBadge).toHaveBeenCalledWith(1);

      const pulseHandler = setIntervalSpy.mock.calls
        .filter(([, delay]) => delay === 1000)
        .at(-1)?.[0];
      expect(typeof pulseHandler).toBe("function");
      act(() => {
        if (typeof pulseHandler === "function") pulseHandler();
      });

      expect(clearAppBadge).toHaveBeenCalledOnce();
    } finally {
      view?.unmount();
      setIntervalSpy.mockRestore();
      if (originalSetAppBadge) {
        Object.defineProperty(navigator, "setAppBadge", originalSetAppBadge);
      } else {
        Reflect.deleteProperty(navigator, "setAppBadge");
      }
      if (originalClearAppBadge) {
        Object.defineProperty(navigator, "clearAppBadge", originalClearAppBadge);
      } else {
        Reflect.deleteProperty(navigator, "clearAppBadge");
      }
    }
  });

  it("sends a Windows notification for due movement alarms", async () => {
    render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    await waitFor(() => expect(mocks.showBrowserNotification).toHaveBeenCalledWith(
      "Alerta de movimentação",
      expect.stringContaining("Carrinho A"),
      "/operador",
      `movement-alert-${reservation.id}`,
      "/brand-logo-alert.svg",
      true,
    ));
  });

  it("uses the native window without duplicating the web alert", async () => {
    mocks.probeNativeMovementAlert.mockResolvedValue(true);
    mocks.showNativeMovementAlert.mockResolvedValue(true);
    render(<OperatorNotifications />);

    await waitFor(() =>
      expect(mocks.showNativeMovementAlert).toHaveBeenCalledWith(
        expect.objectContaining({
          id: reservation.id,
          cart: reservation.cart,
          actor: "Rafael TI",
          queueCount: 1,
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(mocks.showBrowserNotification).not.toHaveBeenCalledWith(
      "Alerta de movimentação",
      expect.any(String),
      "/operador",
      `movement-alert-${reservation.id}`,
      expect.any(String),
      true,
    );

    act(() => {
      mocks.nativeAlertEventListener?.({
        action: "acknowledge",
        alertId: String(reservation.id),
      });
    });
    expect(mocks.stopAlarm).toHaveBeenCalled();
  });

  it("keeps the web fallback and avoids duplicate notifications if the host disconnects", async () => {
    render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    await waitFor(() => expect(mocks.showBrowserNotification).toHaveBeenCalledTimes(1));
    act(() => {
      mocks.nativeAlertEventListener?.({
        action: "host-unavailable",
        alertId: String(reservation.id),
      });
    });

    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.showBrowserNotification).toHaveBeenCalledTimes(1);
  });

  it("retries the native bridge while an alarm is active", async () => {
    const setIntervalSpy = vi.spyOn(window, "setInterval");
    const view = render(<OperatorNotifications />);

    try {
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      await waitFor(() =>
        expect(
          setIntervalSpy.mock.calls.filter(([, delay]) => delay === 5000),
        ).toHaveLength(2),
      );
      const retry = setIntervalSpy.mock.calls
        .filter(([, delay]) => delay === 5000)
        .at(-1)?.[0];
      expect(typeof retry).toBe("function");

      mocks.probeNativeMovementAlert.mockResolvedValue(true);
      mocks.showNativeMovementAlert.mockResolvedValue(true);
      act(() => {
        if (typeof retry === "function") retry();
      });

      await waitFor(() =>
        expect(mocks.showNativeMovementAlert).toHaveBeenCalledOnce(),
      );
      await waitFor(() =>
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
      );
    } finally {
      view.unmount();
      setIntervalSpy.mockRestore();
    }
  });

  it("shows the compact movement reminder and immediately notifies the current alarm", async () => {
    vi.stubGlobal("Notification", { permission: "default", requestPermission: vi.fn().mockResolvedValue("granted") });
    render(<OperatorNotifications />);

    const alertDialog = await screen.findByRole("alertdialog");
    expect(alertDialog).toBeInTheDocument();
    expect(alertDialog).toHaveClass("h-[350px]", "max-w-[456px]");
    await waitFor(() => expect(mocks.showBrowserNotification).toHaveBeenCalledWith(
      "Alerta de movimentação",
      expect.stringContaining("Carrinho A"),
      "/operador",
      `movement-alert-${reservation.id}`,
      "/brand-logo-alert.svg",
      true,
    ));
    expect(screen.queryByRole("button", { name: "Ativar aviso do Windows" })).toBeNull();
  });

  it.each(["operator", "admin"] as const)(
    "renders a fixed, centered reminder for %s sessions across the app",
    async (role) => {
      mocks.getAuthenticatedRole.mockReturnValue(role);
      mocks.getAuthenticatedSession.mockReturnValue({
        role,
        name: "Rafael TI",
      });
    render(<OperatorNotifications />);

    const dialog = await screen.findByRole("alertdialog");
    const overlay = screen.getByTestId("global-movement-reminder");
    expect(overlay.parentElement).toBe(document.body);
    expect(overlay).toHaveStyle({
      position: "fixed",
      inset: "0",
      width: "100vw",
      height: "100dvh",
      alignItems: "center",
      justifyContent: "center",
    });
    expect(dialog).toHaveTextContent("15:20–16:05");
    expect(screen.getByText("15:20–16:05")).toHaveClass("whitespace-nowrap");
    await waitFor(() => {
      expect(mocks.playOperatorAlert).toHaveBeenCalledWith(
        expect.objectContaining({ volume: 55, tone: "double" }),
        4,
      );
    });
    },
  );

  it("shows only a centered OK button while the reservation is still early", async () => {
    vi.setSystemTime(new Date(2026, 10, 25, 15, 10, 0));
    render(<OperatorNotifications />);

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(
      "Para mover antes, acesse a Área do TI.",
    );
    expect(screen.getByRole("button", { name: "OK" })).toHaveClass(
      "max-w-[190px]",
    );
    expect(screen.queryByRole("button", { name: "Movimentar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Movimentação anterior" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Próxima movimentação" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(mocks.updateMovementStatus).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("shows the screen alert even when legacy settings disabled the reminder", async () => {
    mocks.useCampusData.mockReturnValue({
      ...defaultCampusData,
      movementSettings: {
        ...defaultMovementSettings,
        fullscreenReminderEnabled: false,
      },
    });

    render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    await waitFor(() => expect(mocks.playOperatorAlert).toHaveBeenCalled());
    expect(mocks.showBrowserNotification).toHaveBeenCalledWith(
      "Alerta de movimentação",
      expect.stringContaining("Carrinho A"),
      "/operador",
      `movement-alert-${reservation.id}`,
      "/brand-logo-alert.svg",
      true,
    );
  });

  it("keeps the normal movement action and acknowledges the reminder without moving", async () => {
    render(<OperatorNotifications />);
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "OK" }));

    expect(mocks.stopAlarm).toHaveBeenCalledOnce();
    expect(mocks.updateMovementStatus).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("records the operator and starts movement from a regular reminder", async () => {
    render(<OperatorNotifications />);
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Movimentar" }));

    expect(mocks.updateMovementStatus).toHaveBeenCalledWith(
      reservation.id,
      "Movendo",
      false,
      "Rafael TI",
      false,
    );
    expect(mocks.stopAlarm).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("uses the same reminder actions in classic notification mode", async () => {
    mocks.readOperatorSettings.mockReturnValue({
      notificationMode: "classic",
    });
    render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Movimentar" })).toBeInTheDocument();
  });

  it("keeps the reminder visible when sound notifications are disabled", async () => {
    mocks.useNotificationSettings.mockReturnValue({
      settings: {
        ti: { "movement-audio": false, "movement-request": true },
      },
      loading: false,
      error: "",
    });
    render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.playOperatorAlert).not.toHaveBeenCalled();
  });

  it("retries the alarm when movement-audio permission finishes loading", async () => {
    mocks.useNotificationSettings.mockReturnValue({
      ...loadedNotificationSettings,
      loading: true,
    });
    const { rerender } = render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.playOperatorAlert).not.toHaveBeenCalled();

    mocks.useNotificationSettings.mockReturnValue(loadedNotificationSettings);
    rerender(<OperatorNotifications />);

    await waitFor(() => expect(mocks.playOperatorAlert).toHaveBeenCalledOnce());
  });

  it("keeps early reminders read-only in classic notification mode", async () => {
    vi.setSystemTime(new Date(2026, 10, 25, 15, 10, 0));
    mocks.readOperatorSettings.mockReturnValue({
      notificationMode: "classic",
    });
    render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveClass(
      "max-w-[190px]",
    );
    expect(screen.queryByRole("button", { name: "Movimentar" })).toBeNull();
  });

  it.each(["operator", "admin"] as const)(
    "keeps automatic completion active for %s sessions outside the TI page",
    (role) => {
      mocks.getAuthenticatedRole.mockReturnValue(role);
      vi.setSystemTime(new Date(2026, 10, 25, 15, 30, 0));
      render(<OperatorNotifications />);

      expect(mocks.updateMovementStatus).toHaveBeenCalledWith(
        reservation.id,
        "Concluído",
        true,
      );
    },
  );

  it("does not automatically complete a movement when the setting is disabled", () => {
    vi.setSystemTime(new Date(2026, 10, 25, 15, 30, 0));
    mocks.useCampusData.mockReturnValue({
      ...defaultCampusData,
      movementSettings: {
        ...defaultMovementSettings,
        autoComplete: false,
      },
    });
    render(<OperatorNotifications />);

    expect(mocks.updateMovementStatus).not.toHaveBeenCalled();
  });
});
