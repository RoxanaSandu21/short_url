import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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
    expect(screen.getByText(/synchronized when the server is reachable again/i)).toBeInTheDocument();
  });

  it("marks invalid URL text as invalid before submission", async () => {
    renderApp();
    const urlInput = await screen.findByLabelText(/paste your long url/i);
    fireEvent.change(urlInput, { target: { value: "not-a-url" } });
    expect(urlInput.checkValidity()).toBe(false);
  });
});
