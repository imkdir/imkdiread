import { personalAPI } from "./personalCatalogue";
import { capturePanelContent } from "../ui/panel/capturePanelContent";

/** Share the actual rendered panel, never a separately typeset facsimile. */
export async function createWorkShare(id: string, body: HTMLElement) {
  const blob = await capturePanelContent(body);
  const form = new FormData(); form.append("image", blob, "work.png");
  return personalAPI<{ url: string }>(`/api/work-share/${encodeURIComponent(id)}`, { method: "POST", body: form, timeoutMs: 30_000 });
}
