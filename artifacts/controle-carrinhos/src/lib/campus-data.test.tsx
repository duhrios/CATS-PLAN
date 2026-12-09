import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import React from 'react';
import type { ReactNode } from 'react';
import {
  CampusDataProvider,
  buildCartSchedule,
  canCancelReservation,
  cartScheduleWeekdays,
  defaultCartSchedules,
  defaultMovementSettings,
  findWifiRoom,
  hasFixedWifiCoverage,
  getCartScheduleForDate,
  initialAdminAccounts,
  initialCarts,
  isSameDayReservationAllowed,
  isWeekdayISO,
  normalizeCartSchedules,
  normalizeMovementSettings,
  useCampusData,
} from './campus-data';
import type { Cart } from './campus-data';

vi.mock('@/lib/auth-session', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/auth-session')>(),
  getAuthenticatedSession: () => ({
    role: 'admin',
    name: 'Test administrator',
    isSuperAdmin: true,
    mustChangePassword: false,
    expiresAt: Date.now() + 60_000,
  }),
}));

describe('Campus data core logic', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  const wrapper = ({ children }: { children: ReactNode }) => (
    <CampusDataProvider>{children}</CampusDataProvider>
  );
  const addTestCart = (result: { current: ReturnType<typeof useCampusData> }) => {
    const cart: Omit<Cart, 'id'> = {
      name: 'Carrinho D',
      code: 'D',
      prefix: 'D',
      total: 30,
      available: 30,
      location: 'Sala TI',
      status: 'Disponível',
      lastCheck: '2026-01-01',
      accent: '#000000',
      unavailable: false,
      unavailableUnits: [],
      reservedUnits: ['B28', 'B29', 'B30'],
      reserveCapacity: 30,
    };
    act(() => result.current.addCart(cart));
  };

  it('offers schedule configuration only for weekdays', () => {
    expect(cartScheduleWeekdays.map(({ label }) => label)).toEqual([
      'Segunda-feira',
      'Terça-feira',
      'Quarta-feira',
      'Quinta-feira',
      'Sexta-feira',
    ]);
  });

  it('keeps legacy schedules while filtering Carrinho A transition hours', () => {
    const legacy = normalizeCartSchedules({
      'Carrinho A': {
        Manhã: [{ id: 'legacy-morning', start: '07:00', end: '07:45' }],
        Tarde: [{ id: 'legacy-afternoon', start: '13:00', end: '13:45' }],
      },
    });

    expect(legacy['Carrinho A']['Manhã']).toEqual([
      { id: 'legacy-morning', start: '07:00', end: '07:45', label: undefined },
    ]);
    expect(getCartScheduleForDate(legacy['Carrinho A'], '2026-10-08', 'Tarde')).toEqual([
      { id: 'legacy-afternoon', start: '13:00', end: '13:45', label: undefined },
    ]);
    expect(getCartScheduleForDate(legacy['Carrinho A'], '2026-10-09', 'Tarde').map(({ start, end }) => [start, end])).toEqual([
      ['12:45', '13:25'],
      ['13:25', '14:05'],
      ['14:05', '15:05'],
      ['15:05', '15:45'],
      ['15:45', '16:20'],
      ['16:20', '17:00'],
    ]);
  });

  it('removes Carrinho A transition slots from legacy and weekday schedules', () => {
    const schedules = normalizeCartSchedules({
      'Carrinho A': {
        Manhã: [
          { id: 'transition-morning', start: '11:50', end: '12:35' },
          { id: 'regular-morning', start: '11:05', end: '11:50' },
        ],
        Tarde: [{ id: 'transition-afternoon', start: '12:00', end: '12:45' }],
        weekdays: {
          1: {
            Manhã: [{ id: 'weekday-transition', start: '11:50', end: '12:35' }],
          },
        },
      },
      'Carrinho B': {
        Manhã: [{ id: 'cart-b-morning', start: '11:50', end: '12:35' }],
        Tarde: [{ id: 'cart-b-afternoon', start: '12:00', end: '12:45' }],
      },
    });

    expect(schedules['Carrinho A']['Manhã'].map(({ start }) => start)).toEqual(['11:05']);
    expect(schedules['Carrinho A']['Tarde']).toEqual([]);
    expect(getCartScheduleForDate(schedules['Carrinho A'], '2026-10-05', 'Manhã')).toEqual([]);
    expect(schedules['Carrinho B']['Manhã']).toHaveLength(1);
    expect(schedules['Carrinho B']['Tarde']).toHaveLength(1);
  });

  it('forces transition scheduling off while preserving other legacy movement settings', () => {
    expect(normalizeMovementSettings({
      ...defaultMovementSettings,
      allowCartATransitionScheduling: true,
      alertIntervalMinutes: 15,
    })).toEqual({
      ...defaultMovementSettings,
      allowCartATransitionScheduling: false,
      alertIntervalMinutes: 15,
    });
  });

  it("keeps the movement reminder enabled for legacy settings", () => {
    expect(normalizeMovementSettings({
      ...defaultMovementSettings,
      fullscreenReminderEnabled: false,
    }).fullscreenReminderEnabled).toBe(true);
  });

  it('overrides a legacy enabled transition setting in storage and on updates', () => {
    window.localStorage.setItem('controle-carrinhos-clean-default-v3', '1');
    window.localStorage.setItem(
      'controle-carrinhos-movement-settings',
      JSON.stringify({
        ...defaultMovementSettings,
        allowCartATransitionScheduling: true,
        alertIntervalMinutes: 15,
      }),
    );
    const { result } = renderHook(() => useCampusData(), { wrapper });

    expect(result.current.movementSettings.allowCartATransitionScheduling).toBe(false);
    expect(result.current.movementSettings.alertIntervalMinutes).toBe(15);

    act(() => result.current.updateMovementSettings({
      ...result.current.movementSettings,
      allowCartATransitionScheduling: true,
      alertRepeat: 4,
    }));

    expect(result.current.movementSettings.allowCartATransitionScheduling).toBe(false);
    expect(JSON.parse(window.localStorage.getItem('controle-carrinhos-movement-settings') ?? '{}'))
      .toMatchObject({ allowCartATransitionScheduling: false, alertRepeat: 4 });
  });

  it('uses configured weekday overrides, including an intentionally empty period', () => {
    const schedule = {
      ...defaultCartSchedules['Carrinho A'],
      weekdays: {
        ...defaultCartSchedules['Carrinho A'].weekdays,
        2: { Tarde: [] },
      },
    };

    expect(getCartScheduleForDate(schedule, '2026-10-06', 'Tarde')).toEqual([]);
    expect(getCartScheduleForDate(schedule, '2026-10-07', 'Tarde')).toEqual(schedule['Tarde']);
  });
  it('starts without built-in accounts or shared default credentials', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    expect(initialAdminAccounts).toHaveLength(0);
    expect(result.current.adminAccounts).toHaveLength(0);
    expect(result.current.operatorAccounts).toHaveLength(0);
    expect(result.current.teacherAccounts).toHaveLength(0);
    expect(result.current.reservations).toHaveLength(0);
    expect(result.current.carts).toHaveLength(initialCarts.length);
    expect(result.current.authenticateAdmin('Administrador', 'invalid-test-password')).toBeNull();
    expect(result.current.authenticateOperator('TI', 'invalid-test-password')).toBeNull();
  });

  it('does not persist a teacher password in browser storage', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    act(() => {
      result.current.addTeacherAccounts([{
        name: 'Professora Teste',
        email: 'teste@escola.edu.br',
        segment: 'Fundamental 2',
        subject: 'Ciências',
      }]);
    });

    const stored = window.localStorage.getItem('controle-carrinhos-teacher-accounts') ?? '';
    expect(stored).not.toContain('password');
    expect(result.current.teacherAccounts[0].mustSetPassword).toBe(true);
    expect(result.current.completeTeacherRegistration(
      result.current.teacherAccounts[0].id,
      'Professora Teste',
      'some-long-password',
    )).toBeNull();
  });

  it('adds a new unit to a cart and persists its availability', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const original = result.current.carts.find((cart) => cart.id === 'a');
    expect(original).toBeDefined();

    act(() => {
      expect(result.current.addCartUnit('a')).toBe('A61');
    });

    const updated = result.current.carts.find((cart) => cart.id === 'a');
    expect(updated?.total).toBe(61);
    expect(updated?.available).toBe((original?.available ?? 0) + 1);
    const storedCart = JSON.parse(window.localStorage.getItem('controle-carrinhos-carts') ?? '[]')
      .find((cart: { id: string }) => cart.id === 'a');
    expect(storedCart.total).toBe(61);
  });

  it("rejects a cart whose code or name is already in use", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const initialCartCount = result.current.carts.length;
    const { id, ...duplicate } = result.current.carts[0];
    expect(id).toBeTruthy();

    act(() => {
      expect(result.current.addCart(duplicate)).toBe(false);
    });

    expect(result.current.carts).toHaveLength(initialCartCount);
  });

  it("keeps manually assigned reserve Chromebooks out of teachers' available stock until cleared", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const availableBeforeAssignment = result.current.reserveAvailable;
    const cart = result.current.carts.find((item) => item.code === "B");
    const units = cart?.reservedUnits.slice(0, 2) ?? [];
    const unit = units[0];
    expect(unit).toBeDefined();
    expect(units).toHaveLength(2);

    act(() => {
      result.current.updateReserveUnitAssignments(
        units,
        { teacher: "Ana Souza", date: "2026-10-12" },
      );
    });

    expect(result.current.reserveAvailable).toBe(availableBeforeAssignment - 2);
    expect(
      result.current.carts.find((item) => item.code === "B")
        ?.reserveAssignments?.[unit!],
    ).toEqual({ teacher: "Ana Souza", date: "2026-10-12" });
    const storedCart = JSON.parse(
      window.localStorage.getItem("controle-carrinhos-carts") ?? "[]",
    ).find((item: { code: string }) => item.code === "B");
    expect(storedCart.reserveAssignments[unit!]).toEqual({
      teacher: "Ana Souza",
      date: "2026-10-12",
    });
    expect(result.current.saveReservation({
      teacher: "Outro professor",
      segment: "Fundamental 1",
      subject: "Reserva",
      className: "3º ano A",
      room: "Sala 12",
      period: "Manhã",
      date: "2026-10-12",
      start: "08:00",
      end: "08:45",
      cart: "Reservas",
      kind: "Reserva",
      quantity: 1,
      reservedChromebooks: [unit!],
    })).toBe(false);

    act(() => {
      result.current.updateReserveUnitAssignments(units, null);
    });
    expect(result.current.reserveAvailable).toBe(availableBeforeAssignment);
    for (const assignedUnit of units) {
      expect(
        result.current.carts.find((item) => item.code === "B")
          ?.reserveAssignments?.[assignedUnit],
      ).toBeUndefined();
    }
  });

  it("remembers reserve borrowers by normalized name for future suggestions", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    act(() => {
      result.current.rememberReserveResponsiblePerson(
        "  Mauricio   Silva ",
        "Funcionário/Autorizado",
      );
      result.current.rememberReserveResponsiblePerson(
        "Mauricio Silva",
        "Funcionário/Autorizado",
      );
    });

    expect(result.current.campusSettings.reserveResponsiblePeople).toEqual([
      { name: "Mauricio Silva", personType: "Funcionário/Autorizado" },
    ]);
    expect(
      JSON.parse(
        window.localStorage.getItem("controle-carrinhos-campus-settings") ?? "{}",
      ).reserveResponsiblePeople,
    ).toEqual([
      { name: "Mauricio Silva", personType: "Funcionário/Autorizado" },
    ]);
  });

  it('creates, updates and deletes reservations while preserving overlap validation', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper     });
    addTestCart(result);
    const base = { date: '2026-10-01' };
    const created = {
      teacher: 'Professor Teste',
      segment: 'Fundamental 2' as const,
      subject: 'Física',
      className: '9º ano A · Física',
      room: 'Sala 10',
      period: 'Manhã' as const,
      date: base.date,
      start: '08:00',
      end: '08:45',
      cart: 'Carrinho B',
      kind: 'Aula' as const,
      quantity: 25,
      reservedChromebooks: ['B1', 'B2'],
    };

    let createdId = 0;
    act(() => {
      expect(result.current.saveReservation(created)).toBe(true);
    });

    createdId = result.current.reservations.find((item) => item.teacher === created.teacher)?.id ?? 0;

    act(() => {
      expect(
        result.current.saveReservation(
          { ...created, room: 'Sala 20', teacher: 'Professor Alterado', quantity: 30 },
          createdId,
        ),
      ).toBe(true);
    });

    expect(result.current.reservations.find((item) => item.id === createdId)?.teacher).toBe('Professor Alterado');

    act(() => {
      expect(
        result.current.saveReservation({
          ...created,
          teacher: 'Outro',
          room: 'Sala 99',
          date: base.date,
          start: '08:15',
          end: '09:00',
          cart: 'Carrinho B',
          quantity: 10,
          reservedChromebooks: ['B3'],
        }),
      ).toBe(false);
    });

    act(() => {
      result.current.deleteReservation(createdId);
    });

    expect(result.current.reservations.some((item) => item.id === createdId)).toBe(false);
  });

  it("applies reservation deletions to the latest local list", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const reservation = {
      teacher: "Professor Teste",
      segment: "Fundamental 2" as const,
      subject: "Física",
      className: "9º ano A",
      room: "Sala 10",
      period: "Manhã" as const,
      date: "2026-10-05",
      start: "08:00",
      end: "08:45",
      cart: "Carrinho B",
      kind: "Aula" as const,
      quantity: 25,
    };
    const concurrentlyAdded = {
      ...reservation,
      id: 500,
      teacher: "Outra Professora",
      start: "09:00",
      end: "09:45",
      status: "Aguardando" as const,
    };

    act(() => {
      expect(result.current.saveReservation(reservation)).toBe(true);
      result.current.replaceReservations((current) => [...current, concurrentlyAdded]);
      result.current.deleteReservation(1);
    });

    expect(result.current.reservations.map(({ id }) => id)).toEqual([500]);
  });

  it("uses a new cart identifier when adding a replacement for a deleted cart", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const cart: Omit<Cart, "id"> = {
      name: "Carrinho D",
      code: "D",
      prefix: "D",
      total: 30,
      available: 30,
      location: "Sala TI",
      status: "Disponível",
      lastCheck: "2026-01-01",
      accent: "#000000",
      unavailable: false,
      unavailableUnits: [],
      reservedUnits: [],
      reserveCapacity: 30,
    };

    act(() => expect(result.current.addCart(cart)).toBe(true));
    const originalId = result.current.carts.at(-1)?.id;
    if (!originalId) throw new Error("Carrinho de teste não foi criado.");

    act(() => expect(result.current.deleteCart(originalId)).toBe(true));
    act(() => expect(result.current.addCart(cart)).toBe(true));

    expect(result.current.carts.at(-1)?.id).not.toBe(originalId);
  });

  it("preserves every movement completed in the same update cycle", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    act(() => {
      result.current.updateMovementStatus(101, "Concluído", true, "Aula repetida na mesma sala/turma");
      result.current.updateMovementStatus(102, "Concluído", true, "Aula repetida na mesma sala/turma");
    });

    expect(result.current.movements.map((movement) => movement.reservationId).sort()).toEqual([101, 102]);
    const persisted = JSON.parse(
      window.localStorage.getItem("controle-carrinhos-movements") ?? "[]",
    ) as Array<{ reservationId: number; status: string; autoCompleted: boolean }>;
    expect(persisted).toHaveLength(2);
    expect(persisted.every((movement) =>
      movement.status === "Concluído" && movement.autoCompleted,
    )).toBe(true);
  });

  it('creates complete default schedules for a newly added cart', () => {
    const schedule = buildCartSchedule("Carrinho T");
    expect(schedule["Manhã"].length).toBeGreaterThan(0);
    expect(schedule["Tarde"].length).toBeGreaterThan(0);
    expect(schedule["Manhã"][0]).toEqual(expect.objectContaining({
      start: "07:00",
      end: "07:45",
    }));
  });

  it('preserves deleted afternoon schedules for newly added carts', () => {
    const normalized = normalizeCartSchedules({
      "Carrinho T": {
        "Manhã": [{ id: "morning", start: "07:00", end: "07:45" }],
        "Tarde": [],
        weekdays: {
          5: {
            "Tarde": [],
          },
        },
      },
    });

    expect(normalized["Carrinho T"]["Tarde"]).toEqual([]);
    expect(normalized["Carrinho T"].weekdays?.[5]?.Tarde).toEqual([]);
  });

  it('keeps schedules empty until an administrator configures a cart', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    expect(result.current.carts).toHaveLength(initialCarts.length);
    expect(result.current.cartSchedules["Carrinho A"])
      .toEqual(normalizeCartSchedules(defaultCartSchedules)["Carrinho A"]);
    expect(result.current.cartSchedules["Carrinho A"]).not.toEqual(result.current.cartSchedules["Carrinho B"]);
    act(() => {
      expect(() => result.current.updateCartSchedules('Carrinho A', { Manhã: [], Tarde: [] })).not.toThrow();
    });
  });

  it('does not restore Carrinho A transition slots after schedule updates', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const schedule = result.current.cartSchedules["Carrinho A"];

    act(() => result.current.updateCartSchedules("Carrinho A", {
      ...schedule,
      "Manhã": [
        ...schedule["Manhã"],
        { id: "legacy-transition", start: "11:50", end: "12:35" },
      ],
    }));

    expect(result.current.cartSchedules["Carrinho A"]["Manhã"])
      .not.toContainEqual(expect.objectContaining({ start: "11:50" }));
    const persistedSchedules = JSON.parse(
      window.localStorage.getItem("controle-carrinhos-cart-schedules") ?? "{}",
    );
    expect(persistedSchedules["Carrinho A"]["Manhã"])
      .not.toContainEqual(expect.objectContaining({ start: "11:50" }));
  });

  it('does not authenticate nonexistent teacher accounts', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    expect(result.current.teacherAccounts).toHaveLength(0);
    expect(result.current.authenticateTeacher('Marina Lopes', 'invalid-test-password')).toBeNull();
  });

  it('blocks the Carrinho A transition slot unless the setting explicitly allows it', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const base = { date: '2026-10-01' };

    expect(result.current.saveReservation({
      teacher: 'Professor Transição',
      segment: 'Fundamental 2',
      subject: 'Robótica',
      className: '8º ano C',
      room: 'Sala 30',
      period: 'Manhã',
      date: base.date,
      start: '11:50',
      end: '12:35',
      cart: 'Carrinho A',
      kind: 'Aula',
      quantity: 20,
    })).toBe(false);
  });

  it('does not allow an aula on an unavailable cart', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const base = { date: '2026-10-01' };

    act(() => result.current.toggleCartUnavailable('b'));
    expect(result.current.saveReservation({
      teacher: 'Professor Carrinho Indisponível',
      segment: 'Fundamental 1',
      subject: 'História',
      className: '5º ano A',
      room: 'Sala 12',
      period: 'Tarde',
      date: base.date,
      start: '15:00',
      end: '15:45',
      cart: 'Carrinho B',
      kind: 'Aula',
      quantity: 20,
    })).toBe(false);
  });

  it("allows scheduling only on weekdays in every reservation flow", () => {
    expect(isWeekdayISO("2026-10-02")).toBe(true);
    expect(isWeekdayISO("2026-10-03")).toBe(false);
    expect(isWeekdayISO("2026-10-04")).toBe(false);
    expect(isWeekdayISO("2026-02-30")).toBe(false);

    const { result } = renderHook(() => useCampusData(), { wrapper });
    const reservation = {
      teacher: "Professor Teste",
      segment: "Fundamental 1" as const,
      subject: "Ciências",
      className: "5º ano A",
      room: "Sala 1",
      period: "Manhã" as const,
      date: "2026-10-03",
      start: "08:00",
      end: "08:45",
      cart: "Carrinho A",
      kind: "Aula" as const,
      quantity: 20,
    };

    expect(result.current.saveReservation(reservation)).toBe(false);
    expect(result.current.saveReservation({ ...reservation, kind: "Reserva" })).toBe(false);
  });

  it('persists the activate/deactivate cart action and restores the catalog on factory reset', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    act(() => result.current.toggleCartUnavailable("a"));
    expect(result.current.carts.find((cart) => cart.id === "a")?.unavailable).toBe(true);
    expect(JSON.parse(window.localStorage.getItem("controle-carrinhos-carts") ?? "[]")
      .find((cart: { id: string }) => cart.id === "a").unavailable).toBe(true);

    act(() => result.current.resetData("factory"));

    expect(result.current.carts).toHaveLength(initialCarts.length);
    expect(result.current.carts.find((cart) => cart.id === "a")?.unavailable).toBe(false);
    expect(result.current.cartSchedules["Carrinho A"])
      .toEqual(normalizeCartSchedules(defaultCartSchedules)["Carrinho A"]);
    expect(result.current.reservations).toHaveLength(0);
    expect(result.current.operatorAccounts).toHaveLength(0);
    expect(result.current.teacherAccounts).toHaveLength(0);
    expect(result.current.wifiPoints).toHaveLength(0);
  });

  it("persists deleted Chromebook units as tombstones and removes their assignments", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    act(() => {
      result.current.updateReserveUnitAssignments(
        ["C55"],
        {
          teacher: "Ana Souza",
          date: "2026-11-23",
          start: "09:00",
          personType: "Professor",
        },
      );
    });

    act(() => {
      expect(result.current.deleteCartUnit("c", "C55")).toBe(true);
    });

    const cart = result.current.carts.find(({ id }) => id === "c");
    expect(cart?.deletedUnits).toContain("C55");
    expect(cart?.reserveAssignments).not.toHaveProperty("C55");
    expect(cart?.reservedUnits).not.toContain("C55");
    expect(JSON.parse(window.localStorage.getItem("controle-carrinhos-carts") ?? "[]")
      .find((item: { id: string }) => item.id === "c").deletedUnits).toContain("C55");
  });

  it("updates available inventory when deleting multiple Chromebook units", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    addTestCart(result);
    const cart = result.current.carts.find(
      ({ name, total }) => name === "Carrinho D" && total === 30,
    );
    expect(cart).toBeDefined();
    if (!cart) return;

    act(() => result.current.toggleCartUnitUnavailable(cart.id, "B1"));
    expect(result.current.carts.find(({ id }) => id === cart.id)?.available).toBe(29);
    act(() => {
      expect(result.current.deleteCartUnits(cart.id, ["B1", "B2"])).toBe(true);
    });

    const updatedCart = result.current.carts.find(({ id }) => id === cart.id);
    expect(updatedCart?.deletedUnits).toEqual(["B1", "B2"]);
    expect(updatedCart?.unavailableUnits).not.toContain("B1");
    expect(updatedCart?.available).toBe(28);
  });

  it("persists a deleted Wi-Fi point without restoring it from local storage", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    let pointId = "";
    act(() => {
      pointId = result.current.addWifiPoint({
        name: "Ponto de teste",
        point: "AP-TEST",
        type: "Ponto fixo",
        location: "Sala de teste",
        assignedRoom: "Sala de teste",
        status: "Disponível",
      });
    });

    act(() => result.current.deleteWifiPoint(pointId));

    expect(result.current.wifiPoints.some((point) => point.id === pointId)).toBe(false);
    expect(JSON.parse(
      window.localStorage.getItem("controle-carrinhos-wifi-points") ?? "[]",
    )).toEqual([]);
  });

  it("assigns distinct IDs to Wi-Fi points created during the same millisecond", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1234);
    let firstId = "";
    let secondId = "";

    act(() => {
      firstId = result.current.addWifiPoint({
        name: "Ponto 1",
        point: "AP-01",
        type: "Ponto fixo",
        location: "Sala 01",
        assignedRoom: "Sala 01",
        status: "Disponível",
      });
    });
    act(() => {
      secondId = result.current.addWifiPoint({
        name: "Ponto 2",
        point: "AP-02",
        type: "Ponto fixo",
        location: "Sala 02",
        assignedRoom: "Sala 02",
        status: "Disponível",
      });
    });
    nowSpy.mockRestore();

    expect(firstId).not.toBe(secondId);
    expect(result.current.wifiPoints.map((point) => point.id)).toEqual([
      firstId,
      secondId,
    ]);
  });

  it('allows teachers to cancel only at least 24 hours before the class', () => {
    const reservation = {
      date: '2026-09-25',
      start: '07:00',
      end: '07:45',
    };

    expect(canCancelReservation(reservation, new Date('2026-09-24T06:59:59-03:00'))).toBe(true);
    expect(canCancelReservation(reservation, new Date('2026-09-24T07:00:00-03:00'))).toBe(true);
    expect(canCancelReservation(reservation, new Date('2026-09-24T07:00:01-03:00'))).toBe(false);
    expect(canCancelReservation(reservation, new Date('2026-09-25T06:00:00-03:00'))).toBe(false);
    expect(canCancelReservation(reservation, new Date('2026-09-25T08:00:00-03:00'))).toBe(false);
  });

  it("uses consistent Wi-Fi coverage when room names differ by spacing or case", () => {
    const rooms = [
      { room: "Sala 46", hasWifi: true },
      { room: "Sala 01", hasWifi: false },
    ];

    expect(findWifiRoom(rooms, " sala   46 ")).toEqual(rooms[0]);
    expect(hasFixedWifiCoverage(rooms, "SALA 46")).toBe(true);
    expect(hasFixedWifiCoverage(rooms, "Sala 01")).toBe(false);
    expect(hasFixedWifiCoverage(rooms, "Sala 99")).toBe(true);
  });

  it("allows future cancellations when the administrator disables the freeze", () => {
    const reservation = {
      date: "2026-09-25",
      start: "07:00",
      end: "07:45",
    };
    const policy = {
      sameDayBookingEnabled: false,
      sameDayBookingWindows: [],
      reservationFreezeEnabled: false,
      reservationFreezeHours: 24,
    };

    expect(canCancelReservation(
      reservation,
      policy,
      new Date("2026-09-24T06:30:00-03:00"),
    )).toBe(true);
  });

  it("uses configured same-day windows and cutoff hours for teacher changes", () => {
    const policy = {
      sameDayBookingEnabled: true,
      sameDayBookingWindows: [{ start: "12:00", end: "13:00" }],
      reservationFreezeHours: 2,
    };
    const now = new Date("2026-11-23T10:00:00-03:00");

    expect(isSameDayReservationAllowed(
      "2026-11-23",
      "12:00",
      "12:45",
      policy,
      now,
    )).toBe(true);
    expect(isSameDayReservationAllowed(
      "2026-11-23",
      "13:00",
      "13:45",
      policy,
      now,
    )).toBe(false);
    expect(isSameDayReservationAllowed(
      "2026-11-23",
      "09:00",
      "09:45",
      policy,
      now,
    )).toBe(false);
    expect(canCancelReservation({
      date: "2026-11-23",
      start: "12:00",
      end: "12:45",
    }, policy, now)).toBe(true);
    expect(canCancelReservation({
      date: "2026-11-24",
      start: "07:00",
      end: "07:45",
    }, policy, new Date("2026-11-24T05:30:00-03:00"))).toBe(false);
  });

  it('automatically assigns available units to a reserve request', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const base = { date: '2030-10-11' };
    const before = result.current.reservations.length;
    const availableToday = result.current.reserveAvailable;

    act(() => {
      expect(result.current.saveReservation({
        teacher: 'Professor Reserva',
        segment: 'Fundamental 2',
        subject: 'Tecnologia',
        className: '7º ano B',
        room: 'Sala 16',
        period: 'Tarde',
        date: base.date,
        start: '06:20',
        end: '22:30',
        cart: 'Carrinho B',
        kind: 'Reserva',
        quantity: 3,
      })).toBe(true);
    });

    const created = result.current.reservations.find((item) => item.teacher === 'Professor Reserva');
    expect(result.current.reservations).toHaveLength(before + 1);
    expect(created?.reservedChromebooks).toHaveLength(3);
    expect(new Set(created?.reservedChromebooks).size).toBe(3);
    expect(result.current.reserveAvailable).toBe(availableToday);
  });

  it('counts the reserve block dynamically and keeps Carrinho A behind B/C with confirmation', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    expect(result.current.reserveAvailable).toBe(18);

    act(() => result.current.toggleCartUnitReserved('b', 'B1'));
    expect(result.current.reserveAvailable).toBe(19);

    window.confirm = () => false;
    act(() => result.current.toggleCartUnitReserved('a', 'A1'));
    expect(result.current.carts.find((cart) => cart.id === 'a')?.reservedUnits).not.toContain('A1');

    window.confirm = () => true;
    act(() => result.current.toggleCartUnitReserved('a', 'A1'));
    expect(result.current.carts.find((cart) => cart.id === 'a')?.reservedUnits).toContain('A1');
    expect(result.current.reserveAvailable).toBe(20);
  });

  it("applies multiple unavailable Chromebook statuses in one persisted update", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });
    const initialAvailable = result.current.carts.find((cart) => cart.id === "b")?.available;

    act(() => result.current.setCartUnitsStatus("b", ["B1", "B2"], "unavailable"));

    const cart = result.current.carts.find((item) => item.id === "b");
    expect(cart?.unavailableUnits).toEqual(expect.arrayContaining(["B1", "B2"]));
    expect(cart?.available).toBe((initialAvailable ?? 0) - 2);
    const persistedCart = JSON.parse(
      window.localStorage.getItem("controle-carrinhos-carts") ?? "[]",
    ).find((item: Cart) => item.id === "b");
    expect(persistedCart.unavailableUnits).toEqual(
      expect.arrayContaining(["B1", "B2"]),
    );
  });

  it("applies multiple reserve assignments atomically and confirms Carrinho A once", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    act(() => result.current.setCartUnitsStatus("b", ["B1", "B2"], "reserved"));
    expect(result.current.carts.find((cart) => cart.id === "b")?.reservedUnits).toEqual(
      expect.arrayContaining(["B1", "B2"]),
    );

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    act(() => result.current.setCartUnitsStatus("a", ["A1", "A2"], "reserved"));
    expect(confirm).toHaveBeenCalledOnce();
    expect(
      result.current.carts.find((cart) => cart.id === "a")?.reservedUnits,
    ).not.toEqual(expect.arrayContaining(["A1", "A2"]));
    confirm.mockRestore();
  });

  it("persists an observation for an unavailable Chromebook and clears it when restored", () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    act(() => result.current.toggleCartUnitUnavailable("b", "B7"));
    act(() =>
      result.current.setCartUnitUnavailableReason(
        "b",
        "B7",
        "Tela quebrada",
      ),
    );

    expect(
      result.current.carts.find((cart) => cart.id === "b")
        ?.unavailableUnitReasons?.B7,
    ).toBe("Tela quebrada");
    const persistedCart = JSON.parse(
      window.localStorage.getItem("controle-carrinhos-carts") ?? "[]",
    ).find((cart: { id: string }) => cart.id === "b");
    expect(persistedCart.unavailableUnitReasons.B7).toBe("Tela quebrada");

    act(() => result.current.toggleCartUnitUnavailable("b", "B7"));

    expect(
      result.current.carts.find((cart) => cart.id === "b")
        ?.unavailableUnitReasons?.B7,
    ).toBeUndefined();
  });

  it('restores all or selected reserved units to their original carts', () => {
    const { result } = renderHook(() => useCampusData(), { wrapper });

    expect(result.current.carts.find((cart) => cart.id === 'b')?.reservedUnits).toHaveLength(9);
    expect(result.current.carts.find((cart) => cart.id === 'c')?.reservedUnits).toHaveLength(9);

    act(() => result.current.restoreReservedUnits(['B49', 'C46']));

    expect(result.current.carts.find((cart) => cart.id === 'b')?.reservedUnits).not.toContain('B49');
    expect(result.current.carts.find((cart) => cart.id === 'c')?.reservedUnits).not.toContain('C46');
    expect(result.current.carts.find((cart) => cart.id === 'b')?.reservedUnits).toHaveLength(8);

    act(() => result.current.restoreReservedUnits());

    expect(result.current.carts.every((cart) => cart.reservedUnits.length === 0)).toBe(true);
  });
});
