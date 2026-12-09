import type { ReservationPolicy } from "./reservation-rules";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const reservationPolicyFromOperationalState = (
  state: unknown,
): ReservationPolicy => {
  const defaults: ReservationPolicy = {
    reservationsEnabled: true,
    sameDayBookingEnabled: false,
    sameDayBookingWindows: [],
    reservationFreezeHours: 24,
  };
  if (!isRecord(state)) return defaults;
  const campusSettings = state["controle-carrinhos-campus-settings"];
  if (!isRecord(campusSettings)) return defaults;
  return {
    reservationsEnabled: campusSettings.reservationsEnabled !== false,
    sameDayBookingEnabled: campusSettings.sameDayBookingEnabled === true,
    sameDayBookingWindows: Array.isArray(campusSettings.sameDayBookingWindows)
      ? campusSettings.sameDayBookingWindows as ReservationPolicy["sameDayBookingWindows"]
      : [],
    reservationFreezeHours: typeof campusSettings.reservationFreezeHours === "number"
      ? campusSettings.reservationFreezeHours
      : 24,
  };
};
