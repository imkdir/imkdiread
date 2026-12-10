import { ContributorLinks } from "./ContributorLinks";
import { contributorRoles, type SecondaryContributorRole } from "./contributorRoles";
import "./PublicationBibliography.css";

/** A controlled role switch; the owning feature retains the preferred role. */
export function PublicationContributors({ translators, editors, role, onRoleChange, onSelect }: {
  translators: readonly string[]; editors: readonly string[]; role: SecondaryContributorRole;
  onRoleChange: (role: SecondaryContributorRole) => void; onSelect: (name: string) => void;
}) {
  if (!translators.length && !editors.length) return null;
  const visibleRole = role === "translators" && !translators.length && editors.length ? "editors" : role === "editors" && !editors.length && translators.length ? "translators" : role;
  const names = visibleRole === "translators" ? translators : editors;
  return <div className="detail-action-metadata detail-action-contributors">
    <div className="detail-action-contributor-tabs" role="group" aria-label="Contributors">
      {contributorRoles.map(({ value, label }) => value === "authors" ? null : <button type="button" key={value} aria-pressed={visibleRole === value} onClick={() => onRoleChange(value)} disabled={value === "translators" ? !translators.length : !editors.length}>{label}</button>)}
    </div>
    <ContributorLinks names={names} className="detail-action-tag" onSelect={onSelect} />
  </div>;
}
