const nativeHostName = "com.controlecarrinhos.alerts";
const allowedOrigins = new Set([
  "https://controle-carrinhos-eight.vercel.app",
  "http://localhost:4173",
  "http://localhost:5173",
]);
const pendingRequests = new Map();
const alertTabs = new Map();
let nativePort = null;

const isAllowedSender = (sender) => {
  if (typeof sender.url !== "string" || typeof sender.tab?.id !== "number") {
    return false;
  }
  try {
    const url = new URL(sender.url);
    return (
      allowedOrigins.has(url.origin) ||
      (url.protocol === "https:" && url.hostname.endsWith(".vercel.app"))
    );
  } catch {
    return false;
  }
};

const isValidAlert = (alert) =>
  alert &&
  typeof alert === "object" &&
  (typeof alert.id === "number" || typeof alert.id === "string") &&
  ["cart", "start", "end", "className", "room", "teacher"].every(
    (key) => typeof alert[key] === "string" && alert[key].length <= 120,
  );

const sendNativeEventToPage = (tabId, event) => {
  chrome.tabs.sendMessage(
    tabId,
    { type: "native-alert-event", event },
    () => void chrome.runtime.lastError,
  );
};

const connectNativeHost = () => {
  if (nativePort) return nativePort;

  try {
    const port = chrome.runtime.connectNative(nativeHostName);
    nativePort = port;
    port.onMessage.addListener((message) => {
      if (typeof message?.requestId === "string") {
        const pending = pendingRequests.get(message.requestId);
        if (pending) {
          clearTimeout(pending.timeout);
          pendingRequests.delete(message.requestId);
          if (
            pending.command === "hide" ||
            (pending.command === "show" &&
              (message.available !== true || message.displayed !== true))
          ) {
            alertTabs.delete(pending.alertId);
          }
          pending.sendResponse(message);
        }
      }

      if (message?.type === "event" && message.event) {
        const tabId = alertTabs.get(message.event.alertId);
        if (typeof tabId === "number") {
          sendNativeEventToPage(tabId, message.event);
        }
        if (message.event.action !== "next" && message.event.action !== "previous") {
          alertTabs.delete(message.event.alertId);
        }
      }
    });
    port.onDisconnect.addListener(() => {
      if (nativePort !== port) return;
      nativePort = null;
      pendingRequests.forEach((pending) => {
        clearTimeout(pending.timeout);
        pending.sendResponse({ available: false });
      });
      pendingRequests.clear();
      alertTabs.forEach((tabId, alertId) => {
        sendNativeEventToPage(tabId, {
          action: "host-unavailable",
          alertId,
        });
      });
      alertTabs.clear();
    });
    return port;
  } catch {
    nativePort = null;
    return null;
  }
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "native-alert-command" || !isAllowedSender(sender)) {
    return false;
  }
  if (
    typeof message.requestId !== "string" ||
    !["probe", "show", "hide"].includes(message.command) ||
    (message.command === "show" && !isValidAlert(message.alert)) ||
    (message.command === "hide" &&
      (typeof message.alertId !== "string" || message.alertId.length > 120))
  ) {
    sendResponse({ available: false });
    return false;
  }

  const port = connectNativeHost();
  if (!port) {
    sendResponse({ available: false });
    return false;
  }

  const tabId = sender.tab.id;
  const request = {
    requestId: message.requestId,
    command: message.command,
  };
  if (message.command === "show") {
    request.alert = message.alert;
    alertTabs.set(String(message.alert.id), tabId);
  } else if (message.command === "hide") {
    request.alertId = message.alertId;
  }

  const timeout = setTimeout(() => {
    const pending = pendingRequests.get(message.requestId);
    if (!pending) return;
    pendingRequests.delete(message.requestId);
    if (pending.command === "show" || pending.command === "hide") {
      alertTabs.delete(pending.alertId);
    }
    sendResponse({ available: false });
  }, 8000);
  pendingRequests.set(message.requestId, {
    sendResponse,
    timeout,
    command: message.command,
    alertId: message.command === "show"
      ? String(message.alert.id)
      : message.alertId,
  });
  try {
    port.postMessage(request);
  } catch {
    clearTimeout(timeout);
    pendingRequests.delete(message.requestId);
    if (message.command === "show" || message.command === "hide") {
      alertTabs.delete(
        message.command === "show" ? String(message.alert.id) : message.alertId,
      );
    }
    sendResponse({ available: false });
    nativePort = null;
    port.disconnect();
  }
  return true;
});
