import { PanelBody, PanelButton, PanelGroupedTable, PanelIssue, PanelSwitch, PanelTableCell, SkeletonStatus, usePanelRowReorder } from "../panel";
import { onlineSources, orderedDictionarySources, dictionarySourceEnabled, type DictionarySource, type DictionarySourcePreference } from "../../services/dictionarySources";
import { usePersonalImage } from "../../hooks/usePersonalImage";
import { AppIcon } from "../icon";
import { PreferenceSection, PreferenceSwitch } from "../preferences/PreferenceControls";

function DictionarySourceIcon({ source }: { source: DictionarySource }) {
  const image = usePersonalImage(source.iconUrl || undefined);
  const icon = onlineSources.find(({ id }) => id === source.id)?.icon || image;
  return icon ? <img className="pref-dictionary-icon" src={icon} alt="" /> : <AppIcon name="dictionary" size={20} />;
}

function DictionarySearchSources({ installed, preferences: prefs, onSourcesChange }: {
  installed: DictionarySource[] | null;
  preferences: readonly DictionarySourcePreference[];
  onSourcesChange: (sources: DictionarySourcePreference[]) => void;
}) {
  const sources = orderedDictionarySources<DictionarySource>([...(installed ?? []), ...onlineSources], prefs);
  function saveOrder(ids: string[], toggled?: string) {
    const next = ids.map(id => ({ id, enabled: toggled === id ? !dictionarySourceEnabled(id, prefs) : dictionarySourceEnabled(id, prefs) }));
    // Retain preferences for temporarily unavailable dictionaries.
    onSourcesChange([...next, ...prefs.filter(({ id }) => !ids.includes(id))]);
  }
  const reorder = usePanelRowReorder(sources.map(({ id }) => id), ids => saveOrder(ids), installed === null);
  const byId = new Map(sources.map(source => [source.id, source]));
  const visibleSources = reorder.order.flatMap(id => { const source = byId.get(id); return source ? [source] : []; });
  return <PreferenceSection title="Search Sources">
    <div className="plato-reorder-table" {...reorder.containerProps}>
      <PanelGroupedTable>
        {visibleSources.map(source => {
          const checked = dictionarySourceEnabled(source.id, prefs);
          return <div key={source.id} data-reorder-id={source.id} data-dragging={reorder.dragged === source.id || undefined}>
            <PanelTableCell title={source.name} icon={<DictionarySourceIcon source={source} />} actions={<>
              <button type="button" className="plato-reorder-grip" title="Reorder" aria-label={`Reorder ${source.name}`}
                aria-keyshortcuts="ArrowUp ArrowDown" disabled={installed === null} {...reorder.gripProps(source.id)}>
                <AppIcon name="reorder" size={18} />
              </button>
              <PanelSwitch label={source.name} checked={checked}
                onToggle={() => { if (installed) saveOrder(sources.map(({ id }) => id), source.id); else onSourcesChange(prefs.some(({ id }) => id === source.id) ? prefs.map(item => item.id === source.id ? { ...item, enabled: !checked } : item) : [...prefs, { id: source.id, enabled: !checked }]); }} />
            </>} />
          </div>;
        })}
      </PanelGroupedTable>
    </div>
    <span className="plato-reorder-announcement" role="status">{reorder.announcement}</span>
  </PreferenceSection>;
}

export function DictionaryPreferences({ installed, error, retry, clearSearch, onClearSearchChange, preferences, onSourcesChange }: {
  installed: DictionarySource[] | null;
  error: string;
  retry: () => void;
  clearSearch: boolean;
  onClearSearchChange: (value: boolean) => void;
  preferences: readonly DictionarySourcePreference[];
  onSourcesChange: (sources: DictionarySourcePreference[]) => void;
}) {
  return <>
    <PanelBody className="pref-page">
      <PreferenceSection title="Search">
        <PanelGroupedTable>
          <PreferenceSwitch title="Clear Search Field" checked={clearSearch} onChange={onClearSearchChange} />
        </PanelGroupedTable>
      </PreferenceSection>
      {installed === null && !error && <SkeletonStatus label="Loading dictionaries" />}
      <DictionarySearchSources installed={installed} preferences={preferences} onSourcesChange={onSourcesChange} />
    </PanelBody>
    {error && <PanelIssue message="Couldn’t load installed dictionaries." action={<PanelButton variant="text" onClick={retry}>Retry</PanelButton>} dismissible={false} />}
  </>;
}
