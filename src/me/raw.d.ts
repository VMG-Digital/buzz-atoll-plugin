// Vite's "?raw" import: a file as text. Used by isolation.test.ts.
declare module "*?raw" {
  const text: string;
  export default text;
}
