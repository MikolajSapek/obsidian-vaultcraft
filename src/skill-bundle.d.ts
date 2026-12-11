declare module 'virtual:skill-bundle' {
  /** The vaultcraft skill (skill/**) as relative path to text, inlined at build time. */
  const files: Readonly<Record<string, string>>;
  export default files;
}
