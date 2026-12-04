import type { PdfViewerEngine } from "../services/personalLibrary";
import {
  PanelBody,
  PanelGroupedTable,
  PanelHeader,
  PanelNavButton,
  PanelSection,
  PanelSectionHeader,
  PanelSelectionMark,
  PanelSurface,
  PanelTableCell,
} from "../ui/panel";
import { usePersonalLibrary } from "./PersonalLibraryContext";

const PDF_VIEWER_OPTIONS: ReadonlyArray<{
  value: PdfViewerEngine;
  title: string;
  subtitle: string;
}> = [
  {
    value: "pdfjs",
    title: "Enhanced",
    subtitle: "Unlock seamless quote capture and more.",
  },
  {
    value: "builtin",
    title: "Browser default",
    subtitle: "View PDFs with basic browser controls.",
  },
];

export function ProfilePreferences({ onBack }: { onBack: () => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const current = snapshot.preferences.pdfViewer ?? "pdfjs";

  return (
    <PanelSurface>
      <PanelHeader
        leading={
          <PanelNavButton
            direction="back"
            aria-label="Back to Profile"
            title="Back to Profile"
            onClick={onBack}
          />
        }
        title="Preferences"
      />
      <PanelBody>
        <PanelSection aria-labelledby="preferences-pdf-viewer-title">
          <PanelSectionHeader titleId="preferences-pdf-viewer-title" title="PDF Viewer" />
          <PanelGroupedTable>
            {PDF_VIEWER_OPTIONS.map((option) => {
              const selected = current === option.value;
              return (
                <PanelTableCell
                  key={option.value}
                  layout="stack"
                  title={option.title}
                  subtitle={option.subtitle}
                  aria-pressed={selected}
                  actions={selected ? <PanelSelectionMark /> : undefined}
                  onClick={() => library.setPdfViewer(option.value)}
                />
              );
            })}
          </PanelGroupedTable>
        </PanelSection>
      </PanelBody>
    </PanelSurface>
  );
}
