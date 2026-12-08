import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PortfolioCard, PortfolioOverview } from "@/components/PortfolioOverview";
import { AppProvider } from "@/context";
import { EMPTY_FILTERS } from "@/lib/filters";
import { portfolioCardModel, selectedPortfolio } from "@/lib/portfolios";

const live = {
  residential: {
    queried: true,
    provisional: false,
    kpis: {
      unit: "dataloggers",
      expected: 449169,
      input_of_expected: 0.58,
      reporting_rate: 0.57,
      downstream_status: "available",
    },
  },
};

describe("portfolio cards", () => {
  it("keeps a missing rate out of the confirmed numbers", () => {
    expect(selectedPortfolio("", "/")).toBeNull();
    expect(selectedPortfolio("SunPower", "/commercial")?.id).toBe("Commercial");
    const partial = portfolioCardModel("SunPower", {
      residential: {
        queried: true,
        provisional: true,
        kpis: {
          unit: "sites",
          expected: 355389,
          input_of_expected: null,
          reporting_rate: 0.42,
          downstream_status: "available",
        },
      },
    }, null, false);
    expect(partial.population).toBe(355389);
    expect(partial.upstreamRate).toBeNull();
    expect(partial.status).toBe("Provisional");
    const missing = portfolioCardModel("GoodLeap", null, "failed", false);
    expect(missing.population).toBeNull();
    expect(missing.upstreamRate).toBeNull();
    expect(missing.downstreamRate).toBeNull();
    expect(missing.status).toBe("Not Available");
    expect(portfolioCardModel("Sunnova", live, null, false).status).toBe("Live");
  });

  it("shows four portfolio cards and an All Portfolios action", () => {
    const selected: string[] = [];
    const view = (originator = "") => (
      <MemoryRouter>
        <AppProvider>
          <PortfolioOverview filters={{ ...EMPTY_FILTERS, originator }} onSelect={(value) => selected.push(value)} />
        </AppProvider>
      </MemoryRouter>
    );
    const { rerender } = render(view());
    const all = screen.getByRole("button", { name: "All Portfolios" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(all.className).toContain("border-emerald-600");
    expect(all.className).toContain("bg-emerald-50/80");
    expect(all.querySelector("[data-testid='selection-indicator']")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Sunnova/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /SunPower/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /GoodLeap/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /PosiGen/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "All" })).not.toBeInTheDocument();
    expect(document.querySelector(".lg\\:grid-cols-4")).toBeTruthy();
    for (const [name, src] of [
      ["Sunnova", "/logos/portfolios/sunnova.svg"],
      ["SunPower", "/logos/portfolios/sunpower.svg"],
      ["GoodLeap", "/logos/portfolios/goodleap.svg"],
      ["PosiGen", "/logos/portfolios/posigen.png"],
    ] as const) {
      const logo = screen.getByRole("button", { name: new RegExp(name) }).querySelector("img");
      expect(logo).toHaveAttribute("src", src);
      expect(logo?.className).toContain("h-[39px]");
      expect(logo?.className).toContain("w-full");
      expect(logo?.className).toContain("object-contain");
      expect(logo?.className).not.toContain("h-14");
      expect(logo?.className).not.toContain("h-8");
      expect(logo?.parentElement?.className).toContain("h-[39px]");
      const cardButton = screen.getByRole("button", { name: new RegExp(name) });
      expect(cardButton).toHaveAccessibleName(new RegExp(name));
      expect(cardButton.querySelector(".sr-only")).toHaveTextContent(name);
      expect(cardButton.querySelector(".text-sm.font-semibold")).toBeNull();
    }
    expect(screen.getByRole("link", { name: /Commercial sites/ }).querySelector("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /SunPower/ }));
    fireEvent.click(all);
    expect(selected).toEqual(["SunPower", ""]);
    rerender(view("SunPower"));
    const sunpower = screen.getByRole("button", { name: /SunPower/ });
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All Portfolios" }).className).not.toContain("bg-emerald-50/80");
    expect(screen.getByRole("button", { name: "All Portfolios" }).querySelector("[data-testid='selection-indicator']")).toBeNull();
    expect(sunpower).toHaveAttribute("aria-pressed", "true");
    expect(sunpower.className).toContain("border-emerald-600");
    expect(sunpower.className).toContain("bg-emerald-50/80");
    expect(sunpower.querySelector("[data-testid='selection-indicator']")).toBeTruthy();
    fireEvent.click(sunpower);
    expect(selected.at(-1)).toBe("");
    rerender(view("SunPower"));
    fireEvent.click(screen.getByRole("button", { name: /GoodLeap/ }));
    expect(selected.at(-1)).toBe("GoodLeap");
    rerender(view("GoodLeap"));
    expect(screen.getByRole("button", { name: /SunPower/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /GoodLeap/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Sunnova/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "All Portfolios" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "All Portfolios" }));
    expect(selected.at(-1)).toBe("");
  });

  it("highlights only the selected portfolio card", () => {
    render(<PortfolioCard card={portfolioCardModel("Sunnova", live, null, false)} selected onSelect={() => undefined} />);
    expect(screen.getByRole("button", { name: /Sunnova/ }).className).toContain("bg-emerald-50/80");
    expect(screen.getByRole("button", { name: /Sunnova/ }).className).toContain("border-emerald-600");
  });

  it("centers the population under a smaller local logo without a visible name", () => {
    render(<PortfolioCard card={portfolioCardModel("Sunnova", live, null, false)} selected={false} onSelect={() => undefined} />);
    const button = screen.getByRole("button", { name: /Sunnova/ });
    expect(button).toHaveAccessibleName(/Sunnova/);
    const stack = button.querySelector(".items-center.text-center");
    expect(stack).toBeTruthy();
    const logo = stack?.querySelector("img");
    expect(logo).toHaveAttribute("src", "/logos/portfolios/sunnova.svg");
    expect(logo?.className).toContain("h-[39px]");
    expect(logo?.className).toContain("object-contain");
    expect(logo?.className).toContain("object-center");
    expect(logo?.className).not.toContain("h-14");
    const visibleLines = stack
      ? [...stack.children].filter((node) => !node.classList.contains("sr-only")).map((node) => node.textContent)
      : [];
    expect(visibleLines).not.toContain("Sunnova");
    expect(visibleLines[1]).toBe("449,169");
    expect(stack?.querySelector(".sr-only")).toHaveTextContent("Sunnova");
    expect(button.querySelector("[data-testid='selection-indicator']")).toBeNull();
    expect(within(button).getByText("Integration")).toBeInTheDocument();
    expect(within(button).getByText("Live")).toBeInTheDocument();
    expect(within(button).getByText("58.0%")).toBeInTheDocument();
    expect(within(button).getByText("57.0%")).toBeInTheDocument();
  });

  it("keeps a missing rate as Not Available and a real zero as zero", () => {
    const missing = portfolioCardModel("SunPower", {
      residential: {
        queried: true,
        provisional: true,
        kpis: {
          unit: "sites",
          expected: 12,
          input_of_expected: null,
          reporting_rate: 0.42,
          downstream_status: "available",
        },
      },
    }, null, false);
    const { rerender } = render(<PortfolioCard card={missing} selected={false} onSelect={() => undefined} />);
    expect(screen.getByText("Not Available")).toBeInTheDocument();
    expect(screen.getByText("42.0%")).toBeInTheDocument();
    expect(screen.getByText("Provisional")).toBeInTheDocument();
    expect(screen.queryByText("0.0%")).not.toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();

    const zero = portfolioCardModel("Sunnova", {
      residential: {
        queried: true,
        provisional: false,
        kpis: {
          unit: "dataloggers",
          expected: 10,
          input_of_expected: 0,
          reporting_rate: 0,
          downstream_status: "available",
        },
      },
    }, null, false);
    rerender(<PortfolioCard card={zero} selected={false} onSelect={() => undefined} />);
    expect(screen.getAllByText("0.0%")).toHaveLength(2);
    expect(screen.queryByText("Not Available")).not.toBeInTheDocument();
    expect(screen.getByText("Live")).toBeInTheDocument();
  });
});
