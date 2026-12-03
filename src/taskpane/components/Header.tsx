import { VizoraMark } from "./brand/VizoraMark";

export function Header() {
  return (
    <header className="app-header">
      <div className="brand-mark">
        <VizoraMark className="brand-icon" />
      </div>
      <div>
        <h1>Vizora</h1>
        <p>AI data analyst</p>
      </div>
    </header>
  );
}
