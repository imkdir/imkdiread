import { PanelBody, PanelGroupedTable, PanelHeader, PanelNavButton, PanelStepper, PanelSurface, PanelTableCell } from "../ui/panel";
import { PreferenceSection, PreferenceSwitch } from "../ui/preferences/PreferenceControls";
import { usePersonalLibrary } from "./PersonalLibraryContext";

export function AppearancePreferences({ onBack }: { onBack: () => void }) {
  const { library, snapshot } = usePersonalLibrary();
  const fontSize = snapshot.preferences.conversationFontSize ?? 16;
  const increaseContrast = snapshot.preferences.increaseContrast !== false;
  const reduceTransparency = snapshot.preferences.reduceTransparency !== false;
  return <PanelSurface>
    <PanelHeader title="Appearance" leading={<PanelNavButton direction="back" aria-label="Back to Profile" title="Back" onClick={onBack} />} />
    <PanelBody className="pref-page">
          <PreferenceSection>
            <PanelGroupedTable>
              <PanelTableCell title="Text Size" subtitle={`${fontSize} px`} actions={
                <PanelStepper label="Conversation text size" decreaseLabel="Decrease text size" increaseLabel="Increase text size"
                  canDecrease={fontSize > 12} canIncrease={fontSize < 24}
                  onDecrease={() => library.setConversationFontSize(fontSize - 1)}
                  onIncrease={() => library.setConversationFontSize(fontSize + 1)} />
              } />
              <PreferenceSwitch title="Increase Contrast" checked={increaseContrast}
                onChange={value => library.setIncreaseContrast(value)} />
              <PreferenceSwitch title="Reduce Transparency" checked={reduceTransparency}
                onChange={value => library.setReduceTransparency(value)} />
            </PanelGroupedTable>
          </PreferenceSection>
    </PanelBody>
  </PanelSurface>;
}
