const pageSource = "cats-pwa-native-alert";
const extensionSource = "cats-extension-native-alert";

window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== location.origin) return;

  const request = event.data;
  if (
    request?.source !== pageSource ||
    request.type !== "request" ||
    typeof request.requestId !== "string" ||
    !["probe", "show", "hide"].includes(request.command)
  ) {
    return;
  }

  chrome.runtime.sendMessage(
    {
      type: "native-alert-command",
      requestId: request.requestId,
      command: request.command,
      alertId: request.alertId,
      alert: request.alert,
    },
    (response) => {
      const error = chrome.runtime.lastError;
      window.postMessage(
        {
          source: extensionSource,
          type: "response",
          requestId: request.requestId,
          response: error ? { available: false } : response ?? { available: false },
        },
        location.origin,
      );
    },
  );
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== "native-alert-event" || !message.event) return;
  window.postMessage(
    {
      source: extensionSource,
      type: "event",
      event: message.event,
    },
    location.origin,
  );
});
