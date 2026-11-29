import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import App from "./App";

const { adminHome } = vi.hoisted(() => ({
  adminHome: vi.fn(() => null),
}));

vi.mock("@/components/error-boundary", () => ({
  ErrorBoundary: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/ui/toaster", () => ({ Toaster: () => null }));
vi.mock("@/components/ui/tooltip", () => ({
  TooltipProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/pages/not-found", () => ({ default: () => null }));
vi.mock("@/pages/operations", () => ({
  CartsPage: () => null,
  HistoryPage: () => null,
  OverviewPage: adminHome,
  ReservationsPage: () => null,
  WifiPage: () => null,
}));
vi.mock("@/pages/rooms", () => ({ RoomsPage: () => null }));
vi.mock("@/pages/user", () => ({ UserOverviewPage: () => null }));
vi.mock("@/pages/profile", () => ({
  TeacherLoginPage: () => null,
  TeacherProfilePage: () => null,
}));
vi.mock("@/lib/room-directory", () => ({
  RoomDirectoryProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/lib/campus-data", () => ({
  CampusDataProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/pages/operator", () => ({
  OperatorLoginPage: () => null,
  OperatorPage: () => null,
}));
vi.mock("@/pages/operator-settings", () => ({ OperatorSettingsPage: () => null }));
vi.mock("@/pages/spreadsheet-view", () => ({ SpreadsheetViewPage: () => null }));
vi.mock("@/pages/access", () => ({
  AccessPage: () => null,
  AdminInitialPasswordPage: () => null,
  AdminLoginPage: () => null,
}));
vi.mock("@/pages/configuration", () => ({
  ConfigurationPage: () => null,
  ScheduleManagementPage: () => null,
}));
vi.mock("@/components/reservation-notifications", () => ({
  ReservationNotifications: () => null,
}));
vi.mock("@/components/push-notifications", () => ({ PushNotifications: () => null }));
vi.mock("@/components/pwa-install", () => ({ PwaInstall: () => null }));
vi.mock("@/pages/support", () => ({ SupportPage: () => null }));
vi.mock("@/components/operator-notifications", () => ({
  OperatorNotifications: () => null,
}));
vi.mock("@/lib/notification-settings", () => ({
  NotificationSettingsProvider: ({ children }: { children: unknown }) => children,
}));

describe("app session restoration", () => {
  beforeEach(() => {
    adminHome.mockClear();
    window.history.replaceState({}, "", "/");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      role: "admin",
      name: "Administrador",
      isSuperAdmin: true,
      mustChangePassword: false,
      expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })));
  });

  it("restores a valid server session when the app is reopened at its start page", async () => {
    render(<App />);

    await waitFor(() => expect(adminHome).toHaveBeenCalled());
    expect(fetch).toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({
      cache: "no-store",
      credentials: "same-origin",
    }));
  });
});
