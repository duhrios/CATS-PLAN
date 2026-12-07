import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, todayISO } from "@/components/app-ui";
import {
  movementChangeEventName,
  movementStorageKey,
  hasFixedWifiCoverage,
  isReservationInProgress,
  syncChannelName,
  useCampusData,
  type CartMovement,
  type Reservation,
} from "@/lib/campus-data";
import {
  getAlreadyInRoomReservationIds,
  getDueAutoCompletedMovementReservations,
  getDueMovementNotifications,
  getDueRepeatedRoomClassReservations,
  getStaleRepeatedRoomClassMovementIds,
  isReservationCompleted,
  repeatedLessonAutoCompleteActor,
} from "@/lib/movement-schedule";
import {
  openSyncChannel,
  showBrowserNotification,
} from "@/lib/browser-notifications";
import { isNewTeacherMovementRequest } from "@/lib/movement-notifications";
import { useNotificationSettings } from "@/lib/notification-settings";
import {
  getAuthenticatedRole,
  getAuthenticatedSession,
  onAuthenticatedSessionChange,
} from "@/lib/auth-session";
import {
  hideNativeMovementAlert,
  onNativeMovementAlertEvent,
  probeNativeMovementAlert,
  showNativeMovementAlert,
} from "@/lib/native-movement-alert";
import {
  enableOperatorAudio,
  playOperatorAlert,
  subscribeToOperatorAudioErrors,
} from "@/lib/operator-audio";
import {
  operatorSettingsChangeEventName,
  operatorSettingsStorageKey,
  readOperatorSettings,
} from "@/lib/operator-settings";
import { toast } from "sonner";

const timeInMinutes = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function OperatorNotifications() {
  const {
    movements,
    reservations,
    movementSettings,
    updateMovementStatus,
    markMovementNotAttended,
    wifiRooms,
    wifiPoints,
    assignMobileAntenna,
  } = useCampusData();
  const { settings, loading: settingsLoading, error: settingsError } = useNotificationSettings();
  const known = useRef(new Map<number, CartMovement>());
  const [now, setNow] = useState(Date.now());
  const [role, setRole] = useState(getAuthenticatedRole);
  const [alarmQueue, setAlarmQueue] = useState<Reservation[]>([]);
  const [alarmIndex, setAlarmIndex] = useState(0);
  const [nativeBridgeAvailable, setNativeBridgeAvailable] = useState<
    boolean | null
  >(null);
  const [nativeAlert, setNativeAlert] = useState<{
    reservationId: number;
    mode: "checking" | "native" | "web";
  } | null>(null);
  const [desktopNotificationPermission, setDesktopNotificationPermission] =
    useState<NotificationPermission>(() =>
      typeof Notification === "undefined" ? "default" : Notification.permission,
    );

  const [desktopNotificationError, setDesktopNotificationError] = useState("");
  const alarmQueueRef = useRef<Reservation[]>([]);
  const alertedReservationsRef = useRef(new Set<number>());
  const principalAlertedReservationsRef = useRef(new Set<number>());
  const dismissedReservationsRef = useRef(new Set<number>());
  const movementRequestReservationIdsRef = useRef(new Set<number>());
  const fallbackNotifiedReservationIdsRef = useRef(new Set<number>());
  const requestCountsRef = useRef(new Map<number, CartMovement>());
  const alarmStopRef = useRef<(() => void) | null>(null);
  const nativeRenderedPhaseRef = useRef(new Map<number, "early" | "official">());
  const [operatorSettings, setOperatorSettings] = useState(readOperatorSettings);
  const nativeAlertsEnabled =
    operatorSettings.nativeMovementAlertEnabled !== false;
  useEffect(() => {
    const refreshSettings = () => setOperatorSettings(readOperatorSettings());
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === operatorSettingsStorageKey) {
        refreshSettings();
      }
    };
    window.addEventListener(operatorSettingsChangeEventName, refreshSettings);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(
        operatorSettingsChangeEventName,
        refreshSettings,
      );
      window.removeEventListener("storage", handleStorage);
    };
  }, []);
  const today = useMemo(
    () =>
      reservations
        .filter((reservation) => reservation.date === todayISO() && reservation.kind === "Aula")
        .sort((a, b) => a.start.localeCompare(b.start)),
    [reservations],
  );
  const alreadyInRoomReservationIds = useMemo(
    () => getAlreadyInRoomReservationIds(today, movements),
    [today, movements],
  );
  const alarm = alarmQueue[alarmIndex] ?? null;
  const isStaff = role === "admin" || role === "operator";
  const hasActiveAlarm = Boolean(alarm && isStaff);
  const currentMinutes = (() => {
    const current = new Date(now);
    return current.getHours() * 60 + current.getMinutes();
  })();
  const isEarlyReminder = Boolean(
    alarm && currentMinutes < timeInMinutes(alarm.start),
  );
  const actor = getAuthenticatedSession()?.name ?? "TI";
  const previousCartReservation = alarm
    ? [...reservations]
        .filter(
          (entry) =>
            entry.cart === alarm.cart &&
            `${entry.date}${entry.start}` < `${alarm.date}${alarm.start}`,
        )
        .sort((a, b) =>
          `${b.date}${b.start}`.localeCompare(`${a.date}${a.start}`),
        )[0]
    : null;

  const stopAlarm = () => {
    alarmStopRef.current?.();
    alarmStopRef.current = null;
  };
  const acknowledgeAlarm = () => {
    if (alarm) {
      dismissedReservationsRef.current.add(alarm.id);
      nativeRenderedPhaseRef.current.delete(alarm.id);
    }
    stopAlarm();
    alarmQueueRef.current = [];
    movementRequestReservationIdsRef.current.clear();
    fallbackNotifiedReservationIdsRef.current.clear();
    nativeRenderedPhaseRef.current.clear();
    alertedReservationsRef.current.clear();
    setAlarmQueue([]);
    setAlarmIndex(0);
  };
  const removeAlarm = (reservationId: number) => {
    const nextQueue = alarmQueueRef.current.filter(
      (reservation) => reservation.id !== reservationId,
    );
    if (nextQueue.length === alarmQueueRef.current.length) return;
    movementRequestReservationIdsRef.current.delete(reservationId);
    fallbackNotifiedReservationIdsRef.current.delete(reservationId);
    nativeRenderedPhaseRef.current.delete(reservationId);
    if (alarm?.id === reservationId) stopAlarm();
    alarmQueueRef.current = nextQueue;
    setAlarmQueue(nextQueue);
    setAlarmIndex((currentIndex) =>
      Math.min(currentIndex, Math.max(0, nextQueue.length - 1)),
    );
  };
  const handleAlarmMove = (reservation: Reservation) => {
    const roomNeedsAntenna = !hasFixedWifiCoverage(wifiRooms, reservation.room);
    const mobileAntenna = wifiPoints.find(
      (point) =>
        point.type === "Antena volante" &&
        (!point.assignedRoom || point.assignedRoom === reservation.room) &&
        point.status === "Disponível",
    );
    if (roomNeedsAntenna && mobileAntenna)
      assignMobileAntenna(mobileAntenna.id, reservation.room);
    stopAlarm();
    updateMovementStatus(
      reservation.id,
      "Movendo",
      false,
      actor,
      currentMinutes > timeInMinutes(reservation.start),
    );
    removeAlarm(reservation.id);
  };
  const notifyFallbackAlert = (reservation: Reservation) => {
    if (fallbackNotifiedReservationIdsRef.current.has(reservation.id)) return;
    fallbackNotifiedReservationIdsRef.current.add(reservation.id);
    const isMovementRequest =
      movementRequestReservationIdsRef.current.delete(reservation.id);
    void showBrowserNotification(
      isMovementRequest ? "Pedido de movimentação" : "Alerta de movimentação",
      `${reservation.cart} · ${reservation.start}–${reservation.end} · ${reservation.room} · ${reservation.teacher}`,
      "/operador",
      `${isMovementRequest ? "movement-request" : "movement-alert"}-${reservation.id}`,
      "/brand-logo-alert.svg",
      true,
    );
  };
  useEffect(() => {
    if (!isStaff || !nativeAlertsEnabled) {
      setNativeBridgeAvailable(false);
      return;
    }

    let active = true;
    setNativeBridgeAvailable(null);
    void probeNativeMovementAlert().then((available) => {
      if (active) setNativeBridgeAvailable(available);
    }).catch((error: unknown) => {
      console.warn("Não foi possível detectar o host nativo.", error);
      if (active) setNativeBridgeAvailable(false);
    });
    return () => {
      active = false;
    };
  }, [isStaff, nativeAlertsEnabled]);

  useEffect(() => {
    if (!alarm || !isStaff) {
      setNativeAlert(null);
      return;
    }

    let active = true;
    const reservationId = alarm.id;
    const alertId = String(reservationId);
    nativeRenderedPhaseRef.current.set(
      reservationId,
      isEarlyReminder ? "early" : "official",
    );
    setNativeAlert({ reservationId, mode: "checking" });
    if (nativeBridgeAvailable === null) {
      return () => {
        active = false;
      };
    }
    if (!nativeAlertsEnabled || !nativeBridgeAvailable) {
      setNativeAlert({ reservationId, mode: "web" });
      notifyFallbackAlert(alarm);
      return () => {
        active = false;
      };
    }

    void showNativeMovementAlert({
      id: reservationId,
      cart: alarm.cart,
      start: alarm.start,
      end: alarm.end,
      className: alarm.className,
      room: alarm.room,
      teacher: alarm.teacher,
      actor,
      isEarlyReminder,
      queueIndex: alarmIndex + 1,
      queueCount: alarmQueue.length,
    }).then((displayed) => {
      if (!active) {
        if (displayed) void hideNativeMovementAlert(alertId);
        return;
      }
      setNativeAlert({
        reservationId,
        mode: displayed ? "native" : "web",
      });
      if (displayed) movementRequestReservationIdsRef.current.delete(reservationId);
      else notifyFallbackAlert(alarm);
    }).catch((error: unknown) => {
      console.warn("Não foi possível exibir o alerta nativo.", error);
      if (!active) return;
      setNativeAlert({ reservationId, mode: "web" });
      notifyFallbackAlert(alarm);
    });

    return () => {
      active = false;
      void hideNativeMovementAlert(alertId);
    };
  }, [
    alarm?.id,
    isStaff,
    nativeAlertsEnabled,
    nativeBridgeAvailable,
  ]);

  useEffect(() => {
    if (
      !alarm ||
      !isStaff ||
      isEarlyReminder ||
      !nativeAlertsEnabled ||
      nativeBridgeAvailable !== true
    ) return;
    if (nativeRenderedPhaseRef.current.get(alarm.id) === "official") return;
    nativeRenderedPhaseRef.current.set(alarm.id, "official");

    let active = true;
    void showNativeMovementAlert({
      id: alarm.id,
      cart: alarm.cart,
      start: alarm.start,
      end: alarm.end,
      className: alarm.className,
      room: alarm.room,
      teacher: alarm.teacher,
      actor,
      isEarlyReminder: false,
      queueIndex: alarmIndex + 1,
      queueCount: alarmQueue.length,
    }).then((displayed) => {
      if (!active) return;
      setNativeAlert({
        reservationId: alarm.id,
        mode: displayed ? "native" : "web",
      });
      if (!displayed) notifyFallbackAlert(alarm);
    }).catch((error: unknown) => {
      if (!active) return;
      console.warn("Não foi possível atualizar o alerta nativo.", error);
      setNativeAlert({ reservationId: alarm.id, mode: "web" });
      notifyFallbackAlert(alarm);
    });

    return () => {
      active = false;
    };
  }, [
    alarm?.id,
    isEarlyReminder,
    isStaff,
    nativeAlertsEnabled,
    nativeBridgeAvailable,
    alarmIndex,
    alarmQueue.length,
  ]);

  useEffect(
    () =>
      onNativeMovementAlertEvent((event) => {
        const currentAlarm = alarmQueueRef.current[alarmIndex];
        if (!currentAlarm || event.alertId !== String(currentAlarm.id)) return;

        if (event.action === "acknowledge") {
          acknowledgeAlarm();
        } else if (event.action === "move" && !isEarlyReminder) {
          handleAlarmMove(currentAlarm);
        } else if (event.action === "next") {
          setAlarmIndex((index) => (index + 1) % alarmQueueRef.current.length);
        } else if (event.action === "previous") {
          setAlarmIndex(
            (index) =>
              (index - 1 + alarmQueueRef.current.length) %
              alarmQueueRef.current.length,
          );
        } else if (event.action === "host-unavailable") {
          setNativeAlert({ reservationId: currentAlarm.id, mode: "web" });
          notifyFallbackAlert(currentAlarm);
        }
      }),
    [alarmIndex, isEarlyReminder],
  );
  const enableDesktopNotifications = async () => {
    if (typeof Notification === "undefined") return;
    setDesktopNotificationError("");
    try {
      const permission = await Notification.requestPermission();
      setDesktopNotificationPermission(permission);
      if (permission !== "granted") {
        setDesktopNotificationError(
          "O Windows não poderá exibir avisos enquanto a permissão estiver bloqueada.",
        );
      } else if (alarm) {
        void showBrowserNotification(
          "Alerta de movimentação",
          `${alarm.cart} · ${alarm.start}–${alarm.end} · ${alarm.room} · ${alarm.teacher}`,
          "/operador",
          `movement-alert-${alarm.id}`,
          "/brand-logo-alert.svg",
          true,
        );
      }
    } catch (error) {
      setDesktopNotificationError(
        error instanceof Error
          ? `Não foi possível ativar os avisos: ${error.message}`
          : "Não foi possível ativar os avisos do Windows.",
      );
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(
    () => onAuthenticatedSessionChange(() => setRole(getAuthenticatedRole())),
    [],
  );

  useEffect(() => {
    if (isStaff) return;
    stopAlarm();
    alarmQueueRef.current = [];
    movementRequestReservationIdsRef.current.clear();
    fallbackNotifiedReservationIdsRef.current.clear();
    setAlarmQueue([]);
    setAlarmIndex(0);
  }, [isStaff]);

  useEffect(() => {
    if (!isStaff) return;
    getDueAutoCompletedMovementReservations(
      today,
      movements,
      now,
      movementSettings.autoComplete,
      movementSettings.alertIntervalMinutes,
    ).forEach((reservation) => {
      updateMovementStatus(reservation.id, "Concluído", true);
    });
  }, [
    isStaff,
    movements,
    movementSettings.alertIntervalMinutes,
    movementSettings.autoComplete,
    now,
    today,
    updateMovementStatus,
  ]);

  useEffect(() => {
    if (!isStaff) return;
    getStaleRepeatedRoomClassMovementIds(today, movements).forEach(
      (reservationId) =>
        updateMovementStatus(
          reservationId,
          "Não movido",
          false,
          "Correção de regra de aula consecutiva",
        ),
    );
  }, [isStaff, today, movements, updateMovementStatus]);

  useEffect(() => {
    if (!isStaff) return;
    getDueRepeatedRoomClassReservations(
      today,
      movements,
      currentMinutes,
    ).forEach((reservation) =>
      updateMovementStatus(
        reservation.id,
        "Concluído",
        true,
        repeatedLessonAutoCompleteActor,
      ),
    );
  }, [isStaff, today, movements, currentMinutes, updateMovementStatus]);

  useEffect(() => {
    if (!isStaff || movementSettings.autoComplete) return;
    today.forEach((reservation) => {
      if (alreadyInRoomReservationIds.has(reservation.id)) return;
      const movement = movements.find(
        (entry) => entry.reservationId === reservation.id,
      );
      if (isReservationCompleted(reservation, movement)) return;
      if (
        currentMinutes >= timeInMinutes(reservation.end) &&
        (!movement || movement.status === "Não movido")
      ) {
        markMovementNotAttended(reservation.id);
      }
    });
  }, [
    isStaff,
    today,
    movements,
    movementSettings.autoComplete,
    markMovementNotAttended,
    alreadyInRoomReservationIds,
    currentMinutes,
  ]);

  useEffect(() => {
    movements.forEach((movement) =>
      known.current.set(movement.reservationId, movement),
    );
  }, []);

  useEffect(() => {
    const requestedReservations: Reservation[] = [];
    movements.forEach((movement) => {
      const previousMovement = requestCountsRef.current.get(
        movement.reservationId,
      );
      requestCountsRef.current.set(movement.reservationId, movement);
      if (!isNewTeacherMovementRequest(previousMovement, movement)) return;
      const reservation = today.find(
        (item) => item.id === movement.reservationId,
      );
      if (
        !isStaff ||
        !reservation ||
        isReservationCompleted(reservation, movement) ||
        !isReservationInProgress(reservation)
      ) return;

      alertedReservationsRef.current.delete(movement.reservationId);
      alertedReservationsRef.current.add(movement.reservationId);
      const alreadyQueued = alarmQueueRef.current.some(
        (item) => item.id === movement.reservationId,
      );
      if (!alreadyQueued) requestedReservations.push(reservation);
    });
    if (requestedReservations.length === 0) return;
    const shouldPlayAlert = alarmQueueRef.current.length === 0;
    const nextQueue = [...alarmQueueRef.current, ...requestedReservations];
    requestedReservations.forEach((reservation) =>
      movementRequestReservationIdsRef.current.add(reservation.id),
    );
    alarmQueueRef.current = nextQueue;
    if (shouldPlayAlert) setAlarmIndex(0);
    setAlarmQueue(nextQueue);
  }, [isStaff, movements, today]);

  useEffect(() => {
    if (!isStaff) return;
    const pendingQueue = alarmQueueRef.current.filter((reservation) => {
      if (
        reservation.date !== todayISO() ||
        alreadyInRoomReservationIds.has(reservation.id)
      ) return false;
      if (currentMinutes >= timeInMinutes(reservation.end)) return false;
      const movement = movements.find(
        (entry) => entry.reservationId === reservation.id,
      );
      return (
        !isReservationCompleted(reservation, movement) &&
        (!movement || movement.status === "Não movido")
      );
    });
    const pendingIds = new Set(pendingQueue.map((reservation) => reservation.id));
    fallbackNotifiedReservationIdsRef.current.forEach((reservationId) => {
      if (!pendingIds.has(reservationId)) {
        fallbackNotifiedReservationIdsRef.current.delete(reservationId);
      }
    });
    if (pendingQueue.length !== alarmQueueRef.current.length) {
      const currentAlarmMovement = alarm
        ? movements.find((entry) => entry.reservationId === alarm.id)
        : undefined;
      if (
        !pendingQueue.some((item) => item.id === alarm?.id) &&
        currentAlarmMovement?.status !== "Movendo"
      ) stopAlarm();
      alarmQueueRef.current = pendingQueue;
      setAlarmQueue(pendingQueue);
      setAlarmIndex((index) =>
        pendingQueue.length === 0
          ? 0
          : Math.min(index, pendingQueue.length - 1),
      );
    }

    const dueReservations = getDueMovementNotifications(
      today,
      movements,
      currentMinutes,
      movementSettings.earlyWarningEnabled,
      movementSettings.earlyWarningMinutes,
      [...alertedReservationsRef.current],
    );
    if (dueReservations.length === 0) return;
    const currentAlarmIds = new Set(
      alarmQueueRef.current.map((reservation) => reservation.id),
    );
    const firstPrincipalIds = new Set<number>();
    dueReservations.forEach((reservation) => {
      const [startHour, startMinute] = reservation.start.split(":").map(Number);
      const startMinutes = startHour * 60 + startMinute;
      if (currentMinutes >= startMinutes) {
        if (!principalAlertedReservationsRef.current.has(reservation.id)) {
          firstPrincipalIds.add(reservation.id);
          dismissedReservationsRef.current.delete(reservation.id);
        }
        principalAlertedReservationsRef.current.add(reservation.id);
      }
      alertedReservationsRef.current.add(reservation.id);
    });
    const newReservations = dueReservations.filter(
      (reservation) => {
        if (currentAlarmIds.has(reservation.id)) return false;
        if (dismissedReservationsRef.current.has(reservation.id)) return false;
        const [startHour, startMinute] = reservation.start.split(":").map(Number);
        const startMinutes = startHour * 60 + startMinute;
        return currentMinutes < startMinutes || firstPrincipalIds.has(reservation.id);
      },
    );
    if (newReservations.length === 0) return;
    newReservations.forEach((reservation) =>
      alertedReservationsRef.current.add(reservation.id),
    );
    const shouldPlayAlert = alarmQueueRef.current.length === 0;
    const nextQueue = [...alarmQueueRef.current, ...newReservations];
    alarmQueueRef.current = nextQueue;
    if (shouldPlayAlert) setAlarmIndex(0);
    setAlarmQueue(nextQueue);
  }, [
    isStaff,
    now,
    today,
    movements,
    movementSettings,
    alreadyInRoomReservationIds,
    alarm,
    currentMinutes,
  ]);

  useEffect(() => {
    if (
      !alarm ||
      !isStaff ||
      settingsLoading ||
      settingsError ||
      !settings.ti["movement-audio"]
    ) {
      stopAlarm();
      return;
    }
    if (alarmStopRef.current) return;
    void enableOperatorAudio()
      .then(() => {
        if (!alarmStopRef.current) {
          alarmStopRef.current = playOperatorAlert(
            operatorSettings,
            movementSettings.alertRepeat,
          );
        }
      })
      .catch((error: unknown) => {
        if (!alarmStopRef.current) {
          alarmStopRef.current = playOperatorAlert(
            operatorSettings,
            movementSettings.alertRepeat,
          );
        }
        console.warn("Não foi possível desbloquear o áudio do alarme.", error);
      });
  }, [
    alarm?.id,
    isStaff,
    movementSettings.alertRepeat,
    operatorSettings,
    settings.ti["movement-audio"],
    settingsError,
    settingsLoading,
    alarmQueue.length,
  ]);

  useEffect(
    () => () => stopAlarm(),
    [],
  );

  useEffect(() => {
    if (!hasActiveAlarm || typeof document === "undefined") return;
    const originalTitle = document.title;
    const iconLinks = Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'),
    );
    const createdIconLink = iconLinks.length === 0;
    const links = createdIconLink
      ? [document.createElement("link")]
      : iconLinks;
    if (createdIconLink) {
      links[0].rel = "icon";
      document.head.appendChild(links[0]);
    }
    const originalIcons = links.map((link) => link.href);
    links.forEach((link) => {
      link.href = `${import.meta.env.BASE_URL}brand-logo-alert.svg`;
    });
    if (typeof navigator.setAppBadge === "function") {
      void navigator.setAppBadge(1).catch((error: unknown) => {
        console.warn("Não foi possível destacar o ícone do aplicativo.", error);
      });
    }
    const alertTitle = "🔔 Alerta de movimentação · Controle de Carrinhos";
    const attentionTitle = "⚠️ MOVIMENTAÇÃO PENDENTE · Controle de Carrinhos";
    document.title = alertTitle;
    const titleTimer = window.setInterval(() => {
      document.title =
        document.title === alertTitle ? attentionTitle : alertTitle;
    }, 1000);
    let appBadgeVisible = true;
    let badgeWarningLogged = false;
    const appBadgeTimer = window.setInterval(() => {
      appBadgeVisible = !appBadgeVisible;
      const reportBadgeError = (error: unknown) => {
        if (badgeWarningLogged) return;
        badgeWarningLogged = true;
        console.warn("Não foi possível pulsar o ícone do aplicativo.", error);
      };
      if (appBadgeVisible && typeof navigator.setAppBadge === "function") {
        void navigator.setAppBadge(1).catch(reportBadgeError);
      } else if (
        !appBadgeVisible &&
        typeof navigator.clearAppBadge === "function"
      ) {
        void navigator.clearAppBadge().catch(reportBadgeError);
      }
    }, 1000);

    return () => {
      window.clearInterval(titleTimer);
      window.clearInterval(appBadgeTimer);
      document.title = originalTitle;
      if (typeof navigator.clearAppBadge === "function") {
        void navigator.clearAppBadge().catch((error: unknown) => {
          console.warn("Não foi possível remover o destaque do ícone.", error);
        });
      }
      links.forEach((link, index) => {
        if (createdIconLink) link.remove();
        else link.href = originalIcons[index];
      });
    };
  }, [hasActiveAlarm]);

  useEffect(
    () =>
      subscribeToOperatorAudioErrors((message) =>
        toast.error(message, {
          action: {
            label: "Ativar som",
            onClick: () => {
              if (settingsLoading || settingsError || !settings.ti["movement-audio"]) return;
              void enableOperatorAudio()
                .then(() =>
                  playOperatorAlert(
                    readOperatorSettings(),
                    movementSettings.alertRepeat,
                  ),
                )
                .catch((error: unknown) => {
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : "Não foi possível ativar o som.",
                  );
                });
            },
          },
        }),
      ),
    [
      movementSettings.alertRepeat,
      settings.ti["movement-audio"],
      settingsLoading,
      settingsError,
    ],
  );

  useEffect(() => {
    const notify = (next: CartMovement[]) => {
      if (
        settingsLoading ||
        settingsError ||
        !settings.ti["movement-request"] ||
        !["operator", "admin"].includes(getAuthenticatedRole() ?? "")
      ) {
        next.forEach((movement) =>
          known.current.set(movement.reservationId, movement),
        );
        return;
      }
      next.forEach((movement) => {
        const previous = known.current.get(movement.reservationId);
        known.current.set(movement.reservationId, movement);
        if (!isNewTeacherMovementRequest(previous, movement)) return;
        const reservation = reservations.find(
          (item) => item.id === movement.reservationId,
        );
        if (!reservation || !isReservationInProgress(reservation)) return;
        const body = `${reservation.teacher} pediu novamente · ${reservation.room} · ${reservation.start}-${reservation.end}`;
        void showBrowserNotification(
          "Pedido de movimentação",
          body,
          "/operador",
          "operator-movement-request",
        );
      });
    };
    const onCustom = (event: Event) => {
      const next = (event as CustomEvent<CartMovement[]>).detail;
      if (Array.isArray(next)) notify(next);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== movementStorageKey || !event.newValue) return;
      try {
        const next = JSON.parse(event.newValue) as CartMovement[];
        notify(next);
      } catch {
        // Ignore incomplete writes from another browser context.
      }
    };
    const channel = openSyncChannel(syncChannelName);
    const onChannel = (
      event: MessageEvent<{ type?: string; movements?: CartMovement[] }>,
    ) => {
      if (
        event.data?.type === "movements" &&
        Array.isArray(event.data.movements)
      ) notify(event.data.movements);
    };
    window.addEventListener(movementChangeEventName, onCustom);
    window.addEventListener("storage", onStorage);
    channel?.addEventListener("message", onChannel);
    return () => {
      window.removeEventListener(movementChangeEventName, onCustom);
      window.removeEventListener("storage", onStorage);
      channel?.removeEventListener("message", onChannel);
      channel?.close();
    };
  }, [reservations, settings.ti["movement-request"], settingsLoading, settingsError]);

  if (
    !alarm ||
    !isStaff ||
    nativeAlert?.reservationId !== alarm.id ||
    nativeAlert.mode !== "web" ||
    typeof document === "undefined"
  ) return null;

  const overlayStyle = {
    position: "fixed" as const,
    inset: 0,
    width: "100vw",
    height: "100dvh",
    zIndex: 2147483647,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    boxSizing: "border-box" as const,
    padding: "16px",
    backgroundColor: "rgba(15, 23, 42, .62)",
    backdropFilter: "blur(5px)",
  };

  return createPortal(
    <div style={overlayStyle} data-testid="global-movement-reminder">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="operator-alarm-title"
        aria-describedby="operator-alarm-description"
        className="max-h-[min(90dvh,760px)] w-full max-w-xl overflow-y-auto rounded-[28px] border border-[#d7e4f6] bg-[linear-gradient(135deg,#eaf3ff_0%,#dfeeff_28%,#ffffff_100%)] p-5 text-slate-800 shadow-[0_28px_90px_rgba(4,20,45,0.45)] sm:p-7"
      >
        <div className="text-center">
          <p className="font-data text-4xl font-semibold tracking-tight text-[#0f2340]">
            {new Date(now).toLocaleTimeString("pt-BR", {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })}
          </p>
          <h2
            id="operator-alarm-title"
            className="mt-2 text-2xl font-black text-[#0f2340]"
          >
            Alarme de movimentação
          </h2>
          <p
            id="operator-alarm-description"
            className="mt-1 text-sm text-slate-600"
          >
            {isEarlyReminder
              ? "Uma movimentação está próxima do horário."
              : "Há um carrinho aguardando para ser levado à sala."}
          </p>
          {desktopNotificationPermission === "default" &&
            typeof Notification !== "undefined" && (
              <div className="mt-2 space-y-1">
                <button
                  type="button"
                  onClick={() => void enableDesktopNotifications()}
                  className="rounded-full border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-900 transition hover:bg-blue-100"
                >
                  Ativar aviso do Windows
                </button>
                <p className="text-[11px] text-slate-600">
                  O Windows mostrará uma notificação; navegadores não permitem
                  sobrepor outros programas com esta tela.
                </p>
              </div>
            )}
          {desktopNotificationPermission === "denied" && (
            <p className="mt-2 text-xs text-blue-800">
              Avisos do Windows bloqueados. Libere as notificações deste site no navegador.
            </p>
          )}
          {desktopNotificationError && (
            <p role="alert" className="mt-2 text-xs text-red-700">
              {desktopNotificationError}
            </p>
          )}
        </div>
        {operatorSettings.notificationMode === "classic" && !isEarlyReminder ? (
          <div className="mt-5 space-y-3">
            {alarmQueue.map((reservation) => {
              const early =
                currentMinutes < timeInMinutes(reservation.start);
              return (
                <div
                  key={reservation.id}
                  className="rounded-2xl border border-[#bfd6f6] bg-white p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xl font-black text-[#102b4d]">
                      {reservation.start}–{reservation.end}
                    </p>
                    <span className="rounded-full border border-[#93c5fd] bg-[#dbeafe] px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-[#1d4ed8]">
                      {reservation.cart}
                    </span>
                  </div>
                  <p className="mt-1 font-semibold text-slate-800">
                    {reservation.className}
                  </p>
                  <p className="mt-1 text-sm text-slate-600">
                    {reservation.room} · {reservation.teacher}
                  </p>
                  {early && (
                    <p className="mt-2 text-xs leading-5 text-slate-500">
                      A movimentação estará disponível no horário previsto.
                      Para mover antes, acesse a Área do TI.
                    </p>
                  )}
                  <div className={`mt-4 flex gap-2 ${early ? "justify-center" : ""}`}>
                    <Button
                      size="sm"
                      variant="secondary"
                      className={`min-h-11 ${early ? "w-full max-w-[190px]" : "flex-1"}`}
                      onClick={acknowledgeAlarm}
                    >
                      OK
                    </Button>
                    {!early && (
                      <Button
                        size="sm"
                        className="min-h-11 flex-1"
                        onClick={() => handleAlarmMove(reservation)}
                      >
                        Movimentar
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <>
            <div className="mt-5 rounded-[22px] border border-[#bfd6f6] bg-white p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-[#2f5e8f]">
                  Agendamento
                </p>
                {!isEarlyReminder && alarmQueue.length > 1 && (
                  <span className="text-xs font-bold text-[#2f5e8f]">
                    Movimentação {alarmIndex + 1} de {alarmQueue.length}
                  </span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="text-xl font-black tracking-[-0.04em] text-[#102b4d]">
                  {alarm.start}–{alarm.end}
                </p>
                <span className="rounded-full border border-[#93c5fd] bg-[linear-gradient(135deg,#eff6ff_0%,#bfdbfe_100%)] px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-[#1d4ed8] shadow-[0_2px_8px_rgba(37,99,235,0.18)]">
                  {alarm.cart}
                </span>
              </div>
              <p className="mt-1 text-base font-semibold text-slate-800">
                {alarm.className}
              </p>
              <p className="mt-1 text-sm font-medium text-slate-700">
                {alarm.room} · {alarm.teacher}
              </p>
              {isEarlyReminder ? (
                <p className="mt-2 text-xs leading-5 text-slate-500">
                  A movimentação estará disponível no horário previsto. Para
                  mover antes, acesse a Área do TI.
                </p>
              ) : (
                <p className="mt-1 text-xs text-slate-500">
                  Movimentar como <strong>{actor}</strong>
                </p>
              )}
              {previousCartReservation && (
                <p className="mt-2 rounded-lg border border-[#dfe9f9] bg-[#f3f8ff] px-2.5 py-2 text-xs font-semibold text-[#234b79]">
                  Último uso do carrinho: {previousCartReservation.room}
                </p>
              )}
            </div>
            <div className={`mt-4 flex items-center gap-2 ${isEarlyReminder ? "justify-center" : ""}`}>
              {!isEarlyReminder && alarmQueue.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setAlarmIndex(
                        (index) =>
                          (index - 1 + alarmQueue.length) % alarmQueue.length,
                      )
                    }
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#bfd1e7] bg-white text-[#174d8d] hover:bg-[#eef6ff]"
                    aria-label="Movimentação anterior"
                  >
                    <ChevronLeft size={20} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setAlarmIndex((index) => (index + 1) % alarmQueue.length)}
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[#bfd1e7] bg-white text-[#174d8d] hover:bg-[#eef6ff]"
                    aria-label="Próxima movimentação"
                  >
                    <ChevronRight size={20} />
                  </button>
                </>
              )}
              <Button
                size="sm"
                variant="secondary"
                className={`min-h-11 ${isEarlyReminder ? "w-full max-w-[190px]" : "flex-1"}`}
                onClick={acknowledgeAlarm}
              >
                OK
              </Button>
              {!isEarlyReminder && (
                <Button
                  size="sm"
                  className="min-h-11 flex-1"
                  onClick={() => handleAlarmMove(alarm)}
                >
                  <Check size={14} /> Movimentar
                </Button>
              )}
            </div>
            {!isEarlyReminder && alarmQueue.length > 1 && (
              <p className="mt-3 text-center text-[11px] text-slate-600">
                Use as setas para alternar entre as movimentações.
              </p>
            )}
          </>
        )}
      </section>
    </div>,
    document.body,
  );
}
