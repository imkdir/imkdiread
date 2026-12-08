import { createContext } from "react";
import type { CurrentQuoteSource, HostedQuoteSources, PageAttachment } from "../services/quotePageContext";

export const QuotePageSourceContext = createContext<{ current?: CurrentQuoteSource; hosted?: HostedQuoteSources; visiblePages?: () => PageAttachment[]; thumbnail?: (ref: PageAttachment) => Promise<File | undefined>; openPage?: (ref: PageAttachment, excerpt?: string) => boolean; clearHighlight?: () => void }>({});
