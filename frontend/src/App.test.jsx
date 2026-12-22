import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "./App.jsx";

const { axiosRequest } = vi.hoisted(() => ({ axiosRequest: vi.fn() }));

vi.mock("axios", () => ({ default: { request: axiosRequest } }));
vi.mock("./offline.js", () => ({
  deletePendingRequest: vi.fn(),
  getCachedLinks: vi.fn().mockResolvedValue([]),
  isNetworkError: error => error?.code === "ERR_NETWORK",
  listPendingRequests: vi.fn().mockResolvedValue([]),
  LINKS_UPDATED: "shortly:links-updated",
  movePendingScope: vi.fn(),
  offlineScopeKey: vi.fn(() => "test-scope"),
  requestPendingSync: vi.fn(),
  saveCachedLinks: vi.fn(),
  savePendingRequest: vi.fn(),
  SYNC_REQUESTED: "shortly:sync-requested",
  syncPendingRequests: vi.fn().mockResolvedValue([]),
  updatePendingRequest: vi.fn(),
  OFFLINE_DATA_CHANGED: "shortly:offline-data-changed"
}));

function renderApp(path = "/") {
  return render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
}

describe("Shortly application", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    localStorage.clear();
    axiosRequest.mockReset();
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  });

  it("renders the shortening form with an accessible label", async () => {
    renderApp();
    expect(await screen.findByLabelText(/paste your long url/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /shorten url/i })).toBeInTheDocument();
  });

  it("sends a valid URL through Axios and displays the returned short link", async () => {
    axiosRequest.mockResolvedValue({
      status: 201,
      data: { success: true, data: {
        code: "abc1234",
        shortUrl: "https://shortly-api.onrender.com/abc1234",
        longUrl: "https://example.com/a/long/path",
        clicks: 0,
        reused: false
      } }
    });
    renderApp();

    const urlInput = await screen.findByLabelText(/paste your long url/i);
    fireEvent.change(urlInput, { target: { value: "https://example.com/a/long/path" } });
    fireEvent.submit(urlInput.closest("form"));

    expect(await screen.findByText(/your shortened link/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://shortly-api.onrender.com/abc1234" }))
      .toHaveAttribute("href", "https://shortly-api.onrender.com/abc1234");
    expect(axiosRequest).toHaveBeenCalledWith(expect.objectContaining({
      method: "POST",
      url: "/api/links"
    }));
  });

  it("shows a readable API validation error", async () => {
    axiosRequest.mockRejectedValue({
      code: "ERR_BAD_REQUEST",
      response: { status: 422, data: { success: false, message: "This destination is blocked." } }
    });
    renderApp();

    const urlInput = await screen.findByLabelText(/paste your long url/i);
    fireEvent.change(urlInput, { target: { value: "https://blocked.example" } });
    fireEvent.submit(urlInput.closest("form"));

    expect(await screen.findByRole("alert")).toHaveTextContent("This destination is blocked.");
  });

  it("announces offline mode and explains the pending synchronization behavior", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    renderApp();
    expect(await screen.findByText(/you're offline/i)).toBeInTheDocument();
    expect(screen.getByText(/synchronized when the server is reachable/i)).toBeInTheDocument();
  });

  it("marks invalid URL text as invalid before submission", async () => {
    renderApp();
    const urlInput = await screen.findByLabelText(/paste your long url/i);
    fireEvent.change(urlInput, { target: { value: "not-a-url" } });
    expect(urlInput.checkValidity()).toBe(false);
  });

  it("validates custom aliases in the browser before sending a request", async () => {
    renderApp();
    const aliasInput = await screen.findByLabelText(/custom alias/i);
    fireEvent.change(aliasInput, { target: { value: "invalid alias!" } });
    expect(aliasInput.checkValidity()).toBe(false);
    expect(axiosRequest).not.toHaveBeenCalled();
  });

  it("renders the empty state when My Links has no saved links", async () => {
    axiosRequest.mockResolvedValue({ status: 200, data: { success: true, data: [] } });
    renderApp("/my-links");
    expect(await screen.findByText(/no links yet/i)).toBeInTheDocument();
    expect(screen.getByText(/your shortened urls will appear here/i)).toBeInTheDocument();
  });

  it("renders link statistics returned by the API", async () => {
    axiosRequest.mockResolvedValue({
      status: 200,
      data: { success: true, data: {
        code: "abc1234",
        shortUrl: "https://shortly-api.onrender.com/abc1234",
        longUrl: "https://example.com/article",
        clicks: 23,
        createdAt: "2026-12-22T10:00:00.000Z",
        expiresAt: null,
        isExpired: false
      } }
    });
    renderApp("/abc1234/stats");
    expect(await screen.findByText(/link statistics/i)).toBeInTheDocument();
    expect(screen.getByText("23")).toBeInTheDocument();
    expect(screen.getByText("https://example.com/article")).toBeInTheDocument();
  });

  it("shows a clear not-found state when statistics lookup fails", async () => {
    axiosRequest.mockRejectedValue({
      code: "ERR_BAD_REQUEST",
      response: { status: 404, data: { success: false, message: "Short link not found." } }
    });
    renderApp("/missing/stats");
    expect(await screen.findByRole("heading", { name: "Link not found" })).toBeInTheDocument();
    expect(screen.getByText("Short link not found.")).toBeInTheDocument();
  });

  it("renders the registration form with password requirements", async () => {
    renderApp("/register");
    expect(await screen.findByLabelText(/^name$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toHaveAttribute("type", "email");
    expect(screen.getByLabelText(/password/i)).toHaveAttribute("minLength", "8");
  });

  it("shows server-side registration errors to the user", async () => {
    axiosRequest.mockRejectedValue({
      code: "ERR_BAD_REQUEST",
      response: { status: 409, data: { success: false, message: "An account with this email already exists." } }
    });
    renderApp("/register");
    fireEvent.change(await screen.findByLabelText(/^name$/i), { target: { value: "Roxana" } });
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: "roxana@example.com" } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "valid-password" } });
    fireEvent.submit(screen.getByLabelText(/^name$/i).closest("form"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/already exists/i);
  });
});
