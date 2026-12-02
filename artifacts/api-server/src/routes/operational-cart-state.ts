import { inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { cartsTable } from "@workspace/db/schema";

const cartsStateKey = "controle-carrinhos-carts";
const schedulesStateKey = "controle-carrinhos-cart-schedules";

type OperationalCart = {
  name: string;
  code: string;
  location: string;
  status: string;
  unavailable: boolean;
  totalDevices: number;
};

type OperationalStateTransaction = Parameters<
  Parameters<typeof db.transaction>[0]
>[0];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const operationalCartsFromState = (
  state: Record<string, unknown>,
): OperationalCart[] | null => {
  const value = state[cartsStateKey];
  if (!Array.isArray(value)) return null;
  const codes = new Set<string>();
  const names = new Set<string>();
  return value.map((entry) => {
    if (!isRecord(entry)) throw new Error("O cadastro compartilhado de carrinhos está inválido.");
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const code = typeof entry.code === "string" ? entry.code.trim() : "";
    const total = entry.total;
    if (
      !name ||
      !code ||
      !Number.isSafeInteger(total) ||
      Number(total) < 0 ||
      (codes.has(code) || names.has(name))
    ) {
      throw new Error("O cadastro compartilhado de carrinhos contém dados inválidos ou duplicados.");
    }
    codes.add(code);
    names.add(name);
    return {
      name,
      code,
      location: typeof entry.location === "string" ? entry.location : "A definir",
      status: typeof entry.status === "string" ? entry.status : "Pronto",
      unavailable: entry.unavailable === true,
      totalDevices: Number(total),
    };
  });
};

export const synchronizeOperationalCartRows = async (
  tx: OperationalStateTransaction,
  carts: OperationalCart[],
) => {
  for (const cart of carts) {
    await tx.insert(cartsTable)
      .values(cart)
      .onConflictDoUpdate({
        target: cartsTable.code,
        set: {
          name: cart.name,
          location: cart.location,
          status: cart.status,
          unavailable: cart.unavailable,
          totalDevices: cart.totalDevices,
        },
      });
  }
  if (carts.length === 0) return [];
  return tx.select({
    id: cartsTable.id,
    name: cartsTable.name,
    code: cartsTable.code,
  })
    .from(cartsTable)
    .where(inArray(cartsTable.code, carts.map(({ code }) => code)))
    .orderBy(cartsTable.code);
};

export const hasOperationalCartScheduleSlot = (
  state: Record<string, unknown>,
  cartName: string,
  date: string,
  period: string,
  start: string,
  end: string,
) => {
  const schedules = state[schedulesStateKey];
  if (!isRecord(schedules)) return false;
  const schedule = schedules[cartName];
  if (!isRecord(schedule)) return false;
  const weekday = String(new Date(`${date}T12:00:00Z`).getUTCDay());
  const weekdays = isRecord(schedule.weekdays) ? schedule.weekdays : {};
  const weekdayOverride = isRecord(weekdays[weekday])
    ? weekdays[weekday] as Record<string, unknown>
    : null;
  const periodKey = period === "Manha" ? "Manhã" : period;
  const slots = weekdayOverride && Array.isArray(weekdayOverride[periodKey])
    ? weekdayOverride[periodKey]
    : schedule[periodKey];
  if (!Array.isArray(slots)) return false;
  return slots.some((slot) =>
    isRecord(slot) &&
    typeof slot.start === "string" &&
    typeof slot.end === "string" &&
    slot.start.slice(0, 5) === start.slice(0, 5) &&
    slot.end.slice(0, 5) === end.slice(0, 5),
  );
};
