import type { ReactNode } from "react";
import { PanelAutoGrowTextarea, PanelFormField, PanelFormFieldset, PanelTokenField } from "../../ui/panel";
import { formatTagLabel } from "../../utils/tags";

/** Shared form structure; the editor retains ownership of its draft and contributors. */
export function BibliographyEditorFields({ title, onTitleChange, titleRequired, titlePlaceholder, contributors, genres, introduction, onIntroductionChange, disabled }: {
  title: string;
  onTitleChange: (title: string) => void;
  titleRequired?: boolean;
  titlePlaceholder?: string;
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
    {contributors}
    {genres && <PanelFormField as="div" label="Genres">
      <PanelTokenField items={genres.values.map((tag, index) => ({ key: `tag:${tag}:${index}`, label: formatTagLabel(tag) }))}
        disabled={disabled} onRemove={genres.onRemove} onAdd={genres.onAdd} />
    </PanelFormField>}
    <PanelFormField label="Introduction">
      <PanelAutoGrowTextarea className="plato-form-autogrow--roomy" value={introduction} onChange={event => onIntroductionChange(event.currentTarget.value)} />
    </PanelFormField>
  </PanelFormFieldset>;
}
