import { describe, expect, it } from "vitest";
import {
  hasOperationalCartScheduleSlot,
  operationalCartsFromState,
} from "./operational-cart-state";

describe("shared cart state", () => {
  it("uses the current shared cart list and rejects duplicate identities", () => {
    expect(operationalCartsFromState({
      "controle-carrinhos-carts": [{
        name: "Carrinho T",
        code: "T",
        total: 60,
        location: "Sala TI",
        status: "Pronto",
        unavailable: false,
      }],
    })).toEqual([{
      name: "Carrinho T",
      code: "T",
      location: "Sala TI",
      status: "Pronto",
      unavailable: false,
      totalDevices: 60,
    }]);

    expect(() => operationalCartsFromState({
      "controle-carrinhos-carts": [
        { name: "Carrinho T", code: "T", total: 60 },
        { name: "Carrinho T2", code: "T", total: 30 },
      ],
    })).toThrow("dados inválidos ou duplicados");
  });

  it("validates a reservation against the shared weekday-specific schedule", () => {
    const state = {
      "controle-carrinhos-cart-schedules": {
        "Carrinho T": {
          "Manhã": [{ start: "07:00", end: "07:45" }],
          weekdays: {
            "3": {
              "Manhã": [{ start: "07:45", end: "08:30" }],
            },
          },
        },
      },
    };

    expect(hasOperationalCartScheduleSlot(
      state,
      "Carrinho T",
      "2026-12-02",
      "Manhã",
      "07:45:00",
      "08:30:00",
    )).toBe(true);
    expect(hasOperationalCartScheduleSlot(
      state,
      "Carrinho T",
      "2026-12-02",
      "Manhã",
      "07:00",
      "07:45",
    )).toBe(false);
  });
});
