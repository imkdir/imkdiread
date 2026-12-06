import { AuthorsPicker } from "./AuthorsPicker";
import { ContributorFields, type ContributorRole } from "./ContributorFields";
import type { FileBibliography } from "../../types";
import { BibliographyEditorFields } from "./BibliographyEditorFields";
import { useState } from "react";
import { PanelBody, PanelButton, PanelFormField, PanelFormFieldset, PanelHeader, PanelNavButton, PanelSurface } from "../../ui/panel";
import { EditorCoverFields } from "./EditorCoverFields";
import { ReaderFilePreviewTile } from "./ReaderFilePreviewTile";
import type { ReaderPreviewSource } from "../../services/readerFilePreview";
import type { PersonalLibrary } from "../../services/personalLibrary";

export type FileDraft = FileBibliography & { volumeIndex: string; partIndex: string; edition: string; firstPage: string; pageCount: string };
export type FileCoverDraft = { image: File; page?: number } | null;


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
  const [pending, setPending] = useState<{ source: ReaderPreviewSource; page: number }>();
  const [coverError, setCoverError] = useState("");
  const start = Math.max(1, Math.trunc(Number(draft.firstPage)) || 1);
  const pageCount = Number(draft.pageCount);
  const coverPage = currentFileCover?.page;
  const selectedPdfPage = preview && coverPage !== undefined && Number.isSafeInteger(coverPage) && coverPage > 0 ? coverPage : undefined;
  const pendingPage = pending && pending.source === preview ? pending.page : undefined;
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
  return (<>
    <PanelSurface style={personPicker ? { display: "none" } : undefined} as="form" className="personal-book-info" onSubmit={event => { event.preventDefault(); if (!saving && !readOnly && dirty && pendingPage === undefined) onSave(); }}>
      <PanelHeader title="File Info" leading={<PanelNavButton direction="back" aria-label="Back to Work Info" disabled={saving} onClick={onBack} />}
        trailing={!readOnly && <PanelButton type="submit" variant="icon" bordered icon="check" iconSize={20} aria-label="Save File Info" title="Save" disabled={saving || !dirty || pendingPage !== undefined} />} />
      <PanelBody gap="md" className="plato-form-body">
        {error && <p role="alert">{error}</p>}
        {saving && <output aria-live="polite">Saving…</output>}
        <PanelFormField label="Filename" as={!onFilenameChange || readOnly ? "div" : "label"}>
          {!onFilenameChange || readOnly ? <div className="file-info__fixed-filename">{filename}</div> : <input type="text" value={filename} disabled={saving} onChange={event => onFilenameChange(event.currentTarget.value)} />}
          {filenameHint && <small>{filenameHint}</small>}
        </PanelFormField>
        <PanelFormFieldset disabled={saving || readOnly}>
          <div className="book-info-page-fields">
            <PanelFormField label="Page one">
              <input type="number" min={1} step={1} value={draft.firstPage} onChange={event => onChange({ ...draft, firstPage: event.currentTarget.value })} />
            </PanelFormField>
            <PanelFormField label="Page count">
              <input type="number" min={0} step={1} value={draft.pageCount} onChange={event => onChange({ ...draft, pageCount: event.currentTarget.value })} />
            </PanelFormField>
          </div>
        </PanelFormFieldset>
        <PanelFormFieldset disabled={saving || readOnly}>
          <PanelFormField label="Edition">
            <input maxLength={240} value={draft.edition} onChange={event => onChange({ ...draft, edition: event.currentTarget.value })} />
          </PanelFormField>
          <div className="book-info-page-fields">
            <PanelFormField label="Volume">
              <input type="number" min={0} step={1} value={draft.volumeIndex} placeholder="0" onChange={event => onChange({ ...draft, volumeIndex: event.currentTarget.value })} />
            </PanelFormField>
            <PanelFormField label="Part">
              <input type="number" min={0} step={1} value={draft.partIndex} placeholder="0" onChange={event => onChange({ ...draft, partIndex: event.currentTarget.value })} />
            </PanelFormField>
          </div>
        </PanelFormFieldset>
        <BibliographyEditorFields disabled={saving || readOnly}
          title={draft.title ?? ""} titlePlaceholder="Work title" onTitleChange={title => onChange({ ...draft, title })}
          contributors={<ContributorFields value={draft} onPick={setPersonPicker} disabled={saving || readOnly} onChange={(role, names) => onChange({ ...draft, [role]: names })} />}
          introduction={draft.introduction ?? ""} onIntroductionChange={introduction => onChange({ ...draft, introduction })} />
        <EditorCoverFields before={coverError && <p role="alert">{coverError}</p>}
          candidates={[]} selected={selected} disabled={saving || readOnly} onClearCover={clearCover}
            primaryTiles={preview && <ReaderFilePreviewTile file={{ id: previewId ?? filename, name: filename, preview }} library={library} active={active}
              selected={pendingPage !== undefined || selectedPdfPage !== undefined} selectedPage={pendingPage ?? selectedPdfPage} followPage={!currentFileCover && pendingPage === undefined && Number.isSafeInteger(Number(draft.firstPage)) && Number(draft.firstPage) > 0 ? start : undefined} pendingPage={pendingPage} showName={false} disabled={saving || readOnly}
              onPageCount={total => {
                if (saving || readOnly || !Number.isSafeInteger(total) || total < start) return;
                // Page count is a length from Page one, not a physical end index.
                // Preserve an explicitly entered count unless it exceeds the PDF.
                if (draft.pageCount.trim() !== "" && (pageCount === 0 || pageCount > total)) {
                  onChange({ ...draft, pageCount: String(total - start + 1) });
                }
              }}
              onSeekPage={page => { if (!preview) return; setCoverError(""); setPending({ source: preview, page }); }}
              onSeekError={page => { setPending(undefined); setCoverError(`Couldn’t prepare PDF page ${page} as cover. Try another preview page.`); }}
              onSelectPage={(page, image) => chooseCover({ image, page })} onClearCover={clearCover} />}
            onUpload={image => chooseCover({ image })} />
      </PanelBody>
    </PanelSurface>
    {personPicker && <AuthorsPicker localOnly role={personPicker} backLabel="Back to File Info" selected={(draft[personPicker] ?? []).map(name => ({name}))} onBack={() => setPersonPicker(undefined)} onToggle={token => { const names = draft[personPicker] ?? []; const exists = names.some(name => name.toLocaleLowerCase() === token.name.toLocaleLowerCase()); onChange({ ...draft, [personPicker]: exists ? names.filter(name => name.toLocaleLowerCase() !== token.name.toLocaleLowerCase()) : [...names, token.name] }); }} />}
  </>);
}
