import type { ComponentType } from "react";

/** Caller-owned artwork adapter; presentation does not fetch image resources. */
export type PublicationCoverComponent = ComponentType<{ source?: string | File; fallback?: string; className?: string }>;
