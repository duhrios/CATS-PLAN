import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultCartSchedules, defaultMovementSettings } from "@/lib/campus-data";
import { ScheduleManagementPage } from "./configuration";

const { useCampusData } = vi.hoisted(() => ({
  useCampusData: vi.fn(),
}));

vi.mock("@/lib/campus-data", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/campus-data")>(),
  useCampusData,
}));

describe("cart schedule transition settings", () => {
  const updateCartSchedules = vi.fn();
  const syncCartSchedules = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    useCampusData.mockReturnValue({
      carts: [{ name: "Carrinho A" }],
      cartSchedules: { "Carrinho A": defaultCartSchedules["Carrinho A"] },
      updateCartSchedules,
      syncCartSchedules,
      movementSettings: defaultMovementSettings,
    });
  });

  it.each(["11:50", "12:00"])(
    "blocks adding Carrinho A's %s transition slot when disabled",
    (start) => {
      render(<ScheduleManagementPage />);

      fireEvent.change(screen.getByLabelText("Início"), {
        target: { value: start },
      });
      fireEvent.change(screen.getByLabelText("Fim"), {
        target: { value: start === "11:50" ? "12:35" : "12:45" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Adicionar horário" }));

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Ative a opção de agendamento nos horários de transição",
      );
      expect(updateCartSchedules).not.toHaveBeenCalled();
    },
  );

  it("allows adding a Carrinho A transition slot when enabled", () => {
    useCampusData.mockReturnValue({
      carts: [{ name: "Carrinho A" }],
      cartSchedules: { "Carrinho A": defaultCartSchedules["Carrinho A"] },
      updateCartSchedules,
      syncCartSchedules,
      movementSettings: {
        ...defaultMovementSettings,
        allowCartATransitionScheduling: true,
      },
    });
    render(<ScheduleManagementPage />);

    fireEvent.change(screen.getByLabelText("Início"), {
      target: { value: "12:00" },
    });
    fireEvent.change(screen.getByLabelText("Fim"), {
      target: { value: "12:45" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Adicionar horário" }));

    expect(updateCartSchedules).toHaveBeenCalledWith(
      "Carrinho A",
      expect.objectContaining({
        weekdays: expect.objectContaining({
          1: expect.objectContaining({
            "Manhã": expect.arrayContaining([
              expect.objectContaining({ start: "12:00", end: "12:45" }),
            ]),
          }),
        }),
      }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("blocks syncing a transition slot from another cart into Carrinho A when disabled", () => {
    useCampusData.mockReturnValue({
      carts: [{ name: "Carrinho A" }, { name: "Carrinho B" }],
      cartSchedules: {
        "Carrinho A": defaultCartSchedules["Carrinho A"],
        "Carrinho B": defaultCartSchedules["Carrinho B"],
      },
      updateCartSchedules,
      syncCartSchedules,
      movementSettings: defaultMovementSettings,
    });
    render(<ScheduleManagementPage />);
    fireEvent.click(screen.getByRole("button", {
      name: "Maximizar Sincronizar carrinhos",
    }));
    const checkboxes = screen.getAllByRole("checkbox");

    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[1]);
    fireEvent.click(checkboxes[2]);
    fireEvent.click(screen.getByRole("button", { name: /sincronizar horários/i }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ative a opção de agendamento para continuar",
    );
    expect(syncCartSchedules).not.toHaveBeenCalled();
  });
});
