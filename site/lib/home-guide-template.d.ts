// The production and development builds generate this module from the public snapshot.
declare module "*/.home-guides/template.json" {
  const template: import("./home-guide-index").HomeGuideTemplate;
  export default template;
}
declare module "*/.home-guides/terms.json" {
  const terms: string[];
  export default terms;
}
