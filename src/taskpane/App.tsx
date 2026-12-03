import { useEffect, useRef, useState } from "react";
import { Conversation } from "./components/Chat/Conversation";
import type { ConversationMessage } from "./components/Chat/Message";
import { PromptComposer } from "./components/Composer/PromptComposer";
import { DataContext } from "./components/Context/DataContext";
import { Header } from "./components/Header";
import { buildAutoChartsFromDataset, buildChartsFromResult, executeSpreadsheetAction, getSelectedRangeData, looksLikeUnsplitColumn, repairDelimitedColumn } from "./services/excelService";
import { findColumnMention, inferSpreadsheetAction } from "./utils/spreadsheetActionHeuristics";
import { requestAnalysis } from "./services/analystClient";
import type { AnalysisState, AnalystConversationMessage, SelectedDataset } from "../shared/analysis/analysisPlan";
import type { PlannerDataContext } from "../shared/analysis/dataContext";
import type { VizoraAttachment } from "./types/attachment";
import { createAttachment, isSupportedAttachment, maxAttachmentCount, maxAttachmentSizeBytes } from "./utils/attachments";
import { createPlannerDataContext } from "./utils/createPlannerDataContext";
import { createRequestId, trace } from "./utils/trace";

type UploadRequestKind = "image" | "pdf" | "spreadsheet" | "other";

interface UploadSessionResponse {
  status: "pending" | "complete" | "failed";
  error?: string;
  attachments: VizoraAttachment[];
}

export function App() {
  const [plannerDataContext, setPlannerDataContext] = useState<PlannerDataContext | null>(null);
  const [selectedDataset, setSelectedDataset] = useState<SelectedDataset | null>(null);
  const [analysisState, setAnalysisState] = useState<AnalysisState | null>(null);
  const [isLoadingSelection, setIsLoadingSelection] = useState(false);
  const [isPlanning, setIsPlanning] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [promptMessage, setPromptMessage] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [agentSteps, setAgentSteps] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<VizoraAttachment[]>([]);
  const [newAttachmentIds, setNewAttachmentIds] = useState<string[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const attachmentsRef = useRef<VizoraAttachment[]>([]);
  const uploadPollersRef = useRef<number[]>([]);

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    return () => {
      attachmentsRef.current.forEach((attachment) => {
        if (attachment.previewUrl) {
          URL.revokeObjectURL(attachment.previewUrl);
        }
      });
      uploadPollersRef.current.forEach((poller) => window.clearInterval(poller));
    };
  }, []);

  async function handleReadSelectedRange() {
    setIsLoadingSelection(true);
    setSelectionError(null);
    setPromptMessage(null);

    try {
      const selectedRange = await getSelectedRangeData();
      setPlannerDataContext(createPlannerDataContext(selectedRange));
      setSelectedDataset(selectedRange);
      setAnalysisState(null);
    } catch (error) {
      setSelectionError(error instanceof Error ? error.message : "Unable to read the selected range.");
    } finally {
      setIsLoadingSelection(false);
    }
  }

  async function handleSubmitPrompt() {
    const trimmedPrompt = prompt.trim();

    if (isPlanning) {
      return;
    }

    if (!plannerDataContext) {
      setPromptMessage("Add Excel context first.");
      return;
    }

    if (!trimmedPrompt) {
      setPromptMessage("Enter a prompt for Vizora.");
      return;
    }

    const requestId = createRequestId();
    const submittedAt = Date.now();

    setIsPlanning(true);
    setAttachmentError(null);
    setPromptMessage(null);
    setPrompt("");
    setAgentSteps(["Reading context"]);

    const userMessage: ConversationMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: trimmedPrompt
    };

    setMessages((currentMessages) => [...currentMessages, userMessage]);
    trace(requestId, "submit-start", { promptLength: trimmedPrompt.length, rows: selectedDataset?.rowCount, columns: selectedDataset?.columnCount });

    try {
      if (!selectedDataset) {
        throw new Error("Add Excel context first.");
      }

      const wantsDataRepair = /\b(fix|split|separate|repair|clean)\b.*\b(data|column|row|cell)s?\b/i.test(trimmedPrompt);

      if (wantsDataRepair && looksLikeUnsplitColumn(selectedDataset)) {
        setAgentSteps(["Splitting data into columns"]);
        const repaired = await repairDelimitedColumn(selectedDataset);
        const refreshedRange = await getSelectedRangeData();
        setPlannerDataContext(createPlannerDataContext(refreshedRange));
        setSelectedDataset(refreshedRange);
        setAnalysisState(null);

        trace(requestId, "submit-success", { elapsedMs: Date.now() - submittedAt, repaired: true });
        setAgentSteps(["Splitting data into columns", "Ready"]);
        setMessages((currentMessages) => [
          ...currentMessages,
          {
            id: crypto.randomUUID(),
            role: "vizora",
            content: `Done — I split that into ${repaired.columnCount} columns across ${repaired.rowCount} rows (each record is now one row). You can ask me to analyze it now.`
          }
        ]);
        window.setTimeout(() => {
          setAgentSteps([]);
        }, 1200);
        return;
      }

      const spreadsheetAction = plannerDataContext
        ? inferSpreadsheetAction(trimmedPrompt, selectedDataset, plannerDataContext.dataProfile)
        : null;

      if (spreadsheetAction) {
        setAgentSteps(["Applying to the sheet"]);

        try {
          const summary = await executeSpreadsheetAction(spreadsheetAction);
          const refreshedRange = await getSelectedRangeData();
          setPlannerDataContext(createPlannerDataContext(refreshedRange));
          setSelectedDataset(refreshedRange);

          trace(requestId, "submit-success", { elapsedMs: Date.now() - submittedAt, action: spreadsheetAction.type });
          setAgentSteps(["Applying to the sheet", "Ready"]);
          setMessages((currentMessages) => [
            ...currentMessages,
            { id: crypto.randomUUID(), role: "vizora", content: `Done — ${summary}` }
          ]);
        } catch (actionError) {
          trace(requestId, "submit-failed", { elapsedMs: Date.now() - submittedAt, errorMessage: actionError instanceof Error ? actionError.message : String(actionError) });
          setAgentSteps([]);
          setMessages((currentMessages) => [
            ...currentMessages,
            {
              id: crypto.randomUUID(),
              role: "vizora",
              content: actionError instanceof Error ? actionError.message : "I couldn't apply that to the sheet."
            }
          ]);
        }

        window.setTimeout(() => {
          setAgentSteps([]);
        }, 1200);
        return;
      }

      const wantsChart = /\b(charts?|graphs?|plots?|visuali[sz]e|visuali[sz]ations?)\b/i.test(trimmedPrompt);

      setAgentSteps(["Reading data", "Planning analysis"]);
      const conversationHistory: AnalystConversationMessage[] = messages.slice(-6).map((message) => ({
        role: message.role === "user" ? "user" : "assistant",
        content: message.content
      }));
      setAgentSteps(["Reading data", "Planning analysis", "Calculating metrics", "Preparing insights"]);

      const result = await requestAnalysis({
        requestId,
        prompt: trimmedPrompt,
        dataContext: plannerDataContext,
        dataset: selectedDataset,
        conversationHistory,
        analysisState
      });

      trace(requestId, "submit-success", { elapsedMs: Date.now() - submittedAt, provider: result.debug.provider, fallbackUsed: result.debug.fallbackUsed });
      setAnalysisState(result.analysisState);

      let assistantContent = result.response;

      if (wantsChart) {
        setAgentSteps(["Reading data", "Planning analysis", "Calculating metrics", "Building chart"]);

        // A prompt that names a specific column (e.g. "chart revenue by region") charts exactly
        // that result; a generic one (e.g. "make charts out of this data") builds every meaningful
        // breakdown the dataset itself supports, instead of a single chart tied to whatever the
        // analysis happened to pick.
        const namedColumn = findColumnMention(trimmedPrompt, plannerDataContext.dataProfile.columns.map((column) => column.name));

        try {
          const chartResult = namedColumn
            ? await buildChartsFromResult(result.debug.analysisResult)
            : await buildAutoChartsFromDataset(selectedDataset, plannerDataContext.dataProfile);
          const header = `Done — I added ${chartResult.chartsCreated} chart${chartResult.chartsCreated === 1 ? "" : "s"} on the "${chartResult.sheetName}" sheet.`;
          const footer = `Switch to that sheet to see ${chartResult.chartsCreated === 1 ? "it" : "them"}.`;
          assistantContent = [header, ...chartResult.summaries, footer].join("\n");
        } catch (chartError) {
          assistantContent = chartError instanceof Error ? chartError.message : "I couldn't build a chart from that yet — ask for a comparison or trend first, then ask for a chart.";
        }
      }

      setAgentSteps(["Reading data", "Planning analysis", "Calculating metrics", "Preparing insights", "Ready"]);
      setMessages((currentMessages) => [
        ...currentMessages,
        {
          id: crypto.randomUUID(),
          role: "vizora",
          content: assistantContent
        }
      ]);
      window.setTimeout(() => {
        setAgentSteps([]);
      }, 1200);
    } catch (error) {
      trace(requestId, "submit-failed", { elapsedMs: Date.now() - submittedAt, errorMessage: error instanceof Error ? error.message : String(error) });
      setAgentSteps([]);
      setPromptMessage(error instanceof Error ? error.message : "Vizora could not respond right now.");
    } finally {
      setIsPlanning(false);
    }
  }

  function handleAddFiles(files: FileList | File[]) {
    setAttachmentError(null);
    setPromptMessage(null);

    const incomingFiles = Array.from(files);

    if (incomingFiles.length === 0) {
      return;
    }

    setAttachments((currentAttachments) => {
      const availableSlots = maxAttachmentCount - currentAttachments.length;

      if (availableSlots <= 0 || incomingFiles.length > availableSlots) {
        setAttachmentError("You can attach up to 5 files.");
        return currentAttachments;
      }

      const nextAttachments: VizoraAttachment[] = [];

      for (const file of incomingFiles) {
        if (!isSupportedAttachment(file)) {
          setAttachmentError("Unsupported file type.");
          return currentAttachments;
        }

        if (file.size > maxAttachmentSizeBytes) {
          setAttachmentError("File must be smaller than 10 MB.");
          return currentAttachments;
        }

        nextAttachments.push(createAttachment(file));
      }

      return [...currentAttachments, ...nextAttachments];
    });
  }

  function handleRemoveAttachment(id: string) {
    setAttachmentError(null);
    setNewAttachmentIds((currentIds) => currentIds.filter((attachmentId) => attachmentId !== id));
    setAttachments((currentAttachments) => {
      const attachmentToRemove = currentAttachments.find((attachment) => attachment.id === id);

      if (attachmentToRemove?.previewUrl) {
        URL.revokeObjectURL(attachmentToRemove.previewUrl);
      }

      return currentAttachments.filter((attachment) => attachment.id !== id);
    });
  }

  function addUploadedAttachments(uploadedAttachments: VizoraAttachment[]) {
    setAttachments((currentAttachments) => {
      const existingIds = new Set(currentAttachments.map((attachment) => attachment.id));
      const nextAttachments = uploadedAttachments.filter((attachment) => !existingIds.has(attachment.id));

      if (nextAttachments.length === 0) {
        return currentAttachments;
      }

      const availableSlots = maxAttachmentCount - currentAttachments.length;

      if (availableSlots <= 0 || nextAttachments.length > availableSlots) {
        setAttachmentError("You can attach up to 5 files.");
        return currentAttachments;
      }

      setNewAttachmentIds(nextAttachments.map((attachment) => attachment.id));
      setPromptMessage(`Added ${nextAttachments.map((attachment) => attachment.name).join(", ")}`);
      window.setTimeout(() => {
        setNewAttachmentIds((currentIds) => currentIds.filter((id) => !nextAttachments.some((attachment) => attachment.id === id)));
      }, 1500);
      window.setTimeout(() => {
        setPromptMessage(null);
      }, 1500);

      return [...currentAttachments, ...nextAttachments];
    });
  }

  function stopUploadPoller(poller: number) {
    window.clearInterval(poller);
    uploadPollersRef.current = uploadPollersRef.current.filter((activePoller) => activePoller !== poller);
  }

  function pollUploadSession(sessionId: string, startedAt: number) {
    const poller = window.setInterval(async () => {
      if (Date.now() - startedAt > 5 * 60 * 1000) {
        stopUploadPoller(poller);
        setAttachmentError("Attachment upload timed out.");
        setPromptMessage(null);
        return;
      }

      try {
        const response = await fetch(`/api/upload/${encodeURIComponent(sessionId)}`);
        const result = (await response.json()) as UploadSessionResponse;

        if (result.status === "complete") {
          stopUploadPoller(poller);
          addUploadedAttachments(result.attachments);
          setAttachmentError(null);
        }

        if (result.status === "failed") {
          stopUploadPoller(poller);
          setPromptMessage(null);
          setAttachmentError(result.error ?? "Attachment upload failed.");
        }
      } catch {
        stopUploadPoller(poller);
        setPromptMessage(null);
        setAttachmentError("Attachment upload failed.");
      }
    }, 2000);

    uploadPollersRef.current.push(poller);
  }

  function handleRequestBrowserUpload(kind: UploadRequestKind) {
    const sessionId = crypto.randomUUID();
    const uploadUrl = new URL("/upload", window.location.origin);
    uploadUrl.searchParams.set("session", sessionId);
    uploadUrl.searchParams.set("type", kind);

    window.open(uploadUrl.toString(), "_blank");
    setAttachmentError(null);
    setPromptMessage("Add the file in your browser.");
    pollUploadSession(sessionId, Date.now());
  }

  return (
    <main className="app-shell">
      <Header />
      <div className="pane-scroll">
        <DataContext
          dataProfile={plannerDataContext?.dataProfile ?? null}
          error={selectionError}
          isLoading={isLoadingSelection}
          onReadSelectedRange={handleReadSelectedRange}
          onClearContext={() => {
            setPlannerDataContext(null);
            setSelectedDataset(null);
            setSelectionError(null);
          }}
        />
        <Conversation
          messages={messages}
          agentSteps={agentSteps}
          isAgentActive={agentSteps.length > 0}
        />
      </div>
      <div className="composer-dock">
        <PromptComposer
          attachments={attachments}
          attachmentError={attachmentError}
          isSubmitting={isPlanning}
          message={promptMessage}
          newAttachmentIds={newAttachmentIds}
          prompt={prompt}
          onAddFiles={handleAddFiles}
          onRequestBrowserUpload={handleRequestBrowserUpload}
          onRemoveAttachment={handleRemoveAttachment}
          onPromptChange={(value) => {
            setPrompt(value);
            setPromptMessage(null);
          }}
          onSubmit={handleSubmitPrompt}
        />
      </div>
    </main>
  );
}
