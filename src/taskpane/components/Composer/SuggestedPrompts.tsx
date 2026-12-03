const suggestions = ["Analyze this data", "Find key insights", "Compare regions", "Find anomalies"];

interface SuggestedPromptsProps {
  onSelectPrompt: (prompt: string) => void;
}

export function SuggestedPrompts({ onSelectPrompt }: SuggestedPromptsProps) {
  return (
    <section className="suggestions" aria-labelledby="suggestions-title">
      <h2 id="suggestions-title">Try asking</h2>
      <div className="suggestion-list">
        {suggestions.map((suggestion) => (
          <button className="suggestion-chip" type="button" key={suggestion} onClick={() => onSelectPrompt(suggestion)}>
            {suggestion}
          </button>
        ))}
      </div>
    </section>
  );
}
