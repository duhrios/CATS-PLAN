import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadSharedOperationalState,
  mergeOperationalStateWithLocalChanges,
  OperationalStateConflictError,
  saveSharedOperationalState,
} from "./operational-state-api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("shared operational state API", () => {
  it("preserves a Wi-Fi point deletion made while shared state is loading", () => {
    const wifiPointsKey = "controle-carrinhos-wifi-points";
    const original = {
      [wifiPointsKey]: [
        { id: "point-1", name: "Original 1" },
        { id: "point-2", name: "Original 2" },
      ],
      "controle-carrinhos-carts": [{ id: "cart-local" }],
    };
    const localAfterRequest = {
      [wifiPointsKey]: [
        { id: "point-2", name: "Original 2" },
        { id: "point-3", name: "Local addition" },
      ],
      "controle-carrinhos-carts": [{ id: "cart-local" }],
    };
    const remote = {
      [wifiPointsKey]: [
        { id: "point-1", name: "Remote 1" },
        { id: "point-2", name: "Remote 2" },
        { id: "point-4", name: "Remote addition" },
      ],
      "controle-carrinhos-carts": [{ id: "cart-remote" }],
    };

    const result = mergeOperationalStateWithLocalChanges(
      original,
      localAfterRequest,
      remote,
    );

    expect(result.hasLocalChanges).toBe(true);
    expect(result.state[wifiPointsKey]).toEqual([
      { id: "point-2", name: "Remote 2" },
      { id: "point-4", name: "Remote addition" },
      { id: "point-3", name: "Local addition" },
    ]);
    expect(result.state["controle-carrinhos-carts"]).toEqual([{ id: "cart-remote" }]);
  });

  it("preserves cart deletions while merging a newer remote snapshot", () => {
    const cartKey = "controle-carrinhos-carts";
    const original = {
      [cartKey]: [{ id: "cart-a" }, { id: "cart-b" }],
    };
    const localAfterRequest = {
      [cartKey]: [{ id: "cart-b" }],
    };
    const remote = {
      [cartKey]: [{ id: "cart-a", name: "Remote edit" }, { id: "cart-b" }, { id: "cart-c" }],
    };

    expect(mergeOperationalStateWithLocalChanges(
      original,
      localAfterRequest,
      remote,
    ).state[cartKey]).toEqual([{ id: "cart-b" }, { id: "cart-c" }]);
  });

  it("merges schedule and settings edits without replacing unrelated shared changes", () => {
    const schedulesKey = "controle-carrinhos-cart-schedules";
    const campusSettingsKey = "controle-carrinhos-campus-settings";
    const original = {
      [schedulesKey]: {
        "Carrinho A": { "Manhã": ["07:00"], "Tarde": ["13:00"] },
        "Carrinho B": { "Manhã": ["08:00"] },
      },
      [campusSettingsKey]: { campusName: "Unidade antiga", reservationLimit: 10 },
    };
    const localAfterRequest = {
      [schedulesKey]: {
        "Carrinho A": { "Manhã": ["07:15"], "Tarde": ["13:00"] },
        "Carrinho B": { "Manhã": ["08:00"] },
      },
      [campusSettingsKey]: { campusName: "Unidade nova", reservationLimit: 10 },
    };
    const remote = {
      [schedulesKey]: {
        "Carrinho A": { "Manhã": ["07:00"], "Tarde": ["13:15"] },
        "Carrinho B": { "Manhã": ["08:15"] },
        "Carrinho C": { "Manhã": ["09:00"] },
      },
      [campusSettingsKey]: { campusName: "Unidade antiga", reservationLimit: 12 },
    };

    const result = mergeOperationalStateWithLocalChanges(
      original,
      localAfterRequest,
      remote,
    );

    expect(result.state[schedulesKey]).toEqual({
      "Carrinho A": { "Manhã": ["07:15"], "Tarde": ["13:15"] },
      "Carrinho B": { "Manhã": ["08:15"] },
      "Carrinho C": { "Manhã": ["09:00"] },
    });
    expect(result.state[campusSettingsKey]).toEqual({
      campusName: "Unidade nova",
      reservationLimit: 12,
    });
  });

  it("preserves other rooms and movements when concurrent changes are reconciled", () => {
    const roomsKey = "controle-carrinhos-wifi-rooms";
    const movementsKey = "controle-carrinhos-movements";
    const original = {
      [roomsKey]: [
        { room: "Sala 08", hasWifi: false },
        { room: "Sala 14", hasWifi: true },
      ],
      [movementsKey]: [
        { reservationId: 1, status: "Não movido" },
        { reservationId: 2, status: "Não movido" },
      ],
    };
    const localAfterRequest = {
      [roomsKey]: [
        { room: "Sala 08", hasWifi: true },
        { room: "Sala 14", hasWifi: true },
      ],
      [movementsKey]: [
        { reservationId: 1, status: "Concluído" },
        { reservationId: 2, status: "Não movido" },
      ],
    };
    const remote = {
      [roomsKey]: [
        { room: "Sala 08", hasWifi: false },
        { room: "Sala 14", hasWifi: false },
        { room: "Sala 18", hasWifi: true },
      ],
      [movementsKey]: [
        { reservationId: 1, status: "Não movido" },
        { reservationId: 2, status: "Movendo" },
        { reservationId: 3, status: "Concluído" },
      ],
    };

    const result = mergeOperationalStateWithLocalChanges(
      original,
      localAfterRequest,
      remote,
    );

    expect(result.state[roomsKey]).toEqual([
      { room: "Sala 08", hasWifi: true },
      { room: "Sala 14", hasWifi: false },
      { room: "Sala 18", hasWifi: true },
    ]);
    expect(result.state[movementsKey]).toEqual([
      { reservationId: 1, status: "Concluído" },
      { reservationId: 2, status: "Movendo" },
      { reservationId: 3, status: "Concluído" },
    ]);
  });

  it("loads state without using a cached response", async () => {
    const payload = { state: { "controle-carrinhos-carts": [] }, updatedAt: null };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(loadSharedOperationalState()).resolves.toEqual(payload);
    expect(fetchMock).toHaveBeenCalledWith("/api/operational-state", {
      cache: "no-store",
      credentials: "same-origin",
    });
  });

  it("sends the revision with updates and surfaces conflicts", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        state: {},
        updatedAt: "2026-10-26T10:00:00.000Z",
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: "Os dados operacionais foram alterados em outro dispositivo.",
      }), { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);

    await saveSharedOperationalState({}, "2026-10-26T09:00:00.000Z", true);
    await expect(saveSharedOperationalState({}, "2026-10-26T09:00:00.000Z"))
      .rejects.toMatchObject({
        name: OperationalStateConflictError.name,
        message: "Os dados operacionais foram alterados em outro dispositivo.",
      });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "PUT",
      credentials: "same-origin",
      body: JSON.stringify({
        state: {},
        updatedAt: "2026-10-26T09:00:00.000Z",
        restoreDeletedUnits: true,
      }),
    });
  });
});
