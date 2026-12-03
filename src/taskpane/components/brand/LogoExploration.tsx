import { Concept01 } from "./concepts/Concept01";
import { Concept02 } from "./concepts/Concept02";
import { Concept03 } from "./concepts/Concept03";
import { Concept04 } from "./concepts/Concept04";
import { Concept05 } from "./concepts/Concept05";
import { Concept06 } from "./concepts/Concept06";
import { Concept07 } from "./concepts/Concept07";
import { Concept08 } from "./concepts/Concept08";
import type { LogoConceptProps } from "./concepts/types";

interface Concept {
  id: string;
  name: string;
  Component: (props: LogoConceptProps) => JSX.Element;
}

const concepts: Concept[] = [
  { id: "01", name: "Parallel Cut", Component: Concept01 },
  { id: "02", name: "Broken Frame", Component: Concept02 },
  { id: "03", name: "Intersection", Component: Concept03 },
  { id: "04", name: "Portal", Component: Concept04 },
  { id: "05", name: "Split", Component: Concept05 },
  { id: "06", name: "Offset", Component: Concept06 },
  { id: "07", name: "Axis", Component: Concept07 },
  { id: "08", name: "Glyph", Component: Concept08 }
];

function ScaleSet({ Component, tone }: { Component: Concept["Component"]; tone: "light" | "dark" }) {
  return (
    <div className={`logo-scale-set ${tone}`}>
      <div className="logo-swatch large">
        <Component className="logo-concept-mark" size={64} />
      </div>
      <div className="logo-swatch medium">
        <Component className="logo-concept-mark" size={32} />
      </div>
      <div className="logo-swatch small">
        <Component className="logo-concept-mark" size={16} />
      </div>
    </div>
  );
}

export function LogoExploration() {
  return (
    <main className="logo-exploration-page">
      <header className="logo-exploration-header">
        <p>Logo Exploration</p>
        <h1>Vizora Symbols</h1>
      </header>

      <section className="logo-concept-grid" aria-label="Vizora logo concepts">
        {concepts.map(({ id, name, Component }) => (
          <article className="logo-concept-card" key={id}>
            <div className="logo-concept-meta">
              <span>{id}</span>
              <strong>{name}</strong>
            </div>
            <div className="logo-comparison">
              <ScaleSet Component={Component} tone="dark" />
              <ScaleSet Component={Component} tone="light" />
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
