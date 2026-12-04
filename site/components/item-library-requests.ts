import { createContext } from "react";

// False while the prerendered equipment page is hydrating with its default
// selection: the URL's selection replaces it right after, so per-item requests
// (such as the guide uses) wait instead of fetching data for the default item.
export const ItemRequestsReady = createContext(true);
