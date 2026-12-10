import { catalogueAssociationIndex } from "../../application/catalogueProjection";
import { itemKey } from "../../domain/fileAssociations";
import type { PersonalLibrary } from "../../services/personalLibrary";

type Inventory = Pick<ReturnType<PersonalLibrary["getSnapshot"]>, "items" | "pdfFiles" | "catalogue">;

/** A feature projection, not a UI query owner. Only available, unattached PDFs are selectable. */
export function libraryFilePickerInventory(snapshot: Inventory, excluded: ReadonlySet<string>) {
  const available = new Set(snapshot.items.filter(item => item.media === "pdf").map(item => itemKey(item.sourceId, item.path)));
  const candidates = snapshot.pdfFiles.filter(file => !excluded.has(file.fileId) && available.has(itemKey(file.sourceId, file.path)))
    .sort((a, b) => a.path.localeCompare(b.path));
  return { candidates, registered: snapshot.pdfFiles, associations: catalogueAssociationIndex(snapshot.catalogue).logicalByFileId };
}
