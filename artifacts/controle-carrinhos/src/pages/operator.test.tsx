import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OperatorPage } from "./operator";

const mocks = vi.hoisted(() => ({
  useCampusData: vi.fn(),
  useNotificationSettings: vi.fn(),
  getAuthenticatedSession: vi.fn(),
  playOperatorAlert: vi.fn(),
  subscribeToOperatorAudioErrors: vi.fn(() => () => {}),
  enableOperatorAudio: vi.fn(async () => {}),
  updateMovementStatus: vi.fn(),
  markMovementNotAttended: vi.fn(),
  assignMobileAntenna: vi.fn(),
  releaseMobileAntenna: vi.fn(),
}));

vi.mock("@/lib/campus-data", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/campus-data")>(),
  useCampusData: mocks.useCampusData,
}));

vi.mock("@/lib/notification-settings", () => ({
  useNotificationSettings: mocks.useNotificationSettings,
}));

vi.mock("@/lib/auth-session", () => ({
  getAuthenticatedSession: mocks.getAuthenticatedSession,
  getRememberedOperatorName: () => "",
  loginWithCredentials: vi.fn(),
  rememberOperatorName: vi.fn(),
}));

vi.mock("@/lib/operator-audio", () => ({
  enableOperatorAudio: mocks.enableOperatorAudio,
  playOperatorAlert: mocks.playOperatorAlert,
  subscribeToOperatorAudioErrors: mocks.subscribeToOperatorAudioErrors,
}));

vi.mock("@/lib/room-directory", () => ({
  useRoomDirectory: () => ({ floorForRoom: () => "1º piso" }),
}));

vi.mock("wouter", () => ({
  useLocation: () => ["/operador", vi.fn()],
  Link: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
    [key: string]: unknown;
  }) => <a href={href} {...props}>{children}</a>,
}));

const reservation = {
  id: 700,
  teacher: "Ana Souza",
  segment: "Fundamental 2",
  subject: "Ciências",
  className: "7º ano A",
  room: "Sala 12",
  period: "Tarde",
  date: "2026-11-25",
  start: "15:20",
  end: "16:05",
  cart: "Carrinho A",
  status: "Aguardando",
  kind: "Aula",
  quantity: 30,
} as const;

const stopAlarm = vi.fn();
const loadedNotificationSettings = {
  settings: { ti: { "movement-audio": true } },
  loading: false,
  error: "",
};
const originalVisibilityState = Object.getOwnPropertyDescriptor(
  document,
  "visibilityState",
);

describe("operator movement alarm overlay", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 25, 15, 20, 0));
    stopAlarm.mockClear();
    mocks.playOperatorAlert.mockReturnValue(stopAlarm);
    mocks.getAuthenticatedSession.mockReturnValue({
      role: "operator",
      name: "Rafael TI",
    });
    mocks.useNotificationSettings.mockReturnValue(loadedNotificationSettings);
    mocks.useCampusData.mockReturnValue({
      reservations: [reservation],
      movements: [],
      carts: [],
      movementSettings: {
        autoComplete: true,
        alertIntervalMinutes: 10,
        alertRepeat: 4,
        earlyWarningEnabled: false,
        earlyWarningMinutes: 10,
      },
      updateMovementStatus: mocks.updateMovementStatus,
      markMovementNotAttended: mocks.markMovementNotAttended,
      wifiRooms: [],
      wifiPoints: [],
      assignMobileAntenna: mocks.assignMobileAntenna,
      releaseMobileAntenna: mocks.releaseMobileAntenna,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    if (originalVisibilityState) {
      Object.defineProperty(document, "visibilityState", originalVisibilityState);
    } else {
      Reflect.deleteProperty(document, "visibilityState");
    }
  });

  it("shows a foreground modal and plays the configured alarm even when the app is unfocused", async () => {
    window.localStorage.setItem("controle-carrinhos-operator-settings", JSON.stringify({
      volume: 55,
      vibration: false,
      tone: "double",
      notificationMode: "selection",
      customToneName: "",
      customToneUrl: "",
      alarmDurationSeconds: 8,
    }));
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    vi.spyOn(document, "hasFocus").mockReturnValue(false);

    render(<OperatorPage />);

    const alarmDialog = await screen.findByRole("alertdialog");
    expect(alarmDialog).toHaveTextContent("15:20–16:05");
    expect(alarmDialog.parentElement?.parentElement).toBe(document.body);
    expect(screen.getByText("Rafael TI")).toBeInTheDocument();
    await waitFor(() => {
      expect(mocks.playOperatorAlert).toHaveBeenCalledWith(
        expect.objectContaining({ volume: 55, tone: "double" }),
        4,
      );
    });
  });

  it("retries the sound when notification settings finish loading after the alarm appears", async () => {
    mocks.useNotificationSettings.mockReturnValue({
      ...loadedNotificationSettings,
      loading: true,
    });
    const { rerender } = render(<OperatorPage />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.playOperatorAlert).not.toHaveBeenCalled();

    mocks.useNotificationSettings.mockReturnValue(loadedNotificationSettings);
    rerender(<OperatorPage />);

    await waitFor(() => expect(mocks.playOperatorAlert).toHaveBeenCalledOnce());
  });

  it("uses the same overlay buttons in classic notification mode", async () => {
    window.localStorage.setItem("controle-carrinhos-operator-settings", JSON.stringify({
      notificationMode: "classic",
    }));
    render(<OperatorPage />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Movimentar" })).toBeInTheDocument();
  });

  it("shows the alarm overlay without sound when movement audio is disabled", async () => {
    mocks.useNotificationSettings.mockReturnValue({
      settings: { ti: { "movement-audio": false } },
      loading: false,
      error: "",
    });
    render(<OperatorPage />);

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.playOperatorAlert).not.toHaveBeenCalled();
  });

  it("makes OK stop and dismiss the alarm without changing movement status", async () => {
    render(<OperatorPage />);
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "OK" }));

    expect(stopAlarm).toHaveBeenCalledOnce();
    expect(mocks.updateMovementStatus).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("records the operator and starts cart movement from the alarm action", async () => {
    render(<OperatorPage />);
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Movimentar" }));

    expect(mocks.updateMovementStatus).toHaveBeenCalledWith(
      reservation.id,
      "Movendo",
      false,
      "Rafael TI",
      false,
    );
    expect(stopAlarm).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
