import { useState } from "react";
import { PanelSegmentedControl, PanelTokenField, type PanelTokenItem } from "../../ui/panel";
export const contributorRoles = [{ value: "authors", label: "Authors" }, { value: "translators", label: "Translators" }, { value: "editors", label: "Editors" }] as const;
export type ContributorRole = typeof contributorRoles[number]["value"];
export type ContributorNames = Partial<Record<ContributorRole, string[]>>;
export function ContributorRoleField({ role, onRoleChange, items, onRemove, onAdd, disabled }: {
  role: ContributorRole; onRoleChange: (role: ContributorRole) => void; items: PanelTokenItem[];
  onRemove: (index: number) => void; onAdd: () => void; disabled?: boolean;
}) {
  return <div className="plato-form-field">
    <PanelSegmentedControl className="plato-segmented--fit-content plato-segmented--roomy-inset" aria-label="Contributors" options={contributorRoles} value={role} onChange={onRoleChange} />
    <PanelTokenField items={items} disabled={disabled} onRemove={onRemove} onAdd={onAdd} />
  </div>;
}

export function ContributorFields({ value, onChange, onPick, disabled }: { value: ContributorNames; onChange: (role: ContributorRole, names: string[]) => void; onPick: (role: ContributorRole) => void; disabled?: boolean }) {
  const [role, setRole] = useState<ContributorRole>("authors");
  const names = value[role] ?? [];
  return <ContributorRoleField role={role} onRoleChange={setRole} items={names.map((label, i) => ({ key: `${label}:${i}`, label }))}
    disabled={disabled} onRemove={i => onChange(role, names.filter((_, j) => j !== i))} onAdd={() => onPick(role)} />;
}
