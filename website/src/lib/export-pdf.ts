/**
 * Client-side PDF export. Uses html2pdf.js (html2canvas + jsPDF) so
 * the export runs in the browser — no server round-trip, no
 * puppeteer, no chromium.
 *
 * We render the editor's HTML into a detached offscreen container
 * that mirrors the on-screen typography (Prose classes), then hand
 * that container to html2pdf. The offscreen node is scoped to A4
 * width so the multi-page paginator produces predictable line
 * breaks.
 */

type ExportPdfArgs = {
  title: string;
  html: string;
  fileName: string;
};

export async function exportEditorToPdf({
  title,
  html,
  fileName,
}: ExportPdfArgs): Promise<void> {
  if (typeof window === "undefined") {
    throw new Error("PDF export can only run in the browser.");
  }
  // Dynamic import so the ~600 kB dependency stays out of the
  // initial JS bundle for anyone who doesn't ever export.
  const mod = await import("html2pdf.js");
  const html2pdf =
    (mod as { default?: unknown }).default ?? (mod as unknown);

  const container = document.createElement("div");
  container.style.width = "794px"; // A4 @ 96dpi
  container.style.padding = "48px";
  container.style.color = "#111";
  container.style.background = "#fff";
  container.style.fontFamily =
    "system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif";
  container.style.fontSize = "14px";
  container.style.lineHeight = "1.6";
  container.className = "prose prose-neutral max-w-none";
  container.innerHTML = `
    <h1 style="margin:0 0 24px;font-size:28px;font-weight:600;">${escapeHtml(title)}</h1>
    <div>${html}</div>
  `;
  // Off-screen but rendered so html2canvas can rasterize it.
  container.style.position = "fixed";
  container.style.left = "-10000px";
  container.style.top = "0";
  document.body.appendChild(container);

  try {
    await (
      html2pdf as (opts?: unknown) => {
        set(opts: unknown): {
          from(el: HTMLElement): { save(): Promise<void> };
        };
      }
    )()
      .set({
        margin: [10, 10, 10, 10],
        filename: fileName,
        html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff" },
        jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
        pagebreak: { mode: ["css", "legacy"] },
      })
      .from(container)
      .save();
  } finally {
    container.remove();
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
