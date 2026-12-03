import { VizoraMark } from "../brand/VizoraMark";

export interface ConversationMessage {
  id: string;
  role: "user" | "vizora";
  content: string;
}

interface MessageProps {
  message: ConversationMessage;
}

export function Message({ message }: MessageProps) {
  const isUser = message.role === "user";

  return (
    <div className={`message-row ${isUser ? "message-row-user" : "message-row-vizora"}`}>
      {!isUser && (
        <div className="message-avatar vizora-avatar" aria-hidden="true">
          <VizoraMark size={16} />
        </div>
      )}
      <article className={`message-bubble ${isUser ? "message-user" : "message-vizora"}`}>
        <p>{message.content}</p>
      </article>
    </div>
  );
}
