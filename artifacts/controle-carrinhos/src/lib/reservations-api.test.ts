import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deleteSharedReservation,
  loadSharedReservations,
  moveSharedReservationsToCart,
  onSharedReservationsRefresh,
  requestSharedReservationsRefresh,
  replaceSharedReservations,
  saveSharedReservation,
} from "@/lib/reservations-api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("shared reservations API", () => {
  it("signals an in-app data refresh and waits for the reservation provider", async () => {
    const unsubscribe = onSharedReservationsRefresh((complete) => complete());
    try {
      await expect(requestSharedReservationsRefresh()).resolves.toBeUndefined();
    } finally {
      unsubscribe();
    }
  });

  it("maps server reservations into the agenda model", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify([{
      id: 42,
      teacherId: 18,
      teacherName: "Laura",
      segment: "Fundamental 2",
      subject: "Teste",
      className: "7° MA",
      room: "Sala 22",
      period: "Manhã",
      scheduledDate: "2026-09-28",
      startTime: "07:00:00",
      endTime: "07:45:00",
      cartId: 5,
      cartName: "Carrinho B",
      kind: "Aula",
      quantity: 30,
      status: "Aguardando",
    }]), { status: 200 })));

    await expect(loadSharedReservations()).resolves.toEqual([{
      id: 42,
      teacher: "Laura",
      teacherAccountId: "18",
      segment: "Fundamental 2",
      subject: "Teste",
      className: "7° MA",
      room: "Sala 22",
      period: "Manhã",
      date: "2026-09-28",
      start: "07:00",
      end: "07:45",
      cart: "Carrinho B",
      status: "Aguardando",
      kind: "Aula",
      quantity: 30,
    }]);
  });

  it("preserves Contraturno as its own reservation segment", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify([{
      id: 43,
      teacherName: "Marina",
      segment: "Fundamental 2",
      subject: "",
      className: "Contraturno",
      room: "Sala 02",
      period: "Tarde",
      scheduledDate: "2026-09-28",
      startTime: "13:00:00",
      endTime: "13:45:00",
      cartId: 5,
      cartName: "Carrinho B",
      kind: "Aula",
      quantity: 30,
      status: "Aguardando",
    }]), { status: 200 })));

    await expect(loadSharedReservations()).resolves.toMatchObject([
      { id: 43, segment: "Contraturno", className: "Contraturno", room: "Sala 02" },
    ]);
  });

  it("preserves a teacher's profile-bound reservation save using the shared cart ID", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 5, name: "Carrinho B", code: "B" }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 42 }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(saveSharedReservation({
      teacher: "Laura",
      segment: "Fundamental 2",
      subject: "Teste",
      className: "7° MA",
      room: "Sala 22",
      period: "Manhã",
      date: "2026-09-28",
      start: "07:00",
      end: "07:45",
      cart: "Carrinho B",
      kind: "Aula",
      quantity: 30,
    })).resolves.toBe(42);

    const request = fetchMock.mock.calls[1][1] as RequestInit;
    expect(fetchMock.mock.calls[1][0]).toBe("/api/reservations");
    expect(JSON.parse(String(request.body))).toMatchObject({
      teacherName: "Laura",
      scheduledDate: "2026-09-28",
      cartId: 5,
      startTime: "07:00",
      endTime: "07:45",
    });
    expect(JSON.parse(String(request.body))).not.toHaveProperty("teacherId");
  });

  it("links an administrator-created reservation to the selected active teacher", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 5, name: "Carrinho B", code: "B" }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 42 }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await saveSharedReservation({
      teacher: "Ana Souza",
      teacherAccountId: "21",
      segment: "Fundamental 2",
      subject: "Ciências",
      className: "7º ano A",
      room: "Sala 22",
      period: "Manhã",
      date: "2026-10-15",
      start: "07:00",
      end: "07:45",
      cart: "Carrinho B",
      kind: "Aula",
      quantity: 1,
    });

    expect(JSON.parse(String((fetchMock.mock.calls[1]?.[1] as RequestInit).body)))
      .toMatchObject({ teacherName: "Ana Souza", teacherId: "21" });
  });

  it("stores reserve requests against the reserve inventory anchor", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([
        { id: 4, name: "Carrinho A", code: "A" },
        { id: 5, name: "Carrinho B", code: "B" },
      ]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 42 }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await saveSharedReservation({
      teacher: "Laura",
      segment: "Fundamental 2",
      subject: "Teste",
      className: "Chromebooks de reserva",
      room: "Reserva",
      period: "Manhã",
      date: "2026-09-28",
      start: "07:00",
      end: "07:45",
      cart: "Reservas",
      kind: "Reserva",
      quantity: 2,
    });

    const request = fetchMock.mock.calls[1][1] as RequestInit;
    expect(JSON.parse(String(request.body))).toMatchObject({
      cartId: 4,
      kind: "Reserva",
      quantity: 2,
    });
  });

  it("updates an existing reservation by ID and surfaces a rejected move", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([
        { id: 5, name: "Carrinho B", code: "B" },
      ]), { status: 200 }))
      .mockResolvedValueOnce(new Response(
        JSON.stringify({ error: "Já existe um agendamento para este carrinho nesse intervalo." }),
        { status: 409 },
      ));
    vi.stubGlobal("fetch", fetchMock);

    await expect(saveSharedReservation({
      teacher: "Laura",
      segment: "Fundamental 2",
      subject: "Teste",
      className: "7° MA",
      room: "Sala 22",
      period: "Tarde",
      date: "2026-09-29",
      start: "13:00",
      end: "13:45",
      cart: "Carrinho B",
      kind: "Aula",
      quantity: 30,
    }, 42)).rejects.toThrow("Já existe um agendamento");

    expect(fetchMock.mock.calls[1][0]).toBe("/api/reservations/42");
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "PUT" });
    expect(JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body)))
      .toMatchObject({
        scheduledDate: "2026-09-29",
        startTime: "13:00",
        endTime: "13:45",
        cartId: 5,
      });
  });

  it("continues moving selected lessons and reports partial saves", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 5, name: "Carrinho B", code: "B" }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Horário ocupado." }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 43 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(moveSharedReservationsToCart([
      {
        id: 42,
        teacher: "Laura",
        segment: "Fundamental 2",
        subject: "Teste",
        className: "7° MA",
        room: "Sala 22",
        period: "Manhã",
        date: "2026-09-28",
        start: "07:00",
        end: "07:45",
        cart: "Carrinho B",
        status: "Confirmada",
        kind: "Aula",
        quantity: 30,
      },
      {
        id: 43,
        teacher: "Laura",
        segment: "Fundamental 2",
        subject: "Teste",
        className: "8° MA",
        room: "Sala 24",
        period: "Manhã",
        date: "2026-09-28",
        start: "08:00",
        end: "08:45",
        cart: "Carrinho B",
        status: "Confirmada",
        kind: "Aula",
        quantity: 30,
      },
    ])).rejects.toThrow("1 de 2 aulas foram salvas");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/reservations/42");
    expect(fetchMock.mock.calls[2][0]).toBe("/api/reservations/43");
  });

  it("saves imported reservations before deleting the previous schedule", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([{
        id: 10,
        teacherName: "Professor Antigo",
        segment: "Fundamental 2",
        subject: "Ciências",
        className: "7º A",
        room: "Sala 1",
        period: "Manhã",
        scheduledDate: "2026-10-01",
        startTime: "07:00:00",
        endTime: "07:45:00",
        cartId: 5,
        cartName: "Carrinho B",
        kind: "Aula",
        quantity: 30,
        status: "Aguardando",
      }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 5, name: "Carrinho B", code: "B" }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 11 }), { status: 201 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await replaceSharedReservations([{
      id: 12,
      teacher: "Professora Nova",
      segment: "Fundamental 2",
      subject: "Matemática",
      className: "8º A",
      room: "Sala 2",
      period: "Manhã",
      date: "2026-10-02",
      start: "08:00",
      end: "08:45",
      cart: "Carrinho B",
      status: "Aguardando",
      kind: "Aula",
      quantity: 30,
    }]);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/reservations",
      "/api/carts",
      "/api/reservations",
      "/api/reservations/10",
    ]);
  });

  it("keeps existing reservations if an imported reservation cannot be saved", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([{
        id: 10,
        teacherName: "Professor Antigo",
        segment: "Fundamental 2",
        subject: "Ciências",
        className: "7º A",
        room: "Sala 1",
        period: "Manhã",
        scheduledDate: "2026-10-01",
        startTime: "07:00:00",
        endTime: "07:45:00",
        cartId: 5,
        cartName: "Carrinho B",
        kind: "Aula",
        quantity: 30,
        status: "Aguardando",
      }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 5, name: "Carrinho B", code: "B" }]), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Horário ocupado." }), { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(replaceSharedReservations([{
      id: 12,
      teacher: "Professora Nova",
      segment: "Fundamental 2",
      subject: "Matemática",
      className: "8º A",
      room: "Sala 2",
      period: "Manhã",
      date: "2026-10-02",
      start: "08:00",
      end: "08:45",
      cart: "Carrinho B",
      status: "Aguardando",
      kind: "Aula",
      quantity: 30,
    }])).rejects.toThrow("os existentes foram mantidos");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/reservations/10"))).toBe(false);
  });

  it("surfaces API failures instead of reporting a successful save", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "Carrinho indisponível." }), { status: 409 }),
    ));

    await expect(loadSharedReservations()).rejects.toThrow("Carrinho indisponível.");
  });

  it("deletes a reservation on the shared API", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await deleteSharedReservation(42);

    expect(fetchMock).toHaveBeenCalledWith("/api/reservations/42", { method: "DELETE" });
  });
});
