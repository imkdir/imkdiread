import { useState } from "react";
import { PanelSegmentedControl, PanelTokenField } from "../../ui/panel";
export const contributorRoles = [{ value: "authors", label: "Authors" }, { value: "translators", label: "Translators" }, { value: "editors", label: "Editors" }] as const;
export type ContributorRole = typeof contributorRoles[number]["value"];
export type ContributorNames = Partial<Record<ContributorRole, string[]>>;
export function ContributorFields({ value, onChange, onPick, disabled }: { value: ContributorNames; onChange: (role: ContributorRole, names: string[]) => void; onPick: (role: ContributorRole) => void; disabled?: boolean }) {
  const [role, setRole] = useState<ContributorRole>("authors");
  const names = value[role] ?? [];
  return <div className="plato-form-field">
    <PanelSegmentedControl className="plato-segmented--fit-content" aria-label="Contributors" options={contributorRoles} value={role} onChange={setRole} />
    <PanelTokenField items={names.map((label, i) => ({ key: `${label}:${i}`, label }))} disabled={disabled} onRemove={i => onChange(role, names.filter((_, j) => j !== i))} onAdd={() => onPick(role)} />
  </div>;
}
