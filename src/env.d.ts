interface ImportMetaEnv {
  /** "1": a production build with the journey's ?debug tools (scripted review: `npm run build:debug`). Never set in CI. */
  readonly PUBLIC_JOURNEY_DEBUG?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
