import { inspectPublication, type PublicationIssue } from "./publication";
import { referenceIssues } from "./document-references";
import type { SlideSection } from "./sections";

export interface Diagnostic {
  page: number;
  message: string;
  blocking: boolean;
  line?: number;
  offset?: number;
}

export function validateReferences(pages: readonly SlideSection[]): PublicationIssue[] {
  return referenceIssues(pages).map(issue => ({ ...issue, blocking: true }));
}

export function checkSource(sections: readonly SlideSection[]): Diagnostic[] {
  return [...inspectPublication(sections), ...validateReferences(sections)];
}
