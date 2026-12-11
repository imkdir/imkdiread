import type { ReactNode } from "react";
import { PanelAutoGrowTextarea, PanelFormField, PanelFormFieldset, PanelTokenField } from "../../ui/panel";
import { formatTagLabel } from "../../utils/tags";

// eslint-disable-next-line react-refresh/only-export-components
export function parsePublicationYear(value: string): number | null {
  if (!value.trim()) return null;
  const year = Number(value);
  if (!Number.isSafeInteger(year) || year === 0 || Math.abs(year) > 9999) throw new Error("Enter a valid publication year.");
  return year;
}

/** Shared form structure; the editor retains ownership of its draft and contributors. */
export function BibliographyEditorFields({ title, onTitleChange, titleRequired, titlePlaceholder, publicationYear, contributors, genres, introduction, onIntroductionChange, disabled }: {
  title: string;
  onTitleChange: (title: string) => void;
  titleRequired?: boolean;
  titlePlaceholder?: string;
  publicationYear?: { value: string; onChange: (value: string) => void };
  contributors: ReactNode;
  genres?: { values: readonly string[]; onRemove: (index: number) => void; onAdd: () => void };
  introduction: string;
  onIntroductionChange: (introduction: string) => void;
  disabled: boolean;
}) {
  return <PanelFormFieldset disabled={disabled}>
    <PanelFormField label="Title">
      <input required={titleRequired} placeholder={titlePlaceholder} value={title} onChange={event => onTitleChange(event.currentTarget.value)} />
    </PanelFormField>
    {publicationYear && <PanelFormField label="Publication Year">
      <input type="number" min={-9999} max={9999} step={1} value={publicationYear.value} onChange={event => publicationYear.onChange(event.currentTarget.value)} />
    </PanelFormField>}
    {contributors}
    {genres && <PanelFormField as="div" label="Genres">
      <PanelTokenField items={genres.values.map((tag, index) => ({ key: `tag:${tag}:${index}`, label: formatTagLabel(tag) }))}
        disabled={disabled} onRemove={genres.onRemove} onAdd={genres.onAdd} />
    </PanelFormField>}
    <PanelFormField label="Introduction">
      <PanelAutoGrowTextarea size="roomy" value={introduction} onChange={event => onIntroductionChange(event.currentTarget.value)} />
    </PanelFormField>
  </PanelFormFieldset>;
}
