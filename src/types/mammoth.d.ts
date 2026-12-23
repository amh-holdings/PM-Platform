// mammoth ships no types. Only the browser HTML conversion is used, by the RFP document viewer.
declare module "mammoth" {
  export function convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string; messages: unknown[] }>;
}
