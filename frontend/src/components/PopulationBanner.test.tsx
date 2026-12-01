import { render, screen } from "@testing-library/react";
import { PopulationBanner } from "@/components/PopulationBanner";

describe("PopulationBanner", () => {
  it("shows both populations and does not render a combined total", () => {
    render(
      <PopulationBanner residential={10} commercial={4} active="residential" onSelect={() => undefined} />,
    );
    expect(screen.getByTestId("residential-expected")).toHaveTextContent("10");
    expect(screen.getByTestId("commercial-expected")).toHaveTextContent("4");
    expect(screen.queryByText(/not added together/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/filter residential accounts only/i)).not.toBeInTheDocument();
    expect(screen.queryByText("14")).not.toBeInTheDocument();
  });
});
