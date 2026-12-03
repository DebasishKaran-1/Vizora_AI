interface AgentStatusProps {
  steps: string[];
  isVisible: boolean;
}

export function AgentStatus({ steps, isVisible }: AgentStatusProps) {
  if (!isVisible || steps.length === 0) {
    return null;
  }

  return (
    <div className="agent-status" aria-live="polite">
      {steps.map((step) => (
        <div className="agent-status-step" key={step}>
          <span className="status-dot" />
          <span>{step}</span>
        </div>
      ))}
    </div>
  );
}

