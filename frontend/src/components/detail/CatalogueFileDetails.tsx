import { EditorForm } from "../../ui/editor";
import type { FileBibliography } from "../../domain/catalogue";
import { AuthorsPicker } from "./AuthorsPicker";
import { PublishersPicker } from "./PublishersPicker";
import { useAuth } from "../AuthContext";
import { ContributorFields, type ContributorRole } from "./ContributorFields";
import { BibliographyEditorFields } from "./BibliographyEditorFields";
import { useState, type ReactNode } from "react";
import { PanelFormField, PanelFormFieldset, PanelIssue, PanelTokenField } from "../../ui/panel";
import { EditorCoverFields } from "./EditorCoverFields";
import { ReaderFilePreviewTile } from "./ReaderFilePreviewTile";
import type { ReaderPreviewSource } from "../../services/readerFilePreview";
import type { PersonalLibrary } from "../../services/personalLibrary";

export type FileDraft = FileBibliography & { volumeIndex: string; partIndex: string; edition: string; firstPage: string; endPage: string };
export type FileCoverDraft = { image: File; page?: number } | null;


export function FileInfoEditor({ filename, draft, active, preview, previewId, previewRevision, filenameHint, library, currentFileCover, error, issueAction, onDismissError, saving, saveLocked = false, dirty, readOnly = false, onBack, onSave, onFilenameChange, onChange, onCoverChange }: {
  filename: string;
  draft: FileDraft;
  active: boolean;
  preview?: ReaderPreviewSource;
  previewId?: string;
  previewRevision?: string;
  filenameHint?: string;
  library?: PersonalLibrary;
  currentFileCover?: { source: string | File; page?: number };
  error?: string;
  issueAction?: ReactNode;
  saveLocked?: boolean;
  onDismissError?: () => void;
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
  const [publisherPicker, setPublisherPicker] = useState(false);
  const { user } = useAuth();
  const canEditPublisher = user?.role === "admin" && !readOnly;
  const [pending, setPending] = useState<{ source: ReaderPreviewSource; page: number }>();
  const [coverError, setCoverError] = useState("");
  const start = Math.max(1, Math.trunc(Number(draft.firstPage)) || 1);
  const endPage = Number(draft.endPage);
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
    <EditorForm style={personPicker || publisherPicker ? { display: "none" } : undefined} className="personal-book-info" onSubmit={event => { event.preventDefault(); if (!saving && !saveLocked && !readOnly && dirty && pendingPage === undefined) onSave(); }}
      header={{ title: "File Info", saving, onBack, backLabel: "Back to Work Info", saveLabel: "Save File Info", readOnly, saveDisabled: saveLocked || !dirty || pendingPage !== undefined }}
      beforeBody={(error || coverError) && <PanelIssue key={error || coverError} message={error || coverError} action={issueAction} dismissible={!issueAction} onDismiss={error ? onDismissError : () => setCoverError("")} />}>
        <PanelFormField label="Filename" as={!onFilenameChange || readOnly ? "div" : "label"}>
          {!onFilenameChange || readOnly ? <div className="file-info__fixed-filename">{filename}</div> : <input type="text" value={filename} disabled={saving || saveLocked} onChange={event => onFilenameChange(event.currentTarget.value)} />}
          {filenameHint && <small>{filenameHint}</small>}
        </PanelFormField>
        <PanelFormFieldset disabled={saving || saveLocked || readOnly}>
          <div className="book-info-page-fields">
            <PanelFormField label="Page one">
              <input type="number" min={1} step={1} value={draft.firstPage} onChange={event => onChange({ ...draft, firstPage: event.currentTarget.value })} />
            </PanelFormField>
            <PanelFormField label="Page end">
              <input type="number" min={start} step={1} value={draft.endPage} onChange={event => onChange({ ...draft, endPage: event.currentTarget.value })} />
            </PanelFormField>
          </div>
        </PanelFormFieldset>
        <PanelFormFieldset disabled={saving || saveLocked || readOnly}>
          {(canEditPublisher || draft.publisher) && <PanelFormField label="Publisher" as="div">
            {canEditPublisher ? <PanelTokenField items={draft.publisher ? [{ key: draft.publisher, label: draft.publisher }] : []}
              disabled={saving}
              onAdd={draft.publisher ? undefined : () => setPublisherPicker(true)} onRemove={() => onChange({ ...draft, publisher: "" })} /> : draft.publisher}
          </PanelFormField>}
          <div className="book-info-page-fields">
            <PanelFormField label="Volume">
              <input type="number" min={0} step={1} value={draft.volumeIndex} onChange={event => onChange({ ...draft, volumeIndex: event.currentTarget.value })} />
            </PanelFormField>
            <PanelFormField label="Part">
              <input type="number" min={0} step={1} value={draft.partIndex} onChange={event => onChange({ ...draft, partIndex: event.currentTarget.value })} />
            </PanelFormField>
          </div>
        </PanelFormFieldset>
        <BibliographyEditorFields disabled={saving || saveLocked || readOnly}
          title={draft.title ?? ""} titlePlaceholder="Work title" onTitleChange={title => onChange({ ...draft, title })}
          contributors={<ContributorFields value={draft} onPick={setPersonPicker} disabled={saving || saveLocked || readOnly} onChange={(role, names) => onChange({ ...draft, [role]: names })} />}
          introduction={draft.introduction ?? ""} onIntroductionChange={introduction => onChange({ ...draft, introduction })} />
        <EditorCoverFields
          candidates={[]} selected={selected} disabled={saving || saveLocked || readOnly} onClearCover={clearCover}
            primaryTiles={preview && <ReaderFilePreviewTile file={{ id: previewId ?? filename, name: filename, preview }} library={library} previewRevision={previewRevision} active={active}
              selected={pendingPage !== undefined || selectedPdfPage !== undefined} selectedPage={pendingPage ?? selectedPdfPage} followPage={!currentFileCover && pendingPage === undefined && Number.isSafeInteger(Number(draft.firstPage)) && Number(draft.firstPage) > 0 ? start : undefined} pendingPage={pendingPage} showName={false} disabled={saving || saveLocked || readOnly}
              onPageCount={total => {
                if (saving || readOnly || !Number.isSafeInteger(total) || total < start) return;
                // Fill an unset end or propose a correction when it exceeds the PDF.
                if (!draft.endPage.trim() || endPage > total) {
                  onChange({ ...draft, endPage: String(total) });
                }
              }}
              onSeekPage={page => { if (!preview) return; setCoverError(""); setPending({ source: preview, page }); }}
              onSeekError={page => { setPending(undefined); setCoverError(`Couldn’t prepare PDF page ${page} as cover. Try another preview page.`); }}
              onSelectPage={(page, image) => chooseCover({ image, page })} onClearCover={clearCover} />}
            onUpload={image => chooseCover({ image })} />
    </EditorForm>
    {publisherPicker && <PublishersPicker selected={draft.publisher} onBack={() => setPublisherPicker(false)}
      onSelect={publisher => { if (publisher !== draft.publisher) onChange({ ...draft, publisher }); setPublisherPicker(false); }} />}
    {personPicker && <AuthorsPicker role={personPicker} backLabel="Back to File Info" selected={(draft[personPicker] ?? []).map(name => ({name}))} onBack={() => setPersonPicker(undefined)} onToggle={token => { const names = draft[personPicker] ?? []; const exists = names.some(name => name.toLocaleLowerCase() === token.name.toLocaleLowerCase()); onChange({ ...draft, [personPicker]: exists ? names.filter(name => name.toLocaleLowerCase() !== token.name.toLocaleLowerCase()) : [...names, token.name] }); }} />}
  </>);
}
