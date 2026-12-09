import { describe, expect, it } from "vitest";
import { reservationPolicyFromOperationalState } from "./operational-state-policy";

describe("reservation policy from shared operational state", () => {
  it("reads campus settings from the shared state storage key", () => {
    expect(reservationPolicyFromOperationalState({
      "controle-carrinhos-campus-settings": {
        reservationsEnabled: false,
        sameDayBookingEnabled: true,
        sameDayBookingWindows: [{ start: "08:00", end: "10:00" }],
        reservationFreezeHours: 3,
      },
    })).toEqual({
      reservationsEnabled: false,
      sameDayBookingEnabled: true,
      sameDayBookingWindows: [{ start: "08:00", end: "10:00" }],
      reservationFreezeHours: 3,
    });
  });

  it("uses safe defaults when the shared campus settings are missing", () => {
    expect(reservationPolicyFromOperationalState({
      campusSettings: { sameDayBookingEnabled: true },
    })).toEqual({
      reservationsEnabled: true,
      sameDayBookingEnabled: false,
      sameDayBookingWindows: [],
      reservationFreezeHours: 24,
    });
  });
});
