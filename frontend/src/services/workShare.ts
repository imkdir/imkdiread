import { personalAPI } from "./personalCatalogue";

export type WorkShareSnapshot = {
  title: string; authors: string[]; translators: string[]; editors: string[]; tags: string[];
  introduction?: string | null; read: boolean; liked: boolean; shelved: boolean; rating: number;
  progress?: { page: number; count: number };
};

// Render the same bibliographic and activity state displayed in Work Info,
// not the scroll viewport (which might hide most of the introduction).
export async function createWorkShare(id: string, snapshot: WorkShareSnapshot, cover?: HTMLImageElement | null) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn’t create a Work preview.");
  const width = 720, margin = 40, content = width - margin * 2, artworkHeight = Math.round(width / .7);
  const rows: { text: string; size: number; color: string; weight: string; step: number }[] = [];
  function paragraph(value: string, size: number, color: string, weight = "400") {
    ctx!.font = `${weight} ${size}px system-ui, sans-serif`;
    for (const line of value.split(/\r?\n/)) {
      let row = "";
      const flush = () => { rows.push({ text: row, size, color, weight, step: size * 1.45 }); row = ""; };
      for (const word of line.split(/\s+/)) {
        if (row && ctx!.measureText(`${row} ${word}`).width > content) flush();
        if (ctx!.measureText(word).width > content) {
          if (row) flush();
          for (const char of Array.from(word)) { if (row && ctx!.measureText(row + char).width > content) flush(); row += char; }
        } else row += (row ? " " : "") + word;
      }
      flush();
    }
  }
  paragraph(snapshot.title, 38, "#f1f1f3", "600");
  if (snapshot.authors.length) paragraph(snapshot.authors.join(", "), 29, "#c7c7cc", "500");
  if (snapshot.tags.length) paragraph(snapshot.tags.join(", "), 23, "#b0b0b7");
  if (snapshot.translators.length) paragraph(`Translators · ${snapshot.translators.join(", ")}`, 23, "#b0b0b7");
  if (snapshot.editors.length) paragraph(`Editors · ${snapshot.editors.join(", ")}`, 23, "#b0b0b7");
  if (snapshot.introduction) { paragraph("", 16, "#b0b0b7"); paragraph(snapshot.introduction, 26, "#c7c7cc"); }
  const height = Math.ceil(artworkHeight + margin * 2 + rows.reduce((n, row) => n + row.step, 0));
  if (height > 8192) throw new Error("This Work Info is too long to share as one image.");
  canvas.width = width; canvas.height = height;
  ctx.fillStyle = "#1d1d1f"; ctx.fillRect(0, 0, width, height);
  if (cover) {
    if (!cover.complete || !cover.naturalWidth) await cover.decode();
    if (!cover.naturalWidth || !cover.naturalHeight) throw new Error("Couldn’t load the Work cover for sharing.");
    // Cross-origin artwork must be explicitly CORS-readable. Never upload a
    // fallback snapshot that silently omits an existing cover.
    let image = cover;
    if (!cover.src.startsWith("blob:") && new URL(cover.src, location.href).origin !== location.origin) {
      image = new Image(); image.crossOrigin = "anonymous"; image.src = cover.src; await image.decode();
    }
    const scale = Math.max(width / image.naturalWidth, artworkHeight / image.naturalHeight);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, width, artworkHeight); ctx.clip();
    ctx.drawImage(image, (width - image.naturalWidth * scale) / 2, 0, image.naturalWidth * scale, image.naturalHeight * scale); ctx.restore();
  } else {
    ctx.fillStyle = "#303033"; ctx.fillRect(0, 0, width, artworkHeight);
    ctx.font = "600 36px system-ui"; ctx.fillStyle = "#bfc7fa"; ctx.textAlign = "center"; ctx.fillText("Work Info", width / 2, artworkHeight / 2); ctx.textAlign = "left";
  }
  const gradient = ctx.createLinearGradient(0, artworkHeight - 290, 0, artworkHeight);
  gradient.addColorStop(0, "rgba(29,29,31,0)"); gradient.addColorStop(.55, "rgba(29,29,31,.86)"); gradient.addColorStop(1, "#1d1d1f");
  ctx.fillStyle = gradient; ctx.fillRect(0, artworkHeight - 290, width, 290);
  const actions = [{ label: snapshot.read ? "Finished" : "Finish", symbol: "✓", active: snapshot.read, color: "#86be96" }, { label: snapshot.liked ? "Liked" : "Like", symbol: "♥", active: snapshot.liked, color: "#df858d" }, { label: snapshot.shelved ? "Shelved" : "Shelve", symbol: "◷", active: snapshot.shelved, color: "#d4ae70" }];
  ctx.textAlign = "center";
  actions.forEach((action, i) => { const x = margin + content * (i + .5) / 3; ctx.fillStyle = action.active ? action.color : "#c7c7cc"; ctx.font = "42px system-ui"; ctx.fillText(action.symbol, x, artworkHeight - 142); ctx.font = "24px system-ui"; ctx.fillText(action.label, x, artworkHeight - 108); });
  ctx.font = "36px system-ui"; ctx.fillStyle = "#e3bf78";
  for (let i = 0; i < 5; i++) { const x = width / 2 + (i - 2) * 45; const fill = Math.max(0, Math.min(1, snapshot.rating / 2 - i)); ctx.fillStyle = "#b0b0b7"; ctx.fillText("☆", x, artworkHeight - 63); if (fill) { ctx.save(); ctx.beginPath(); ctx.rect(x - 20, artworkHeight - 105, 40 * fill, 50); ctx.clip(); ctx.fillStyle = "#e3bf78"; ctx.fillText("★", x, artworkHeight - 63); ctx.restore(); } }
  if (snapshot.progress?.count && snapshot.progress.page > 0) {
    const { page, count } = snapshot.progress;
    ctx.fillStyle = "#55555a"; ctx.fillRect(margin, artworkHeight - 46, content, 8);
    ctx.fillStyle = "#70bee9"; ctx.fillRect(margin, artworkHeight - 46, content * Math.min(1, page / count), 8);
    ctx.font = "22px system-ui"; ctx.fillStyle = "#e4e4e7"; ctx.fillText(`${page} / ${count}`, width / 2, artworkHeight - 12);
  }
  ctx.textAlign = "left";
  let y = artworkHeight + margin;
  for (const row of rows) { ctx.font = `${row.weight} ${row.size}px system-ui, sans-serif`; ctx.fillStyle = row.color; ctx.textBaseline = "top"; ctx.fillText(row.text, margin, y); y += row.step; }
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("Couldn’t encode the Work preview.")), "image/png"));
  const form = new FormData(); form.append("image", blob, "work.png");
  return personalAPI<{ url: string }>(`/api/work-share/${encodeURIComponent(id)}`, { method: "POST", body: form, timeoutMs: 30_000 });
}
