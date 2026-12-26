// The production and development builds generate this module from the public snapshot.
declare module "*/.home-guides/template.json" {
  const template: import("./home-guide-index").HomeGuideTemplate;
  export default template;
}
declare module "*/.home-guides/rises.json" {
  const rises: Record<string, import("../domain/comp-trends").CompRise>;
  export default rises;
}
declare module "*/.home-guides/routes.json" {
  const routes: string[];
  export default routes;
}
declare module "*/.home-guides/terms.json" {
  const terms: string[];
  export default terms;
}
