export const operationalStateStorageKeys = [
  "controle-carrinhos-carts",
  "controle-carrinhos-cart-schedules",
  "controle-carrinhos-wifi-points",
  "controle-carrinhos-wifi-rooms",
  "controle-carrinhos-movements",
  "controle-carrinhos-movement-settings",
  "controle-carrinhos-campus-settings",
] as const;

export type OperationalState = Record<string, unknown>;
export type SharedOperationalState = {
  state: OperationalState | null;
  updatedAt: string | null;
};

const wifiPointsStorageKey = "controle-carrinhos-wifi-points";
const cartsStorageKey = "controle-carrinhos-carts";
const cartSchedulesStorageKey = "controle-carrinhos-cart-schedules";
const movementSettingsStorageKey = "controle-carrinhos-movement-settings";
const campusSettingsStorageKey = "controle-carrinhos-campus-settings";
const wifiRoomsStorageKey = "controle-carrinhos-wifi-rooms";
const movementsStorageKey = "controle-carrinhos-movements";

const isIdentifiedRecord = (value: unknown): value is { id: string } =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  typeof (value as Record<string, unknown>).id === "string";

const mergeIdentifiedRecordChanges = (
  original: unknown,
  local: unknown,
  remote: unknown,
): unknown => {
  if (
    !Array.isArray(original) ||
    !Array.isArray(local) ||
    !Array.isArray(remote) ||
    ![...original, ...local, ...remote].every(isIdentifiedRecord)
  ) {
    return local;
  }

  const originalById = new Map(original.map((point) => [point.id, point]));
  const localById = new Map(local.map((point) => [point.id, point]));
  const merged = [...remote];
  const changedIds = new Set([...originalById.keys(), ...localById.keys()]);

  changedIds.forEach((id) => {
    const originalPoint = originalById.get(id);
    const localPoint = localById.get(id);
    if (JSON.stringify(originalPoint) === JSON.stringify(localPoint)) return;

    const remoteIndex = merged.findIndex((point) => point.id === id);
    if (!localPoint) {
      if (remoteIndex >= 0) merged.splice(remoteIndex, 1);
      return;
    }

    if (remoteIndex >= 0) merged[remoteIndex] = localPoint;
    else merged.push(localPoint);
  });

  return merged;
};

const mergeKeyedRecordChanges = (
  original: unknown,
  local: unknown,
  remote: unknown,
  keyFor: (record: Record<string, unknown>) => string | number | null,
): unknown => {
  if (
    !Array.isArray(original) ||
    !Array.isArray(local) ||
    !Array.isArray(remote) ||
    ![...original, ...local, ...remote].every(
      (item) => isRecord(item) && keyFor(item) !== null,
    )
  ) {
    return local;
  }

  const originalByKey = new Map(
    original.map((item) => [keyFor(item as Record<string, unknown>), item]),
  );
  const localByKey = new Map(
    local.map((item) => [keyFor(item as Record<string, unknown>), item]),
  );
  const merged = [...remote];
  const changedKeys = new Set([...originalByKey.keys(), ...localByKey.keys()]);

  changedKeys.forEach((key) => {
    const originalItem = originalByKey.get(key);
    const localItem = localByKey.get(key);
    if (JSON.stringify(originalItem) === JSON.stringify(localItem)) return;

    const remoteIndex = merged.findIndex(
      (item) => keyFor(item as Record<string, unknown>) === key,
    );
    if (localItem === undefined) {
      if (remoteIndex >= 0) merged.splice(remoteIndex, 1);
      return;
    }

    if (remoteIndex >= 0) merged[remoteIndex] = localItem;
    else merged.push(localItem);
  });
  return merged;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeRecordChanges = (
  original: unknown,
  local: unknown,
  remote: unknown,
): unknown => {
  if (!isRecord(original) || !isRecord(local) || !isRecord(remote)) return local;

  const merged = { ...remote };
  const changedKeys = new Set([...Object.keys(original), ...Object.keys(local)]);
  changedKeys.forEach((key) => {
    if (JSON.stringify(original[key]) === JSON.stringify(local[key])) return;
    if (!Object.prototype.hasOwnProperty.call(local, key)) {
      delete merged[key];
      return;
    }
    merged[key] =
      isRecord(original[key]) &&
      isRecord(local[key]) &&
      isRecord(remote[key])
        ? mergeRecordChanges(original[key], local[key], remote[key])
        : local[key];
  });
  return merged;
};

export const mergeOperationalStateWithLocalChanges = (
  localAtRequestStart: OperationalState,
  localAfterRequest: OperationalState,
  remote: OperationalState,
): { state: OperationalState; syncedState: OperationalState; hasLocalChanges: boolean } => {
  const syncedState = { ...localAtRequestStart, ...remote };
  const state = { ...syncedState };
  let hasLocalChanges = false;

  operationalStateStorageKeys.forEach((key) => {
    if (
      JSON.stringify(localAtRequestStart[key]) ===
      JSON.stringify(localAfterRequest[key])
    ) {
      return;
    }

    hasLocalChanges = true;
    if (key === wifiPointsStorageKey || key === cartsStorageKey) {
      state[key] = mergeIdentifiedRecordChanges(
          localAtRequestStart[key],
          localAfterRequest[key],
          syncedState[key],
        );
    } else if (key === wifiRoomsStorageKey) {
      state[key] = mergeKeyedRecordChanges(
        localAtRequestStart[key],
        localAfterRequest[key],
        syncedState[key],
        (room) => typeof room.room === "string" ? room.room : null,
      );
    } else if (key === movementsStorageKey) {
      state[key] = mergeKeyedRecordChanges(
        localAtRequestStart[key],
        localAfterRequest[key],
        syncedState[key],
        (movement) => typeof movement.reservationId === "number"
          ? movement.reservationId
          : null,
      );
    } else if (
      key === cartSchedulesStorageKey ||
      key === movementSettingsStorageKey ||
      key === campusSettingsStorageKey
    ) {
      state[key] = mergeRecordChanges(
        localAtRequestStart[key],
        localAfterRequest[key],
        syncedState[key],
      );
    } else {
      state[key] = localAfterRequest[key];
    }
  });

  return { state, syncedState, hasLocalChanges };
};

export class OperationalStateConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OperationalStateConflictError";
  }
}

const requireResponse = async (response: Response) => {
  if (response.ok) return response;
  const body = await response.json().catch(() => ({})) as { error?: unknown };
  const message = typeof body.error === "string"
    ? body.error
    : `Falha ao sincronizar os dados operacionais (${response.status}).`;
  if (response.status === 409) throw new OperationalStateConflictError(message);
  throw new Error(message);
};

export const loadSharedOperationalState = async (): Promise<SharedOperationalState> => {
  const response = await requireResponse(await fetch("/api/operational-state", {
    cache: "no-store",
    credentials: "same-origin",
  }));
  return response.json() as Promise<SharedOperationalState>;
};

export const saveSharedOperationalState = async (
  state: OperationalState,
  updatedAt: string | null,
  restoreDeletedUnits = false,
): Promise<SharedOperationalState> => {
  const response = await requireResponse(await fetch("/api/operational-state", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      state,
      updatedAt,
      ...(restoreDeletedUnits ? { restoreDeletedUnits: true } : {}),
    }),
  }));
  return response.json() as Promise<SharedOperationalState>;
};
