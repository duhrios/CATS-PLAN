import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigurationPage } from "./configuration";

const {
  resetData,
  updateCampusSettings,
  updateMovementSettings,
  verifySuperAdminCredentials,
  loadTeacherReserveRequestsVisible,
  saveTeacherReserveRequestsVisible,
} = vi.hoisted(() => ({
  resetData: vi.fn(),
  updateCampusSettings: vi.fn(),
  updateMovementSettings: vi.fn(),
  verifySuperAdminCredentials: vi.fn(),
  loadTeacherReserveRequestsVisible: vi.fn(),
  saveTeacherReserveRequestsVisible: vi.fn(),
}));

vi.mock("@/lib/campus-data", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/campus-data")>(),
  buildCartSchedule: vi.fn(),
  segments: [],
  useCampusData: () => ({
    resetData,
    movementSettings: {
      alertIntervalMinutes: 1,
      alertRepeat: 1,
      earlyWarningEnabled: false,
      earlyWarningMinutes: 1,
      autoComplete: false,
      allowCartATransitionScheduling: false,
      fullscreenReminderEnabled: true,
    },
    updateMovementSettings,
    campusSettings: {
      campusName: "",
      coordinatorName: "",
      agendaLabel: "",
      reservationsEnabled: true,
      reservationLimit: 10,
      sameDayBookingEnabled: false,
      sameDayBookingWindows: [{ start: "12:00", end: "13:00" }],
      reservationFreezeEnabled: true,
      reservationFreezeHours: 24,
      sessionDurationHours: 12,
      reserveUnits: [],
    },
    updateCampusSettings,
    reservations: [],
    replaceReservations: vi.fn(),
    carts: [],
  }),
}));

vi.mock("@/lib/auth-session", () => ({
  getAuthenticatedSession: () => ({
    role: "admin",
    name: "Administrador comum",
    isSuperAdmin: false,
  }),
  verifySuperAdminCredentials,
}));

vi.mock("@/lib/teacher-spreadsheet", () => ({
  loadTeacherSpreadsheetEnabled: vi.fn().mockResolvedValue(true),
  saveTeacherSpreadsheetEnabled: vi.fn().mockResolvedValue(true),
  loadTeacherReserveRequestsVisible,
  saveTeacherReserveRequestsVisible,
}));

vi.mock("@/lib/reservations-api", () => ({
  loadSharedReservations: vi.fn(),
  replaceSharedReservations: vi.fn(),
}));

vi.mock("@/components/admin-notifications", () => ({
  AdminNotifications: () => null,
}));

describe("configuration data maintenance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    loadTeacherReserveRequestsVisible.mockResolvedValue(true);
    saveTeacherReserveRequestsVisible.mockImplementation(async (visible: boolean) => visible);
  });

  const openProfilesAction = () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Maximizar Manutenção de dados" }),
    );
    const row = screen.getByText("Apagar todos os perfis").closest<HTMLDivElement>("div.flex.items-center.justify-between");
    if (!row) throw new Error("Ação de manutenção não encontrada.");
    fireEvent.click(within(row).getByRole("button", { name: /executar/i }));
  };

  const submitCredentials = () => {
    fireEvent.change(screen.getByLabelText("Usuário do superadministrador"), {
      target: { value: "Administrador Raiz" },
    });
    fireEvent.change(screen.getByLabelText("Senha do superadministrador"), {
      target: { value: "senha-super-admin" },
    });
    const submitButton = screen.getByRole("button", { name: /confirmar e executar/i });
    const form = submitButton.closest("form");
    if (!form) throw new Error("Formulário de autorização não encontrado.");
    fireEvent.submit(form);
  };

  it("hides the deprecated Carrinho A transition scheduling setting", async () => {
    render(<ConfigurationPage />);

    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );
    expect(screen.queryByText(
      "Permitir agendar o Carrinho A nos horários de transição (11:50 e 12:00)",
    )).not.toBeInTheDocument();
  });

  it("allows ADM to hide Chromebook reservation requests from teachers", async () => {
    render(<ConfigurationPage />);

    const visibilityToggle = await screen.findByTestId("toggle-teacher-reserve-requests");
    expect(visibilityToggle).toBeChecked();
    fireEvent.click(visibilityToggle);

    await waitFor(() => {
      expect(saveTeacherReserveRequestsVisible).toHaveBeenCalledWith(false);
      expect(visibilityToggle).not.toBeChecked();
    });
  });

  it("does not run maintenance when superadministrator verification fails", async () => {
    verifySuperAdminCredentials.mockRejectedValueOnce(new Error("Credenciais inválidas."));
    render(<ConfigurationPage />);

    openProfilesAction();
    submitCredentials();

    expect(await screen.findByRole("alert")).toHaveTextContent("Credenciais inválidas.");
    expect(resetData).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("runs maintenance only after valid superadministrator credentials and confirmation", async () => {
    verifySuperAdminCredentials.mockResolvedValueOnce(undefined);
    render(<ConfigurationPage />);

    openProfilesAction();
    submitCredentials();

    await waitFor(() => expect(resetData).toHaveBeenCalledWith("profiles"));
    expect(verifySuperAdminCredentials).toHaveBeenCalledWith(
      "Administrador Raiz",
      "senha-super-admin",
    );
    expect(window.confirm).toHaveBeenCalled();
  });

  it("lets administrators enable same-day scheduling and configure released intervals", async () => {
    render(<ConfigurationPage />);
    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );

    fireEvent.click(screen.getByTestId("toggle-same-day-booking"));
    expect(updateCampusSettings).toHaveBeenCalledWith(expect.objectContaining({
      sameDayBookingEnabled: true,
      sameDayBookingWindows: [{ start: "12:00", end: "13:00" }],
    }));

    fireEvent.change(screen.getByTestId("same-day-window-start-0"), {
      target: { value: "11:00" },
    });

    expect(updateCampusSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      sameDayBookingWindows: [{ start: "11:00", end: "13:00" }],
    }));

    fireEvent.change(screen.getByTestId("input-reservation-freeze-hours"), {
      target: { value: "4" },
    });
    expect(updateCampusSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      reservationFreezeHours: 4,
    }));
  });

  it("lets administrators disable the cancellation freeze", async () => {
    render(<ConfigurationPage />);
    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );

    expect(screen.getByTestId("toggle-reservation-freeze")).toBeChecked();
    expect(screen.getByTestId("input-reservation-freeze-hours")).toBeEnabled();
    fireEvent.click(screen.getByTestId("toggle-reservation-freeze"));
    expect(updateCampusSettings).toHaveBeenCalledWith(expect.objectContaining({
      reservationFreezeEnabled: false,
      reservationFreezeHours: 24,
    }));
  });

  it("lets administrators configure the login duration", async () => {
    render(<ConfigurationPage />);
    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );

    fireEvent.change(screen.getByTestId("select-session-duration"), {
      target: { value: "8" },
    });

    expect(updateCampusSettings).toHaveBeenCalledWith(expect.objectContaining({
      sessionDurationHours: 8,
    }));
  });

  it("labels the institutional values as unit and school name", async () => {
    render(<ConfigurationPage />);
    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", {
      name: "Maximizar Identidade do colégio",
    }));

    fireEvent.change(screen.getByLabelText("Unidade"), {
      target: { value: "Taboão da Serra" },
    });
    expect(updateCampusSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      campusName: "Taboão da Serra",
    }));

    fireEvent.change(screen.getByLabelText("Nome do colégio"), {
      target: { value: "Colégio Adventista" },
    });
    expect(updateCampusSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      agendaLabel: "Colégio Adventista",
    }));
  });

  it("groups Chromebook reserve settings separately from agenda settings", async () => {
    render(<ConfigurationPage />);
    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );

    const operationalSection = screen
      .getByRole("button", { name: "Minimizar Configurações operacionais" })
      .closest("section");
    const reserveSection = screen
      .getByRole("button", { name: "Minimizar Chromebooks Reserva" })
      .closest("section");
    const agendaSection = screen
      .getByRole("button", { name: "Minimizar Agenda/Chromebooks" })
      .closest("section");
    const preferencesSection = screen
      .getByRole("button", { name: "Minimizar Lembretes de movimentação" })
      .closest("section");

    expect(operationalSection).toContainElement(
      screen.getByRole("button", { name: "Maximizar Duração do login" }),
    );
    expect(reserveSection).toContainElement(
      screen.getByTestId("toggle-reservations-enabled"),
    );
    expect(reserveSection).toContainElement(
      screen.getByTestId("input-reservation-limit"),
    );
    expect(reserveSection).toContainElement(
      screen.getByTestId("toggle-teacher-reserve-requests"),
    );
    expect(agendaSection).toContainElement(
      screen.getByRole("button", { name: "Maximizar Agendamentos dos carrinhos" }),
    );
    expect(agendaSection).toContainElement(
      screen.getByRole("button", { name: "Maximizar Movimentação dos carrinhos" }),
    );
    expect(agendaSection).toContainElement(
      screen.getByRole("button", { name: "Maximizar Acesso do professor à planilha" }),
    );
    expect(agendaSection).toContainElement(
      screen.getByRole("button", {
        name: "Maximizar Congelamento e agendamento no mesmo dia",
      }),
    );
    expect(
      operationalSection!.compareDocumentPosition(agendaSection!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      reserveSection!.compareDocumentPosition(agendaSection!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      agendaSection!.compareDocumentPosition(preferencesSection!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("places Chromebook reserve availability, limit, and visibility in its own group", async () => {
    render(<ConfigurationPage />);
    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );

    const reserveSection = screen
      .getByRole("button", { name: "Minimizar Chromebooks Reserva" })
      .closest("section");
    const enabledToggle = screen.getByTestId("toggle-reservations-enabled");
    expect(reserveSection).toContainElement(enabledToggle);
    expect(reserveSection).toContainElement(screen.getByTestId("input-reservation-limit"));
    expect(reserveSection).toContainElement(
      screen.getByTestId("toggle-teacher-reserve-requests"),
    );
    expect(screen.getByText("Controle compartilhado para ADM/TI. Ative para receber solicitações; quando desativado, professores não podem solicitar. A reserva não segue os horários de aula e deve ser devolvida no mesmo dia.")).toBeInTheDocument();
    expect(enabledToggle).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(enabledToggle);
    expect(updateCampusSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      reservationsEnabled: false,
    }));

    fireEvent.change(screen.getByTestId("input-reservation-limit"), {
      target: { value: "15" },
    });
    expect(updateCampusSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      reservationLimit: 15,
    }));
  });

  it("lays out configuration sections compactly without stretching collapsed cards", async () => {
    render(<ConfigurationPage />);
    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );

    const sectionToggle = screen.getByRole("button", {
      name: "Maximizar Acesso do professor à planilha",
    });
    const sectionsGrid = sectionToggle.closest(".grid");

    expect(sectionsGrid).toHaveClass("items-start", "lg:grid-cols-2");
    expect(screen.getByRole("button", {
      name: "Maximizar Manutenção de dados",
    })).toHaveAttribute("aria-expanded", "false");
  });

  it("explains and configures the movement warning minutes", async () => {
    render(<ConfigurationPage />);

    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );
    fireEvent.click(screen.getByRole("button", {
      name: "Maximizar Movimentação dos carrinhos",
    }));

    expect(screen.getByText("Avisar antes da movimentação")).toBeInTheDocument();
    expect(screen.getByText("Quantos minutos antes?")).toBeInTheDocument();
    expect(screen.getByTestId("input-movement-early-warning-minutes")).toBeDisabled();

    fireEvent.click(screen.getByTestId("toggle-movement-early-warning"));
    expect(updateMovementSettings).toHaveBeenCalledWith(expect.objectContaining({
      earlyWarningEnabled: true,
    }));
  });

  it("does not expose a switch that can hide movement alerts", async () => {
    render(<ConfigurationPage />);

    await waitFor(() =>
      expect(screen.getByTestId("toggle-teacher-spreadsheet")).toBeChecked(),
    );
    fireEvent.click(screen.getByRole("button", {
      name: "Maximizar Movimentação dos carrinhos",
    }));

    expect(screen.queryByLabelText(
      "Exibir lembrete de movimentação sobre a tela em todo o projeto",
    )).not.toBeInTheDocument();
  });
});
