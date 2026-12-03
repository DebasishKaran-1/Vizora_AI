import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, join, extname } from "node:path";
import { handleAnalyzeRoute } from "./server/routes/analyze";
import "./server/config/env";
import Busboy from "busboy";

const PORT = parseInt(process.env.PORT || "3000", 10);
const DIST_DIR = resolve(import.meta.dirname, "dist");

// --- MIME types ---
const MIME_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

// --- Upload session handling (ported from vite.config.ts) ---
type UploadKind = "image" | "pdf" | "spreadsheet" | "text" | "other";
type UploadRequestKind = "image" | "pdf" | "spreadsheet" | "other";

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
  type: UploadRequestKind;
  attachments: StoredAttachment[];
  error?: string;
  createdAt: number;
}

const uploadSessions = new Map<string, UploadSession>();
const maxUploadSizeBytes = 10 * 1024 * 1024;
const maxUploadCount = 5;

interface UploadTypeConfig {
  title: string;
  description: string;
  dropLabel: string;
  accept: string;
  extensions: string[];
  validationMessage: string;
}

const uploadTypes: Record<UploadRequestKind, UploadTypeConfig> = {
  image: { title: "Add image", description: "Choose an image to use as visual reference.", dropLabel: "Drop an image here", accept: "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp", extensions: ["PNG", "JPG", "JPEG", "WEBP"], validationMessage: "Please choose a PNG, JPG, JPEG, or WEBP image." },
  pdf: { title: "Add PDF", description: "Choose a PDF to use as reference.", dropLabel: "Drop a PDF here", accept: "application/pdf,.pdf", extensions: ["PDF"], validationMessage: "Please choose a PDF file." },
  spreadsheet: { title: "Add spreadsheet", description: "Choose a spreadsheet to add as data context.", dropLabel: "Drop a spreadsheet here", accept: ".csv,.xlsx,.xls", extensions: ["CSV", "XLSX", "XLS"], validationMessage: "Please choose a CSV, XLSX, or XLS spreadsheet." },
  other: { title: "Add file", description: "Choose a supported reference file.", dropLabel: "Drop a file here", accept: ".txt,.json", extensions: ["TXT", "JSON"], validationMessage: "Please choose a TXT or JSON file." },
};
const allowedExtensions = new Set(Object.values(uploadTypes).flatMap((t) => t.extensions.map((e) => e.toLowerCase())));

function getUploadType(type: string | null): UploadRequestKind {
  return type === "image" || type === "pdf" || type === "spreadsheet" || type === "other" ? type : "other";
}

function sanitizeFileName(fileName: string): string {
  return fileName.replace(/[^\w.\- ]+/g, "").replace(/\s+/g, " ").trim() || "attachment";
}

function getExtension(fileName: string): string {
  return fileName.split(".").pop()?.toLowerCase() ?? "";
}

function getUploadKind(fileName: string, mimeType: string): UploadKind {
  const ext = getExtension(fileName);
  if (mimeType.startsWith("image/") || ["png", "jpg", "jpeg", "webp"].includes(ext)) return "image";
  if (mimeType === "application/pdf" || ext === "pdf") return "pdf";
  if (["csv", "xlsx", "xls"].includes(ext)) return "spreadsheet";
  if (["txt", "json"].includes(ext)) return "text";
  return "other";
}

function getAcceptedExtensions(type: string): string[] {
  return uploadTypes[getUploadType(type)].extensions.map((e) => e.toLowerCase());
}

// --- Helpers ---
function sendJson(response: ServerResponse, statusCode: number, body: unknown) {
  if (response.headersSent) return;
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(body));
}

function sendCors(response: ServerResponse) {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type, x-vizora-request-id");
}

function serveStaticFile(filePath: string, response: ServerResponse): boolean {
  if (!existsSync(filePath) || !statSync(filePath).isFile()) return false;
  const ext = extname(filePath);
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  const content = readFileSync(filePath);
  response.statusCode = 200;
  response.setHeader("Content-Type", mime);
  response.setHeader("Cache-Control", "public, max-age=86400");
  response.end(content);
  return true;
}

function handleUpload(request: IncomingMessage, response: ServerResponse, sessionId: string, type: string) {
  const requestType = getUploadType(type);
  const session: UploadSession = uploadSessions.get(sessionId) ?? { status: "pending", type: requestType, attachments: [], createdAt: Date.now() };
  uploadSessions.set(sessionId, session);
  const acceptedExts = getAcceptedExtensions(session.type);

  let busboy: Busboy.Busboy;
  try {
    busboy = Busboy({ headers: request.headers, limits: { fileSize: maxUploadSizeBytes, files: maxUploadCount } });
  } catch {
    session.status = "failed";
    session.error = "Attachment upload failed.";
    sendJson(response, 400, { status: "failed", error: session.error });
    return;
  }

  const attachments: StoredAttachment[] = [];
  let uploadError: string | null = null;

  busboy.on("file", (_fieldName, file, info) => {
    const name = sanitizeFileName(info.filename);
    const ext = getExtension(name);
    const chunks: Buffer[] = [];
    let size = 0;

    if (!allowedExtensions.has(ext) || !acceptedExts.includes(ext)) {
      uploadError = uploadTypes[session.type].validationMessage;
      file.resume();
      return;
    }

    file.on("data", (chunk: Buffer) => { size += chunk.length; chunks.push(chunk); });
    file.on("limit", () => { uploadError = "File must be smaller than 10 MB."; file.resume(); });
    file.on("end", () => {
      if (!uploadError) {
        attachments.push({ id: `att_${Math.random().toString(36).slice(2, 10)}`, name, size, mimeType: info.mimeType, kind: getUploadKind(name, info.mimeType), buffer: Buffer.concat(chunks) });
      }
    });
  });

  busboy.on("finish", () => {
    if (uploadError) {
      session.status = "failed";
      session.error = uploadError;
      sendJson(response, 400, { status: "failed", error: uploadError });
      return;
    }
    session.attachments.push(...attachments);
    session.status = "complete";
    sendJson(response, 200, { status: "complete", attachments: attachments.map(({ buffer: _, ...a }) => ({ ...a, previewUrl: a.kind === "image" ? `/api/upload/${sessionId}/file/${a.id}` : undefined })) });
  });

  busboy.on("error", () => {
    session.status = "failed";
    session.error = "Upload failed.";
    sendJson(response, 500, { status: "failed", error: session.error });
  });

  request.pipe(busboy);
}

// --- Upload page (server-rendered) ---
function sendUploadPage(response: ServerResponse, requestUrl: URL) {
  const session = requestUrl.searchParams.get("session") ?? "";
  const type = getUploadType(requestUrl.searchParams.get("type"));
  const config = uploadTypes[type];
  const extensionText = config.extensions.join(" · ");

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
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: radial-gradient(circle at 50% -20%, rgba(0,118,255,.16), transparent 30rem), #0d0d0f; color: #f5f5f7; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      main { width: min(440px, calc(100vw - 32px)); min-height: 342px; border: 1px solid rgba(255,255,255,.1); border-radius: 18px; padding: 22px; background: #151518; box-shadow: 0 24px 80px rgba(0,0,0,.34); }
      .upload-brand { display: inline-flex; align-items: center; gap: 10px; }
      .upload-brand img { width: 22px; height: 22px; display: block; }
      h1 { margin: 0; font-size: 14px; letter-spacing: .08em; text-transform: uppercase; color: #a1a1aa; }
      h2 { margin: 22px 0 8px; font-size: 24px; }
      p { margin: 0; color: #a1a1aa; line-height: 1.5; }
      .state { animation: enter .22s ease-out both; }
      .drop { display: grid; gap: 12px; margin-top: 20px; border: 1px solid rgba(255,255,255,.1); border-radius: 16px; padding: 24px; background: #1b1b1f; text-align: center; }
      .drop.dragging { border-color: rgba(0,118,255,.72); }
      input { width: 100%; color: #a1a1aa; }
      .button { display: inline-flex; justify-content: center; border: 0; border-radius: 999px; padding: 10px 14px; background: #0076ff; color: #fff; font-weight: 700; cursor: pointer; }
      .hint { font-size: 12px; color: #71717a; }
      .center-state { display: grid; min-height: 260px; place-items: center; text-align: center; }
      .center-copy { display: grid; justify-items: center; gap: 10px; }
      .file-name { max-width: 100%; overflow: hidden; color: #d4d4d8; font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
      .status-icon { display: grid; width: 42px; height: 42px; place-items: center; border: 1px solid rgba(255,255,255,.1); border-radius: 50%; color: #8fc1ff; background: rgba(0,118,255,.08); }
      .status-icon svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; }
      .spinner { width: 22px; height: 22px; border: 2px solid rgba(255,255,255,.14); border-top-color: #8fc1ff; border-radius: 50%; animation: spin .75s linear infinite; }
      .manual-close { display: none; gap: 10px; justify-items: center; }
      .manual-close.visible { display: grid; }
      .secondary-button { border: 1px solid rgba(255,255,255,.1); border-radius: 999px; padding: 9px 13px; color: #f5f5f7; background: rgba(255,255,255,.05); cursor: pointer; font-weight: 650; }
      .error-copy h2 { color: #f5f5f7; }
      .error-copy p { color: #fca5a5; }
      @keyframes enter { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .state, .spinner { animation: none; } }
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
      const uploadType = ${JSON.stringify(config)};
      const extensionText = ${JSON.stringify(extensionText)};
      const view = document.getElementById("view");
      let lastFiles = null;
      function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"})[c])}
      function renderIdle(){view.className="state";view.innerHTML='<h2>'+escapeHtml(uploadType.title)+'</h2><p>'+escapeHtml(uploadType.description)+'</p><form class="drop" id="upload-form"><p>'+escapeHtml(uploadType.dropLabel)+'</p><p class="hint">or</p><label class="button">Choose file<input id="file-input" name="file" type="file" accept="'+uploadType.accept+'" multiple hidden /></label><p class="hint">'+escapeHtml(extensionText)+'</p></form>';const f=document.getElementById("upload-form"),i=document.getElementById("file-input");i.addEventListener("change",()=>{upload(i.files);i.value=""});f.addEventListener("dragover",e=>{e.preventDefault();f.classList.add("dragging")});f.addEventListener("dragleave",()=>f.classList.remove("dragging"));f.addEventListener("drop",e=>{e.preventDefault();f.classList.remove("dragging");upload(e.dataTransfer.files)})}
      function renderUploading(n){view.className="state center-state";view.innerHTML='<div class="center-copy"><div class="spinner"></div><h2>Adding to Vizora</h2><p class="file-name">'+escapeHtml(n)+'</p></div>'}
      function renderSuccess(names){view.className="state center-state";view.innerHTML='<div class="center-copy"><div class="status-icon"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"/></svg></div><h2>Added to Vizora</h2><p class="file-name">'+escapeHtml(names.join(", "))+'</p><p id="returning">Returning to Excel...</p><div class="manual-close" id="manual-close"><p>You can close this window and return to Excel.</p><button class="secondary-button" type="button" id="close-button">Close window</button></div></div>';document.getElementById("close-button").addEventListener("click",()=>window.close());setTimeout(()=>{window.close();setTimeout(()=>{if(!window.closed){document.getElementById("returning").textContent="";document.getElementById("manual-close").classList.add("visible")}},300)},700)}
      function renderError(m){view.className="state center-state";view.innerHTML='<div class="center-copy error-copy"><h2>Couldn\\u2019t add file</h2><p>'+escapeHtml(m||"Please try again.")+'</p><button class="secondary-button" type="button" id="try-again">Try again</button></div>';document.getElementById("try-again").addEventListener("click",()=>{if(lastFiles&&lastFiles.length>0){upload(lastFiles);return}renderIdle()})}
      async function upload(files){if(!session){renderError("Missing upload session.");return}if(!files||files.length===0)return;lastFiles=files;const ae=uploadType.extensions.map(e=>e.toLowerCase()),inv=Array.from(files).filter(f=>{const e=f.name.split(".").pop()?.toLowerCase()||"";return!ae.includes(e)});if(inv.length>0){renderError(uploadType.validationMessage);return}renderUploading(Array.from(files).map(f=>f.name).join(", "));const d=new FormData();Array.from(files).forEach(f=>d.append("files",f));try{const r=await fetch("/api/upload/"+encodeURIComponent(session)+"?type="+encodeURIComponent(type),{method:"POST",body:d}),j=await r.json();if(!r.ok){renderError(j.error||"Please try again.");return}renderSuccess(j.attachments.map(a=>a.name))}catch{renderError("Please try again.")}}
      renderIdle();
    </script>
  </body>
</html>`);
}

// --- Main request handler ---
const server = createServer((request, response) => {
  sendCors(response);

  if (request.method === "OPTIONS") {
    response.statusCode = 204;
    response.end();
    return;
  }

  const url = new URL(request.url ?? "/", `http://localhost:${PORT}`);
  const pathname = url.pathname;

  try {
    // API routes
    if (pathname === "/api/health") {
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.method === "POST" && pathname === "/api/analyze") {
      void handleAnalyzeRoute(request, response);
      return;
    }

    if (pathname === "/upload" && request.method === "GET") {
      sendUploadPage(response, url);
      return;
    }

    const sessionMatch = pathname.match(/^\/api\/upload\/([^/]+)$/);
    if (sessionMatch && request.method === "GET") {
      const session = uploadSessions.get(sessionMatch[1]);
      sendJson(response, 200, {
        status: session?.status ?? "pending",
        error: session?.error,
        attachments: session?.attachments.map(({ buffer: _, ...a }) => ({ ...a, previewUrl: a.kind === "image" ? `/api/upload/${sessionMatch[1]}/file/${a.id}` : undefined })) ?? [],
      });
      return;
    }

    if (sessionMatch && request.method === "POST") {
      handleUpload(request, response, sessionMatch[1], url.searchParams.get("type") ?? "other");
      return;
    }

    const fileMatch = pathname.match(/^\/api\/upload\/([^/]+)\/file\/([^/]+)$/);
    if (fileMatch && request.method === "GET") {
      const attachment = uploadSessions.get(fileMatch[1])?.attachments.find((a) => a.id === fileMatch[2]);
      if (!attachment) { response.statusCode = 404; response.end("Not found"); return; }
      response.statusCode = 200;
      response.setHeader("Content-Type", attachment.mimeType || "application/octet-stream");
      response.end(attachment.buffer);
      return;
    }

    // Serve manifest download
    if (pathname === "/download/manifest.xml") {
      const manifestPath = resolve(import.meta.dirname, "manifest.xml");
      if (existsSync(manifestPath)) {
        const content = readFileSync(manifestPath);
        response.statusCode = 200;
        response.setHeader("Content-Type", "application/xml");
        response.setHeader("Content-Disposition", 'attachment; filename="vizora-manifest.xml"');
        response.end(content);
        return;
      }
    }

    // Landing page for browser visitors at root
    if (pathname === "/") {
      const landingPath = resolve(import.meta.dirname, "landing.html");
      if (existsSync(landingPath)) {
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/html");
        response.end(readFileSync(landingPath));
        return;
      }
    }

    // Serve static files from dist/
    const staticPath = join(DIST_DIR, pathname);
    if (serveStaticFile(staticPath, response)) return;

    // Try public/ for brand assets
    const publicPath = join(resolve(import.meta.dirname, "public"), pathname);
    if (serveStaticFile(publicPath, response)) return;

    // SPA fallback: serve taskpane.html for unmatched routes
    const taskpanePath = join(DIST_DIR, "src/taskpane/taskpane.html");
    if (existsSync(taskpanePath)) {
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/html");
      response.end(readFileSync(taskpanePath));
      return;
    }

    response.statusCode = 404;
    response.end("Not found");
  } catch (error) {
    console.error("[Vizora production server] error", error);
    if (!response.headersSent) {
      sendJson(response, 500, { error: "Internal server error" });
    }
  }
});

// Clean up stale upload sessions every 10 minutes
setInterval(() => {
  const now = Date.now();
  for (const [id, session] of uploadSessions) {
    if (now - session.createdAt > 30 * 60 * 1000) uploadSessions.delete(id);
  }
}, 10 * 60 * 1000);

server.listen(PORT, () => {
  console.log(`[Vizora] Production server running on port ${PORT}`);
});
