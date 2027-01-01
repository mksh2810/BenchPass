// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_PLACE } from "@benchpass/shared";
import { AppRoutes } from "../../web/src/App.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mockSignedInFetch(options: { withHandoffRedeem?: boolean } = {}) {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/api/me")) {
      return Promise.resolve(new Response(JSON.stringify({ userId: "alex" }), { status: 200 }));
    }
    if (url.endsWith("/api/devices/register")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            device: {
              id: "lap-1",
              label: "Bench laptop",
              createdAt: 1,
              lastSeenAt: Date.now(),
              activeNow: true,
            },
          }),
          { status: 200 },
        ),
      );
    }
    if (url.endsWith("/api/devices")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            devices: [
              {
                id: "lap-1",
                label: "Bench laptop",
                createdAt: 1,
                lastSeenAt: Date.now(),
                activeNow: true,
              },
            ],
          }),
          { status: 200 },
        ),
      );
    }
    if (options.withHandoffRedeem && url.includes("/api/handoff/") && url.endsWith("/redeem")) {
      return Promise.resolve(
        new Response(JSON.stringify({ id: "h-1", place: DEMO_PLACE }), { status: 200 }),
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  });
}

function renderAtRoute(route: string) {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe("Genomics BenchPass Laptop & Phone UI", () => {
  it("hides all runs and samples when signed out on both Laptop and Phone", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(new Response("{}", { status: 401 })),
    );

    renderAtRoute("/laptop");
    expect(await screen.findByText(/Sign in to BenchPass/i)).toBeInTheDocument();
    expect(screen.queryByText(/R-0427/)).toBeNull();
    expect(screen.queryByText(/Sample 07/)).toBeNull();

    cleanup();
    renderAtRoute("/phone");
    expect(await screen.findByText(/Sign in to view your pipeline runs/i)).toBeInTheDocument();
    expect(screen.queryByText(/R-0427/)).toBeNull();
  });

  it("shows waiting state on Laptop until a handoff is redeemed, then opens Batch logs with masked labels", async () => {
    mockSignedInFetch();
    renderAtRoute("/laptop");
    expect(await screen.findByText(/Ready on Bench laptop/i)).toBeInTheDocument();
    expect(screen.queryByText(/R-0427/)).toBeNull();

    cleanup();
    mockSignedInFetch({ withHandoffRedeem: true });
    renderAtRoute("/laptop?handoffId=h-1");

    expect(await screen.findByText(/R-0427 — Whole-Exome Trio Batch 0427/)).toBeInTheDocument();
    expect(screen.getByText(/23 succeeded/)).toBeInTheDocument();
    expect(screen.getAllByText(/1 failed/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Finished with failures/)).toBeInTheDocument();
    expect(screen.queryByText(/SPEC-0427-07/)).toBeNull();

    const revealButton = screen.getByRole("button", { name: /Hold to reveal/i });
    fireEvent.pointerDown(revealButton);
    expect(screen.getAllByText(/SPEC-0427-07/).length).toBeGreaterThan(0);

    fireEvent(window, new Event("blur"));
    expect(screen.queryByText(/SPEC-0427-07/)).toBeNull();
  });

  it("blanks the run page when Hide screen is clicked and puts failed Sample 07 first in Steps", async () => {
    mockSignedInFetch({ withHandoffRedeem: true });
    renderAtRoute("/laptop?handoffId=h-1");

    expect(await screen.findByText(/R-0427 — Whole-Exome Trio Batch 0427/)).toBeInTheDocument();

    // Switch to Steps tab and verify Sample 07 is first in the 24x4 grid
    fireEvent.click(screen.getByRole("tab", { name: /^Steps$/i }));
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(25);
    expect(within(rows[1] as HTMLElement).getByText("Sample 07")).toBeInTheDocument();

    // Repeat run confirmation
    fireEvent.click(screen.getByRole("button", { name: /Repeat run/i }));
    expect(screen.getByRole("region", { name: /Confirm repeat run/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Confirm repeat/i }));
    expect(screen.getByText(/Repeating from Call variants/i)).toBeInTheDocument();

    // Hide screen & Resume
    fireEvent.click(screen.getByRole("button", { name: /Hide screen/i }));
    expect(screen.queryByText(/R-0427 — Whole-Exome Trio Batch 0427/)).toBeNull();
    expect(screen.getByText(/Run details hidden for privacy/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Resume/i }));
    expect(screen.getByText(/R-0427 — Whole-Exome Trio Batch 0427/)).toBeInTheDocument();

    // Turning Shared PC on then off clears the visible run
    const sharedPcPill = screen.getByRole("button", { name: /Shared PC/i });
    fireEvent.click(sharedPcPill);
    fireEvent.click(sharedPcPill);
    expect(screen.queryByText(/R-0427 — Whole-Exome Trio Batch 0427/)).toBeNull();
    expect(screen.getByText(/Ready on Bench laptop/i)).toBeInTheDocument();

    // Sidebar tabs render their views
    fireEvent.click(screen.getByRole("button", { name: /Workspaces/i }));
    expect(screen.getByText(/Clinical Exome Lab/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Pipelines/i }));
    expect(screen.getByText(/germline-wes v2\.4/i)).toBeInTheDocument();
  });

  it("walks through Phone 4-step flow with no Repeat button and no preselected laptop", async () => {
    mockSignedInFetch();
    renderAtRoute("/phone");

    expect(screen.queryByRole("button", { name: /Repeat/i })).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: /R-0427/i }));
    fireEvent.click(screen.getByRole("button", { name: /Sample 07/i }));
    expect(screen.getByText(/Variant caller exited with code 137/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Choose laptop/i }));
    const laptopRadio = await screen.findByRole("radio", { name: /Bench laptop/i });
    expect(laptopRadio).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("button", { name: /Choose a laptop to send/i })).toBeDisabled();

    fireEvent.click(laptopRadio);
    expect(screen.getByRole("button", { name: /Send to Bench laptop/i })).toBeEnabled();

    // Phone sections: Loads, Alerts, Scan label, Shared files
    fireEvent.click(screen.getByRole("button", { name: /^Loads$/i }));
    expect(screen.getByText(/Plate P-0427-A/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Files$/i }));
    expect(screen.getByText(/R-0427_qc_summary\.tsv/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Scan$/i }));
    fireEvent.change(screen.getByLabelText(/Sample tube code/i), { target: { value: "s07" } });
    fireEvent.click(screen.getByRole("button", { name: /^Open$/i }));
    expect(screen.getByText(/Variant caller exited with code 137/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Alerts$/i }));
    expect(screen.getByText(/R-0427 Sample 07 failed/i)).toBeInTheDocument();
  });
});
