import { useEffect, useRef } from "react";
import { AgentStatus } from "./AgentStatus";
import { Message, type ConversationMessage } from "./Message";

interface ConversationProps {
  messages: ConversationMessage[];
  agentSteps: string[];
  isAgentActive: boolean;
}

export function Conversation({ messages, agentSteps, isAgentActive }: ConversationProps) {
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, agentSteps]);

  return (
    <section className="conversation" aria-label="Conversation">
      {messages.map((message) => (
        <Message message={message} key={message.id} />
      ))}
      <AgentStatus steps={agentSteps} isVisible={isAgentActive} />
      <div ref={endRef} />
    </section>
  );
}
