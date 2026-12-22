import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import AppHost from "./AppHost";
import { LanguageProvider } from "./i18n/LanguageProvider";

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LanguageProvider initialLanguage="es">
        <Routes>
          <Route path="/app/:slug" element={<AppHost />} />
          <Route path="/app/:slug/:mode" element={<AppHost />} />
        </Routes>
      </LanguageProvider>
    </MemoryRouter>,
  );
}

describe("AppHost", () => {
  it("monta la app correspondiente al slug con la barra de Inicio", () => {
    // corriente-neutro usa SVG (sin canvas) → seguro en jsdom.
    renderAt("/app/corriente-neutro");
    expect(screen.getByText("Inicio")).toBeInTheDocument();
    expect(screen.getAllByText(/Corriente de Neutro/i).length).toBeGreaterThan(0);
  });

  it("monta un modo de la app y su pestaña", () => {
    // Ajustes es sólo DOM (sin canvas) → seguro en jsdom.
    renderAt("/app/fractal-lab/ajustes");
    expect(screen.getByRole("link", { name: "Ajustes" })).toHaveAttribute("aria-current", "page");
  });

  it("muestra el fallback para un modo que la app no tiene", () => {
    renderAt("/app/corriente-neutro/3d");
    expect(screen.getByText(/No encont/)).toBeInTheDocument();
    renderAt("/app/fractal-lab/toString");
    expect(screen.getAllByText(/No encont/).length).toBeGreaterThan(0);
  });

  it("muestra el fallback para un slug inexistente", () => {
    renderAt("/app/no-existe");
    expect(screen.getByText(/No encont/)).toBeInTheDocument();
  });
});
