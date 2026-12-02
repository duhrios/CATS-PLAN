import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  showBrowserNotification: vi.fn(async () => true),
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

vi.mock("@/lib/movement-notifications", () => ({
  isNewTeacherMovementRequest: () => false,
}));

vi.mock("@/lib/operator-audio", () => ({
  enableOperatorAudio: vi.fn(async () => {}),
  playOperatorAlert: mocks.playOperatorAlert,
  subscribeToOperatorAudioErrors: vi.fn(() => () => {}),
}));

vi.mock("@/lib/operator-settings", () => ({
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
    });
    mocks.playOperatorAlert.mockReturnValue(mocks.stopAlarm);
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

  it("lets staff enable desktop alerts and immediately notifies the current alarm", async () => {
    const requestPermission = vi.fn().mockResolvedValue("granted");
    vi.stubGlobal("Notification", { permission: "default", requestPermission });
    render(<OperatorNotifications />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ativar aviso do Windows" }));

    await waitFor(() => expect(requestPermission).toHaveBeenCalledOnce());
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

  it("hides the global reminder when the administrator disables it", async () => {
    mocks.useCampusData.mockReturnValue({
      ...defaultCampusData,
      movementSettings: {
        ...defaultMovementSettings,
        fullscreenReminderEnabled: false,
      },
    });

    render(<OperatorNotifications />);

    await waitFor(() => expect(mocks.playOperatorAlert).toHaveBeenCalled());
    expect(screen.queryByRole("alertdialog")).toBeNull();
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
