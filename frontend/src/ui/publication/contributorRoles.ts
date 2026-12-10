// Both the read-only role switch and the contributor editor use these labels.
export const contributorRoles = [{ value: "authors", label: "Authors" }, { value: "translators", label: "Translators" }, { value: "editors", label: "Editors" }] as const;
export type ContributorRole = typeof contributorRoles[number]["value"];
export type SecondaryContributorRole = Exclude<ContributorRole, "authors">;
