import {
  Bell,
  Music2,
  Trash2,
  Upload,
  Volume2,
  Vibrate,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  Button,
  Field,
  PageHeader,
  SectionCard,
  inputClass,
} from "@/components/app-ui";
import { MovementAlarmDialog } from "@/components/movement-alarm-dialog";
import {
  operatorSettingsChangeEventName,
  operatorSettingsStorageKey,
  type OperatorSettings,
  readOperatorSettings,
} from "@/lib/operator-settings";
import {
  playOperatorAlert,
  subscribeToOperatorAudioErrors,
} from "@/lib/operator-audio";
import {
  hideNativeMovementAlert,
  onNativeMovementAlertEvent,
  probeNativeMovementAlert,
  showNativeMovementAlert,
} from "@/lib/native-movement-alert";
import { useCampusData } from "@/lib/campus-data";

export function OperatorSettingsPage({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const { campusSettings, updateCampusSettings } = useCampusData();
  const [settings, setSettings] =
    useState<OperatorSettings>(readOperatorSettings);
  const [toneUploadError, setToneUploadError] = useState("");
  const [isTestingAlert, setIsTestingAlert] = useState(false);
  const [isTestingScreen, setIsTestingScreen] = useState(false);
  const [isTestingScreenLoading, setIsTestingScreenLoading] = useState(false);
  const [nativeTestAlertId, setNativeTestAlertId] = useState<number | null>(null);
  const toneFileInputRef = useRef<HTMLInputElement>(null);
  const testAlertStopRef = useRef<(() => void) | null>(null);
  const testAlertTimeoutRef = useRef<number | null>(null);
  const nativeTestAlertIdRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  useEffect(
    () => subscribeToOperatorAudioErrors((message) => toast.error(message)),
    [],
  );
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      testAlertStopRef.current?.();
      if (testAlertTimeoutRef.current !== null) {
        window.clearTimeout(testAlertTimeoutRef.current);
      }
      if (nativeTestAlertIdRef.current !== null) {
        void hideNativeMovementAlert(String(nativeTestAlertIdRef.current));
      }
    };
  }, []);
  useEffect(
    () => onNativeMovementAlertEvent((event) => {
      if (event.alertId !== String(nativeTestAlertIdRef.current)) return;
      nativeTestAlertIdRef.current = null;
      setNativeTestAlertId(null);
      if (event.action === "host-unavailable") setIsTestingScreen(true);
    }),
    [],
  );
  const closeScreenTest = () => {
    setIsTestingScreen(false);
    const alertId = nativeTestAlertIdRef.current;
    if (alertId === null) return;
    nativeTestAlertIdRef.current = null;
    setNativeTestAlertId(null);
    void hideNativeMovementAlert(String(alertId));
  };
  const stopTestAlert = () => {
    testAlertStopRef.current?.();
    testAlertStopRef.current = null;
    if (testAlertTimeoutRef.current !== null) {
      window.clearTimeout(testAlertTimeoutRef.current);
      testAlertTimeoutRef.current = null;
    }
    closeScreenTest();
    setIsTestingAlert(false);
  };
  const testScreen = async () => {
    if (isTestingScreenLoading || nativeTestAlertIdRef.current !== null) return;
    setIsTestingScreenLoading(true);
    setIsTestingScreen(false);
    const alertId = -Math.floor(Math.random() * 2_000_000_000) - 1;
    try {
      if (
        settings.nativeMovementAlertEnabled &&
        await probeNativeMovementAlert()
      ) {
        if (!isMountedRef.current) return;
        nativeTestAlertIdRef.current = alertId;
        const displayed = await showNativeMovementAlert({
          id: alertId,
          cart: "Carrinho A",
          start: "10:20",
          end: "11:05",
          className: "7º ano A",
          room: "Sala 12",
          teacher: "Professora Ana",
          actor: "Operador de teste",
          isEarlyReminder: false,
          queueIndex: 1,
          queueCount: 1,
        });
        if (!isMountedRef.current) {
          if (displayed) void hideNativeMovementAlert(String(alertId));
          return;
        }
        if (displayed) {
          if (nativeTestAlertIdRef.current === alertId) {
            setNativeTestAlertId(alertId);
          }
          return;
        }
        nativeTestAlertIdRef.current = null;
        void hideNativeMovementAlert(String(alertId));
      }
      if (isMountedRef.current) setIsTestingScreen(true);
    } catch (error) {
      console.warn("Não foi possível testar a tela de alerta nativa.", error);
      if (nativeTestAlertIdRef.current === alertId) {
        nativeTestAlertIdRef.current = null;
        void hideNativeMovementAlert(String(alertId));
      }
      if (isMountedRef.current) setIsTestingScreen(true);
    } finally {
      if (isMountedRef.current) setIsTestingScreenLoading(false);
    }
  };
  const testAlert = () => {
    stopTestAlert();
    testAlertStopRef.current = playOperatorAlert(settings, 2);
    setIsTestingAlert(true);
    testAlertTimeoutRef.current = window.setTimeout(() => {
      testAlertStopRef.current = null;
      testAlertTimeoutRef.current = null;
      setIsTestingAlert(false);
    }, settings.alarmDurationSeconds * 1000);
  };
  const saveSettings = (next: OperatorSettings) => {
    window.localStorage.setItem(
      operatorSettingsStorageKey,
      JSON.stringify(next),
    );
    setSettings(next);
    window.dispatchEvent(new Event(operatorSettingsChangeEventName));
  };
  const handleToneUpload = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("audio/")) {
      setToneUploadError("Selecione um arquivo de áudio válido.");
      return;
    }
    if (file.size > 2_000_000) {
      setToneUploadError("O arquivo excede o limite de 2 MB.");
      return;
    }
    setToneUploadError("");
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        setToneUploadError("Não foi possível carregar este arquivo de áudio.");
        return;
      }
      try {
        saveSettings({
          ...settings,
          tone: "custom",
          customToneName: file.name,
          customToneUrl: reader.result,
        });
      } catch {
        setToneUploadError(
          "Não foi possível salvar o toque neste navegador. Libere espaço ou escolha um arquivo menor.",
        );
      }
    };
    reader.onerror = () => {
      setToneUploadError("Não foi possível ler este arquivo. Tente novamente.");
    };
    reader.readAsDataURL(file);
  };
  const removeCustomTone = () => {
    saveSettings({
      ...settings,
      tone: settings.tone === "custom" ? "classic" : settings.tone,
      customToneName: "",
      customToneUrl: "",
    });
    if (toneFileInputRef.current) toneFileInputRef.current.value = "";
    setToneUploadError("");
  };
  return (
    <div className="animate-rise space-y-7">
      {!embedded && (
        <PageHeader
          eyebrow="Área do TI"
          title="Configuração"
          description="Personalize os lembretes de movimentação e os avisos deste dispositivo."
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={testAlert}
            >
              <Volume2 size={15} /> Testar som
            </Button>
          }
        />
      )}
      {!embedded && (
        <SectionCard
          title="Disponibilidade de Chromebook Reserva"
          eyebrow="Configuração compartilhada"
          defaultExpanded
        >
          <div className="flex items-center justify-between gap-4 px-5 py-4 sm:px-6">
            <div>
              <p className="text-sm font-semibold">Permitir solicitações de professores</p>
              <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                Quando desativado, novas solicitações ficam bloqueadas. Os Chromebooks podem ser usados em qualquer horário e devem ser devolvidos no mesmo dia.
              </p>
            </div>
            <button
              type="button"
              onClick={() => updateCampusSettings({
                ...campusSettings,
                reservationsEnabled: !campusSettings.reservationsEnabled,
              })}
              aria-pressed={campusSettings.reservationsEnabled}
              aria-label="Permitir solicitações de professores"
              className="shrink-0 rounded-full border border-[hsl(var(--border))] px-3 py-1 text-xs font-semibold text-[hsl(var(--primary))] transition hover:border-[hsl(var(--primary)/.55)] hover:bg-[hsl(var(--primary)/.06)]"
              data-testid="toggle-operator-reservations-enabled"
            >
              {campusSettings.reservationsEnabled ? "Ativa" : "Desativada"}
            </button>
          </div>
        </SectionCard>
      )}
      <SectionCard
        title="Lembretes de movimentação"
        eyebrow={embedded ? "Preferências deste dispositivo" : "Configurações de alerta"}
        defaultExpanded
      >
        <div className="grid max-w-2xl gap-5 p-5">
          {embedded && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                className="flex-1"
                onClick={testAlert}
              >
                <Volume2 size={15} /> Testar som
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="flex-1"
                onClick={() => void testScreen()}
                disabled={isTestingScreenLoading || nativeTestAlertId !== null}
                data-testid="button-test-alarm-screen"
              >
                <Bell size={15} /> {isTestingScreenLoading ? "Testando..." : "Testar Tela"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={stopTestAlert}
                disabled={isTestingScreenLoading || (
                  !isTestingAlert &&
                  nativeTestAlertId === null &&
                  !isTestingScreen
                )}
                data-testid="button-cancel-test-alert"
              >
                <X size={15} /> Cancelar
              </Button>
            </div>
          )}
          <Field
            label="Janela de alerta do Windows"
            hint="Quando ativada e a extensão estiver instalada, os alertas aparecem no Windows. Se a extensão não estiver disponível, o app usa a própria tela."
          >
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[hsl(var(--border))] p-3 text-sm">
              <input
                type="checkbox"
                checked={settings.nativeMovementAlertEnabled}
                onChange={(event) =>
                  saveSettings({
                    ...settings,
                    nativeMovementAlertEnabled: event.target.checked,
                  })
                }
                className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
              />
              <span>
                <span className="block font-semibold">
                  Usar tela de alertas do Windows
                </span>
                <span className="mt-1 block text-xs text-[hsl(var(--muted-foreground))]">
                  Desative para manter os alertas somente dentro do app.
                </span>
              </span>
            </label>
          </Field>
          <Field
            label={
              <span className="inline-flex items-center gap-1.5">
                <Bell size={14} className="text-[hsl(var(--primary))]" />{" "}
                Exibição dos alertas
              </span>
            }
            hint="Modo seleção reúne movimentações simultâneas em um aviso com setas. Clássico mostra os avisos empilhados."
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[hsl(var(--border))] p-3 text-sm">
                <input
                  type="radio"
                  name="notificationMode"
                  value="selection"
                  checked={settings.notificationMode === "selection"}
                  onChange={() =>
                    saveSettings({ ...settings, notificationMode: "selection" })
                  }
                  className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
                />
                <span>
                  <span className="block font-semibold">Modo seleção</span>
                  <span className="mt-1 block text-xs text-[hsl(var(--muted-foreground))]">
                    Um aviso com anterior/próxima
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[hsl(var(--border))] p-3 text-sm">
                <input
                  type="radio"
                  name="notificationMode"
                  value="classic"
                  checked={settings.notificationMode === "classic"}
                  onChange={() =>
                    saveSettings({ ...settings, notificationMode: "classic" })
                  }
                  className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
                />
                <span>
                  <span className="block font-semibold">Clássico</span>
                  <span className="mt-1 block text-xs text-[hsl(var(--muted-foreground))]">
                    Avisos um embaixo do outro
                  </span>
                </span>
              </label>
            </div>
          </Field>
          <Field label={`Volume · ${settings.volume}%`}>
            <input
              type="range"
              min="0"
              max="100"
              value={settings.volume}
              onChange={(event) =>
                saveSettings({
                  ...settings,
                  volume: Number(event.target.value),
                })
              }
              className="w-full accent-[hsl(var(--primary))]"
            />
          </Field>
          <label className="flex items-center gap-3 rounded-xl border border-[hsl(var(--border))] p-3 text-sm font-semibold">
            <input
              type="checkbox"
              checked={settings.vibration}
              onChange={(event) =>
                saveSettings({ ...settings, vibration: event.target.checked })
              }
              className="h-4 w-4 accent-[hsl(var(--primary))]"
            />{" "}
            <Vibrate size={17} className="text-[hsl(var(--primary))]" />{" "}
            Vibração quando houver lembrete de movimentação
          </label>
          <Field
            label={`Tempo do alarme · ${settings.alarmDurationSeconds} segundos`}
            hint="Duração do lembrete sonoro. Mínimo de 5 segundos."
          >
            <input
              type="number"
              min="5"
              max="120"
              value={settings.alarmDurationSeconds}
              onChange={(event) =>
                saveSettings({
                  ...settings,
                  alarmDurationSeconds: Math.max(
                    5,
                    Math.min(120, Number(event.target.value) || 5),
                  ),
                })
              }
              className={inputClass}
            />
          </Field>
          <Field label="Escolha do toque">
            <select
              value={settings.tone}
              onChange={(event) =>
                saveSettings({
                  ...settings,
                  tone: event.target.value as OperatorSettings["tone"],
                })
              }
              className={inputClass}
            >
              <option value="classic">Clássico</option>
              <option value="double">Duplo</option>
              <option value="soft">Suave</option>
              {settings.customToneUrl && (
                <option value="custom">
                  {settings.customToneName || "Toque personalizado"}
                </option>
              )}
            </select>
          </Field>
          <div className="block space-y-1.5">
            <p
              className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[.08em] text-[hsl(var(--muted-foreground))]"
            >
              <Music2 size={14} className="text-[hsl(var(--primary))]" />{" "}
              Toque personalizado
            </p>
            <div className="space-y-3 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--muted)/.22)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[hsl(var(--primary)/.1)] text-[hsl(var(--primary))]">
                    <Music2 size={18} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">
                      {settings.customToneUrl
                        ? "Toque personalizado selecionado"
                        : "Adicione um toque para os avisos"}
                    </p>
                    <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
                      MP3, WAV ou outro áudio · até 2 MB · salvo neste navegador
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => toneFileInputRef.current?.click()}
                  data-testid="button-select-custom-tone"
                >
                  <Upload size={15} />
                  {settings.customToneUrl ? "Trocar arquivo" : "Escolher arquivo"}
                </Button>
                <input
                  ref={toneFileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={(event) => {
                    handleToneUpload(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                  className="sr-only"
                  aria-label="Arquivo de áudio personalizado"
                  data-testid="input-custom-tone-file"
                />
              </div>
              {toneUploadError && (
                <p
                  role="alert"
                  className="text-xs font-medium text-[hsl(var(--destructive))]"
                >
                  {toneUploadError}
                </p>
              )}
              {settings.customToneUrl && (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2 text-sm">
                    <Music2
                      size={15}
                      className="shrink-0 text-[hsl(var(--primary))]"
                    />
                    <span className="truncate font-medium">
                      {settings.customToneName || "Toque personalizado"}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-[hsl(var(--destructive))] hover:text-[hsl(var(--destructive))]"
                    onClick={removeCustomTone}
                    data-testid="button-remove-custom-tone"
                  >
                    <Trash2 size={14} /> Remover toque
                  </Button>
                </div>
              )}
            </div>
          </div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            As preferências são locais e não alteram as configurações gerais
            definidas pelo administrador.
          </p>
        </div>
      </SectionCard>
      {embedded && isTestingScreen && typeof document !== "undefined" &&
        createPortal(
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <MovementAlarmDialog
            now={Date.now()}
            description="Prévia de tela. Nenhuma movimentação será registrada."
            start="10:20"
            end="11:05"
            cart="Carrinho A"
            className="7º ano A"
            room="Sala 12"
            teacher="Professora Ana"
            actor="Operador de teste"
            testId="operator-alarm-preview"
            onAcknowledge={closeScreenTest}
            onMove={closeScreenTest}
          />
        </div>,
        document.body,
      )}
    </div>
  );
}
