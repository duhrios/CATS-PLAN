import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OperatorSettingsPage } from "./operator-settings";

const {
  hideNativeMovementAlert,
  nativeAlertEventListener,
  onNativeMovementAlertEvent,
  playOperatorAlert,
  probeNativeMovementAlert,
  readOperatorSettings,
  showNativeMovementAlert,
  updateCampusSettings,
} = vi.hoisted(() => ({
  hideNativeMovementAlert: vi.fn(),
  nativeAlertEventListener: { current: undefined as
    | ((event: { action: string; alertId: string }) => void)
    | undefined },
  onNativeMovementAlertEvent: vi.fn(),
  playOperatorAlert: vi.fn(),
  probeNativeMovementAlert: vi.fn(),
  readOperatorSettings: vi.fn(),
  showNativeMovementAlert: vi.fn(),
  updateCampusSettings: vi.fn(),
}));

vi.mock("@/lib/campus-data", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/campus-data")>(),
  useCampusData: () => ({
    campusSettings: {
      campusName: "Unidade",
      coordinatorName: "TI",
      agendaLabel: "Agenda",
      reservationsEnabled: false,
      reservationLimit: 10,
      sameDayBookingEnabled: false,
      sameDayBookingWindows: [],
      reservationFreezeEnabled: true,
      reservationFreezeHours: 24,
      sessionDurationHours: 12,
      reserveUnits: [],
    },
    updateCampusSettings,
  }),
}));

vi.mock("@/lib/operator-settings", () => ({
  operatorSettingsChangeEventName: "controle-carrinhos-operator-settings-change",
  operatorSettingsStorageKey: "controle-carrinhos-operator-settings",
  readOperatorSettings,
}));

vi.mock("@/lib/operator-audio", () => ({
  playOperatorAlert,
  subscribeToOperatorAudioErrors: vi.fn(() => () => {}),
}));

vi.mock("@/lib/native-movement-alert", () => ({
  hideNativeMovementAlert,
  onNativeMovementAlertEvent: (callback: (event: { action: string; alertId: string }) => void) => {
    nativeAlertEventListener.current = callback;
    return () => {
      nativeAlertEventListener.current = undefined;
    };
  },
  probeNativeMovementAlert,
  showNativeMovementAlert,
}));

const baseSettings = {
  volume: 70,
  vibration: true,
  tone: "classic" as const,
  notificationMode: "selection" as const,
  customToneName: "",
  customToneUrl: "",
  alarmDurationSeconds: 5,
  nativeMovementAlertEnabled: true,
};

describe("operator custom tone settings", () => {
  afterEach(() => vi.restoreAllMocks());

  beforeEach(() => {
    window.localStorage.clear();
    vi.clearAllMocks();
    updateCampusSettings.mockReset();
    readOperatorSettings.mockReturnValue(baseSettings);
    playOperatorAlert.mockReturnValue(vi.fn());
    probeNativeMovementAlert.mockResolvedValue(false);
    showNativeMovementAlert.mockResolvedValue(false);
    hideNativeMovementAlert.mockResolvedValue(undefined);
    nativeAlertEventListener.current = undefined;
  });

  it("lets TI enable shared Chromebook reserve requests", () => {
    render(<OperatorSettingsPage />);

    const toggle = screen.getByTestId("toggle-operator-reservations-enabled");
    expect(toggle).toHaveTextContent("Desativada");
    fireEvent.click(toggle);

    expect(updateCampusSettings).toHaveBeenCalledWith(expect.objectContaining({
      reservationsEnabled: true,
      reservationLimit: 10,
    }));
  });

  it("uses a styled file picker and saves a selected audio file", async () => {
    render(<OperatorSettingsPage />);

    const fileInput = screen.getByTestId("input-custom-tone-file");
    const openFilePicker = vi.spyOn(fileInput, "click");
    expect(screen.getByTestId("button-select-custom-tone")).toHaveTextContent(
      "Escolher arquivo",
    );
    expect(fileInput).toHaveClass("sr-only");
    fireEvent.click(screen.getByTestId("button-select-custom-tone"));
    expect(openFilePicker).toHaveBeenCalledOnce();

    fireEvent.change(fileInput, {
      target: {
        files: [new File(["audio"], "aviso.wav", { type: "audio/wav" })],
      },
    });

    await waitFor(() => {
      const saved = JSON.parse(
        window.localStorage.getItem("controle-carrinhos-operator-settings") ??
          "{}",
      );
      expect(saved.customToneName).toBe("aviso.wav");
      expect(saved.customToneUrl).toMatch(/^data:audio\/wav;base64,/);
    });

    expect(screen.getByTestId("button-select-custom-tone")).toHaveTextContent(
      "Trocar arquivo",
    );
    expect(screen.getAllByText("aviso.wav")).toHaveLength(2);
    expect(screen.getByTestId("button-remove-custom-tone")).toBeInTheDocument();
  });

  it("removes the selected file and returns to a built-in tone", () => {
    readOperatorSettings.mockReturnValue({
      ...baseSettings,
      tone: "custom",
      customToneName: "aviso.wav",
      customToneUrl: "data:audio/wav;base64,YXVkaW8=",
    });
    render(<OperatorSettingsPage />);

    fireEvent.click(screen.getByTestId("button-remove-custom-tone"));

    const saved = JSON.parse(
      window.localStorage.getItem("controle-carrinhos-operator-settings") ??
        "{}",
    );
    expect(saved).toMatchObject({
      tone: "classic",
      customToneName: "",
      customToneUrl: "",
    });
    expect(screen.queryByText("aviso.wav")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("button-remove-custom-tone"),
    ).not.toBeInTheDocument();
  });

  it("shows a clear error for a non-audio file", () => {
    render(<OperatorSettingsPage />);

    fireEvent.change(screen.getByTestId("input-custom-tone-file"), {
      target: {
        files: [
          new File(["not audio"], "document.pdf", { type: "application/pdf" }),
        ],
      },
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Selecione um arquivo de áudio válido.",
    );
  });

  it("explains the audio file size limit", () => {
    render(<OperatorSettingsPage />);

    fireEvent.change(screen.getByTestId("input-custom-tone-file"), {
      target: {
        files: [
          new File(["x".repeat(2_000_001)], "grande.wav", {
            type: "audio/wav",
          }),
        ],
      },
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "O arquivo excede o limite de 2 MB.",
    );
  });

  it("shows movement reminder settings when embedded in administrator settings", () => {
    render(<OperatorSettingsPage embedded />);

    expect(screen.getByText("Lembretes de movimentação")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /testar som/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Testar Tela" })).toBeInTheDocument();
    expect(screen.getByTestId("button-cancel-test-alert")).toBeDisabled();
  });

  it("saves the Windows alert preference and announces the change", () => {
    const dispatchEvent = vi.spyOn(window, "dispatchEvent");
    render(<OperatorSettingsPage embedded />);

    fireEvent.click(
      screen.getByRole("checkbox", { name: /usar tela de alertas do windows/i }),
    );

    const saved = JSON.parse(
      window.localStorage.getItem("controle-carrinhos-operator-settings") ??
        "{}",
    );
    expect(saved.nativeMovementAlertEnabled).toBe(false);
    expect(dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "controle-carrinhos-operator-settings-change",
      }),
    );
  });

  it("previews the movement alarm screen in the app when the native host is unavailable", async () => {
    render(<OperatorSettingsPage embedded />);

    fireEvent.click(screen.getByRole("button", { name: "Testar Tela" }));

    const preview = await screen.findByRole("alertdialog");
    expect(preview).toHaveTextContent(
      "Prévia de tela. Nenhuma movimentação será registrada.",
    );
    expect(preview).toHaveClass("h-[350px]", "max-w-[456px]");
    expect(screen.getByText("10:20–11:05")).toHaveClass("whitespace-nowrap");
    expect(preview).toHaveTextContent("Carrinho A");
    expect(preview.parentElement?.parentElement).toBe(document.body);
    expect(playOperatorAlert).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Movimentar" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(playOperatorAlert).not.toHaveBeenCalled();
    expect(probeNativeMovementAlert).toHaveBeenCalledOnce();
    expect(showNativeMovementAlert).not.toHaveBeenCalled();
  });

  it("uses only the in-app preview when Windows alerts are disabled", async () => {
    readOperatorSettings.mockReturnValue({
      ...baseSettings,
      nativeMovementAlertEnabled: false,
    });
    probeNativeMovementAlert.mockResolvedValue(true);
    render(<OperatorSettingsPage embedded />);

    fireEvent.click(screen.getByRole("button", { name: "Testar Tela" }));

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Prévia de tela. Nenhuma movimentação será registrada.",
    );
    expect(probeNativeMovementAlert).not.toHaveBeenCalled();
    expect(showNativeMovementAlert).not.toHaveBeenCalled();
  });

  it("opens the Windows alert preview when the native host is installed", async () => {
    probeNativeMovementAlert.mockResolvedValue(true);
    showNativeMovementAlert.mockResolvedValue(true);
    render(<OperatorSettingsPage embedded />);

    fireEvent.click(screen.getByRole("button", { name: "Testar Tela" }));

    await waitFor(() => expect(showNativeMovementAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        cart: "Carrinho A",
        start: "10:20",
        end: "11:05",
        className: "7º ano A",
        room: "Sala 12",
        teacher: "Professora Ana",
        actor: "Operador de teste",
        isEarlyReminder: false,
        queueIndex: 1,
        queueCount: 1,
      }),
    ));
    const [{ id }] = showNativeMovementAlert.mock.calls[0];
    expect(id).toBeLessThan(0);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("button-cancel-test-alert"));

    expect(hideNativeMovementAlert).toHaveBeenCalledWith(String(id));
    expect(playOperatorAlert).not.toHaveBeenCalled();
  });

  it("falls back to the in-app preview if the native alert cannot be displayed", async () => {
    probeNativeMovementAlert.mockResolvedValue(true);
    showNativeMovementAlert.mockResolvedValue(false);
    render(<OperatorSettingsPage embedded />);

    fireEvent.click(screen.getByRole("button", { name: "Testar Tela" }));

    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Prévia de tela. Nenhuma movimentação será registrada.",
    );
    const [{ id }] = showNativeMovementAlert.mock.calls[0];
    expect(hideNativeMovementAlert).toHaveBeenCalledWith(String(id));
  });

  it("keeps the sound test separate from the screen preview", () => {
    render(<OperatorSettingsPage embedded />);

    fireEvent.click(screen.getByRole("button", { name: "Testar som" }));

    expect(playOperatorAlert).toHaveBeenCalledWith(baseSettings, 2);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("stops a test alert when cancel is clicked", () => {
    const stopAlert = vi.fn();
    playOperatorAlert.mockReturnValue(stopAlert);
    render(<OperatorSettingsPage embedded />);

    fireEvent.click(screen.getByRole("button", { name: "Testar som" }));
    const cancelButton = screen.getByTestId("button-cancel-test-alert");
    expect(cancelButton).toBeEnabled();

    fireEvent.click(cancelButton);

    expect(stopAlert).toHaveBeenCalledOnce();
    expect(cancelButton).toBeDisabled();
  });
});
