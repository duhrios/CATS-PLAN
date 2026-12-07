export type NativeMovementAlert = {
  id: number;
  cart: string;
  start: string;
  end: string;
  className: string;
  room: string;
  teacher: string;
  actor: string;
  previousRoom?: string;
  isEarlyReminder: boolean;
  queueIndex: number;
  queueCount: number;
};

export type NativeMovementAlertEvent = {
  action: "acknowledge" | "move" | "next" | "previous" | "host-unavailable";
  alertId: string;
};

type BridgeResponse = {
  available?: boolean;
  displayed?: boolean;
};

type BridgeMessage = {
  source?: string;
  type?: string;
  requestId?: string;
  response?: BridgeResponse;
  event?: NativeMovementAlertEvent;
};

const pageSource = "cats-pwa-native-alert";
const extensionSource = "cats-extension-native-alert";
const bridgeTimeoutMs = 9000;

const createRequestId = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const sendCommand = (
  command: "probe" | "show" | "hide",
  alert?: NativeMovementAlert | string,
) => {
  if (typeof window === "undefined") {
    return Promise.resolve<BridgeResponse>({ available: false });
  }

  const requestId = createRequestId();
  const alertId = typeof alert === "string" ? alert : undefined;
  const payload = typeof alert === "object" ? alert : undefined;

  return new Promise<BridgeResponse>((resolve) => {
    let settled = false;
    const finish = (response: BridgeResponse) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      resolve(response);
    };
    const onMessage = (event: MessageEvent<BridgeMessage>) => {
      if (
        event.source !== window ||
        event.origin !== window.location.origin ||
        event.data?.source !== extensionSource ||
        event.data.type !== "response" ||
        event.data.requestId !== requestId
      ) {
        return;
      }
      finish(event.data.response ?? { available: false });
    };
    const timeout = window.setTimeout(
      () => finish({ available: false }),
      bridgeTimeoutMs,
    );
    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        source: pageSource,
        type: "request",
        requestId,
        command,
        ...(alertId ? { alertId } : {}),
        ...(payload ? { alert: payload } : {}),
      },
      window.location.origin,
    );
  });
};

export const probeNativeMovementAlert = async () =>
  (await sendCommand("probe")).available === true;

export const showNativeMovementAlert = async (alert: NativeMovementAlert) => {
  const response = await sendCommand("show", alert);
  return response.available === true && response.displayed === true;
};

export const hideNativeMovementAlert = async (alertId: string) => {
  await sendCommand("hide", alertId);
};

export const onNativeMovementAlertEvent = (
  callback: (event: NativeMovementAlertEvent) => void,
) => {
  if (typeof window === "undefined") return () => {};
  const onMessage = (event: MessageEvent<BridgeMessage>) => {
    if (
      event.source !== window ||
      event.origin !== window.location.origin ||
      event.data?.source !== extensionSource ||
      event.data.type !== "event" ||
      !event.data.event ||
      typeof event.data.event.alertId !== "string"
    ) {
      return;
    }
    callback(event.data.event);
  };
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
};
