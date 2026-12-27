import type { ReactNode } from "react";
import { RecordsImportPage } from "./pages/records/RecordsImportPage";
import { RecordsMappingPage } from "./pages/records/RecordsMappingPage";
import { RecordsPage } from "./pages/records/RecordsPage";

export function tryRecordsRoute(pathname: string): ReactNode | null {
  const importMatch = pathname.match(/^\/meetings\/([^/]+)\/records\/import\/?$/);
  if (importMatch?.[1]) {
    return <RecordsImportPage meetingId={importMatch[1]} />;
  }
  const mappingMatch = pathname.match(/^\/meetings\/([^/]+)\/records\/mapping\/?$/);
  if (mappingMatch?.[1]) {
    return <RecordsMappingPage meetingId={mappingMatch[1]} />;
  }
  const recordsMatch = pathname.match(/^\/meetings\/([^/]+)\/records\/?$/);
  if (recordsMatch?.[1]) {
    return <RecordsPage meetingId={recordsMatch[1]} />;
  }
  return null;
}

/** Shared nav link for meeting setup screens (entries + records). */
export function recordsNavHref(meetingId: string): string {
  return `/meetings/${meetingId}/records`;
}
