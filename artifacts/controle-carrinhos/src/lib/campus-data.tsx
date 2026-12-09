import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { todayISO } from "@/components/app-ui";
import {
  clearSharedReservations,
  loadSharedReservations,
  onSharedReservationsRefresh,
} from "@/lib/reservations-api";
import {
  getAuthenticatedRole,
  getAuthenticatedSession,
  onAuthenticatedSessionChange,
} from "@/lib/auth-session";
import {
  loadSharedOperationalState,
  mergeOperationalStateWithLocalChanges,
  OperationalStateConflictError,
  operationalStateStorageKeys,
  saveSharedOperationalState,
  type OperationalState,
} from "@/lib/operational-state-api";
import { clearSharedHistory } from "@/lib/history-api";

export const segments = [
  "Educação Infantil",
  "Fundamental 1",
  "Fundamental 2",
  "Ensino Médio",
  "Contraturno",
] as const;
export type Segment = string;
export type ReservationKind = "Aula" | "Reserva";

export type TeacherProfile = {
  name: string;
  email: string;
  segment: Segment;
  subject: string;
  className?: string;
  additionalSegments?: Segment[];
};
export type TeacherAccount = TeacherProfile & {
  id: string;
  password?: string;
  mustSetPassword: boolean;
};

export type TeacherAuthResult = TeacherAccount | "first-access" | null;
export type TeacherRegistrationResult = TeacherAccount | "name-taken" | null;
export type OperatorRegistrationResult =
  | OperatorAccount
  | "name-taken"
  | "invalid-name"
  | "invalid-password";
export type MovementStatus = "Não movido" | "Movendo" | "Concluído" | "Não atendida";
export type OperatorAccount = { id: string; name: string; password: string; isAdmin?: boolean };
export type AdminAccount = { id: string; name: string; password: string; isSuperAdmin: boolean };
export type CartMovement = {
  reservationId: number;
  status: MovementStatus;
  updatedAt: string;
  notReceived: boolean;
  autoCompleted: boolean;
  requestCount: number;
  movedBy?: string;
  completedBy?: string;
  movedAt?: string;
  completedAt?: string;
  movedLate?: boolean;
  notReceivedAt?: string;
  notAttendedAt?: string;
  requestAgainAt?: string;
  confirmedBy?: string;
  confirmedAt?: string;
};

export type ReserveUnitAssignment = {
  teacher: string;
  date: string;
  start?: string;
  personType?: ReserveResponsiblePersonType;
};
export type ReserveResponsiblePersonType = "Professor" | "Funcionário/Autorizado";
export type ReserveResponsiblePerson = {
  name: string;
  personType: ReserveResponsiblePersonType;
};

export const isReservationInProgress = (reservation: Reservation) => {
  if (reservation.date !== todayISO()) return false;
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const [startHour, startMinute] = reservation.start.split(":").map(Number);
  const [endHour, endMinute] = reservation.end.split(":").map(Number);
  const startMinutes = startHour * 60 + startMinute;
  const endMinutes = endHour * 60 + endMinute;
  return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
};

export const normalizeTeacherName = (name: string) =>
  name.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
export const isWeekdayISO = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value &&
    date.getUTCDay() >= 1 &&
    date.getUTCDay() <= 5;
};
export const profileFromTeacherAccount = ({
  name,
  email,
  segment,
  subject,
}: TeacherAccount): TeacherProfile => ({ name, email, segment, subject });

export type WifiPoint = {
  id: string;
  name: string;
  point: string;
  type: "Ponto fixo" | "Antena volante";
  location: string;
  rack?: string;
  observations?: string;
  attendedRoom?: string;
  status: "Disponível" | "Em uso" | "Em manutenção";
  assignedRoom?: string;
};

export type Reservation = {
  id: number;
  teacher: string;
  teacherAccountId?: string;
  segment: Segment;
  subject: string;
  className: string;
  room: string;
  period: "Manhã" | "Tarde";
  date: string;
  start: string;
  end: string;
  cart: string;
  status: "Confirmada" | "Aguardando" | "Concluída";
  kind: ReservationKind;
  quantity: number;
  reservedChromebooks?: string[];
};

export const canCancelReservation = (
  reservation: Pick<Reservation, "date" | "start" | "end">,
  settingsOrNow: (Pick<CampusSettings, "sameDayBookingEnabled" | "sameDayBookingWindows" | "reservationFreezeHours"> &
    Partial<Pick<CampusSettings, "reservationFreezeEnabled">>) | Date = defaultCampusSettings,
  explicitNow = new Date(),
) => {
  const settings = settingsOrNow instanceof Date ? defaultCampusSettings : settingsOrNow;
  const now = settingsOrNow instanceof Date ? settingsOrNow : explicitNow;
  const parsedDate = new Date(`${reservation.date}T12:00:00Z`);
  const start = reservation.start.slice(0, 5);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(reservation.date) ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== reservation.date ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(start)
  ) {
    return false;
  }
  const current = brazilDateTimeParts(now);
  if (reservation.date < current.date) return false;
  if (reservation.date === current.date) {
    return settings.sameDayBookingEnabled &&
      validTime(reservation.end.slice(0, 5)) &&
      start > current.time &&
      isTimeInsideWindow(
        start,
        reservation.end.slice(0, 5),
        settings.sameDayBookingWindows,
        true,
      );
  }
  if (settings.reservationFreezeEnabled === false) return true;
  const startsAt = new Date(`${reservation.date}T${start}:00-03:00`);
  const freezeHours = Number.isFinite(settings.reservationFreezeHours)
    ? Math.max(0, Math.min(168, settings.reservationFreezeHours))
    : 24;
  return startsAt.getTime() - now.getTime() >= freezeHours * 60 * 60 * 1000;
};

export type Cart = {
  id: string;
  name: string;
  code: string;
  prefix: string;
  total: number;
  available: number;
  location: string;
  status: string;
  lastCheck: string;
  accent: string;
  unavailable: boolean;
  unavailableUnits: string[];
  unavailableUnitReasons?: Record<string, string>;
  reservedUnits: string[];
  reserveAssignments?: Record<string, ReserveUnitAssignment>;
  deletedUnits?: string[];
  reserveCapacity: number;
};

export type CartSchedulePeriod = "Manhã" | "Tarde";
export type LegacyCartSchedulePeriod = "Manha" | "Tarde";
export type CartScheduleWeekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type CartScheduleSlot = {
  id: string;
  start: string;
  end: string;
  label?: string;
};
export type CartScheduleTemplate = Record<CartSchedulePeriod, CartScheduleSlot[]> & {
  weekdays?: Partial<Record<CartScheduleWeekday, Partial<Record<CartSchedulePeriod, CartScheduleSlot[]>>>>;
};

const makeFridayAfternoonSchedule = (prefix: string): CartScheduleSlot[] => [
  { id: `${prefix}-sexta-tarde-1`, start: "12:00", end: "12:45" },
  { id: `${prefix}-sexta-tarde-2`, start: "12:45", end: "13:25" },
  { id: `${prefix}-sexta-tarde-3`, start: "13:25", end: "14:05" },
  { id: `${prefix}-sexta-tarde-4`, start: "14:05", end: "15:05" },
  { id: `${prefix}-sexta-tarde-5`, start: "15:05", end: "15:45" },
  { id: `${prefix}-sexta-tarde-6`, start: "15:45", end: "16:20" },
  { id: `${prefix}-sexta-tarde-7`, start: "16:20", end: "17:00" },
];

export const cartScheduleWeekdays: Array<{ value: CartScheduleWeekday; label: string }> = [
  { value: 1, label: "Segunda-feira" },
  { value: 2, label: "Terça-feira" },
  { value: 3, label: "Quarta-feira" },
  { value: 4, label: "Quinta-feira" },
  { value: 5, label: "Sexta-feira" },
];

export const getCartScheduleWeekday = (date: string): CartScheduleWeekday => {
  const weekday = new Date(`${date}T12:00:00`).getDay();
  return (weekday >= 0 && weekday <= 6 ? weekday : 0) as CartScheduleWeekday;
};

export const getCartScheduleForWeekday = (
  schedule: CartScheduleTemplate,
  weekday: CartScheduleWeekday,
  period: CartSchedulePeriod,
) => schedule.weekdays?.[weekday]?.[period] ?? schedule[period] ?? [];

export const hasCartScheduleWeekdayOverride = (
  schedule: CartScheduleTemplate,
  weekday: CartScheduleWeekday,
  period: CartSchedulePeriod,
) => Array.isArray(schedule.weekdays?.[weekday]?.[period]);

export const getCartScheduleForDate = (
  schedule: CartScheduleTemplate,
  date: string,
  period: CartSchedulePeriod,
) => getCartScheduleForWeekday(schedule, getCartScheduleWeekday(date), period);

const normalizeSchedulePeriod = (period: unknown): CartSchedulePeriod => {
  if (period === "Manhã" || period === "Tarde") return period;
  if (period === "Manha") return "Manhã";
  return "Manhã";
};

export const defaultCartSchedules: Record<string, CartScheduleTemplate> = {
  "Carrinho A": {
    "Manhã": [
      { id: "a-manha-1", start: "07:00", end: "07:45" },
      { id: "a-manha-2", start: "07:45", end: "08:30" },
      { id: "a-manha-3", start: "08:30", end: "09:35" },
      { id: "a-manha-4", start: "09:35", end: "10:20" },
      { id: "a-manha-5", start: "10:20", end: "11:05" },
      { id: "a-manha-6", start: "11:05", end: "11:50" },
    ],
    "Tarde": [
      { id: "a-tarde-1", start: "12:45", end: "13:30" },
      { id: "a-tarde-2", start: "13:30", end: "14:15" },
      { id: "a-tarde-3", start: "14:15", end: "15:00" },
      { id: "a-tarde-4", start: "15:00", end: "16:05" },
      { id: "a-tarde-5", start: "16:05", end: "16:50" },
      { id: "a-tarde-6", start: "16:50", end: "17:35" },
    ],
    weekdays: {
      5: {
        "Tarde": makeFridayAfternoonSchedule("a").filter((slot) => slot.start !== "12:00"),
      },
    },
  },
  "Carrinho B": {
    "Manhã": [
      { id: "b-manha-1", start: "07:00", end: "07:45" },
      { id: "b-manha-2", start: "07:45", end: "08:30" },
      { id: "b-manha-3", start: "08:30", end: "09:15" },
      { id: "b-manha-4", start: "09:15", end: "10:20" },
      { id: "b-manha-5", start: "10:20", end: "11:05" },
      { id: "b-manha-6", start: "11:05", end: "11:50" },
      { id: "b-manha-7", start: "11:50", end: "12:35" },
    ],
    "Tarde": [
      { id: "b-tarde-1", start: "12:00", end: "12:45" },
      { id: "b-tarde-2", start: "12:45", end: "13:30" },
      { id: "b-tarde-3", start: "13:30", end: "14:15" },
      { id: "b-tarde-4", start: "14:15", end: "15:20" },
      { id: "b-tarde-5", start: "15:20", end: "16:05" },
      { id: "b-tarde-6", start: "16:05", end: "16:50" },
      { id: "b-tarde-7", start: "16:50", end: "17:35" },
    ],
    weekdays: { 5: { "Tarde": makeFridayAfternoonSchedule("b") } },
  },
  "Carrinho C": {
    "Manhã": [
      { id: "c-manha-1", start: "07:00", end: "07:45" },
      { id: "c-manha-2", start: "07:45", end: "08:30" },
      { id: "c-manha-3", start: "08:30", end: "09:15" },
      { id: "c-manha-4", start: "09:15", end: "10:20" },
      { id: "c-manha-5", start: "10:20", end: "11:05" },
      { id: "c-manha-6", start: "11:05", end: "11:50" },
      { id: "c-manha-7", start: "11:50", end: "12:35" },
    ],
    "Tarde": [
      { id: "c-tarde-1", start: "12:00", end: "12:45" },
      { id: "c-tarde-2", start: "12:45", end: "13:30" },
      { id: "c-tarde-3", start: "13:30", end: "14:15" },
      { id: "c-tarde-4", start: "14:15", end: "15:20" },
      { id: "c-tarde-5", start: "15:20", end: "16:05" },
      { id: "c-tarde-6", start: "16:05", end: "16:50" },
      { id: "c-tarde-7", start: "16:50", end: "17:35" },
    ],
    weekdays: { 5: { "Tarde": makeFridayAfternoonSchedule("c") } },
  },
};

const normalizeScheduleSlot = (slot: Partial<CartScheduleSlot> | undefined): CartScheduleSlot | null => {
  if (!slot || typeof slot !== "object") return null;
  const start = typeof slot.start === "string" ? slot.start : "";
  const end = typeof slot.end === "string" ? slot.end : "";
  if (!start || !end || start >= end) return null;
  return {
    id: typeof slot.id === "string" && slot.id ? slot.id : `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    start,
    end,
    label: typeof slot.label === "string" ? slot.label : undefined,
  };
};

export const buildCartSchedule = (cartName: string): CartScheduleTemplate => {
  const source = defaultCartSchedules[cartName];
  if (!source) {
    const standardSchedule = defaultCartSchedules["Carrinho A"];
    return {
      "Manhã": standardSchedule["Manhã"].map((slot, index) => ({
        ...slot,
        id: `custom-manha-${index + 1}-${cartName}`,
      })),
      "Tarde": standardSchedule["Tarde"].map((slot, index) => ({
        ...slot,
        id: `custom-tarde-${index + 1}-${cartName}`,
      })),
      weekdays: {
        5: {
          "Tarde": makeFridayAfternoonSchedule(`custom-${cartName}`),
        },
      },
    };
  }
  return {
    "Manhã": filterCartATransitionSlots(
      cartName,
      source["Manhã"].map((slot) => ({ ...slot, id: slot.id || `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` })),
    ),
    "Tarde": filterCartATransitionSlots(
      cartName,
      source["Tarde"].map((slot) => ({ ...slot, id: slot.id || `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` })),
    ),
    weekdays: Object.fromEntries(
      Object.entries(source.weekdays ?? {}).map(([weekday, periods]) => [
        weekday,
        Object.fromEntries(
          Object.entries(periods ?? {}).map(([period, slots]) => [
            period,
            filterCartATransitionSlots(cartName, (slots ?? []).map((slot) => ({ ...slot }))),
          ]),
        ),
      ]),
    ) as CartScheduleTemplate["weekdays"],
  };
};

export const normalizeCartSchedules = (value: unknown): Record<string, CartScheduleTemplate> => {
  const fallback: Record<string, CartScheduleTemplate> = {};
  if (!value || typeof value !== "object") return fallback;
  const entries = value as Record<string, unknown>;
  Object.entries(entries).forEach(([cartName, scheduleValue]) => {
    if (!scheduleValue || typeof scheduleValue !== "object") return;
    const schedule = scheduleValue as Record<string, unknown>;
    let morning = filterCartATransitionSlots(cartName, Array.isArray(schedule["Manhã"] ?? schedule.Manha)
      ? ((schedule["Manhã"] ?? schedule.Manha) as Array<Partial<CartScheduleSlot>>) 
          .map((slot) => normalizeScheduleSlot(slot))
          .filter((slot): slot is CartScheduleSlot => slot !== null)
      : []);
    let afternoon = filterCartATransitionSlots(cartName, Array.isArray(schedule["Tarde"] ?? schedule.Tarde)
      ? ((schedule["Tarde"] ?? schedule.Tarde) as Array<Partial<CartScheduleSlot>>) 
          .map((slot) => normalizeScheduleSlot(slot))
          .filter((slot): slot is CartScheduleSlot => slot !== null)
      : []);
    if (
      !defaultCartSchedules[cartName] &&
      morning.length === 0 &&
      afternoon.length === 0 &&
      !schedule.weekdays
    ) {
      const standardSchedule = buildCartSchedule(cartName);
      morning = standardSchedule["Manhã"];
      afternoon = standardSchedule["Tarde"];
    }
    const weekdays: NonNullable<CartScheduleTemplate["weekdays"]> = {};
    if (schedule.weekdays && typeof schedule.weekdays === "object") {
      Object.entries(schedule.weekdays as Record<string, unknown>).forEach(([weekdayKey, dayValue]) => {
        const weekday = Number(weekdayKey);
        if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || !dayValue || typeof dayValue !== "object") return;
        const day = dayValue as Record<string, unknown>;
        const dayPeriods: Partial<Record<CartSchedulePeriod, CartScheduleSlot[]>> = {};
        (["Manhã", "Tarde"] as const).forEach((period) => {
          const slots = day[period];
          if (Array.isArray(slots)) {
            dayPeriods[period] = filterCartATransitionSlots(
              cartName,
              slots
                .map((slot) => normalizeScheduleSlot(slot as Partial<CartScheduleSlot>))
                .filter((slot): slot is CartScheduleSlot => slot !== null),
            );
          }
        });
        weekdays[weekday as CartScheduleWeekday] = dayPeriods;
      });
    }
    if (
      defaultCartSchedules[cartName] &&
      !Array.isArray(weekdays[5]?.Tarde)
    ) {
      weekdays[5] = {
        ...weekdays[5],
        Tarde: filterCartATransitionSlots(
          cartName,
          makeFridayAfternoonSchedule(cartName.replace(/\W+/g, "-").toLowerCase() || "cart"),
        ),
      };
    }
    if (morning.length || afternoon.length || Object.keys(weekdays).length) {
      fallback[cartName] = {
        "Manhã": morning,
        "Tarde": afternoon,
        weekdays,
      };
    }
  });
  return fallback;
};

export const reservationsOverlap = (
  first: Pick<Reservation, "date" | "start" | "end" | "cart" | "kind">,
  second: Pick<Reservation, "date" | "start" | "end" | "cart" | "kind">,
) =>
  first.kind === "Aula" &&
  second.kind === "Aula" &&
  first.date === second.date &&
  first.cart === second.cart &&
  first.start < second.end &&
  second.start < first.end;

export const isCartTransitionConflict = (
  reservation: Pick<Reservation, "cart" | "start" | "kind">,
  allowCartA = false,
) =>
  reservation.kind === "Aula" &&
  (reservation.start === "11:50" || reservation.start === "12:00") &&
  reservation.cart === "Carrinho A" &&
  !allowCartA;

const filterCartATransitionSlots = <T extends Pick<CartScheduleSlot, "start">>(
  cartName: string,
  slots: T[],
): T[] => cartName === "Carrinho A"
  ? slots.filter((slot) => !isCartTransitionConflict({
      cart: cartName,
      start: slot.start,
      kind: "Aula",
    }))
  : slots;

const teacherStorageKey = "controle-carrinhos-teacher";
const reservationStorageKey = "controle-carrinhos-reservations";
export const reservationChangeStorageKey = "controle-carrinhos-reservation-change";
export const reservationChangeEventName = "controle-carrinhos-reservation-change";
const cartStorageKey = "controle-carrinhos-carts";
const teacherAccountsStorageKey = "controle-carrinhos-teacher-accounts";
const rememberedTeacherStorageKey = "controle-carrinhos-remembered-teacher";
const wifiPointsStorageKey = "controle-carrinhos-wifi-points";
const wifiRoomsStorageKey = "controle-carrinhos-wifi-rooms";
const operatorAccountsStorageKey = "controle-carrinhos-operator-accounts";
const movementsStorageKey = "controle-carrinhos-movements";
export const movementChangeEventName = "controle-carrinhos-movement-change";
export const movementStorageKey = "controle-carrinhos-movements";
export const syncChannelName = "controle-carrinhos-sync";
const movementSettingsStorageKey = "controle-carrinhos-movement-settings";
const adminAccountsStorageKey = "controle-carrinhos-admin-accounts";
const cartSchedulesStorageKey = "controle-carrinhos-cart-schedules";
const cleanDefaultStateKey = "controle-carrinhos-clean-default-v3";
const secureAuthMigrationKey = "controle-carrinhos-secure-auth-v1";

const cloneDefaultCarts = () => initialCarts.map((cart) => ({
  ...cart,
  unavailableUnits: [...cart.unavailableUnits],
  reservedUnits: [...cart.reservedUnits],
  deletedUnits: [...(cart.deletedUnits ?? [])],
}));

const cloneDefaultSchedules = () => normalizeCartSchedules(defaultCartSchedules);

const initializeCleanDefaultState = () => {
  if (typeof window === "undefined") return;
  if (window.localStorage.getItem(secureAuthMigrationKey) !== "1") {
    for (const key of [
      adminAccountsStorageKey,
      operatorAccountsStorageKey,
      "controle-carrinhos-role",
      "controle-carrinhos-auth-session",
      "controle-carrinhos-super-admin",
    ]) {
      window.localStorage.removeItem(key);
    }
    try {
      const storedTeachers = window.localStorage.getItem(teacherAccountsStorageKey);
      if (storedTeachers) {
        const accounts = JSON.parse(storedTeachers) as TeacherAccount[];
        window.localStorage.setItem(
          teacherAccountsStorageKey,
          JSON.stringify(accounts.map(({ password: _password, ...account }) => ({
            ...account,
            mustSetPassword: true,
          }))),
        );
      }
    } catch {
      window.localStorage.removeItem(teacherAccountsStorageKey);
    }
    window.localStorage.setItem(secureAuthMigrationKey, "1");
  }
  if (window.localStorage.getItem(cleanDefaultStateKey) === "1") return;
  [
    teacherStorageKey,
    reservationStorageKey,
    cartStorageKey,
    teacherAccountsStorageKey,
    rememberedTeacherStorageKey,
    wifiPointsStorageKey,
    wifiRoomsStorageKey,
    operatorAccountsStorageKey,
    movementsStorageKey,
    movementSettingsStorageKey,
    "controle-carrinhos-campus-settings",
    "controle-carrinhos-operator-settings",
    "controle-carrinhos-rooms",
    "controle-carrinhos-admin-name",
    "controle-carrinhos-operator-name",
    "controle-carrinhos-role",
    "controle-carrinhos-auth-session",
    "controle-carrinhos-remembered-operator-name",
    "controle-carrinhos-super-admin",
  ].forEach((key) => window.localStorage.removeItem(key));
  window.localStorage.setItem(cartStorageKey, JSON.stringify(cloneDefaultCarts()));
  window.localStorage.setItem(cartSchedulesStorageKey, JSON.stringify(cloneDefaultSchedules()));
  window.localStorage.setItem(cleanDefaultStateKey, "1");
};

export const addDaysISO = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

export const defaultTeacher: TeacherProfile = {
  name: "",
  email: "",
  segment: "Fundamental 2",
  subject: "",
};

export const initialReservations: Reservation[] = [
  {
    id: 1,
    teacher: "Marina Lopes",
    segment: "Fundamental 2",
    subject: "Ciências",
    className: "8º ano B · Ciências",
    room: "Laboratório 02",
    period: "Manhã",
    date: todayISO(),
    start: "07:00",
    end: "07:45",
    cart: "Carrinho A",
    status: "Confirmada",
    kind: "Aula",
    quantity: 30,
  },
  {
    id: 2,
    teacher: "Rafael Nunes",
    segment: "Fundamental 2",
    subject: "Matemática",
    className: "7º ano A · Matemática",
    room: "Sala 14",
    period: "Manhã",
    date: todayISO(),
    start: "09:15",
    end: "10:20",
    cart: "Carrinho B",
    status: "Confirmada",
    kind: "Aula",
    quantity: 30,
  },
  {
    id: 3,
    teacher: "Bianca Reis",
    segment: "Fundamental 2",
    subject: "Geografia",
    className: "9º ano C · Geografia",
    room: "Sala 21",
    period: "Manhã",
    date: todayISO(),
    start: "11:50",
    end: "12:45",
    cart: "Carrinho A",
    status: "Aguardando",
    kind: "Aula",
    quantity: 30,
  },
  {
    id: 4,
    teacher: "Caio Martins",
    segment: "Fundamental 1",
    subject: "Português",
    className: "6º ano A · Português",
    room: "Sala 08",
    period: "Tarde",
    date: todayISO(),
    start: "13:30",
    end: "14:15",
    cart: "Carrinho C",
    status: "Concluída",
    kind: "Aula",
    quantity: 25,
  },
  {
    id: 5,
    teacher: "Lívia Costa",
    segment: "Fundamental 2",
    subject: "História",
    className: "8º ano A · História",
    room: "Sala 18",
    period: "Manhã",
    date: addDaysISO(1),
    start: "08:30",
    end: "09:15",
    cart: "Carrinho C",
    status: "Confirmada",
    kind: "Aula",
    quantity: 30,
  },
];

export const initialCarts: Cart[] = [
  {
    id: "a",
    name: "Carrinho A",
    code: "A",
    prefix: "A",
    total: 60,
    available: 55,
    location: "Armário A · Bloco 1",
    status: "Pronto",
    lastCheck: "Hoje, 06:52",
    accent: "bg-[hsl(var(--primary))]",
    unavailable: false,
    unavailableUnits: ["A3", "A12", "A27", "A44", "A58"],
    reservedUnits: [],
    reserveCapacity: 0,
  },
  {
    id: "b",
    name: "Carrinho B",
    code: "B",
    prefix: "B",
    total: 58,
    available: 54,
    location: "Armário B · Bloco 1",
    status: "Pronto",
    lastCheck: "Hoje, 06:48",
    accent: "bg-[hsl(var(--accent))]",
    unavailable: false,
    unavailableUnits: ["B8", "B19", "B37", "B51"],
    reservedUnits: ["B49", "B50", "B51", "B52", "B53", "B54", "B55", "B56", "B57", "B58"],
    reserveCapacity: 10,
  },
  {
    id: "c",
    name: "Carrinho C",
    code: "C",
    prefix: "C",
    total: 55,
    available: 51,
    location: "Armário C · Bloco 2",
    status: "Em uso",
    lastCheck: "Hoje, 06:41",
    accent: "bg-[hsl(var(--primary))]",
    unavailable: false,
    unavailableUnits: ["C4", "C16", "C33", "C48"],
    reservedUnits: ["C46", "C47", "C48", "C49", "C50", "C51", "C52", "C53", "C54", "C55"],
    reserveCapacity: 10,
  },
];

export const initialTeacherAccounts: TeacherAccount[] = [
  {
    id: "teacher-marina",
    ...defaultTeacher,
    password: undefined,
    mustSetPassword: true,
  },
  {
    id: "teacher-rafael",
    name: "Rafael Nunes",
    email: "rafael.nunes@campus.edu.br",
    segment: "Fundamental 2",
    subject: "Matemática",
    password: undefined,
    mustSetPassword: true,
  },
  {
    id: "teacher-bianca",
    name: "Bianca Reis",
    email: "bianca.reis@campus.edu.br",
    segment: "Fundamental 2",
    subject: "Geografia",
    password: undefined,
    mustSetPassword: true,
  },
];
export const initialOperatorAccounts: OperatorAccount[] = [];
export const initialAdminAccounts: AdminAccount[] = [];

export const initialWifiPoints: WifiPoint[] = [
  {
    id: "point-01",
    name: "Bloco 1 · Térreo",
    point: "Ponto AP-01",
    type: "Ponto fixo",
    location: "Armário de rede · Bloco 1",
    rack: "Rack B1 · porta 08",
    status: "Disponível",
  },
  {
    id: "point-02",
    name: "Bloco 1 · 2º andar",
    point: "Ponto AP-02",
    type: "Ponto fixo",
    location: "Armário de rede · Bloco 1",
    rack: "Rack B1 · porta 14",
    status: "Disponível",
  },
  {
    id: "point-03",
    name: "Laboratórios · Bloco 2",
    point: "Ponto AP-03",
    type: "Ponto fixo",
    location: "Sala técnica · Bloco 2",
    rack: "Rack B2 · porta 03",
    status: "Em manutenção",
  },
  {
    id: "point-04",
    name: "Antena volante 01",
    point: "Antena AV-01",
    type: "Antena volante",
    location: "Armário de conectividade",
    rack: "Rack móvel · porta 01",
    status: "Disponível",
  },
  {
    id: "point-05",
    name: "Antena volante 02",
    point: "Antena AV-02",
    type: "Antena volante",
    location: "Armário de conectividade",
    rack: "Rack móvel · porta 02",
    status: "Disponível",
  },
];

export const initialWifiRooms = [
  { room: "Sala 08", hasWifi: false },
  { room: "Sala 14", hasWifi: true },
  { room: "Sala 18", hasWifi: true },
  { room: "Sala 21", hasWifi: false },
  { room: "Laboratório 02", hasWifi: true },
];
export const findWifiRoom = (
  wifiRooms: readonly { room: string; hasWifi: boolean }[],
  roomName: string,
) => {
  const normalizedRoomName = roomName.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
  return wifiRooms.find(
    (room) =>
      room.room.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR") ===
      normalizedRoomName,
  );
};
export const hasFixedWifiCoverage = (
  wifiRooms: readonly { room: string; hasWifi: boolean }[],
  roomName: string,
) => findWifiRoom(wifiRooms, roomName)?.hasWifi ?? true;
export type MovementSettings = {
  alertIntervalMinutes: number;
  alertRepeat: number;
  autoComplete: boolean;
  earlyWarningMinutes: number;
  earlyWarningEnabled: boolean;
  allowCartATransitionScheduling: boolean;
  fullscreenReminderEnabled: boolean;
};
export type CampusSettings = {
  campusName: string;
  coordinatorName: string;
  agendaLabel: string;
  reservationsEnabled: boolean;
  reservationLimit: number;
  sameDayBookingEnabled: boolean;
  sameDayBookingWindows: ReservationTimeWindow[];
  reservationFreezeEnabled: boolean;
  reservationFreezeHours: number;
  sessionDurationHours: number;
  reserveUnits: string[];
  reserveResponsiblePeople?: ReserveResponsiblePerson[];
};
export type ReservationTimeWindow = {
  start: string;
  end: string;
};
export const defaultCampusSettings: CampusSettings = {
  campusName: "",
  coordinatorName: "",
  agendaLabel: "Agenda",
  reservationsEnabled: true,
  reservationLimit: 10,
  sameDayBookingEnabled: false,
  sameDayBookingWindows: [{ start: "12:00", end: "13:00" }],
  reservationFreezeEnabled: true,
  reservationFreezeHours: 24,
  sessionDurationHours: 12,
  reserveUnits: [],
  reserveResponsiblePeople: [],
};

const normalizeCampusSettings = (
  settings: Partial<CampusSettings>,
): CampusSettings => ({
  ...defaultCampusSettings,
  ...settings,
  reservationFreezeEnabled:
    settings.reservationFreezeEnabled ??
    settings.reservationFreezeHours !== 0,
});

const validTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const brazilDateTimeParts = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${value("year")}-${value("month")}-${value("day")}`,
    time: `${value("hour")}:${value("minute")}`,
  };
};
const isTimeInsideWindow = (
  start: string,
  end: string,
  windows: ReservationTimeWindow[],
  requireFullContainment: boolean,
) => windows.some((window) =>
  validTime(window.start) &&
  validTime(window.end) &&
  window.start < window.end &&
  (requireFullContainment
    ? start >= window.start && end <= window.end
    : start >= window.start && start < window.end),
);
export const isSameDayReservationAllowed = (
  date: string,
  start: string,
  end: string,
  settings: Pick<CampusSettings, "sameDayBookingEnabled" | "sameDayBookingWindows">,
  now = new Date(),
) => {
  if (
    !settings.sameDayBookingEnabled ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !validTime(start) ||
    !validTime(end) ||
    start >= end
  ) return false;
  const current = brazilDateTimeParts(now);
  return date === current.date &&
    start > current.time &&
    isTimeInsideWindow(start, end, settings.sameDayBookingWindows, true);
};
export const reservationSameDayWindowLabel = (
  windows: ReservationTimeWindow[] = defaultCampusSettings.sameDayBookingWindows,
) => windows
  .filter((window) => validTime(window.start) && validTime(window.end) && window.start < window.end)
  .map((window) => `${window.start}–${window.end}`)
  .join(", ");
export const emptyCartSchedules: Record<string, CartScheduleTemplate> = {};
export const defaultMovementSettings: MovementSettings = {
  alertIntervalMinutes: 10,
  alertRepeat: 2,
  autoComplete: true,
  earlyWarningMinutes: 10,
  earlyWarningEnabled: true,
  allowCartATransitionScheduling: false,
  fullscreenReminderEnabled: true,
};

export const normalizeMovementSettings = (
  settings: Partial<MovementSettings> = {},
): MovementSettings => ({
  ...defaultMovementSettings,
  ...settings,
  allowCartATransitionScheduling: false,
  fullscreenReminderEnabled: true,
});

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const saved = window.localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    return fallback;
  }
}

type CampusDataValue = {
  teacher: TeacherProfile;
  updateTeacher: (profile: TeacherProfile) => void;
  updateTeacherPassword: (currentPassword: string, nextPassword: string) => boolean;
  teacherAccounts: TeacherAccount[];
  addTeacherAccounts: (
    entries: Array<Omit<TeacherAccount, "id" | "password" | "mustSetPassword">>,
  ) => void;
  markMovementNotAttended: (reservationId: number) => void;
  deleteTeacherAccount: (id: string) => void;
  resetTeacherPassword: (id: string) => void;
  completeTeacherRegistration: (
    id: string,
    name: string,
    password: string,
  ) => TeacherRegistrationResult;
  authenticateTeacher: (name: string, password: string) => TeacherAuthResult;
  rememberTeacherLogin: (id: string, remember: boolean) => void;
  getRememberedTeacher: () => TeacherAccount | null;
  clearRememberedTeacher: () => void;
  operatorAccounts: OperatorAccount[];
  adminAccounts: AdminAccount[];
  updateAdminAccount: (id: string, name: string, password: string) => boolean;
  updateOperatorAccount: (id: string, name: string, password: string, isAdmin: boolean) => boolean;
  deleteAdminAccount: (id: string) => boolean;
  authenticateAdmin: (name: string, password: string) => AdminAccount | null;
  addOperatorAccount: (
    name: string,
    password: string,
    isAdmin?: boolean,
  ) => OperatorRegistrationResult;
  deleteOperatorAccount: (id: string) => void;
  authenticateOperator: (name: string, password: string) => OperatorAccount | null;
  movements: CartMovement[];
  updateMovementStatus: (
    reservationId: number,
    status: MovementStatus,
    autoCompleted?: boolean,
    actor?: string,
    movedLate?: boolean,
  ) => void;
  reportNotReceived: (reservationId: number) => void;
  requestMovementAgain: (reservationId: number) => void;
  movementSettings: MovementSettings;
  updateMovementSettings: (settings: MovementSettings) => void;
  campusSettings: CampusSettings;
  updateCampusSettings: (settings: CampusSettings) => void;
  rememberReserveResponsiblePerson: (
    name: string,
    personType: ReserveResponsiblePersonType,
  ) => void;
  reservations: Reservation[];
  reservationsSyncError: string | null;
  operationalStateSyncError: string | null;
  replaceReservations: (
    next: Reservation[] | ((current: Reservation[]) => Reservation[]),
  ) => void;
  saveReservation: (
    data: Omit<Reservation, "id" | "status">,
    id?: number,
  ) => boolean;
  deleteReservation: (id: number) => void;
  carts: Cart[];
  cartSchedules: Record<string, CartScheduleTemplate>;
  updateCartSchedules: (cartName: string, next: CartScheduleTemplate) => void;
  replaceCartSchedules: (next: Record<string, CartScheduleTemplate>) => void;
  syncCartSchedules: (sourceCartNames: string[], targetCartNames: string[]) => void;
  addCart: (cart: Omit<Cart, "id">) => boolean;
  addCartUnit: (cartId: string) => string | null;
  deleteCart: (id: string) => boolean;
  toggleCartUnavailable: (id: string) => void;
  toggleCartUnitUnavailable: (cartId: string, unit: string) => void;
  setCartUnitsStatus: (
    cartId: string,
    units: string[],
    status: "unavailable" | "reserved",
  ) => boolean;
  setCartUnitUnavailableReason: (cartId: string, unit: string, reason: string) => void;
  updateReserveUnitAssignments: (
    units: string[],
    assignment: ReserveUnitAssignment | null,
  ) => void;
  deleteCartUnit: (cartId: string, unit: string) => boolean;
  deleteCartUnits: (cartId: string, units: string[]) => boolean;
  toggleCartUnitReserved: (cartId: string, unit: string) => void;
  restoreReservedUnits: (units?: string[]) => void;
  toggleCartMaintenance: (id: string) => void;
  wifiPoints: WifiPoint[];
  wifiRooms: typeof initialWifiRooms;
  toggleRoomWifi: (room: string) => void;
  updateWifiPointStatus: (id: string, status: WifiPoint["status"]) => void;
  updateWifiPoint: (id: string, data: Partial<Pick<WifiPoint, "name" | "point" | "rack" | "observations" | "assignedRoom">>) => void;
  addWifiPoint: (point: Omit<WifiPoint, "id">) => string;
  deleteWifiPoint: (id: string) => void;
  assignWifiPoint: (pointId: string, room: string | undefined) => void;
  assignMobileAntenna: (pointId: string, room: string | undefined) => void;
  releaseMobileAntenna: (pointId: string) => void;
  reserveAvailable: number;
  teacherReserved: number;
  resetData: (kind: "reservations" | "profiles" | "history" | "teachers" | "factory") => void;
};

const CampusDataContext = createContext<CampusDataValue | null>(null);

export function CampusDataProvider({ children }: { children: ReactNode }) {
  initializeCleanDefaultState();
  const [teacher, setTeacher] = useState<TeacherProfile>(() => ({
    ...defaultTeacher,
    ...readStorage<Partial<TeacherProfile>>(teacherStorageKey, {}),
  }));
  const [reservations, setReservations] = useState<Reservation[]>(() =>
    readStorage<Partial<Reservation>[]>(
      reservationStorageKey,
      [],
    ).map(
      (item) =>
        ({
          ...item,
          segment: item.segment ?? "Fundamental 2",
          subject: item.subject ?? "",
          kind: item.kind ?? "Aula",
          quantity: item.quantity ?? 1,
        }) as Reservation,
    ),
  );
  const reservationsRef = useRef(reservations);
  const reservationsRevisionRef = useRef(0);
  const [reservationsSyncError, setReservationsSyncError] = useState<string | null>(null);
  useEffect(() => {
    if (import.meta.env.MODE === "test") return;
    let active = true;
    const syncReservations = () => {
      if (!getAuthenticatedRole()) return Promise.resolve();
      const revisionAtStart = reservationsRevisionRef.current;
      return loadSharedReservations()
        .then((sharedReservations) => {
          if (!active || reservationsRevisionRef.current !== revisionAtStart) return;
          const serializedReservations = JSON.stringify(sharedReservations);
          reservationsRef.current = sharedReservations;
          setReservations((currentReservations) =>
            JSON.stringify(currentReservations) === serializedReservations
              ? currentReservations
              : sharedReservations,
          );
          window.localStorage.setItem(reservationStorageKey, serializedReservations);
          setReservationsSyncError(null);
        })
        .catch((error: unknown) => {
          if (!active) return;
          setReservationsSyncError(
            error instanceof Error
              ? `Não foi possível carregar a agenda compartilhada: ${error.message}`
              : "Não foi possível carregar a agenda compartilhada.",
          );
        });
    };
    let syncInFlight: Promise<void> | null = null;
    const refreshReservations = () => {
      if (syncInFlight) return syncInFlight;
      syncInFlight = syncReservations().finally(() => {
        syncInFlight = null;
      });
      return syncInFlight;
    };
    const handleSessionChange = () => {
      if (getAuthenticatedRole()) {
        void refreshReservations();
      } else {
        reservationsRevisionRef.current += 1;
        reservationsRef.current = [];
        setReservations([]);
        window.localStorage.removeItem(reservationStorageKey);
      }
    };
    const unsubscribeManualRefresh = onSharedReservationsRefresh((complete) => {
      void refreshReservations().finally(complete);
    });
    const unsubscribeSession = onAuthenticatedSessionChange(handleSessionChange);
    if (getAuthenticatedRole()) void refreshReservations();
    const interval = window.setInterval(() => void refreshReservations(), 15_000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refreshReservations();
    };
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      active = false;
      unsubscribeManualRefresh();
      unsubscribeSession();
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);
  const [campusSettings, setCampusSettings] = useState<CampusSettings>(() => {
    const savedSettings = readStorage<Partial<CampusSettings>>(
      "controle-carrinhos-campus-settings",
      {},
    );
    return {
      ...normalizeCampusSettings(savedSettings),
      campusName:
        savedSettings.campusName === "Colégio Vila Nova"
          ? ""
          : savedSettings.campusName ?? defaultCampusSettings.campusName,
    };
  });
  const campusSettingsRef = useRef(campusSettings);
  campusSettingsRef.current = campusSettings;
  const [carts, setCarts] = useState<Cart[]>(() =>
    readStorage<Partial<Cart>[]>(cartStorageKey, cloneDefaultCarts()).map(
      (cart) => {
        const unavailableUnits = Array.from(new Set(cart.unavailableUnits ?? []));
        const deletedUnits = Array.from(new Set(cart.deletedUnits ?? []));
        const unavailableUnitReasons = Object.fromEntries(
          Object.entries(cart.unavailableUnitReasons ?? {}).filter(
            ([unit, reason]) =>
              unavailableUnits.includes(unit) &&
              typeof reason === "string" &&
              reason.trim().length > 0,
          ),
        );
        const reservedUnits = Array.from(
          new Set((cart.reservedUnits ?? []).filter((unit) => !unavailableUnits.includes(unit) && !deletedUnits.includes(unit))),
        );
        const validCartUnits = new Set(
          Array.from(
            { length: Math.max(0, cart.total ?? 0) },
            (_, index) => `${cart.prefix}${index + 1}`,
          ).filter((unit) => !deletedUnits.includes(unit)),
        );
        const reserveAssignments = Object.fromEntries(
          Object.entries(cart.reserveAssignments ?? {}).filter(
            ([unit, assignment]) =>
              validCartUnits.has(unit) &&
              typeof assignment?.teacher === "string" &&
              assignment.teacher.trim().length > 0 &&
              typeof assignment.date === "string" &&
              /^\d{4}-\d{2}-\d{2}$/.test(assignment.date),
          ),
        );
        return {
          ...cart,
          unavailable: cart.unavailable ?? false,
          unavailableUnits,
          unavailableUnitReasons,
          reservedUnits,
          reserveAssignments,
          deletedUnits,
          available: Math.max(0, (cart.total ?? 0) - unavailableUnits.length - deletedUnits.length),
          reserveCapacity:
            cart.reserveCapacity ??
            (cart.code === "B" || cart.code === "C" ? 10 : 0),
        } as Cart;
      },
    ),
  );
  const [cartSchedules, setCartSchedules] = useState<Record<string, CartScheduleTemplate>>(() =>
    normalizeCartSchedules(readStorage(cartSchedulesStorageKey, cloneDefaultSchedules())),
  );
  const updateCartSchedules = (cartName: string, next: CartScheduleTemplate) => {
    const normalized: CartScheduleTemplate = {
      "Manhã": (next["Manhã"] ?? []).map((slot) => ({ ...slot, id: slot.id || `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` })).filter((slot) => slot.start && slot.end && slot.start < slot.end),
      "Tarde": (next["Tarde"] ?? []).map((slot) => ({ ...slot, id: slot.id || `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` })).filter((slot) => slot.start && slot.end && slot.start < slot.end),
      weekdays: Object.fromEntries(
        Object.entries(next.weekdays ?? {}).map(([weekday, periods]) => [
          weekday,
          Object.fromEntries(
            (["Manhã", "Tarde"] as const)
              .filter((period) => Array.isArray(periods?.[period]))
              .map((period) => [
                period,
                periods?.[period]?.map((slot) => ({
                  ...slot,
                  id: slot.id || `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                })).filter((slot) => slot.start && slot.end && slot.start < slot.end),
              ]),
          ),
        ]),
      ) as CartScheduleTemplate["weekdays"],
    };
    persistCartSchedules({ ...cartSchedules, [cartName]: normalized });
  };
  const replaceCartSchedules = (next: Record<string, CartScheduleTemplate>) => {
    persistCartSchedules(next);
  };
  const syncCartSchedules = (sourceCartNames: string[], targetCartNames: string[]) => {
    const cartNames = Object.keys(cartSchedules).length > 0 ? Object.keys(cartSchedules) : carts.map((cart) => cart.name);
    const sources = sourceCartNames.length ? sourceCartNames : cartNames;
    const targets = targetCartNames.length ? targetCartNames : cartNames;
    const nextSchedules = { ...cartSchedules };
    const sourceTemplates = sources
      .map((name) => [name, nextSchedules[name] ?? defaultCartSchedules[name] ?? buildCartSchedule(name)] as const)
      .filter((entry): entry is readonly [string, CartScheduleTemplate] => Boolean(entry[1]));
    if (!sourceTemplates.length) return;
    const baseTemplate = sourceTemplates[0][1];
    targets.forEach((cartName) => {
      const source = sourceTemplates.find(([name]) => name === cartName)?.[1] ?? baseTemplate;
      nextSchedules[cartName] = {
        "Manhã": source["Manhã"].map((slot) => ({ ...slot, id: slot.id || `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` })),
        "Tarde": source["Tarde"].map((slot) => ({ ...slot, id: slot.id || `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` })),
        weekdays: Object.fromEntries(
          Object.entries(source.weekdays ?? {}).map(([weekday, periods]) => [
            weekday,
            Object.fromEntries(
              Object.entries(periods ?? {}).map(([period, slots]) => [
                period,
                (slots ?? []).map((slot) => ({ ...slot })),
              ]),
            ),
          ]),
        ) as CartScheduleTemplate["weekdays"],
      };
    });
    persistCartSchedules(nextSchedules);
  };
  const [teacherAccounts, setTeacherAccounts] = useState<TeacherAccount[]>(() =>
    readStorage(teacherAccountsStorageKey, []),
  );
  const [wifiPoints, setWifiPoints] = useState<WifiPoint[]>(() =>
    readStorage(wifiPointsStorageKey, []),
  );
  const [wifiRooms, setWifiRooms] = useState<typeof initialWifiRooms>(() =>
    readStorage(wifiRoomsStorageKey, []),
  );
  const [operatorAccounts, setOperatorAccounts] = useState<OperatorAccount[]>(() =>
    [],
  );
  const [adminAccounts, setAdminAccounts] = useState<AdminAccount[]>(() =>
    [],
  );
  const [movements, setMovements] = useState<CartMovement[]>(() =>
    readStorage<Partial<CartMovement>[]>(movementsStorageKey, []).map((item) => ({
      reservationId: item.reservationId as number,
      status: item.status ?? "Não movido",
      updatedAt: item.updatedAt ?? new Date().toISOString(),
      notReceived: item.notReceived ?? false,
      autoCompleted: item.autoCompleted ?? false,
      requestCount: item.requestCount ?? (item.notReceived ? 1 : 0),
      movedBy: item.movedBy,
      completedBy: item.completedBy,
      movedAt: item.movedAt,
      completedAt: item.completedAt,
      movedLate: item.movedLate ?? false,
      notReceivedAt: item.notReceivedAt,
      notAttendedAt: item.notAttendedAt,
      requestAgainAt: item.requestAgainAt,
      confirmedBy: item.confirmedBy,
      confirmedAt: item.confirmedAt,
    })),
  );
  const movementsRef = useRef(movements);
  useEffect(() => {
    const syncMovements = (event: StorageEvent) => {
      if (event.key !== movementsStorageKey || !event.newValue) return;
      const parsed = JSON.parse(event.newValue) as Partial<CartMovement>[];
      const next = parsed.map((item) => ({
        reservationId: item.reservationId as number,
        status: item.status ?? "Não movido",
        updatedAt: item.updatedAt ?? new Date().toISOString(),
        notReceived: item.notReceived ?? false,
        autoCompleted: item.autoCompleted ?? false,
        requestCount: item.requestCount ?? (item.notReceived ? 1 : 0),
        movedBy: item.movedBy,
        completedBy: item.completedBy,
        movedAt: item.movedAt,
        completedAt: item.completedAt,
        movedLate: item.movedLate ?? false,
        notReceivedAt: item.notReceivedAt,
        notAttendedAt: item.notAttendedAt,
        requestAgainAt: item.requestAgainAt,
        confirmedBy: item.confirmedBy,
        confirmedAt: item.confirmedAt,
      }));
      movementsRef.current = next;
      setMovements(next);
    };
    const syncMovementEvent = (event: Event) => {
      const parsed = (event as CustomEvent<Partial<CartMovement>[]>).detail;
      if (!Array.isArray(parsed)) return;
      const next = parsed.map((item) => ({
        reservationId: item.reservationId as number,
        status: item.status ?? "Não movido",
        updatedAt: item.updatedAt ?? new Date().toISOString(),
        notReceived: item.notReceived ?? false,
        autoCompleted: item.autoCompleted ?? false,
        requestCount: item.requestCount ?? (item.notReceived ? 1 : 0),
        movedBy: item.movedBy,
        completedBy: item.completedBy,
        movedAt: item.movedAt,
        completedAt: item.completedAt,
        movedLate: item.movedLate ?? false,
        notReceivedAt: item.notReceivedAt,
        notAttendedAt: item.notAttendedAt,
        requestAgainAt: item.requestAgainAt,
        confirmedBy: item.confirmedBy,
        confirmedAt: item.confirmedAt,
      }));
      movementsRef.current = next;
      setMovements(next);
    };
    window.addEventListener("storage", syncMovements);
    window.addEventListener(movementChangeEventName, syncMovementEvent);
    return () => {
      window.removeEventListener("storage", syncMovements);
      window.removeEventListener(movementChangeEventName, syncMovementEvent);
    };
  }, []);
  const [movementSettings, setMovementSettings] = useState<MovementSettings>(() =>
    normalizeMovementSettings(readStorage<Partial<MovementSettings>>(
      movementSettingsStorageKey,
      {},
    )),
  );
  const [operationalStateSyncError, setOperationalStateSyncError] = useState<string | null>(null);
  const operationalStateReadyRef = useRef(false);
  const operationalStateUpdatedAtRef = useRef<string | null>(null);
  const operationalStateSaveQueueRef = useRef(Promise.resolve());
  const operationalStateSyncedSignatureRef = useRef<string | null>(null);
  const operationalStateSyncedStateRef = useRef<OperationalState | null>(null);
  const [operationalStateReady, setOperationalStateReady] = useState(false);
  const applyOperationalStateRef = useRef<
    (state: OperationalState, syncedState?: OperationalState) => void
  >(() => {});
  const restoreDeletedUnitsRef = useRef(false);
  const operationalStateCurrent: OperationalState = {
    [cartStorageKey]: carts,
    [cartSchedulesStorageKey]: cartSchedules,
    [wifiPointsStorageKey]: wifiPoints,
    [wifiRoomsStorageKey]: wifiRooms,
    [movementsStorageKey]: movements,
    [movementSettingsStorageKey]: movementSettings,
    "controle-carrinhos-campus-settings": campusSettings,
  };
  const operationalStateCurrentRef = useRef(operationalStateCurrent);
  operationalStateCurrentRef.current = operationalStateCurrent;

  useEffect(() => {
    if (import.meta.env.MODE === "test") {
      setOperationalStateReady(true);
      return;
    }
    let active = true;
    const applyOperationalState = (
      state: OperationalState,
      syncedState: OperationalState = state,
    ) => {
      const mergedState = {
        ...operationalStateCurrentRef.current,
        ...state,
      };
      if (getAuthenticatedRole() === "user") {
        mergedState[wifiPointsStorageKey] = [];
        mergedState[wifiRoomsStorageKey] = [];
        mergedState[movementsStorageKey] = [];
      }
      const mergedMovementSettings = mergedState[movementSettingsStorageKey];
      if (
        mergedMovementSettings &&
        typeof mergedMovementSettings === "object" &&
        !Array.isArray(mergedMovementSettings)
      ) {
        mergedState[movementSettingsStorageKey] = normalizeMovementSettings(
          mergedMovementSettings as Partial<MovementSettings>,
        );
      }
      operationalStateCurrentRef.current = mergedState;
      for (const key of operationalStateStorageKeys) {
        const value = mergedState[key];
        if (value === undefined) continue;
        if (key === cartStorageKey && Array.isArray(value)) {
          setCarts(value as Cart[]);
        } else if (key === cartSchedulesStorageKey && typeof value === "object" && !Array.isArray(value) && value !== null) {
          setCartSchedules(normalizeCartSchedules(value as Record<string, CartScheduleTemplate>));
        } else if (key === wifiPointsStorageKey && Array.isArray(value)) {
          setWifiPoints(value as WifiPoint[]);
        } else if (key === wifiRoomsStorageKey && Array.isArray(value)) {
          setWifiRooms(value as typeof initialWifiRooms);
        } else if (key === movementsStorageKey && Array.isArray(value)) {
          const nextMovements = value as CartMovement[];
          movementsRef.current = nextMovements;
          setMovements(nextMovements);
        } else if (key === movementSettingsStorageKey && typeof value === "object" && !Array.isArray(value) && value !== null) {
          setMovementSettings(normalizeMovementSettings(value as Partial<MovementSettings>));
        } else if (key === "controle-carrinhos-campus-settings" && typeof value === "object" && !Array.isArray(value) && value !== null) {
          setCampusSettings(normalizeCampusSettings(value as Partial<CampusSettings>));
        }
        window.localStorage.setItem(key, JSON.stringify(mergedState[key]));
      }
      operationalStateSyncedStateRef.current = syncedState;
      operationalStateSyncedSignatureRef.current = JSON.stringify(syncedState);
    };
    applyOperationalStateRef.current = applyOperationalState;
    const refreshOperationalState = async () => {
      if (!getAuthenticatedRole()) return;
      try {
        const result = await loadSharedOperationalState();
        if (!active) return;
        if (result.updatedAt === operationalStateUpdatedAtRef.current) return;
        const localSignature = JSON.stringify(operationalStateCurrentRef.current);
        if (
          operationalStateSyncedSignatureRef.current !== null &&
          localSignature !== operationalStateSyncedSignatureRef.current
        ) {
          setOperationalStateSyncError(
            "Os dados operacionais foram alterados em outro dispositivo. Atualize a página para carregar a versão mais recente.",
          );
          return;
        }
        operationalStateUpdatedAtRef.current = result.updatedAt;
        if (result.state) applyOperationalState(result.state);
        else {
          operationalStateSyncedStateRef.current = operationalStateCurrentRef.current;
          operationalStateSyncedSignatureRef.current = localSignature;
        }
        setOperationalStateSyncError(null);
      } catch (error) {
        if (!active) return;
        setOperationalStateSyncError(
          error instanceof Error
            ? `Não foi possível sincronizar os dados operacionais: ${error.message}`
            : "Não foi possível sincronizar os dados operacionais.",
        );
      }
    };
    const hydrateOperationalState = async () => {
      const role = getAuthenticatedRole();
      if (!role) {
        operationalStateReadyRef.current = false;
        setOperationalStateReady(false);
        return;
      }
      const localStateAtRequestStart = operationalStateCurrentRef.current;
      try {
        const result = await loadSharedOperationalState();
        if (!active) return;
        operationalStateUpdatedAtRef.current = result.updatedAt;
        if (result.state) {
          const {
            state,
            syncedState,
            hasLocalChanges,
          } = mergeOperationalStateWithLocalChanges(
            localStateAtRequestStart,
            operationalStateCurrentRef.current,
            result.state,
          );
          applyOperationalState(state, syncedState);
          if (hasLocalChanges) {
            operationalStateSyncedStateRef.current = syncedState;
            operationalStateSyncedSignatureRef.current = JSON.stringify(syncedState);
          }
        } else if (role === "admin" || role === "operator") {
          operationalStateSyncedSignatureRef.current =
            JSON.stringify(operationalStateCurrentRef.current);
          const initialState = Object.fromEntries(
            operationalStateStorageKeys.flatMap((key) => {
              const raw = window.localStorage.getItem(key);
              if (!raw) return [];
              try {
                return [[key, JSON.parse(raw)]];
              } catch {
                throw new Error(`O cache local de ${key} está inválido.`);
              }
            }),
          );
          const saved = await saveSharedOperationalState(initialState, null);
          if (!active) return;
          operationalStateUpdatedAtRef.current = saved.updatedAt;
          operationalStateSyncedStateRef.current = operationalStateCurrentRef.current;
          operationalStateSyncedSignatureRef.current =
            JSON.stringify(operationalStateCurrentRef.current);
        } else {
          operationalStateSyncedStateRef.current = operationalStateCurrentRef.current;
          operationalStateSyncedSignatureRef.current =
            JSON.stringify(operationalStateCurrentRef.current);
        }
        operationalStateReadyRef.current = true;
        setOperationalStateReady(true);
        setOperationalStateSyncError(null);
      } catch (error) {
        if (!active) return;
        setOperationalStateSyncError(
          error instanceof Error
            ? `Não foi possível sincronizar os dados operacionais: ${error.message}`
            : "Não foi possível sincronizar os dados operacionais.",
        );
      }
    };
    const unsubscribe = onAuthenticatedSessionChange(() => {
      if (!getAuthenticatedRole()) {
        operationalStateReadyRef.current = false;
        setOperationalStateReady(false);
        return;
      }
      void hydrateOperationalState();
    });
    const interval = window.setInterval(() => {
      void refreshOperationalState();
    }, 15_000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refreshOperationalState();
    };
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    if (getAuthenticatedRole()) void hydrateOperationalState();
    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);

  useEffect(() => {
    if (!operationalStateReady || !operationalStateReadyRef.current) return;
    if (getAuthenticatedRole() !== "admin" && getAuthenticatedRole() !== "operator") return;
    const state = operationalStateCurrent;
    const timer = window.setTimeout(() => {
      const save = operationalStateSaveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          let stateToSave = state;
          try {
            const result = await saveSharedOperationalState(
              stateToSave,
              operationalStateUpdatedAtRef.current,
              restoreDeletedUnitsRef.current,
            );
            return { result, stateToSave };
          } catch (error) {
            if (!(error instanceof OperationalStateConflictError)) throw error;
            const remote = await loadSharedOperationalState();
            if (!remote.state) throw error;
            const base = operationalStateSyncedStateRef.current ?? stateToSave;
            const local = operationalStateCurrentRef.current;
            const reconciliation = mergeOperationalStateWithLocalChanges(
              base,
              local,
              remote.state,
            );
            operationalStateUpdatedAtRef.current = remote.updatedAt;
            if (JSON.stringify(local) !== JSON.stringify(reconciliation.state)) {
              applyOperationalStateRef.current(reconciliation.state, remote.state);
            }
            operationalStateSyncedStateRef.current = remote.state;
            operationalStateSyncedSignatureRef.current = JSON.stringify(remote.state);
            if (!reconciliation.hasLocalChanges) {
              return { result: remote, stateToSave: reconciliation.state };
            }
            stateToSave = reconciliation.state;
            const result = await saveSharedOperationalState(
              stateToSave,
              remote.updatedAt,
              restoreDeletedUnitsRef.current,
            );
            return { result, stateToSave };
          }
        });
      operationalStateSaveQueueRef.current = save.then(
        () => undefined,
        () => undefined,
      );
      void save
        .then(({ result, stateToSave }) => {
          operationalStateUpdatedAtRef.current = result.updatedAt;
          restoreDeletedUnitsRef.current = false;
          const currentSignature = JSON.stringify(operationalStateCurrentRef.current);
          if (
            result.state &&
            currentSignature === JSON.stringify(stateToSave) &&
            JSON.stringify(result.state) !== JSON.stringify(stateToSave)
          ) {
            applyOperationalStateRef.current(result.state, result.state);
          }
          operationalStateSyncedStateRef.current = result.state ?? stateToSave;
          operationalStateSyncedSignatureRef.current = JSON.stringify(
            result.state ?? stateToSave,
          );
          setOperationalStateSyncError(null);
        })
        .catch((error: unknown) => {
          setOperationalStateSyncError(
            error instanceof Error
              ? `Não foi possível sincronizar os dados operacionais: ${error.message}`
              : "Não foi possível sincronizar os dados operacionais.",
          );
        });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [
    operationalStateReady,
    carts,
    cartSchedules,
    wifiPoints,
    wifiRooms,
    movements,
    movementSettings,
    campusSettings,
  ]);

  const persistTeacher = (next: TeacherProfile) => {
    setTeacher(next);
    window.localStorage.setItem(teacherStorageKey, JSON.stringify(next));
  };
  const persistReservations = (
    next: Reservation[],
    change?: { type: "created" | "updated" | "deleted"; reservation?: Reservation },
  ) => {
    reservationsRevisionRef.current += 1;
    reservationsRef.current = next;
    setReservations(next);
    window.localStorage.setItem(reservationStorageKey, JSON.stringify(next));
    if (change) {
      const event = {
        ...change,
        reservation: change.reservation,
        timestamp: new Date().toISOString(),
        source: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      };
      window.localStorage.setItem(reservationChangeStorageKey, JSON.stringify(event));
      window.dispatchEvent(new CustomEvent(reservationChangeEventName, { detail: event }));
      if ("BroadcastChannel" in window) {
        const channel = new BroadcastChannel(syncChannelName);
        channel.postMessage({ type: "reservations", change: event });
        channel.close();
      }
    }
  };
  useEffect(() => {
    const syncReservations = (event: StorageEvent) => {
      if (event.key !== reservationStorageKey || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as Partial<Reservation>[];
        const next = parsed.map((item) => ({
          ...item,
          segment: item.segment ?? "Fundamental 2",
          subject: item.subject ?? "",
          kind: item.kind ?? "Aula",
          quantity: item.quantity ?? 1,
        })) as Reservation[];
        reservationsRevisionRef.current += 1;
        reservationsRef.current = next;
        setReservations(next);
      } catch {
        // Ignore malformed data written by an older or interrupted session.
      }
    };
    window.addEventListener("storage", syncReservations);
    return () => window.removeEventListener("storage", syncReservations);
  }, []);
  const persistCarts = (next: Cart[]) => {
    setCarts(next);
    window.localStorage.setItem(cartStorageKey, JSON.stringify(next));
  };
  const persistCartSchedules = (next: Record<string, CartScheduleTemplate>) => {
    const normalized = normalizeCartSchedules(next);
    setCartSchedules(normalized);
    window.localStorage.setItem(cartSchedulesStorageKey, JSON.stringify(normalized));
  };
  const persistTeacherAccounts = (next: TeacherAccount[]) => {
    const safeAccounts = next.map(({ password: _password, ...account }) => ({
      ...account,
      mustSetPassword: true,
    }));
    setTeacherAccounts(safeAccounts);
    window.localStorage.setItem(
      teacherAccountsStorageKey,
      JSON.stringify(safeAccounts),
    );
  };
  const persistWifiPoints = (next: WifiPoint[]) => {
    setWifiPoints(next);
    window.localStorage.setItem(wifiPointsStorageKey, JSON.stringify(next));
  };
  const persistWifiRooms = (next: typeof initialWifiRooms) => {
    setWifiRooms(next);
    window.localStorage.setItem(wifiRoomsStorageKey, JSON.stringify(next));
  };
  const persistOperatorAccounts = (next: OperatorAccount[]) => {
    const safeAccounts = next.map((account) => ({ ...account, password: "" }));
    setOperatorAccounts(safeAccounts);
    window.localStorage.removeItem(operatorAccountsStorageKey);
  };
  const persistAdminAccounts = (next: AdminAccount[]) => {
    const safeAccounts = next.map((account) => ({ ...account, password: "" }));
    setAdminAccounts(safeAccounts);
    window.localStorage.removeItem(adminAccountsStorageKey);
  };
  const updateAdminAccount = (id: string, name: string, password: string) => {
    const normalized = name.trim().replace(/\s+/g, " ");
    if (normalized.length < 3 || password.length < 6 || adminAccounts.some((a) => a.id !== id && a.name.toLowerCase() === normalized.toLowerCase())) return false;
    persistAdminAccounts(adminAccounts.map((a) => a.id === id ? { ...a, name: normalized, password } : a));
    return true;
  };
  const updateOperatorAccount = (id: string, name: string, password: string, isAdmin: boolean) => {
    const normalized = name.trim().replace(/\s+/g, " ");
    if (normalized.length < 3 || password.length < 6 || operatorAccounts.some((a) => a.id !== id && a.name.toLowerCase() === normalized.toLowerCase())) return false;
    persistOperatorAccounts(operatorAccounts.map((a) => a.id === id ? { ...a, name: normalized, password, isAdmin } : a));
    return true;
  };
  const deleteAdminAccount = (id: string) => {
    const account = adminAccounts.find((item) => item.id === id);
    if (!account || account.isSuperAdmin || adminAccounts.length <= 1) return false;
    persistAdminAccounts(adminAccounts.filter((a) => a.id !== id));
    return true;
  };
  const addOperatorAccount = (
    name: string,
    password: string,
    isAdmin = false,
  ): OperatorRegistrationResult => {
    const normalizedName = name.trim().replace(/\s+/g, " ");
    if (normalizedName.length < 3) return "invalid-name";
    if (password.length < 6) return "invalid-password";
    if (
      operatorAccounts.some(
        (account) =>
          account.name.toLocaleLowerCase("pt-BR") ===
          normalizedName.toLocaleLowerCase("pt-BR"),
      )
    ) {
      return "name-taken";
    }
    const account: OperatorAccount = {
      id: `operator-${Date.now()}`,
      name: normalizedName,
      password,
      isAdmin,
    };
    persistOperatorAccounts([...operatorAccounts, account]);
    return account;
  };
  const deleteOperatorAccount = (id: string) => {
    persistOperatorAccounts(
      operatorAccounts.filter((account) => account.id !== id),
    );
  };
  const resetData = (kind: "reservations" | "profiles" | "history" | "teachers" | "factory") => {
    const superAdmins = adminAccounts.filter((account) => account.isSuperAdmin);
    const preservedSuperAdmins = superAdmins.length > 0
      ? superAdmins
      : initialAdminAccounts.filter((account) => account.isSuperAdmin);
    if (kind === "reservations" || kind === "history" || kind === "factory") {
      if (import.meta.env.MODE === "test") {
        persistReservations([]);
        persistMovements([]);
      } else {
        void clearSharedReservations()
          .then(() =>
            kind === "history" || kind === "factory"
              ? clearSharedHistory()
              : undefined,
          )
          .then(() => {
            persistReservations([]);
            persistMovements([]);
          })
          .catch((error: unknown) => {
            setReservationsSyncError(
              error instanceof Error
                ? `Não foi possível concluir a limpeza solicitada: ${error.message}`
                : "Não foi possível concluir a limpeza solicitada.",
            );
          });
      }
    }
    if (kind === "history") {
      window.localStorage.removeItem(rememberedTeacherStorageKey);
    }
    if (kind === "profiles" || kind === "factory") {
      persistTeacherAccounts([]);
      persistOperatorAccounts([]);
      persistAdminAccounts(preservedSuperAdmins);
      persistTeacher({ name: "", email: "", segment: "Fundamental 2", subject: "" });
      window.localStorage.removeItem(rememberedTeacherStorageKey);
    }
    if (kind === "teachers") {
      persistTeacherAccounts([]);
      persistTeacher({ name: "", email: "", segment: "Fundamental 2", subject: "" });
      window.localStorage.removeItem(rememberedTeacherStorageKey);
    }
    if (kind === "factory") {
      window.localStorage.removeItem("controle-carrinhos-auth-session");
      restoreDeletedUnitsRef.current = true;
      persistCarts(cloneDefaultCarts());
      persistCartSchedules(cloneDefaultSchedules());
      persistWifiPoints([]);
      persistWifiRooms([]);
      setMovementSettings(defaultMovementSettings);
      window.localStorage.setItem(movementSettingsStorageKey, JSON.stringify(defaultMovementSettings));
      setCampusSettings(defaultCampusSettings);
      window.localStorage.setItem("controle-carrinhos-campus-settings", JSON.stringify(defaultCampusSettings));
      window.localStorage.removeItem("controle-carrinhos-operator-settings");
      window.dispatchEvent(new Event("controle-carrinhos-clear-rooms"));
      persistAdminAccounts(preservedSuperAdmins);
    }
  };
  const persistMovements = (next: CartMovement[]) => {
    movementsRef.current = next;
    setMovements(next);
    window.localStorage.setItem(movementsStorageKey, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(movementChangeEventName, {
      detail: next,
    }));
    if ("BroadcastChannel" in window) {
      const channel = new BroadcastChannel(syncChannelName);
      channel.postMessage({ type: "movements", movements: next });
      channel.close();
    }
  };
  const updateMovementStatus = (
    reservationId: number,
    status: MovementStatus,
    autoCompleted = false,
    actor = autoCompleted ? "Conclusão automática" : "TI",
    movedLate?: boolean,
  ) => {
    const currentMovements = movementsRef.current;
    const current = currentMovements.find((item) => item.reservationId === reservationId);
    const nextItem: CartMovement = {
      reservationId,
      status,
      updatedAt: new Date().toISOString(),
      notReceived: current?.notReceived ?? false,
      autoCompleted,
      requestCount: current?.requestCount ?? 0,
      movedBy: status === "Movendo" ? actor : current?.movedBy,
      completedBy: status === "Concluído" ? actor : status === "Não movido" ? undefined : current?.completedBy,
      movedAt: status === "Movendo" ? new Date().toISOString() : current?.movedAt,
      completedAt: status === "Concluído" ? new Date().toISOString() : status === "Não movido" ? undefined : current?.completedAt,
      movedLate: movedLate ?? current?.movedLate ?? false,
      confirmedBy: status === "Concluído" && !autoCompleted ? actor : status === "Não movido" ? undefined : current?.confirmedBy,
      confirmedAt: status === "Concluído" && !autoCompleted ? new Date().toISOString() : status === "Não movido" ? undefined : current?.confirmedAt,
      notAttendedAt: status === "Não atendida" ? new Date().toISOString() : current?.notAttendedAt,
    };
    persistMovements([...currentMovements.filter((item) => item.reservationId !== reservationId), nextItem]);
  };
  const reportNotReceived = (reservationId: number) => {
    const currentMovements = movementsRef.current;
    const current = currentMovements.find((item) => item.reservationId === reservationId);
    if (current?.status === "Concluído" && !current.autoCompleted) return;
    const now = new Date().toISOString();
    const nextItem = { reservationId, status: "Não movido" as const, updatedAt: now, notReceived: true, autoCompleted: false, requestCount: (current?.requestCount ?? 0) + 1, notReceivedAt: now };
    persistMovements([...currentMovements.filter((item) => item.reservationId !== reservationId), { ...current, ...nextItem }]);
  };
  const markMovementNotAttended = (reservationId: number) => {
    const currentMovements = movementsRef.current;
    const current = currentMovements.find((item) => item.reservationId === reservationId);
    if (current?.status === "Movendo" || current?.status === "Concluído" || current?.status === "Não atendida") return;
    const now = new Date().toISOString();
    persistMovements([...currentMovements.filter((item) => item.reservationId !== reservationId), {
      reservationId,
      status: "Não atendida",
      updatedAt: now,
      notReceived: current?.notReceived ?? false,
      autoCompleted: false,
      requestCount: current?.requestCount ?? 0,
      movedBy: current?.movedBy,
      movedAt: current?.movedAt,
      movedLate: current?.movedLate,
      notReceivedAt: current?.notReceivedAt,
      notAttendedAt: now,
    }]);
  };
  const requestMovementAgain = (reservationId: number) => {
    const currentMovements = movementsRef.current;
    const current = currentMovements.find((item) => item.reservationId === reservationId);
    const now = new Date().toISOString();
    const nextItem = {
      ...current,
      reservationId,
      status: "Não movido" as const,
      updatedAt: now,
      notReceived: true,
      autoCompleted: false,
      requestCount: (current?.requestCount ?? 0) + 1,
      notReceivedAt: current?.notReceivedAt ?? now,
      requestAgainAt: now,
    };
    persistMovements([...currentMovements.filter((item) => item.reservationId !== reservationId), nextItem]);
  };
  const updateMovementSettings = (settings: MovementSettings) => {
    const normalized = normalizeMovementSettings(settings);
    setMovementSettings(normalized);
    window.localStorage.setItem(movementSettingsStorageKey, JSON.stringify(normalized));
  };
  const updateCampusSettings = (settings: CampusSettings) => {
    const next = { ...defaultCampusSettings, ...settings, reservationLimit: Math.max(1, settings.reservationLimit) };
    campusSettingsRef.current = next;
    setCampusSettings(next);
    window.localStorage.setItem("controle-carrinhos-campus-settings", JSON.stringify(next));
  };
  const rememberReserveResponsiblePerson = (
    name: string,
    personType: ReserveResponsiblePersonType,
  ) => {
    const normalizedName = name.trim().replace(/\s+/g, " ");
    if (!normalizedName) return;
    const currentSettings = campusSettingsRef.current;
    const existingPeople = currentSettings.reserveResponsiblePeople ?? [];
    const existingIndex = existingPeople.findIndex(
      (person) =>
        person.name.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR") ===
        normalizedName.toLocaleLowerCase("pt-BR"),
    );
    const reserveResponsiblePeople = [...existingPeople];
    if (existingIndex === -1) {
      reserveResponsiblePeople.push({ name: normalizedName, personType });
    } else {
      reserveResponsiblePeople[existingIndex] = {
        ...reserveResponsiblePeople[existingIndex],
        personType,
      };
    }
    updateCampusSettings({ ...currentSettings, reserveResponsiblePeople });
  };

  const saveReservation = (
    data: Omit<Reservation, "id" | "status">,
    id?: number,
  ): boolean => {
    if (!isWeekdayISO(data.date)) return false;
    if (data.kind === "Reserva" && !campusSettings.reservationsEnabled) return false;
    if (data.kind === "Reserva" && data.start >= data.end) return false;
    if (data.kind === "Reserva" && data.quantity > campusSettings.reservationLimit) return false;
    const availableReserveUnits = carts
      .filter((cart) => cart.reserveCapacity > 0 || cart.reservedUnits.length > 0)
      .flatMap((cart) =>
        cart.reservedUnits.filter(
          (unit) =>
            !cart.unavailable &&
            !cart.unavailableUnits.includes(unit) &&
            !(cart.deletedUnits ?? []).includes(unit) &&
            !cart.reserveAssignments?.[unit],
        ),
      );
    const otherReservationsForDate = reservations.filter(
      (item) =>
        item.kind === "Reserva" &&
        item.date === data.date &&
        item.id !== id,
    );
    const reservedForDate = otherReservationsForDate.reduce(
      (total, item) => total + item.quantity,
      0,
    );
    if (
      data.kind === "Reserva" &&
      reservedForDate + data.quantity > availableReserveUnits.length
    ) return false;
    const assignedReserveUnits =
      data.kind === "Reserva" && (!data.reservedChromebooks || data.reservedChromebooks.length === 0)
        ? (() => {
            const alreadyAssignedForDate = new Set(
              otherReservationsForDate.flatMap(
                (item) => item.reservedChromebooks ?? [],
              ),
            );
            const unassignedForDate = otherReservationsForDate.reduce(
              (total, item) =>
                total +
                Math.max(0, item.quantity - (item.reservedChromebooks?.length ?? 0)),
              0,
            );
            const candidates = availableReserveUnits
            .filter((unit) => !alreadyAssignedForDate.has(unit))
            .reverse();
            const reserved = candidates.filter((unit) =>
              carts.some((cart) => cart.reservedUnits.includes(unit)),
            );
            const fallback = candidates.filter((unit) => !reserved.includes(unit));
            return [...reserved, ...fallback]
              .slice(unassignedForDate, unassignedForDate + data.quantity);
          })()
        : data.reservedChromebooks?.filter(
            (unit) => !carts.some((cart) => cart.reserveAssignments?.[unit]),
          );
    if (data.kind === "Reserva" && (!assignedReserveUnits || assignedReserveUnits.length < data.quantity)) return false;
    if (isCartTransitionConflict(data, movementSettings.allowCartATransitionScheduling)) return false;
    const selectedCart = carts.find((cart) => cart.name === data.cart);
    if (data.kind === "Aula" && (!selectedCart || selectedCart.unavailable)) return false;
    const duplicate = reservations.find(
      (item) => item.id !== id && reservationsOverlap(item, data),
    );
    if (duplicate) return false;
    const next = id
      ? reservations.map((item) =>
          item.id === id ? { ...item, ...data, reservedChromebooks: assignedReserveUnits } : item,
        )
      : [
          {
            ...data,
            reservedChromebooks: assignedReserveUnits,
            id: Math.max(...reservations.map((item) => item.id), 0) + 1,
            status: "Aguardando" as const,
          },
          ...reservations,
        ];
    persistReservations(next, {
      type: id ? "updated" : "created",
      reservation: next.find((item) => item.id === (id ?? next[0]?.id)),
    });
    return true;
  };
  const replaceReservations = (
    next: Reservation[] | ((current: Reservation[]) => Reservation[]),
  ) => {
    const updated = typeof next === "function" ? next(reservationsRef.current) : next;
    persistReservations(updated, {
      type: "updated",
      reservation: updated[0],
    });
  };
  const deleteReservation = (id: number) => {
    const currentReservations = reservationsRef.current;
    const reservation = currentReservations.find((item) => item.id === id);
    persistReservations(currentReservations.filter((item) => item.id !== id), { type: "deleted", reservation });
    persistMovements(movements.filter((item) => item.reservationId !== id));
  };

  const toggleCartUnavailable = (id: string) => {
    persistCarts(
      carts.map((cart) =>
        cart.id === id
          ? {
              ...cart,
              unavailable: !cart.unavailable,
              status: !cart.unavailable ? "Indisponível" : "Pronto",
            }
          : cart,
      ),
    );
  };
  const toggleCartUnitUnavailable = (cartId: string, unit: string) => {
    persistCarts(
      carts.map((cart) => {
        if (cart.id !== cartId) return cart;
        const unavailableUnits = cart.unavailableUnits.includes(unit)
          ? cart.unavailableUnits.filter((item) => item !== unit)
          : [...cart.unavailableUnits, unit];
        return {
          ...cart,
          unavailableUnits,
          unavailableUnitReasons: unavailableUnits.includes(unit)
            ? cart.unavailableUnitReasons
            : Object.fromEntries(
                Object.entries(cart.unavailableUnitReasons ?? {}).filter(
                  ([unavailableUnit]) => unavailableUnit !== unit,
                ),
              ),
          reservedUnits: unavailableUnits.includes(unit)
            ? cart.reservedUnits.filter((item) => item !== unit)
            : cart.reservedUnits,
          available: Math.max(0, cart.total - unavailableUnits.length - (cart.deletedUnits ?? []).length),
          status:
            unavailableUnits.length >= cart.total
              ? "Indisponível"
              : cart.status === "Indisponível"
                ? "Pronto"
                : cart.status,
        };
      }),
    );
  };
  const setCartUnitsStatus = (
    cartId: string,
    units: string[],
    status: "unavailable" | "reserved",
  ) => {
    const targetCart = carts.find((cart) => cart.id === cartId);
    if (!targetCart) return false;
    const activeInventoryUnits = new Set(
      Array.from(
        { length: targetCart.total },
        (_, index) => `${targetCart.prefix}${index + 1}`,
      ).filter((unit) => !(targetCart.deletedUnits ?? []).includes(unit)),
    );
    const activeUnits = new Set(
      [...new Set(units)].filter(
        (unit) =>
          activeInventoryUnits.has(unit) &&
          (status === "unavailable"
            ? !targetCart.unavailable && !targetCart.unavailableUnits.includes(unit)
            : !targetCart.unavailable &&
              !targetCart.unavailableUnits.includes(unit) &&
              !targetCart.reservedUnits.includes(unit)),
      ),
    );
    if (activeUnits.size === 0) return true;
    if (
      status === "reserved" &&
      targetCart.code === "A" &&
      !window.confirm(
        "As reservas são preferenciais aos carrinhos B e C. Deseja continuar usando o Carrinho A para reservas?",
      )
    ) {
      return false;
    }
    persistCarts(
      carts.map((cart) => {
        if (cart.id !== cartId) return cart;
        if (status === "unavailable") {
          const unavailableUnits = [...new Set([...cart.unavailableUnits, ...activeUnits])];
          return {
            ...cart,
            unavailableUnits,
            reservedUnits: cart.reservedUnits.filter((unit) => !activeUnits.has(unit)),
            available: Math.max(
              0,
              cart.total - unavailableUnits.length - (cart.deletedUnits ?? []).length,
            ),
            status:
              unavailableUnits.length >= cart.total - (cart.deletedUnits ?? []).length
                ? "Indisponível"
                : cart.status === "Indisponível"
                  ? "Pronto"
                  : cart.status,
          };
        }
        const reservedUnits = [...new Set([...cart.reservedUnits, ...activeUnits])];
        return {
          ...cart,
          reservedUnits,
          reserveCapacity: Math.max(cart.reserveCapacity, reservedUnits.length),
          available: Math.max(
            0,
            cart.total -
              cart.unavailableUnits.length -
              (cart.deletedUnits ?? []).length,
          ),
        };
      }),
    );
    return true;
  };
  const setCartUnitUnavailableReason = (
    cartId: string,
    unit: string,
    reason: string,
  ) => {
    persistCarts(
      carts.map((cart) => {
        if (cart.id !== cartId) return cart;
        const unavailableUnitReasons = { ...(cart.unavailableUnitReasons ?? {}) };
        const normalizedReason = reason.trim().slice(0, 500);
        if (normalizedReason) unavailableUnitReasons[unit] = normalizedReason;
        else delete unavailableUnitReasons[unit];
        return { ...cart, unavailableUnitReasons };
      }),
    );
  };
  const updateReserveUnitAssignments = (
    units: string[],
    assignment: ReserveUnitAssignment | null,
  ) => {
    const selectedUnits = new Set(units);
    if (selectedUnits.size === 0) return;
    persistCarts(
      carts.map((cart) => {
        const assignedUnits = new Set(
          units.filter(
            (unit) =>
              selectedUnits.has(unit) &&
              (cart.reservedUnits.includes(unit) ||
                cart.reserveAssignments?.[unit] !== undefined),
          ),
        );
        if (assignedUnits.size === 0) return cart;
        const reserveAssignments = { ...(cart.reserveAssignments ?? {}) };
        for (const unit of assignedUnits) {
          if (assignment) reserveAssignments[unit] = assignment;
          else delete reserveAssignments[unit];
        }
        return { ...cart, reserveAssignments };
      }),
    );
  };
  const deleteCartUnits = (cartId: string, units: string[]) => {
    const targetCart = carts.find((cart) => cart.id === cartId);
    if (!targetCart) return false;
    const previousDeletedUnits = targetCart.deletedUnits ?? [];
    const newDeletedUnits = [...new Set(
      units.filter((unit) => !previousDeletedUnits.includes(unit)),
    )];
    if (newDeletedUnits.length === 0) return false;
    const deletedUnits = [...new Set([
      ...previousDeletedUnits,
      ...newDeletedUnits,
    ])];
    persistCarts(
      carts.map((cart) =>
        cart.id === cartId
          ? {
              ...cart,
              deletedUnits,
              unavailableUnits: cart.unavailableUnits.filter(
                (item) => !deletedUnits.includes(item),
              ),
              unavailableUnitReasons: Object.fromEntries(
                Object.entries(cart.unavailableUnitReasons ?? {}).filter(
                  ([unavailableUnit]) => !deletedUnits.includes(unavailableUnit),
                ),
              ),
              reservedUnits: cart.reservedUnits.filter(
                (item) => !deletedUnits.includes(item),
              ),
              reserveAssignments: Object.fromEntries(
                Object.entries(cart.reserveAssignments ?? {}).filter(
                  ([assignedUnit]) => !deletedUnits.includes(assignedUnit),
                ),
              ),
              available: Math.max(
                0,
                cart.total -
                  deletedUnits.length -
                  cart.unavailableUnits.filter(
                    (item) => !deletedUnits.includes(item),
                  ).length,
              ),
            }
          : cart,
      ),
    );
    return true;
  };
  const deleteCartUnit = (cartId: string, unit: string) =>
    deleteCartUnits(cartId, [unit]);
  const toggleCartUnitReserved = (cartId: string, unit: string) => {
    const targetCart = carts.find((cart) => cart.id === cartId);
    if (!targetCart) return;
    const marking = !targetCart.reservedUnits.includes(unit);
    if (marking && targetCart.code === "A" && !window.confirm("As reservas são preferenciais aos carrinhos B e C. Deseja continuar usando o Carrinho A para reservas?")) {
      return;
    }
    persistCarts(
      carts.map((cart) => {
        if (cart.id !== cartId) return cart;
        const reservedUnits = cart.reservedUnits.includes(unit)
          ? cart.reservedUnits.filter((item) => item !== unit)
          : [...cart.reservedUnits, unit];
        const nextReserveCapacity = Math.max(cart.reserveCapacity, reservedUnits.length);
        return {
          ...cart,
          reservedUnits,
          reserveCapacity: nextReserveCapacity,
          unavailableUnits: cart.unavailableUnits.filter((item) => item !== unit),
          available: Math.max(0, cart.total - cart.unavailableUnits.length - (cart.deletedUnits ?? []).length),
        };
      }),
    );
  };
  const restoreReservedUnits = (units?: string[]) => {
    const selected = units ? new Set(units) : null;
    persistCarts(
      carts.map((cart) => {
        const reservedUnits = cart.reservedUnits.filter(
          (unit) => selected ? !selected.has(unit) : false,
        );
        return {
          ...cart,
          reservedUnits,
          available: Math.max(0, cart.total - cart.unavailableUnits.length - (cart.deletedUnits ?? []).length),
        };
      }),
    );
  };
  const addCart = (cart: Omit<Cart, "id">) => {
    const code = cart.code.trim().toLocaleUpperCase("pt-BR");
    const name = cart.name.trim().toLocaleLowerCase("pt-BR");
    if (
      carts.some((existing) =>
        existing.code.trim().toLocaleUpperCase("pt-BR") === code ||
        existing.name.trim().toLocaleLowerCase("pt-BR") === name,
      )
    ) {
      return false;
    }
    const uniqueId = globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const nextCart = { ...cart, name: cart.name.trim(), code, id: `cart-${code.toLowerCase()}-${uniqueId}` };
    persistCarts([...carts, nextCart]);
    persistCartSchedules({
      ...cartSchedules,
      [nextCart.name]: buildCartSchedule(nextCart.name),
    });
    return true;
  };
  const addCartUnit = (cartId: string) => {
    const targetCart = carts.find((cart) => cart.id === cartId);
    if (!targetCart) return null;
    const unit = `${targetCart.prefix}${targetCart.total + 1}`;
    persistCarts(
      carts.map((cart) =>
        cart.id === cartId
          ? {
              ...cart,
              total: cart.total + 1,
              available: cart.unavailable ? 0 : cart.available + 1,
            }
          : cart,
      ),
    );
    return unit;
  };
  const deleteCart = (id: string) => {
    const cart = carts.find((item) => item.id === id);
    if (!cart) return false;
    const nextSchedules = { ...cartSchedules };
    delete nextSchedules[cart.name];
    persistCartSchedules(nextSchedules);
    persistCarts(carts.filter((item) => item.id !== id));
    return true;
  };
  const toggleCartMaintenance = (id: string) => {
    persistCarts(
      carts.map((cart) =>
        cart.id === id
          ? {
              ...cart,
              status: cart.status === "Manutenção" ? "Pronto" : "Manutenção",
            }
          : cart,
      ),
    );
  };
  const addTeacherAccounts = (
    entries: Array<Omit<TeacherAccount, "id" | "password" | "mustSetPassword">>,
  ) => {
    const next = [...teacherAccounts];
    entries.forEach((entry) => {
      const email = entry.email.trim().toLowerCase();
      if (!email || next.some((account) => account.email === email)) return;
      next.push({
        ...entry,
        email,
        id: `teacher-${Date.now()}-${next.length}`,
        mustSetPassword: true,
      });
    });
    persistTeacherAccounts(next);
  };
  const deleteTeacherAccount = (id: string) => {
    const nextAccounts = teacherAccounts.filter((account) => account.id !== id);
    persistTeacherAccounts(nextAccounts);
    const remembered = readStorage<{ accountId: string } | null>(
      rememberedTeacherStorageKey,
      null,
    );
    if (remembered?.accountId === id)
      window.localStorage.removeItem(rememberedTeacherStorageKey);
  };
  const resetTeacherPassword = (id: string) => {
    persistTeacherAccounts(
      teacherAccounts.map((account) =>
        account.id === id
          ? { ...account, password: undefined, mustSetPassword: true }
          : account,
      ),
    );
    const remembered = readStorage<{ accountId: string } | null>(
      rememberedTeacherStorageKey,
      null,
    );
    if (remembered?.accountId === id)
      window.localStorage.removeItem(rememberedTeacherStorageKey);
  };
  const completeTeacherRegistration = (
    _id: string,
    _name: string,
    _password: string,
  ): TeacherRegistrationResult => {
    return null;
  };
  const updateTeacherPassword = (_currentPassword: string, _nextPassword: string) => {
    return false;
  };
  const authenticateTeacher = (
    name: string,
    password: string,
  ): TeacherAuthResult => {
    const account = teacherAccounts.find(
      (item) => normalizeTeacherName(item.name) === normalizeTeacherName(name),
    );
    if (!account) return null;
    if (account.mustSetPassword) return "first-access" as const;
    return account.password === password ? account : null;
  };
  const rememberTeacherLogin = (id: string, remember: boolean) => {
    if (remember) {
      window.localStorage.setItem(
        rememberedTeacherStorageKey,
        JSON.stringify({ accountId: id }),
      );
    } else {
      window.localStorage.removeItem(rememberedTeacherStorageKey);
    }
  };
  const getRememberedTeacher = () => {
    const remembered = readStorage<{ accountId: string } | null>(
      rememberedTeacherStorageKey,
      null,
    );
    if (!remembered) return null;
    const account = teacherAccounts.find(
      (item) => item.id === remembered.accountId && !item.mustSetPassword,
    );
    if (!account) {
      window.localStorage.removeItem(rememberedTeacherStorageKey);
      return null;
    }
    return account;
  };
  const clearRememberedTeacher = () => {
    window.localStorage.removeItem(rememberedTeacherStorageKey);
  };
  const toggleRoomWifi = (room: string) => {
    if (!wifiRooms.some((item) => item.room === room)) {
      persistWifiRooms([...wifiRooms, { room, hasWifi: false }]);
      return;
    }
    persistWifiRooms(
      wifiRooms.map((item) =>
        item.room === room ? { ...item, hasWifi: !item.hasWifi } : item,
      ),
    );
  };
  const updateWifiPointStatus = (id: string, status: WifiPoint["status"]) => {
    persistWifiPoints(
      wifiPoints.map((point) =>
        point.id === id ? { ...point, status } : point,
      ),
    );
  };
  const updateWifiPoint = (id: string, data: Partial<Pick<WifiPoint, "name" | "point" | "rack" | "observations" | "assignedRoom">>) => {
    const currentPoint = wifiPoints.find((point) => point.id === id);
    const nextPoints = wifiPoints.map((point) => point.id === id ? { ...point, ...data } : point);
    persistWifiPoints(nextPoints);
    if (currentPoint?.type === "Ponto fixo" && data.assignedRoom !== undefined) {
      persistWifiRooms(
        wifiRooms.map((item) =>
          item.room === currentPoint.assignedRoom || item.room === data.assignedRoom
            ? {
                ...item,
                hasWifi: nextPoints.some(
                  (nextPoint) =>
                    nextPoint.type === "Ponto fixo" &&
                    nextPoint.assignedRoom === item.room,
                ),
              }
            : item,
        ),
      );
    }
  };
  const addWifiPoint = (point: Omit<WifiPoint, "id">) => {
    const uniqueId = globalThis.crypto?.randomUUID?.() ??
      `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const id = `wifi-${uniqueId}`;
    persistWifiPoints([...wifiPoints, { ...point, id }]);
    return id;
  };
  const deleteWifiPoint = (id: string) => {
    const point = wifiPoints.find((item) => item.id === id);
    if (point?.assignedRoom) {
      persistWifiRooms(wifiRooms.map((room) => room.room === point.assignedRoom ? { ...room, hasWifi: false } : room));
    }
    persistWifiPoints(wifiPoints.filter((item) => item.id !== id));
  };
  const assignWifiPoint = (pointId: string, room: string | undefined) => {
    const point = wifiPoints.find((item) => item.id === pointId);
    const previousRoom = point?.assignedRoom;
    const nextPoints: WifiPoint[] = wifiPoints.map((point) => {
        if (point.id === pointId)
          return {
            ...point,
            assignedRoom: room,
            attendedRoom: room ?? point.attendedRoom,
            status: room && point.type === "Antena volante" ? "Em uso" : "Disponível",
          };
        if (
          room &&
          point.id !== pointId &&
          point.assignedRoom === room &&
          point.type === "Antena volante"
        )
          return { ...point, assignedRoom: undefined, status: "Disponível" };
        return point;
      });
    persistWifiPoints(nextPoints);
    if (point?.type === "Ponto fixo") {
      persistWifiRooms(
        wifiRooms.map((item) =>
          item.room === previousRoom || item.room === room
            ? {
                ...item,
                hasWifi: nextPoints.some(
                  (nextPoint) =>
                    nextPoint.type === "Ponto fixo" &&
                    nextPoint.assignedRoom === item.room,
                ),
              }
            : item,
        ),
      );
    }
  };
  const assignMobileAntenna = (pointId: string, room: string | undefined) => {
    const point = wifiPoints.find((item) => item.id === pointId);
    if (!room && point) {
      persistWifiPoints(wifiPoints.map((item) => item.id === pointId
        ? { ...item, assignedRoom: undefined, status: "Disponível" }
        : item));
      return;
    }
    assignWifiPoint(pointId, room);
  };
  const releaseMobileAntenna = (pointId: string) => {
    persistWifiPoints(wifiPoints.map((point) =>
      point.id === pointId ? { ...point, status: "Disponível" } : point,
    ));
  };

  const reserveAvailable = useMemo(
    () => {
      const capacity = carts.reduce(
        (total, cart) =>
          total +
          cart.reservedUnits.filter(
            (unit) =>
              !cart.unavailable &&
              !cart.unavailableUnits.includes(unit) &&
              !(cart.deletedUnits ?? []).includes(unit) &&
              !cart.reserveAssignments?.[unit],
          ).length,
        0,
      );
      return Math.max(
        0,
        capacity -
          reservations
            .filter((item) => item.kind === "Reserva" && item.date === todayISO())
            .reduce((total, item) => total + item.quantity, 0),
      );
    },
    [carts, reservations],
  );
  const teacherReserved = useMemo(
    () =>
      reservations
        .filter(
          (item) => item.kind === "Reserva" && item.teacher === teacher.name,
        )
        .reduce((total, item) => total + item.quantity, 0),
    [reservations, teacher.name],
  );

  return (
    <CampusDataContext.Provider
      value={{
        teacher,
        updateTeacher: persistTeacher,
        updateTeacherPassword,
        teacherAccounts,
        addTeacherAccounts,
        deleteTeacherAccount,
        resetTeacherPassword,
        completeTeacherRegistration,
        authenticateTeacher,
        rememberTeacherLogin,
        getRememberedTeacher,
        clearRememberedTeacher,
        operatorAccounts,
        adminAccounts,
        updateAdminAccount,
        updateOperatorAccount,
        deleteAdminAccount,
        authenticateAdmin: (name, password) => adminAccounts.find((item) => item.name.toLowerCase() === name.trim().toLowerCase() && item.password === password) ?? null,
        addOperatorAccount,
        deleteOperatorAccount,
        authenticateOperator: (name, password) => operatorAccounts.find((item) => item.name.toLowerCase() === name.trim().toLowerCase() && item.password === password) ?? null,
        movements,
        updateMovementStatus,
        markMovementNotAttended,
        reportNotReceived,
        requestMovementAgain,
        movementSettings,
        updateMovementSettings,
        campusSettings,
        updateCampusSettings,
        rememberReserveResponsiblePerson,
        reservations,
        reservationsSyncError,
        operationalStateSyncError,
        replaceReservations,
        saveReservation,
        deleteReservation,
        carts,
        cartSchedules,
        updateCartSchedules,
        replaceCartSchedules,
        syncCartSchedules,
        addCart,
        addCartUnit,
        deleteCart,
        toggleCartUnavailable,
        toggleCartUnitUnavailable,
        setCartUnitsStatus,
        setCartUnitUnavailableReason,
        updateReserveUnitAssignments,
        deleteCartUnit,
        deleteCartUnits,
        toggleCartUnitReserved,
        restoreReservedUnits,
        toggleCartMaintenance,
        wifiPoints,
        wifiRooms,
        toggleRoomWifi,
        updateWifiPointStatus,
        updateWifiPoint,
        addWifiPoint,
        deleteWifiPoint,
        assignWifiPoint,
        assignMobileAntenna,
        releaseMobileAntenna,
        reserveAvailable,
        teacherReserved,
        resetData,
      }}
    >
      {children}
    </CampusDataContext.Provider>
  );
}

export function useCampusData() {
  const value = useContext(CampusDataContext);
  if (!value)
    throw new Error("useCampusData must be used inside CampusDataProvider");
  return value;
}
