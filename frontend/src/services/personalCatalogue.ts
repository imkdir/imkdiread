import type { CatalogueWork } from "../application/catalogueRecords";
import { requestBody, type RequestOptions } from "../utils/APIClient";
import { getApiErrorMessage, readJsonSafe } from "../utils/apiResponse";

export class PersonalAPIError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.name = "PersonalAPIError"; this.status = status; }
}

export async function personalAPI<T>(path: string, options?: RequestOptions): Promise<T> {
  return requestBody(path, options ?? {}, async (response) => {
    const data = await readJsonSafe<T>(response);
    if (!response.ok || data === null) {
      throw new PersonalAPIError(getApiErrorMessage(data, "Couldn’t complete this request."), response.status);
    }
    return data;
  });
}

// A transport success is not a usable catalogue mutation acknowledgement.
export function acknowledgedCatalogueWork(data: { catalogueWork: CatalogueWork }, expectedId: string, identity: "personal" | "logical" = "personal"): CatalogueWork {
  const work = data?.catalogueWork;
  if (!work || (identity === "personal" ? work.id : work.catalogueWorkId) !== expectedId || !Number.isSafeInteger(work.revision) || !Array.isArray(work.files)) {
    throw new Error("Catalogue write acknowledgement is incomplete.");
  }
  return work;
}
