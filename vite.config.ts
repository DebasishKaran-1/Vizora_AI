import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { getHttpsServerOptions } from "office-addin-dev-certs";
import Busboy from "busboy";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleAnalyzeRoute } from "./server/routes/analyze";

type UploadKind = "image" | "pdf" | "spreadsheet" | "text" | "other";
type UploadRequestKind = "image" | "pdf" | "spreadsheet" | "other";

interface UploadTypeConfig {
  title: string;
  description: string;
  dropLabel: string;
  accept: string;
  extensions: string[];
  validationMessage: string;
}

interface StoredAttachment {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  kind: UploadKind;
  buffer: Buffer;
}

interface UploadSession {
  status: "pending" | "complete" | "failed";
  type: "image" | "pdf" | "spreadsheet" | "other";
  attachments: StoredAttachment[];
  error?: string;
  createdAt: number;
}

const uploadSessions = new Map<string, UploadSession>();
const maxUploadSizeBytes = 10 * 1024 * 1024;
const maxUploadCount = 5;
const uploadTypes: Record<UploadRequestKind, UploadTypeConfig> = {
  image: {
    title: "Add image",
    description: "Choose an image to use as visual reference.",
    dropLabel: "Drop an image here",
    accept: "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp",
    extensions: ["PNG", "JPG", "JPEG", "WEBP"],
    validationMessage: "Please choose a PNG, JPG, JPEG, or WEBP image."
  },
  pdf: {
    title: "Add PDF",
    description: "Choose a PDF to use as reference.",
    dropLabel: "Drop a PDF here",
    accept: "application/pdf,.pdf",
    extensions: ["PDF"],
    validationMessage: "Please choose a PDF file."
  },
  spreadsheet: {
    title: "Add spreadsheet",
    description: "Choose a spreadsheet to add as data context.",
    dropLabel: "Drop a spreadsheet here",
    accept: ".csv,.xlsx,.xls",
    extensions: ["CSV", "XLSX", "XLS"],
    validationMessage: "Please choose a CSV, XLSX, or XLS spreadsheet."
  },
  other: {
    title: "Add file",
    description: "Choose a supported reference file.",
    dropLabel: "Drop a file here",
    accept: ".txt,.json",
    extensions: ["TXT", "JSON"],
    validationMessage: "Please choose a TXT or JSON file."
  }
};
const allowedExtensions = new Set(Object.values(uploadTypes).flatMap((uploadType) => uploadType.extensions.map((extension) => extension.toLowerCase())));

function getUploadType(type: string | null): UploadRequestKind {
  return type === "image" || type === "pdf" || type === "spreadsheet" || type === "other" ? type : "other";
}

function sanitizeFileName(fileName: string): string {
  const fallbackName = "attachment";
  const sanitized = fileName.replace(/[^\w.\- ]+/g, "").replace(/\s+/g, " ").trim();
  return sanitized || fallbackName;
}

function getExtension(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() ?? "";
}

function getUploadKind(fileName: string, mimeType: string): UploadKind {
  const extension = getExtension(fileName);

  if (mimeType.startsWith("image/") || ["png", "jpg", "jpeg", "webp"].includes(extension)) {
    return "image";
  }

  if (mimeType === "application/pdf" || extension === "pdf") {
    return "pdf";
  }

  if (["csv", "xlsx", "xls"].includes(extension)) {
    return "spreadsheet";
  }

  if (["txt", "json"].includes(extension)) {
    return "text";
  }

  return "other";
}

function getAcceptedExtensions(type: string): string[] {
  return uploadTypes[getUploadType(type)].extensions.map((extension) => extension.toLowerCase());
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown) {
  if (response.headersSent) {
    return;
  }

  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(body));
}

function sendSafeServerError(response: ServerResponse) {
  if (response.headersSent) {
    response.end();
    return;
  }

  sendJson(response, 500, {
    success: false,
    error: {
      code: "SERVER_ERROR",
      message: "Vizora encountered a local development server error."
    }
  });
}

function sendUploadPage(response: ServerResponse, requestUrl: URL) {
  const session = requestUrl.searchParams.get("session") ?? "";
  const type = getUploadType(requestUrl.searchParams.get("type"));
  const uploadType = uploadTypes[type];
  const extensionText = uploadType.extensions.join(" · ");

  response.statusCode = 200;
  response.setHeader("Content-Type", "text/html");
  response.end(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Vizora — Add Reference</title>
    <link rel="icon" type="image/svg+xml" href="/brand/vizora-favicon.svg" />
    <link rel="alternate icon" href="/brand/favicon.ico" />
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background: radial-gradient(circle at 50% -20%, rgba(0,118,255,.16), transparent 30rem), #0d0d0f;
        color: #f5f5f7;
        font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      main {
        width: min(440px, calc(100vw - 32px));
        min-height: 342px;
        border: 1px solid rgba(255,255,255,.1);
        border-radius: 18px;
        padding: 22px;
        background: #151518;
        box-shadow: 0 24px 80px rgba(0,0,0,.34);
      }
      .upload-brand { display: inline-flex; align-items: center; gap: 10px; }
      .upload-brand img { width: 22px; height: 22px; display: block; }
      h1 { margin: 0; font-size: 14px; letter-spacing: .08em; text-transform: uppercase; color: #a1a1aa; }
      h2 { margin: 22px 0 8px; font-size: 24px; letter-spacing: 0; }
      p { margin: 0; color: #a1a1aa; line-height: 1.5; }
      .state {
        animation: enter .22s ease-out both;
      }
      .drop {
        display: grid;
        gap: 12px;
        margin-top: 20px;
        border: 1px solid rgba(255,255,255,.1);
        border-radius: 16px;
        padding: 24px;
        background: #1b1b1f;
        text-align: center;
      }
      .drop.dragging { border-color: rgba(0,118,255,.72); }
      input { width: 100%; color: #a1a1aa; }
      .button {
        display: inline-flex;
        justify-content: center;
        border: 0;
        border-radius: 999px;
        padding: 10px 14px;
        background: #0076ff;
        color: #fff;
        font-weight: 700;
        cursor: pointer;
      }
      .hint { font-size: 12px; color: #71717a; }
      .center-state {
        display: grid;
        min-height: 260px;
        place-items: center;
        text-align: center;
      }
      .center-copy {
        display: grid;
        justify-items: center;
        gap: 10px;
      }
      .file-name {
        max-width: 100%;
        overflow: hidden;
        color: #d4d4d8;
        font-size: 13px;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .status-icon {
        display: grid;
        width: 42px;
        height: 42px;
        place-items: center;
        border: 1px solid rgba(255,255,255,.1);
        border-radius: 50%;
        color: #8fc1ff;
        background: rgba(0,118,255,.08);
      }
      .status-icon svg {
        width: 20px;
        height: 20px;
        fill: none;
        stroke: currentColor;
        stroke-linecap: round;
        stroke-linejoin: round;
        stroke-width: 2;
      }
      .spinner {
        width: 22px;
        height: 22px;
        border: 2px solid rgba(255,255,255,.14);
        border-top-color: #8fc1ff;
        border-radius: 50%;
        animation: spin .75s linear infinite;
      }
      .manual-close {
        display: none;
        gap: 10px;
        justify-items: center;
      }
      .manual-close.visible { display: grid; }
      .secondary-button {
        border: 1px solid rgba(255,255,255,.1);
        border-radius: 999px;
        padding: 9px 13px;
        color: #f5f5f7;
        background: rgba(255,255,255,.05);
        cursor: pointer;
        font-weight: 650;
      }
      .error-copy h2 { color: #f5f5f7; }
      .error-copy p { color: #fca5a5; }
      @keyframes enter {
        from { opacity: 0; transform: translateY(6px); }
        to { opacity: 1; transform: translateY(0); }
      }
      @keyframes spin {
        to { transform: rotate(360deg); }
      }
      @media (prefers-reduced-motion: reduce) {
        .state, .spinner { animation: none; }
      }
    </style>
  </head>
  <body>
    <main aria-live="polite">
      <div class="upload-brand">
        <img src="/brand/vizora-mark.svg" alt="" aria-hidden="true" />
        <h1>Vizora</h1>
      </div>
      <section id="view" class="state"></section>
    </main>
    <script>
      const session = ${JSON.stringify(session)};
      const type = ${JSON.stringify(type)};
      const uploadType = ${JSON.stringify(uploadType)};
      const extensionText = ${JSON.stringify(extensionText)};
      const view = document.getElementById("view");
      let lastFiles = null;

      function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, (character) => ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#039;"
        })[character]);
      }

      function renderIdle() {
        view.className = "state";
        view.innerHTML = \`
          <h2>\${escapeHtml(uploadType.title)}</h2>
          <p>\${escapeHtml(uploadType.description)}</p>
          <form class="drop" id="upload-form">
            <p>\${escapeHtml(uploadType.dropLabel)}</p>
            <p class="hint">or</p>
            <label class="button">
              Choose file
              <input id="file-input" name="file" type="file" accept="\${uploadType.accept}" multiple hidden />
            </label>
            <p class="hint">\${escapeHtml(extensionText)}</p>
          </form>
        \`;

        const form = document.getElementById("upload-form");
        const input = document.getElementById("file-input");

        input.addEventListener("change", () => {
          upload(input.files);
          input.value = "";
        });

        form.addEventListener("dragover", (event) => {
          event.preventDefault();
          form.classList.add("dragging");
        });

        form.addEventListener("dragleave", () => form.classList.remove("dragging"));
        form.addEventListener("drop", (event) => {
          event.preventDefault();
          form.classList.remove("dragging");
          upload(event.dataTransfer.files);
        });
      }

      function renderUploading(fileName) {
        view.className = "state center-state";
        view.innerHTML = \`
          <div class="center-copy">
            <div class="spinner" aria-hidden="true"></div>
            <h2>Adding to Vizora</h2>
            <p class="file-name">\${escapeHtml(fileName)}</p>
          </div>
        \`;
      }

      function renderSuccess(fileNames) {
        view.className = "state center-state";
        view.innerHTML = \`
          <div class="center-copy">
            <div class="status-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7" /></svg>
            </div>
            <h2>Added to Vizora</h2>
            <p class="file-name">\${escapeHtml(fileNames.join(", "))}</p>
            <p id="returning">Returning to Excel...</p>
            <div class="manual-close" id="manual-close">
              <p>You can close this window and return to Excel.</p>
              <button class="secondary-button" type="button" id="close-button">Close window</button>
            </div>
          </div>
        \`;

        document.getElementById("close-button").addEventListener("click", () => window.close());
        window.setTimeout(() => {
          window.close();
          window.setTimeout(() => {
            if (!window.closed) {
              document.getElementById("returning").textContent = "";
              document.getElementById("manual-close").classList.add("visible");
            }
          }, 300);
        }, 700);
      }

      function renderError(message) {
        view.className = "state center-state";
        view.innerHTML = \`
          <div class="center-copy error-copy">
            <h2>Couldn't add file</h2>
            <p>\${escapeHtml(message || "Please try again.")}</p>
            <button class="secondary-button" type="button" id="try-again">Try again</button>
          </div>
        \`;
        document.getElementById("try-again").addEventListener("click", () => {
          if (lastFiles && lastFiles.length > 0) {
            upload(lastFiles);
            return;
          }
          renderIdle();
        });
      }

      async function upload(files) {
        if (!session) {
          renderError("Missing upload session.");
          return;
        }

        if (!files || files.length === 0) {
          return;
        }

        lastFiles = files;
        const allowedExts = uploadType.extensions.map((ext) => ext.toLowerCase());
        const invalid = Array.from(files).filter((file) => {
          const ext = file.name.split(".").pop()?.toLowerCase() || "";
          return !allowedExts.includes(ext);
        });
        if (invalid.length > 0) {
          renderError(uploadType.validationMessage);
          return;
        }
        renderUploading(Array.from(files).map((file) => file.name).join(", "));

        const data = new FormData();
        Array.from(files).forEach((file) => data.append("files", file));

        try {
          const response = await fetch("/api/upload/" + encodeURIComponent(session) + "?type=" + encodeURIComponent(type), {
            method: "POST",
            body: data
          });

          const result = await response.json();

          if (!response.ok) {
            renderError(result.error || "Please try again.");
            return;
          }

          renderSuccess(result.attachments.map((attachment) => attachment.name));
        } catch {
          renderError("Please try again.");
        }
      }

      renderIdle();
    </script>
  </body>
</html>`);
}

function handleUpload(request: IncomingMessage, response: ServerResponse, sessionId: string, type: string) {
  const requestType = getUploadType(type);
  const session: UploadSession = uploadSessions.get(sessionId) ?? {
    status: "pending",
    type: requestType,
    attachments: [],
    createdAt: Date.now()
  };
  uploadSessions.set(sessionId, session);

  const acceptedExtensions = getAcceptedExtensions(session.type);
  let busboy: Busboy.Busboy;

  try {
    busboy = Busboy({ headers: request.headers, limits: { fileSize: maxUploadSizeBytes, files: maxUploadCount } });
  } catch (error) {
    console.error("[Vizora upload] failed to initialize upload parser", error);
    session.status = "failed";
    session.error = "Attachment upload failed.";
    sendJson(response, 400, { status: "failed", error: session.error });
    return;
  }
  const attachments: StoredAttachment[] = [];
  let uploadError: string | null = null;

  busboy.on("file", (_fieldName, file, info) => {
    const name = sanitizeFileName(info.filename);
    const extension = getExtension(name);
    const chunks: Buffer[] = [];
    let size = 0;

    if (!allowedExtensions.has(extension) || !acceptedExtensions.includes(extension)) {
      uploadError = uploadTypes[session.type].validationMessage;
      file.resume();
      return;
    }

    file.on("data", (chunk: Buffer) => {
      size += chunk.length;
      chunks.push(chunk);
    });

    file.on("limit", () => {
      uploadError = "File must be smaller than 10 MB.";
      file.resume();
    });

    file.on("end", () => {
      if (uploadError) {
        return;
      }

      attachments.push({
        id: crypto.randomUUID(),
        name,
        size,
        mimeType: info.mimeType,
        kind: getUploadKind(name, info.mimeType),
        buffer: Buffer.concat(chunks)
      });
    });
  });

  busboy.on("finish", () => {
    if (uploadError) {
      session.status = "failed";
      session.error = uploadError;
      sendJson(response, 400, { status: "failed", error: uploadError });
      return;
    }

    if (session.attachments.length + attachments.length > maxUploadCount) {
      session.status = "failed";
      session.error = "You can attach up to 5 files.";
      sendJson(response, 400, { status: "failed", error: session.error });
      return;
    }

    session.attachments.push(...attachments);
    session.status = "complete";
    sendJson(response, 200, {
      status: session.status,
      attachments: session.attachments.map(({ buffer: _buffer, ...attachment }) => attachment)
    });
  });

  busboy.on("error", (error) => {
    console.error("[Vizora upload] parser error", error);
    session.status = "failed";
    session.error = "Attachment upload failed.";
    sendJson(response, 400, { status: "failed", error: session.error });
  });

  request.pipe(busboy);
}

function uploadSessionPlugin() {
  return {
    name: "vizora-upload-session",
    configureServer(server: { middlewares: { use: (handler: (request: IncomingMessage, response: ServerResponse, next: () => void) => void) => void } }) {
      server.middlewares.use((request, response, next) => {
        try {
          if (!request.url) {
            next();
            return;
          }

          const requestUrl = new URL(request.url, "https://localhost:3000");

          if ((request.method === "GET" || request.method === "HEAD") && requestUrl.pathname === "/") {
            response.statusCode = 302;
            response.setHeader("Location", "/src/taskpane/taskpane.html");
            response.end();
            return;
          }

          if ((request.method === "GET" || request.method === "HEAD") && requestUrl.pathname === "/api/health") {
            sendJson(response, 200, { ok: true });
            return;
          }

          if (request.method === "POST" && requestUrl.pathname === "/api/analyze") {
            void handleAnalyzeRoute(request, response);
            return;
          }

          if (request.method === "GET" && requestUrl.pathname === "/upload") {
            sendUploadPage(response, requestUrl);
            return;
          }

          const sessionMatch = requestUrl.pathname.match(/^\/api\/upload\/([^/]+)$/);

          if (sessionMatch && request.method === "GET") {
            const session = uploadSessions.get(sessionMatch[1]);
            sendJson(response, 200, {
              status: session?.status ?? "pending",
              error: session?.error,
              attachments:
                session?.attachments.map(({ buffer: _buffer, ...attachment }) => ({
                  ...attachment,
                  previewUrl: attachment.kind === "image" ? `/api/upload/${sessionMatch[1]}/file/${attachment.id}` : undefined
                })) ?? []
            });
            return;
          }

          if (sessionMatch && request.method === "POST") {
            handleUpload(request, response, sessionMatch[1], requestUrl.searchParams.get("type") ?? "other");
            return;
          }

          const fileMatch = requestUrl.pathname.match(/^\/api\/upload\/([^/]+)\/file\/([^/]+)$/);

          if (fileMatch && request.method === "GET") {
            const attachment = uploadSessions.get(fileMatch[1])?.attachments.find((item) => item.id === fileMatch[2]);

            if (!attachment) {
              response.statusCode = 404;
              response.end("Not found");
              return;
            }

            response.statusCode = 200;
            response.setHeader("Content-Type", attachment.mimeType || "application/octet-stream");
            response.end(attachment.buffer);
            return;
          }

          next();
        } catch (error) {
          console.error("[Vizora dev server] middleware error", error);
          sendSafeServerError(response);
        }
      });
    }
  };
}

export default defineConfig(async ({ command }) => {
  const httpsOptions = command === "serve"
    ? await getHttpsServerOptions().catch(() => undefined)
    : undefined;

  return {
    plugins: [react(), uploadSessionPlugin()],
    build: {
      outDir: "dist",
      emptyOutDir: true,
      rollupOptions: {
        input: "src/taskpane/taskpane.html"
      }
    },
    server: {
      https: httpsOptions,
      port: 3000,
      strictPort: true
    }
  };
});
