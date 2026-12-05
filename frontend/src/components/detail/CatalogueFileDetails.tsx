import { AuthorsPicker } from "./AuthorsPicker";
import { ContributorFields, type ContributorRole } from "./ContributorFields";
import type { FileBibliography } from "../../types";
import { PanelAutoGrowTextarea } from "../../ui/panel";
import { useState } from "react";
import { PanelBody, PanelButton, PanelFormField, PanelFormFieldset, PanelHeader, PanelNavButton, PanelSegmentedControl, PanelSurface } from "../../ui/panel";
import { BookCoverGrid } from "./BookCoverGrid";
import { ReaderFilePreviewTile } from "./ReaderFiles";
import type { ReaderPreviewSource } from "../../services/readerFilePreview";
import type { PersonalLibrary } from "../../services/personalLibrary";

export type FileDraft = FileBibliography & { volumeIndex: string; edition: string; firstPage: string; pageCount: string };
export type FileCoverDraft = { image: File; page?: number } | null;

const fileTabs = [{ value: "edition", label: "Edition" }, { value: "volume", label: "Volume" }] as const;

export function FileInfoEditor({ filename, draft, active, preview, previewId, filenameHint, library, currentFileCover, error, saving, dirty, readOnly = false, onBack, onSave, onFilenameChange, onChange, onCoverChange }: {
  filename: string;
  draft: FileDraft;
  active: boolean;
  preview?: ReaderPreviewSource;
  previewId?: string;
  filenameHint?: string;
  library?: PersonalLibrary;
  currentFileCover?: { source: string | File; page?: number };
  error?: string;
  saving: boolean;
  dirty: boolean;
  readOnly?: boolean;
  onBack: () => void;
  onSave: () => void;
  onFilenameChange?: (filename: string) => void;
  onChange: (draft: FileDraft) => void;
  onCoverChange: (cover: FileCoverDraft) => void;
}) {
  const [personPicker, setPersonPicker] = useState<ContributorRole>();
  const [tab, setTab] = useState<"edition" | "volume">(draft.volumeIndex ? "volume" : "edition");
  const [pending, setPending] = useState<{ source: ReaderPreviewSource; start: number; page: number }>();
  const [coverError, setCoverError] = useState("");
  const start = Math.max(1, Math.trunc(Number(draft.firstPage)) || 1);
  const pageCount = Number(draft.pageCount);
  const coverPages = Number.isSafeInteger(pageCount) && pageCount > 0 ? Math.min(pageCount, 20) : 20;
  const coverPage = currentFileCover?.page;
  const selectedPdfPage = preview && coverPage !== undefined && coverPage >= start && coverPage < start + coverPages ? coverPage : undefined;
  const pendingPage = pending && pending.source === preview && pending.start === start && pending.page < start + coverPages ? pending.page : undefined;
  const selected = pendingPage !== undefined || selectedPdfPage !== undefined ? undefined : currentFileCover
    ? { id: "file-cover", label: "File cover", source: currentFileCover.source } : undefined;
  const chooseCover = (cover: FileCoverDraft) => {
    setPending(undefined);
    setCoverError("");
    onCoverChange(cover);
  };
  const clearCover = () => {
    if (pendingPage !== undefined) { setPending(undefined); return; }
    chooseCover(null);
  };
  const updateDraft = (next: FileDraft) => {
    if (next.firstPage !== draft.firstPage || next.pageCount !== draft.pageCount) setPending(undefined);
    onChange(next);
  };
  return (<>
    <PanelSurface style={personPicker ? { display: "none" } : undefined} as="form" className="personal-book-info" onSubmit={event => { event.preventDefault(); if (!saving && !readOnly && dirty && pendingPage === undefined) onSave(); }}>
      <PanelHeader title="File Info" leading={<PanelNavButton direction="back" aria-label="Back to Work Info" disabled={saving} onClick={onBack} />}
        trailing={!readOnly && <PanelButton type="submit" variant="icon" bordered icon="check" iconSize={20} aria-label="Save File Info" title="Save" disabled={saving || !dirty || pendingPage !== undefined} />} />
      <PanelBody gap="md" className="plato-form-body">
        {error && <p role="alert">{error}</p>}
        {saving && <output aria-live="polite">Saving…</output>}
        <PanelFormField label="Filename">
          <input type="text" value={filename} disabled={saving || readOnly || !onFilenameChange} onChange={event => onFilenameChange?.(event.currentTarget.value)} />
          {filenameHint && <small>{filenameHint}</small>}
        </PanelFormField>
        <PanelFormFieldset disabled={saving || readOnly}>
          <div className="book-info-page-fields">
            <PanelFormField label="Page one">
              <input type="number" min={1} step={1} value={draft.firstPage} onChange={event => updateDraft({ ...draft, firstPage: event.currentTarget.value })} />
            </PanelFormField>
            <PanelFormField label="Page count">
              <input type="number" min={0} step={1} value={draft.pageCount} onChange={event => updateDraft({ ...draft, pageCount: event.currentTarget.value })} />
            </PanelFormField>
          </div>
        </PanelFormFieldset>
        <div className="plato-form-field">
          <PanelSegmentedControl className="catalogue-file-info__tabs" aria-label="File metadata" options={fileTabs} value={tab} onChange={setTab} />
          {tab === "edition" ? (
            <input key="edition" aria-label="Edition" maxLength={240} disabled={saving || readOnly} value={draft.edition} onChange={event => onChange({ ...draft, edition: event.currentTarget.value })} />
          ) : (
            <input key="volume" aria-label="Volume" type="number" min={1} step={1} placeholder="No volume" disabled={saving || readOnly} value={draft.volumeIndex}
              onChange={event => { if (!event.currentTarget.validity.badInput) onChange({ ...draft, volumeIndex: event.currentTarget.value }); }} />
          )}
        </div>
        <PanelFormFieldset disabled={saving || readOnly}>
          <PanelFormField label="Title"><input value={draft.title ?? ""} placeholder="Work title" onChange={event => onChange({ ...draft, title: event.currentTarget.value })} /></PanelFormField>
          <ContributorFields value={draft} onPick={setPersonPicker} disabled={saving || readOnly} onChange={(role, names) => onChange({ ...draft, [role]: names })} />
          <PanelFormField label="Introduction"><PanelAutoGrowTextarea value={draft.introduction ?? ""} onChange={event => onChange({ ...draft, introduction: event.currentTarget.value })} /></PanelFormField>
        </PanelFormFieldset>
        <PanelFormField as="section" label="Cover" aria-label="Cover">
          {coverError && <p role="alert">{coverError}</p>}
          <BookCoverGrid candidates={[]} selected={selected} disabled={saving || readOnly} onClearCover={clearCover}
            primaryTiles={preview && <ReaderFilePreviewTile file={{ id: previewId ?? filename, name: filename, preview }} library={library} active={active}
              selected={pendingPage !== undefined || selectedPdfPage !== undefined} selectedPage={pendingPage ?? selectedPdfPage} pendingPage={pendingPage} startPage={start} pageLimit={coverPages} showName={false} disabled={saving || readOnly}
              onPageCount={total => {
                if (saving || readOnly || !Number.isSafeInteger(total) || total < start) return;
                // Page count is a length from Page one, not a physical end index.
                // Preserve an explicitly entered count unless it exceeds the PDF.
                if (draft.pageCount.trim() !== "" && (pageCount === 0 || pageCount > total)) {
                  onChange({ ...draft, pageCount: String(total - start + 1) });
                }
              }}
              onSeekPage={page => { if (!preview) return; setCoverError(""); setPending({ source: preview, start, page }); }}
              onSeekError={page => { setPending(undefined); setCoverError(`Couldn’t prepare PDF page ${page} as cover. Try another preview page.`); }}
              onSelectPage={(page, image) => chooseCover({ image, page })} onClearCover={clearCover} />}
            onUpload={image => chooseCover({ image })} />
        </PanelFormField>
      </PanelBody>
    </PanelSurface>
    {personPicker && <AuthorsPicker localOnly role={personPicker} backLabel="Back to File Info" selected={(draft[personPicker] ?? []).map(name => ({name}))} onBack={() => setPersonPicker(undefined)} onToggle={token => { const names = draft[personPicker] ?? []; const exists = names.some(name => name.toLocaleLowerCase() === token.name.toLocaleLowerCase()); onChange({ ...draft, [personPicker]: exists ? names.filter(name => name.toLocaleLowerCase() !== token.name.toLocaleLowerCase()) : [...names, token.name] }); }} />}
  </>);
}
