import { createContext } from "react";
import type { CurrentQuoteSource, HostedQuoteSources } from "../services/quotePageContext";

export const QuotePageSourceContext = createContext<{ current?: CurrentQuoteSource; hosted?: HostedQuoteSources }>({});
